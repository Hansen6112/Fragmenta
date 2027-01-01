// Enemy status system spec v0.2 (approved by Tyler, 22 Dec), step 1: the
// bag, applyEnemyStatus, ticking, queries and display -- js/engine/
// enemystatus.js. Nothing in js/ populates the bag yet (burn/bleed/chill/
// stun migrate in step 2; Disarm/Corrode/Hamstring in step 3), so this
// ledger proves the new plumbing directly, the same "test the mechanism
// with a constructed fixture" technique summons_item5_sim_support_ledger.js
// already uses for createSummon/setTrap. The suite's own full-game ledgers
// (run_all.js) are what prove boss_sweep/every frozen fixture stayed
// byte-identical -- that's a property of this file NOT existing yet in
// any of those, not something re-proven here.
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

function freshSlot(sb, creatureOverrides) {
  return {
    creatureObj: Object.assign({ name: "Test Dummy", dangerClass: "normal", def: 20, agi: 10, spd: 10, acc: 10 }, creatureOverrides),
    statuses: {},
    alive: true,
  };
}

// ---- PER_ENEMY_FIELDS / construction sites ----

record("ES1-PER-ENEMY-FIELDS-HAS-STATUSES-01", "PER_ENEMY_FIELDS includes \"statuses\"", () => {
  const sb = buildSandbox(true);
  const fields = sb.G("PER_ENEMY_FIELDS");
  return { pass: fields.includes("statuses"), fields };
});

record("ES1-STARTCOMBAT-ENEMY-HAS-EMPTY-BAG-01", "a real enemy built by startCombat starts with an empty statuses bag", () => {
  const sb = buildSandbox(true);
  sb.seedRandom(1);
  const s = sb.makePlayer("warrior", 10);
  sb.G("startCombat")(s, "gloomhawk", 10);
  const slot = s.combat.enemies[0];
  return { pass: !!slot.statuses && typeof slot.statuses === "object" && Object.keys(slot.statuses).length === 0, statuses: slot.statuses };
});

// ---- applyEnemyStatus: fresh application, refresh, immunity ----

record("ES1-APPLY-FRESH-01", "a fresh application writes turnsLeft/stacks/appliedBy/source/appliedThisTurn", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb);
  const result = sb.G("applyEnemyStatus")(slot, "chilled", { turns: 2, appliedBy: "player", source: "Rime" });
  const entry = slot.statuses.chilled;
  return {
    pass: result.applied && result.statusId === "chilled" && entry.turnsLeft === 2 && entry.stacks === 1 && entry.appliedBy === "player" && entry.source === "Rime" && entry.appliedThisTurn === true,
    result, entry,
  };
});

record("ES1-APPLY-IMMUNE-01", "a creature with statusImmune for this id never gets an entry", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb, { statusImmune: ["bleed"] });
  const result = sb.G("applyEnemyStatus")(slot, "bleed", { turns: 2, appliedBy: "player" });
  return { pass: result.applied === false && result.reason === "immune" && !slot.statuses.bleed, result };
});

record("ES1-APPLY-UNKNOWN-STATUS-01", "an id outside STATUS_EFFECTS is rejected, not silently written", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb);
  const result = sb.G("applyEnemyStatus")(slot, "not_a_real_status", { turns: 2 });
  return { pass: result.applied === false && result.reason === "unknownStatus" && Object.keys(slot.statuses).length === 0, result };
});

record("ES1-APPLY-NONSTACKING-REFRESH-01", "reapplying a non-stackable, non-escalating debuff refreshes to the LARGER of old/new turnsLeft, never stacks", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb);
  sb.G("applyEnemyStatus")(slot, "rooted", { turns: 2, appliedBy: "player" });
  slot.statuses.rooted.turnsLeft = 1; // simulate a tick having run
  sb.G("applyEnemyStatus")(slot, "rooted", { turns: 2, appliedBy: "ally1" });
  const entry = slot.statuses.rooted;
  return { pass: entry.turnsLeft === 2 && entry.stacks === 1 && entry.appliedBy === "ally1", entry };
});

// ---- stacking DoTs ----

