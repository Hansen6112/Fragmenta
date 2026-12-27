// Phase 4 Step 4c (15 Dec): the enemy power solver's own lever --
// sim_common.js's setPowerScale, a harness-only hook that multiplies a
// named creature's computed hp/atk/def by a given factor at
// buildFightCreature time, never touching js/. Confirms the lever
// itself does what the solver (tools/budget/solve.js) depends on: it
// changes outcomes for the named creature only, leaves Speed/Accuracy/
// Agility alone (those deliberately never scale with Danger Class, so
// scaling them too would change the creature's shape, not just its
// power, per computeCreatureStats's own header), and clears cleanly.
// Plain Node ledger (no Playwright), same as phase4_4b_sensible_player_
// ledger.js -- the code under test lives in tools/sim/sim_common.js's
// own VM sandbox, not a browser page.
const { buildSandbox } = require("../sim/sim_common.js");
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

const sb = buildSandbox(true);
sb.setSpawnMode("alone");

record("P4C-POWERSCALE-RAISES-STATS-01", "setPowerScale(id, 2) doubles the named creature's own hp/atk/def at build time (read directly off the live enemy slot), rounded", () => {
  sb.setPowerScale(null, 1);
  const s1 = new (sb.G("GameState"))();
  s1.race = "human"; s1.class = "warrior"; s1.origin = Object.keys(sb.G("ORIGINS"))[0]; s1.level = 12;
  sb.G("startCombat")(s1, "ashwyrm", 12);
  const baseHp = s1.combat.enemies[0].creatureObj.hp, baseAtk = s1.combat.enemies[0].creatureObj.atk, baseDef = s1.combat.enemies[0].creatureObj.def;

  sb.setPowerScale("ashwyrm", 2);
  const s2 = new (sb.G("GameState"))();
  s2.race = "human"; s2.class = "warrior"; s2.origin = Object.keys(sb.G("ORIGINS"))[0]; s2.level = 12;
  sb.G("startCombat")(s2, "ashwyrm", 12);
  const scaledHp = s2.combat.enemies[0].creatureObj.hp, scaledAtk = s2.combat.enemies[0].creatureObj.atk, scaledDef = s2.combat.enemies[0].creatureObj.def;
  sb.setPowerScale(null, 1);

  return {
    pass: scaledHp === Math.max(1, Math.round(baseHp * 2)) && scaledAtk === Math.max(0, Math.round(baseAtk * 2)) && scaledDef === Math.max(0, Math.round(baseDef * 2)),
    baseHp, baseAtk, baseDef, scaledHp, scaledAtk, scaledDef,
  };
});

record("P4C-POWERSCALE-LEAVES-SECONDARY-STATS-ALONE-01", "setPowerScale never touches spd/acc/agi -- only hp/atk/def (the solver's own 'power', never the creature's 'shape')", () => {
  sb.setPowerScale(null, 1);
  const s1 = new (sb.G("GameState"))();
  s1.race = "human"; s1.class = "warrior"; s1.origin = Object.keys(sb.G("ORIGINS"))[0]; s1.level = 12;
  sb.G("startCombat")(s1, "ashwyrm", 12);
  const base = s1.combat.enemies[0].creatureObj;
  const baseSpd = base.spd, baseAcc = base.acc, baseAgi = base.agi;

  sb.setPowerScale("ashwyrm", 4);
  const s2 = new (sb.G("GameState"))();
  s2.race = "human"; s2.class = "warrior"; s2.origin = Object.keys(sb.G("ORIGINS"))[0]; s2.level = 12;
  sb.G("startCombat")(s2, "ashwyrm", 12);
  const scaled = s2.combat.enemies[0].creatureObj;
  sb.setPowerScale(null, 1);

  return { pass: scaled.spd === baseSpd && scaled.acc === baseAcc && scaled.agi === baseAgi, baseSpd, baseAcc, baseAgi, scaledSpd: scaled.spd, scaledAcc: scaled.acc, scaledAgi: scaled.agi };
});

