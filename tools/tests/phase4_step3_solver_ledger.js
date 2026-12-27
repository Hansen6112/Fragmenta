// Phase 4 Step 3 (26 Dec handoff, "fix the solver") -- the four tests
// the handoff's own item 7 names: the solver's test player has learned
// abilities; escort scales come from the map; solving a leader never
// changes its escorts; the same seed gives the same result. Plain Node
// ledger (no Playwright), same shape as the other sim-backed phase4
// ledgers -- the code under test lives in tools/sim/sim_common.js's own
// VM sandbox and tools/budget/solve_core.js, not a browser page.
const { buildSandbox } = require("../sim/sim_common.js");
const { solveEncounter } = require("../budget/solve_core.js");
const { pickSeed } = require("./seed_rng");

const seed = pickSeed();
console.log(`seed: ${seed}`);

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

const ABILITY_BUILDS = { warrior: "onslaught", scout: "lancer", apothecary: "toxins", mage: "evocation", bruise: "slipstream" };

record("P4STEP3-TEST-PLAYER-HAS-LEARNED-ABILITIES-01", "the solver's own fight setup (abilityBuildPrimaryTree + forcePrimaryElement, exactly as measureEncounter calls runFightSensible) produces a player with real entries in state.learnedNodes -- not an unlearned reference player", () => {
  const sb = buildSandbox(true);
  sb.setSpawnMode("asSpawned");
  sb.seedRandom(seed);
  let learnedNodes = null;
  const r = sb.runFightSensible({
    cls: "warrior", L: 12, spawn: "ashwyrm", party: true, spawnMode: "asSpawned", maxRounds: 100,
    abilityBuildPrimaryTree: ABILITY_BUILDS.warrior, forcePrimaryElement: "fire",
    afterParty: (s) => { learnedNodes = { ...s.learnedNodes }; },
  });
  const learnedCount = learnedNodes ? Object.keys(learnedNodes).filter((k) => learnedNodes[k] > 0).length : 0;
  return { pass: !!r && learnedCount > 0, learnedCount, learnedNodes };
});

record("P4STEP3-SOLVER-THROWS-WHEN-BUILD-MISSING-01", "measureEncounter/solveEncounter fail loudly (throw) if a class being measured has no recorded ability build, rather than silently measuring an unlearned player (Step 3 item 1)", () => {
  const sb = buildSandbox(true);
  const { measureEncounter } = require("../budget/solve_core.js");
  sb.setSpawnMode("asSpawned");
  let threwForMeasure = false, threwForSolve = false;
  try {
    measureEncounter(sb, "ashwyrm", 12, { ashwyrm: 1 }, 3, "p4step3-missing", ["warrior"], {}, "expected", seed);
  } catch (e) {
    threwForMeasure = /no recorded middle build/.test(e.message);
  }
  try {
    solveEncounter(sb, "ashwyrm", 12, {}, ["warrior"], "elite", {}, { nSearch: 5, nConfirm: 5, maxIter: 4, seed });
  } catch (e) {
    threwForSolve = /no recorded middle build/.test(e.message);
  }
  return { pass: threwForMeasure && threwForSolve, threwForMeasure, threwForSolve };
});