record("ES1-APPLY-STACKING-GROWS-AND-CAPS-01", "bleed (stackable, maxStacks 3) adds a stack per application up to the cap, then stays capped", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb);
  sb.G("applyEnemyStatus")(slot, "bleed", { turns: 2, appliedBy: "player", dotPerTurn: 5 });
  const s1 = slot.statuses.bleed.stacks;
  sb.G("applyEnemyStatus")(slot, "bleed", { turns: 2, appliedBy: "player", dotPerTurn: 5 });
  const s2 = slot.statuses.bleed.stacks;
  sb.G("applyEnemyStatus")(slot, "bleed", { turns: 2, appliedBy: "player", dotPerTurn: 5 });
  const s3 = slot.statuses.bleed.stacks;
  sb.G("applyEnemyStatus")(slot, "bleed", { turns: 2, appliedBy: "player", dotPerTurn: 5 });
  const s4 = slot.statuses.bleed.stacks;
  return { pass: s1 === 1 && s2 === 2 && s3 === 3 && s4 === 3, s1, s2, s3, s4 };
});

// ---- escalation (reapplication-based and stack-count-based) ----

record("ES1-ESCALATE-REAPPLY-CHILLED-TO-FROZEN-01", "reapplying Chilled while it's already active escalates to Frozen, not a refresh/stack", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb);
  sb.G("applyEnemyStatus")(slot, "chilled", { turns: 2, appliedBy: "player" });
  const r2 = sb.G("applyEnemyStatus")(slot, "chilled", { turns: 2, appliedBy: "player" });
  return { pass: r2.escalated === true && r2.statusId === "frozen" && !!slot.statuses.frozen && !slot.statuses.chilled, r2, bag: slot.statuses };
});

record("ES1-ESCALATE-STACK-COUNT-BLIGHT-SEED-01", "Blight Seed escalates to Blight once its stack count reaches escalatesAt, not just on reapplication", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb);
  sb.G("applyEnemyStatus")(slot, "blight_seed", { turns: 99, appliedBy: "player" });
  sb.G("applyEnemyStatus")(slot, "blight_seed", { turns: 99, appliedBy: "player" });
  sb.G("applyEnemyStatus")(slot, "blight_seed", { turns: 99, appliedBy: "player" });
  const r4 = sb.G("applyEnemyStatus")(slot, "blight_seed", { turns: 99, appliedBy: "player" });
  const r5 = sb.G("applyEnemyStatus")(slot, "blight_seed", { turns: 99, appliedBy: "player" });
  return { pass: r4.escalated === false && r5.escalated === true && r5.statusId === "blight" && !!slot.statuses.blight && !slot.statuses.blight_seed, r4, r5 };
});

// ---- boss control resistance ----

record("ES1-BOSS-CONTROL-RESIST-CAPS-DURATION-01", "Rooted (a capped short-control status) lands at 1 turn on a boss regardless of the requested duration", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb, { dangerClass: "boss" });
  const result = sb.G("applyEnemyStatus")(slot, "rooted", { turns: 5, appliedBy: "player" });
  return { pass: result.applied && slot.statuses.rooted.turnsLeft === 1, result, entry: slot.statuses.rooted };
});

record("ES1-BOSS-CONTROL-RESIST-ASLEEP-SUBSTITUTES-DROWSY-01", "Asleep lands as Drowsy on a boss, never Asleep itself", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb, { dangerClass: "world_boss" });
  const result = sb.G("applyEnemyStatus")(slot, "asleep", { turns: 1, appliedBy: "player" });
  return { pass: result.applied && result.statusId === "drowsy" && !!slot.statuses.drowsy && !slot.statuses.asleep, result, bag: slot.statuses };
});

record("ES1-BOSS-CONTROL-RESIST-ESCALATION-TARGET-CAPPED-01", "Drowsy escalating to Asleep on a boss lands back at (refreshed) Drowsy, not Asleep -- the cap applies to the escalation target, not just the caller's own id", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb, { dangerClass: "boss" });
  sb.G("applyEnemyStatus")(slot, "drowsy", { turns: 2, appliedBy: "player" });
  const r2 = sb.G("applyEnemyStatus")(slot, "drowsy", { turns: 2, appliedBy: "player" });
  return { pass: r2.applied && r2.statusId === "drowsy" && !!slot.statuses.drowsy && !slot.statuses.asleep, r2, bag: slot.statuses };
});

record("ES1-NON-BOSS-UNAFFECTED-BY-CONTROL-RESIST-01", "the same Rooted application on a normal creature is NOT capped to 1 turn", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb, { dangerClass: "normal" });
  const result = sb.G("applyEnemyStatus")(slot, "rooted", { turns: 5, appliedBy: "player" });
  return { pass: result.applied && slot.statuses.rooted.turnsLeft === 5, result };
});

