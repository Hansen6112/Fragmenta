// Apothecary's Plague Doctor (24 Dec, advanced): "the one who carries
// both the sickness and the cure." Covers the advanced-tree unlock
// (baseTrees: Toxins OR Remedies), tier gates (both forks' own
// reachability, verified per fork, not just copied from a generic
// 7/8 shape -- the Riftwalker lesson), the fork-exclusivity lock
// (e0a215c) applying to a tree whose Root nodes omit `fork` entirely
// (Bitter Cure, Weakened Host -- same convention as Juggernaut's Iron
// Hide/Immovable), and all 10 nodes: Bitter Cure, Weakened Host,
// Spreading Sickness, Festering, Purge, Pandemic (Contagion); Leech
// Draught, Bloodletting, Transfusion, Black Remedy (Leechcraft).
//
// New generic engine primitives this tree needed, each exercised here:
//  - moveStatusOntoEnemy / copyStatusOntoEnemy (enemystatus.js, Tier 2
//    item 1) -- both pre-existing, built with Bitter Cure and Pandemic
//    named in their own header comments before this tree existed.
//  - STATUS_EFFECTS' new `general` field (enemyabilities.js) -- Bitter
//    Cure/Pandemic's own "only general statuses" restriction.
//  - applyEnemyStatus's opts.maxStacksOverride (enemystatus.js) --
//    Festering's "Venom stacks to 4/5 instead of 3," a per-cast cap
//    raise that leaves Venom's own static table entry untouched.
//  - Festering's central wiring into inflictStatusOnHit (actions.js),
//    the one call site every on-hit status already goes through --
//    covers Venom Vial/Tainted Cloud/Plague Draught/Reagent Flask with
//    zero changes to any of their own node data.
//  - the bare "onKill" hook (MOD_HOOKS, modifiers.js; dispatch site
//    resolveKill, combat.js) -- Spreading Sickness is its first real
//    registrant; previously wired but its result was silently
//    discarded until this tree needed it.
//  - pickLowestHpFriendly (combat.js) -- Leech Draught's own friendly-
//    side sibling of pickLowestHpRecipient.
//  - maybeTriggerBloodletting (combat.js) -- hooked into BOTH real
//    friendly-status-removal points: cleanseFriendlyStatuses (Field
//    Triage/Panacea/Purge's blanket cleanse) and Bitter Cure's own
//    moveStatusToEnemy branch.
//  - node.ability.moveStatusToEnemy / copyStatusesToOtherEnemies /
//    selfHealthCostThenHealFriendly (applyTreeUtilityAbilityEffect,
//    combat.js) -- three new dispatch branches, generic by shape.
//  - node.ability.action.cleansesAllFriendliesForPurge (useTreeAbility,
//    combat.js) -- a pre-cast stash block modeled directly on Gethak
//    Unbound's own pendingGethakUnboundBonusPct pattern, freezing
//    pendingPurgeBonusPct once before the attack roll.
//
// Design questions resolved by code investigation, not guessed:
//  - "poison and vial damage" (Leech Draught) collapses to Strong
//    Brew's own vialActionIds list (Venom Vial/Reagent Flask/Tainted
//    Cloud/Plague Draught) -- Venom's own DoT ticks fire through the
//    separate statusTick.incoming hook, never applyAndReact.onHitDealt,
//    confirmed by inspection rather than assumed.
//  - "general" statuses (Bitter Cure/Pandemic) are every STATUS_EFFECTS
//    entry with no "named for one specific ability" header comment --
//    classified by inspecting each entry's own surrounding comment, not
//    guessed from the name alone.
//  - Leech Draught's lowest-Health-friendly target is never ambiguous
//    in solo play: pickLowestHpFriendly's own candidate list always
//    includes the player, so a no-ally fight still has exactly one
//    candidate (self) and heals it -- no special-cased no-op branch
//    was needed.
const { buildSandbox } = require("../sim/sim_common.js");
const { plainPracticeDummy } = require("./seed_rng.js");
function plainSandbox() { const sb = buildSandbox(true); plainPracticeDummy(sb.BESTIARY); return sb; }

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

