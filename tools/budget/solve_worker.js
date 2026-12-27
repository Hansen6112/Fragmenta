#!/usr/bin/env node
/*
 * FRAGMENTA -- solve.js's own worker_threads entry point (17 Dec
 * run-cost item), mirroring tools/sim/sweep_worker.js's own shape
 * exactly: build this worker's OWN sandbox (buildSandbox makes a
 * brand-new vm context -- nothing shared across workers), run this
 * worker's assigned slice of anchors through the shared solveEncounter
 * (solve_core.js), post the {id: result} map back.
 *
 * Step 3 (26 Dec handoff): the unit of work is now "one anchor, against
 * a snapshot of everyone else's scale" rather than "one anchor, full
 * stop" -- main() calls this once PER PASS, PER TIER, handing in the
 * scaleMap as it stands at the start of that pass (every earlier
 * tier's final scale, plus this tier's own previous pass's scale if
 * any). solveEncounter only ever writes `id`'s own candidate scale into
 * a local copy of that map per trial -- this worker never mutates
 * workerData.scaleMap itself, and posts back a plain {id: result} map
 * for main() to fold into the NEXT pass's snapshot after every worker
 * in this pass has finished (so anchors in the same pass never see
 * each other's pass-N result until pass N+1 -- the same "escorts are
 * read-only, already-settled, single-value lookups" rule a single
 * anchor's own trial loop already follows).
 */
const { parentPort, workerData } = require("worker_threads");
const { buildSandbox } = require("../sim/sim_common");
const { levelFor, solveEncounter, eligibleAnchors } = require("./solve_core");

const { anchorIds, classes, abilityBuilds, scaleMap, nSearch, nConfirm, maxIter, seed } = workerData;
const sb = buildSandbox(true);
const out = {};
for (const id of anchorIds) {
  const t = sb.BESTIARY[id];
  const dangerClass = t.dangerClass || "normal";
  const L = levelFor(sb, id);
  const r = solveEncounter(sb, id, L, scaleMap, classes, dangerClass, abilityBuilds, { nSearch, nConfirm, maxIter, seed });
  out[id] = { ...r, dangerClass };
}
parentPort.postMessage(out);
