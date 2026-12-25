// Summons and traps spec v0.2 (22 Dec, Tyler-approved), Part 3 step 5:
// sim support -- the reference policy can cast a summon or set a trap
// from a policy row, and balance_gate's own world-boss ceiling pass
// (scenario d) can run named builds (Twin Sentinels, Ossuary) once the
// trees exist. Infrastructure only, same as steps 1-4: no real
// ELEMENT_ABILITIES entry carries a .summon/.trap field yet (TACTICS,
// used for this same purpose before Tyler's Tier 1 item 1 removal, 24
// Dec, is gone, and so is its Apothecary counterpart,
// APOTHECARY_ABILITIES, removed the same way in a second pass the same
// day -- ELEMENT_ABILITIES's own fire/Ignite is this file's stand-in
// now), and Twin Sentinels/Ossuary both delegate to buildC today --
// every test below proves the PLUMBING using a temporary, restored-in-
// finally stub, the same technique phase4_reference_policy_ledger.js's
// own dummy-row test already established for REFERENCE_POLICY.
const { buildSandbox } = require("../sim/sim_common.js");
const { REFERENCE_POLICY } = require("../sim/reference_policy.js");
const { runAnchorClassCell } = require("../budget/balance_gate_core.js");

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

// ---- reference policy: summon / trap dispatch ----

record("SUM5-POLICY-ROW-CASTS-A-SUMMON-01", "a policy row naming an ability whose def carries a .summon field dispatches to createSummon -- the reference player gains a living summon", () => {
  const sb = buildSandbox(true);
  sb.seedRandom(1);
  const s = sb.makePlayer("mage", 20);
  sb.equipPlayer(s, 20, sb.gearFor);
  s.knowledge = 20;
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const ELEMENT_ABILITIES = sb.G("ELEMENT_ABILITIES");
  const primaryId = s.primaryElement;
  const realDef = ELEMENT_ABILITIES[primaryId];
  const savedSummon = realDef.summon;
  const dummyRow = { ability: "$primaryElement", condition: { type: "always" } };
  REFERENCE_POLICY.mage.unshift(dummyRow);
  let picked, partyBefore;
  try {
    realDef.summon = { kind: "familiar" };
    partyBefore = (s.party || []).length;
    picked = sb.sensibleClassAction(s, "mage");
    if (picked) picked.fn();
  } finally {
    if (savedSummon === undefined) delete realDef.summon;
    else realDef.summon = savedSummon;
    REFERENCE_POLICY.mage.shift();
  }
  const summon = (s.party || []).find((a) => a.summon);
  return { pass: !!picked && !!summon && summon.summonKind === "familiar", pickedKey: picked && picked.key, partyBefore, partyAfter: (s.party || []).length };
});

record("SUM5-POLICY-ROW-SETS-A-TRAP-01", "a policy row naming an ability whose def carries a .trap field dispatches to setTrap -- the reference player's combat gains a trap record", () => {
  const sb = buildSandbox(true);
  const GameState = sb.G("GameState");
  const ORIGINS = sb.G("ORIGINS");
  const s = new GameState();
  s.race = "human"; s.class = "warrior"; s.origin = Object.keys(ORIGINS)[0]; s.level = 20; s.knowledge = 20;
  s.recomputeStats(false);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const ELEMENT_ABILITIES = sb.G("ELEMENT_ABILITIES");
  const realDef = ELEMENT_ABILITIES.fire;
  const dummyRow = { ability: "fire", requiresHostileEnemy: true, condition: { type: "always" } };
  REFERENCE_POLICY.warrior.unshift(dummyRow);
  let picked;
  try {
    realDef.trap = { row: "front", dmgPct: 1.2, status: "rooted", statusTurns: 1 };
    picked = sb.sensibleClassAction(s, "warrior");
    if (picked) picked.fn();
  } finally {
    delete realDef.trap;
    REFERENCE_POLICY.warrior.shift();
  }
  return { pass: !!picked && picked.key === "fire" && !!s.combat.traps && s.combat.traps.length === 1 && s.combat.traps[0].row === "front" };
});

record("SUM5-PLAIN-ABILITY-ROWS-UNCHANGED-BY-SUMMON-TRAP-CHECK-01", "an ordinary ability def with neither .summon nor .trap still dispatches through its normal table branch -- the new check is additive, not a detour for everything", () => {
  const sb = buildSandbox(true);
  const GameState = sb.G("GameState");
  const ORIGINS = sb.G("ORIGINS");
  const s = new GameState();
  s.race = "human"; s.class = "warrior"; s.origin = Object.keys(ORIGINS)[0]; s.level = 20; s.knowledge = 20;
  s.recomputeStats(false);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  // Mage's own $primaryElement fallback row (the old stand-in for "an
  // ordinary ability, naturally reachable with zero stubbing") was
  // dropped from REFERENCE_POLICY (Tyler, 25 Dec item 3) -- a plain,
  // buildless mage/bruise now has NO eligible row at all (every real
  // row needs a learned tree node). Same dummy-row-injection technique
  // SUM5-POLICY-ROW-SETS-A-TRAP-01 just above already uses: ELEMENT_
  // ABILITIES.fire carries neither .summon nor .trap, so a temporary
  // row naming it proves the ordinary dispatch branch is untouched,
  // with no dependency on any class's own policy still having a
  // naturally-reachable fallback.
  const dummyRow = { ability: "fire", requiresHostileEnemy: true, condition: { type: "always" } };
  REFERENCE_POLICY.warrior.unshift(dummyRow);
  let picked;
  try {
    picked = sb.sensibleClassAction(s, "warrior");
  } finally {
    REFERENCE_POLICY.warrior.shift();
  }
  return { pass: !!picked && picked.key === "fire" };
});

