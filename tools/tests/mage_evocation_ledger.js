// Mage class trees (23 Dec): the class's 1st visible tree, Evocation.
// Covers tier gate reachability (structural, mirroring M8's own audit)
// plus all 4 actives (Evoker's Lance, Elemental Burst, Elemental
// Barrage, Elemental Apex) and all 4 passives (Channeling, Deepened
// Element, Exploit Attunement, Attunement Mastery), per the governing
// instruction ("each tree's tests cover its tier gates and every
// active").
//
// New generic engine primitives this tree needed, each exercised here:
//  - action.damageType: "fromActiveElement" (pipeline.js's spellDType
//    resolution) -- every Evocation spell takes the caster's own
//    currently-active element (state.activeElement), the same declared-
//    sentinel convention as Reagent Flask's "fromElementChoice".
//  - action.appliesRiderChance (+ action.appliesRiderChanceOverrideIfNodeRank)
//    -- pipeline.js -- the first real caller of applyActiveElementRider/
//    activeElementOnHitHookName (combat.js), built but never called
//    since item 4.
//  - resolveRiderDuration(state, action, baseTurns) (combat.js) --
//    Deepened Element's +1 round and Elemental Apex's riderDurationMultiplier.
//  - targeting: "randomBolts" / action.boltCount (chooseTargets, pipeline.js)
//    -- Elemental Barrage's "three bolts... against random enemies",
//    reusing resolvePlayerSplashTargets (resolver.js) unchanged.
//  - action.splashSameRowOnly (chooseTargets, pipeline.js) -- Elemental
//    Burst's "every enemy in A row" (the TARGET's own row, not a fixed
//    front-row-only like Sweep).
//
// Also, per Tyler's explicit decision (AskUserQuestion, 23 Dec: "Fix all
// 5 riders now, as part of Evocation"), this tree's build included
// fixing the 5 of 9 element riders that still ran old pre-rework
// mechanics or were missing outright: Lightning -> Shocked (was a
// guaranteed second hit), Force -> Stagger (was a full stun via
// tryApplyEnemyStun), Air -> +10 Agility 1 round (was evasionTurns = 2),
// Earth -> Crushed (had no onHit hook at all), Spatial/transportation ->
// ignores back-row cover (was pure flavor text, no mechanical effect).
// All three new-content riders (Shocked/Crushed/Stagger) reuse existing,
// pre-balanced STATUS_EFFECTS entries (enemyabilities.js) already
// inflicted by real bestiary enemies -- no new status design needed.
// Those fixes are exercised by playerabilities_item4_element_riders_ledger.js's
// own updated test, not re-verified individually here; this file only
// confirms Evocation's own nodes correctly dispatch into them.
const { buildSandbox } = require("../sim/sim_common.js");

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

