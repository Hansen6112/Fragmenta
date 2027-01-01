// Warrior's Juggernaut (24 Dec, advanced): "the thing that won't fall."
// Covers the advanced-tree unlock (baseTrees: Bulwark OR Breaker),
// the new crossTreePrereq fork-root gate (Ironclad needs real points
// in Bulwark specifically, Colossus in Breaker specifically -- NOT the
// tree-level unlock, which accepts either), tier gates, and every one
// of its 10 nodes: Iron Hide, Immovable, Spiked Plating, Brace for
// Impact, Endure the Storm, Iron Mountain, Mountain's Weight, Bull
// Rush, Thick-Skinned, Titan's Stride.
//
// New generic engine primitives this tree needed, each exercised here:
//  - node.crossTreePrereq (canLearnNode, engine/abilitytrees.js) -- a
//    fork-root prereq tied to points in a DIFFERENT tree of the same
//    class, distinct from tree.unlock.baseTrees (gates the whole tree;
//    either base tree opens the root) and from node.prereq (a sibling
//    node id).
//  - applyPlatingGain / triggerIronMountainIfPlatingBroke (combat.js) --
//    Plating is the player's own existing tempHealth (Item 5), not a
//    new resource; these only add the auto-regen and break-trigger.
//  - triggerSpikedPlatingIfMelee (combat.js), wired into pipeline.js's
//    player-hit-resolution call site alongside Retaliating Ward.
//  - calculateDamage.outgoingFlatBonus (new MOD_HOOKS entry,
//    modifiers.js) -- a flat damage-VALUE add outside every %-
//    multiplier bucket, for Mountain's Weight's "% of max Health as
//    bonus damage" (deliberately not a %-of-the-hit multiplier).
//  - defBuffPctByRank (selfTimedField's own dispatch, combat.js) --
//    Brace for Impact's +Defense%, a new sibling to
//    atkBuffPctByRank/dodgeChanceBuffPctByRank/incomingDmgIncreasePctByRank,
//    writing the SAME playerBuffs.defPctBuff key Tonics' Fortify
//    already established.
//  - node.maxHealthPctBonus (learnNode) / ability.titansStride
//    (applyTreeUtilityAbilityEffect) -- maxHealth has no stat-
//    multiplier hook at all, so both Thick-Skinned (permanent) and
//    Titan's Stride (temporary) mutate state.maxHealth/state.health
//    directly, with an exact stashed delta for clean reversal
//    (respecAbilityTrees; beginTurn's own titansStrideTurns expiry).
//  - applyDamageCap (modifiers.js) now takes the SMALLEST numeric
//    calculateDamage.cap result, not the first -- Immovable is a
//    second real player-side member alongside Unyielding Wall.
//  - PIPELINE_HOOKS.juggernautBullRush (actions.js) -- "a Staggered
//    target also loses its next action," reusing tryApplyEnemyStun
//    (combat.js, Tier 2 item 5/11) exactly as that function's own
//    header anticipated.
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

function freshWarriorInCombat(sb, L) {
  const s = sb.makePlayer("warrior", L || 20);
  s.recomputeStats(false);
  sb.G("startCombat")(s, "stoneback_beetle", L || 20);
  s.health = 1000; s.maxHealth = 1000;
  sb.G("activeEnemySlot")(s.combat).hp = 100000;
  sb.G("activeEnemySlot")(s.combat).maxHp = 100000;
  return s;
}
function learn(s, nodeId, rank) {
  s.learnedNodes[nodeId] = rank;
  if (!Array.isArray(s.passives)) s.passives = [];
  if (!s.passives.includes(nodeId)) s.passives.push(nodeId);
}
function withForcedHit(sb, fn) {
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => true;");
  try { return fn(); } finally { sb.G("attackConnects = __savedAttackConnects;"); }
}
function withForcedChance(sb, chance, fn) {
  sb.G(`__savedRandom = Math.random; Math.random = () => ${chance};`);
  try { return fn(); } finally { sb.G("Math.random = __savedRandom;"); }
}
function spendPointsInTree(sb, s, treeId, amount) {
  const tree = sb.G("getTreeById")("warrior", treeId);
  let spent = 0;
  for (const node of tree.nodes) {
    if (spent >= amount) break;
    const give = Math.min(node.maxRank || 1, amount - spent);
    s.learnedNodes[node.id] = give;
    spent += give;
  }
  return spent;
}

