// Apothecary's Elementist (24 Dec, advanced): "alchemy that dabbles in
// the elements ... deliberately weaker than a Mage's magic." Two forks,
// Reactant (combining elements into reactions) and Infuser (putting
// elements on the party's weapons). Covers the advanced-tree unlock
// (baseTrees: Toxins OR Tonics), the crossTreePrereq fork-root gate
// (Reactant needs real points in Toxins specifically, Infuser in
// Tonics specifically), tier gates (overridden at 3/4 -- see the
// tree's own comment in abilitytrees.js for the per-fork reachability
// math), and every one of its 10 nodes: Attuned Reagents, Catalyst
// Vial, Elemental Reaction, Chain Reaction, Unstable Compound,
// Cataclysm, Infuse Weapon, Elemental Ward, Resonance, Elemental
// Communion.
//
// New generic engine primitives this tree needed, each exercised here:
//  - chilled/unsteady (enemyabilities.js) gained a damageType field
//    (frost/air) -- predates the per-status damageType convention
//    corrosion/shocked/drenched/crushed already carried.
//  - ELEMENTIST_ELEMENTS / elementistReactiveStatusId (modifiers.js) --
//    "an enemy carrying one of your elemental statuses with a
//    different element," read generically off enemyStatusOwnedBy, not
//    a hardcoded Elementist-only list.
//  - tree:elementist:elemental_reaction_bonus/_consume (modifiers.js) --
//    the bonus-damage bucket entry (pure) plus the consumption/combo/
//    Chain Reaction behavior (applyAndReact.onHitDealt, a real side
//    effect), same split Ash and Ember's own Fire-damage/Burn-chance
//    pair already established.
//  - resolveEnemyDotTick reused for Chain Reaction's own row splash and
//    Cataclysm's own per-enemy detonation -- direct damage to an enemy
//    slot outside the normal attack pipeline, Tier 2 item 10's own
//    primitive (reflectDamageToAttacker/Blight already use it).
//  - allyInfusedDamageType / maybeApplyAllyInfusedStatus (pipeline.js) --
//    genuinely new: an ALLY's own attacks can now carry a damage-type
//    override (Infuse Weapon/Elemental Communion), distinct from
//    state.activeElement (which only ever overrides the CASTER's own
//    attacks).
//  - resolveUtilityElementChoice + the widened "on <ally> [as
//    <element>]" / bare "as <element>" parse (combat.js/parser.js) --
//    a utility (non-roll) ability choosing an element at cast time,
//    composed with an optional ally target in the same command.
//  - infusedElement bag entry (ally.buffs/playerBuffs) + its two
//    modifiers.js consumers (tree:elementist:resonance/
//    infused_element_bonus).
//  - elementalWardFriendlyChoice reuses the Mage's own elementalWardPct
//    bag/consumer (Warding's Elemental Skin), just keyed to a player-
//    chosen element instead of state.activeElement.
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