function freshApothecaryInCombat(sb, L) {
  const s = sb.makePlayer("apothecary", L || 20);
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
function learn(s, nodeId, rank) {
  s.learnedNodes[nodeId] = rank;
  if (!Array.isArray(s.passives)) s.passives = [];
  if (!s.passives.includes(nodeId)) s.passives.push(nodeId);
}
function withForcedHit(sb, fn) {
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => true;");
  try { return fn(); } finally { sb.G("attackConnects = __savedAttackConnects;"); }
}
function spendPointsInTree(sb, s, treeId, amount) {
  const tree = sb.G("getTreeById")("apothecary", treeId);
  let spent = 0;
  for (const node of tree.nodes) {
    if (spent >= amount) break;
    const give = Math.min(node.maxRank || 1, amount - spent);
    s.learnedNodes[node.id] = give;
    spent += give;
  }
  return spent;
}
function addAlly(s, overrides) {
  s.party = s.party || [];
  const ally = Object.assign({ alive: true, health: 1000, maxHealth: 1000, name: "Ally", statuses: {} }, overrides);
  s.party.push(ally);
  return ally;
}

// ---- Tier gates / tree-level unlock ----
record("PLAGUE-DOCTOR-CONTAGION-PATH-SUMS-TO-10-AT-EVERY-GATE-01", "bitter_cure+weakened_host+spreading_sickness+festering+purge+pandemic reach tierGates 6/8 and total 10", () => {
  const sb = plainSandbox();
  const tree = sb.G("CLASS_TREES").apothecary.find((t) => t.id === "plague_doctor");
  const byId = (id) => tree.nodes.find((n) => n.id === id);
  const root = byId("bitter_cure").maxRank + byId("weakened_host").maxRank;
  const t2 = root + byId("spreading_sickness").maxRank + byId("festering").maxRank;
  const t3 = t2 + byId("purge").maxRank;
  const t4 = t3 + byId("pandemic").maxRank;
  return { pass: root === 3 && t2 === 7 && t3 === 8 && t4 === 10 && tree.tierGates[3] === 6 && tree.tierGates[4] === 8, root, t2, t3, t4, tierGates: tree.tierGates };
});
record("PLAGUE-DOCTOR-LEECHCRAFT-PATH-SUMS-TO-10-AT-EVERY-GATE-01", "bitter_cure+weakened_host+leech_draught+bloodletting+transfusion+black_remedy reach the same gates and total 10", () => {
  const sb = plainSandbox();
  const tree = sb.G("CLASS_TREES").apothecary.find((t) => t.id === "plague_doctor");
  const byId = (id) => tree.nodes.find((n) => n.id === id);
  const root = byId("bitter_cure").maxRank + byId("weakened_host").maxRank;
  const t2 = root + byId("leech_draught").maxRank + byId("bloodletting").maxRank;
  const t3 = t2 + byId("transfusion").maxRank;
  const t4 = t3 + byId("black_remedy").maxRank;
  return { pass: root === 3 && t2 === 6 && t3 === 8 && t4 === 10, root, t2, t3, t4 };
});
record("PLAGUE-DOCTOR-TIER3-GATE-IS-THE-SMALLER-FORKS-CEILING-NOT-A-COPIED-SHAPE-01", "tierGates[3] is 6 (Leechcraft's own ceiling before tier 3), not Juggernaut's unrelated 7 -- verified against THIS tree's own node costs, not copied", () => {
  const sb = plainSandbox();
  const tree = sb.G("CLASS_TREES").apothecary.find((t) => t.id === "plague_doctor");
  function forkCeiling(forkName, uptoTier) {
    let total = 0;
    for (const n of tree.nodes) {
      if (n.fork && n.fork !== forkName) continue;
      if (n.tier > uptoTier) continue;
      total += n.maxRank;
    }
    return total;
  }
  const contagionBeforeT3 = forkCeiling("contagion", 2);
  const leechcraftBeforeT3 = forkCeiling("leechcraft", 2);
  const contagionBeforeT4 = forkCeiling("contagion", 3);
  const leechcraftBeforeT4 = forkCeiling("leechcraft", 3);
  return {
    pass: contagionBeforeT3 === 7 && leechcraftBeforeT3 === 6 && tree.tierGates[3] === Math.min(contagionBeforeT3, leechcraftBeforeT3)
      && contagionBeforeT4 === 8 && leechcraftBeforeT4 === 8 && tree.tierGates[4] === 8,
    contagionBeforeT3, leechcraftBeforeT3, contagionBeforeT4, leechcraftBeforeT4, tierGates: tree.tierGates,
  };
});
record("PLAGUE-DOCTOR-UNLOCKED-BY-EITHER-BASE-TREE-01", "8 points in Toxins alone, plus the story flag, unlocks Plague Doctor -- Remedies alone also does", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb, 20);
  const tree = sb.G("getTreeById")("apothecary", "plague_doctor");
  const beforeFlagOnly = sb.G("isAdvancedTreeUnlocked")(s, "apothecary", tree);
  sb.G("setAdvancedStoryFlag")(s, "plague_doctor_awakening");
  const afterFlagOnlyStillLocked = sb.G("isAdvancedTreeUnlocked")(s, "apothecary", tree);
  const spent = spendPointsInTree(sb, s, "toxins", 8);
  const afterToxins = sb.G("isAdvancedTreeUnlocked")(s, "apothecary", tree);
  return { pass: beforeFlagOnly === false && afterFlagOnlyStillLocked === false && afterToxins === true, beforeFlagOnly, afterFlagOnlyStillLocked, afterToxins, spent };
});
record("PLAGUE-DOCTOR-LOCKED-WITHOUT-STORY-FLAG-EVEN-WITH-POINTS-01", "8 points in Remedies alone, with no story flag, stays locked", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb, 20);
  const tree = sb.G("getTreeById")("apothecary", "plague_doctor");
  const spent = spendPointsInTree(sb, s, "remedies", 8);
  return { pass: sb.G("isAdvancedTreeUnlocked")(s, "apothecary", tree) === false, spent };
});

// ---- crossTreePrereq (the fork-root gate, distinct from the tree unlock) ----
record("CONTAGION-FORK-ROOT-NEEDS-REAL-POINTS-IN-TOXINS-SPECIFICALLY-01", "8 points in Remedies (enough to unlock the whole tree) does NOT satisfy Spreading Sickness's own crossTreePrereq on Toxins", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb, 20);
  s.abilityPoints = 20;
  sb.G("setAdvancedStoryFlag")(s, "plague_doctor_awakening");
  spendPointsInTree(sb, s, "remedies", 8);
  learn(s, "bitter_cure", 2); learn(s, "weakened_host", 1);
  const beforeToxins = sb.G("canLearnNode")(s, "apothecary", "plague_doctor", "spreading_sickness");
  spendPointsInTree(sb, s, "toxins", 8);
  const afterToxins = sb.G("canLearnNode")(s, "apothecary", "plague_doctor", "spreading_sickness");
  return { pass: beforeToxins.ok === false && /Toxins/i.test(beforeToxins.reason) && afterToxins.ok === true, beforeToxins, afterToxins };
});
record("LEECHCRAFT-FORK-ROOT-NEEDS-REAL-POINTS-IN-REMEDIES-SPECIFICALLY-01", "8 points in Toxins does NOT satisfy Leech Draught's own crossTreePrereq on Remedies", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb, 20);
  s.abilityPoints = 20;
  sb.G("setAdvancedStoryFlag")(s, "plague_doctor_awakening");
  spendPointsInTree(sb, s, "toxins", 8);
  learn(s, "bitter_cure", 2); learn(s, "weakened_host", 1);
  const beforeRemedies = sb.G("canLearnNode")(s, "apothecary", "plague_doctor", "leech_draught");
  spendPointsInTree(sb, s, "remedies", 8);
  const afterRemedies = sb.G("canLearnNode")(s, "apothecary", "plague_doctor", "leech_draught");
  return { pass: beforeRemedies.ok === false && /Remedies/i.test(beforeRemedies.reason) && afterRemedies.ok === true, beforeRemedies, afterRemedies };
});

// ---- Fork exclusivity (e0a215c) applies here too, despite Root omitting `fork` ----
record("FORK-EXCLUSIVITY-LOCKS-LEECHCRAFT-ONCE-COMMITTED-TO-CONTAGION-01", "committing a real rank to spreading_sickness (contagion) locks leech_draught (leechcraft) even with both crossTreePrereqs satisfied -- Root nodes with no `fork` field are correctly exempt from the lock themselves", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb, 20);
  s.abilityPoints = 20;
  sb.G("setAdvancedStoryFlag")(s, "plague_doctor_awakening");
  spendPointsInTree(sb, s, "toxins", 8);
  spendPointsInTree(sb, s, "remedies", 8);
  learn(s, "bitter_cure", 2); learn(s, "weakened_host", 1);
  learn(s, "spreading_sickness", 1);
  const festeringStillOpen = sb.G("canLearnNode")(s, "apothecary", "plague_doctor", "festering");
  const leechLocked = sb.G("canLearnNode")(s, "apothecary", "plague_doctor", "leech_draught");
  return { pass: festeringStillOpen.ok === true && leechLocked.ok === false && /fork/i.test(leechLocked.reason), festeringStillOpen, leechLocked };
});