// ---- queries ----

record("ES1-QUERIES-HAS-AND-OWNED-BY-01", "enemyHasStatus/enemyStatusOwnedBy read the bag correctly", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb);
  sb.G("applyEnemyStatus")(slot, "chilled", { turns: 2, appliedBy: "ally_kessa" });
  const has = sb.G("enemyHasStatus")(slot, "chilled");
  const hasNot = sb.G("enemyHasStatus")(slot, "frozen");
  const ownedByKessa = sb.G("enemyStatusOwnedBy")(slot, "chilled", "ally_kessa");
  const ownedByPlayer = sb.G("enemyStatusOwnedBy")(slot, "chilled", "player");
  return { pass: has === true && hasNot === false && ownedByKessa === true && ownedByPlayer === false };
});

// ---- ticking ----

record("ES1-TICK-DECREMENTS-AFTER-FIRST-TURN-FLAG-CLEARS-01", "a status applied this turn isn't counted down on the very next tick, but IS on the one after", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb);
  sb.G("applyEnemyStatus")(slot, "rooted", { turns: 2, appliedBy: "player" });
  const s = sb.makePlayer("warrior", 10);
  sb.G("startCombat")(s, "gloomhawk", 10);
  sb.G("tickEnemyStatusBag")(s, slot, 0, 0);
  const afterFirst = slot.statuses.rooted.turnsLeft;
  sb.G("tickEnemyStatusBag")(s, slot, 0, 0);
  const afterSecond = slot.statuses.rooted.turnsLeft;
  return { pass: afterFirst === 2 && afterSecond === 1, afterFirst, afterSecond };
});

record("ES1-TICK-REMOVES-AT-ZERO-01", "a status is deleted from the bag once turnsLeft reaches 0", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb);
  sb.G("applyEnemyStatus")(slot, "rooted", { turns: 1, appliedBy: "player" });
  slot.statuses.rooted.appliedThisTurn = false; // simulate: not applied on this specific tick's own turn
  const s = sb.makePlayer("warrior", 10);
  sb.G("startCombat")(s, "gloomhawk", 10);
  const result = sb.G("tickEnemyStatusBag")(s, slot, 0, 0);
  return { pass: !slot.statuses.rooted && result.lines.some((l) => /fades/.test(l)), result, bag: slot.statuses };
});

record("ES1-TICK-DOT-DEALS-DAMAGE-01", "a DoT entry (dotPerTurn set) deals damage on tick through resolveEnemyDotTick, same as today's burn/bleed", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 10);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 10);
  const slot = s.combat.enemies[0];
  const hpBefore = slot.hp;
  sb.G("applyEnemyStatus")(slot, "bleed", { turns: 2, appliedBy: "player", dotPerTurn: 7 });
  slot.statuses.bleed.appliedThisTurn = false;
  const result = sb.G("tickEnemyStatusBag")(s, slot, 0, s.combat.activeIndex);
  return { pass: slot.hp < hpBefore && result.lines.length > 0, hpBefore, hpAfter: slot.hp, lines: result.lines };
});

// ---- display ----

record("ES1-DISPLAY-EMPTY-BAG-IS-BLANK-01", "an empty bag's display suffix is the empty string -- today's \"name (hp/maxHp HP)\" line is untouched", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb);
  const line = sb.G("enemyStatusDisplayLine")(slot);
  return { pass: line === "", line };
});

record("ES1-DISPLAY-FORMATS-NAME-STACKS-TURNS-01", "a populated bag renders \" [Name xStacks turnsLeft, ...]\"", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb);
  sb.G("applyEnemyStatus")(slot, "bleed", { turns: 2, appliedBy: "player", dotPerTurn: 5 });
  sb.G("applyEnemyStatus")(slot, "bleed", { turns: 2, appliedBy: "player", dotPerTurn: 5 });
  sb.G("applyEnemyStatus")(slot, "rooted", { turns: 2, appliedBy: "player" });
  const line = sb.G("enemyStatusDisplayLine")(slot);
  return { pass: line.includes("Bleeding") && line.includes("\u00d72") && line.includes("Rooted") && line.startsWith(" ["), line };
});

// ---- effective-stat routing (combat.js) ----

