// Engine Build List Tier 2, item 1 (status and enemy-state manipulation,
// 23 Dec): shared registry primitives serving Plague Doctor's Bitter
// Cure/Pandemic, Nightblade's Death's Kiss, Warding's Dispel, Hedgecraft's
// Purloin, Old Magic's Harvest/Red River, and Kabal Inquisitor's
// Suppress/Edict of Silence/Unmaking -- move/copy a status (both via
// applyEnemyStatus, the mover as appliedBy), consume stacks (returns the
// amount consumed), remove/steal an enemy self-buff, raise an enemy
// ability's cooldown (boss limits: +1/round/application cap, blocked
// outright against a pending boss-kit windup). Nothing live calls any of
// these yet -- no tree ability exists to call them -- so every existing
// fight is unaffected; these tests exercise the new primitives directly,
// the same shape every other inert infra item in this engagement has used.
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

// Adds a second enemy to an already-started single-enemy fight, for the
// copy-onto-every-other-enemy primitive -- reuses the real summon-record
// builder (buildSummonedEnemyRecord) rather than hand-rolling a slot
// shape, so it carries every PER_ENEMY_FIELDS default a real pack member
// would.
function addSecondEnemy(sb, s, creatureId, level) {
  const template = sb.G("BESTIARY")[creatureId];
  const creature = sb.G("buildFightCreature")(template, level, template.dangerClass, creatureId);
  const record = sb.G("buildSummonedEnemyRecord")(creatureId, creature, "test", false, null, false);
  s.combat.enemies.push(record);
  return record;
}

// ---- move a status between combatants ----

record("T2I1-MOVE-GENERAL-DEBUFF-PLAYER-TO-ENEMY-01", "moving a non-DoT status (chilled) off the player lands it on an enemy via applyEnemyStatus and clears it from the player", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("apothecary", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const applyPlayerStatus = sb.G("applyPlayerStatus");
  const getStatusEffect = sb.G("getStatusEffect");
  applyPlayerStatus(s, "chilled", getStatusEffect("chilled"), "test");
  const slot = sb.G("activeEnemySlot")(s.combat);
  const result = sb.G("moveStatusOntoEnemy")(s, "player", "chilled", slot, "player", "Bitter Cure");
  const playerStillHas = !!s.combat.player.playerStatuses.chilled;
  const enemyHas = sb.G("enemyHasStatus")(slot, "chilled");
  return { pass: result.applied && !playerStillHas && enemyHas, result, playerStillHas, enemyHas };
});

record("T2I1-MOVE-DOT-STATUS-CONVERTS-PCT-TO-FLAT-01", "moving a %maxHp DoT (bleed) off the player computes a flat dotPerTurn off the player's own maxHealth, since an enemy's own bag never stores a percentage", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("apothecary", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const applyPlayerStatus = sb.G("applyPlayerStatus");
  const getStatusEffect = sb.G("getStatusEffect");
  applyPlayerStatus(s, "bleed", getStatusEffect("bleed"), "test");
  const stacksBefore = s.combat.player.playerStatuses.bleed.stacks || 1;
  const expectedFlat = Math.max(1, Math.round(s.maxHealth * 0.05 * stacksBefore));
  const slot = sb.G("activeEnemySlot")(s.combat);
  sb.G("moveStatusOntoEnemy")(s, "player", "bleed", slot, "player", "Bitter Cure");
  const landed = slot.statuses.bleed;
  return { pass: !!landed && landed.dotPerTurn === expectedFlat, landed, expectedFlat };
});

record("T2I1-MOVE-NO-STATUS-IS-SAFE-NOOP-01", "moving a status the source doesn't actually carry is a safe no-op", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("apothecary", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const slot = sb.G("activeEnemySlot")(s.combat);
  const result = sb.G("moveStatusOntoEnemy")(s, "player", "bleed", slot, "player", "Bitter Cure");
  return { pass: result.applied === false && result.reason === "noStatus", result };
});

record("T2I1-MOVE-FROM-ALLY-TO-ENEMY-01", "moving a status off an ally's own statuses bag clears it from the ally and lands it on the enemy", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("apothecary", 20);
  s.party = [{ name: "Ally", maxHealth: 100, health: 100, alive: true, statuses: {} }];
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const ally = s.party[0];
  const applyAllyStatus = sb.G("applyAllyStatus");
  const getStatusEffect = sb.G("getStatusEffect");
  applyAllyStatus(ally, "pinned", getStatusEffect("pinned"), "test");
  const slot = sb.G("activeEnemySlot")(s.combat);
  const result = sb.G("moveStatusOntoEnemy")(ally, "ally", "pinned", slot, "ally", "Bitter Cure");
  return { pass: result.applied && !ally.statuses.pinned && sb.G("enemyHasStatus")(slot, "pinned"), result, allyStatuses: ally.statuses };
});