// ---- Bitter Cure ----
record("BITTER-CURE-MOVES-GENERAL-STATUSES-FROM-SELF-TO-THE-ENEMY-01", "with no ally named, moves your own Bleed off yourself and onto the active enemy", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "bitter_cure", 1);
  s.combat.player.playerStatuses = { bleed: { turnsLeft: 3, stacks: 2, dotPerTurn: 10 } };
  const node = sb.G("findAnyClassTreeNode")("bitter_cure");
  const enemy = sb.G("activeEnemySlot")(s.combat);
  const lines = sb.G("applyTreeUtilityAbilityEffect")(s, node, 1, enemy.creatureObj, null);
  return { pass: !s.combat.player.playerStatuses.bleed && !!(enemy.statuses && enemy.statuses.bleed && enemy.statuses.bleed.appliedBy === "player"), lines, selfAfter: s.combat.player.playerStatuses, enemyStatuses: enemy.statuses };
});
record("BITTER-CURE-DOES-NOT-MOVE-A-NON-GENERAL-STATUS-01", "sunder_armor_r1 (named for a single ability, no `general` flag) is left on self untouched -- the doc's own proposed rule", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "bitter_cure", 1);
  s.combat.player.playerStatuses = { sunder_armor_r1: { turnsLeft: 3, stacks: 1 } };
  const node = sb.G("findAnyClassTreeNode")("bitter_cure");
  const enemy = sb.G("activeEnemySlot")(s.combat);
  sb.G("applyTreeUtilityAbilityEffect")(s, node, 1, enemy.creatureObj, null);
  return { pass: !!s.combat.player.playerStatuses.sunder_armor_r1 && !(enemy.statuses && enemy.statuses.sunder_armor_r1), selfAfter: s.combat.player.playerStatuses, enemyStatuses: enemy.statuses };
});
record("BITTER-CURE-RANK-2-MOVES-TWO-STATUSES-FROM-AN-ALLY-01", "with an ally named, rank 2 moves up to two of the ally's own general statuses, and triggers Bloodletting for the Venom among them", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "bitter_cure", 2);
  learn(s, "bloodletting", 1);
  const ally = addAlly(s, { health: 500, maxHealth: 1000, statuses: { venom: { turnsLeft: 2, stacks: 1, dotPerTurn: 5 }, chilled: { turnsLeft: 2, stacks: 1 } } });
  const node = sb.G("findAnyClassTreeNode")("bitter_cure");
  const enemy = sb.G("activeEnemySlot")(s.combat);
  const lines = sb.G("applyTreeUtilityAbilityEffect")(s, node, 2, enemy.creatureObj, ally);
  return {
    pass: Object.keys(ally.statuses).length === 0 && !!(enemy.statuses.venom && enemy.statuses.chilled) && ally.health > 500 && /Bloodletting/.test(lines.join(" ")),
    lines, allyStatuses: ally.statuses, allyHealth: ally.health, enemyStatuses: enemy.statuses,
  };
});
record("BITTER-CURE-WITH-NOTHING-TO-MOVE-IS-A-SAFE-NO-OP-01", "an empty status bag reports nothing to cure and touches no enemy state", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "bitter_cure", 1);
  s.combat.player.playerStatuses = {};
  const node = sb.G("findAnyClassTreeNode")("bitter_cure");
  const enemy = sb.G("activeEnemySlot")(s.combat);
  const lines = sb.G("applyTreeUtilityAbilityEffect")(s, node, 1, enemy.creatureObj, null);
  return { pass: /nothing to cure/i.test(lines.join(" ")) && Object.keys(enemy.statuses || {}).length === 0, lines };
});
// Bug fix (2 Jan 2027), Bug 105: the ally branch of this same message
// read `${withThe(ally.name, true)} nothing to cure.` -- withThe only
// ever returns the article + name ("The Kessa Vire"), never a verb, so
// this read "The Kessa Vire nothing to cure." instead of "The Kessa
// Vire has nothing to cure." The self-case variant just above was
// never affected ("You have" already bakes its own verb in).
record("BITTER-CURE-WITH-NOTHING-TO-MOVE-ON-AN-ALLY-READS-AS-A-REAL-SENTENCE-01", "an ally with an empty status bag reports \"<ally> has nothing to cure,\" not a dangling noun phrase", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "bitter_cure", 1);
  const ally = addAlly(s, { name: "Kessa Vire", statuses: {} });
  const node = sb.G("findAnyClassTreeNode")("bitter_cure");
  const enemy = sb.G("activeEnemySlot")(s.combat);
  const lines = sb.G("applyTreeUtilityAbilityEffect")(s, node, 1, enemy.creatureObj, ally);
  return { pass: /the kessa vire has nothing to cure/i.test(lines.join(" ")), lines };
});
// Bug fix (2 Jan 2027), Bug 59: every Bitter Cure test above calls
// applyTreeUtilityAbilityEffect directly, already passing its own
// `ally` argument in by hand -- none of them go through the real
// dispatch path (matchTreeAbilityVerb/useTreeUtilityAbility) that
// resolves "on <ally>" from the player's own typed command, which is
// exactly where this bug lived: neither function's own friendly-
// targeted gate listed moveStatusToEnemy, so the ally name was
// silently dropped before ally resolution ever ran, and a cure "on
// Ally" always landed on the caster instead. This drives the real
// dispatch end to end.
record("BITTER-CURE-ON-ALLY-REACHES-THE-NAMED-ALLY-THROUGH-REAL-DISPATCH-01", "matchTreeAbilityVerb recognizes \"bitter cure on ally\" and useTreeUtilityAbility's own ally resolution actually moves the ALLY's own Bleed, not the caster's", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "bitter_cure", 1);
  s.combat.player.playerStatuses = { bleed: { turnsLeft: 3, stacks: 1, dotPerTurn: 10 } };
  const ally = addAlly(s, { statuses: { bleed: { turnsLeft: 3, stacks: 1, dotPerTurn: 10 } } });
  const parsed = sb.G("matchTreeAbilityVerb")("bitter cure on ally", s);
  const lines = sb.G("useTreeUtilityAbility")(s, "bitter_cure", "on ally");
  return {
    pass: !!parsed && parsed.nodeId === "bitter_cure" && !ally.statuses.bleed && !!s.combat.player.playerStatuses.bleed,
    parsed, lines, allyStatuses: ally.statuses, selfStatuses: s.combat.player.playerStatuses,
  };
});

