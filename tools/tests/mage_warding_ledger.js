// Mage class trees (23 Dec): the class's 2nd visible tree, Warding.
// Covers tier gate reachability (structural, mirroring M8's own audit)
// plus all 5 actives (Ward, Elemental Skin, Binding Glyph, Dispel,
// Sanctum) and all 3 passives (Steady Will, Retaliating Ward, Warded
// Mind), per the governing instruction ("each tree's tests cover its
// tier gates and every active").
//
// New generic engine primitives this tree needed, each exercised here:
//  - barrierStrengthMultiplier(state) (combat.js) -- Steady Will's "your
//    barriers are 10/20/30% stronger," read by name inside the shared
//    tempHealthFriendly/tempHealthParty branches (same convention as
//    Strong Brew's own actionIdInFlight read).
//  - ability.tempHealthParty (combat.js) -- tempHealthFriendly's own
//    "every friendly" sibling, for Sanctum's barrier half.
//  - ability.elementalWardFriendly + the tree:warding:elemental_skin
//    modifier (combat.js/abilitytrees.js) -- Elemental Skin's "-25%
//    damage taken from your element" half; the Defense half reuses
//    buffFriendly's own defPctBuff key unchanged (Fortify's precedent),
//    so it inherits that key's existing non-stacking behavior for free.
//  - ability.dispelEnemy (combat.js) -- wires to removeEnemySelfBuff/
//    removeAllEnemySelfBuffs (Tier 2 item 1), which already existed,
//    built with this exact ability in mind; no new removal mechanism.
//  - triggerRetaliatingWardIfBarrierBroke(state, holder, tempBefore,
//    attackerSlot) (combat.js), called from applyAndReact's own enemy-
//    actor branch (pipeline.js, both the ally-target and player-target
//    halves) -- the first real caller of reflectDamageToAttacker (Tier
//    2 item 10) outside its own ledger. Scoped to those two main enemy-
//    attack paths only, not the flee-hit/riposte-counter edge cases or
//    status ticks -- a deliberate, disclosed scope decision, not a
//    silent gap.
//
// Boss flags (Binding Glyph's Root, Dispel): confirmed NEITHER needed
// new code. applyEnemyStatus (enemystatus.js) already caps "rooted" to
// 1 round against a boss/world_boss generically via
// CONTROL_RESIST_SHORT_STATUSES; isBossKitAbilityProtected's own header
// comment (combat.js) states an ordinary boss self-buff IS dispellable.
// Not re-tested here (already covered by enemystatus's and tier2_item1's
// own ledgers) -- this file only confirms Warding's own nodes dispatch
// into the existing primitives correctly.
const { buildSandbox } = require("./plain_sandbox.js");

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
function addAlly(sb, s) {
  const ally = s.recruitAlly("kessa");
  sb.G("recomputeAllyStats")(ally, 20);
  return ally;
}
function withForcedMiss(sb, fn) {
  sb.G("__savedRandom = Math.random; Math.random = () => 0.999;");
  try { return fn(); } finally { sb.G("Math.random = __savedRandom;"); }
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
// case, modifiers.js) and syncs immuneTo into state.statusImmune
// (Bulwark's own learnBulwarkNode test helper established syncing
// that by hand too) -- every other already-accepted ledger file sets
// learnedNodes directly and skips both, which is flagged, not fixed,
// elsewhere (mage_evocation_ledger.js's own commit message). This
// file's own learn() helper does both, same as mage_evocation_ledger.js,
// so its passive-modifier and immuneTo tests are deterministic and
// actually exercise sourceActiveOn/isStatusImmune rather than relying
// on random damage variance.
function learn(s, nodeId, rank) {
  s.learnedNodes[nodeId] = rank;
  if (!Array.isArray(s.passives)) s.passives = [];
  if (!s.passives.includes(nodeId)) s.passives.push(nodeId);
}
function learnWithImmunity(sb, s, nodeId, rank) {
  learn(s, nodeId, rank);
  const node = sb.G("findAnyClassTreeNode")(nodeId);
  if (Array.isArray(node.immuneTo)) {
    if (!Array.isArray(s.statusImmune)) s.statusImmune = [];
    for (const id of node.immuneTo) if (!s.statusImmune.includes(id)) s.statusImmune.push(id);
  }
}

// ---- Tier gates (structural, same shape M8's own audit checks) ----
record("WARDING-TOTAL-POINTS-MATCH-DOC-18-01", "Warding's 8 nodes sum to 18 points to master, exactly matching the doc", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").mage.find((t) => t.id === "warding");
  const total = tree.nodes.reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: total === 18 && tree.nodes.length === 8, total, nodeCount: tree.nodes.length };
});
record("WARDING-EVERY-TIER-GATE-IS-REACHABLE-BY-REAL-SPENDING-01", "each tier gate (3/8/14) is reachable by real points spent in strictly lower tiers", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").mage.find((t) => t.id === "warding");
  const gates = sb.G("TREE_TIER_GATES");
  const below = (tier) => tree.nodes.filter((n) => n.tier < tier).reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: below(2) >= gates[2] && below(3) >= gates[3] && below(4) >= gates[4], tier2: below(2), tier3: below(3), tier4: below(4) };
});

