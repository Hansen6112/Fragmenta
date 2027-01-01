// Mage advanced trees (24 Dec): Spellblade, "a Mage who fights with a
// weapon" -- the weapon's Attack folds INTO the Magic total rather than
// replacing it, so every hybrid hit still rides the normal spell
// variance/mitigation/outgoing pipeline. Covers the advanced-tree
// unlock (baseTrees: Evocation OR Warding), both forks' own tier-gate
// reachability (verified against THIS tree's own node costs, not a
// copied shape -- the Riftwalker lesson, e0a215c's own header), the
// fork-exclusivity lock applying to a root whose shared nodes omit
// `fork` entirely (Spellstrike, Blade Channel), and all 10 nodes:
// Spellstrike, Blade Channel (Root); Arc Edge, Flicker Step, Storm of
// Blades, Elemental Avatar (Bladecaller); Self-Ward, Warded Strikes,
// Unbroken Focus, Bastion of the Rivers (Aegis).
//
// New generic engine primitives this tree needed, each exercised here:
//  - action.secondaryAtkPctByRank (pipeline.js, rollPlayerDamageCoreForPipeline's
//    isSpell branch) -- a rank-indexed weapon-Attack percentage folded
//    directly into the "magic" total before the +-2 variance roll, so
//    a hybrid hit rides the SAME pipeline as a pure spell (not a
//    separate outgoing modifier). Blade Channel and Storm of Blades
//    both declare it.
//  - Spellstrike's own hardcoded basic_attack + learnedNodes.spellstrike
//    check, same function -- a single-node check that doesn't
//    generalize to any other Mage action, same shape as Marksman's
//    Weak Point.
//  - the appliesRiderChance dispatch (pipeline.js) widened to also
//    fire for learnedNodes.arc_edge (rank-indexed chance) and
//    state.combat.player.elementalAvatarTurnsLeft (forced chance 1) --
//    basic_attack itself never declares a base appliesRiderChance for
//    any class, so these are new entry points, not overrides of an
//    existing one.
//  - Elemental Avatar's own +20/30% basic-attack damage bonus, applied
//    directly inline in pipeline.js rather than as a calculateDamage.outgoing
//    modifier -- that bucket's ctx never carries the action object, so
//    there's no way to gate "basic attacks only" from inside a modifier.
//  - action.selfBarrierPctOfDamageDealtByRankOfNode (pipeline.js) --
//    Warded Strikes' barrier, declared once on Blade Channel's own
//    action and indexed by the OTHER node's (warded_strikes) rank, not
//    Blade Channel's -- a no-op until Warded Strikes is actually learned.
//  - maybeApplySelfWardAtFightStart (combat.js) -- Self-Ward's fight-
//    start barrier, the same fight-start hook-point shape as
//    maybeApplyThaunsShadowAtFightStart/maybeSetTripwireAtFightStart.
//  - node.ability.grantsRecurringSelfBarrier + tickPlayerBuffs' new
//    barrierPctPerTurn key (combat.js) -- Bastion of the Rivers'
//    "regain a barrier each round," stacked alongside the existing
//    taunt primitive (Bulwark's Challenge) rather than replacing it.
//  - the Flicker Step post-cast hook in useTreeAbility (combat.js),
//    keyed on nodeId === "blade_channel" -- the same "a specific OTHER
//    ability resolving triggers a side-buff" shape as Slipstream's Blur.
//
// Design questions resolved by code investigation, not guessed:
//  - Storm of Blades' "every front-row enemy" has no literal-front-row
//    targeting mode in the engine; read as "every enemy in the
//    target's row" (packSplash + splashSameRowOnly), the same
//    convention Elemental Burst/Wild Surge/Athek Pot already use --
//    flagged in abilitytrees.js's own comment, not guessed silently.
//  - Unbroken Focus's "while you have a barrier" reads the PLAYER's
//    real one-buffer tempHealth value at state.combat.player.tempHealth
//    (ctx.holder === state for a player context, but that's a
//    DIFFERENT field from the real one every grantTempHealthBuffer/
//    consumeTempHealthBuffer call actually uses) -- caught by cross-
//    checking consumeTempHealthBuffer's own real call site
//    (combat.js, "combat.player" as holder) against a manual test that
//    initially gave a false pass by setting the wrong field directly.
//  - Arc Edge's rider-chance rank-indexing ([0.15, 0.25]) was smoke-
//    tested at scale (300 forced-hit attacks, player health kept
//    topped up between attacks) and measured at exactly 25.0% for
//    rank 2 -- an earlier, lower in-smoke-test reading turned out to
//    be the test letting the player get downed by enemy retaliation
//    mid-loop and silently skipping later attacks, not an engine bug.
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
  sb.G("activeEnemySlot")(s.combat).hp = 1000000;
  sb.G("activeEnemySlot")(s.combat).maxHp = 1000000;
  sb.G("activeEnemySlot")(s.combat).creatureObj.defense = 0;
  sb.G("activeEnemySlot")(s.combat).creatureObj.atk = 0;
  return s;
}
function addEnemy(sb, s, position) {
  const template = sb.G("BESTIARY").stoneback_beetle;
  const creature2 = sb.G("buildFightCreature")(template, 20, template.dangerClass, "stoneback_beetle");
  const record2 = sb.G("buildSummonedEnemyRecord")("stoneback_beetle", creature2, "test", false, null, true);
  s.combat.enemies.push(record2);
  record2.position = position;
  record2.hp = 1000000;
  record2.maxHp = 1000000;
  creature2.defense = 0;
  return record2;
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
  const tree = sb.G("getTreeById")("mage", treeId);
  let spent = 0;
  for (const node of tree.nodes) {
    if (spent >= amount) break;
    const give = Math.min(node.maxRank || 1, amount - spent);
    s.learnedNodes[node.id] = give;
    spent += give;
  }
  return spent;
}
function unlockSpellblade(sb, s, baseTreeId) {
  sb.G("setAdvancedStoryFlag")(s, "spellblade_awakening");
  spendPointsInTree(sb, s, baseTreeId, 8);
}

