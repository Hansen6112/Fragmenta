#!/usr/bin/env node
/*
 * FRAGMENTA -- solve.js's own worker_threads entry point (17 Dec
 * run-cost item), mirroring tools/sim/sweep_worker.js's own shape
 * exactly: build this worker's OWN sandbox (buildSandbox makes a
 * brand-new vm context -- nothing shared across workers), run this
 * worker's assigned slice of anchors through the shared solveEncounter
 * (solve_core.js), post the {id: result} map back.
 *
 * Unlike boss_sweep.js's own cells (one flat independent task each),
 * solve.js's own unit of work is a whole ANCHOR: solveEncounter's
 * bisection search is inherently sequential WITHIN one anchor (each
 * iteration's scale choice depends on the previous iteration's
 * result), so an anchor can't be split further -- but every anchor is
 * fully independent of every other one (different family, different
 * seed-derived RNG stream via cellSeed(seed, "<id>:<cls>:<tag>"), no
 * shared mutable state except sb.setPowerScale's own global, which
 * solveEncounter already resets to {null, 1} after every measure call
 * and which only ever matters within one worker's own single-threaded
 * sandbox anyway). So the parallel unit here is "one anchor, start to
 * finish," not "one fight" or "one class."
 */
const { parentPort, workerData } = require("worker_threads");
const { buildSandbox } = require("../sim/sim_common");
const { levelFor, familyKeyFor, solveEncounter, WIN_BANDS } = require("./solve_core");

const { anchorIds, classes, nSearch, nConfirm, maxIter, seed } = workerData;
const sb = buildSandbox(true);
const out = {};
for (const id of anchorIds) {
  const t = sb.BESTIARY[id];
  const band = WIN_BANDS[t.dangerClass || "normal"];
  const L = levelFor(sb, id);
  const familyKey = familyKeyFor(sb, id);
  const r = solveEncounter(sb, id, familyKey, classes, L, band, t.dangerClass || "normal", { nSearch, nConfirm, maxIter, seed });
  out[id] = { ...r, dangerClass: t.dangerClass || "normal" };
}
parentPort.postMessage(out);