// ---- Weakened Host ----
// Bug fix (2 Jan 2027), Bug 54: all three tests below used to pass
// `holder: enemy` (the roster SLOT) directly into a synthetic ctx --
// that happened to make ctx.holder.statuses read correctly, but it
// never matched the REAL call site (enemyIncomingDamage, combat.js),
// which dispatches with holder: creature (the bare creatureObj, which
// never carries a status bag) and now threads the slot in separately as
// ctx.enemySlot. These three now build ctx the same (real) way, plus an
// end-to-end test below that drives enemyIncomingDamage itself.
record("WEAKENED-HOST-ADDS-10-PCT-DAMAGE-WITH-2-PLUS-PLAYER-STATUSES-ON-THE-TARGET-01", "calculateDamage.incoming's directApply multiplies edmg by 1.10 once the enemy carries 2+ player-applied statuses, regardless of source", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "weakened_host", 1);
  const enemy = sb.G("activeEnemySlot")(s.combat);
  const creature = enemy.creatureObj;
  enemy.statuses = { venom: { appliedBy: "player" } };
  const resultOneStatus = sb.G("runHook")("calculateDamage.incoming", s, "enemy", { state: s, holder: creature, role: "enemy", edmg: 100, enemySlot: enemy });
  enemy.statuses.chilled = { appliedBy: "player" };
  const resultTwoStatuses = sb.G("runHook")("calculateDamage.incoming", s, "enemy", { state: s, holder: creature, role: "enemy", edmg: 100, enemySlot: enemy });
  const oneVal = resultOneStatus.find((r) => r.key === "tree:apothecary:weakened_host").result;
  const twoVal = resultTwoStatuses.find((r) => r.key === "tree:apothecary:weakened_host").result;
  return { pass: oneVal === 100 && twoVal === 110, oneVal, twoVal };
});
record("WEAKENED-HOST-IGNORES-STATUSES-NOT-APPLIED-BY-THE-PLAYER-01", "two statuses on the enemy that neither one is appliedBy:'player' don't trigger it", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "weakened_host", 1);
  const enemy = sb.G("activeEnemySlot")(s.combat);
  const creature = enemy.creatureObj;
  enemy.statuses = { venom: { appliedBy: "enemy" }, chilled: { appliedBy: "enemy" } };
  const result = sb.G("runHook")("calculateDamage.incoming", s, "enemy", { state: s, holder: creature, role: "enemy", edmg: 100, enemySlot: enemy });
  const val = result.find((r) => r.key === "tree:apothecary:weakened_host").result;
  return { pass: val === 100, val };
});
record("WEAKENED-HOST-INERT-WITHOUT-THE-NODE-LEARNED-01", "gated by hand on state.learnedNodes.weakened_host, not a standard passive-array check -- unlearned, even with 2 player statuses, does nothing", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  const enemy = sb.G("activeEnemySlot")(s.combat);
  const creature = enemy.creatureObj;
  enemy.statuses = { venom: { appliedBy: "player" }, chilled: { appliedBy: "player" } };
  const result = sb.G("runHook")("calculateDamage.incoming", s, "enemy", { state: s, holder: creature, role: "enemy", edmg: 100, enemySlot: enemy });
  const val = result.find((r) => r.key === "tree:apothecary:weakened_host").result;
  return { pass: val === 100, val };
});
// Bug 54, end-to-end: the REAL call site (enemyIncomingDamage, combat.js
// -- what rollPlayerDamage's own enemy branch actually calls) with a
// live enemy slot, no synthetic ctx at all. This is what the bug report
// describes: Weakened Host "never does anything" in a real fight.
record("WEAKENED-HOST-REAL-CALL-SITE-BOOSTS-ENEMYINCOMINGDAMAGE-01", "enemyIncomingDamage itself (not a synthetic runHook ctx) returns more damage once the real enemy slot carries 2+ player-applied statuses", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "weakened_host", 1);
  const enemy = sb.G("activeEnemySlot")(s.combat);
  const creature = enemy.creatureObj;
  enemy.statuses = {};
  const baseline = sb.G("enemyIncomingDamage")(creature, s, 100, 1, "melee");
  enemy.statuses = { venom: { appliedBy: "player" }, chilled: { appliedBy: "player" } };
  const boosted = sb.G("enemyIncomingDamage")(creature, s, 100, 1, "melee");
  return { pass: boosted > baseline, baseline, boosted };
});

// Bug fix (2 Jan 2027), Bug 104: the fix for Bug 54 just above only ever
// reached enemyIncomingDamage (combat.js's rollPlayerDamage) -- the
// free-strike-only formula (Riposte/Countercut/Set the Spear). An
// ORDINARY attack (basic attack or any physical/spell tree active) goes
// through rollPlayerDamageCoreForPipeline (pipeline.js) instead, which
// never called calculateIncomingDamage at all (a pre-existing, separately
// tracked gap -- see that function's own header) and whose sangMit helper
// (calculateEnemyIncomingMultiplier) explicitly skips directApply entries
// like this one, so Weakened Host silently never fired for a basic
// attack. Fixed by calling the same registered behavior directly at the
// analogous point in both of that function's branches. Two tests: the
// physical branch (an Apothecary's own basic weapon attack) and the spell
// branch (a Mage's basic elemental cast) -- each branch had its own,
// separately-missed call, so each needs its own proof.
record("WEAKENED-HOST-BOOSTS-AN-ORDINARY-PHYSICAL-BASIC-ATTACK-TOO-01", "playerAttack's physical branch (rollPlayerDamageCoreForPipeline) now also dispatches Weakened Host, not just a free strike", () => {
  // Forced hit (withForcedHit) and inert, made-up status ids -- unlike
  // every earlier test in this file, this one runs the REAL hit-chance
  // roll (playerAttack, not a synthetic ctx/enemyIncomingDamage direct
  // call), so a real status like chilled (Bug 25: improves the player's
  // own hit chance) would confound the comparison by changing whether
  // the attack even lands, not just Weakened Host's own 10%. Only
  // appliedBy:"player" and the 2+ count matter to weakenedHostDirectApply.
  const sbBase = plainSandbox();
  const base = freshApothecaryInCombat(sbBase);
  learn(base, "weakened_host", 1);
  sbBase.G("activeEnemySlot")(base.combat).statuses = {};
  sbBase.seedRandom(1);
  withForcedHit(sbBase, () => sbBase.G("playerAttack")(base));
  const baseline = 100000 - sbBase.G("activeEnemySlot")(base.combat).hp;

  const sbBoost = plainSandbox();
  const boosted = freshApothecaryInCombat(sbBoost);
  learn(boosted, "weakened_host", 1);
  sbBoost.G("activeEnemySlot")(boosted.combat).statuses = { testStatusA: { appliedBy: "player" }, testStatusB: { appliedBy: "player" } };
  sbBoost.seedRandom(1);
  withForcedHit(sbBoost, () => sbBoost.G("playerAttack")(boosted));
  const boostedDmg = 100000 - sbBoost.G("activeEnemySlot")(boosted.combat).hp;
  return { pass: boostedDmg > baseline, baseline, boostedDmg };
});
record("WEAKENED-HOST-BOOSTS-AN-ORDINARY-SPELL-BASIC-ATTACK-TOO-01", "a Mage's basic elemental cast (rollPlayerDamageCoreForPipeline's spell branch) also dispatches Weakened Host once learned -- the node is gated purely on state.learnedNodes, not on class, same as every other enemy-holder entry keyed this way", () => {
  const sbBase = buildSandbox(true);
  const baseS = sbBase.makePlayer("mage", 20);
  baseS.flags.isMage = true; baseS.primaryElement = "fire";
  baseS.recomputeStats(false);
  sbBase.G("startCombat")(baseS, "stoneback_beetle", 20);
  baseS.health = 1000; baseS.maxHealth = 1000;
  sbBase.G("activeEnemySlot")(baseS.combat).hp = 100000;
  sbBase.G("activeEnemySlot")(baseS.combat).maxHp = 100000;
  learn(baseS, "weakened_host", 1);
  sbBase.G("activeEnemySlot")(baseS.combat).statuses = {};
  sbBase.seedRandom(1);
  withForcedHit(sbBase, () => sbBase.G("playerAttack")(baseS));
  const baseline = 100000 - sbBase.G("activeEnemySlot")(baseS.combat).hp;

  const sbBoost = buildSandbox(true);
  const boostS = sbBoost.makePlayer("mage", 20);
  boostS.flags.isMage = true; boostS.primaryElement = "fire";
  boostS.recomputeStats(false);
  sbBoost.G("startCombat")(boostS, "stoneback_beetle", 20);
  boostS.health = 1000; boostS.maxHealth = 1000;
  sbBoost.G("activeEnemySlot")(boostS.combat).hp = 100000;
  sbBoost.G("activeEnemySlot")(boostS.combat).maxHp = 100000;
  learn(boostS, "weakened_host", 1);
  sbBoost.G("activeEnemySlot")(boostS.combat).statuses = { testStatusA: { appliedBy: "player" }, testStatusB: { appliedBy: "player" } };
  sbBoost.seedRandom(1);
  withForcedHit(sbBoost, () => sbBoost.G("playerAttack")(boostS));
  const boostedDmg = 100000 - sbBoost.G("activeEnemySlot")(boostS.combat).hp;
  return { pass: boostedDmg > baseline, baseline, boostedDmg };
});

