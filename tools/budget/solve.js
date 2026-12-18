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
 *
 * 17 Dec handoff, item 6 (run-cost item): measureEncounter/
 * solveEncounter/levelFor/familyKeyFor/eligibleAnchors/summarizeClasses/
 * sampleNoiseAt moved to solve_core.js (byte-identical bodies, SEED/
 * N_SEARCH/N_CONFIRM/MAX_ITER now explicit params instead of module-
 * level closures) so solve_worker.js can share them. main() now solves
 * anchors in parallel via worker_threads, one anchor per task (an
 * anchor's own bisection search is inherently sequential within itself
 * -- each iteration's scale choice depends on the last -- but anchors
 * are fully independent of each other, same cellSeed(seed, key) -- no
 * shared mutable RNG stream across anchors -- guarantee boss_sweep.js's
 * own worker split already relies on). Per-anchor console output is
 * now printed after every worker finishes and results are reassembled
 * in the ORIGINAL anchor order (not completion order), so the printed
 * report is byte-identical to the old sequential run's own output --
 * only WHEN each line prints changed, never its content. Confirmed by
 * a direct determinism check (same seed, same anchors, before/after
 * this split): see combat_rebuild_phase4_notes.md's run-cost section.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { Worker } = require("worker_threads");
const { buildSandbox, pickSeed } = require("../sim/sim_common");
const { eligibleAnchors, levelFor, sampleNoiseAt, WIN_BANDS, CLASS_BALANCE_FLAG_SPREAD, WORLD_BOSS_CEILING } = require("./solve_core");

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

function runWorker(anchorIds, classes) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, "solve_worker.js"), {
      workerData: { anchorIds, classes, nSearch: N_SEARCH, nConfirm: N_CONFIRM, maxIter: MAX_ITER, seed: SEED },
    });
    worker.on("message", resolve);
    worker.on("error", reject);
  });
}

async function main() {
  // 17 Dec write-up correction, item 1: "Default --maxIter is 8. Don't
  // run below it. Stitched missed at 6." The default above is already
  // 8; this only warns a caller who explicitly passes less.
  if (MAX_ITER < 8) console.error(`warning: --maxIter ${MAX_ITER} is below the spec's minimum of 8 -- Stitched needed iteration 6+ to settle at n=50; a lower cap can report a real near-miss as "not converged" when another iteration or two would have settled it`);
  const sbForPlanning = buildSandbox(true);
  const anchors = eligibleAnchors(sbForPlanning, ANCHORS_FILTER);
  const classes = sbForPlanning.CLASS_IDS;
  console.error(`anchors to solve: ${anchors.length}${ANCHORS_FILTER ? " (filtered by --anchors)" : ""}`);

  // A creature with 0 base Attack (mirrorfish, Vaelorn, and others
  // marked "not a combat creature" in their own Codex entry) can never
  // be scaled into band by power alone: "scale its overall power,
  // keep the creature's shape" means a 0 Attack stays 0 Attack at
  // every scale, so its win rate against it is 100% regardless. This
  // is a real, structural outlier, not a search failure -- flagged
  // directly rather than burning the full iteration budget (and, now,
  // a whole worker slot) to discover the same thing the Codex already
  // states. Filtered out of the worker task list entirely, same as the
  // old sequential code's own early `continue`.
  const outlierResults = new Map();
  const toSolve = [];
  for (const id of anchors) {
    const t = sbForPlanning.BESTIARY[id];
    if ((t.atk || 0) === 0) {
      const band = WIN_BANDS[t.dangerClass || "normal"];
      const L = levelFor(sbForPlanning, id);
      outlierResults.set(id, { id, familyKey: t.group || id, L, band, dangerClass: t.dangerClass || "normal", nonCombatOutlier: true, classBalanceFlag: false, inBandConfirm: false, iterations: 0 });
    } else {
      toSolve.push(id);
    }
  }

  // One worker per core (capped to the number of anchors actually left
  // to solve), each given a contiguous slice of anchor ids -- which
  // slice doesn't matter: every anchor's own RNG stream is seeded from
  // (SEED, "<id>:<cls>:<tag>"), a pure function of its own id, so no
  // anchor's result depends on which worker runs it or what order
  // workers finish in. Same chunking shape boss_sweep.js's own main()
  // already uses.
  const numWorkers = Math.max(1, Math.min(os.cpus().length, toSolve.length || 1));
  const chunks = Array.from({ length: numWorkers }, () => []);
  toSolve.forEach((id, i) => chunks[i % numWorkers].push(id));
  const nonEmptyChunks = chunks.filter((c) => c.length);
  const workerMaps = nonEmptyChunks.length ? await Promise.all(nonEmptyChunks.map((c) => runWorker(c, classes))) : [];
  const merged = Object.assign({}, ...workerMaps);

  // Reassemble in the ORIGINAL anchor order (not completion order) --
  // this is what keeps the printed report and the --out JSON's own
  // `results` array order byte-identical to the old sequential run.
  const results = [];
  for (const id of anchors) {
    const t = sbForPlanning.BESTIARY[id];
    if (outlierResults.has(id)) {
      results.push(outlierResults.get(id));
      console.log(`${id.padEnd(28)} ${(t.dangerClass || "normal").padEnd(11)} L${levelFor(sbForPlanning, id)}  [NON-COMBAT OUTLIER -- 0 base Attack by design, never scalable into band]`);
      continue;
    }
    const r = merged[id];
    results.push(r);
    const pct = ((r.finalScale - 1) * 100).toFixed(0);
    const tag = r.inBandConfirm ? "IN BAND" : (r.inBandWithinNoise ? "IN BAND WITHIN NOISE" : "NOT CONVERGED");
    const flagStr = r.classBalanceFlag ? "  [CLASS-BALANCE FLAG]" : "";
    const ceilingStr = r.worldBossCeilingFlag ? "  [BUILD C CEILING FLAG]" : "";
    console.log(
      `${id.padEnd(28)} ${(t.dangerClass || "normal").padEnd(11)} L${r.L}  family=${r.familyKey.padEnd(16)} scale1 median=${(r.scale1.median * 100).toFixed(0)}% spread=${(r.scale1.spread * 100).toFixed(0)}pt` +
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
// file needs these outside main()'s own direct calls above. Re-exported
// from solve_core.js (17 Dec run-cost item moved their bodies there),
// not redefined here, so there is exactly one copy of each.
module.exports = require("./solve_core");
