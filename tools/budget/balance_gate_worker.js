#!/usr/bin/env node
/*
 * FRAGMENTA -- balance_gate.js's own worker_threads entry point (17 Dec
 * run-cost item), mirroring tools/sim/sweep_worker.js's own shape:
 * build this worker's OWN sandbox, run this worker's assigned slice of
 * tasks through the shared runAnchorClassCell/runHeatedMistCell
 * (balance_gate_core.js), post the {key: result} map back.
 *
 * Three task shapes, dispatched by `task.type`:
 *   "cell": one (anchor, class) pair -- the gate's main per-anchor
 *     per-class loop (party + solo, plus a Build C ceiling pass for a
 *     world_boss anchor).
 *   "heatedMist": one class's worth of the Heated Mist damage-share
 *     pass (always against ancientSkrelDrak, item 4).
 *   "ambush": one (anchor, class, ambushState) triple -- Formation/
 *     Ambush spec v0.2 step 6's own informational cells ("party
 *     ambushes"/"enemy ambushes" for Normal and Elite).
 * All three are fully independent of every other task (cellSeed(seed, key)
 * is a pure function of the task's own key, same guarantee boss_sweep.js's
 * and solve.js's own worker splits already rely on), so which worker
 * runs which task, and in what order, never changes any task's result.
 */
const { parentPort, workerData } = require("worker_threads");
const { buildSandbox } = require("../sim/sim_common");
const { runAnchorClassCell, runHeatedMistCell, runAmbushInformationalCell } = require("./balance_gate_core");

const { tasks, n, seed } = workerData;
const sb = buildSandbox(true);
const out = {};
for (const t of tasks) {
  if (t.type === "cell") {
    out[t.key] = runAnchorClassCell(sb, t.anchorId, t.cls, t.L, t.isWorldBoss, n, seed);
  } else if (t.type === "heatedMist") {
    out[t.key] = runHeatedMistCell(sb, t.anchorId, t.cls, t.L, n, seed);
  } else if (t.type === "ambush") {
    out[t.key] = runAmbushInformationalCell(sb, t.anchorId, t.cls, t.L, n, seed, t.ambushState);
  }
}
parentPort.postMessage(out);