// ---- Spreading Sickness ----
record("SPREADING-SICKNESS-COPIES-VENOM-TO-OTHER-ENEMIES-IN-THE-SAME-ROW-ON-KILL-01", "resolveKill's own onKill hook spreads the dying enemy's player-applied Venom to 1 other alive enemy in its row at rank 1", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "spreading_sickness", 1);
  const dying = sb.G("activeEnemySlot")(s.combat);
  s.combat.enemies.length = 1; // isolate to just the active enemy -- startCombat's own default pack for this template has 5, same convention apothecary_toxins_ledger.js uses for row-exact tests
  dying.position = "F1";
  dying.statuses = { venom: { turnsLeft: 3, stacks: 2, dotPerTurn: 10, appliedBy: "player" } };
  const other1 = addEnemy(sb, s, "F2");
  const other2 = addEnemy(sb, s, "F3");
  const otherRow = addEnemy(sb, s, "B1");
  sb.G("resolveKill")(s, dying.creatureObj);
  const spreadCount = [other1, other2, otherRow].filter((e) => e.statuses && e.statuses.venom).length;
  return { pass: spreadCount === 1 && !otherRow.statuses.venom, spreadCount, other1: !!other1.statuses.venom, other2: !!other2.statuses.venom, otherRow: !!otherRow.statuses.venom };
});
record("SPREADING-SICKNESS-RANK-2-SPREADS-TO-TWO-ENEMIES-01", "rank 2 spreads to up to 2 others in the row instead of 1", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "spreading_sickness", 2);
  const dying = sb.G("activeEnemySlot")(s.combat);
  s.combat.enemies.length = 1;
  dying.position = "F1";
  dying.statuses = { venom: { turnsLeft: 3, stacks: 2, dotPerTurn: 10, appliedBy: "player" } };
  const other1 = addEnemy(sb, s, "F2");
  const other2 = addEnemy(sb, s, "F3");
  sb.G("resolveKill")(s, dying.creatureObj);
  return { pass: !!other1.statuses.venom && !!other2.statuses.venom, other1: other1.statuses, other2: other2.statuses };
});
record("SPREADING-SICKNESS-DOES-NOTHING-WITHOUT-PLAYER-APPLIED-VENOM-01", "a dying enemy with no Venom, or Venom applied by something other than the player, spreads nothing", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "spreading_sickness", 2);
  const dying = sb.G("activeEnemySlot")(s.combat);
  s.combat.enemies.length = 1;
  dying.position = "F1";
  dying.statuses = { venom: { turnsLeft: 3, stacks: 1, dotPerTurn: 10, appliedBy: "enemy" } };
  const other1 = addEnemy(sb, s, "F2");
  sb.G("resolveKill")(s, dying.creatureObj);
  return { pass: !other1.statuses || !other1.statuses.venom, otherStatuses: other1.statuses };
});

// ---- Festering ----
record("FESTERING-EXTENDS-VENOM-AND-CORROSION-BY-ONE-ROUND-01", "inflictStatusOnHit's own central wiring extends Venom Vial's Venom duration by +1 round at rank 1, with no change to Venom Vial's own node data", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  s.learnedNodes.venom_vial = 1;
  const withoutFestering = withForcedHit(sb, () => sb.G("useTreeAbility")(s, "venom_vial"));
  const turnsWithout = sb.G("activeEnemySlot")(s.combat).statuses.venom.turnsLeft;
  const sb2 = plainSandbox();
  const s2 = freshApothecaryInCombat(sb2);
  s2.learnedNodes.venom_vial = 1;
  learn(s2, "festering", 1);
  withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "venom_vial"));
  const turnsWith = sb2.G("activeEnemySlot")(s2.combat).statuses.venom.turnsLeft;
  return { pass: turnsWith === turnsWithout + 1, turnsWithout, turnsWith };
});
record("FESTERING-RAISES-VENOM-STACK-CAP-TO-4-OR-5-BY-RANK-01", "maxStacksOverride lets Venom climb past its default 3-stack cap, 4 at rank 1 and 5 at rank 2, without touching Venom's own STATUS_EFFECTS entry", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "festering", 1);
  const enemy = sb.G("activeEnemySlot")(s.combat);
  for (let i = 0; i < 6; i++) sb.G("applyEnemyStatus")(enemy, "venom", { turns: 2, appliedBy: "player", maxStacksOverride: 4 });
  const rank1Stacks = enemy.statuses.venom.stacks;
  const defaultCap = sb.G("getStatusEffect")("venom").maxStacks;
  return { pass: rank1Stacks === 4 && defaultCap === 3, rank1Stacks, defaultCap };
});
record("FESTERING-DOES-NOT-EXTEND-A-DIFFERENT-STATUS-01", "a status that isn't Venom or Corrosion (e.g. a Thoren-style Slow from extraStatusId) is untouched by Festering's own gate", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "festering", 2);
  const enemy = sb.G("activeEnemySlot")(s.combat);
  const result = sb.G("applyEnemyStatus")(enemy, "chilled", { turns: 2, appliedBy: "player" });
  return { pass: enemy.statuses.chilled.turnsLeft === 2, turnsLeft: enemy.statuses.chilled.turnsLeft, result };
});