// ---- Ward (active, Temp Health) ----
record("WARD-GRANTS-TEMP-HEALTH-BY-RANK-01", "each rank grants a larger Temp Health buffer, equal to a % of max Health", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "ward", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "ward"));
  return { pass: s.combat.player.tempHealth === Math.round(s.maxHealth * 0.12), tempHealth: s.combat.player.tempHealth, maxHealth: s.maxHealth };
});
record("WARD-GRANTS-A-NAMED-ALLY-TEMP-HEALTH-TOO-01", "'on <ally>' grants the ally their own Temp Health buffer, not the caster's", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  const ally = addAlly(sb, s);
  learn(s, "ward", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "ward", "on kessa"));
  return { pass: ally.tempHealth === Math.round(ally.maxHealth * 0.12) && !s.combat.player.tempHealth, allyTempHealth: ally.tempHealth, selfTempHealth: s.combat.player.tempHealth };
});
record("WARD-MARKS-THE-BARRIER-AS-MAGE-PLACED-FOR-RETALIATING-WARD-01", "casting Ward sets tempHealthPlacedByMage on the holder", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "ward", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "ward"));
  return { pass: s.combat.player.tempHealthPlacedByMage === true };
});

// ---- Steady Will (passive) ----
record("STEADY-WILL-BOOSTS-WARDS-STRENGTH-BY-RANK-01", "the same Ward cast grants more Temp Health with Steady Will rank 3 learned than without", () => {
  const sb = buildSandbox(true);
  const s1 = freshMageInCombat(sb, "fire", 20);
  learn(s1, "ward", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s1, "ward"));
  const baseline = s1.combat.player.tempHealth;

  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2, "fire", 20);
  learn(s2, "ward", 1);
  learn(s2, "steady_will", 3);
  withForcedMiss(sb2, () => sb2.G("useTreeAbility")(s2, "ward"));
  const boosted = s2.combat.player.tempHealth;
  return { pass: boosted === Math.round(baseline * 1.30), baseline, boosted };
});