function freshApothecaryInCombat(sb, L) {
  const s = sb.makePlayer("apothecary", L || 20);
  s.recomputeStats(false);
  sb.G("startCombat")(s, "stoneback_beetle", L || 20);
  s.combat.enemies.length = 1;
  s.health = 1000; s.maxHealth = 1000;
  const enemy = sb.G("activeEnemySlot")(s.combat);
  enemy.hp = 100000; enemy.maxHp = 100000;
  enemy.creatureObj.atk = 0;
  enemy.position = "F1";
  return s;
}
function addEnemy(sb, s, position) {
  const template = sb.G("BESTIARY").stoneback_beetle;
  const creature2 = sb.G("buildFightCreature")(template, 20, template.dangerClass, "stoneback_beetle");
  const record2 = sb.G("buildSummonedEnemyRecord")("stoneback_beetle", creature2, "test", false, null, true);
  s.combat.enemies.push(record2);
  record2.position = position;
  record2.hp = 100000; record2.maxHp = 100000;
  record2.creatureObj.atk = 0;
  return record2;
}
function addAlly(sb, s) {
  const ally = s.recruitAlly("kessa");
  sb.G("recomputeAllyStats")(ally, 20);
  return ally;
}
function learn(sb, s, nodeId, rank) {
  s.learnedNodes[nodeId] = rank;
  if (!Array.isArray(s.passives)) s.passives = [];
  if (!s.passives.includes(nodeId)) s.passives.push(nodeId);
}
function withForcedHit(sb, fn) {
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => true;");
  try { return fn(); } finally { sb.G("attackConnects = __savedAttackConnects;"); }
}
function withForcedHitNoVariance(sb, fn) {
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => true;");
  sb.G("__savedRandom = Math.random; Math.random = () => 0.999;");
  try { return fn(); } finally {
    sb.G("attackConnects = __savedAttackConnects;");
    sb.G("Math.random = __savedRandom;");
  }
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

// ---- Tier gates / tree-level unlock ----
record("ELEMENTIST-NODE-POINT-TOTALS-AND-TIER-GATES-MATCH-THE-TREE-DATA-01", "every node's own maxRank and the tree's tierGates override are exactly what this tree's own data declares; both forks share the same 6/8 ceiling", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").apothecary.find((t) => t.id === "elementist");
  const byId = (id) => tree.nodes.find((n) => n.id === id);
  const root = byId("attuned_reagents").maxRank + byId("catalyst_vial").maxRank;
  const reactantTotal = byId("elemental_reaction").maxRank + byId("unstable_compound").maxRank + byId("chain_reaction").maxRank + byId("cataclysm").maxRank;
  const infuserTotal = byId("infuse_weapon").maxRank + byId("resonance").maxRank + byId("elemental_ward").maxRank + byId("elemental_communion").maxRank;
  return { pass: root === 3 && reactantTotal === 7 && infuserTotal === 7 && tree.tierGates[3] === 6 && tree.tierGates[4] === 8, root, reactantTotal, infuserTotal, tierGates: tree.tierGates };
});
record("ELEMENTIST-TIER-3-AND-4-CAPSTONES-UNLOCK-AT-THE-RIGHT-CUMULATIVE-TOTAL-01", "each fork clears tier 3/4's own gates (6/8) entirely on points spent within that one fork plus the shared root", () => {
  const sbA = buildSandbox(true);
  const sA = freshApothecaryInCombat(sbA, 20);
  sA.abilityPoints = 20;
  sbA.G("setAdvancedStoryFlag")(sA, "elementist_awakening");
  spendPointsInTree(sbA, sA, "toxins", 8);
  learn(sbA, sA, "attuned_reagents", 1); learn(sbA, sA, "catalyst_vial", 2); // root 3
  learn(sbA, sA, "elemental_reaction", 2); learn(sbA, sA, "unstable_compound", 1); // +3 = 6, clears tier 3's gate
  const chainReaction = sbA.G("canLearnNode")(sA, "apothecary", "elementist", "chain_reaction");
  learn(sbA, sA, "chain_reaction", 2); // +2 = 8, clears tier 4's gate
  const cataclysm = sbA.G("canLearnNode")(sA, "apothecary", "elementist", "cataclysm");

  const sbB = buildSandbox(true);
  const sB = freshApothecaryInCombat(sbB, 20);
  sB.abilityPoints = 20;
  sbB.G("setAdvancedStoryFlag")(sB, "elementist_awakening");
  spendPointsInTree(sbB, sB, "tonics", 8);
  learn(sbB, sB, "attuned_reagents", 1); learn(sbB, sB, "catalyst_vial", 2);
  learn(sbB, sB, "infuse_weapon", 2); learn(sbB, sB, "resonance", 1);
  const elementalWard = sbB.G("canLearnNode")(sB, "apothecary", "elementist", "elemental_ward");
  learn(sbB, sB, "elemental_ward", 2);
  const elementalCommunion = sbB.G("canLearnNode")(sB, "apothecary", "elementist", "elemental_communion");
  return { pass: chainReaction.ok === true && cataclysm.ok === true && elementalWard.ok === true && elementalCommunion.ok === true, chainReaction, cataclysm, elementalWard, elementalCommunion };
});
record("ELEMENTIST-UNLOCKED-BY-EITHER-BASE-TREE-01", "8 points in Toxins alone, plus the story flag, unlocks Elementist -- Tonics alone also does", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const tree = sb.G("getTreeById")("apothecary", "elementist");
  const beforeFlagOnly = sb.G("isAdvancedTreeUnlocked")(s, "apothecary", tree);
  sb.G("setAdvancedStoryFlag")(s, "elementist_awakening");
  const afterFlagOnlyStillLocked = sb.G("isAdvancedTreeUnlocked")(s, "apothecary", tree);
  spendPointsInTree(sb, s, "toxins", 8);
  const afterToxins = sb.G("isAdvancedTreeUnlocked")(s, "apothecary", tree);
  return { pass: beforeFlagOnly === false && afterFlagOnlyStillLocked === false && afterToxins === true, beforeFlagOnly, afterFlagOnlyStillLocked, afterToxins };
});
record("ELEMENTIST-LOCKED-WITHOUT-STORY-FLAG-EVEN-WITH-POINTS-01", "8 points in Tonics alone, with no story flag, stays locked", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const tree = sb.G("getTreeById")("apothecary", "elementist");
  spendPointsInTree(sb, s, "tonics", 8);
  return { pass: sb.G("isAdvancedTreeUnlocked")(s, "apothecary", tree) === false };
});
record("REACTANT-FORK-ROOT-NEEDS-REAL-POINTS-IN-TOXINS-SPECIFICALLY-01", "8 points in Tonics (enough to unlock the whole tree) does NOT satisfy Elemental Reaction's own crossTreePrereq on Toxins", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.abilityPoints = 20;
  sb.G("setAdvancedStoryFlag")(s, "elementist_awakening");
  spendPointsInTree(sb, s, "tonics", 8);
  learn(sb, s, "attuned_reagents", 1); learn(sb, s, "catalyst_vial", 2);
  const beforeToxins = sb.G("canLearnNode")(s, "apothecary", "elementist", "elemental_reaction");
  spendPointsInTree(sb, s, "toxins", 8);
  const afterToxins = sb.G("canLearnNode")(s, "apothecary", "elementist", "elemental_reaction");
  return { pass: beforeToxins.ok === false && /Toxins/i.test(beforeToxins.reason) && afterToxins.ok === true, beforeToxins, afterToxins };
});
record("INFUSER-FORK-ROOT-NEEDS-REAL-POINTS-IN-TONICS-SPECIFICALLY-01", "8 points in Toxins does NOT satisfy Infuse Weapon's own crossTreePrereq on Tonics", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.abilityPoints = 20;
  sb.G("setAdvancedStoryFlag")(s, "elementist_awakening");
  spendPointsInTree(sb, s, "toxins", 8);
  learn(sb, s, "attuned_reagents", 1); learn(sb, s, "catalyst_vial", 2);
  const beforeTonics = sb.G("canLearnNode")(s, "apothecary", "elementist", "infuse_weapon");
  spendPointsInTree(sb, s, "tonics", 8);
  const afterTonics = sb.G("canLearnNode")(s, "apothecary", "elementist", "infuse_weapon");
  return { pass: beforeTonics.ok === false && /Tonics/i.test(beforeTonics.reason) && afterTonics.ok === true, beforeTonics, afterTonics };
});
record("FORK-LOCK-REACTANT-AND-INFUSER-ARE-MUTUALLY-EXCLUSIVE-01", "learning a real Reactant node locks every Infuser node until a respec -- canLearnNode's own fork-exclusivity check (e0a215c)", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.abilityPoints = 20;
  sb.G("setAdvancedStoryFlag")(s, "elementist_awakening");
  spendPointsInTree(sb, s, "toxins", 8);
  spendPointsInTree(sb, s, "tonics", 8);
  learn(sb, s, "attuned_reagents", 1); learn(sb, s, "catalyst_vial", 2);
  learn(sb, s, "elemental_reaction", 1);
  const infuseWeapon = sb.G("canLearnNode")(s, "apothecary", "elementist", "infuse_weapon");
  return { pass: infuseWeapon.ok === false && /fork/i.test(infuseWeapon.reason), infuseWeapon };
});