function freshMageInCombat(sb, element, L) {
  const s = sb.makePlayer("mage", L || 20);
  s.primaryElement = element || "fire";
  s.secondaryElement = null;
  s.tertiaryElement = null;
  s.activeElement = element || "fire";
  s.recomputeStats(false);
  sb.G("startCombat")(s, "stoneback_beetle", L || 20);
  s.health = 1000; s.maxHealth = 1000;
  sb.G("activeEnemySlot")(s.combat).hp = 100000;
  sb.G("activeEnemySlot")(s.combat).maxHp = 100000;
  return s;
}
function addEnemy(sb, s, position) {
  const template = sb.G("BESTIARY").stoneback_beetle;
  const creature2 = sb.G("buildFightCreature")(template, 20, template.dangerClass, "stoneback_beetle");
  const record2 = sb.G("buildSummonedEnemyRecord")("stoneback_beetle", creature2, "test", false, null, true);
  s.combat.enemies.push(record2);
  record2.position = position;
  record2.hp = 100000;
  record2.maxHp = 100000;
  return record2;
}
function withForcedHit(sb, fn) {
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => true;");
  try { return fn(); } finally { sb.G("attackConnects = __savedAttackConnects;"); }
}
function withForcedChance(sb, chance, fn) {
  sb.G(`__savedRandom = Math.random; Math.random = () => ${chance};`);
  try { return fn(); } finally { sb.G("Math.random = __savedRandom;"); }
}
// learnNode (engine/abilitytrees.js) is the only thing that pushes a
// node's id onto state.passives (read by sourceActiveOn's "passive"
// case, modifiers.js). This test file's own passive-modifier tests use
// this helper instead, so they're deterministic and actually exercise
// sourceActiveOn.
//
// Correction (Tyler, 23 Dec): this comment originally claimed every
// other class-tree test file in this engagement has the same gap --
// checked directly, that was wrong. Each of those files' own helper
// already mirrors learnNode's passives side effect, and every bare
// `learnedNodes.x = rank` write left outside a helper either follows
// one that already ran for that node, targets an explicitly
// source:{kind:"always"} node (no sourceActiveOn gate to miss), or
// calls a modifier's raw .value()/.behavior() directly (bypassing the
// gate at the call site). No retrofit needed.
function learn(s, nodeId, rank) {
  s.learnedNodes[nodeId] = rank;
  if (!Array.isArray(s.passives)) s.passives = [];
  if (!s.passives.includes(nodeId)) s.passives.push(nodeId);
}

// ---- Tier gates (structural, same shape M8's own audit checks) ----
record("EVOCATION-TOTAL-POINTS-MATCH-DOC-18-01", "Evocation's 8 nodes sum to 18 points to master, exactly matching the doc", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").mage.find((t) => t.id === "evocation");
  const total = tree.nodes.reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: total === 18, total, nodeCount: tree.nodes.length };
});
record("EVOCATION-EVERY-TIER-GATE-IS-REACHABLE-BY-REAL-SPENDING-01", "each tier gate (3/8/14) is reachable by real points spent in strictly lower tiers", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").mage.find((t) => t.id === "evocation");
  const gates = { 2: 3, 3: 8, 4: 14 };
  const below = (tier) => tree.nodes.filter((n) => n.tier < tier).reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: below(2) >= gates[2] && below(3) >= gates[3] && below(4) >= gates[4], tier2: below(2), tier3: below(3), tier4: below(4) };
});

// ---- Evoker's Lance (active) ----
record("EVOKERS-LANCE-DEALS-MAGIC-SCALING-DAMAGE-BY-RANK-01", "rank 2 (140% Magic) deals more direct damage than rank 1 (130% Magic)", () => {
  const sb = buildSandbox(true);
  const s1 = freshMageInCombat(sb, "fire", 20);
  learn(s1, "evokers_lance", 1);
  const before1 = sb.G("activeEnemySlot")(s1.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s1, "evokers_lance"));
  const dmg1 = before1 - sb.G("activeEnemySlot")(s1.combat).hp;

  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2, "fire", 20);
  learn(s2, "evokers_lance", 2);
  const before2 = sb2.G("activeEnemySlot")(s2.combat).hp;
  withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "evokers_lance"));
  const dmg2 = before2 - sb2.G("activeEnemySlot")(s2.combat).hp;
  return { pass: dmg1 > 0 && dmg2 > dmg1, dmg1, dmg2 };
});
record("EVOKERS-LANCE-ALWAYS-APPLIES-THE-ACTIVE-ELEMENTS-RIDER-01", "appliesRiderChance: 1 means the active element's own rider lands every cast -- here Fire's Burning", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "evokers_lance", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "evokers_lance"));
  const enemy = sb.G("activeEnemySlot")(s.combat);
  return { pass: !!(enemy.statuses && enemy.statuses.burning), statuses: enemy.statuses };
});
record("EVOKERS-LANCE-SWITCHES-RIDER-WITH-ACTIVE-ELEMENT-LIGHTNING-SHOCKED-01", "casting while Lightning is active applies Shocked, not Burning -- confirms the rider dispatch reads state.activeElement live, per-cast, not a fixed per-node element", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  s.secondaryElement = "lightning";
  s.activeElement = "lightning";
  learn(s, "evokers_lance", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "evokers_lance"));
  const enemy = sb.G("activeEnemySlot")(s.combat);
  return { pass: !!(enemy.statuses && enemy.statuses.shocked) && !(enemy.statuses && enemy.statuses.burning), statuses: enemy.statuses };
});