record("ES1-EFFECTIVE-DEFENSE-READS-BAG-01", "effectiveEnemyDefense sums the status bag's own def debuff (corrosion: -8) alongside creature.def", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 10);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 10);
  const slot = s.combat.enemies[0];
  const creature = slot.creatureObj;
  const before = sb.G("effectiveEnemyDefense")(s, creature);
  sb.G("applyEnemyStatus")(slot, "corrosion", { turns: 3, appliedBy: "player" });
  const after = sb.G("effectiveEnemyDefense")(s, creature);
  return { pass: after === before - 8, before, after };
});

record("ES1-EFFECTIVE-AGILITY-READS-BAG-01", "effectiveEnemyAgility sums the status bag's own agi debuff (chilled: -10) alongside creature.agi", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 10);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 10);
  const slot = s.combat.enemies[0];
  const before = sb.G("effectiveEnemyAgility")(slot);
  sb.G("applyEnemyStatus")(slot, "chilled", { turns: 2, appliedBy: "player" });
  const after = sb.G("effectiveEnemyAgility")(slot);
  return { pass: after === Math.max(0, before - 10), before, after };
});

// Bug fix (2 Jan 2027), Bug 45: Slowed's debuff is declared as a
// PERCENTAGE (agiPct: -0.1, spdPct: -0.2, enemyabilities.js) -- unlike
// Chilled's flat agi: -10 above, which enemyStatusFlatStatTotal already
// read correctly. effectiveEnemyAgility/effectiveEnemySpeed never called
// enemyStatusPctStatTotal at all (the atkPct/defPct siblings on
// effectiveEnemyAtk/effectiveEnemyDefense were the only two readers),
// so Slowed's own debuff was computed into the bag and then silently
// never multiplied in -- "Slowed does nothing to enemies."
record("ES1-EFFECTIVE-AGILITY-READS-BAG-SLOWED-PCT-01", "effectiveEnemyAgility applies Slowed's -10% agiPct as a multiplier on creature.agi, not just chilled's flat agi debuff", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 10);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 10);
  const slot = s.combat.enemies[0];
  const agi = slot.creatureObj.agi || 0;
  const before = sb.G("effectiveEnemyAgility")(slot);
  sb.G("applyEnemyStatus")(slot, "slowed", { turns: 2, appliedBy: "player" });
  const after = sb.G("effectiveEnemyAgility")(slot);
  // Isolates the multiplicative term from whatever additive passive
  // agility (enemyPassiveAgility) this creature also carries -- before
  // and after should differ by exactly 10% of the creature's own base
  // agi, same as atkPct/defPct's own multiplicative convention.
  return { pass: Math.abs(before - after - agi * 0.1) < 1e-9, before, after, agi };
});
record("ES1-EFFECTIVE-SPEED-READS-BAG-SLOWED-PCT-01", "effectiveEnemySpeed applies Slowed's -20% spdPct as a multiplier on creature.spd", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 10);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 10);
  const slot = s.combat.enemies[0];
  const spd = slot.creatureObj.spd || 0;
  const before = sb.G("effectiveEnemySpeed")(slot);
  sb.G("applyEnemyStatus")(slot, "slowed", { turns: 2, appliedBy: "player" });
  const after = sb.G("effectiveEnemySpeed")(slot);
  return { pass: Math.abs(before - after - spd * 0.2) < 1e-9, before, after, spd };
});

// ---- Bug 27: an enemy that burns to death at round start never got its
// own cooldowns/self-buff decay ticked, unlike one that bleeds to death ----
// This has no player-visible effect by itself (the enemy is dead either
// way, and a dead enemy never acts again) -- it was reported and is fixed
// purely for the asymmetry: tickEnemyPassives (combat.js, ability-cooldown
// decrement + self-buff decay) used to be skipped for a burn kill but not
// a bleed kill, a faithfully-reproduced legacy quirk from before the two
// DoTs shared one status bag. beginTurn (combat.js) is what actually
// contains the caller loop this fix touches.
record("ES1-BEGINTURN-TICKS-COOLDOWNS-ON-A-BURN-KILL-01", "an enemy that burns to death this round still has tickEnemyPassives run on it -- its own abilityCooldowns decrements just like a bleed kill's already did", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  sb.seedRandom(1);
  // A pack (stoneback_beetle spawns 5), not a lone gloomhawk -- killing a
  // NON-active pack member off a burn tick must NOT end combat outright
  // (other survivors remain), or the caller's own, unrelated `if
  // (statusResult.comboEnded) return lines;` early-out (beginTurn,
  // combat.js) would stop this test from ever reaching tickEnemyPassives
  // for an entirely different, legitimate reason than the one this bug
  // is about.
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const slot = s.combat.enemies[1];
  slot.hp = 1;
  slot.abilityCooldowns = { test_ability: 2 };
  sb.G("applyEnemyStatus")(slot, "burning", { turns: 3, appliedBy: "player", dotPerTurn: 50 });
  slot.statuses.burning.appliedThisTurn = false;
  sb.G("beginTurn")(s);
  return { pass: slot.alive === false && slot.abilityCooldowns.test_ability === 1, alive: slot.alive, cooldown: slot.abilityCooldowns.test_ability };
});