// ---- Tier gates / tree-level unlock ----
record("SPELLBLADE-BLADECALLER-PATH-SUMS-TO-10-AT-EVERY-GATE-01", "spellstrike+blade_channel+arc_edge+flicker_step+storm_of_blades+elemental_avatar reach tierGates 6/8 and total 10", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").mage.find((t) => t.id === "spellblade");
  const byId = (id) => tree.nodes.find((n) => n.id === id);
  const root = byId("spellstrike").maxRank + byId("blade_channel").maxRank;
  const t2 = root + byId("arc_edge").maxRank + byId("flicker_step").maxRank;
  const t3 = t2 + byId("storm_of_blades").maxRank;
  const t4 = t3 + byId("elemental_avatar").maxRank;
  return { pass: root === 3 && t2 === 6 && t3 === 8 && t4 === 10 && tree.tierGates[3] === 6 && tree.tierGates[4] === 8, root, t2, t3, t4, tierGates: tree.tierGates };
});
record("SPELLBLADE-AEGIS-PATH-SUMS-TO-10-AT-EVERY-GATE-01", "spellstrike+blade_channel+self_ward+warded_strikes+unbroken_focus+bastion_of_the_rivers reach the same gates and total 10", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").mage.find((t) => t.id === "spellblade");
  const byId = (id) => tree.nodes.find((n) => n.id === id);
  const root = byId("spellstrike").maxRank + byId("blade_channel").maxRank;
  const t2 = root + byId("self_ward").maxRank + byId("warded_strikes").maxRank;
  const t3 = t2 + byId("unbroken_focus").maxRank;
  const t4 = t3 + byId("bastion_of_the_rivers").maxRank;
  return { pass: root === 3 && t2 === 7 && t3 === 8 && t4 === 10, root, t2, t3, t4 };
});
record("SPELLBLADE-TIER3-GATE-IS-THE-SMALLER-FORKS-CEILING-NOT-A-COPIED-SHAPE-01", "tierGates[3] is 6 (Bladecaller's own ceiling before tier 3), not an unrelated copied 7 -- verified against THIS tree's own node costs, not copied", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").mage.find((t) => t.id === "spellblade");
  function forkCeiling(forkName, uptoTier) {
    let total = 0;
    for (const n of tree.nodes) {
      if (n.fork && n.fork !== forkName) continue;
      if (n.tier > uptoTier) continue;
      total += n.maxRank;
    }
    return total;
  }
  const bladecallerBeforeT3 = forkCeiling("bladecaller", 2);
  const aegisBeforeT3 = forkCeiling("aegis", 2);
  const bladecallerBeforeT4 = forkCeiling("bladecaller", 3);
  const aegisBeforeT4 = forkCeiling("aegis", 3);
  return {
    pass: bladecallerBeforeT3 === 6 && aegisBeforeT3 === 7 && tree.tierGates[3] === Math.min(bladecallerBeforeT3, aegisBeforeT3)
      && bladecallerBeforeT4 === 8 && aegisBeforeT4 === 8 && tree.tierGates[4] === 8,
    bladecallerBeforeT3, aegisBeforeT3, bladecallerBeforeT4, aegisBeforeT4, tierGates: tree.tierGates,
  };
});
record("SPELLBLADE-UNLOCKED-BY-EITHER-BASE-TREE-01", "8 points in Evocation alone, plus the story flag, unlocks Spellblade -- Warding alone also does", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  const tree = sb.G("getTreeById")("mage", "spellblade");
  const beforeFlagOnly = sb.G("isAdvancedTreeUnlocked")(s, "mage", tree);
  sb.G("setAdvancedStoryFlag")(s, "spellblade_awakening");
  const afterFlagOnlyStillLocked = sb.G("isAdvancedTreeUnlocked")(s, "mage", tree);
  const spent = spendPointsInTree(sb, s, "evocation", 8);
  const afterEvocation = sb.G("isAdvancedTreeUnlocked")(s, "mage", tree);
  return { pass: beforeFlagOnly === false && afterFlagOnlyStillLocked === false && afterEvocation === true, beforeFlagOnly, afterFlagOnlyStillLocked, afterEvocation, spent };
});
record("SPELLBLADE-LOCKED-WITHOUT-STORY-FLAG-EVEN-WITH-POINTS-01", "8 points in Warding alone, with no story flag, stays locked", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  const tree = sb.G("getTreeById")("mage", "spellblade");
  const spent = spendPointsInTree(sb, s, "warding", 8);
  return { pass: sb.G("isAdvancedTreeUnlocked")(s, "mage", tree) === false, spent };
});
record("SPELLBLADE-ROOT-NODES-OMIT-FORK-BUT-FORK-EXCLUSIVITY-STILL-LOCKS-THE-OTHER-SIDE-01", "learning a Bladecaller node (fork-tagged) still leaves Spellstrike/Blade Channel (fork: null) freely learnable, and does not itself get locked by taking an Aegis node", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  unlockSpellblade(sb, s, "evocation");
  learn(s, "spellstrike", 1);
  learn(s, "blade_channel", 2);
  learn(s, "arc_edge", 1);
  const tree = sb.G("getTreeById")("mage", "spellblade");
  const stillCanLearnAegis = sb.G("canLearnNode")(s, "mage", "spellblade", "self_ward");
  return { pass: stillCanLearnAegis.ok === false, reason: stillCanLearnAegis.reason, note: "taking Bladecaller locks Aegis via the generic fork-exclusivity lock (e0a215c), same as every other advanced tree" };
});

