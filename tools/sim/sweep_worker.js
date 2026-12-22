#!/usr/bin/env node
/*
 * FRAGMENTA -- boss_sweep.js's own worker_threads entry point.
 *
 * Takes its slice of cells via workerData ({ switchOn, r1On, seed, n,
 * tasks }), builds its OWN sandbox (buildSandbox makes a brand-new vm
 * context and copies Math fresh each call -- nothing shared across
 * sandboxes, so each worker having its own is just as isolated as two
 * separate process invocations would be), runs its assigned cells
 * through the same runCell sim_common.js exports, and posts the
 * {key: result} map back. boss_sweep.js's own main() is the only thing
 * that knows the ORIGINAL cell order -- this file never needs to,
 * since cellSeed is a pure function of (masterSeed, key), not of
 * execution order.
 *
 * r1On (28 Nov, Tyler's own request item 2) toggles COMBAT_UNIFY.R1 on
 * THIS worker's own sandbox -- a plain boolean, safe across the
 * postMessage boundary (unlike a gearFn, which is why gearMode travels
 * per-cell as a string on cellSpec instead, read inside runCell itself).
 *
 * coverMitigation (18 Dec, Tyler's own milestone-run request) -- a
 * number (or null, meaning "don't touch it"), same postMessage-safe
 * reasoning -- calls setCoverIncomingMitigationOverride on THIS
 * worker's own sandbox before any cell runs.
 */
const { parentPort, workerData } = require("worker_threads");
const { buildSandbox, runCell } = require("./sim_common");

const { switchOn, r1On, r2On, r3On, coverMitigation, seed, n, tasks } = workerData;
const sb = buildSandbox(switchOn);
sb.G("COMBAT_UNIFY").R1 = !!r1On;
sb.G("COMBAT_UNIFY").R2 = !!r2On;
sb.G("COMBAT_UNIFY").R3 = !!r3On;
if (coverMitigation != null) sb.G("setCoverIncomingMitigationOverride")(coverMitigation);
const out = {};
for (const t of tasks) {
  const r = runCell(sb, t.cls, t.L, t.cellSpec, t.key, seed, n);
  r.L = t.L;
  if (t.tier != null) r.tier = t.tier;
  out[t.key] = r;
}
parentPort.postMessage(out);