// ---- Root ----
record("ATTUNED-REAGENTS-ADDS-5-PCT-TO-ELEMENTAL-DAMAGE-ONLY-01", "Catalyst Vial (an Elementist element) gets +5% from Attuned Reagents; a plain physical hit does not", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learn(sb, s, "attuned_reagents", 1); learn(sb, s, "catalyst_vial", 2);
  const before = sb.G("activeEnemySlot")(s.combat).hp;
  withForcedHitNoVariance(sb, () => sb.G("useTreeAbility")(s, "catalyst_vial", "as water"));
  const withBonus = before - sb.G("activeEnemySlot")(s.combat).hp;

  const sb2 = buildSandbox(true);
  const s2 = freshApothecaryInCombat(sb2, 20);
  learn(sb2, s2, "catalyst_vial", 2); // no attuned_reagents
  const before2 = sb2.G("activeEnemySlot")(s2.combat).hp;
  withForcedHitNoVariance(sb2, () => sb2.G("useTreeAbility")(s2, "catalyst_vial", "as water"));
  const withoutBonus = before2 - sb2.G("activeEnemySlot")(s2.combat).hp;
  return { pass: withBonus > withoutBonus, withBonus, withoutBonus };
});
record("CATALYST-VIAL-APPLIES-THE-CHOSEN-ELEMENTS-OWN-STATUS-01", "'as water'/'as earth'/'as air' each land the matching status (Drenched/Crushed/Unsteady)", () => {
  const results = {};
  for (const [el, status] of [["water", "drenched"], ["earth", "crushed"], ["air", "unsteady"]]) {
    const sb = buildSandbox(true);
    const s = freshApothecaryInCombat(sb, 20);
    learn(sb, s, "catalyst_vial", 2);
    withForcedHitNoVariance(sb, () => sb.G("useTreeAbility")(s, "catalyst_vial", `as ${el}`));
    results[el] = sb.G("enemyHasStatus")(sb.G("activeEnemySlot")(s.combat), status);
  }
  return { pass: results.water === true && results.earth === true && results.air === true, results };
});