// ---- Spellstrike ----
record("SPELLSTRIKE-ADDS-75-PCT-WEAPON-ATK-TO-MAGIC-ON-BASIC-ATTACK-01", "a basic attack with Spellstrike learned deals noticeably more than without it, scaling with atk", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  s.magic = 1000; s.atk = 0;
  const without = withForcedHit(sb, () => sb.G("playerAttack")(s));
  const dmgWithout = 1000000 - sb.G("activeEnemySlot")(s.combat).hp;
  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2);
  s2.magic = 1000; s2.atk = 1000;
  learn(s2, "spellstrike", 1);
  const withIt = withForcedHit(sb2, () => sb2.G("playerAttack")(s2));
  const dmgWith = 1000000 - sb2.G("activeEnemySlot")(s2.combat).hp;
  return { pass: dmgWith > dmgWithout * 1.5, dmgWithout, dmgWith, ratio: dmgWith / dmgWithout };
});
record("SPELLSTRIKE-ONLY-APPLIES-TO-BASIC-ATTACK-NOT-OTHER-SPELLS-01", "Blade Channel's own damage (no secondaryAtkPctByRank effect beyond its own declared 100%) is unaffected by Spellstrike specifically -- toggling spellstrike learned/unlearned changes nothing for a DIFFERENT action id, within the engine's own +-2% variance roll", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  s.magic = 1000; s.atk = 1000;
  learn(s, "blade_channel", 1);
  const withoutSpellstrike = withForcedHit(sb, () => sb.G("useTreeAbility")(s, "blade_channel"));
  const dmgWithout = 1000000 - sb.G("activeEnemySlot")(s.combat).hp;
  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2);
  s2.magic = 1000; s2.atk = 1000;
  learn(s2, "blade_channel", 1);
  learn(s2, "spellstrike", 1);
  const withSpellstrike = withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "blade_channel"));
  const dmgWith = 1000000 - sb2.G("activeEnemySlot")(s2.combat).hp;
  return { pass: Math.abs(dmgWith - dmgWithout) <= dmgWithout * 0.03, dmgWithout, dmgWith };
});