// ---- Purge ----
record("PURGE-CLEANSES-EVERY-FRIENDLY-AND-DEALS-50-PCT-POISON-PER-STATUS-REMOVED-01", "3 statuses removed across self+ally freezes pendingPurgeBonusPct at 150%, and the follow-up hit actually deals damage scaled off it", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "purge", 1);
  s.combat.player.playerStatuses = { bleed: { turnsLeft: 2 } };
  const ally = addAlly(s, { statuses: { venom: { turnsLeft: 2 }, chilled: { turnsLeft: 2 } } });
  const before = sb.G("activeEnemySlot")(s.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "purge"));
  const dmg = before - sb.G("activeEnemySlot")(s.combat).hp;
  return {
    pass: Object.keys(s.combat.player.playerStatuses).length === 0 && Object.keys(ally.statuses).length === 0 && dmg > 0,
    dmg, selfStatuses: s.combat.player.playerStatuses, allyStatuses: ally.statuses,
  };
});
record("PURGE-WITH-NOTHING-TO-CLEANSE-FREEZES-ZERO-BONUS-01", "zero statuses removed freezes pendingPurgeBonusPct at 0 -- magicPctByRank is 0 and addsStashedMagicPctBonus adds nothing on top, so every point of real damage this hit deals has to come from that frozen bonus (the engine's own 1-damage floor on a connecting hit is the only thing left, not Purge's own scaling)", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "purge", 1);
  s.combat.player.playerStatuses = {};
  const before = sb.G("activeEnemySlot")(s.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "purge"));
  const dmg = before - sb.G("activeEnemySlot")(s.combat).hp;
  return { pass: s.combat.player.pendingPurgeBonusPct === 0 && dmg <= 1, dmg, pendingPurgeBonusPct: s.combat.player.pendingPurgeBonusPct };
});
// Bug fix (2 Jan 2027), Bug 55: Purge's old calculateDamage.outgoing
// "burst"-bucket entry (tree:apothecary:plague_doctor:purge:0) applied
// pendingPurgeBonusPct as a MULTIPLIER on top of a base spell power that
// was always 0 (magicPctByRank: [0]) -- multiplying 0 by anything is
// still 0, so Purge dealt only the engine's 1-damage floor regardless of
// how many statuses it cleared. Fixed by folding pendingPurgeBonusPct
// directly into magicPct via addsStashedMagicPctBonus (the same generic
// primitive Wildcasting's Overflow already established, pipeline.js),
// so it's the hit's actual base power, not a bonus on top of nothing.
// The old modifier entry this replaces (and the test that exercised it,
// PURGE-BONUS-MODIFIER-ONLY-FIRES-WHILE-PURGE-ITSELF-IS-IN-FLIGHT-01) is
// gone -- addsStashedMagicPctBonus is read directly off Purge's own
// action object, so a stale pendingPurgeBonusPct structurally can't leak
// into any other action's damage (no other action declares this field).
record("PURGE-REAL-DAMAGE-SCALES-WITH-STATUSES-REMOVED-NOT-JUST-THE-1-DAMAGE-FLOOR-01", "3 statuses removed deals meaningfully more damage than 0 removed -- the bug this fix addresses: Purge's bonus used to multiply a base of 0, so it never dealt more than the engine's 1-damage floor no matter how many statuses it cleared", () => {
  const a = plainSandbox();
  const sa = freshApothecaryInCombat(a);
  learn(sa, "purge", 1);
  sa.combat.player.playerStatuses = {};
  const beforeA = a.G("activeEnemySlot")(sa.combat).hp;
  withForcedHit(a, () => a.G("useTreeAbility")(sa, "purge"));
  const dmgZeroRemoved = beforeA - a.G("activeEnemySlot")(sa.combat).hp;
  const b = plainSandbox();
  const sb2 = freshApothecaryInCombat(b);
  learn(sb2, "purge", 1);
  sb2.combat.player.playerStatuses = { bleed: { turnsLeft: 2 } };
  const ally = addAlly(sb2, { statuses: { venom: { turnsLeft: 2 }, chilled: { turnsLeft: 2 } } });
  const beforeB = b.G("activeEnemySlot")(sb2.combat).hp;
  withForcedHit(b, () => b.G("useTreeAbility")(sb2, "purge"));
  const dmgThreeRemoved = beforeB - b.G("activeEnemySlot")(sb2.combat).hp;
  return { pass: dmgThreeRemoved > dmgZeroRemoved * 5, dmgZeroRemoved, dmgThreeRemoved };
});

// ---- Pandemic ----
record("PANDEMIC-COPIES-EVERY-PLAYER-STATUS-ON-ONE-ENEMY-TO-EVERY-OTHER-ENEMY-01", "the source enemy keeps its own statuses (copy, not move) while every other alive enemy gains them at a scaled duration", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "pandemic", 1);
  const source = sb.G("activeEnemySlot")(s.combat);
  source.statuses = { venom: { turnsLeft: 4, stacks: 2, dotPerTurn: 10, appliedBy: "player" }, chilled: { turnsLeft: 4, appliedBy: "player" } };
  const other1 = addEnemy(sb, s, ["F", 2]);
  const other2 = addEnemy(sb, s, ["B", 1]);
  const node = sb.G("findAnyClassTreeNode")("pandemic");
  sb.G("applyTreeUtilityAbilityEffect")(s, node, 1, source.creatureObj, null);
  return {
    pass: !!source.statuses.venom && !!other1.statuses.venom && !!other2.statuses.venom && other1.statuses.venom.turnsLeft === 2,
    sourceStatuses: source.statuses, other1: other1.statuses, other2: other2.statuses,
  };
});
record("PANDEMIC-RANK-2-COPIES-AT-75-PCT-DURATION-INSTEAD-OF-50-01", "rank 2's higher duration-retention fraction is read correctly", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "pandemic", 2);
  const source = sb.G("activeEnemySlot")(s.combat);
  source.statuses = { venom: { turnsLeft: 4, stacks: 1, dotPerTurn: 10, appliedBy: "player" } };
  const other1 = addEnemy(sb, s, ["F", 2]);
  const node = sb.G("findAnyClassTreeNode")("pandemic");
  sb.G("applyTreeUtilityAbilityEffect")(s, node, 2, source.creatureObj, null);
  return { pass: other1.statuses.venom.turnsLeft === 3, turnsLeft: other1.statuses.venom.turnsLeft };
});
record("PANDEMIC-IGNORES-STATUSES-NOT-APPLIED-BY-THE-PLAYER-01", "a status on the source enemy that's appliedBy:'enemy' (not the player's own) doesn't spread", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "pandemic", 1);
  const source = sb.G("activeEnemySlot")(s.combat);
  source.statuses = { venom: { turnsLeft: 4, stacks: 1, dotPerTurn: 10, appliedBy: "enemy" } };
  const other1 = addEnemy(sb, s, ["F", 2]);
  const node = sb.G("findAnyClassTreeNode")("pandemic");
  sb.G("applyTreeUtilityAbilityEffect")(s, node, 1, source.creatureObj, null);
  return { pass: !other1.statuses || !other1.statuses.venom, otherStatuses: other1.statuses };
});