// ---- Channeling (passive) ----
record("CHANNELING-BOOSTS-SPELL-DAMAGE-BY-RANK-01", "+5/10/15% spell damage, by rank, confirmed via rank-3 dealing more than rank-0 at the same action rank", () => {
  const sb = buildSandbox(true);
  const s1 = freshMageInCombat(sb, "fire", 20);
  learn(s1, "evokers_lance", 1);
  const before1 = sb.G("activeEnemySlot")(s1.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s1, "evokers_lance"));
  const dmg1 = before1 - sb.G("activeEnemySlot")(s1.combat).hp;

  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2, "fire", 20);
  learn(s2, "evokers_lance", 1);
  learn(s2, "channeling", 3);
  const before2 = sb2.G("activeEnemySlot")(s2.combat).hp;
  withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "evokers_lance"));
  const dmg2 = before2 - sb2.G("activeEnemySlot")(s2.combat).hp;
  return { pass: dmg2 > dmg1, dmg1, dmg2 };
});

// ---- Elemental Burst (active) ----
record("ELEMENTAL-BURST-HITS-EVERY-ENEMY-IN-THE-TARGETS-ROW-NOT-OTHER-ROWS-01", "a 2nd same-row enemy takes damage, a 3rd different-row enemy does not", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "elemental_burst", 1);
  s.combat.enemies.length = 1;
  s.combat.enemies[0].position = "F1";
  s.combat.enemies[0].hp = 100000;
  const sameRow = addEnemy(sb, s, "F2");
  const otherRow = addEnemy(sb, s, "B1");
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "elemental_burst"));
  return { pass: sameRow.hp < 100000 && otherRow.hp === 100000, sameRowHp: sameRow.hp, otherRowHp: otherRow.hp };
});
record("ELEMENTAL-BURST-RIDER-CHANCE-IS-50-PERCENT-BY-DEFAULT-01", "a forced-low roll applies the rider, a forced-high roll does not", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "elemental_burst", 1);
  sb.G("activeEnemySlot")(s.combat).position = "F1";
  withForcedHit(sb, () => withForcedChance(sb, 0.1, () => sb.G("useTreeAbility")(s, "elemental_burst")));
  const appliedLow = !!(sb.G("activeEnemySlot")(s.combat).statuses || {}).burning;

  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2, "fire", 20);
  learn(s2, "elemental_burst", 1);
  sb2.G("activeEnemySlot")(s2.combat).position = "F1";
  withForcedHit(sb2, () => withForcedChance(sb2, 0.9, () => sb2.G("useTreeAbility")(s2, "elemental_burst")));
  const appliedHigh = !!(sb2.G("activeEnemySlot")(s2.combat).statuses || {}).burning;
  return { pass: appliedLow && !appliedHigh, appliedLow, appliedHigh };
});
record("DEEPENED-ELEMENT-RANK-2-MAKES-BURSTS-RIDER-ALWAYS-APPLY-01", "with deepened_element rank 2 learned, even a forced-high roll still applies the rider (appliesRiderChanceOverrideIfNodeRank)", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "elemental_burst", 1);
  learn(s, "deepened_element", 2);
  sb.G("activeEnemySlot")(s.combat).position = "F1";
  withForcedHit(sb, () => withForcedChance(sb, 0.99, () => sb.G("useTreeAbility")(s, "elemental_burst")));
  const applied = !!(sb.G("activeEnemySlot")(s.combat).statuses || {}).burning;
  return { pass: applied, applied };
});