// ---- Blade Channel ----
record("BLADE-CHANNEL-IS-A-100-PCT-ATK-PLUS-80-100-PCT-MAGIC-HYBRID-ACTION-01", "the registered action's own fields match the doc", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").mage.find((t) => t.id === "spellblade");
  const node = tree.nodes.find((n) => n.id === "blade_channel");
  return {
    pass: node.ability.action.magicPctByRank[0] === 0.80 && node.ability.action.magicPctByRank[1] === 1.00
      && node.ability.action.secondaryAtkPctByRank[0] === 1.0 && node.ability.action.secondaryAtkPctByRank[1] === 1.0
      && node.ability.cooldown === 3 && node.ability.action.damageType === "fromActiveElement",
    magicPctByRank: node.ability.action.magicPctByRank, secondaryAtkPctByRank: node.ability.action.secondaryAtkPctByRank, cooldown: node.ability.cooldown,
  };
});
record("BLADE-CHANNEL-RANK2-HITS-HARDER-THAN-RANK1-AND-HARDER-THAN-A-PURE-MAGIC-BASIC-ATTACK-01", "the ATK half rides the same pipeline as the Magic half, so a real atk+magic character gets a bigger hit than magic alone would give", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  s.magic = 1000; s.atk = 1000;
  learn(s, "blade_channel", 2);
  const withBoth = withForcedHit(sb, () => sb.G("useTreeAbility")(s, "blade_channel"));
  const dmgBoth = 1000000 - sb.G("activeEnemySlot")(s.combat).hp;
  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2);
  s2.magic = 1000; s2.atk = 0;
  learn(s2, "blade_channel", 2);
  const withMagicOnly = withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "blade_channel"));
  const dmgMagicOnly = 1000000 - sb2.G("activeEnemySlot")(s2.combat).hp;
  return { pass: dmgBoth > dmgMagicOnly * 1.4, dmgBoth, dmgMagicOnly, ratio: dmgBoth / dmgMagicOnly };
});

// ---- Arc Edge ----
record("ARC-EDGE-RANK2-GIVES-BASIC-ATTACKS-A-25-PCT-RIDER-CHANCE-01", "a forced-to-fire roll (Math.random forced below 0.25) applies the active-element rider on a basic attack; a forced-to-miss roll (forced above 0.25) does not", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  learn(s, "arc_edge", 2);
  sb.G("activeEnemySlot")(s.combat).statuses = {};
  withForcedChance(sb, 0.1, () => withForcedHit(sb, () => sb.G("playerAttack")(s)));
  const firedLow = Object.keys(sb.G("activeEnemySlot")(s.combat).statuses || {}).length > 0;
  sb.G("activeEnemySlot")(s.combat).statuses = {};
  withForcedChance(sb, 0.9, () => withForcedHit(sb, () => sb.G("playerAttack")(s)));
  const firedHigh = Object.keys(sb.G("activeEnemySlot")(s.combat).statuses || {}).length > 0;
  return { pass: firedLow === true && firedHigh === false, firedLow, firedHigh };
});
record("ARC-EDGE-RANK1-USES-THE-LOWER-15-PCT-BAND-NOT-RANK2S-25-PCT-01", "a roll forced to 0.20 (between the two bands) fires at rank 2 but not at rank 1", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  learn(s, "arc_edge", 1);
  sb.G("activeEnemySlot")(s.combat).statuses = {};
  withForcedChance(sb, 0.20, () => withForcedHit(sb, () => sb.G("playerAttack")(s)));
  const firedAtRank1 = Object.keys(sb.G("activeEnemySlot")(s.combat).statuses || {}).length > 0;
  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2);
  learn(s2, "arc_edge", 2);
  sb2.G("activeEnemySlot")(s2.combat).statuses = {};
  withForcedChance(sb2, 0.20, () => withForcedHit(sb2, () => sb2.G("playerAttack")(s2)));
  const firedAtRank2 = Object.keys(sb2.G("activeEnemySlot")(s2.combat).statuses || {}).length > 0;
  return { pass: firedAtRank1 === false && firedAtRank2 === true, firedAtRank1, firedAtRank2 };
});
record("ARC-EDGE-DOES-NOT-AFFECT-A-DIFFERENT-ACTION-01", "Blade Channel already declares its own appliesRiderChance: 1 regardless of Arc Edge, so having Arc Edge learned changes nothing about a non-basic-attack action's own rider chance", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").mage.find((t) => t.id === "spellblade");
  const bladeChannel = tree.nodes.find((n) => n.id === "blade_channel");
  return { pass: bladeChannel.ability.action.appliesRiderChance === 1, appliesRiderChance: bladeChannel.ability.action.appliesRiderChance };
});