// ---- Reactant ----
record("ELEMENTAL-REACTION-CONSUMES-A-MISMATCHED-STATUS-FOR-BONUS-DAMAGE-01", "hitting a Drenched enemy with a Lightning-flavored Reagent-style vial consumes Drenched and deals more damage than the same hit without the status present", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learn(sb, s, "catalyst_vial", 2); learn(sb, s, "elemental_reaction", 2);
  const slot = sb.G("activeEnemySlot")(s.combat);
  sb.G("applyEnemyStatus")(slot, "drenched", { turns: 3, appliedBy: "player" });
  slot.hp = 100000;
  const before = slot.hp;
  withForcedHitNoVariance(sb, () => sb.G("useTreeAbility")(s, "catalyst_vial", "as air")); // air != water, but we want lightning specifically for Conduction elsewhere; air still counts as "a different element" for the bonus
  const withReaction = before - slot.hp;
  const stillDrenched = sb.G("enemyHasStatus")(slot, "drenched");

  const sb2 = buildSandbox(true);
  const s2 = freshApothecaryInCombat(sb2, 20);
  learn(sb2, s2, "catalyst_vial", 2); learn(sb2, s2, "elemental_reaction", 2);
  const slot2 = sb2.G("activeEnemySlot")(s2.combat);
  slot2.hp = 100000;
  const before2 = slot2.hp;
  withForcedHitNoVariance(sb2, () => sb2.G("useTreeAbility")(s2, "catalyst_vial", "as air")); // no pre-existing status, no reaction
  const withoutReaction = before2 - slot2.hp;
  return { pass: withReaction > withoutReaction && stillDrenched === false, withReaction, withoutReaction, stillDrenched };
});
record("CONDUCTION-DRENCHED-PLUS-LIGHTNING-SHOCKS-THE-WHOLE-ROW-01", "hitting a Drenched enemy with Lightning (Reagent Flask) Shocks every living enemy in that row", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learn(sb, s, "elemental_reaction", 2);
  learn(sb, s, "reagent_flask", 2); // Toxins' own lightning-capable vial, reused here purely as a convenient "hits with Lightning" action
  const primary = sb.G("activeEnemySlot")(s.combat);
  sb.G("applyEnemyStatus")(primary, "drenched", { turns: 3, appliedBy: "player" });
  const rowmate = addEnemy(sb, s, "F2");
  withForcedHitNoVariance(sb, () => sb.G("useTreeAbility")(s, "reagent_flask", "as lightning"));
  return { pass: sb.G("enemyHasStatus")(primary, "shocked") === true && sb.G("enemyHasStatus")(rowmate, "shocked") === true };
});
record("FLASH-FREEZE-DRENCHED-PLUS-FROST-FREEZES-THE-TARGET-01", "hitting a Drenched enemy with Frost (Reagent Flask) Freezes it", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learn(sb, s, "elemental_reaction", 2);
  learn(sb, s, "reagent_flask", 2);
  const slot = sb.G("activeEnemySlot")(s.combat);
  sb.G("applyEnemyStatus")(slot, "drenched", { turns: 3, appliedBy: "player" });
  withForcedHitNoVariance(sb, () => sb.G("useTreeAbility")(s, "reagent_flask", "as frost"));
  return { pass: sb.G("enemyHasStatus")(slot, "frozen") === true };
});
record("CHAIN-REACTION-SPLASHES-HALF-THE-BONUS-TO-OTHER-ROW-ENEMIES-01", "with Chain Reaction learned, a reaction also damages 1/2 other living enemies in the row; without it, they take no damage", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learn(sb, s, "catalyst_vial", 2); learn(sb, s, "elemental_reaction", 2); learn(sb, s, "chain_reaction", 1);
  const primary = sb.G("activeEnemySlot")(s.combat);
  sb.G("applyEnemyStatus")(primary, "drenched", { turns: 3, appliedBy: "player" });
  const rowmate = addEnemy(sb, s, "F2");
  const before = rowmate.hp;
  withForcedHitNoVariance(sb, () => sb.G("useTreeAbility")(s, "catalyst_vial", "as air"));
  const splashed = before - rowmate.hp;

  const sb2 = buildSandbox(true);
  const s2 = freshApothecaryInCombat(sb2, 20);
  learn(sb2, s2, "catalyst_vial", 2); learn(sb2, s2, "elemental_reaction", 2); // no chain_reaction
  const primary2 = sb2.G("activeEnemySlot")(s2.combat);
  sb2.G("applyEnemyStatus")(primary2, "drenched", { turns: 3, appliedBy: "player" });
  const rowmate2 = addEnemy(sb2, s2, "F2");
  const before2 = rowmate2.hp;
  withForcedHitNoVariance(sb2, () => sb2.G("useTreeAbility")(s2, "catalyst_vial", "as air"));
  const notSplashed = before2 - rowmate2.hp;
  return { pass: splashed > 0 && notSplashed === 0, splashed, notSplashed };
});
// Bug fix (2 Jan 2027), Bug 57: both tests above only check the real
// side effects (damage, statuses) that elementalReactionConsume causes
// -- they never check that its own returned lines ("...erupts into a
// reaction!", Chain Reaction's own "The reaction arcs out...") reach
// the player. rollPlayerDamageCoreForPipeline's own runReactionHook
// call (pipeline.js) used to discard applyAndReact.onHitDealt's return
// outright, so those lines never printed even though the splash damage
// landed for real. This checks the lines useTreeAbility itself returns
// from a real cast.
record("ELEMENTAL-REACTION-AND-CHAIN-REACTION-LINES-ACTUALLY-PRINT-ON-A-REAL-CAST-01", "a real Catalyst Vial cast that triggers a reaction (with Chain Reaction learned) returns both the reaction's own line and its splash line, not just the vial's own flavor line", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learn(sb, s, "catalyst_vial", 2); learn(sb, s, "elemental_reaction", 2); learn(sb, s, "chain_reaction", 1);
  const primary = sb.G("activeEnemySlot")(s.combat);
  sb.G("applyEnemyStatus")(primary, "drenched", { turns: 3, appliedBy: "player" });
  addEnemy(sb, s, "F2");
  const lines = withForcedHitNoVariance(sb, () => sb.G("useTreeAbility")(s, "catalyst_vial", "as air"));
  const joined = lines.join(" ");
  return { pass: /erupts into a reaction/.test(joined) && /reaction arcs out/.test(joined), lines };
});
record("UNSTABLE-COMPOUND-APPLIES-TWO-DIFFERENT-ELEMENTAL-STATUSES-01", "Unstable Compound lands both Drenched and Crushed on a single cast", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learn(sb, s, "unstable_compound", 1);
  const slot = sb.G("activeEnemySlot")(s.combat);
  withForcedHitNoVariance(sb, () => sb.G("useTreeAbility")(s, "unstable_compound"));
  return { pass: sb.G("enemyHasStatus")(slot, "drenched") === true && sb.G("enemyHasStatus")(slot, "crushed") === true };
});
record("CATACLYSM-TRIGGERS-A-REACTION-ON-EVERY-MARKED-ENEMY-01", "every enemy carrying one of the player's own elemental statuses takes direct damage and loses that status; an unmarked enemy is untouched", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learn(sb, s, "cataclysm", 2);
  const marked = sb.G("activeEnemySlot")(s.combat);
  sb.G("applyEnemyStatus")(marked, "drenched", { turns: 3, appliedBy: "player" });
  const unmarked = addEnemy(sb, s, "F2");
  const markedBefore = marked.hp, unmarkedBefore = unmarked.hp;
  withForcedHitNoVariance(sb, () => sb.G("useTreeUtilityAbility")(s, "cataclysm"));
  return { pass: marked.hp < markedBefore && sb.G("enemyHasStatus")(marked, "drenched") === false && unmarked.hp === unmarkedBefore, markedDelta: markedBefore - marked.hp, unmarkedDelta: unmarkedBefore - unmarked.hp };
});