// ---- Tier gates / tree-level unlock ----
record("JUGGERNAUT-IRONCLAD-PATH-SUMS-TO-10-AT-EVERY-GATE-01", "iron_hide+immovable+spiked_plating+brace_for_impact+endure_the_storm+iron_mountain reach tierGates 3/7/8 and total 10", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").warrior.find((t) => t.id === "juggernaut");
  const byId = (id) => tree.nodes.find((n) => n.id === id);
  const root = byId("iron_hide").maxRank + byId("immovable").maxRank;
  const t2 = root + byId("spiked_plating").maxRank + byId("brace_for_impact").maxRank;
  const t3 = t2 + byId("endure_the_storm").maxRank;
  const t4 = t3 + byId("iron_mountain").maxRank;
  return { pass: root === 3 && t2 === 7 && t3 === 8 && t4 === 10 && tree.tierGates[3] === 7 && tree.tierGates[4] === 8, root, t2, t3, t4, tierGates: tree.tierGates };
});
record("JUGGERNAUT-COLOSSUS-PATH-SUMS-TO-10-AT-EVERY-GATE-01", "iron_hide+immovable+mountains_weight+bull_rush+thick_skinned+titans_stride reach the same gates and total 10", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").warrior.find((t) => t.id === "juggernaut");
  const byId = (id) => tree.nodes.find((n) => n.id === id);
  const root = byId("iron_hide").maxRank + byId("immovable").maxRank;
  const t2 = root + byId("mountains_weight").maxRank + byId("bull_rush").maxRank;
  const t3 = t2 + byId("thick_skinned").maxRank;
  const t4 = t3 + byId("titans_stride").maxRank;
  return { pass: root === 3 && t2 === 7 && t3 === 8 && t4 === 10, root, t2, t3, t4 };
});
record("JUGGERNAUT-UNLOCKED-BY-EITHER-BASE-TREE-01", "8 points in Bulwark alone, plus the story flag, unlocks Juggernaut -- Breaker alone also does", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  const tree = sb.G("getTreeById")("warrior", "juggernaut");
  const beforeFlagOnly = sb.G("isAdvancedTreeUnlocked")(s, "warrior", tree);
  sb.G("setAdvancedStoryFlag")(s, "juggernaut_awakening");
  const afterFlagOnlyStillLocked = sb.G("isAdvancedTreeUnlocked")(s, "warrior", tree);
  const spent = spendPointsInTree(sb, s, "bulwark", 8);
  const afterBulwark = sb.G("isAdvancedTreeUnlocked")(s, "warrior", tree);
  return { pass: beforeFlagOnly === false && afterFlagOnlyStillLocked === false && afterBulwark === true, beforeFlagOnly, afterFlagOnlyStillLocked, afterBulwark, spent };
});
record("JUGGERNAUT-LOCKED-WITHOUT-STORY-FLAG-EVEN-WITH-POINTS-01", "8 points in Breaker alone, with no story flag, stays locked", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  const tree = sb.G("getTreeById")("warrior", "juggernaut");
  const spent = spendPointsInTree(sb, s, "breaker", 8);
  return { pass: sb.G("isAdvancedTreeUnlocked")(s, "warrior", tree) === false, spent };
});

// ---- crossTreePrereq (the fork-root gate, distinct from the tree unlock) ----
record("IRONCLAD-FORK-ROOT-NEEDS-REAL-POINTS-IN-BULWARK-SPECIFICALLY-01", "8 points in Breaker (enough to unlock the whole tree) does NOT satisfy Spiked Plating's own crossTreePrereq on Bulwark", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  s.abilityPoints = 20;
  sb.G("setAdvancedStoryFlag")(s, "juggernaut_awakening");
  spendPointsInTree(sb, s, "breaker", 8);
  learn(s, "iron_hide", 2); learn(s, "immovable", 1);
  const beforeBulwark = sb.G("canLearnNode")(s, "warrior", "juggernaut", "spiked_plating");
  spendPointsInTree(sb, s, "bulwark", 8);
  const afterBulwark = sb.G("canLearnNode")(s, "warrior", "juggernaut", "spiked_plating");
  return { pass: beforeBulwark.ok === false && /Bulwark/i.test(beforeBulwark.reason) && afterBulwark.ok === true, beforeBulwark, afterBulwark };
});
record("COLOSSUS-FORK-ROOT-NEEDS-REAL-POINTS-IN-BREAKER-SPECIFICALLY-01", "8 points in Bulwark does NOT satisfy Mountain's Weight's own crossTreePrereq on Breaker", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  s.abilityPoints = 20;
  sb.G("setAdvancedStoryFlag")(s, "juggernaut_awakening");
  spendPointsInTree(sb, s, "bulwark", 8);
  learn(s, "iron_hide", 2); learn(s, "immovable", 1);
  const beforeBreaker = sb.G("canLearnNode")(s, "warrior", "juggernaut", "mountains_weight");
  spendPointsInTree(sb, s, "breaker", 8);
  const afterBreaker = sb.G("canLearnNode")(s, "warrior", "juggernaut", "mountains_weight");
  return { pass: beforeBreaker.ok === false && /Breaker/i.test(beforeBreaker.reason) && afterBreaker.ok === true, beforeBreaker, afterBreaker };
});