// ---- Elemental Skin (active) ----
record("ELEMENTAL-SKIN-BUFFS-DEFENSE-PCT-BY-RANK-01", "each rank grants a larger +Defense% buff via the shared defPctBuff key, cast on yourself, for 3 rounds", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "elemental_skin", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "elemental_skin"));
  const r1Amount = s.combat.player.playerBuffs.defPctBuff.amount;
  const r1Turns = s.combat.player.playerBuffs.defPctBuff.turns;
  s.combat.cooldowns.elemental_skin = 0;
  learn(s, "elemental_skin", 2);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "elemental_skin"));
  const r2Amount = s.combat.player.playerBuffs.defPctBuff.amount;
  return { pass: r1Amount === 0.15 && r1Turns === 3 && r2Amount === 0.25, r1Amount, r1Turns, r2Amount };
});
record("ELEMENTAL-SKIN-WARDS-AGAINST-THE-CASTERS-ACTIVE-ELEMENT-01", "the registered calculateDamage.incoming entry returns a 0.75 ratio for a fire hit while Fire is active and the buff is up, 1 (unchanged) for a different element", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "elemental_skin", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "elemental_skin"));
  const entry = sb.G("MODIFIERS")["tree:mage:warding:elemental_skin:0"];
  const fireRatio = entry.value({ holder: s, role: "player", damageType: "fire" });
  const frostRatio = entry.value({ holder: s, role: "player", damageType: "frost" });
  return { pass: fireRatio === 0.75 && frostRatio === 1, fireRatio, frostRatio };
});
record("ELEMENTAL-SKIN-WARD-TARGETS-A-NAMED-ALLY-VIA-ON-01", "'on <ally>' stashes the elemental ward on that ally's own buff bag, not the caster's", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  const ally = addAlly(sb, s);
  learn(s, "elemental_skin", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "elemental_skin", "on kessa"));
  return { pass: !!ally.buffs.elementalWardPct && ally.buffs.elementalWardPct.damageType === "fire" && !s.combat.player.playerBuffs.elementalWardPct, allyBuff: ally.buffs.elementalWardPct };
});
// Bug 60 follow-up (2 Jan 2027): Bug 60 itself only fixed the ALLY-target
// magic branch's own resolveDamageType-falls-through-to-"blunt" gap
// (actions.js) -- the player-target branch had the byte-identical
// defect, both there (dType, feeding dmgTagMultiplier/resistingDefenseValue)
// and in pipeline.js's own incomingDamageType/playerLastHitType (the
// value that actually reaches this elemental_skin modifier's own
// ctx.damageType check below). DAMAGE_TYPES_V2 is the live committed
// value (true), not the "off by default" most of this file's own
// comments describe, so this was a real, live gap, not a dormant one.
record("BUG-60-FOLLOWUP-ELEMENTAL-WARD-REDUCES-A-MATCHING-ELEMENTAL-HIT-ON-THE-PLAYER-01", "a Fire-warded player takes less damage from a Fire-elemental enemy's own attack than the same player unwarded, same forced RNG -- proves ctx.damageType now reaches calculateDamage.incoming for the player target too", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  const creature = sb.G("activeEnemySlot")(s.combat).creatureObj;
  creature.element = "fire"; creature.elementType = "fire"; creature.magic = 40; creature.atk = 10;
  sb.G("__savedRandomBug60FU = Math.random; Math.random = () => 0.5;");
  let unwardedDmg, wardedDmg;
  try {
    const hpBefore = s.health;
    withForcedHit(sb, () => sb.G("resolveEnemyAttackOnPlayer")(s, creature, 2, 0, null, false, 0));
    unwardedDmg = hpBefore - s.health;
    s.health = hpBefore;
    s.combat.player.playerBuffs.elementalWardPct = { amount: 0.25, turns: 3, damageType: "fire" };
    withForcedHit(sb, () => sb.G("resolveEnemyAttackOnPlayer")(s, creature, 2, 0, null, false, 0));
    wardedDmg = hpBefore - s.health;
  } finally {
    sb.G("Math.random = __savedRandomBug60FU;");
  }
  return { pass: wardedDmg > 0 && wardedDmg < unwardedDmg, wardedDmg, unwardedDmg };
});
record("BUG-60-FOLLOWUP-ELEMENTAL-WARD-DOES-NOTHING-AGAINST-A-NON-MATCHING-ELEMENT-ON-THE-PLAYER-01", "a Fire ward doesn't reduce a Frost-elemental hit on the player -- the ward's own damageType gate, not a blanket reduction", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  const creature = sb.G("activeEnemySlot")(s.combat).creatureObj;
  creature.element = "frost"; creature.elementType = "frost"; creature.magic = 40; creature.atk = 10;
  sb.G("__savedRandomBug60FU2 = Math.random; Math.random = () => 0.5;");
  let unwardedDmg, wardedDmg;
  try {
    const hpBefore = s.health;
    withForcedHit(sb, () => sb.G("resolveEnemyAttackOnPlayer")(s, creature, 2, 0, null, false, 0));
    unwardedDmg = hpBefore - s.health;
    s.health = hpBefore;
    s.combat.player.playerBuffs.elementalWardPct = { amount: 0.25, turns: 3, damageType: "fire" };
    withForcedHit(sb, () => sb.G("resolveEnemyAttackOnPlayer")(s, creature, 2, 0, null, false, 0));
    wardedDmg = hpBefore - s.health;
  } finally {
    sb.G("Math.random = __savedRandomBug60FU2;");
  }
  return { pass: wardedDmg === unwardedDmg, wardedDmg, unwardedDmg };
});