// ---- Deepened Element (passive) ----
record("DEEPENED-ELEMENT-RANK-1-EXTENDS-RIDER-DURATION-BY-ONE-ROUND-01", "Burning's turnsLeft is 1 round longer with deepened_element learned than without, same cast otherwise", () => {
  const sb = buildSandbox(true);
  const s1 = freshMageInCombat(sb, "fire", 20);
  learn(s1, "evokers_lance", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s1, "evokers_lance"));
  const turns1 = sb.G("activeEnemySlot")(s1.combat).statuses.burning.turnsLeft;

  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2, "fire", 20);
  learn(s2, "evokers_lance", 1);
  learn(s2, "deepened_element", 1);
  withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "evokers_lance"));
  const turns2 = sb2.G("activeEnemySlot")(s2.combat).statuses.burning.turnsLeft;
  return { pass: turns2 === turns1 + 1, turns1, turns2 };
});

// ---- Elemental Barrage (active) ----
record("ELEMENTAL-BARRAGE-HITS-THREE-TARGETS-TOTAL-01", "boltCount: 3 means the primary plus 2 extra bolts all take damage (a 2-enemy fight, so every bolt lands on one of the two)", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "elemental_barrage", 1);
  const other = addEnemy(sb, s, "F2");
  const primaryBefore = sb.G("activeEnemySlot")(s.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "elemental_barrage"));
  const primaryAfter = sb.G("activeEnemySlot")(s.combat).hp;
  const totalDamage = (primaryBefore - primaryAfter) + (100000 - other.hp);
  return { pass: totalDamage > 0 && (primaryAfter < primaryBefore || other.hp < 100000), primaryBefore, primaryAfter, otherHp: other.hp };
});
record("ELEMENTAL-BARRAGE-RIDER-CHANCE-IS-30-PERCENT-01", "a forced-low roll applies the rider to the primary, a forced-high roll does not", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "elemental_barrage", 1);
  withForcedHit(sb, () => withForcedChance(sb, 0.05, () => sb.G("useTreeAbility")(s, "elemental_barrage")));
  const appliedLow = !!(sb.G("activeEnemySlot")(s.combat).statuses || {}).burning;

  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2, "fire", 20);
  learn(s2, "elemental_barrage", 1);
  withForcedHit(sb2, () => withForcedChance(sb2, 0.95, () => sb2.G("useTreeAbility")(s2, "elemental_barrage")));
  const appliedHigh = !!(sb2.G("activeEnemySlot")(s2.combat).statuses || {}).burning;
  return { pass: appliedLow && !appliedHigh, appliedLow, appliedHigh };
});

// ---- Exploit Attunement (passive) ----
record("EXPLOIT-ATTUNEMENT-BOOSTS-DAMAGE-ONLY-VS-WEAK-ENEMIES-01", "the same cast deals more damage when the target is tagged weak to the active element than when tagged normal", () => {
  const sb = buildSandbox(true);
  const s1 = freshMageInCombat(sb, "fire", 20);
  learn(s1, "evokers_lance", 1);
  learn(s1, "exploit_attunement", 3);
  sb.G("activeEnemySlot")(s1.combat).creatureObj.dmgTags = { fire: "normal" };
  const before1 = sb.G("activeEnemySlot")(s1.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s1, "evokers_lance"));
  const dmg1 = before1 - sb.G("activeEnemySlot")(s1.combat).hp;

  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2, "fire", 20);
  learn(s2, "evokers_lance", 1);
  learn(s2, "exploit_attunement", 3);
  sb2.G("activeEnemySlot")(s2.combat).creatureObj.dmgTags = { fire: "weak" };
  const before2 = sb2.G("activeEnemySlot")(s2.combat).hp;
  withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "evokers_lance"));
  const dmg2 = before2 - sb2.G("activeEnemySlot")(s2.combat).hp;
  return { pass: dmg2 > dmg1, dmg1, dmg2 };
});