// ---- Iron Hide ----
record("IRON-HIDE-GAINS-4-OR-6-PCT-MAX-HEALTH-PLATING-EACH-ROUND-01", "beginTurn tops tempHealth up to 4%/6% of max Health by rank", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  s.maxHealth = 1000; s.health = 1000;
  learn(s, "iron_hide", 1);
  s.combat.player.tempHealth = 0;
  sb.G("applyPlatingGain")(s);
  const rank1 = s.combat.player.tempHealth;
  s.learnedNodes.iron_hide = 2;
  s.combat.player.tempHealth = 0;
  sb.G("applyPlatingGain")(s);
  const rank2 = s.combat.player.tempHealth;
  return { pass: rank1 === 40 && rank2 === 60, rank1, rank2 };
});
record("IRON-HIDE-PLATING-CAPS-AT-20-PCT-MAX-HEALTH-TOTAL-01", "topping up never exceeds the 20% cap, even with Brace for Impact's double active", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  s.maxHealth = 1000; s.health = 1000;
  learn(s, "iron_hide", 2);
  s.combat.player.tempHealth = 190;
  s.combat.player.bracedForImpactTurns = 1; // doubles this tick's gain
  sb.G("applyPlatingGain")(s);
  return { pass: s.combat.player.tempHealth === 200, tempHealth: s.combat.player.tempHealth };
});
record("IRON-HIDE-HEAVY-ARMOR-BONUS-IS-FALSE-WITH-NO-CHEST-ITEM-01", "isWearingHeavyArmor is false with no chest item equipped", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  const heavy = sb.G("isWearingHeavyArmor")(s);
  return { pass: heavy === false, heavy };
});
// Bug fix (31 Dec 2026), Bug 15: armorWeight is now loaded onto real
// chest items (armor-weight-candidates/chests.csv, reviewed 31 Dec,
// tools/load_armor_weight_content.js) -- isWearingHeavyArmor/
// isWearingLightArmor are no longer permanently dormant. This test
// replaces the old "correctly inert today" one above it (kept, since
// the no-chest-item case is still a real, separate check) with a real
// heavy chest item, confirming Iron Hide's own +50% Plating-gain
// multiplier actually applies now.
record("IRON-HIDE-HEAVY-ARMOR-GIVES-50-PCT-MORE-PLATING-GAIN-01", "wearing a real heavy chest item multiplies the round's Plating gain by 1.5x", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  s.maxHealth = 1000; s.health = 1000;
  learn(s, "iron_hide", 1);
  s.combat.player.tempHealth = 0;
  sb.G("applyPlatingGain")(s);
  const withoutHeavy = s.combat.player.tempHealth;
  s.equipment.chest = "a legion breastplate, dented but sound";
  s.recomputeStats(false);
  s.maxHealth = 1000; s.health = 1000;
  const heavy = sb.G("isWearingHeavyArmor")(s);
  s.combat.player.tempHealth = 0;
  sb.G("applyPlatingGain")(s);
  const withHeavy = s.combat.player.tempHealth;
  return { pass: heavy === true && withoutHeavy === 40 && withHeavy === 60, heavy, withoutHeavy, withHeavy };
});
record("IRON-HIDE-NO-GAIN-UNLEARNED-OR-OUTSIDE-COMBAT-01", "rank 0 grants nothing; without combat, applyPlatingGain is a safe no-op", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  s.maxHealth = 1000; s.health = 1000;
  s.combat.player.tempHealth = 0;
  sb.G("applyPlatingGain")(s);
  const unlearned = s.combat.player.tempHealth;
  const s2 = sb.makePlayer("warrior", 20);
  s2.recomputeStats(false);
  learn(s2, "iron_hide", 2);
  const outsideCombat = sb.G("applyPlatingGain")(s2);
  return { pass: unlearned === 0 && Array.isArray(outsideCombat) && outsideCombat.length === 0, unlearned, outsideCombat };
});

// ---- Immovable ----
record("IMMOVABLE-CAPS-A-SINGLE-HIT-AT-25-PCT-MAX-HEALTH-01", "learning it (learnNode's own generic passives push) makes the already-registered passive:immovable entry live", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  s.maxHealth = 1000;
  const before = sb.G("applyDamageCap")(s, "player", { state: s, holder: s, role: "player", edmg: 500 });
  learn(s, "immovable", 1);
  const after = sb.G("applyDamageCap")(s, "player", { state: s, holder: s, role: "player", edmg: 500 });
  return { pass: before === 500 && after === 250, before, after };
});
record("DAMAGE-CAP-TAKES-THE-SMALLEST-RESULT-UNYIELDING-WALL-ON-COOLDOWN-01", "with both Unyielding Wall (on cooldown, returns dmg unchanged) and Immovable active, Immovable's own 25% cap still applies", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  s.maxHealth = 1000;
  learn(s, "immovable", 1);
  s.passives.push("effect:unyielding_wall"); // sourceActiveOn's own hasEffect-style check -- same convention every other "passive"/"effect" source in this suite uses
  s.combat.player.unyieldingWallCooldown = 3; // on cooldown -- applyUnyieldingWall returns dmg UNCHANGED, still a numeric result
  const capped = sb.G("applyDamageCap")(s, "player", { state: s, holder: s, role: "player", edmg: 500 });
  return { pass: capped === 250, capped };
});

// ---- Spiked Plating ----
record("SPIKED-PLATING-REFLECTS-10-OR-20-PCT-OF-ABSORBED-DAMAGE-ON-MELEE-01", "triggerSpikedPlatingIfMelee reflects the right fraction of the absorbed amount, by rank, only on a melee action", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  learn(s, "spiked_plating", 1);
  const before = sb.G("activeEnemySlot")(s.combat).hp;
  sb.G("triggerSpikedPlatingIfMelee")(s, 100, sb.G("activeEnemySlot")(s.combat), { delivery: "melee" });
  const afterRank1 = before - sb.G("activeEnemySlot")(s.combat).hp;
  s.learnedNodes.spiked_plating = 2;
  const before2 = sb.G("activeEnemySlot")(s.combat).hp;
  sb.G("triggerSpikedPlatingIfMelee")(s, 100, sb.G("activeEnemySlot")(s.combat), { delivery: "melee" });
  const afterRank2 = before2 - sb.G("activeEnemySlot")(s.combat).hp;
  const spellLines = sb.G("triggerSpikedPlatingIfMelee")(s, 100, sb.G("activeEnemySlot")(s.combat), { delivery: "spell" });
  return { pass: afterRank1 === 10 && afterRank2 === 20 && spellLines.length === 0, afterRank1, afterRank2, spellLines };
});
record("SPIKED-PLATING-NO-REFLECT-WHEN-NOTHING-WAS-ABSORBED-01", "a zero/negative absorbed amount reflects nothing", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  learn(s, "spiked_plating", 2);
  const lines = sb.G("triggerSpikedPlatingIfMelee")(s, 0, sb.G("activeEnemySlot")(s.combat), { delivery: "melee" });
  return { pass: lines.length === 0, lines };
});