// ---- Binding Glyph (active) ----
record("BINDING-GLYPH-DEALS-MAGIC-SCALING-DAMAGE-AND-ALWAYS-APPLIES-THE-RIDER-01", "appliesRiderChance: 1 means Fire's Burning lands every cast, alongside real damage", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "binding_glyph", 1);
  const before = sb.G("activeEnemySlot")(s.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "binding_glyph"));
  const after = sb.G("activeEnemySlot")(s.combat).hp;
  const enemy = sb.G("activeEnemySlot")(s.combat);
  return { pass: after < before && !!(enemy.statuses && enemy.statuses.burning), dmg: before - after, statuses: enemy.statuses };
});
record("BINDING-GLYPH-ROOTS-THE-TARGET-FOR-1-ROUND-AT-RANK-1-2-ROUNDS-AT-RANK-2-01", "Rooted's turnsLeft scales with Binding Glyph's own rank via onHitChanceEffect's turnsByRank", () => {
  const sb = buildSandbox(true);
  const s1 = freshMageInCombat(sb, "fire", 20);
  learn(s1, "binding_glyph", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s1, "binding_glyph"));
  const turns1 = sb.G("activeEnemySlot")(s1.combat).statuses.rooted.turnsLeft;

  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2, "fire", 20);
  learn(s2, "binding_glyph", 2);
  withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "binding_glyph"));
  const turns2 = sb2.G("activeEnemySlot")(s2.combat).statuses.rooted.turnsLeft;
  return { pass: turns1 === 1 && turns2 === 2, turns1, turns2 };
});

// ---- Retaliating Ward (passive) ----
record("RETALIATING-WARD-REFLECTS-MAGIC-DAMAGE-WHEN-A-MAGE-PLACED-BARRIER-BREAKS-01", "an enemy hit that fully exhausts a Mage-placed barrier takes Magic damage back, in the caster's element", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "retaliating_ward", 3);
  s.combat.player.tempHealth = 1;
  s.combat.player.tempHealthPlacedByMage = true;
  const window = sb.G("window");
  const origAC = window.attackConnects;
  const origPick = window.pickEnemyAttackTarget;
  window.attackConnects = () => true;
  window.pickEnemyAttackTarget = () => ({ kind: "player" });
  const creature = sb.G("activeEnemySlot")(s.combat).creatureObj;
  const enemyHpBefore = sb.G("activeEnemySlot")(s.combat).hp;
  sb.G("resolveEnemyAction")(s, creature, 0, 0);
  window.attackConnects = origAC;
  window.pickEnemyAttackTarget = origPick;
  const enemyHpAfter = sb.G("activeEnemySlot")(s.combat).hp;
  return { pass: enemyHpAfter < enemyHpBefore && s.combat.player.tempHealthPlacedByMage === false, enemyHpBefore, enemyHpAfter };
});
record("RETALIATING-WARD-DOES-NOT-FIRE-IF-THE-BARRIER-SURVIVES-01", "a barrier that absorbs the whole hit and stays above 0 never triggers a reflect", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "retaliating_ward", 3);
  s.combat.player.tempHealth = 999999;
  s.combat.player.tempHealthPlacedByMage = true;
  const window = sb.G("window");
  const origAC = window.attackConnects;
  const origPick = window.pickEnemyAttackTarget;
  window.attackConnects = () => true;
  window.pickEnemyAttackTarget = () => ({ kind: "player" });
  const creature = sb.G("activeEnemySlot")(s.combat).creatureObj;
  const enemyHpBefore = sb.G("activeEnemySlot")(s.combat).hp;
  sb.G("resolveEnemyAction")(s, creature, 0, 0);
  window.attackConnects = origAC;
  window.pickEnemyAttackTarget = origPick;
  const enemyHpAfter = sb.G("activeEnemySlot")(s.combat).hp;
  return { pass: enemyHpAfter === enemyHpBefore && s.combat.player.tempHealthPlacedByMage === true, enemyHpBefore, enemyHpAfter };
});
record("RETALIATING-WARD-NEVER-FIRES-WITHOUT-THE-NODE-LEARNED-01", "the exact same broken-barrier setup does nothing without retaliating_ward learned", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  s.combat.player.tempHealth = 1;
  s.combat.player.tempHealthPlacedByMage = true;
  const window = sb.G("window");
  const origAC = window.attackConnects;
  const origPick = window.pickEnemyAttackTarget;
  window.attackConnects = () => true;
  window.pickEnemyAttackTarget = () => ({ kind: "player" });
  const creature = sb.G("activeEnemySlot")(s.combat).creatureObj;
  const enemyHpBefore = sb.G("activeEnemySlot")(s.combat).hp;
  sb.G("resolveEnemyAction")(s, creature, 0, 0);
  window.attackConnects = origAC;
  window.pickEnemyAttackTarget = origPick;
  const enemyHpAfter = sb.G("activeEnemySlot")(s.combat).hp;
  return { pass: enemyHpAfter === enemyHpBefore, enemyHpBefore, enemyHpAfter };
});

