// Phase 4: real Build C for the world-boss ceiling (17 Dec handoff,
// item 3). Plain Node ledger (no Playwright) -- requires the real
// sandboxed engine via sim_common.js's buildSandbox, same as the other
// sim-backed ledgers.
//
// Three things to prove, per the handoff's own "Done when":
//   1. sim_common.js's buildC equips exactly what it's documented to:
//      player + Hadrian + the Mercenary on gearFor (best-in-tier),
//      Kessa on the real, named Build C loadout -- not gearFor.
//   2. The solver's ceiling pass (tools/budget/solve.js) actually
//      drives through buildC, not gearFor's raw-stat picks -- spied
//      directly on the call, not inferred from a win-rate number that
//      could have a dozen other causes (same discipline
//      phase4_4c_solver_power_scale_ledger.js's own gear-mode spies
//      use).
//   3. solveEncounter's own worldBossCeilingFlag is computed from that
//      real Build C measurement.
const { buildSandbox } = require("../sim/sim_common.js");

// 17 Dec run-cost item: measureEncounter/solveEncounter moved to
// solve_core.js and no longer read nSearch/nConfirm/maxIter/seed from
// solve.js's own module-level consts (those stayed module-level there,
// but only main()'s own CLI/worker-orchestration code reads them now) --
// every call below passes them explicitly instead. measureEncounter's
// own `n`/seed were already (and still are) real per-call parameters.
const { measureEncounter, solveEncounter } = require("../budget/solve.js");

// Step 3 (26 Dec handoff): measureEncounter/solveEncounter's own
// signatures changed shape (a per-creature scaleMap replaces the
// retired familyKey/scale pair; a required abilityBuilds map replaces
// the old unlearned-by-default reference player; solveEncounter now
// derives its own band from dangerClass via WIN_BANDS instead of
// taking one as a parameter) -- every call below updated to match,
// same assertions otherwise.
const TEST_ABILITY_BUILDS = { warrior: "onslaught" };
const TEST_ABILITY_BUILDS_ALL = { warrior: "onslaught", scout: "lancer", apothecary: "toxins", mage: "evocation", bruise: "slipstream" };

const ledger = [];
function record(code, description, fn) {
  let passed = false, errors = 0, detail = null;
  try {
    const ok = fn();
    passed = ok && typeof ok === "object" && "pass" in ok ? !!ok.pass : !!ok;
    detail = ok;
  } catch (e) {
    errors++;
    detail = { error: e.message, stack: (e.stack || "").split("\n").slice(0, 5).join(" / ") };
  }
  ledger.push({ code, description, pass: passed && errors === 0, errors, detail });
}

record("P4BC-BUILDC-KESSA-CARRIES-NAMED-LOADOUT-01", "buildC equips Kessa with the real, named Build C loadout (Loom of Destinies mainhand, Verdant Aegis offhand, both trinkets) -- not a gearFor pick", () => {
  const sb = buildSandbox();
  const s = sb.makePlayer("warrior", 30);
  sb.buildC(s, 30);
  const kessa = s.party.find((a) => a.defId === "kessa");
  return {
    pass: !!kessa && kessa.equipment.mainhand === "Loom of Destinies" && kessa.equipment.offhand === "Verdant Aegis" &&
      Array.isArray(kessa.equipment.trinkets) && kessa.equipment.trinkets.includes("General's Standard") && kessa.equipment.trinkets.includes("Keystone of Endurance"),
    kessaMainhand: kessa && kessa.equipment.mainhand, kessaTrinkets: kessa && kessa.equipment.trinkets,
  };
});

record("P4BC-BUILDC-HADRIAN-AND-MERC-STAY-ON-GEARFOR-01", "buildC equips Hadrian and the generic Mercenary via gearFor (best-in-tier), the same gear sim_common's own gearFor(L, 'atk') returns directly -- Build C's curated loadout is Kessa's alone", () => {
  const sb = buildSandbox();
  const s = sb.makePlayer("warrior", 30);
  sb.buildC(s, 30);
  const hadrian = s.party.find((a) => a.defId === "hadrian");
  const merc = s.party.find((a) => a.defId === "__sim_merc_fill");
  const expectedGear = sb.gearFor(30, "atk");
  return {
    pass: !!hadrian && !!merc && hadrian.equipment.mainhand === expectedGear.mainhand && merc.equipment.mainhand === expectedGear.mainhand,
    hadrianMainhand: hadrian && hadrian.equipment.mainhand, mercMainhand: merc && merc.equipment.mainhand, expectedMainhand: expectedGear.mainhand,
  };
});

record("P4BC-BUILDC-PLAYER-ON-GEARFOR-01", "buildC equips the player via gearFor (best-in-tier), same as every other slot the function documents", () => {
  const sb = buildSandbox();
  const s = sb.makePlayer("warrior", 30);
  sb.buildC(s, 30);
  const expectedGear = sb.gearFor(30, "atk");
  return { pass: s.equipment.mainhand === expectedGear.mainhand, playerMainhand: s.equipment.mainhand, expectedMainhand: expectedGear.mainhand };
});