// Step 3 item 2: "one scale per creature" -- the mechanism solveEncounter
// relies on to let an escort keep its own already-settled scale while a
// DIFFERENT anchor is being searched is setPowerScaleMap, keyed by
// bestiaryId: a creature's own entry in the map scales it, independent
// of any other id's entry in the same map.
record("P4STEP3-ESCORT-SCALE-FROM-THE-MAP-01", "a creature's own entry in a multi-id scaleMap scales it when built, independent of any OTHER id's entry in the SAME map -- the exact mechanism that lets an escort keep its own settled scale while a different anchor is being searched", () => {
  const sb = buildSandbox(true);
  sb.setSpawnMode("alone");
  function hpOf(id) {
    const s = new (sb.G("GameState"))();
    s.race = "human"; s.class = "warrior"; s.origin = Object.keys(sb.G("ORIGINS"))[0]; s.level = 12;
    sb.G("startCombat")(s, id, 12);
    return s.combat.enemies[0].creatureObj.hp;
  }
  sb.setPowerScaleMap(null);
  const baseAshwyrm = hpOf("ashwyrm");
  const baseBeetle = hpOf("stoneback_beetle");

  sb.setPowerScaleMap({ ashwyrm: 3, stoneback_beetle: 0.5 }); // two distinct entries, as if ashwyrm were a leader being searched and stoneback_beetle were an already-settled escort
  const scaledAshwyrm = hpOf("ashwyrm");
  const scaledBeetle = hpOf("stoneback_beetle");
  sb.setPowerScaleMap(null);

  return {
    pass: scaledAshwyrm === Math.max(1, Math.round(baseAshwyrm * 3)) && scaledBeetle === Math.max(1, Math.round(baseBeetle * 0.5)),
    baseAshwyrm, scaledAshwyrm, baseBeetle, scaledBeetle,
  };
});

// Step 3 item 2/3: "solving a leader never changes its escorts."
// solveEncounter only ever READS baseScaleMap (copying it per trial to
// overlay its own id's candidate scale) -- it must never write back
// into the caller's own object, which is what would let solving one
// anchor silently move a DIFFERENT, already-settled escort's scale.
record("P4STEP3-SOLVING-A-LEADER-NEVER-CHANGES-ITS-ESCORTS-01", "solveEncounter never mutates the baseScaleMap object a caller passes in -- an escort's already-settled scale survives solving a different (leader) anchor byte-for-byte", () => {
  const sb = buildSandbox(true);
  sb.setSpawnMode("asSpawned");
  const baseScaleMap = { stoneback_beetle: 1.75 }; // pretend this is an already-settled escort from an earlier tier
  const before = JSON.stringify(baseScaleMap);
  sb.seedRandom(seed);
  solveEncounter(sb, "ashwyrm", 12, baseScaleMap, ["warrior"], "elite", ABILITY_BUILDS, { nSearch: 10, nConfirm: 15, maxIter: 5, seed });
  const after = JSON.stringify(baseScaleMap);
  return { pass: before === after, before, after };
});

// Step 3 item 3's own determinism requirement: "the same seed gives the
// same result" -- re-running solveEncounter with identical inputs (same
// id, level, baseScaleMap, classes, dangerClass, abilityBuilds, opts
// including seed) must reproduce the exact same search trajectory and
// final numbers, same guarantee boss_sweep.js's/balance_gate.js's own
// cellSeed-based determinism already relies on throughout this suite.
record("P4STEP3-SAME-SEED-SAME-RESULT-01", "solveEncounter run twice with identical inputs (including the same seed) produces byte-identical finalScale, finalConfirm.median, and history", () => {
  const sb1 = buildSandbox(true);
  sb1.setSpawnMode("asSpawned");
  const r1 = solveEncounter(sb1, "ashwyrm", 12, {}, ["warrior"], "elite", ABILITY_BUILDS, { nSearch: 10, nConfirm: 15, maxIter: 5, seed: 4242 });

  const sb2 = buildSandbox(true);
  sb2.setSpawnMode("asSpawned");
  const r2 = solveEncounter(sb2, "ashwyrm", 12, {}, ["warrior"], "elite", ABILITY_BUILDS, { nSearch: 10, nConfirm: 15, maxIter: 5, seed: 4242 });

  const sameScale = r1.finalScale === r2.finalScale;
  const sameMedian = r1.finalConfirm.median === r2.finalConfirm.median;
  const sameHistory = JSON.stringify(r1.history) === JSON.stringify(r2.history);
  return { pass: sameScale && sameMedian && sameHistory, scale1: r1.finalScale, scale2: r2.finalScale, median1: r1.finalConfirm.median, median2: r2.finalConfirm.median, sameHistory };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
process.exitCode = passed === ledger.length ? 0 : 1;