// ---- Bug 26: Corrode/Concuss's own Defense debuff never reached a
// COMPANION'S own damage against the debuffed enemy ----
// ES1-EFFECTIVE-DEFENSE-READS-BAG-01 just above proves effectiveEnemyDefense
// itself (the function rollPlayerDamage's own branches read for the
// PLAYER's attacks) already sums the status bag correctly. But every ally/
// companion attack formula (actions.js's allyPlain/kitAllyBasic/
// kitAllyAbility) reads an enemy's Defense through stat(state, target, "def")
// instead (combatant.js) -- and that accessor used to pass the SAME
// undebuffed creature.def as both the "base" and "reduced" argument to
// applyStatDefFloor, never consulting the status bag (or enemyDefPenalty)
// at all. Corrode (now the "corrosion" status, -8 Defense, enemy status
// system spec v0.2 step 3) and Concuss (now "stagger", -8 Defense/-15
// Speed, same step -- see acidOnHit/forceOnHit's own comments, actions.js)
// both write into that same bag, so neither ever lowered a companion's
// own effective target Defense, even though they already correctly
// lowered it for the player.
record("ES1-STAT-ENEMY-DEF-READS-BAG-CORROSION-01", "stat(state, enemyCombatant, \"def\") -- the accessor every ally attack formula calls -- now sums the status bag's own def debuff (corrosion: -8), matching effectiveEnemyDefense", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 10);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 10);
  const slot = s.combat.enemies[0];
  const target = sb.G("makeEnemyCombatant")(s, slot, 0);
  const before = sb.G("stat")(s, target, "def");
  sb.G("applyEnemyStatus")(slot, "corrosion", { turns: 3, appliedBy: "player" });
  const after = sb.G("stat")(s, target, "def");
  const viaEffectiveEnemyDefense = sb.G("effectiveEnemyDefense")(s, slot.creatureObj);
  return { pass: after === before - 8 && after === viaEffectiveEnemyDefense, before, after, viaEffectiveEnemyDefense };
});

record("ES1-STAT-ENEMY-DEF-READS-BAG-STAGGER-01", "the same accessor also sums Concuss's own \"stagger\" status (-8 Defense)", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 10);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 10);
  const slot = s.combat.enemies[0];
  const target = sb.G("makeEnemyCombatant")(s, slot, 0);
  const before = sb.G("stat")(s, target, "def");
  sb.G("applyEnemyStatus")(slot, "stagger", { turns: 2, appliedBy: "player" });
  const after = sb.G("stat")(s, target, "def");
  return { pass: after === before - 8, before, after };
});

// ---- Bug 25: Chilled/Frozen never actually reached a PLAYER ATTACK's own
// hit roll ----
// ES1-EFFECTIVE-AGILITY-READS-BAG-01 above already proves
// effectiveEnemyAgility itself correctly reads the status bag off the REAL
// per-fight slot -- but playerAttack/useTreeAbility (resolver.js)/
// useElementAbility each build their own LOCAL enemySlot shim for the hit
// roll (a deliberate live-getter proxy for hp/maxHp/lastDamageType/position,
// so a kill mid-multi-hit-cast doesn't leave later hits reading a dead
// enemy's stats) that never forwarded `.statuses` at all. effectiveEnemyAgility
// summed that shim's `.statuses` (always undefined) via
// enemyStatusFlatStatTotal, which returns 0 for a missing bag -- so Chilled/
// Frozen's own Agility/Speed/Accuracy debuff silently vanished for every
// player attack's own hit-chance roll, even though the real slot (and
// every OTHER reader of it, like the display line or a later DoT tick)
// still had it. Spies on the sandbox's own `attackConnects` to capture the
// exact defenderAgility argument each call site's hit roll actually used,
// rather than a statistical hit-rate sample.
function spyAttackConnects(sb) {
  sb.G("__attackConnectsSpyArgs = []; __origAttackConnects = attackConnects; attackConnects = function(a, b, c, d) { __attackConnectsSpyArgs.push([a, b, c, d]); return __origAttackConnects(a, b, c, d); };");
}
function restoreAttackConnects(sb) {
  sb.G("attackConnects = __origAttackConnects;");
}
function spyArgs(sb) {
  return sb.G("__attackConnectsSpyArgs");
}