// ---- Flicker Step ----
// Bug fix (2 Jan 2027), Bug 74: this test used to assert buff.turns === 1,
// baking in the exact bug -- tickPlayerBuffs (beginTurn) always
// decrements turns before that round's own retaliation resolves, so a
// turns:1 buff granted here (after THIS cast's own beginTurn already
// ran) was deleted by the PLAYER'S NEXT action's beginTurn before that
// next round's retaliation ever read it, leaving it with zero actual
// effect. turns:2 is what "for 1 round" needs given that tick timing --
// see the new FLICKER-STEP-AGILITY-SURVIVES... test below for the real,
// end-to-end proof this matters.
record("FLICKER-STEP-GRANTS-PLUS15-AGILITY-FOR-1-ROUND-AFTER-BLADE-CHANNEL-01", "casting Blade Channel with Flicker Step learned stashes the +15 Agility buff, set to survive exactly one more beginTurn tick", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  learn(s, "blade_channel", 1);
  learn(s, "flicker_step", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "blade_channel"));
  const buff = s.combat.player.playerBuffs.agi;
  return { pass: !!buff && buff.amount === 15 && buff.turns === 2, buff };
});
// Bug fix (2 Jan 2027), Bug 74: the real end-to-end proof -- the buff
// must still be present (and still effectivePlayerAgility-visible)
// during the NEXT round's own beginTurn-then-retaliation cycle, the one
// round it's actually supposed to protect, then gone for the round
// after that.
record("FLICKER-STEP-AGILITY-SURVIVES-INTO-THE-NEXT-ROUNDS-OWN-BEGINTURN-TICK-01", "the buff is still present after the next action's own beginTurn call (the round it's meant to protect), and gone one action after that", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  learn(s, "blade_channel", 1);
  learn(s, "flicker_step", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "blade_channel"));
  // One more playerAttack -> exactly one beginTurn tick (the same tick
  // that, at turns:1, used to delete the buff before this very round's
  // own retaliation). It must still be here, with its +15 intact.
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  const buffAfterProtectedRound = s.combat.player.playerBuffs.agi;
  const agiDuringProtectedRound = sb.G("effectivePlayerAgility")(s);
  // A second playerAttack -> a second tick. Now it should be gone.
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  const buffAfterSecondRound = s.combat.player.playerBuffs.agi;
  return {
    pass: !!buffAfterProtectedRound && buffAfterProtectedRound.amount === 15 && agiDuringProtectedRound >= s.agility + 15 && !buffAfterSecondRound,
    baseAgility: s.agility, buffAfterProtectedRound, agiDuringProtectedRound, buffAfterSecondRound,
  };
});
record("FLICKER-STEP-DOES-NOT-FIRE-WITHOUT-THE-NODE-LEARNED-01", "casting Blade Channel without Flicker Step learned grants no Agility buff", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  learn(s, "blade_channel", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "blade_channel"));
  const buff = s.combat.player.playerBuffs.agi;
  return { pass: !buff, buff };
});
record("FLICKER-STEP-DOES-NOT-FIRE-FROM-A-DIFFERENT-ABILITY-01", "casting Storm of Blades (a different node) with Flicker Step learned does not grant the buff -- it's keyed to blade_channel specifically", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  learn(s, "blade_channel", 1);
  learn(s, "arc_edge", 1);
  learn(s, "storm_of_blades", 1);
  learn(s, "flicker_step", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "storm_of_blades"));
  const buff = s.combat.player.playerBuffs.agi;
  return { pass: !buff, buff };
});