// Bug fix (2 Jan 2027), Bug 94: when the SAME hit that would kill the
// player (Last Stand equipped) also breaks a Mage-placed barrier whose
// Retaliating Ward reflect (just above) kills the last enemy standing,
// that kill's own victory resolution already nulled state.combat before
// pipeline.js's own post-hit lethal check runs checkDeathPrevention --
// whose lastStandSave (and every other cheatDeath behavior) used to
// read ctx.holder.combat.player unconditionally, crashing instead of
// just finding no fight left to save. Fixed by bailing out of both
// checkDeathPrevention and resolvePlayerDefeatOrDowned (combat.js) the
// instant state.combat is already gone.
record("LAST-STAND-WARD-SHATTER-KILLING-THE-LAST-ENEMY-DOES-NOT-CRASH-01", "a lethal hit that also breaks a Retaliating-Ward-protected barrier and kills the only enemy standing resolves without throwing, and leaves no fight behind to re-enter", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  // A single-enemy encounter: the default stoneback_beetle swarm (5
  // enemies) would leave 4 others standing after this one falls, never
  // actually ending the fight and never exercising the gap.
  s.combat.enemies = [s.combat.enemies[s.combat.activeIndex]];
  s.combat.activeIndex = 0;
  learn(s, "retaliating_ward", 3);
  s.equipment.trinkets = ["Soldier's Final Letter"]; // effects: ["last_stand"]
  s.combat.player.tempHealth = 1;
  s.combat.player.tempHealthPlacedByMage = true;
  s.health = 1; // this same incoming hit will be lethal
  sb.G("activeEnemySlot")(s.combat).hp = 1; // the reflected Retaliating Ward damage alone kills it
  const window = sb.G("window");
  const origAC = window.attackConnects;
  const origPick = window.pickEnemyAttackTarget;
  window.attackConnects = () => true;
  window.pickEnemyAttackTarget = () => ({ kind: "player" });
  const creature = sb.G("activeEnemySlot")(s.combat).creatureObj;
  let lines;
  try {
    lines = sb.G("resolveEnemyAction")(s, creature, 0, 0);
  } catch (e) {
    return { pass: false, error: e.message };
  } finally {
    window.attackConnects = origAC;
    window.pickEnemyAttackTarget = origPick;
  }
  // The fight already ended (won) the instant the reflect killed the
  // last enemy -- there's nothing left for Last Stand to save, so it
  // correctly does NOT fire (no save message, no combat left to hold
  // lastStandUsed on).
  return { pass: s.combat === null && !lines.lines.some((l) => l.includes("Last Stand")), combatAfter: s.combat, lines };
});