// ---- Brace for Impact ----
record("BRACE-FOR-IMPACT-GRANTS-DEF-PCT-BUFF-AND-DOUBLES-NEXT-PLATING-GAIN-01", "casting sets playerBuffs.defPctBuff by rank and bracedForImpactTurns, which doubles the very next applyPlatingGain tick", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  learn(s, "iron_hide", 1);
  learn(s, "brace_for_impact", 2);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "brace_for_impact"));
  const buff = Object.assign({}, s.combat.player.playerBuffs.defPctBuff);
  const turns = s.combat.player.bracedForImpactTurns;
  s.maxHealth = 1000; s.health = 1000;
  s.combat.player.tempHealth = 0;
  sb.G("applyPlatingGain")(s);
  const doubledGain = s.combat.player.tempHealth;
  return { pass: buff.amount === 0.25 && turns === 1 && doubledGain === 80, buff, turns, doubledGain };
});
// Bug fix (31 Dec 2026), Bug 34: the test above calls applyPlatingGain
// DIRECTLY, bypassing beginTurn entirely -- so it never exercised the
// real bug, which was in beginTurn's own ordering: it decremented
// bracedForImpactTurns to 0 BEFORE calling applyPlatingGain, so by the
// time applyPlatingGain read the field it was already expired and the
// double never fired on a real turn. This test goes through the real
// beginTurn dispatch (like a live fight would) instead of calling
// applyPlatingGain standalone, so it actually would have caught Bug 34.
record("BRACE-FOR-IMPACT-DOUBLES-PLATING-ON-THE-REAL-NEXT-BEGINTURN-01", "casting Brace for Impact, then calling the real beginTurn once, doubles that round's Iron Hide Plating gain -- a second beginTurn (window expired) gains the normal, undoubled amount", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  s.maxHealth = 1000; s.health = 1000;
  learn(s, "iron_hide", 1);
  learn(s, "brace_for_impact", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "brace_for_impact"));
  s.combat.player.tempHealth = 0;
  sb.G("beginTurn")(s);
  const doubledGain = s.combat.player.tempHealth;
  s.combat.player.tempHealth = 0;
  sb.G("beginTurn")(s);
  const normalGain = s.combat.player.tempHealth;
  return { pass: doubledGain === 80 && normalGain === 40 && doubledGain === normalGain * 2, doubledGain, normalGain };
});

// ---- Endure the Storm ----
// Bug fix (31 Dec 2026), Bug 16: redesigned per Tyler -- the old
// stated effect ("Plating also absorbs damage over time") was
// already unconditionally true (Plating IS tempHealth, and
// tempHealth already absorbed every DoT tick with or without this
// node), so the node did nothing new. Replaced with: while you have
// Plating, a DoT tick costs only HALF as much Plating for the same
// damage absorbed. A direct hit (applyPlayerDamage with no isTick
// opt, e.g. a real enemy attack landing via mitigateAndApplyHitOnPlayer)
// is untouched -- still 1-for-1.
record("ENDURE-THE-STORM-HALVES-PLATING-COST-ON-A-DOT-TICK-01", "a DoT tick (isTick: true) costs half as much Plating as the damage it absorbs, once the node is learned", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  s.maxHealth = 1000; s.health = 1000;
  s.combat.player.tempHealth = 50;
  sb.G("applyPlayerDamage")(s, 30, { isTick: true });
  const healthWithoutNode = s.health;
  const tempWithoutNode = s.combat.player.tempHealth;
  learn(s, "endure_the_storm", 1);
  s.combat.player.tempHealth = 50;
  s.health = 1000;
  sb.G("applyPlayerDamage")(s, 30, { isTick: true });
  const healthWithNode = s.health;
  const tempWithNode = s.combat.player.tempHealth;
  return {
    pass: healthWithoutNode === 1000 && tempWithoutNode === 20 && healthWithNode === 1000 && tempWithNode === 35,
    healthWithoutNode, tempWithoutNode, healthWithNode, tempWithNode,
  };
});
record("ENDURE-THE-STORM-DOES-NOT-CHANGE-A-DIRECT-HITS-PLATING-COST-01", "a direct hit (no isTick opt) still costs Plating 1-for-1 even with the node learned -- 'direct hits stay the same'", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  s.maxHealth = 1000; s.health = 1000;
  learn(s, "endure_the_storm", 1);
  s.combat.player.tempHealth = 50;
  sb.G("applyPlayerDamage")(s, 30);
  return { pass: s.health === 1000 && s.combat.player.tempHealth === 20, health: s.health, tempHealth: s.combat.player.tempHealth };
});
record("ENDURE-THE-STORM-DOT-TICK-STILL-FULLY-ABSORBS-UP-TO-DOUBLE-PLATING-01", "the halved cost means a DoT tick can absorb in full even when its raw damage exceeds the Plating pool, as long as it's within double that pool", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  s.maxHealth = 1000; s.health = 1000;
  learn(s, "endure_the_storm", 1);
  s.combat.player.tempHealth = 10;
  sb.G("applyPlayerDamage")(s, 18, { isTick: true });
  const fullyAbsorbed = s.health === 1000 && s.combat.player.tempHealth === 1;
  s.combat.player.tempHealth = 10;
  s.health = 1000;
  sb.G("applyPlayerDamage")(s, 25, { isTick: true });
  const overflowsPastDouble = s.health === 995 && s.combat.player.tempHealth === 0;
  return { pass: fullyAbsorbed && overflowsPastDouble, fullyAbsorbed, overflowsPastDouble, health: s.health, tempHealth: s.combat.player.tempHealth };
});