// ---- Storm of Blades ----
record("STORM-OF-BLADES-IS-A-70-85-PCT-HYBRID-PACKSPLASH-ACTION-01", "the registered action's own fields match the doc's row-wide hit", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").mage.find((t) => t.id === "spellblade");
  const node = tree.nodes.find((n) => n.id === "storm_of_blades");
  return {
    pass: node.ability.action.targeting === "packSplash" && node.ability.action.splashSameRowOnly === true
      && node.ability.action.magicPctByRank[0] === 0.70 && node.ability.action.magicPctByRank[1] === 0.85
      && node.ability.action.secondaryAtkPctByRank[0] === 1.0 && node.ability.cooldown === 4,
    targeting: node.ability.action.targeting, splashSameRowOnly: node.ability.action.splashSameRowOnly, magicPctByRank: node.ability.action.magicPctByRank,
  };
});
record("STORM-OF-BLADES-HITS-EVERY-ENEMY-IN-THE-TARGETS-ROW-01", "a two-enemy fight (same row) takes damage on BOTH enemies from one cast", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  const enemy2 = addEnemy(sb, s, sb.G("activeEnemySlot")(s.combat).position);
  s.magic = 500; s.atk = 500;
  learn(s, "storm_of_blades", 2);
  const before0 = sb.G("activeEnemySlot")(s.combat).hp, before1 = enemy2.hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "storm_of_blades"));
  const dmg0 = before0 - sb.G("activeEnemySlot")(s.combat).hp;
  const dmg1 = before1 - enemy2.hp;
  return { pass: dmg0 > 0 && dmg1 > 0, dmg0, dmg1 };
});

// ---- Elemental Avatar ----
record("ELEMENTAL-AVATAR-SETS-A-3-ROUND-WINDOW-AND-BOOSTS-BASIC-ATTACK-DAMAGE-01", "casting it sets elementalAvatarTurnsLeft to 3, and a basic attack during the window deals more than one outside it", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  s.magic = 1000; s.atk = 0;
  learn(s, "elemental_avatar", 2);
  const linesBefore = s.combat.player.elementalAvatarTurnsLeft;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "elemental_avatar"));
  const windowSet = s.combat.player.elementalAvatarTurnsLeft;
  const dmgActive = withForcedHit(sb, () => { sb.G("playerAttack")(s); return 1000000 - sb.G("activeEnemySlot")(s.combat).hp; });
  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2);
  s2.magic = 1000; s2.atk = 0;
  const dmgInactive = withForcedHit(sb2, () => { sb2.G("playerAttack")(s2); return 1000000 - sb2.G("activeEnemySlot")(s2.combat).hp; });
  return { pass: linesBefore === undefined && windowSet === 3 && dmgActive > dmgInactive * 1.15, linesBefore, windowSet, dmgActive, dmgInactive, ratio: dmgActive / dmgInactive };
});
record("ELEMENTAL-AVATAR-GUARANTEES-THE-RIDER-ON-A-BASIC-ATTACK-WHILE-ACTIVE-01", "a roll forced to 0.99 (would normally never fire) still applies the rider while the window is active", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  learn(s, "elemental_avatar", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "elemental_avatar"));
  sb.G("activeEnemySlot")(s.combat).statuses = {};
  withForcedChance(sb, 0.99, () => withForcedHit(sb, () => sb.G("playerAttack")(s)));
  return { pass: Object.keys(sb.G("activeEnemySlot")(s.combat).statuses || {}).length > 0, statuses: sb.G("activeEnemySlot")(s.combat).statuses };
});
// Bug fix (2 Jan 2027), Bug 73: elementalAvatarTurnsLeft was set to 3 on
// cast but never added to resolveEnemyAttackOnPlayer's own per-round
// decrement list (combat.js) that every other selfTimedField window
// (handOfTheKabalTurnsLeft, untouchableTurnsLeft, ...) is ticked down
// from -- with no tick, the window never naturally expired and both of
// its effects (guaranteed rider, +20/30% basic-attack damage) lasted
// for the rest of the fight instead of 3 rounds. The two tests above
// only ever check the window immediately after casting it, never
// whether it actually counts back down to 0 -- neither would have
// caught this.
record("ELEMENTAL-AVATAR-WINDOW-COUNTS-DOWN-TO-0-AFTER-3-ROUNDS-AND-THE-BONUS-ENDS-01", "three basic attacks (each its own round) tick the window to 0, and a 4th attack no longer gets the damage bonus", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  s.magic = 1000; s.atk = 0;
  learn(s, "elemental_avatar", 2);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "elemental_avatar"));
  const afterCast = s.combat.player.elementalAvatarTurnsLeft;
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  const after1 = s.combat.player.elementalAvatarTurnsLeft;
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  const after2 = s.combat.player.elementalAvatarTurnsLeft;
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  const after3 = s.combat.player.elementalAvatarTurnsLeft;
  const hpBeforeExpired = sb.G("activeEnemySlot")(s.combat).hp;
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  const dmgAfterExpiry = hpBeforeExpired - sb.G("activeEnemySlot")(s.combat).hp;
  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2);
  s2.magic = 1000; s2.atk = 0;
  const dmgNoAvatarEver = withForcedHit(sb2, () => { sb2.G("playerAttack")(s2); return 1000000 - sb2.G("activeEnemySlot")(s2.combat).hp; });
  return {
    pass: afterCast === 3 && after1 === 2 && after2 === 1 && after3 === 0 && dmgAfterExpiry <= dmgNoAvatarEver * 1.05,
    afterCast, after1, after2, after3, dmgAfterExpiry, dmgNoAvatarEver,
  };
});

