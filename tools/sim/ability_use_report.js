#!/usr/bin/env node
/*
 * FRAGMENTA -- ability_use_report.js (task #35, "AbilityUses
 * instrumentation", 24 Dec handoff).
 *
 * Tyler's own ruling: "No class verdicts from n=20 against a single
 * anchor. Before any balance measurement, show abilityUses per active
 * for every tree's reference build. Every active should fire." This is
 * that report -- a diagnostic pass run BEFORE the real milestone
 * balance_gate run (task #36), not a replacement for it. n defaults to
 * 100 (enough to see real signal on a 0%-use active without the cost of
 * a full milestone run's own n>=300).
 *
 *   node tools/sim/ability_use_report.js [--n 100] [--anchor highway_captain] [--seed 4242] [--builds warrior:bulwark,scout:lancer] [--json <file>]
 *
 * For each build (default: all 15 real base-tree builds from
 * referenceAbilityBuildSpecs(), i.e. every (class, visible tree)
 * pair -- --builds narrows to a comma list of "class:treeId" for a
 * quick check), runs N fights of runFightSensible against one fixed
 * anchor (party:true, the legal full party, asSpawned -- same shape
 * balance_gate's own cells use) and sums every fight's own abilityUses
 * map. Reports, for every real active node id that tree actually has
 * (abilitytrees.js), its total use count across the N fights --
 * INCLUDING explicit 0s, never silently omitted, since a 0 is exactly
 * the finding this report exists to surface. Separately flags any
 * active with no REFERENCE_POLICY row at all (structurally unreachable
 * by sensibleClassAction, a different failure mode than "has a row but
 * the row's own condition never holds").
 *
 * --builds also accepts an advanced-tree id (e.g. "warrior:berserker")
 * to test the same report against a build outside the real 15 -- this
 * is how the "uniform 50/55%, abilities not being used" symptom gets
 * checked directly, not just inferred from REFERENCE_POLICY's own
 * static content.
 */
const { buildSandbox, cellSeed } = require("./sim_common");
const { REFERENCE_POLICY } = require("./reference_policy");

const args = process.argv.slice(2);
const argVal = (flag, def) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : def; };
const N = Number(argVal("--n", 100));
const ANCHOR = argVal("--anchor", "highway_captain");
const SEED = Number(argVal("--seed", 4242)) >>> 0;
const BUILDS_FILTER = argVal("--builds", null);
const JSON_OUT = argVal("--json", null);

const sb = buildSandbox();

function activesForTree(classId, treeId) {
  const tree = sb.G("getTreeById")(classId, treeId);
  if (!tree) return [];
  return tree.nodes.filter((n) => n.ability).map((n) => n.id);
}

function levelFor(id) {
  const t = sb.BESTIARY[id];
  if (t.levelRange) return Math.round((t.levelRange[0] + t.levelRange[1]) / 2);
  const SPAWN_RARITIES = sb.G("SPAWN_RARITIES");
  const r = SPAWN_RARITIES[t.spawnRarity || "common"];
  return Math.round((r.levelMin + Math.min(r.levelMax, 25)) / 2);
}

function runBuild(classId, treeId) {
  const actives = activesForTree(classId, treeId);
  const policyRows = REFERENCE_POLICY[classId] || [];
  const policyIds = new Set(policyRows.map((r) => r.ability));
  const L = levelFor(ANCHOR);
  sb.seedRandom(cellSeed(SEED, `${classId}:${treeId}`));
  const totals = {};
  for (const id of actives) totals[id] = 0;
  let fightsRun = 0, fightsWon = 0, totalRounds = 0, basicAttacks = 0;
  for (let i = 0; i < N; i++) {
    const r = sb.runFightSensible({
      cls: classId, L, spawn: ANCHOR, party: true, spawnMode: "asSpawned", maxRounds: 100,
      gearFn: (lvl, primary, treeIdArg) => sb.gearExpected(lvl, primary, treeIdArg), abilityBuildPrimaryTree: treeId,
    });
    if (!r) continue;
    fightsRun++;
    if (r.won) fightsWon++;
    totalRounds += r.rounds;
    for (const [k, v] of Object.entries(r.abilityUses || {})) {
      if (k in totals) totals[k] += v;
      else totals[k] = (totals[k] || 0) + v; // an ability outside this tree's own active list (e.g. $primaryElement) -- tracked too, just not in `actives`
    }
  }
  return { classId, treeId, actives, policyIds, totals, fightsRun, fightsWon, totalRounds, L };
}

function reportBuild(res) {
  const { classId, treeId, actives, policyIds, totals, fightsRun, fightsWon, totalRounds } = res;
  console.log(`\n=== ${classId}:${treeId}  (L${res.L}, anchor ${ANCHOR}, n=${fightsRun}, won ${fightsWon}/${fightsRun}, avg rounds ${(totalRounds / Math.max(1, fightsRun)).toFixed(1)}) ===`);
  if (actives.length === 0) {
    console.log("  (no active/ability-bearing nodes on this tree)");
    return { classId, treeId, rows: [] };
  }
  const rows = [];
  for (const id of actives) {
    const uses = totals[id] || 0;
    const hasRow = policyIds.has(id);
    let flag = "";
    if (!hasRow) flag = "NO REFERENCE_POLICY ROW -- structurally unreachable";
    else if (uses === 0) flag = "has a row, but 0 uses this run -- see written report for likely cause (condition/cooldown/priority-order/gear)";
    console.log(`  ${id.padEnd(28)} uses=${String(uses).padStart(5)}  ${hasRow ? "[policy row: yes]" : "[policy row: NO]"}${flag ? "  <-- " + flag : ""}`);
    rows.push({ id, uses, hasRow });
  }
  return { classId, treeId, rows };
}

let specs;
if (BUILDS_FILTER) {
  specs = BUILDS_FILTER.split(",").map((s) => {
    const [classId, treeId] = s.trim().split(":");
    return { classId, treeId };
  });
} else {
  specs = sb.G("CLASS_TREES") ? Object.keys(sb.G("CLASS_TREES")).filter((c) => c !== "stub_class").flatMap((classId) =>
    sb.G("getClassTrees")(classId).filter((t) => t.kind === "visible").map((t) => ({ classId, treeId: t.id }))
  ) : [];
}

console.error(`seed: ${SEED}, anchor: ${ANCHOR}, n: ${N}, builds: ${specs.length}`);

const out = [];
for (const { classId, treeId } of specs) {
  const res = runBuild(classId, treeId);
  out.push(reportBuild(res));
}

if (JSON_OUT) {
  require("fs").writeFileSync(JSON_OUT, JSON.stringify({ seed: SEED, anchor: ANCHOR, n: N, builds: out }, null, 2));
  console.error(`wrote ${JSON_OUT}`);
}
