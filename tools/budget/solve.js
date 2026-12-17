#!/usr/bin/env node
/*
 * FRAGMENTA -- solve.js (Phase 4 Step 4c: the enemy power solver, per
 * fragmenta-combat-phase4-spec_1.md v0.4 §4 "4a. Enemy power budget",
 * §6 step 4c, and Tyler's 14 Dec follow-up ruling §4).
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
 * power. The solver's own lever (sim_common.js's setPowerScale) is a
 * harness-only hook that multiplies ONLY hp/atk/def post-computation,
 * for exactly the one FAMILY under test, never touching js/.
 *
 * 14 Dec follow-up ruling (§4), three changes from the first 4c dry run:
 * - "The unit measured is an encounter, rolled through the real
 *   rollEncounterGroup... Solitary creatures are measured alone because
 *   that's how they spawn. Pack and squad creatures are measured in
 *   their groups." Every fight below runs spawnMode "asSpawned" (the
 *   real, unmodified roll) rather than forcing "alone" -- for a
 *   solitary anchor this is already equivalent to alone (step 4d §1's
 *   own gate), so nothing special-cases that case here.
 * - "The scale applies to the anchor creature, and to pack/squad
 *   members of the same `group` together, so a family moves as one."
 *   setPowerScale is now called with the anchor's own `group` field (or
 *   its bare id, for a family of one), not the bare anchor id alone.
 * - "The middle class: solve so the median of the five classes' win
 *   rates lands in band, replacing 'every class in band'. Report the
 *   class spread (best minus worst) for every creature. Spread > 15
 *   points marks a class-balance flag... not a reason to stop solving."
 *   The search below is a plain monotonic bisection on the MEDIAN class
 *   win rate -- much simpler than the first cut's classAsymmetric
 *   detection, which this ruling explicitly retires.
 *
 * "The target comes from the encounter class (its strongest member, per
 * P4-1)" -- an escort can never outrank its own anchor (the existing
 * rank-cap in rollEncounterGroup, untouched by any of this), so the
 * anchor's own dangerClass IS always the encounter's strongest member;
 * using it directly for the band is equivalent to recomputing
 * determineEncounterClass per fight, and far cheaper.
 *
 * THIS IS STILL A DRY RUN, NOT A SHIP: "Nothing ships until the player
 * side lands (spec §6)." Nothing here writes to js/data/bestiary.js or
 * any other production file; the output is a proposed-scale diff for
 * Tyler to review, same as the spec's own "Output: proposed stats per
 * creature, as a diff for review."
 *
 * 15 Dec fix (Tyler, a gap in his own 14 Dec handoff): every fight
 * below was running on sim_common.js's default gear (gearFor,
 * best-in-tier), because nothing here ever passed a gearFn override --
 * but P4-4's own targets are set against the EXPECTED-gear profile
 * (gearExpected). "Better gear is meant to beat the target, not define
 * it." Every scale solved before this fix was solved against the wrong
 * gear and is void. The search/confirm passes now pass gearFn:
 * gearExpected explicitly; a separate best-gear pass (still gearFor,
 * still measured, never driving the search) is reported alongside
 * purely as a ceiling check -- the spec's own world-boss ceiling rule
 * ("world bosses below 90% against Build C") is checked against THIS
 * number, not the expected-gear one.
 *
 * 17 Dec write-up corrections (Tyler, "work while the ability trees are
 * pending" handoff, item 1):
 * - The per-creature "which classes are high/low" line is now
 *   generated from the confirm-pass table (summarizeClasses below),
 *   not hand-written prose in a report -- three hand-written summaries
 *   in a row had already contradicted their own tables.
 * - A median miss within sample noise at N_CONFIRM (sampleNoiseAt
 *   below, calibrated to "about +/-7-10 points at n=50") is reported
 *   as "IN BAND WITHIN NOISE", not "NOT CONVERGED" -- the solver
 *   targets the median class, and a miss inside the noise band isn't
 *   evidence the median itself is actually out of band, just that this
 *   particular sample landed near the edge.
 * - This file's own --maxIter default is already 8 (the spec's
 *   minimum); main() now warns if a caller passes something lower.
 *
 * 17 Dec handoff, item 3: the ceiling pass now runs against the real
 * Build C (sim_common.js's buildC -- the legal-loadout path from Phase
 * 2 R1, Tyler's own 29 Nov-accepted "strongest legal ally build"), not
 * gearFor's raw-stat picks. Every "best-gear ceiling" label above is
 * now "Build C ceiling".
 */