// ---- BUILD_VARIANTS / runFightSensible buildVariant ----

record("SUM5-BUILD-VARIANTS-REGISTRY-HAS-ALL-THREE-01", "BUILD_VARIANTS exposes buildC, twinSentinels, and ossuary as callable build functions", () => {
  const sb = buildSandbox(true);
  const names = Object.keys(sb.BUILD_VARIANTS);
  return { pass: typeof sb.BUILD_VARIANTS.buildC === "function" && typeof sb.BUILD_VARIANTS.twinSentinels === "function" && typeof sb.BUILD_VARIANTS.ossuary === "function", names };
});

record("SUM5-RUNFIGHTSENSIBLE-BUILDVARIANT-TWINSENTINELS-RUNS-01", "runFightSensible({buildVariant:'twinSentinels'}) runs a real fight (today delegating to buildC's own loadout/party) without error", () => {
  const sb = buildSandbox(true);
  sb.seedRandom(7);
  const r = sb.runFightSensible({ cls: "warrior", L: 20, spawn: "gloomhawk", spawnMode: "asSpawned", maxRounds: 100, buildVariant: "twinSentinels" });
  return { pass: !!r && typeof r.won === "boolean" };
});

record("SUM5-RUNFIGHTSENSIBLE-BUILDVARIANT-OSSUARY-RUNS-01", "runFightSensible({buildVariant:'ossuary'}) runs a real fight without error", () => {
  const sb = buildSandbox(true);
  sb.seedRandom(7);
  const r = sb.runFightSensible({ cls: "warrior", L: 20, spawn: "gloomhawk", spawnMode: "asSpawned", maxRounds: 100, buildVariant: "ossuary" });
  return { pass: !!r && typeof r.won === "boolean" };
});

record("SUM5-UNKNOWN-BUILDVARIANT-THROWS-01", "an unregistered buildVariant name throws a clear error rather than silently falling through to a default build", () => {
  const sb = buildSandbox(true);
  sb.seedRandom(7);
  let threw = false, msg = "";
  try {
    sb.runFightSensible({ cls: "warrior", L: 20, spawn: "gloomhawk", spawnMode: "asSpawned", maxRounds: 100, buildVariant: "notARealBuild" });
  } catch (e) {
    threw = true; msg = e.message;
  }
  return { pass: threw && /notARealBuild/.test(msg), msg };
});

record("SUM5-USEBUILDC-LEGACY-FLAG-MATCHES-BUILDVARIANT-BUILDC-01", "useBuildC:true (the pre-existing flag) and buildVariant:'buildC' produce identical fight outcomes under the same seed -- the old call sites are untouched", () => {
  const sb = buildSandbox(true);
  sb.seedRandom(99);
  const r1 = sb.runFightSensible({ cls: "warrior", L: 20, spawn: "gloomhawk", spawnMode: "asSpawned", maxRounds: 100, useBuildC: true });
  sb.seedRandom(99);
  const r2 = sb.runFightSensible({ cls: "warrior", L: 20, spawn: "gloomhawk", spawnMode: "asSpawned", maxRounds: 100, buildVariant: "buildC" });
  return { pass: !!r1 && !!r2 && r1.won === r2.won && r1.rounds === r2.rounds && r1.playerHpFrac === r2.playerHpFrac };
});

// ---- balance_gate_core.js's runAnchorClassCell buildVariants ----

record("SUM5-RUNANCHORCLASSCELL-DEFAULT-UNCHANGED-BY-NEW-PARAM-01", "calling runAnchorClassCell with no buildVariants arg (the pre-existing call shape) still returns the same buildCCeilingWinRate as passing ['buildC'] explicitly, same seed", () => {
  const sb = buildSandbox(true);
  const r1 = runAnchorClassCell(sb, "gloomhawk", "warrior", 20, true, 10, 12345);
  const r2 = runAnchorClassCell(sb, "gloomhawk", "warrior", 20, true, 10, 12345, ["buildC"]);
  return { pass: r1.buildCCeilingWinRate === r2.buildCCeilingWinRate && r1.buildCCeilingWinRate != null, r1: r1.buildCCeilingWinRate, r2: r2.buildCCeilingWinRate };
});

record("SUM5-RUNANCHORCLASSCELL-MULTIPLE-VARIANTS-ALL-REPORTED-01", "runAnchorClassCell with buildVariants:['buildC','twinSentinels','ossuary'] reports a winRate for every one, and buildCCeilingWinRate still equals the buildC entry", () => {
  const sb = buildSandbox(true);
  const r = runAnchorClassCell(sb, "gloomhawk", "warrior", 20, true, 10, 12345, ["buildC", "twinSentinels", "ossuary"]);
  const byVariant = r.buildCeilingWinRateByVariant;
  return {
    pass: !!byVariant && byVariant.buildC != null && byVariant.twinSentinels != null && byVariant.ossuary != null && byVariant.buildC === r.buildCCeilingWinRate,
    byVariant, buildCCeilingWinRate: r.buildCCeilingWinRate,
  };
});

record("SUM5-RUNANCHORCLASSCELL-NON-WORLDBOSS-SKIPS-CEILING-ENTIRELY-01", "isWorldBoss:false never runs any ceiling variant -- buildCCeilingWinRate and buildCeilingWinRateByVariant both stay null, same as before this step", () => {
  const sb = buildSandbox(true);
  const r = runAnchorClassCell(sb, "gloomhawk", "warrior", 20, false, 5, 12345, ["buildC", "twinSentinels"]);
  return { pass: r.buildCCeilingWinRate === null && r.buildCeilingWinRateByVariant === null };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