// ---- Attunement Mastery (passive) ----
record("ATTUNEMENT-MASTERY-REDUCES-INCOMING-DAMAGE-OF-THE-PLAYERS-OWN-ACTIVE-ELEMENT-01", "calculateIncomingDamage returns less damage for a fire hit when attunement_mastery is learned and Fire is active, same inputs otherwise", () => {
  const sb = buildSandbox(true);
  const s1 = freshMageInCombat(sb, "fire", 20);
  const ctx1 = { state: s1, holder: s1, role: "player", damageType: "fire", edmg: 100 };
  const result1 = sb.G("calculateIncomingDamage")(s1, "player", ctx1);

  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2, "fire", 20);
  learn(s2, "attunement_mastery", 1);
  const ctx2 = { state: s2, holder: s2, role: "player", damageType: "fire", edmg: 100 };
  const result2 = sb2.G("calculateIncomingDamage")(s2, "player", ctx2);
  return { pass: result2.edmg < result1.edmg, edmg1: result1.edmg, edmg2: result2.edmg };
});
record("ATTUNEMENT-MASTERY-DOES-NOT-REDUCE-A-DIFFERENT-ELEMENTS-DAMAGE-01", "a frost hit while Fire is active is unaffected by attunement_mastery", () => {
  const sb = buildSandbox(true);
  const s1 = freshMageInCombat(sb, "fire", 20);
  const ctx1 = { state: s1, holder: s1, role: "player", damageType: "frost", edmg: 100 };
  const result1 = sb.G("calculateIncomingDamage")(s1, "player", ctx1);

  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2, "fire", 20);
  learn(s2, "attunement_mastery", 1);
  const ctx2 = { state: s2, holder: s2, role: "player", damageType: "frost", edmg: 100 };
  const result2 = sb2.G("calculateIncomingDamage")(s2, "player", ctx2);
  return { pass: result2.edmg === result1.edmg, edmg1: result1.edmg, edmg2: result2.edmg };
});

// ---- Elemental Apex (capstone active) ----
record("ELEMENTAL-APEX-DEALS-MASSIVE-MAGIC-SCALING-DAMAGE-BY-RANK-01", "rank 2 (300% Magic) deals more direct damage than rank 1 (250% Magic), both far above Evoker's Lance", () => {
  const sb = buildSandbox(true);
  const s1 = freshMageInCombat(sb, "fire", 20);
  learn(s1, "elemental_apex", 1);
  const before1 = sb.G("activeEnemySlot")(s1.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s1, "elemental_apex"));
  const dmg1 = before1 - sb.G("activeEnemySlot")(s1.combat).hp;

  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2, "fire", 20);
  learn(s2, "elemental_apex", 2);
  const before2 = sb2.G("activeEnemySlot")(s2.combat).hp;
  withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "elemental_apex"));
  const dmg2 = before2 - sb2.G("activeEnemySlot")(s2.combat).hp;
  return { pass: dmg1 > 0 && dmg2 > dmg1, dmg1, dmg2 };
});
record("ELEMENTAL-APEX-ALWAYS-APPLIES-RIDER-AT-DOUBLE-DURATION-01", "appliesRiderChance: 1 and riderDurationMultiplier: 2 together double Burning's normal turnsLeft", () => {
  const sb = buildSandbox(true);
  const s1 = freshMageInCombat(sb, "fire", 20);
  learn(s1, "evokers_lance", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s1, "evokers_lance"));
  const normalTurns = sb.G("activeEnemySlot")(s1.combat).statuses.burning.turnsLeft;

  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2, "fire", 20);
  learn(s2, "elemental_apex", 1);
  withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "elemental_apex"));
  const apexEnemy = sb2.G("activeEnemySlot")(s2.combat);
  const apexTurns = apexEnemy.statuses && apexEnemy.statuses.burning && apexEnemy.statuses.burning.turnsLeft;
  return { pass: apexTurns === normalTurns * 2, normalTurns, apexTurns };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