record("P4C-POWERSCALE-TARGETED-BY-ID-ONLY-01", "setPowerScale('ashwyrm', mult) leaves a DIFFERENT creature's (stoneback_beetle) own stats completely unaffected", () => {
  const s0 = new (sb.G("GameState"))();
  s0.race = "human"; s0.class = "warrior"; s0.origin = Object.keys(sb.G("ORIGINS"))[0]; s0.level = 12;
  sb.G("startCombat")(s0, "stoneback_beetle", 12);
  const baseHp = s0.combat.enemies[0].creatureObj.hp;

  sb.setPowerScale("ashwyrm", 5); // targets a DIFFERENT id than the one we're about to fight
  const s1 = new (sb.G("GameState"))();
  s1.race = "human"; s1.class = "warrior"; s1.origin = Object.keys(sb.G("ORIGINS"))[0]; s1.level = 12;
  sb.G("startCombat")(s1, "stoneback_beetle", 12);
  const stillHp = s1.combat.enemies[0].creatureObj.hp;
  sb.setPowerScale(null, 1);

  return { pass: stillHp === baseHp, baseHp, stillHp };
});

record("P4C-POWERSCALE-RESET-CLEARS-01", "setPowerScale(null, 1) fully clears the override -- a later fight against the same creature is back to baseline", () => {
  const s0 = new (sb.G("GameState"))();
  s0.race = "human"; s0.class = "warrior"; s0.origin = Object.keys(sb.G("ORIGINS"))[0]; s0.level = 12;
  sb.G("startCombat")(s0, "ashwyrm", 12);
  const baseHp = s0.combat.enemies[0].creatureObj.hp;

  sb.setPowerScale("ashwyrm", 3);
  const s1 = new (sb.G("GameState"))();
  s1.race = "human"; s1.class = "warrior"; s1.origin = Object.keys(sb.G("ORIGINS"))[0]; s1.level = 12;
  sb.G("startCombat")(s1, "ashwyrm", 12);
  const scaledHp = s1.combat.enemies[0].creatureObj.hp;

  sb.setPowerScale(null, 1);
  const s2 = new (sb.G("GameState"))();
  s2.race = "human"; s2.class = "warrior"; s2.origin = Object.keys(sb.G("ORIGINS"))[0]; s2.level = 12;
  sb.G("startCombat")(s2, "ashwyrm", 12);
  const clearedHp = s2.combat.enemies[0].creatureObj.hp;

  return { pass: scaledHp > baseHp && clearedHp === baseHp, baseHp, scaledHp, clearedHp };
});

record("P4C-POWERSCALE-MOVES-WIN-RATE-01", "A high power scale measurably drops the win rate for the same creature at the same seed (the solver's whole premise)", () => {
  sb.setSpawnMode("alone");
  sb.seedRandom(seed);
  let winsLow = 0, winsHigh = 0;
  const n = 25;
  for (let i = 0; i < n; i++) {
    sb.setPowerScale("ashwyrm", 0.5);
    const rLow = sb.runFightSensible({ cls: "warrior", L: 12, spawn: "ashwyrm", party: true, spawnMode: "alone", maxRounds: 100 });
    if (rLow && rLow.won) winsLow++;
  }
  for (let i = 0; i < n; i++) {
    sb.setPowerScale("ashwyrm", 4);
    const rHigh = sb.runFightSensible({ cls: "warrior", L: 12, spawn: "ashwyrm", party: true, spawnMode: "alone", maxRounds: 100 });
    if (rHigh && rHigh.won) winsHigh++;
  }
  sb.setPowerScale(null, 1);
  return { pass: winsLow > winsHigh, winsLow, winsHigh, n };
});