const fs = require("fs");
const { buildSandbox, pickSeed, cellSeed } = require("../sim/sim_common");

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

// Same P4-1 win-rate bands balance_gate.js gates on -- this solver only
// drives off the win-rate band (the direct lever power-scaling moves);
// the Mercenary/Companion death ceilings are measured and reported at
// the final scale for visibility, not used to steer the search (a
// power-scale change moves win rate directly, but ally deaths are a
// function of the Fading/injury mechanics, which this lever doesn't
// touch at all).
const WIN_BANDS = {
  normal: { winMin: 0.92, winMax: 0.98 },
  elite: { winMin: 0.75, winMax: 0.90 },
  boss: { winMin: 0.50, winMax: 0.75 },
  world_boss: { winMin: 0.25, winMax: 0.50 },
};
// §4 (14 Dec): "Spread > 15 points marks a class-balance flag."
const CLASS_BALANCE_FLAG_SPREAD = 0.15;
// Spec: world bosses stay below 90% against Build C (the strongest
// legal party, sim_common.js's buildC -- 17 Dec handoff, item 3) --
// checked against the Build C ceiling pass's own median win rate,
// never against the expected-gear one that drives the search.
const WORLD_BOSS_CEILING = 0.90;

// 17 Dec write-up correction, item 1: which class is highest/lowest,
// generated from the actual table instead of hand-written prose that
// has drifted from it three times in a row.
function summarizeClasses(perClass) {
  const entries = Object.entries(perClass).filter(([, v]) => v != null).sort((a, b) => a[1] - b[1]);
  if (!entries.length) return { highest: null, lowest: null, line: "no class data" };
  const lowest = entries[0], highest = entries[entries.length - 1];
  const pct = (v) => (v * 100).toFixed(0) + "%";
  const line = lowest[0] === highest[0]
    ? `${highest[0]} only (${pct(highest[1])})`
    : `${highest[0]} highest (${pct(highest[1])}), ${lowest[0]} lowest (${pct(lowest[1])})`;
  return { highest: { cls: highest[0], rate: highest[1] }, lowest: { cls: lowest[0], rate: lowest[1] }, line };
}

// 17 Dec write-up correction, item 1: "the solver targets the median
// class... a miss means the median isn't in band yet. If the miss is
// inside the sample noise (about +/-7-10 points at n=50), report it as
// 'in band within noise', not as a failure." A plain binomial-
// proportion standard-error half-width (worst case p=0.5: sqrt(0.25/n)
// is ~7.1pts at n=50) scaled up slightly (x1.4, ~9.9pts at n=50) to sit
// inside the stated 7-10pt range rather than at its floor, and scales
// sanely to other --nConfirm values instead of hardcoding one n.
function sampleNoiseAt(n) {
  return 1.4 * Math.sqrt(0.25 / n);
}

// Same median-of-own-levelRange-or-flat-rarity-band convention
// boss_sweep.js's/balance_gate.js's own levelFor already uses.
function levelFor(sb, id) {
  const t = sb.BESTIARY[id];
  if (t.levelRange) return Math.round((t.levelRange[0] + t.levelRange[1]) / 2);
  const SPAWN_RARITIES = sb.G("SPAWN_RARITIES");
  const r = SPAWN_RARITIES[t.spawnRarity || "common"];
  return Math.round((r.levelMin + Math.min(r.levelMax, 25)) / 2);
}

// §4: "The scale applies to the anchor creature, and to pack/squad
// members of the same `group` together" -- same familyKey shape
// sim_common.js's own setPowerScale now expects (template.group ||
// bestiaryId), computed here from the ANCHOR's own template specifically
// (every eligible packmate shares that exact group string, by
// poolmatesFor's own faction+group matching rule).
function familyKeyFor(sb, id) {
  const t = sb.BESTIARY[id];
  return t.group || id;
}