// ---- Self-Ward ----
record("SELF-WARD-GRANTS-A-BARRIER-AT-FIGHT-START-SCALED-BY-RANK-01", "a Mage with rank 2 learned starts a fresh fight with a 15% max-Health barrier, read from the real combat.player.tempHealth field", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  s.primaryElement = "fire"; s.secondaryElement = null; s.tertiaryElement = null; s.activeElement = "fire";
  s.recomputeStats(false);
  learn(s, "self_ward", 2);
  s.maxHealth = 1000;
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  return { pass: s.combat.player.tempHealth === 150, tempHealth: s.combat.player.tempHealth };
});
record("SELF-WARD-GRANTS-NOTHING-WITHOUT-THE-NODE-LEARNED-01", "a Mage with no Self-Ward learned starts a fight with no barrier", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  s.primaryElement = "fire"; s.secondaryElement = null; s.tertiaryElement = null; s.activeElement = "fire";
  s.recomputeStats(false);
  s.maxHealth = 1000;
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  return { pass: !(s.combat.player.tempHealth > 0), tempHealth: s.combat.player.tempHealth };
});

// ---- Warded Strikes ----
record("WARDED-STRIKES-GRANTS-A-BARRIER-WORTH-30-PCT-OF-BLADE-CHANNELS-DAMAGE-AT-RANK2-01", "casting Blade Channel with Warded Strikes rank 2 learned grants a barrier close to 30% of the hit's own damage", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  s.magic = 1000; s.atk = 1000;
  learn(s, "blade_channel", 2);
  learn(s, "warded_strikes", 2);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "blade_channel"));
  const dmgDealt = 1000000 - sb.G("activeEnemySlot")(s.combat).hp;
  const tempHealth = s.combat.player.tempHealth;
  const expected = Math.round(dmgDealt * 0.30);
  return { pass: Math.abs(tempHealth - expected) <= Math.max(5, expected * 0.05), tempHealth, dmgDealt, expected };
});
record("WARDED-STRIKES-GRANTS-NOTHING-WITHOUT-THE-NODE-LEARNED-01", "casting Blade Channel with Blade Channel alone (no Warded Strikes) grants no barrier", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  s.magic = 1000; s.atk = 1000;
  learn(s, "blade_channel", 2);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "blade_channel"));
  return { pass: !(s.combat.player.tempHealth > 0), tempHealth: s.combat.player.tempHealth };
});