// ---- Iron Mountain ----
record("IRON-MOUNTAIN-TRIGGERS-ON-PLATING-BREAK-REFILLS-TO-HALF-GRANTS-REDUCTION-01", "tempBefore>0 and now exactly 0 triggers: 2 rounds of ironMountainTurns and Plating refilled to 10% max Health", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  s.maxHealth = 1000;
  learn(s, "iron_mountain", 1);
  s.combat.player.tempHealth = 0; // broke
  const lines = sb.G("triggerIronMountainIfPlatingBroke")(s, s.combat.player, 80);
  return { pass: lines.length > 0 && s.combat.player.ironMountainTurns === 2 && s.combat.player.tempHealth === 100 && s.combat.player.ironMountainUsedThisFight === 1, lines, turns: s.combat.player.ironMountainTurns, temp: s.combat.player.tempHealth, used: s.combat.player.ironMountainUsedThisFight };
});
record("IRON-MOUNTAIN-ONCE-OR-TWICE-PER-FIGHT-BY-RANK-01", "rank 1 triggers once then refuses; rank 2 triggers twice then refuses", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  s.maxHealth = 1000;
  learn(s, "iron_mountain", 1);
  sb.G("triggerIronMountainIfPlatingBroke")(s, s.combat.player, 80);
  s.combat.player.tempHealth = 0;
  const secondAttemptRank1 = sb.G("triggerIronMountainIfPlatingBroke")(s, s.combat.player, 80);
  s.learnedNodes.iron_mountain = 2;
  s.combat.player.ironMountainUsedThisFight = 0;
  s.combat.player.tempHealth = 0;
  sb.G("triggerIronMountainIfPlatingBroke")(s, s.combat.player, 80);
  s.combat.player.tempHealth = 0;
  const secondAttemptRank2 = sb.G("triggerIronMountainIfPlatingBroke")(s, s.combat.player, 80);
  s.combat.player.tempHealth = 0;
  const thirdAttemptRank2 = sb.G("triggerIronMountainIfPlatingBroke")(s, s.combat.player, 80);
  return { pass: secondAttemptRank1.length === 0 && secondAttemptRank2.length > 0 && thirdAttemptRank2.length === 0, secondAttemptRank1, secondAttemptRank2, thirdAttemptRank2 };
});
record("IRON-MOUNTAIN-REDUCTION-APPLIES-20-PCT-WHILE-ACTIVE-01", "tree:warrior:iron_mountain_reduction multiplies incoming damage by 0.80 only while ironMountainTurns > 0", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  learn(s, "iron_mountain", 1);
  s.combat.player.ironMountainTurns = 0;
  const resultInactive = sb.G("MODIFIERS")["tree:warrior:iron_mountain_reduction"].value({ holder: s, role: "player" });
  s.combat.player.ironMountainTurns = 2;
  const resultActive = sb.G("MODIFIERS")["tree:warrior:iron_mountain_reduction"].value({ holder: s, role: "player" });
  return { pass: resultInactive === 1 && resultActive === 0.80, resultInactive, resultActive };
});