function eligibleAnchors(sb) {
  let ids = Object.entries(sb.BESTIARY)
    .filter(([, t]) => !t.scriptedOnly && !t.friendly && !t.special && !t.statsAreFinal && WIN_BANDS[t.dangerClass || "normal"])
    .map(([id]) => id);
  if (ANCHORS_FILTER) {
    const want = new Set(ANCHORS_FILTER.split(",").map((s) => s.trim()));
    ids = ids.filter((id) => want.has(id));
  }
  return ids;
}

function median(sortedAsc) {
  if (!sortedAsc.length) return null;
  const mid = Math.floor((sortedAsc.length - 1) / 2);
  return sortedAsc[mid];
}

// Measures one ENCOUNTER (the anchor as it actually spawns -- escorted,
// if its own spawnGroup/budget says so; alone, if "solitary") against
// the P4-4 reference party, at one power scale applied to the anchor's
// whole family, for every class -- the per-class win rates (plus pooled
// ally-death stats at this scale, for reporting only) that drive the
// search.
// gearMode "expected" (default) is what P4-4's own targets are set
// against (sim_common.js's gearExpected) -- "better gear is meant to
// beat the target, not define it." gearMode "best" (gearFor,
// best-in-tier) is never passed to this function by the search/
// bisection itself -- kept only for tools/tests/phase4_4c_solver_power_scale_ledger.js's
// own direct assertion that it exists and calls gearFor. gearMode
// "buildC" (sim_common.js's buildC -- 17 Dec handoff, item 3) is what
// solveEncounter's own ceiling-check pass actually runs now: the
// spec's real "strongest legal party" (P4-4), not gearFor's raw-stat
// picks. Reported but never drives convergence either way.
function measureEncounter(sb, id, familyKey, L, scale, n, tag, classes, gearMode) {
  sb.setPowerScale(familyKey, scale);
  const useBuildC = gearMode === "buildC";
  const gearFn = gearMode === "best" ? (lvl, primary) => sb.gearFor(lvl, primary) : (lvl, primary) => sb.gearExpected(lvl, primary);
  const perClass = {};
  let compWF = 0, mercWF = 0, nWonOrFled = 0, compLost = 0, mercLost = 0, nLost = 0;
  let sawLight = 0, sawTotal = 0;
  for (const cls of classes) {
    sb.seedRandom(cellSeed(SEED, `${id}:${cls}:${tag}`));
    let wins = 0, total = 0;
    for (let i = 0; i < n; i++) {
      const r = useBuildC
        ? sb.runFightSensible({ cls, L, spawn: id, spawnMode: "asSpawned", maxRounds: 100, useBuildC: true })
        : sb.runFightSensible({ cls, L, spawn: id, party: true, spawnMode: "asSpawned", maxRounds: 100, gearFn });
      if (!r) continue;
      total++;
      sawTotal++;
      if (r.encounterWasLight) sawLight++;
      if (r.won) wins++;
      if (!r.diedThisFight) { nWonOrFled++; compWF += r.companionDeaths; mercWF += r.mercenaryDeaths; }
      else { nLost++; compLost += r.companionDeaths; mercLost += r.mercenaryDeaths; }
    }
    perClass[cls] = total ? wins / total : null;
  }
  sb.setPowerScale(null, 1);
  const rates = Object.values(perClass).filter((v) => v != null).sort((a, b) => a - b);
  return {
    perClass,
    median: median(rates),
    min: rates.length ? rates[0] : null,
    max: rates.length ? rates[rates.length - 1] : null,
    spread: rates.length ? rates[rates.length - 1] - rates[0] : null,
    lightFraction: sawTotal ? sawLight / sawTotal : null,
    companionDeathsPerFightWonOrFled: nWonOrFled ? compWF / nWonOrFled : null,
    mercenaryDeathsPerFightWonOrFled: nWonOrFled ? mercWF / nWonOrFled : null,
    companionDeathsPerFightLost: nLost ? compLost / nLost : null,
    mercenaryDeathsPerFightLost: nLost ? mercLost / nLost : null,
  };
}