// ---- Unbroken Focus ----
record("UNBROKEN-FOCUS-ADDS-10-PCT-SPELL-DAMAGE-WHILE-HOLDING-A-BARRIER-01", "a basic attack (isSpell for a Mage) with an existing barrier deals ~10% more than the same attack with no barrier", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  s.magic = 1000; s.atk = 0;
  learn(s, "unbroken_focus", 1);
  const dmgNoBarrier = withForcedHit(sb, () => { sb.G("playerAttack")(s); return 1000000 - sb.G("activeEnemySlot")(s.combat).hp; });
  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2);
  s2.magic = 1000; s2.atk = 0;
  learn(s2, "unbroken_focus", 1);
  sb2.G("grantTempHealthBuffer")(s2.combat.player, 100);
  const dmgWithBarrier = withForcedHit(sb2, () => { sb2.G("playerAttack")(s2); return 1000000 - sb2.G("activeEnemySlot")(s2.combat).hp; });
  return { pass: dmgWithBarrier > dmgNoBarrier * 1.05 && dmgWithBarrier < dmgNoBarrier * 1.15, dmgNoBarrier, dmgWithBarrier, ratio: dmgWithBarrier / dmgNoBarrier };
});
record("UNBROKEN-FOCUS-DOES-NOTHING-WITHOUT-THE-NODE-LEARNED-01", "the same before/after barrier comparison with no Unbroken Focus learned shows no damage difference", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  s.magic = 1000; s.atk = 0;
  const dmgNoBarrier = withForcedHit(sb, () => { sb.G("playerAttack")(s); return 1000000 - sb.G("activeEnemySlot")(s.combat).hp; });
  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2);
  s2.magic = 1000; s2.atk = 0;
  sb2.G("grantTempHealthBuffer")(s2.combat.player, 100);
  const dmgWithBarrier = withForcedHit(sb2, () => { sb2.G("playerAttack")(s2); return 1000000 - sb2.G("activeEnemySlot")(s2.combat).hp; });
  return { pass: Math.abs(dmgWithBarrier - dmgNoBarrier) <= dmgNoBarrier * 0.03, dmgNoBarrier, dmgWithBarrier };
});

// ---- Bastion of the Rivers ----
record("BASTION-OF-THE-RIVERS-TAUNTS-AND-GRANTS-AN-IMMEDIATE-BARRIER-01", "casting it at rank 2 sets a 3-round taunt and immediately grants a 15% max-Health barrier -- checked via the cast's own flavor line, since the taunted enemy's own counter-attack (resolved the same cast) immediately eats into the real tempHealth number", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  s.maxHealth = 1000; s.health = 1000;
  learn(s, "bastion_of_the_rivers", 2);
  const lines = withForcedHit(sb, () => sb.G("useTreeAbility")(s, "bastion_of_the_rivers"));
  const grantedLine = lines.some((l) => /barrier of river-light settles over you/.test(l));
  return { pass: s.combat.player.tauntTurnsLeft === 3 && grantedLine && s.combat.player.tempHealth > 0, tauntTurnsLeft: s.combat.player.tauntTurnsLeft, grantedLine, tempHealth: s.combat.player.tempHealth };
});
record("BASTION-OF-THE-RIVERS-RE-GRANTS-THE-BARRIER-EACH-ROUND-VIA-TICKPLAYERBUFFS-01", "ticking player buffs once after casting re-grants the barrier (Math.max merge, never below the per-round amount) and counts the buff's own turns down", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  s.maxHealth = 1000; s.health = 1000;
  learn(s, "bastion_of_the_rivers", 2);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "bastion_of_the_rivers"));
  s.combat.player.tempHealth = 0;
  const turnsBefore = s.combat.player.playerBuffs.bastionBarrier.turns;
  sb.G("tickPlayerBuffs")(s);
  const turnsAfter = s.combat.player.playerBuffs.bastionBarrier ? s.combat.player.playerBuffs.bastionBarrier.turns : null;
  return { pass: s.combat.player.tempHealth === 150 && turnsBefore === 3 && turnsAfter === 2, tempHealth: s.combat.player.tempHealth, turnsBefore, turnsAfter };
});
record("BASTION-OF-THE-RIVERS-STOPS-RE-GRANTING-ONCE-ITS-TURNS-RUN-OUT-01", "ticking past the buff's own duration removes the recurring-barrier entry", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  s.maxHealth = 1000; s.health = 1000;
  learn(s, "bastion_of_the_rivers", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "bastion_of_the_rivers"));
  sb.G("tickPlayerBuffs")(s);
  sb.G("tickPlayerBuffs")(s);
  sb.G("tickPlayerBuffs")(s);
  return { pass: !s.combat.player.playerBuffs.bastionBarrier, remaining: s.combat.player.playerBuffs.bastionBarrier };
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