// ---- Mountain's Weight ----
record("MOUNTAINS-WEIGHT-ADDS-3-OR-5-PCT-MAX-HEALTH-FLAT-BONUS-DAMAGE-01", "calculateDamage.outgoingFlatBonus sums to round(maxHealth*pct) by rank, doubled during Titan's Stride", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  s.maxHealth = 1000;
  const creature = { magic: 0, element: null };
  learn(s, "mountains_weight", 1);
  const rank1 = sb.G("sumNumeric")(sb.G("runHook")("calculateDamage.outgoingFlatBonus", s, "player", { state: s, holder: s, role: "player", creature, dmg: 50 }));
  s.learnedNodes.mountains_weight = 2;
  const rank2 = sb.G("sumNumeric")(sb.G("runHook")("calculateDamage.outgoingFlatBonus", s, "player", { state: s, holder: s, role: "player", creature, dmg: 50 }));
  s.combat.player.titansStrideTurns = 4;
  const rank2Doubled = sb.G("sumNumeric")(sb.G("runHook")("calculateDamage.outgoingFlatBonus", s, "player", { state: s, holder: s, role: "player", creature, dmg: 50 }));
  return { pass: rank1 === 30 && rank2 === 50 && rank2Doubled === 100, rank1, rank2, rank2Doubled };
});
record("MOUNTAINS-WEIGHT-FLAT-BONUS-IS-ADDED-TO-A-REAL-PLAYER-HIT-01", "rollPlayerDamage's own final dmg includes the flat bonus on top of the normal roll", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  s.maxHealth = 1000; s.atk = 10;
  const creature = sb.G("activeEnemySlot")(s.combat).creatureObj;
  const without = withForcedChance(sb, 0.5, () => sb.G("rollPlayerDamage")(s, creature, null));
  learn(s, "mountains_weight", 2);
  const withNode = withForcedChance(sb, 0.5, () => sb.G("rollPlayerDamage")(s, creature, null));
  return { pass: withNode - without === 50, without, withNode, diff: withNode - without };
});
// Bug fix (31 Dec 2026), Bug 9: the test above only ever exercises
// rollPlayerDamage (combat.js) directly -- in the LIVE dispatch, that
// function is only ever reached from riposteCounterPlayer/
// countercutCounterPlayer (actions.js); a real basic attack or tree
// active runs through rollPlayerDamageCoreForPipeline (pipeline.js)
// instead, its own "byte-identical copy" forked out for the pipeline
// rewrite, which never picked up the outgoingFlatBonus dispatch --
// Mountain's Weight only ever added damage to a riposte/countercut,
// never a real attack. Verified here through a real basic_attack cast
// via usePlayerAction, the actual player-facing path.
record("MOUNTAINS-WEIGHT-FLAT-BONUS-IS-ADDED-TO-A-REAL-BASIC-ATTACK-NOT-JUST-A-RIPOSTE-01", "a real basic_attack cast through usePlayerAction includes Mountain's Weight's own flat bonus, not just rollPlayerDamage's own riposte-only path", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  s.maxHealth = 1000; s.atk = 10;
  sb.G("activeEnemySlot")(s.combat).def = 0;
  const hpBeforeWithout = sb.G("activeEnemySlot")(s.combat).hp;
  withForcedChance(sb, 0.5, () => withForcedHit(sb, () => sb.G("usePlayerAction")(s, "basic_attack")));
  const withoutDmg = hpBeforeWithout - sb.G("activeEnemySlot")(s.combat).hp;
  learn(s, "mountains_weight", 2);
  const hpBeforeWith = sb.G("activeEnemySlot")(s.combat).hp;
  withForcedChance(sb, 0.5, () => withForcedHit(sb, () => sb.G("usePlayerAction")(s, "basic_attack")));
  const withDmg = hpBeforeWith - sb.G("activeEnemySlot")(s.combat).hp;
  return { pass: withDmg - withoutDmg === 50, withoutDmg, withDmg, diff: withDmg - withoutDmg };
});

// ---- Bull Rush ----
record("BULL-RUSH-IS-A-150-OR-175-PCT-ATTACK-ACTION-01", "the registered action's atkPctByRank matches the doc", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").warrior.find((t) => t.id === "juggernaut");
  const node = tree.nodes.find((n) => n.id === "bull_rush");
  return { pass: node.ability.action.atkPctByRank[0] === 1.5 && node.ability.action.atkPctByRank[1] === 1.75 && node.ability.cooldown === 4, atkPctByRank: node.ability.action.atkPctByRank, cooldown: node.ability.cooldown };
});
record("BULL-RUSH-STAGGERED-TARGET-ALSO-LOSES-ITS-NEXT-ACTION-01", "juggernautBullRush grants an enemy stun charge (tryApplyEnemyStun) only when the target already carries the real stagger status", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  const enemy = sb.G("activeEnemySlot")(s.combat);
  const withoutStagger = sb.G("PIPELINE_HOOKS").juggernautBullRush({ state: s, creature: enemy.creatureObj });
  enemy.statuses = enemy.statuses || {};
  sb.G("applyEnemyStatus")(enemy, "stagger", { turns: 2, appliedBy: "player" });
  const withStagger = sb.G("PIPELINE_HOOKS").juggernautBullRush({ state: s, creature: enemy.creatureObj });
  // tryApplyEnemyStun's own success path is silent (returns []), same
  // as every other call site of it -- the real assertion is the status
  // itself, not a flavor line.
  return { pass: withoutStagger.length === 0 && !!(enemy.statuses && enemy.statuses.stunned), withoutStagger, withStagger, stunned: enemy.statuses && enemy.statuses.stunned };
});
record("BULL-RUSH-STUN-CHARGE-ACTUALLY-SKIPS-THE-ENEMYS-NEXT-ACTION-01", "the granted stun charge is consumed by resolveEnemyAction's own top-of-function skip, the same real mechanism Concuss uses", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  const enemy = sb.G("activeEnemySlot")(s.combat);
  sb.G("applyEnemyStatus")(enemy, "stagger", { turns: 2, appliedBy: "player" });
  sb.G("PIPELINE_HOOKS").juggernautBullRush({ state: s, creature: enemy.creatureObj });
  const result = sb.G("resolveEnemyAction")(s, enemy.creatureObj, null, null);
  return { pass: /reeling|stunned|doesn't attack/i.test(result.lines.join(" ")) && result.damage === 0, result };
});