record("ES1-PLAYERATTACK-HITROLL-SEES-CHILLED-DEBUFF-01", "playerAttack's own enemySlot shim now forwards .statuses -- its hit roll's defenderAgility argument reflects Chilled's -10, not the raw creature.agi", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 10);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 10);
  // High HP so a faster enemy's own opening retaliation (resolveSpeedInitiative,
  // its OWN attackConnects call, with the PLAYER as defender -- not what this
  // test is about) can't down the player and return early before the
  // player's own hit roll below is ever reached.
  s.health = 9999; s.maxHealth = 9999;
  const slot = s.combat.enemies[0];
  const before = sb.G("effectiveEnemyAgility")(slot);
  sb.G("applyEnemyStatus")(slot, "chilled", { turns: 5, appliedBy: "player" });
  const after = sb.G("effectiveEnemyAgility")(slot);
  spyAttackConnects(sb);
  sb.G("playerAttack")(s);
  const args = spyArgs(sb);
  restoreAttackConnects(sb);
  // The player's own hit roll is always the LAST attackConnects call within
  // one playerAttack -- an earlier call (if any) is a faster enemy/ally's
  // own opening action from resolveSpeedInitiative, which rolls against the
  // PLAYER's agility, not the enemy's.
  const defenderAgility = args.length ? args[args.length - 1][1] : null;
  return { pass: args.length > 0 && defenderAgility === after && after < before, before, after, defenderAgility, callCount: args.length };
});

record("ES1-TREEABILITY-HITROLL-SEES-CHILLED-DEBUFF-01", "useTreeAbility's own identical enemySlot shim (resolver.js) also now forwards .statuses -- Shield Slam's hit roll sees the same Chilled debuff", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 10);
  s.learnedNodes.shield_slam = 1;
  s.equipment.offhand = "a legion-issue shield";
  s.recomputeStats(false);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 10);
  s.health = 9999; s.maxHealth = 9999;
  s.combat.player.rage = 999;
  const slot = s.combat.enemies[0];
  const before = sb.G("effectiveEnemyAgility")(slot);
  sb.G("applyEnemyStatus")(slot, "chilled", { turns: 5, appliedBy: "player" });
  const after = sb.G("effectiveEnemyAgility")(slot);
  spyAttackConnects(sb);
  sb.G("useTreeAbility")(s, "shield_slam");
  const args = spyArgs(sb);
  restoreAttackConnects(sb);
  const defenderAgility = args.length ? args[args.length - 1][1] : null;
  return { pass: args.length > 0 && defenderAgility === after && after < before, before, after, defenderAgility, callCount: args.length };
});

record("ES1-ELEMENTABILITY-HITROLL-SEES-CHILLED-DEBUFF-01", "useElementAbility's own identical enemySlot shim (pipeline.js) also now forwards .statuses -- casting a DIFFERENT element at an already-Chilled enemy still sees the debuff on its own hit roll", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 10);
  s.primaryElement = "fire";
  s.knowledge = 50;
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 10);
  s.health = 9999; s.maxHealth = 9999;
  const slot = s.combat.enemies[0];
  const before = sb.G("effectiveEnemyAgility")(slot);
  sb.G("applyEnemyStatus")(slot, "chilled", { turns: 5, appliedBy: "player" });
  const after = sb.G("effectiveEnemyAgility")(slot);
  spyAttackConnects(sb);
  sb.G("useElementAbility")(s, "fire");
  const args = spyArgs(sb);
  restoreAttackConnects(sb);
  const defenderAgility = args.length ? args[args.length - 1][1] : null;
  return { pass: args.length > 0 && defenderAgility === after && after < before, before, after, defenderAgility, callCount: args.length };
});

// ---- summary ----

const failures = ledger.filter((r) => !r.pass);
if (failures.length) {
  console.log("FAILURES:");
  for (const f of failures) console.log(" ", f.code + ":", f.description, JSON.stringify(f.detail));
}
console.log(`RESULT: ${ledger.filter((r) => r.pass).length}/${ledger.length}`);
if (require.main !== module) module.exports = { ledger };
if (failures.length) process.exitCode = 1;