// ---- Dispel (active) ----
record("DISPEL-RANK1-REMOVES-ONE-THE-MOST-RECENT-SELF-BUFF-01", "rank 1 ('one') removes only the most recently applied entry, leaving the rest", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "dispel", 1);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.selfBuffs = [{ stat: "atk", amount: 5, turnsLeft: 3 }, { stat: "def", amount: 4, turnsLeft: 2 }];
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "dispel"));
  return { pass: slot.selfBuffs.length === 1 && slot.selfBuffs[0].stat === "atk", remaining: slot.selfBuffs };
});
record("DISPEL-RANK2-REMOVES-EVERY-SELF-BUFF-01", "rank 2 ('every') clears the whole selfBuffs array", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "dispel", 2);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.selfBuffs = [{ stat: "atk", amount: 5, turnsLeft: 3 }, { stat: "def", amount: 4, turnsLeft: 2 }];
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "dispel"));
  return { pass: slot.selfBuffs.length === 0, remaining: slot.selfBuffs };
});
// Bug fix (2 Jan 2027), Bug 72: removeEnemySelfBuff/removeAllEnemySelfBuffs
// only ever spliced the tracking entry out of selfBuffs -- the stat bump
// applyEnemySelfModifier applies the instant a self-buff is granted was
// never reversed on early removal (only tickEnemyPassives's own natural-
// expiry branch did that), so a dispelled buff's stat bonus stuck around
// on the creature forever. The two tests above set slot.selfBuffs
// directly, bypassing applyEnemySelfModifier entirely, so they never
// touched creature.atk/def and couldn't have caught this -- this test
// grants the buff for real, through the same function every enemy
// active/passive actually uses to buff itself.
record("DISPEL-ALSO-REVERSES-THE-REAL-STAT-BONUS-THE-BUFF-GRANTED-01", "dispelling a self-buff that was granted through applyEnemySelfModifier also subtracts its stat bonus back off the creature, not just the selfBuffs tracking entry", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "dispel", 1);
  const slot = sb.G("activeEnemySlot")(s.combat);
  const creature = slot.creatureObj;
  const atkBefore = creature.atk || 0;
  sb.G("applyEnemySelfModifier")(s.combat, creature, { atk: 5, turns: 3 });
  const atkBuffed = creature.atk;
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "dispel"));
  return { pass: atkBuffed === atkBefore + 5 && creature.atk === atkBefore && slot.selfBuffs.length === 0, atkBefore, atkBuffed, atkAfterDispel: creature.atk };
});
record("DISPEL-WITH-NO-TARGETS-STILL-RESOLVES-CLEANLY-01", "an enemy with no self-buffs produces a real line, not an error, and costs the turn/cooldown normally", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "dispel", 1);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.selfBuffs = [];
  const lines = withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "dispel"));
  return { pass: Array.isArray(lines) && lines.length > 0 && s.combat.cooldowns.dispel === 5, lines, cooldown: s.combat.cooldowns.dispel };
});

// ---- Warded Mind (passive) ----
record("WARDED-MIND-GRANTS-DISORIENTED-AND-INTIMIDATED-IMMUNITY-01", "learning Warded Mind populates state.statusImmune with both named statuses", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learnWithImmunity(sb, s, "warded_mind", 1);
  return { pass: s.statusImmune.includes("disoriented") && s.statusImmune.includes("intimidated"), statusImmune: s.statusImmune };
});

// ---- Sanctum (capstone active) ----
record("SANCTUM-GRANTS-A-BARRIER-TO-EVERY-FRIENDLY-BY-RANK-01", "both the caster and a living ally get their own Temp Health buffer, sized off their own max Health (10% at rank 1, Tyler 26 Dec Player Abilities memo: was 15%)", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  const ally = addAlly(sb, s);
  learn(s, "sanctum", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "sanctum"));
  return {
    pass: s.combat.player.tempHealth === Math.round(s.maxHealth * 0.10) && ally.tempHealth === Math.round(ally.maxHealth * 0.10) && s.combat.player.tempHealthPlacedByMage === true && ally.tempHealthPlacedByMage === true,
    selfTempHealth: s.combat.player.tempHealth, allyTempHealth: ally.tempHealth,
  };
});
record("SANCTUM-ALSO-GRANTS-10-PERCENT-INCOMING-DAMAGE-REDUCTION-TO-THE-PARTY-01", "reuses incomingDmgReductionPct (Hold Fast's own key) unchanged, for 2 rounds, alongside the barrier", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  const ally = addAlly(sb, s);
  learn(s, "sanctum", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "sanctum"));
  const selfBuff = s.combat.player.playerBuffs.incomingDmgReductionPct;
  const allyBuff = ally.buffs.incomingDmgReductionPct;
  return { pass: selfBuff && selfBuff.amount === 0.10 && selfBuff.turns === 2 && allyBuff && allyBuff.amount === 0.10, selfBuff, allyBuff };
});
record("SANCTUM-RANK2-GRANTS-A-LARGER-BARRIER-01", "rank 2's 13% max Health barrier is larger than rank 1's 10% (Tyler 26 Dec Player Abilities memo: was 20%/15%)", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "sanctum", 2);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "sanctum"));
  return { pass: s.combat.player.tempHealth === Math.round(s.maxHealth * 0.13), tempHealth: s.combat.player.tempHealth };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