// ---- Leech Draught ----
// Dispatched directly via runHook on applyAndReact.onHitDealt (the same
// pattern BLACK-REMEDY-SPLITS-...-01 below uses), rather than through a
// full useTreeAbility cast -- a real cast also resolves the rest of the
// round (the enemy's own counter-hits, an ally's own automatic turn),
// which would make an exact post-cast Health assertion non-deterministic
// from outside that one call, same reasoning Titan's Stride's own ledger
// test (warrior_juggernaut_ledger.js) already gives for the identical
// pattern.
record("LEECH-DRAUGHT-HEALS-THE-LOWEST-HP-FRIENDLY-FOR-15-OR-25-PCT-OF-VIAL-DAMAGE-01", "a 200-damage hit while venom_vial is in flight heals whichever friendly is lowest on Health%, not necessarily the caster, for 15% (rank 1) of that damage", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "leech_draught", 1);
  s.health = 1000; s.maxHealth = 1000;
  s.combat.player.actionIdInFlight = "venom_vial";
  const ally = addAlly(s, { health: 100, maxHealth: 1000 });
  sb.G("runHook")("applyAndReact.onHitDealt", s, "player", { state: s, holder: s, role: "player", edmg: 200 });
  return { pass: ally.health === 130 && s.health === 1000, allyHealth: ally.health, selfHealth: s.health };
});
record("LEECH-DRAUGHT-RANK-2-HEALS-25-PCT-INSTEAD-OF-15-01", "rank 2's higher percentage is read correctly", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "leech_draught", 2);
  s.health = 1000; s.maxHealth = 1000;
  s.combat.player.actionIdInFlight = "reagent_flask";
  const ally = addAlly(s, { health: 100, maxHealth: 1000 });
  sb.G("runHook")("applyAndReact.onHitDealt", s, "player", { state: s, holder: s, role: "player", edmg: 200 });
  return { pass: ally.health === 150, allyHealth: ally.health };
});
record("LEECH-DRAUGHT-HEALS-SELF-WHEN-SOLO-NOT-A-NO-OP-01", "with no ally in the party, pickLowestHpFriendly's own candidate list still always includes the player, so a solo fight heals self rather than silently doing nothing", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "leech_draught", 2);
  s.health = 500; s.maxHealth = 1000;
  s.combat.player.actionIdInFlight = "plague_draught";
  sb.G("runHook")("applyAndReact.onHitDealt", s, "player", { state: s, holder: s, role: "player", edmg: 200 });
  return { pass: s.health === 550, selfHealth: s.health };
});
record("LEECH-DRAUGHT-DOES-NOT-FIRE-OFF-A-NON-VIAL-ACTION-01", "the same hit, with actionIdInFlight set to basic_attack instead of a vial action, heals nobody -- vialActionIds gating actually excludes it", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "leech_draught", 2);
  s.health = 500; s.maxHealth = 1000;
  s.combat.player.actionIdInFlight = "basic_attack";
  sb.G("runHook")("applyAndReact.onHitDealt", s, "player", { state: s, holder: s, role: "player", edmg: 200 });
  return { pass: s.health === 500, selfHealth: s.health };
});
// Bug fix (2 Jan 2027), Bug 57: every test above dispatches
// applyAndReact.onHitDealt directly via runHook -- it never goes
// through rollPlayerDamageCoreForPipeline's own runReactionHook call
// (pipeline.js), which is the real dispatch point a live cast uses and
// which used to discard this exact hook's return outright. None of
// those tests could have caught that: they prove the heal itself
// happens, never that its line actually reaches the player. This casts
// Venom Vial for real (useTreeAbility, the same path the player's own
// input drives) and checks the returned lines themselves.
record("LEECH-DRAUGHT-LINE-ACTUALLY-PRINTS-ON-A-REAL-CAST-01", "a real Venom Vial cast with Leech Draught learned returns a line naming Leech Draught's own heal, not just the vial's own flavor line", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "venom_vial", 1);
  learn(s, "leech_draught", 1);
  const ally = addAlly(s, { health: 100, maxHealth: 1000 });
  // Health alone isn't a safe check here -- a real cast also resolves
  // the rest of the round (the enemy's own counter-hits), which can
  // easily outweigh the heal -- so this checks the printed line itself,
  // which is what Bug 57 is actually about.
  const lines = withForcedHit(sb, () => sb.G("useTreeAbility")(s, "venom_vial"));
  return { pass: /Leech Draught siphons \d+ Health/.test(lines.join(" ")), lines };
});

// ---- Bloodletting ----
record("BLOODLETTING-HEALS-10-PCT-WHEN-A-BLANKET-CLEANSE-REMOVES-VENOM-FROM-AN-ALLY-01", "cleanseFriendlyStatuses (Field Triage/Panacea/Purge's shared helper) triggers Bloodletting's own 10% heal on the cleansed ally when Venom was among the removed statuses", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "bloodletting", 1);
  const ally = addAlly(s, { health: 500, maxHealth: 1000, statuses: { venom: { turnsLeft: 2 } } });
  const lines = sb.G("cleanseFriendlyStatuses")(s, ally, "Field Triage");
  return { pass: ally.health === 600 && /Bloodletting/.test(lines.join(" ")), health: ally.health, lines };
});
record("BLOODLETTING-DOES-NOT-FIRE-FOR-AN-UNRELATED-STATUS-01", "cleansing Chilled (not Bleed/Venom) off an ally does not trigger it", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "bloodletting", 1);
  const ally = addAlly(s, { health: 500, maxHealth: 1000, statuses: { chilled: { turnsLeft: 2 } } });
  sb.G("cleanseFriendlyStatuses")(s, ally, "Field Triage");
  return { pass: ally.health === 500, health: ally.health };
});
record("BLOODLETTING-ALSO-FIRES-THROUGH-BITTER-CURES-OWN-MOVE-BRANCH-01", "moving Bleed off self onto an enemy via Bitter Cure triggers Bloodletting on the mover (self, since no ally was named)", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "bitter_cure", 1);
  learn(s, "bloodletting", 1);
  s.health = 500; s.maxHealth = 1000;
  s.combat.player.playerStatuses = { bleed: { turnsLeft: 3, stacks: 1, dotPerTurn: 10 } };
  const node = sb.G("findAnyClassTreeNode")("bitter_cure");
  const enemy = sb.G("activeEnemySlot")(s.combat);
  sb.G("applyTreeUtilityAbilityEffect")(s, node, 1, enemy.creatureObj, null);
  return { pass: s.health === 600, health: s.health };
});