// ---- §4 (14 Dec): the scale applies to a whole family (same `group`), not one id ----
record("P4C-POWERSCALE-FAMILY-SCALES-WHOLE-GROUP-01", "setPowerScale keyed by a shared `group` (\"boar\": wildBoar/razorback/direBoar) scales EVERY member of that family, not just the one passed to startCombat", () => {
  const familyKey = sb.BESTIARY.wildBoar.group; // "boar" -- shared by razorback, direBoar too
  const baseHps = {};
  for (const id of ["wildBoar", "razorback", "direBoar"]) {
    const s = new (sb.G("GameState"))();
    s.race = "human"; s.class = "warrior"; s.origin = Object.keys(sb.G("ORIGINS"))[0]; s.level = 12;
    sb.G("startCombat")(s, id, 12);
    baseHps[id] = s.combat.enemies[0].creatureObj.hp;
  }
  sb.setPowerScale(familyKey, 2);
  const scaledHps = {};
  for (const id of ["wildBoar", "razorback", "direBoar"]) {
    const s = new (sb.G("GameState"))();
    s.race = "human"; s.class = "warrior"; s.origin = Object.keys(sb.G("ORIGINS"))[0]; s.level = 12;
    sb.G("startCombat")(s, id, 12);
    scaledHps[id] = s.combat.enemies[0].creatureObj.hp;
  }
  sb.setPowerScale(null, 1);
  const allDoubled = ["wildBoar", "razorback", "direBoar"].every((id) => scaledHps[id] === Math.max(1, Math.round(baseHps[id] * 2)));
  return { pass: allDoubled, familyKey, baseHps, scaledHps };
});

// 15 Dec (Tyler's correction, a gap in his own 14 Dec handoff): the
// solver's search/confirm passes must fight against gearExpected (what
// P4-4's own targets are set against), never the sandbox's default
// gearFor (best-in-tier) -- "better gear is meant to beat the target,
// not define it." The one-time ceiling-check pass is the only place
// gearFor is allowed to run. Spies on both sandbox functions directly
// rather than inferring gear mode from outcomes, so this fails loudly
// on the exact silent-default mistake that slipped through before,
// not just on a win-rate drift that could have a dozen other causes.
// Step 3 (26 Dec handoff): measureEncounter's signature now takes a
// per-creature scaleMap (sim_common.js's setPowerScaleMap) and a
// required abilityBuilds map (classId -> treeId, "fail loudly if a
// build is missing") instead of the retired single familyKey/scale
// pair -- these two tests' own gear-mode assertion is otherwise
// unchanged, just called with the new shape.
const TEST_ABILITY_BUILDS = { warrior: "onslaught" };

record("P4C-SOLVER-USES-EXPECTED-GEAR-01", "measureEncounter (tools/budget/solve_core.js) calls sb.gearExpected, never sb.gearFor, for its default (search/confirm) gear mode", () => {
  const { measureEncounter } = require("../budget/solve.js");
  let expectedCalls = 0, bestCalls = 0;
  const origExpected = sb.gearExpected, origFor = sb.gearFor;
  sb.gearExpected = (...a) => { expectedCalls++; return origExpected(...a); };
  sb.gearFor = (...a) => { bestCalls++; return origFor(...a); };
  try {
    sb.setSpawnMode("asSpawned");
    measureEncounter(sb, "ashwyrm", 12, { ashwyrm: 1 }, 3, "p4c-test-default", ["warrior"], TEST_ABILITY_BUILDS);
  } finally {
    sb.gearExpected = origExpected;
    sb.gearFor = origFor;
    sb.setPowerScaleMap(null);
    sb.setSpawnMode("alone");
  }
  return { pass: expectedCalls > 0 && bestCalls === 0, expectedCalls, bestCalls };
});

record("P4C-SOLVER-CEILING-PASS-USES-BEST-GEAR-01", "measureEncounter's explicit \"best\" gearMode (the solver's own ceiling-check pass) calls sb.gearFor, never sb.gearExpected", () => {
  const { measureEncounter } = require("../budget/solve.js");
  let expectedCalls = 0, bestCalls = 0;
  const origExpected = sb.gearExpected, origFor = sb.gearFor;
  sb.gearExpected = (...a) => { expectedCalls++; return origExpected(...a); };
  sb.gearFor = (...a) => { bestCalls++; return origFor(...a); };
  try {
    sb.setSpawnMode("asSpawned");
    measureEncounter(sb, "ashwyrm", 12, { ashwyrm: 1 }, 3, "p4c-test-best", ["warrior"], TEST_ABILITY_BUILDS, "best");
  } finally {
    sb.gearExpected = origExpected;
    sb.gearFor = origFor;
    sb.setPowerScaleMap(null);
    sb.setSpawnMode("alone");
  }
  return { pass: bestCalls > 0 && expectedCalls === 0, expectedCalls, bestCalls };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
process.exitCode = passed === ledger.length ? 0 : 1;
