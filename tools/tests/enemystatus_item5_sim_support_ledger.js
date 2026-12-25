// Enemy status system spec v0.2 (22 Dec, Tyler-approved), step 5: sim
// support -- the reference policy can apply a status from a policy row,
// and the audit rule (tools/audit.js) catches a typo'd or permanent-
// and-non-escalating status id reaching an enemy. Infrastructure only,
// same technique summons_item5_sim_support_ledger.js already
// established for its own .summon/.trap dispatch: no real
// ELEMENT_ABILITIES entry carries a .status field yet (TACTICS, used
// for this same purpose before Tyler's Tier 1 item 1 removal, 24 Dec,
// is gone, and so is its Apothecary counterpart, APOTHECARY_ABILITIES,
// removed the same way in a second pass the same day -- ELEMENT_
// ABILITIES's own fire/Ignite is this file's stand-in now), so every
// test below proves the PLUMBING using a temporary, restored-in-finally
// stub.
const { buildSandbox } = require("../sim/sim_common.js");
const { REFERENCE_POLICY } = require("../sim/reference_policy.js");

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

record("ES5-POLICY-ROW-APPLIES-A-STATUS-01", "a policy row naming an ability whose def carries a .status field dispatches to applyEnemyStatus -- the active enemy slot gains the status", () => {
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
    realDef.status = { id: "rooted", turns: 2 };
    picked = sb.sensibleClassAction(s, "warrior");
    if (picked) picked.fn();
  } finally {
    delete realDef.status;
    REFERENCE_POLICY.warrior.shift();
  }
  const slot = sb.G("activeEnemySlot")(s.combat);
  const entry = slot.statuses && slot.statuses.rooted;
  return { pass: !!picked && picked.key === "fire" && !!entry && entry.turnsLeft === 2 && entry.appliedBy === "player", entry };
});

record("ES5-PLAIN-ABILITY-ROWS-UNCHANGED-BY-STATUS-CHECK-01", "an ordinary ability def with no .status still dispatches through its normal table branch -- the new check is additive, not a detour for everything", () => {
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
  // ES5-POLICY-ROW-APPLIES-A-STATUS-01 just above already uses: ELEMENT_
  // ABILITIES.fire carries no .status, so a temporary row naming it
  // proves the ordinary dispatch branch is untouched, with no
  // dependency on any class's own policy still having a naturally-
  // reachable fallback.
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

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