// ---- Thick-Skinned ----
record("THICK-SKINNED-GRANTS-15-PCT-MAX-HEALTH-PERMANENTLY-ON-LEARN-01", "learnNode mutates maxHealth/health directly, adding the current health delta (not a full heal)", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  s.abilityPoints = 5;
  s.maxHealth = 1000; s.health = 600;
  sb.G("setAdvancedStoryFlag")(s, "juggernaut_awakening");
  spendPointsInTree(sb, s, "breaker", 8);
  learn(s, "iron_hide", 2); learn(s, "immovable", 1);
  learn(s, "mountains_weight", 2); learn(s, "bull_rush", 2); // 7 points -- clears the tier 3 gate
  const result = sb.G("learnNode")(s, "warrior", "juggernaut", "thick_skinned");
  return { pass: result.ok === true && s.maxHealth === 1150 && s.health === 750 && s.flags.treeMaxHealthBonusApplied === 150, result, maxHealth: s.maxHealth, health: s.health, stashed: s.flags.treeMaxHealthBonusApplied };
});
record("THICK-SKINNED-BONUS-IS-REVERSED-EXACTLY-BY-RESPEC-01", "respecAbilityTrees subtracts back exactly the stashed delta and clamps health down", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  s.abilityPoints = 8;
  s.maxHealth = 1000; s.health = 1000;
  sb.G("setAdvancedStoryFlag")(s, "juggernaut_awakening");
  spendPointsInTree(sb, s, "breaker", 8);
  learn(s, "iron_hide", 2); learn(s, "immovable", 1);
  learn(s, "mountains_weight", 2); learn(s, "bull_rush", 2); // 7 points -- clears the tier 3 gate, same allocation THICK-SKINNED-GRANTS-...-01 above already uses
  sb.G("learnNode")(s, "warrior", "juggernaut", "thick_skinned");
  s.health = s.maxHealth; // full, so the post-respec clamp is exercised
  sb.G("respecAbilityTrees")(s);
  return { pass: s.maxHealth === 1000 && s.health === 1000 && s.flags.treeMaxHealthBonusApplied === 0, maxHealth: s.maxHealth, health: s.health, stashed: s.flags.treeMaxHealthBonusApplied };
});
// Bug 4: recomputeStats (state.js) runs on plenty of mid-game events
// that have nothing to do with Thick-Skinned -- resolveKill alone
// calls it on every single kill in combat. It used to recalculate
// maxHealth from scratch with no idea the +15% bonus existed, silently
// erasing it; a LATER respec would then subtract the same stashed
// delta a second time, off an already-deflated maxHealth. Verified
// here with a recompute standing in for an intervening kill, then a
// respec straight after -- the bonus survives the recompute and is
// removed exactly once.
record("THICK-SKINNED-SURVIVES-A-STAT-REFRESH-AND-RESPEC-STILL-REMOVES-IT-EXACTLY-ONCE-01", "a recomputeStats call (standing in for a kill mid-fight) after learning Thick-Skinned does not erase the bonus; a respec straight after still removes exactly the stashed delta, not twice", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  s.abilityPoints = 5;
  // freshWarriorInCombat pins maxHealth/health to a convenient fixed
  // 1000 for other tests' HP-pool math, but that's an override, not a
  // recompute-stable value -- recomputeStats always recalculates
  // maxHealth from the character's own real growth formula, so this
  // test re-derives the REAL natural baseline first instead of
  // asserting against the fixture's artificial number.
  s.recomputeStats(false);
  const baseMaxHealth = s.maxHealth;
  sb.G("setAdvancedStoryFlag")(s, "juggernaut_awakening");
  spendPointsInTree(sb, s, "breaker", 8);
  learn(s, "iron_hide", 2); learn(s, "immovable", 1);
  learn(s, "mountains_weight", 2); learn(s, "bull_rush", 2);
  sb.G("learnNode")(s, "warrior", "juggernaut", "thick_skinned");
  const expectedBonus = Math.round(baseMaxHealth * 0.15);
  const afterLearn = { maxHealth: s.maxHealth, stashed: s.flags.treeMaxHealthBonusApplied };
  s.recomputeStats(false); s.recomputeStats(false); s.recomputeStats(false);
  const afterRecomputes = { maxHealth: s.maxHealth, stashed: s.flags.treeMaxHealthBonusApplied };
  s.health = s.maxHealth;
  sb.G("respecAbilityTrees")(s);
  return {
    pass: expectedBonus > 0 && afterLearn.maxHealth === baseMaxHealth + expectedBonus && afterRecomputes.maxHealth === afterLearn.maxHealth && afterRecomputes.stashed === expectedBonus && s.maxHealth === baseMaxHealth && s.flags.treeMaxHealthBonusApplied === 0,
    baseMaxHealth, expectedBonus, afterLearn, afterRecomputes, finalMaxHealth: s.maxHealth, finalStashed: s.flags.treeMaxHealthBonusApplied,
  };
});