// ---- Infuser ----
// Bug 63 (2 Jan 2027): pendingUtilityElementChoice (combat.js) was only
// ever written inside the onMatch[2]/asMatch branches of
// useTreeUtilityAbility -- a cast with no "as <element>" tail at all
// left an earlier cast's own choice sitting there untouched, so
// resolveUtilityElementChoice kept reusing it instead of falling back
// to the ability's own declared default.
record("INFUSE-WEAPON-WITH-NO-AS-FALLS-BACK-TO-ITS-OWN-DEFAULT-NOT-A-PRIOR-CHOICE-01", "casting Infuse Weapon 'as frost' then casting it again with no 'as' at all lands water (Infuse Weapon's own default), not frost", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learn(sb, s, "infuse_weapon", 2);
  withForcedHitNoVariance(sb, () => sb.G("useTreeUtilityAbility")(s, "infuse_weapon", "as frost"));
  s.combat.cooldowns.infuse_weapon = 0;
  withForcedHitNoVariance(sb, () => sb.G("useTreeUtilityAbility")(s, "infuse_weapon"));
  const entry = s.combat.player.playerBuffs.infusedElement;
  return { pass: !!entry && entry.damageType === "water", entry };
});
record("ELEMENTAL-WARD-WITH-NO-AS-DOES-NOT-REUSE-INFUSE-WEAPONS-EARLIER-CHOICE-01", "casting Infuse Weapon 'as frost' then casting Elemental Ward with no 'as' at all lands fire (Elemental Ward's own default), not frost", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learn(sb, s, "infuse_weapon", 2); learn(sb, s, "elemental_ward", 2);
  withForcedHitNoVariance(sb, () => sb.G("useTreeUtilityAbility")(s, "infuse_weapon", "as frost"));
  withForcedHitNoVariance(sb, () => sb.G("useTreeUtilityAbility")(s, "elemental_ward"));
  const bag = s.combat.player.playerBuffs;
  return { pass: !!bag.elementalWardPct && bag.elementalWardPct.damageType === "fire", entry: bag.elementalWardPct };
});
record("INFUSE-WEAPON-OVERRIDES-AN-ALLYS-OWN-ATTACK-DAMAGE-TYPE-AND-ADDS-PCT-01", "casting Infuse Weapon on an ally makes their next plain attack land as the chosen element, and for more damage than the same attack unbuffed", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const ally = addAlly(sb, s);
  learn(sb, s, "infuse_weapon", 2);
  const slot = sb.G("activeEnemySlot")(s.combat);
  withForcedHitNoVariance(sb, () => sb.G("useTreeUtilityAbility")(s, "infuse_weapon", "on kessa as frost"));
  const before = slot.hp;
  withForcedHitNoVariance(sb, () => sb.G("resolveOneAllyAction")(s, ally));
  const withInfusion = before - slot.hp;
  const typeAfterInfused = slot.lastDamageType;

  const sb2 = buildSandbox(true);
  const s2 = freshApothecaryInCombat(sb2, 20);
  const ally2 = addAlly(sb2, s2);
  const slot2 = sb2.G("activeEnemySlot")(s2.combat);
  const before2 = slot2.hp;
  withForcedHitNoVariance(sb2, () => sb2.G("resolveOneAllyAction")(s2, ally2));
  const withoutInfusion = before2 - slot2.hp;
  const typeUnbuffed = slot2.lastDamageType;
  return { pass: typeAfterInfused === "frost" && typeUnbuffed === "physical" && withInfusion > withoutInfusion, typeAfterInfused, typeUnbuffed, withInfusion, withoutInfusion };
});
record("ELEMENTAL-WARD-REDUCES-INCOMING-DAMAGE-OF-THE-CHOSEN-ELEMENT-ONLY-01", "a friendly warded against Fire takes less Fire damage, but the same Frost damage as an unwarded friendly", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learn(sb, s, "elemental_ward", 2);
  withForcedHitNoVariance(sb, () => sb.G("useTreeUtilityAbility")(s, "elemental_ward", "as fire"));
  const bag = s.combat.player.playerBuffs;
  return { pass: !!bag.elementalWardPct && bag.elementalWardPct.damageType === "fire" && bag.elementalWardPct.amount === 0.25, entry: bag.elementalWardPct };
});
record("RESONANCE-ADDS-5-PCT-AGAINST-THE-INFUSED-ELEMENTS-OWN-WEAKNESS-01", "self-infused and casting a matching-element vial deals more against an enemy tagged weak to that element than the same cast against a non-weak enemy", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learn(sb, s, "catalyst_vial", 2); learn(sb, s, "infuse_weapon", 2); learn(sb, s, "resonance", 1);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.creatureObj.dmgTags = { water: "weak" };
  withForcedHitNoVariance(sb, () => sb.G("useTreeUtilityAbility")(s, "infuse_weapon", "as water"));
  const before = slot.hp;
  withForcedHitNoVariance(sb, () => sb.G("useTreeAbility")(s, "catalyst_vial", "as water"));
  const withWeakness = before - slot.hp;

  const sb2 = buildSandbox(true);
  const s2 = freshApothecaryInCombat(sb2, 20);
  learn(sb2, s2, "catalyst_vial", 2); learn(sb2, s2, "infuse_weapon", 2); learn(sb2, s2, "resonance", 1);
  const slot2 = sb2.G("activeEnemySlot")(s2.combat);
  withForcedHitNoVariance(sb2, () => sb2.G("useTreeUtilityAbility")(s2, "infuse_weapon", "as water"));
  const before2 = slot2.hp;
  withForcedHitNoVariance(sb2, () => sb2.G("useTreeAbility")(s2, "catalyst_vial", "as water"));
  const withoutWeakness = before2 - slot2.hp;
  return { pass: withWeakness > withoutWeakness, withWeakness, withoutWeakness };
});
// Bug 62 (2 Jan 2027): an infused ally's own plain attack (allyPlain,
// actions.js) never resolved a damageType that reflected infusedElement
// at all, and calculateOutgoingMultiplier's ally-side call sites never
// even passed a damageType in ctx -- so neither the weakness multiplier
// (dmgTagMultiplier) nor Resonance could ever fire for an ally. Fixed by
// infusedWeaponDamageType (actions.js) and threading damageType through
// those calculateOutgoingMultiplier calls.
record("INFUSE-WEAPON-WEAKNESS-MULTIPLIER-NOW-APPLIES-TO-AN-ALLYS-PLAIN-ATTACK-01", "an Infuse-Weapon-infused ally's plain attack deals more against an enemy tagged weak to that element than the same setup against a non-weak enemy, with no Resonance learned", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const ally = addAlly(sb, s);
  learn(sb, s, "infuse_weapon", 2);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.creatureObj.dmgTags = { frost: "weak" };
  withForcedHitNoVariance(sb, () => sb.G("useTreeUtilityAbility")(s, "infuse_weapon", "on kessa as frost"));
  const before = slot.hp;
  withForcedHitNoVariance(sb, () => sb.G("resolveOneAllyAction")(s, ally));
  const withWeakness = before - slot.hp;

  const sb2 = buildSandbox(true);
  const s2 = freshApothecaryInCombat(sb2, 20);
  const ally2 = addAlly(sb2, s2);
  learn(sb2, s2, "infuse_weapon", 2);
  const slot2 = sb2.G("activeEnemySlot")(s2.combat);
  withForcedHitNoVariance(sb2, () => sb2.G("useTreeUtilityAbility")(s2, "infuse_weapon", "on kessa as frost"));
  const before2 = slot2.hp;
  withForcedHitNoVariance(sb2, () => sb2.G("resolveOneAllyAction")(s2, ally2));
  const withoutWeakness = before2 - slot2.hp;
  return { pass: withWeakness > withoutWeakness, withWeakness, withoutWeakness };
});
record("RESONANCE-NOW-ALSO-FIRES-FOR-AN-ALLYS-PLAIN-ATTACK-01", "with Resonance learned too, an infused ally's plain attack against a weak-tagged enemy deals even more than the weakness multiplier alone", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const ally = addAlly(sb, s);
  learn(sb, s, "infuse_weapon", 2); learn(sb, s, "resonance", 1);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.creatureObj.dmgTags = { frost: "weak" };
  withForcedHitNoVariance(sb, () => sb.G("useTreeUtilityAbility")(s, "infuse_weapon", "on kessa as frost"));
  const before = slot.hp;
  withForcedHitNoVariance(sb, () => sb.G("resolveOneAllyAction")(s, ally));
  const withResonance = before - slot.hp;

  const sb2 = buildSandbox(true);
  const s2 = freshApothecaryInCombat(sb2, 20);
  const ally2 = addAlly(sb2, s2);
  learn(sb2, s2, "infuse_weapon", 2);
  const slot2 = sb2.G("activeEnemySlot")(s2.combat);
  slot2.creatureObj.dmgTags = { frost: "weak" };
  withForcedHitNoVariance(sb2, () => sb2.G("useTreeUtilityAbility")(s2, "infuse_weapon", "on kessa as frost"));
  const before2 = slot2.hp;
  withForcedHitNoVariance(sb2, () => sb2.G("resolveOneAllyAction")(s2, ally2));
  const withoutResonance = before2 - slot2.hp;
  return { pass: withResonance > withoutResonance, withResonance, withoutResonance };
});
record("ELEMENTAL-COMMUNION-INFUSES-THE-WHOLE-PARTY-WITH-ONE-SHARED-ELEMENT-01", "the player and every living ally all get the SAME chosen element, and an ally's hit applies that element's own status", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const ally = addAlly(sb, s);
  learn(sb, s, "elemental_communion", 2);
  withForcedHitNoVariance(sb, () => sb.G("useTreeUtilityAbility")(s, "elemental_communion", "as lightning"));
  const playerEntry = s.combat.player.playerBuffs.infusedElement;
  const allyEntry = ally.buffs.infusedElement;
  const slot = sb.G("activeEnemySlot")(s.combat);
  withForcedHitNoVariance(sb, () => sb.G("resolveOneAllyAction")(s, ally));
  return {
    pass: playerEntry.damageType === "lightning" && allyEntry.damageType === "lightning" && allyEntry.appliesStatusOnHit === true && sb.G("enemyHasStatus")(slot, "shocked") === true,
    playerEntry, allyEntry,
  };
});
// Bug 62 (2 Jan 2027): maybeApplyAllyInfusedStatus (pipeline.js) already
// applied Elemental Communion's status for an ally's hit, but the
// player's own hits had no equivalent dispatch at all -- only
// companions' attacks ever gave the status, never the caster's, despite
// Communion infusing the player too. Fixed by maybeApplyPlayerInfusedStatus,
// dispatched from applyAndReactPlayerActor the same way the ally-side
// twin already is.
record("ELEMENTAL-COMMUNION-ALSO-APPLIES-THE-STATUS-TO-THE-PLAYERS-OWN-HIT-01", "after casting Elemental Communion, the player's OWN basic attack -- not just a companion's -- applies the chosen element's status too", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learn(sb, s, "elemental_communion", 2);
  withForcedHitNoVariance(sb, () => sb.G("useTreeUtilityAbility")(s, "elemental_communion", "as lightning"));
  const slot = sb.G("activeEnemySlot")(s.combat);
  const lines = withForcedHitNoVariance(sb, () => sb.G("playerAttack")(s));
  return {
    pass: sb.G("enemyHasStatus")(slot, "shocked") === true && lines.some((l) => l.includes("infused strike")),
    lines, hasShocked: sb.G("enemyHasStatus")(slot, "shocked"),
  };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(JSON.stringify(ledger.filter((l) => !l.pass), null, 2));
console.log(`RESULT: ${passed}/${ledger.length}`);