record("P4BC-RUNFIGHTSENSIBLE-USEBUILDC-RUNS-CLEAN-01", "runFightSensible({ useBuildC: true }) runs a real fight end to end (no party:true/gearFn needed -- Build C defines its own gear for everyone) across every class", () => {
  const sb = buildSandbox();
  let ran = 0;
  for (const cls of sb.CLASS_IDS) {
    sb.seedRandom(7);
    const r = sb.runFightSensible({ cls, L: 30, spawn: "dragon", spawnMode: "asSpawned", maxRounds: 100, useBuildC: true });
    if (r) ran++;
  }
  return { pass: ran === sb.CLASS_IDS.length, ran, totalClasses: sb.CLASS_IDS.length };
});

record("P4BC-SOLVER-CEILING-PASS-USES-BUILD-C-01", "measureEncounter's \"buildC\" gearMode (the solver's real ceiling-check pass, item 3) calls sb.runFightSensible with useBuildC:true for every fight, never with a gearFn/party override", () => {
  const sb = buildSandbox(true);
  const { measureEncounter } = require("../budget/solve.js");
  let buildCCalls = 0, otherCalls = 0;
  const orig = sb.runFightSensible;
  sb.runFightSensible = (opts) => {
    if (opts.useBuildC) buildCCalls++; else otherCalls++;
    return orig(opts);
  };
  try {
    sb.setSpawnMode("asSpawned");
    measureEncounter(sb, "ashwyrm", 12, { ashwyrm: 1 }, 3, "p4bc-test-buildc", ["warrior"], TEST_ABILITY_BUILDS, "buildC");
  } finally {
    sb.runFightSensible = orig;
    sb.setPowerScaleMap(null);
    sb.setSpawnMode("alone");
  }
  return { pass: buildCCalls > 0 && otherCalls === 0, buildCCalls, otherCalls };
});

record("P4BC-SOLVE-ENCOUNTER-CEILING-PASS-ROUTES-THROUGH-BUILD-C-01", "solveEncounter's own ceiling pass (not just measureEncounter called directly) also drives through useBuildC:true, alongside its ordinary expected-gear search/confirm fights", () => {
  const sb = buildSandbox(true);
  const { solveEncounter } = require("../budget/solve.js");
  let buildCCalls = 0, plainCalls = 0;
  const orig = sb.runFightSensible;
  sb.runFightSensible = (opts) => {
    if (opts.useBuildC) buildCCalls++; else plainCalls++;
    return orig(opts);
  };
  let r;
  try {
    sb.setSpawnMode("asSpawned");
    sb.seedRandom(4242);
    r = solveEncounter(sb, "ashwyrm", 12, {}, ["warrior"], "elite", TEST_ABILITY_BUILDS, { nSearch: 20, nConfirm: 30, maxIter: 8, seed: 4242 });
  } finally {
    sb.runFightSensible = orig;
    sb.setPowerScaleMap(null);
    sb.setSpawnMode("alone");
  }
  return { pass: buildCCalls > 0 && plainCalls > 0 && !!r.buildCConfirm, buildCCalls, plainCalls, hasBuildCConfirm: !!r.buildCConfirm };
});

record("P4BC-WORLD-BOSS-CEILING-FLAG-MATCHES-BUILD-C-MEDIAN-01", "solveEncounter's worldBossCeilingFlag is computed directly from buildCConfirm.median against the 90% threshold for a world_boss dangerClass -- not from the expected-gear pass that actually drives the search", () => {
  const sb = buildSandbox(true);
  const { solveEncounter } = require("../budget/solve.js");
  sb.setSpawnMode("asSpawned");
  sb.seedRandom(4242);
  const r = solveEncounter(sb, "dragon", 13, {}, sb.CLASS_IDS, "world_boss", TEST_ABILITY_BUILDS_ALL, { nSearch: 20, nConfirm: 30, maxIter: 8, seed: 4242 });
  sb.setPowerScaleMap(null);
  sb.setSpawnMode("alone");
  const expectedFlag = r.buildCConfirm.median != null && r.buildCConfirm.median >= 0.90;
  return { pass: r.worldBossCeilingFlag === expectedFlag && r.buildCConfirm.median != null, median: r.buildCConfirm.median, flag: r.worldBossCeilingFlag };
});

record("P4BC-WORLD-BOSS-CEILING-FLAG-OFF-FOR-NON-WORLD-BOSS-01", "worldBossCeilingFlag never fires for a non-world_boss dangerClass, even if its own Build C ceiling measurement happens to be high -- the spec's rule is world-boss-only", () => {
  const sb = buildSandbox(true);
  const { solveEncounter } = require("../budget/solve.js");
  sb.setSpawnMode("asSpawned");
  sb.seedRandom(4242);
  const r = solveEncounter(sb, "ashwyrm", 12, {}, ["warrior"], "elite", TEST_ABILITY_BUILDS, { nSearch: 20, nConfirm: 30, maxIter: 8, seed: 4242 });
  sb.setPowerScaleMap(null);
  sb.setSpawnMode("alone");
  return { pass: r.worldBossCeilingFlag === false, flag: r.worldBossCeilingFlag, buildCMedian: r.buildCConfirm.median };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
process.exitCode = passed === ledger.length ? 0 : 1;