// ---- Titan's Stride ----
record("TITANS-STRIDE-GRANTS-20-OR-30-PCT-MAX-HEALTH-FOR-4-ROUNDS-01", "casting mutates maxHealth/health, stashes the exact delta, and opens a 4-round titansStrideTurns window", () => {
  // Calls applyTreeUtilityAbilityEffect directly, bypassing the full
  // useTreeAbility pipeline -- a full cast's own retaliation tail (the
  // enemy's own attack back at the player) can land in between and
  // chip health, which is correct in real play but makes an exact
  // post-cast health assertion non-deterministic from outside that one
  // call, same reasoning bruise_slipstream_ledger.js's own SLIP-SETS-...
  // test already gives for the identical pattern.
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  learn(s, "titans_stride", 1);
  s.maxHealth = 1000; s.health = 1000;
  const node = sb.G("findAnyClassTreeNode")("titans_stride");
  sb.G("applyTreeUtilityAbilityEffect")(s, node, 1, null, null);
  return { pass: s.maxHealth === 1200 && s.health === 1200 && s.combat.player.titansStrideTurns === 4 && s.combat.player.titansStrideHealthBonusApplied === 200, maxHealth: s.maxHealth, health: s.health, turns: s.combat.player.titansStrideTurns, stashed: s.combat.player.titansStrideHealthBonusApplied };
});
record("TITANS-STRIDE-RANK-2-GRANTS-30-PCT-01", "rank 2's higher percentage is read correctly", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  learn(s, "titans_stride", 2);
  s.maxHealth = 1000; s.health = 1000;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "titans_stride"));
  return { pass: s.maxHealth === 1300 && s.combat.player.titansStrideHealthBonusApplied === 300, maxHealth: s.maxHealth, stashed: s.combat.player.titansStrideHealthBonusApplied };
});
record("TITANS-STRIDE-HEALTH-BONUS-REVERSES-EXACTLY-WHEN-THE-WINDOW-EXPIRES-01", "beginTurn's own decrement subtracts back the stashed delta on the tick that brings titansStrideTurns to 0, not before", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  learn(s, "titans_stride", 1);
  s.maxHealth = 1000; s.health = 1000;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "titans_stride"));
  const afterCast = { maxHealth: s.maxHealth, turns: s.combat.player.titansStrideTurns };
  for (let i = 0; i < 3; i++) sb.G("beginTurn")(s);
  const beforeLastTick = { maxHealth: s.maxHealth, turns: s.combat.player.titansStrideTurns };
  sb.G("beginTurn")(s);
  const afterExpiry = { maxHealth: s.maxHealth, turns: s.combat.player.titansStrideTurns, stashed: s.combat.player.titansStrideHealthBonusApplied };
  return {
    pass: afterCast.maxHealth === 1200 && beforeLastTick.turns === 1 && beforeLastTick.maxHealth === 1200 && afterExpiry.turns === 0 && afterExpiry.maxHealth === 1000 && afterExpiry.stashed === 0,
    afterCast, beforeLastTick, afterExpiry,
  };
});
// Bug 8: "loses Health the same way as Thick-Skinned" -- resolveKill
// (combat.js) calls recomputeStats on every kill, and mid-fight is
// exactly when Titan's Stride's own 4-round window is open. Before
// this fix any kill landed while it was active would silently erase
// the temporary bonus early, well before beginTurn's own expiry.
record("TITANS-STRIDE-SURVIVES-A-STAT-REFRESH-MID-WINDOW-01", "a recomputeStats call (standing in for a kill) partway through the 4-round window leaves the temporary bonus in place; it still expires correctly on schedule afterward", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  learn(s, "titans_stride", 1);
  // freshWarriorInCombat's own maxHealth=1000 override doesn't survive
  // a recomputeStats call (it always rebuilds maxHealth from the
  // character's real growth formula), so this test re-derives the
  // real natural baseline first rather than asserting against it.
  s.recomputeStats(false);
  const baseMaxHealth = s.maxHealth;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "titans_stride"));
  const expectedBonus = Math.round(baseMaxHealth * 0.2);
  sb.G("beginTurn")(s); // 1 tick in -- 3 rounds still left on the window
  s.recomputeStats(false); s.recomputeStats(false); // standing in for a couple of mid-fight kills
  const afterRecomputes = { maxHealth: s.maxHealth, turns: s.combat.player.titansStrideTurns, stashed: s.combat.player.titansStrideHealthBonusApplied };
  for (let i = 0; i < 3; i++) sb.G("beginTurn")(s); // the window's remaining 3 rounds tick out
  return {
    pass: expectedBonus > 0 && afterRecomputes.maxHealth === baseMaxHealth + expectedBonus && afterRecomputes.turns === 3 && afterRecomputes.stashed === expectedBonus && s.maxHealth === baseMaxHealth && s.combat.player.titansStrideTurns === 0 && s.combat.player.titansStrideHealthBonusApplied === 0,
    baseMaxHealth, expectedBonus, afterRecomputes, finalMaxHealth: s.maxHealth, finalTurns: s.combat.player.titansStrideTurns, finalStashed: s.combat.player.titansStrideHealthBonusApplied,
  };
});
record("TITANS-STRIDE-DOUBLES-PLATING-GAIN-WHILE-ACTIVE-01", "applyPlatingGain reads titansStrideTurns the same way it reads bracedForImpactTurns", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  s.maxHealth = 1000; s.health = 1000;
  learn(s, "iron_hide", 1);
  s.combat.player.tempHealth = 0;
  s.combat.player.titansStrideTurns = 4;
  sb.G("applyPlatingGain")(s);
  return { pass: s.combat.player.tempHealth === 80, tempHealth: s.combat.player.tempHealth };
});

const pass = ledger.filter((e) => e.pass).length;
console.log(JSON.stringify(ledger, null, 2));
console.log(`\n${pass}/${ledger.length} passed`);
if (pass !== ledger.length) {
  console.log("FAILURES:");
  for (const e of ledger) if (!e.pass) console.log(`  ${e.code}: ${e.description}\n    detail: ${JSON.stringify(e.detail)}`);
}
console.log(`RESULT: ${pass}/${ledger.length}`);
process.exitCode = pass === ledger.length ? 0 : 1;
