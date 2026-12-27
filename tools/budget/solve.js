#!/usr/bin/env node
/*
 * FRAGMENTA -- solve.js (Phase 4 Step 4c: the enemy power solver, per
 * fragmenta-combat-phase4-spec_1.md v0.4 §4 "4a. Enemy power budget",
 * §6 step 4c, Tyler's 14 Dec follow-up ruling §4, and the 26 Dec
 * handoff's Step 3 "fix the solver").
 *
 *   node tools/budget/solve.js --anchors id1,id2,... [--nSearch 300] [--nConfirm 1000] [--maxIter 10] [--seed 4242] [--out <file.json>]
 *
 * "Each creature's stats are solved: keep the creature's shape from the
 * Codex (archetype, ratios between its stats, abilities, tags, its boss
 * kit), and scale its overall power until its cell lands in its danger
 * class's band (P4-1) against the reference party (P4-4)." "Power" here
 * is hp/atk/def specifically, never Speed/Accuracy/Agility -- those are
 * deliberately excluded from Danger Class scaling by design
 * (js/data/creaturetags.js's own computeCreatureStats header), so
 * scaling them too would change the creature's shape, not just its
 * power. The solver's own lever (sim_common.js's setPowerScaleMap) is a
 * harness-only hook that multiplies ONLY hp/atk/def post-computation,
 * per creature id, never touching js/.
 *
 * THIS IS STILL A DRY RUN, NOT A SHIP: "Nothing ships until the player
 * side lands (spec §6)." Nothing here writes to js/data/bestiary.js or
 * any other production file; the output is a proposed-scale diff for
 * Tyler to review, same as the spec's own "Output: proposed stats per
 * creature, as a diff for review."
 *
 * Step 3 (26 Dec handoff, "fix the solver"), seven numbered changes:
 * 1. Builds: every pass (including Build C) plays the five recorded
 *    middle builds (tools/baselines/middle_builds.json, Step 2's own
 *    output) with forcePrimaryElement "fire" -- solve_core.js's own
 *    requireAbilityBuilds throws if a class is missing one; main()
 *    below loads the file and fails loudly before any fight runs if it
 *    can't, rather than letting the first worker's own throw be the
 *    first sign of trouble.
 * 2. One scale per creature (sim_common.js's setPowerScaleMap, keyed by
 *    bestiaryId): main() now threads a single SHARED scaleMap through
 *    the whole run, updated tier by tier.
 * 3. Bottom-up by tier: anchors are grouped by dangerClass and solved
 *    Normal, then Elite, then Boss, then World boss -- so every
 *    possible escort (always danger-class <= its own anchor, by the
 *    existing rank cap in rollEncounterGroup) is already settled, with
 *    a real scale in the map, by the time its leader's own tier comes
 *    up. Within one tier, up to 3 passes repeat until no anchor's own
 *    scale moves by more than 10% from the previous pass (skipped on
 *    pass 1, which has nothing yet to compare against).
 * 4. Leave good fights alone (solve_core.js's own solveEncounter):
 *    already in the full WIN_BANDS range at scale 1 keeps scale 1, no
 *    search.
 * 5. Aim for the middle (solve_core.js): the bisection search targets
 *    MIDDLE_BANDS, not the full WIN_BANDS, whenever scale 1 needs
 *    changing at all.
 * 6. Flag extremes: solveEncounter sets `extremeScaleFlag` for any
 *    finalScale below 0.5 or above 3; collected into its own review
 *    list below.
 * 7. All-or-nothing / no forced value: a result with `bracketed: false`
 *    (the search never got the real gate, not even within sample
 *    noise) is reported as NOT BRACKETED with its closestAbove/
 *    closestBelow scales, never silently printed as if finalScale were
 *    a real answer.
 *
 * Every anchor within one tier/pass is solved in parallel via
 * worker_threads, same shape boss_sweep.js's own worker split already
 * uses -- an anchor's own bisection is inherently sequential within
 * itself (each iteration depends on the last), but anchors are
 * independent of each other WITHIN a pass (same cellSeed(seed, key) --
 * no shared mutable RNG stream across anchors -- guarantee boss_sweep.js
 * already relies on); the scaleMap each worker gets is a frozen
 * snapshot from the START of that pass, so a pass is still
 * embarrassingly parallel -- any cross-anchor dependency within the
 * same tier is resolved by the NEXT pass instead, up to the 3-pass cap.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { Worker } = require("worker_threads");
const { buildSandbox, pickSeed } = require("../sim/sim_common");
const {
  eligibleAnchors, levelFor, sampleNoiseAt, WIN_BANDS, MIDDLE_BANDS,
  EXTREME_SCALE_MIN, EXTREME_SCALE_MAX, CLASS_BALANCE_FLAG_SPREAD, WORLD_BOSS_CEILING,
} = require("./solve_core");

const MIDDLE_BUILDS_FILE = path.join(__dirname, "..", "baselines", "middle_builds.json");
const TIER_ORDER = ["normal", "elite", "boss", "world_boss"];
const MAX_PASSES_PER_TIER = 3;
const CONVERGE_MOVE = 0.10; // Step 3 item 3: "no scale moves by more than 10%"

const args = process.argv.slice(2);
const argVal = (flag, def) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : def; };
const ANCHORS_FILTER = argVal("--anchors", null);
// Spec default is 300/1000 for a real production run; the dry run here
// defaults lower so a representative pass finishes in a reasonable time
// -- pass --nSearch 300 --nConfirm 1000 for the spec's own real numbers.
const N_SEARCH = Number(argVal("--nSearch", 60));
const N_CONFIRM = Number(argVal("--nConfirm", 150));
const MAX_ITER = Number(argVal("--maxIter", 8));
const OUT = argVal("--out", null);
const SEED = argVal("--seed", null) != null ? Number(argVal("--seed", null)) >>> 0 : pickSeed();
console.error(`seed: ${SEED}`);

function loadAbilityBuilds(classes) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(MIDDLE_BUILDS_FILE, "utf8"));
  } catch (e) {
    throw new Error(`solve.js: couldn't read/parse ${MIDDLE_BUILDS_FILE} -- Step 3 item 1 requires the five recorded middle builds before solving (${e.message})`);
  }
  const abilityBuilds = {};
  for (const cls of classes) {
    if (!raw[cls]) throw new Error(`solve.js: ${MIDDLE_BUILDS_FILE} has no recorded middle build for class "${cls}" -- fix the file or rerun Step 2 before solving (Step 3 item 1: "fail loudly if a build is missing")`);
    abilityBuilds[cls] = raw[cls];
  }
  return abilityBuilds;
}

function runWorker(anchorIds, classes, abilityBuilds, scaleMap) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, "solve_worker.js"), {
      workerData: { anchorIds, classes, abilityBuilds, scaleMap, nSearch: N_SEARCH, nConfirm: N_CONFIRM, maxIter: MAX_ITER, seed: SEED },
    });
    worker.on("message", resolve);
    worker.on("error", reject);
  });
}

// Runs one pass over `anchorIds` (a snapshot of scaleMap handed to every
// worker read-only; workers never see each other's pass-N result until
// the NEXT pass's snapshot is built by the caller) and returns the
// merged {id: result} map, same chunking shape boss_sweep.js's own
// main() already uses.
async function runPass(anchorIds, classes, abilityBuilds, scaleMapSnapshot) {
  if (!anchorIds.length) return {};
  const numWorkers = Math.max(1, Math.min(os.cpus().length, anchorIds.length));
  const chunks = Array.from({ length: numWorkers }, () => []);
  anchorIds.forEach((id, i) => chunks[i % numWorkers].push(id));
  const nonEmptyChunks = chunks.filter((c) => c.length);
  const workerMaps = await Promise.all(nonEmptyChunks.map((c) => runWorker(c, classes, abilityBuilds, scaleMapSnapshot)));
  return Object.assign({}, ...workerMaps);
}

function printResultLine(sb, id, r) {
  const t = sb.BESTIARY[id];
  const pct = ((r.finalScale - 1) * 100).toFixed(0);
  let tag;
  if (r.leftAlone) tag = "LEFT ALONE (scale 1 already in band)";
  else if (!r.bracketed) tag = "NOT BRACKETED";
  else if (r.inBandFull) tag = "IN BAND";
  else tag = "IN BAND WITHIN NOISE";
  const flagStr = r.classBalanceFlag ? "  [CLASS-BALANCE FLAG]" : "";
  const ceilingStr = r.worldBossCeilingFlag ? "  [BUILD C CEILING FLAG]" : "";
  const extremeStr = r.extremeScaleFlag ? "  [EXTREME SCALE FLAG]" : "";
  let bracketStr = "";
  if (!r.bracketed) {
    const a = r.closestAbove ? `scale ${r.closestAbove.scale.toFixed(2)} (${(r.closestAbove.median * 100).toFixed(0)}%, still too easy)` : "none explored";
    const b = r.closestBelow ? `scale ${r.closestBelow.scale.toFixed(2)} (${(r.closestBelow.median * 100).toFixed(0)}%, still too hard)` : "none explored";
    bracketStr = `  closest above-band: ${a}  |  closest below-band: ${b}`;
  }
  console.log(
    `${id.padEnd(28)} ${(t.dangerClass || "normal").padEnd(11)} L${r.L}  scale1 median=${(r.scale1.median * 100).toFixed(0)}% spread=${(r.scale1.spread * 100).toFixed(0)}pt` +
    `  -> scale ${r.finalScale.toFixed(2)} (${pct >= 0 ? "+" : ""}${pct}% power)  confirm(n=${N_CONFIRM}, expected gear) median=${r.finalConfirm.median != null ? (r.finalConfirm.median * 100).toFixed(0) : "?"}%` +
    ` spread=${r.finalConfirm.spread != null ? (r.finalConfirm.spread * 100).toFixed(0) : "?"}pt  [${tag}]${flagStr}${extremeStr}  (${r.iterations} iter)` +
    `  |  Build C ceiling median=${r.buildCConfirm.median != null ? (r.buildCConfirm.median * 100).toFixed(0) : "?"}%${ceilingStr}` +
    (r.classSummary ? `  |  ${r.classSummary.line}` : "") + bracketStr
  );
}

async function main() {
  const sbForPlanning = buildSandbox(true);
  const anchors = eligibleAnchors(sbForPlanning, ANCHORS_FILTER);
  const classes = sbForPlanning.CLASS_IDS;
  const abilityBuilds = loadAbilityBuilds(classes);
  console.error(`anchors to solve: ${anchors.length}${ANCHORS_FILTER ? " (filtered by --anchors)" : ""}`);
  console.error(`ability builds: ${classes.map((c) => `${c}:${abilityBuilds[c]}`).join(", ")} (forcePrimaryElement: fire)`);

  // A creature with 0 base Attack (mirrorfish, Vaelorn, and others
  // marked "not a combat creature" in their own Codex entry) can never
  // be scaled into band by power alone: "scale its overall power,
  // keep the creature's shape" means a 0 Attack stays 0 Attack at
  // every scale, so its win rate against it is 100% regardless. This
  // is a real, structural outlier, not a search failure -- flagged
  // directly rather than burning the full iteration budget to
  // discover the same thing the Codex already states, and left out of
  // every tier's own anchor list entirely.
  const outlierResults = new Map();
  const byTier = { normal: [], elite: [], boss: [], world_boss: [] };
  for (const id of anchors) {
    const t = sbForPlanning.BESTIARY[id];
    const dangerClass = t.dangerClass || "normal";
    if ((t.atk || 0) === 0) {
      const L = levelFor(sbForPlanning, id);
      outlierResults.set(id, { id, L, dangerClass, nonCombatOutlier: true, classBalanceFlag: false, extremeScaleFlag: false, inBandConfirm: false, bracketed: false, leftAlone: false, iterations: 0 });
    } else {
      byTier[dangerClass].push(id);
    }
  }

  // Step 3 item 3: solve bottom-up by tier, so every possible escort is
  // already settled (a real scale in scaleMap) by the time its own
  // leader's tier comes up.
  const scaleMap = {};
  const results = {};
  for (const tier of TIER_ORDER) {
    const tierAnchors = byTier[tier];
    if (!tierAnchors.length) continue;
    let prevScale = {};
    for (let pass = 1; pass <= MAX_PASSES_PER_TIER; pass++) {
      const snapshot = { ...scaleMap };
      const passResults = await runPass(tierAnchors, classes, abilityBuilds, snapshot);
      let maxMove = 0, hadPrev = false;
      for (const id of tierAnchors) {
        const r = passResults[id];
        const newScale = r.finalScale;
        if (prevScale[id] != null) {
          hadPrev = true;
          maxMove = Math.max(maxMove, Math.abs(newScale - prevScale[id]) / Math.max(prevScale[id], 1e-9));
        }
        scaleMap[id] = newScale;
        prevScale[id] = newScale;
        results[id] = r;
      }
      console.error(`tier ${tier}, pass ${pass}/${MAX_PASSES_PER_TIER}: ${tierAnchors.length} anchor(s) solved${hadPrev ? `, max scale move vs. previous pass ${(maxMove * 100).toFixed(1)}%` : ""}`);
      if (hadPrev && maxMove <= CONVERGE_MOVE) break;
    }
  }

  // Reassemble in the ORIGINAL anchor order (not solve order) so the
  // printed report and the --out JSON's own `results` array order are
  // deterministic and independent of tier-bucketing internals.
  const orderedResults = [];
  for (const id of anchors) {
    const t = sbForPlanning.BESTIARY[id];
    if (outlierResults.has(id)) {
      orderedResults.push(outlierResults.get(id));
      console.log(`${id.padEnd(28)} ${(t.dangerClass || "normal").padEnd(11)} L${levelFor(sbForPlanning, id)}  [NON-COMBAT OUTLIER -- 0 base Attack by design, never scalable into band]`);
      continue;
    }
    const r = results[id];
    orderedResults.push(r);
    printResultLine(sbForPlanning, id, r);
  }

  const leftAlone = orderedResults.filter((r) => r.leftAlone).length;
  const inBand = orderedResults.filter((r) => r.bracketed && r.inBandFull).length;
  const inBandWithinNoise = orderedResults.filter((r) => r.bracketed && !r.inBandFull).length;
  const nonCombat = orderedResults.filter((r) => r.nonCombatOutlier).length;
  const notBracketed = orderedResults.filter((r) => !r.nonCombatOutlier && !r.bracketed);
  const classBalanceFlags = orderedResults.filter((r) => r.classBalanceFlag);
  const worldBossCeilingFlags = orderedResults.filter((r) => r.worldBossCeilingFlag);
  const extremeScaleFlags = orderedResults.filter((r) => r.extremeScaleFlag);
  console.log("");
  console.log(`${orderedResults.length} creatures measured: ${leftAlone} left alone (scale 1 already in band), ${inBand} in band (median class, expected gear), ${inBandWithinNoise} in band within sample noise (+/-${(sampleNoiseAt(N_CONFIRM) * 100).toFixed(0)}pt at n=${N_CONFIRM}), ${nonCombat} non-combat outliers (0 base Attack), ${notBracketed.length} NOT BRACKETED within ${MAX_ITER} iterations.`);
  console.log(`(Dry run against today's recorded middle builds + forcePrimaryElement fire, per Step 3 -- not shipped. n_search=${N_SEARCH}, n_confirm=${N_CONFIRM}; the spec's own real run uses 300/1000.)`);

  if (notBracketed.length) {
    console.log(`\n${notBracketed.length} NOT BRACKETED (Step 3 item 7 -- no scale tested landed this creature in its approved range; no value is forced):`);
    for (const r of notBracketed) {
      const a = r.closestAbove ? `scale ${r.closestAbove.scale.toFixed(2)} (${(r.closestAbove.median * 100).toFixed(0)}%)` : "none";
      const b = r.closestBelow ? `scale ${r.closestBelow.scale.toFixed(2)} (${(r.closestBelow.median * 100).toFixed(0)}%)` : "none";
      console.log(`  ${r.id}: closest above-band ${a}, closest below-band ${b}`);
    }
  }

  if (extremeScaleFlags.length) {
    console.log(`\n${extremeScaleFlags.length} extreme-scale flag(s) (Step 3 item 6 -- scale below ${EXTREME_SCALE_MIN} or above ${EXTREME_SCALE_MAX}, for review):`);
    for (const r of extremeScaleFlags) console.log(`  ${r.id}: scale ${r.finalScale.toFixed(2)}`);
  }

  if (classBalanceFlags.length) {
    console.log(`\n${classBalanceFlags.length} class-balance flag(s) (class spread > ${(CLASS_BALANCE_FLAG_SPREAD * 100).toFixed(0)} points) -- for the Player Abilities chat, not a reason to stop solving:`);
    for (const r of classBalanceFlags) {
      console.log(`  ${r.id}: ${(r.finalConfirm.spread * 100).toFixed(0)}pt spread -- ${r.classSummary.line}`);
    }
  }

  if (worldBossCeilingFlags.length) {
    console.log(`\n${worldBossCeilingFlags.length} Build C ceiling flag(s) (world boss, Build C median >= ${(WORLD_BOSS_CEILING * 100).toFixed(0)}% -- ceiling check against the real strongest-legal-party build, never drives the search):`);
    for (const r of worldBossCeilingFlags) {
      console.log(`  ${r.id}: Build C median ${(r.buildCConfirm.median * 100).toFixed(0)}%`);
    }
  }

  if (OUT) {
    fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), seed: SEED, nSearch: N_SEARCH, nConfirm: N_CONFIRM, maxIter: MAX_ITER, abilityBuilds, results: orderedResults }, null, 2));
    console.log(`\nwrote ${OUT} (${orderedResults.length} creatures)`);
  }
}

if (require.main === module) main();

// Exported for tools/tests/phase4_4c_solver_power_scale_ledger.js's own
// gear-mode assertion, and tools/tests/phase4_solver_writeup_ledger.js's
// own summarizeClasses/sampleNoiseAt assertions -- nothing else in this
// file needs these outside main()'s own direct calls above. Re-exported
// from solve_core.js (17 Dec run-cost item moved their bodies there),
// not redefined here, so there is exactly one copy of each.
module.exports = require("./solve_core");