// ---- copy a status ----

record("T2I1-COPY-DOESNT-REMOVE-SOURCE-01", "copying a status from one enemy onto another (Pandemic's own shape) leaves the source enemy's own entry untouched", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("apothecary", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  addSecondEnemy(sb, s, "stoneback_beetle", 20);
  const [slotA, slotB] = s.combat.enemies;
  sb.G("applyEnemyStatus")(slotA, "venom", { appliedBy: "player", dotPerTurn: 3 });
  const result = sb.G("copyStatusOntoEnemy")(slotA, "enemy", "venom", slotB, "player", "Pandemic");
  return { pass: result.applied && !!slotA.statuses.venom && !!slotB.statuses.venom, result, aStill: slotA.statuses.venom, bNow: slotB.statuses.venom };
});

record("T2I1-COPY-DURATION-SCALE-01", "Pandemic's own 50%/75%-of-remaining-duration clause scales the copy's turnsLeft, floored at 1 round", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("apothecary", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  addSecondEnemy(sb, s, "stoneback_beetle", 20);
  const [slotA, slotB] = s.combat.enemies;
  sb.G("applyEnemyStatus")(slotA, "venom", { appliedBy: "player", dotPerTurn: 3, turns: 4 });
  sb.G("copyStatusOntoEnemy")(slotA, "enemy", "venom", slotB, "player", "Pandemic", 0.5);
  return { pass: slotB.statuses.venom.turnsLeft === 2, landed: slotB.statuses.venom };
});

record("T2I1-COPY-ONTO-BOSS-STILL-CONTROL-RESIST-CAPPED-01", "a status moved/copied onto a boss still goes through applyEnemyStatus's own existing control-resistance cap -- 'this includes statuses moved or copied onto a boss'", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("apothecary", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.creatureObj.dangerClass = "boss";
  const applyPlayerStatus = sb.G("applyPlayerStatus");
  const getStatusEffect = sb.G("getStatusEffect");
  applyPlayerStatus(s, "pinned", getStatusEffect("pinned"), "test"); // a CONTROL_RESIST_SHORT_STATUSES id
  const result = sb.G("moveStatusOntoEnemy")(s, "player", "pinned", slot, "player", "Bitter Cure");
  return { pass: result.applied && slot.statuses.pinned.turnsLeft === 1, result, landed: slot.statuses.pinned };
});

// ---- consume stacks ----

record("T2I1-CONSUME-STACKS-RETURNS-AMOUNT-AND-CLEARS-01", "consumeEnemyStatusStacks returns the stack count, flat dotPerTurn and remaining turns, then clears the status entirely (Harvest/Red River's own shape)", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("bruise", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const slot = sb.G("activeEnemySlot")(s.combat);
  sb.G("applyEnemyStatus")(slot, "bleed", { appliedBy: "player", dotPerTurn: 5, turns: 2, stacks: 3 });
  const result = sb.G("consumeEnemyStatusStacks")(slot, "bleed");
  return { pass: result.consumed === 3 && result.dotPerTurn === 5 && result.turnsLeft === 2 && !slot.statuses.bleed, result };
});

record("T2I1-CONSUME-STACKS-NO-STATUS-IS-SAFE-NOOP-01", "consuming a status that isn't on the enemy returns all zeroes, no throw", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("bruise", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const slot = sb.G("activeEnemySlot")(s.combat);
  const result = sb.G("consumeEnemyStatusStacks")(slot, "venom");
  return { pass: result.consumed === 0 && result.dotPerTurn === 0 && result.turnsLeft === 0, result };
});

// ---- remove/steal an enemy self-buff ----

record("T2I1-REMOVE-SELF-BUFF-BY-FILTER-01", "removeEnemySelfBuff with a filter removes only the matching entry, leaving the rest in place", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.selfBuffs.push({ stat: "atk", amount: 5, turnsLeft: 3 });
  slot.selfBuffs.push({ stat: "def", amount: 4, turnsLeft: 2 });
  const removed = sb.G("removeEnemySelfBuff")(slot, (b) => b.stat === "atk");
  return { pass: removed.stat === "atk" && slot.selfBuffs.length === 1 && slot.selfBuffs[0].stat === "def", removed, remaining: slot.selfBuffs };
});