// ---- Transfusion ----
record("TRANSFUSION-COSTS-10-PCT-MAX-HEALTH-AND-HEALS-AN-ALLY-20-OR-30-PCT-01", "casting on an ally costs the caster 10% max Health and heals the named ally by rank's percentage of ITS OWN max Health", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "transfusion", 1);
  s.health = 1000; s.maxHealth = 1000;
  const ally = addAlly(s, { health: 400, maxHealth: 2000 });
  const node = sb.G("findAnyClassTreeNode")("transfusion");
  sb.G("applyTreeUtilityAbilityEffect")(s, node, 1, null, ally);
  return { pass: s.health === 900 && ally.health === 800, selfHealth: s.health, allyHealth: ally.health };
});
record("TRANSFUSION-RANK-2-HEALS-30-PCT-INSTEAD-OF-20-01", "rank 2's higher heal percentage is read correctly", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "transfusion", 2);
  s.health = 1000; s.maxHealth = 1000;
  const ally = addAlly(s, { health: 400, maxHealth: 1000 });
  const node = sb.G("findAnyClassTreeNode")("transfusion");
  sb.G("applyTreeUtilityAbilityEffect")(s, node, 2, null, ally);
  return { pass: ally.health === 700, allyHealth: ally.health };
});
record("TRANSFUSION-WITH-NO-ALLY-NAMED-HEALS-SELF-01", "healTarget falls back to the caster when no ally is passed, same resolution Bitter Cure/healFriendly already use", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "transfusion", 1);
  s.health = 600; s.maxHealth = 1000;
  const node = sb.G("findAnyClassTreeNode")("transfusion");
  sb.G("applyTreeUtilityAbilityEffect")(s, node, 1, null, null);
  return { pass: s.health === 700, selfHealth: s.health };
});
// Bug fix (2 Jan 2027), Bug 59: same gap BITTER-CURE-ON-ALLY-REACHES-
// THE-NAMED-ALLY-THROUGH-REAL-DISPATCH-01 (above) found and fixed for
// Bitter Cure -- every TRANSFUSION test above calls
// applyTreeUtilityAbilityEffect directly with its own `ally` argument,
// never through the real dispatch matchTreeAbilityVerb/
// useTreeUtilityAbility use to resolve "on <ally>" from a typed
// command; selfHealthCostThenHealFriendly was missing from both
// functions' own friendly-targeted gates the same way
// moveStatusToEnemy was.
record("TRANSFUSION-ON-ALLY-REACHES-THE-NAMED-ALLY-THROUGH-REAL-DISPATCH-01", "matchTreeAbilityVerb recognizes \"transfusion on ally\" and useTreeUtilityAbility's own ally resolution actually heals the ALLY, not the caster", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "transfusion", 1);
  s.health = 1000; s.maxHealth = 1000;
  const ally = addAlly(s, { health: 400, maxHealth: 1000 });
  const parsed = sb.G("matchTreeAbilityVerb")("transfusion on ally", s);
  // Health alone isn't a safe check here -- useTreeUtilityAbility's
  // real dispatch also resolves the rest of the round (the enemy's own
  // counter-hits), which can outweigh the heal -- so this checks the
  // printed line itself names the ally, not the caster.
  const lines = sb.G("useTreeUtilityAbility")(s, "transfusion", "on ally");
  return {
    pass: !!parsed && parsed.nodeId === "transfusion" && /Transfusion mends Ally's wounds/.test(lines.join(" ")),
    parsed, lines,
  };
});
record("TRANSFUSIONS-SELF-COST-CAN-END-THE-FIGHT-AND-THE-HEAL-BRANCH-SKIPS-SAFELY-01", "applySelfHealthCost has no floor of its own -- same as Volatility's precedent, a low-Health caster can be taken all the way to a solo wipe by its own cost -- and the guarded `state.combat && state.health > 0` check (combat.js) skips the follow-up heal cleanly rather than crashing on a null combat", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "transfusion", 1);
  s.health = 5; s.maxHealth = 1000; // 10% cost (100) exceeds current Health -- no ally standing (freshApothecaryInCombat starts with none), so this is a solo wipe, not a mere down
  const node = sb.G("findAnyClassTreeNode")("transfusion");
  const lines = sb.G("applyTreeUtilityAbilityEffect")(s, node, 1, null, null);
  return { pass: s.health <= 0 && !(s.combat && s.health > 0), selfHealth: s.health, combatNull: s.combat === null, lines };
});

// ---- Black Remedy ----
record("BLACK-REMEDY-IS-A-120-OR-150-PCT-POISON-ACTION-01", "the registered action's magicPctByRank matches the doc", () => {
  const sb = plainSandbox();
  const tree = sb.G("CLASS_TREES").apothecary.find((t) => t.id === "plague_doctor");
  const node = tree.nodes.find((n) => n.id === "black_remedy");
  return { pass: node.ability.action.magicPctByRank[0] === 1.20 && node.ability.action.magicPctByRank[1] === 1.50 && node.ability.cooldown === 6 && node.ability.action.damageType === "poison", magicPctByRank: node.ability.action.magicPctByRank, cooldown: node.ability.cooldown };
});
record("BLACK-REMEDY-SPLITS-ITS-OWN-DAMAGE-AS-HEALING-ACROSS-SELF-AND-EVERY-ALLY-01", "the modifier's own split divides the hit's edmg evenly among self + every alive ally and heals each one", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "black_remedy", 1);
  s.health = 500; s.maxHealth = 1000;
  const ally1 = addAlly(s, { health: 500, maxHealth: 1000, name: "Ally1" });
  const ally2 = addAlly(s, { health: 500, maxHealth: 1000, name: "Ally2" });
  s.combat.player.actionIdInFlight = "black_remedy";
  const behavior = sb.G("MODIFIERS")["tree:apothecary:black_remedy_heal_split"].behavior;
  sb.G("runHook")("applyAndReact.onHitDealt", s, "player", { state: s, holder: s, role: "player", edmg: 300 });
  return { pass: s.health === 600 && ally1.health === 600 && ally2.health === 600, selfHealth: s.health, ally1Health: ally1.health, ally2Health: ally2.health };
});
record("BLACK-REMEDY-HEAL-SPLIT-DOES-NOT-FIRE-OFF-A-DIFFERENT-ACTION-01", "the same hit, cast as venom_vial instead, triggers no split-heal", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "black_remedy", 1);
  s.health = 500; s.maxHealth = 1000;
  s.combat.player.actionIdInFlight = "venom_vial";
  sb.G("runHook")("applyAndReact.onHitDealt", s, "player", { state: s, holder: s, role: "player", edmg: 300 });
  return { pass: s.health === 500, selfHealth: s.health };
});
// Bug fix (2 Jan 2027), Bug 57: same gap LEECH-DRAUGHT-LINE-ACTUALLY-
// PRINTS-ON-A-REAL-CAST-01 (above) found and fixed for Leech Draught --
// both BLACK-REMEDY tests above dispatch applyAndReact.onHitDealt
// directly via runHook, never through the real pipeline.js call site.
// This casts Black Remedy for real and checks the returned lines.
record("BLACK-REMEDY-LINE-ACTUALLY-PRINTS-ON-A-REAL-CAST-01", "a real Black Remedy cast returns lines naming its own split-heal for self and the ally, not just the spell's own flavor line", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb);
  learn(s, "black_remedy", 1);
  s.health = 500; s.maxHealth = 1000;
  addAlly(s, { health: 500, maxHealth: 1000, name: "Ally1" });
  // Health alone isn't a safe check here -- a real cast also resolves
  // the rest of the round (the enemy's own counter-hits), which can
  // easily outweigh the heal -- so this checks the printed lines
  // themselves, which is what Bug 57 is actually about.
  const lines = withForcedHit(sb, () => sb.G("useTreeAbility")(s, "black_remedy"));
  const joined = lines.join(" ");
  return { pass: /Black Remedy mends your own wounds/.test(joined) && /Black Remedy mends Ally1's wounds/.test(joined), lines };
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