// The search itself: an expanding bracket (double/halve scale until the
// band is straddled by the MEDIAN class) followed by geometric-mean
// bisection -- a plain monotonic root-find on one number now (median
// win rate vs. scale), since §4's "solve to the median" retires the
// first cut's classAsymmetric handling entirely.
function solveEncounter(sb, id, familyKey, cls_all, L, band, dangerClass) {
  const history = [];
  let iter = 0;
  function measure(scale, tag) {
    const m = measureEncounter(sb, id, familyKey, L, scale, N_SEARCH, tag, cls_all, "expected");
    history.push({ iter, scale, ...m });
    return m;
  }
  let scale = 1;
  let m = measure(scale, `iter${iter}`);
  let lo = scale, hi = scale;
  if (m.median > band.winMax) {
    while (m.median > band.winMax && iter < MAX_ITER) { iter++; hi *= 2; m = measure(hi, `iter${iter}`); }
    lo = hi / 2;
  } else if (m.median < band.winMin) {
    while (m.median < band.winMin && iter < MAX_ITER) { iter++; lo /= 2; m = measure(lo, `iter${iter}`); }
    hi = lo * 2;
  }
  let bestScale = history[history.length - 1].scale;
  let best = history[history.length - 1];
  let inBand = best.median != null && best.median >= band.winMin && best.median <= band.winMax;
  while (!inBand && iter < MAX_ITER && Math.abs(hi - lo) > 1e-6) {
    iter++;
    const mid = Math.sqrt(lo * hi);
    m = measure(mid, `iter${iter}`);
    if (m.median > band.winMax) lo = mid;
    else if (m.median < band.winMin) hi = mid;
    else { best = m; bestScale = mid; inBand = true; break; }
    best = m; bestScale = mid;
  }
  const confirm = measureEncounter(sb, id, familyKey, L, bestScale, N_CONFIRM, "confirm", cls_all, "expected");
  const inBandConfirm = confirm.median != null && confirm.median >= band.winMin && confirm.median <= band.winMax;
  const noise = sampleNoiseAt(N_CONFIRM);
  const inBandWithinNoise = !inBandConfirm && confirm.median != null &&
    confirm.median >= band.winMin - noise && confirm.median <= band.winMax + noise;
  const classBalanceFlag = confirm.spread != null && confirm.spread > CLASS_BALANCE_FLAG_SPREAD;
  const classSummary = confirm.perClass ? summarizeClasses(confirm.perClass) : null;
  // Ceiling check only, at the scale the EXPECTED-gear pass above
  // settled on -- never fed back into the search. Spec's own rule:
  // world bosses stay below 90% against Build C, the real strongest
  // legal party (item 3, 17 Dec handoff).
  const buildCConfirm = measureEncounter(sb, id, familyKey, L, bestScale, N_CONFIRM, "confirm-buildc", cls_all, "buildC");
  const worldBossCeilingFlag = dangerClass === "world_boss" && buildCConfirm.median != null && buildCConfirm.median >= WORLD_BOSS_CEILING;
  return {
    id, familyKey, L, band, iterations: iter,
    scale1: history[0], finalScale: bestScale, finalSearch: best, finalConfirm: confirm, buildCConfirm,
    inBandConfirm, inBandWithinNoise, classBalanceFlag, classSummary, worldBossCeilingFlag, history,
  };
}