record("T2I1-REMOVE-SELF-BUFF-NO-FILTER-REMOVES-LATEST-01", "removeEnemySelfBuff with no filter removes the most recently applied entry (Dispel's own 'one' rank)", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.selfBuffs.push({ stat: "atk", amount: 5, turnsLeft: 3 });
  slot.selfBuffs.push({ stat: "def", amount: 4, turnsLeft: 2 });
  const removed = sb.G("removeEnemySelfBuff")(slot);
  return { pass: removed.stat === "def" && slot.selfBuffs.length === 1, removed, remaining: slot.selfBuffs };
});

record("T2I1-REMOVE-ALL-SELF-BUFFS-01", "removeAllEnemySelfBuffs clears every entry and returns all of them (Dispel's own 'every' rank)", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.selfBuffs.push({ stat: "atk", amount: 5, turnsLeft: 3 });
  slot.selfBuffs.push({ stat: "def", amount: 4, turnsLeft: 2 });
  const removed = sb.G("removeAllEnemySelfBuffs")(slot);
  return { pass: removed.length === 2 && slot.selfBuffs.length === 0, removed, remaining: slot.selfBuffs };
});

record("T2I1-REMOVE-SELF-BUFF-NONE-IS-SAFE-NOOP-01", "removing a self-buff from an enemy with none returns null, no throw", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const slot = sb.G("activeEnemySlot")(s.combat);
  const removed = sb.G("removeEnemySelfBuff")(slot);
  return { pass: removed === null, removed };
});

record("T2I1-REMOVE-SELF-BUFF-DISPELLABLE-ON-A-BOSS-01", "an ordinary boss self-buff IS removable -- 'ordinary boss abilities/self-buffs can be dispelled', nothing here special-cases dangerClass", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.creatureObj.dangerClass = "boss";
  slot.selfBuffs.push({ stat: "def", amount: 6, turnsLeft: 3 });
  const removed = sb.G("removeEnemySelfBuff")(slot);
  return { pass: removed.stat === "def" && slot.selfBuffs.length === 0, removed };
});

// ---- raise an enemy ability's cooldown ----

record("T2I1-RAISE-COOLDOWN-BASIC-01", "raising a normal (non-boss) enemy's ability cooldown adds the full amount", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.abilityCooldowns.test_ability = 1;
  const result = sb.G("raiseEnemyAbilityCooldown")(slot, "test_ability", 2);
  return { pass: result.applied && result.raise === 2 && slot.abilityCooldowns.test_ability === 3, result };
});

record("T2I1-RAISE-COOLDOWN-FROM-ZERO-01", "raising a cooldown that isn't set yet starts from 0", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const slot = sb.G("activeEnemySlot")(s.combat);
  const result = sb.G("raiseEnemyAbilityCooldown")(slot, "test_ability", 2);
  return { pass: result.applied && slot.abilityCooldowns.test_ability === 2, result };
});

record("T2I1-RAISE-COOLDOWN-CAPPED-AT-PLUS1-AGAINST-BOSS-01", "capCooldownRaise's own +1/round/application cap applies against a boss, regardless of the requested amount", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.creatureObj.dangerClass = "boss";
  slot.abilityCooldowns.test_ability = 1;
  const result = sb.G("raiseEnemyAbilityCooldown")(slot, "test_ability", 5);
  return { pass: result.applied && result.raise === 1 && slot.abilityCooldowns.test_ability === 2, result };
});

record("T2I1-RAISE-COOLDOWN-BLOCKED-WHILE-PENDING-WINDUP-01", "raising the cooldown of a boss's own CURRENTLY-WINDING-UP ability is blocked outright -- boss-kit abilities can't be delayed", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.creatureObj.dangerClass = "boss";
  slot.bossState = { pendingWindup: "test_enrage_slam" };
  slot.abilityCooldowns.test_enrage_slam = 1;
  const result = sb.G("raiseEnemyAbilityCooldown")(slot, "test_enrage_slam", 1);
  return { pass: result.applied === false && result.reason === "bossKitProtected" && slot.abilityCooldowns.test_enrage_slam === 1, result };
});

record("T2I1-RAISE-COOLDOWN-ALLOWED-FOR-OTHER-ABILITY-DURING-WINDUP-01", "a DIFFERENT ability's cooldown on the same boss is still raisable (capped at +1) while one ability is mid-windup -- only the pending one is protected", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.creatureObj.dangerClass = "boss";
  slot.bossState = { pendingWindup: "test_enrage_slam" };
  slot.abilityCooldowns.other_ability = 0;
  const result = sb.G("raiseEnemyAbilityCooldown")(slot, "other_ability", 3);
  return { pass: result.applied && result.raise === 1 && slot.abilityCooldowns.other_ability === 1, result };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