async function main() {
  // 17 Dec write-up correction, item 1: "Default --maxIter is 8. Don't
  // run below it. Stitched missed at 6." The default above is already
  // 8; this only warns a caller who explicitly passes less.
  if (MAX_ITER < 8) console.error(`warning: --maxIter ${MAX_ITER} is below the spec's minimum of 8 -- Stitched needed iteration 6+ to settle at n=50; a lower cap can report a real near-miss as "not converged" when another iteration or two would have settled it`);
  const sb = buildSandbox(true);
  const anchors = eligibleAnchors(sb);
  const classes = sb.CLASS_IDS;
  console.error(`anchors to solve: ${anchors.length}${ANCHORS_FILTER ? " (filtered by --anchors)" : ""}`);

  const results = [];
  for (const id of anchors) {
    const t = sb.BESTIARY[id];
    const band = WIN_BANDS[t.dangerClass || "normal"];
    const L = levelFor(sb, id);
    const familyKey = familyKeyFor(sb, id);
    // A creature with 0 base Attack (mirrorfish, Vaelorn, and others
    // marked "not a combat creature" in their own Codex entry) can never
    // be scaled into band by power alone: "scale its overall power,
    // keep the creature's shape" means a 0 Attack stays 0 Attack at
    // every scale, so its win rate against it is 100% regardless. This
    // is a real, structural outlier, not a search failure -- flagged
    // directly rather than burning the full iteration budget to
    // discover the same thing the Codex already states.
    if ((t.atk || 0) === 0) {
      results.push({ id, familyKey, L, band, dangerClass: t.dangerClass || "normal", nonCombatOutlier: true, classBalanceFlag: false, inBandConfirm: false, iterations: 0 });
      console.log(`${id.padEnd(28)} ${(t.dangerClass || "normal").padEnd(11)} L${L}  [NON-COMBAT OUTLIER -- 0 base Attack by design, never scalable into band]`);
      continue;
    }
    const r = solveEncounter(sb, id, familyKey, classes, L, band, t.dangerClass || "normal");
    results.push({ ...r, dangerClass: t.dangerClass || "normal" });
    const pct = ((r.finalScale - 1) * 100).toFixed(0);
    const tag = r.inBandConfirm ? "IN BAND" : (r.inBandWithinNoise ? "IN BAND WITHIN NOISE" : "NOT CONVERGED");
    const flagStr = r.classBalanceFlag ? "  [CLASS-BALANCE FLAG]" : "";
    const ceilingStr = r.worldBossCeilingFlag ? "  [BUILD C CEILING FLAG]" : "";
    console.log(
      `${id.padEnd(28)} ${(t.dangerClass || "normal").padEnd(11)} L${L}  family=${familyKey.padEnd(16)} scale1 median=${(r.scale1.median * 100).toFixed(0)}% spread=${(r.scale1.spread * 100).toFixed(0)}pt` +
      `  -> scale ${r.finalScale.toFixed(2)} (${pct >= 0 ? "+" : ""}${pct}% power)  confirm(n=${N_CONFIRM}, expected gear) median=${r.finalConfirm.median != null ? (r.finalConfirm.median * 100).toFixed(0) : "?"}%` +
      ` spread=${r.finalConfirm.spread != null ? (r.finalConfirm.spread * 100).toFixed(0) : "?"}pt  [${tag}]${flagStr}  (${r.iterations} iter)` +
      `  |  Build C ceiling median=${r.buildCConfirm.median != null ? (r.buildCConfirm.median * 100).toFixed(0) : "?"}%${ceilingStr}` +
      (r.classSummary ? `  |  ${r.classSummary.line}` : "")
    );
  }

  const inBand = results.filter((r) => r.inBandConfirm).length;
  const inBandWithinNoise = results.filter((r) => r.inBandWithinNoise).length;
  const nonCombat = results.filter((r) => r.nonCombatOutlier).length;
  const classBalanceFlags = results.filter((r) => r.classBalanceFlag);
  const worldBossCeilingFlags = results.filter((r) => r.worldBossCeilingFlag);
  const notConverged = results.length - inBand - inBandWithinNoise - nonCombat;
  console.log("");
  console.log(`${results.length} creatures measured: ${inBand} in band (median class, expected gear), ${inBandWithinNoise} in band within sample noise (+/-${(sampleNoiseAt(N_CONFIRM) * 100).toFixed(0)}pt at n=${N_CONFIRM}), ${nonCombat} non-combat outliers (0 base Attack), ${notConverged} not converged within ${MAX_ITER} iterations.`);
  console.log(`(Dry run against today's sensible reference player, per §6 step 4c -- not shipped. n_search=${N_SEARCH}, n_confirm=${N_CONFIRM}; the spec's own real run uses 300/1000.)`);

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
    fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), seed: SEED, nSearch: N_SEARCH, nConfirm: N_CONFIRM, maxIter: MAX_ITER, results }, null, 2));
    console.log(`\nwrote ${OUT} (${results.length} creatures)`);
  }
}

if (require.main === module) main();

// Exported for tools/tests/phase4_4c_solver_power_scale_ledger.js's own
// gear-mode assertion, and tools/tests/phase4_solver_writeup_ledger.js's
// own summarizeClasses/sampleNoiseAt assertions -- nothing else in this
// file needs these outside main()'s own direct calls above.
module.exports = { measureEncounter, solveEncounter, summarizeClasses, sampleNoiseAt };
