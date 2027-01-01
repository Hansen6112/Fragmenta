// Bruise's Old Magic (24 Dec, advanced): "the Bruise who never fully
// stopped being a Mage." Covers the advanced-tree unlock (baseTrees:
// Wildcasting OR Hedgecraft), the crossTreePrereq fork-root gate
// (Echoes needs real points in Wildcasting specifically, Scholar's
// Grip in Hedgecraft specifically -- NOT the tree-level unlock, which
// accepts either), tier gates, and every one of its 10 nodes: Flicker
// of the Old Ways, Latent Reservoir, Recollection, Twin Casting,
// Arcane Bleed, Grand Recollection, Battle Scholar, Improvised Rune,
// Waste Not, Unified Theory.
//
// New generic engine primitives this tree needed, each exercised here:
//  - resolveOldMagicElementalProc (pipeline.js) -- a generalization of
//    resolveSpellEchoOnEnemy (Mage's own Spell Echo), reading
//    action.echoMultiplier instead of a hardcoded 0.5. Shared by every
//    one of this tree's own "deal a fraction of some other damage
//    number" effects (Twin Casting, Recollection/Grand Recollection,
//    Flicker of the Old Ways/Improvised Rune).
//  - state.combat.player.lastElementalAbilityUsed / lastElementalAbilitiesUsed
//    (pipeline.js, calculateDamagePlayerActor) -- captured on every
//    damageType:"fromActiveElement" hit, read back by Recollection/
//    Grand Recollection/Twin Casting. Twin Casting guards against
//    firing off its OWN echo via action.isOldMagicEcho.
//  - node.ability.recollectsLastElementalAbility / recollectsLastThreeElementalAbilities
//    (applyTreeUtilityAbilityEffect, combat.js) -- Recollection/Grand
//    Recollection are TREE UTILITY abilities, not normal attack
//    actions, since their own damage depends on state read fresh at
//    cast time, not a static action definition.
//  - arcane_bleed (enemyabilities.js) + opts.dotPerTurn (enemystatus.js's
//    own per-application override) -- Arcane Bleed's DoT magnitude is a
//    fraction of THIS HIT's own damage, which a static %-of-max-Health
//    table entry can't express on its own.
//  - action.oldMagicRunePctByRank (calculateDamagePlayerActor) --
//    Improvised Rune's own GUARANTEED elemental proc, read by the same
//    dispatch block Flicker of the Old Ways' 15%-chance roll uses.
//  - wildcastingStrainCap / currentWildcastingStrain (combat.js) --
//    Latent Reservoir's %-cap-increase and Waste Not's %-slower-decay
//    both read learnedNodes directly inside Wildcasting's own existing
//    functions, the same "cross-tree node modifies another tree's
//    mechanism" shape Old Tricks (Hedgecraft) already established.
//  - resolver.js's cooldown-set step -- Battle Scholar's %-cooldown-
//    reduction for damageType:"fromActiveElement" abilities, layered
//    after Borrowed Seconds' own halving, same %-of-cooldown shape.
//  - tree:bruise:unified_theory (modifiers.js, calculateDamage.outgoingFlatBonus) --
//    an INTERPRETATION of "primary element's damage bonus from
//    Knowledge" as (Magic - Attack), flagged in that entry's own note.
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

function freshBruiseInCombat(sb, element, L) {
  const s = sb.makePlayer("bruise", L || 20);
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
  const tree = sb.G("getTreeById")("bruise", treeId);
  let spent = 0;
  for (const node of tree.nodes) {
    if (spent >= amount) break;
    const give = Math.min(node.maxRank || 1, amount - spent);
    s.learnedNodes[node.id] = give;
    spent += give;
  }
  return spent;
}

// ---- Tier gates / registration (structural) ----
record("OLD-MAGIC-TOTAL-POINTS-MATCH-DATA-01", "Old Magic's 10 nodes sum to 18 points to master", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").bruise.find((t) => t.id === "old_magic");
  const total = tree.nodes.reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: total === 18 && tree.nodes.length === 10, total, nodeCount: tree.nodes.length };
});
record("OLD-MAGIC-EVERY-TIER-GATE-IS-REACHABLE-BY-REAL-SPENDING-01", "each tier gate (3/8 per tierGates override) is reachable by real points spent in strictly lower tiers", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").bruise.find((t) => t.id === "old_magic");
  const gates = tree.tierGates;
  const below = (tier) => tree.nodes.filter((n) => n.tier < tier).reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: Object.keys(gates).every((tier) => below(Number(tier)) >= gates[tier]), gates, below3: below(3), below4: below(4) };
});
record("OLD-MAGIC-IS-CORRECTLY-REGISTERED-UNDER-BRUISE-ADVANCED-01", "classId is bruise, kind is advanced, and it's not reachable off CLASS_TREES.warrior/mage", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").bruise.find((t) => t.id === "old_magic");
  const inMage = sb.G("CLASS_TREES").mage.some((t) => t.id === "old_magic");
  return { pass: !!tree && tree.classId === "bruise" && tree.kind === "advanced" && !inMage, tree: !!tree, classId: tree && tree.classId, kind: tree && tree.kind };
});
record("OLD-MAGIC-UNLOCKS-OFF-EITHER-WILDCASTING-OR-HEDGECRAFT-01", "the tree-level unlock accepts 8 points in EITHER base tree", () => {
  const sb = buildSandbox(true);
  const s1 = freshBruiseInCombat(sb);
  spendPointsInTree(sb, s1, "wildcasting", 8);
  const viaWildcasting = sb.G("isAdvancedTreeUnlocked")(s1, "bruise", sb.G("CLASS_TREES").bruise.find((t) => t.id === "old_magic"));
  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2);
  spendPointsInTree(sb2, s2, "hedgecraft", 8);
  const viaHedgecraft = sb2.G("isAdvancedTreeUnlocked")(s2, "bruise", sb2.G("CLASS_TREES").bruise.find((t) => t.id === "old_magic"));
  return { pass: viaWildcasting === false && viaHedgecraft === false, viaWildcasting, viaHedgecraft, note: "both false without the story flag -- see the next test for the flag+points combination" };
});
record("OLD-MAGIC-UNLOCKS-WITH-STORY-FLAG-PLUS-EITHER-BASE-TREE-01", "the story flag AND 8 base-tree points together unlock it", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb);
  spendPointsInTree(sb, s, "hedgecraft", 8);
  sb.G("setAdvancedStoryFlag")(s, "old_magic_awakening");
  const unlocked = sb.G("isAdvancedTreeUnlocked")(s, "bruise", sb.G("CLASS_TREES").bruise.find((t) => t.id === "old_magic"));
  return { pass: unlocked === true, unlocked };
});
record("ECHOES-FORK-NEEDS-WILDCASTING-SPECIFICALLY-NOT-HEDGECRAFT-01", "Recollection (Echoes-fork root) refuses with only Hedgecraft points, even past the tree's own unlock", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb);
  sb.G("setAdvancedStoryFlag")(s, "old_magic_awakening");
  spendPointsInTree(sb, s, "hedgecraft", 8);
  learn(s, "flicker_of_the_old_ways", 1);
  learn(s, "latent_reservoir", 2);
  const result = sb.G("learnNode")(s, "bruise", "old_magic", "recollection");
  return { pass: result.ok === false && /Wildcasting/.test(result.reason), result };
});
record("SCHOLARS-GRIP-FORK-NEEDS-HEDGECRAFT-SPECIFICALLY-NOT-WILDCASTING-01", "Battle Scholar (Scholar's Grip-fork root) refuses with only Wildcasting points", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb);
  sb.G("setAdvancedStoryFlag")(s, "old_magic_awakening");
  spendPointsInTree(sb, s, "wildcasting", 8);
  learn(s, "flicker_of_the_old_ways", 1);
  learn(s, "latent_reservoir", 2);
  const result = sb.G("learnNode")(s, "bruise", "old_magic", "battle_scholar");
  return { pass: result.ok === false && /Hedgecraft/.test(result.reason), result };
});
record("ECHOES-FORK-SUCCEEDS-WITH-REAL-WILDCASTING-POINTS-01", "Recollection learns fine once 8 real points sit in Wildcasting and Old Magic's own tier-1 (3pts) is cleared", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb);
  sb.G("setAdvancedStoryFlag")(s, "old_magic_awakening");
  spendPointsInTree(sb, s, "wildcasting", 8);
  learn(s, "flicker_of_the_old_ways", 1);
  learn(s, "latent_reservoir", 2);
  s.abilityPoints = 1;
  const result = sb.G("learnNode")(s, "bruise", "old_magic", "recollection");
  return { pass: result.ok === true, result };
});

// ---- Flicker of the Old Ways ----
record("FLICKER-PROCS-HALF-DAMAGE-OF-PRIMARY-ELEMENT-ON-A-ROLL-UNDER-15-PCT-01", "a melee hit with Flicker learned, and Math.random forced under 0.15, also deals ~half damage of the primary element", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire");
  learn(s, "flicker_of_the_old_ways", 1);
  const hpBefore = sb.G("activeEnemySlot")(s.combat).hp;
  const lines = withForcedChance(sb, 0.01, () => withForcedHit(sb, () => sb.G("playerAttack")(s)));
  const hpAfter = sb.G("activeEnemySlot")(s.combat).hp;
  const procLine = lines.some((l) => l.includes("flicker of the old ways answers"));
  return { pass: procLine && hpAfter < hpBefore, procLine, dmgDealt: hpBefore - hpAfter };
});
record("FLICKER-NEVER-PROCS-WITHOUT-THE-NODE-LEARNED-01", "the same forced-low roll does nothing without Flicker learned", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire");
  const lines = withForcedChance(sb, 0.01, () => withForcedHit(sb, () => sb.G("playerAttack")(s)));
  return { pass: !lines.some((l) => l.includes("flicker of the old ways answers")) };
});

// ---- Latent Reservoir ----
record("LATENT-RESERVOIR-RAISES-STRAIN-CAP-BY-15-OR-25-PCT-01", "rank 2 (25%) raises the Ragged-Conduit-widened base-7 cap higher than rank 1 (15%)", () => {
  // Ragged Conduit (Wildcasting tier 3) widens the base cap to 7 here,
  // so the 15%/25% difference survives rounding -- at the bare base-5
  // cap both fractions round to the same integer (6), which isn't a
  // bug in wildcastingStrainCap, just too coarse a base to show the
  // two ranks apart.
  const sb = buildSandbox(true);
  const s1 = freshBruiseInCombat(sb);
  s1.learnedNodes.ragged_conduit = 2;
  learn(s1, "latent_reservoir", 1);
  const cap1 = sb.G("wildcastingStrainCap")(s1);
  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2);
  s2.learnedNodes.ragged_conduit = 2;
  learn(s2, "latent_reservoir", 2);
  const cap2 = sb2.G("wildcastingStrainCap")(s2);
  return { pass: cap1 === 8 && cap2 === 9, cap1, cap2 };
});

// ---- Recollection ----
record("RECOLLECTION-REPLAYS-THE-LAST-ELEMENTAL-ABILITY-AT-60-OR-75-PCT-01", "after an elemental hit, casting Recollection deals roughly 60%/75% of that hit's own damage again", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire");
  learn(s, "flicker_of_the_old_ways", 1);
  learn(s, "recollection", 1);
  s.combat.player.lastElementalAbilityUsed = { name: "Raw Bolt", damageDealt: 100, elementKey: "fire" };
  const hpBefore = sb.G("activeEnemySlot")(s.combat).hp;
  const lines = sb.G("useTreeUtilityAbility")(s, "recollection");
  const hpAfter = sb.G("activeEnemySlot")(s.combat).hp;
  const dmg = hpBefore - hpAfter;
  return { pass: dmg === 60, dmg, lines };
});
record("RECOLLECTION-RANK-2-REPLAYS-AT-75-PCT-01", "rank 2 reads the higher 75% fraction", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire");
  learn(s, "flicker_of_the_old_ways", 1);
  learn(s, "recollection", 2);
  s.combat.player.lastElementalAbilityUsed = { name: "Raw Bolt", damageDealt: 100, elementKey: "fire" };
  const hpBefore = sb.G("activeEnemySlot")(s.combat).hp;
  sb.G("useTreeUtilityAbility")(s, "recollection");
  const hpAfter = sb.G("activeEnemySlot")(s.combat).hp;
  return { pass: hpBefore - hpAfter === 75, dmg: hpBefore - hpAfter };
});
record("RECOLLECTION-RESOLVES-SAFELY-WITH-NOTHING-CAPTURED-YET-01", "casting before any elemental ability has landed this fight still spends the turn/cooldown, no crash", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire");
  learn(s, "flicker_of_the_old_ways", 1);
  learn(s, "recollection", 1);
  const lines = sb.G("useTreeUtilityAbility")(s, "recollection");
  return { pass: lines.some((l) => l.includes("nothing answers")), lines };
});
// Bug fix (2 Jan 2027), Bug 91: resolveOldMagicElementalProc's own
// action carries deferKillCheck: true (applyAndReactReactionOnEnemy,
// pipeline.js) -- by design, for useElementAbility's sake, it expects
// ONE caller to check hp<=0 once, right after, and resolve the kill.
// useTreeUtilityAbility (Recollection/Grand Recollection's real
// dispatch path) never was that caller, so an enemy an echo had
// already dropped to 0 HP stayed alive: true and still took its own
// retaliation turn below, never actually falling. Single remaining
// enemy, low HP, so the difference is unambiguous: fixed, the kill
// resolves (death line, loot, combat ends) and nothing hits back;
// broken, it hits back and the fight carries on as if nothing died.
record("RECOLLECTION-KILL-RESOLVES-IMMEDIATELY-INSTEAD-OF-THE-DEAD-ENEMY-STILL-ACTING-01", "an enemy the echo itself drops to 0 HP falls right there -- no retaliation from a creature that's already dead", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire");
  s.combat.enemies.length = 1;
  sb.G("activeEnemySlot")(s.combat).hp = 10;
  sb.G("activeEnemySlot")(s.combat).maxHp = 10;
  learn(s, "flicker_of_the_old_ways", 1);
  learn(s, "recollection", 1);
  s.combat.player.lastElementalAbilityUsed = { name: "Raw Bolt", damageDealt: 100, elementKey: "fire" };
  const lines = sb.G("useTreeUtilityAbility")(s, "recollection");
  return { pass: s.combat === null && !lines.some((l) => l.includes("hits back")), combatEnded: s.combat === null, lines };
});

// ---- Twin Casting ----
record("TWIN-CASTING-ECHOES-AN-ELEMENTAL-CAST-ON-A-FORCED-LOW-ROLL-01", "an elemental tree action, with Twin Casting learned and Math.random forced under its chance, echoes at 40% effect", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire");
  learn(s, "raw_bolt", 1);
  learn(s, "flicker_of_the_old_ways", 1);
  learn(s, "twin_casting", 1);
  const hpBefore = sb.G("activeEnemySlot")(s.combat).hp;
  const lines = withForcedChance(sb, 0.01, () => withForcedHit(sb, () => sb.G("useTreeAbility")(s, "raw_bolt")));
  const hpAfter = sb.G("activeEnemySlot")(s.combat).hp;
  return { pass: lines.some((l) => l.includes("echoes of its own accord")), dmgDealt: hpBefore - hpAfter, lines };
});
record("TWIN-CASTING-NEVER-FIRES-OFF-ITS-OWN-ECHO-01", "the echo's own isOldMagicEcho marker stops a chained re-trigger even at a guaranteed roll", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire");
  learn(s, "raw_bolt", 1);
  learn(s, "flicker_of_the_old_ways", 1);
  learn(s, "twin_casting", 2);
  const lines = withForcedChance(sb, 0.0, () => withForcedHit(sb, () => sb.G("useTreeAbility")(s, "raw_bolt")));
  const echoCount = lines.filter((l) => l.includes("echoes of its own accord")).length;
  return { pass: echoCount === 1, echoCount, lines };
});

// ---- Arcane Bleed ----
record("ARCANE-BLEED-APPLIES-A-DOT-WORTH-15-OR-25-PCT-OF-THE-HIT-01", "rank 2 (25%) applies a larger dotPerTurn than rank 1 (15%) off the identical hit", () => {
  const sb = buildSandbox(true);
  const s1 = freshBruiseInCombat(sb, "fire");
  learn(s1, "raw_bolt", 1);
  learn(s1, "flicker_of_the_old_ways", 1);
  learn(s1, "arcane_bleed", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s1, "raw_bolt"));
  const dot1 = (sb.G("activeEnemySlot")(s1.combat).statuses || {}).arcane_bleed;

  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2, "fire");
  learn(s2, "raw_bolt", 1);
  learn(s2, "flicker_of_the_old_ways", 1);
  learn(s2, "arcane_bleed", 2);
  withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "raw_bolt"));
  const dot2 = (sb2.G("activeEnemySlot")(s2.combat).statuses || {}).arcane_bleed;

  return { pass: !!dot1 && !!dot2 && dot2.dotPerTurn > dot1.dotPerTurn, dot1: dot1 && dot1.dotPerTurn, dot2: dot2 && dot2.dotPerTurn };
});
// Bug fix (2 Jan 2027), Bug 108: this block wrote to
// activeEnemySlot(state.combat) -- whichever enemy is merely FACED --
// instead of enemySlot (this function's own target.store, the real hit
// target), the exact same bug already fixed for every xOnHit hook
// under Bug 68. stoneback_beetle's own startCombat spawns a group, so
// the faced enemy and "some other enemy in the fight" are reliably two
// different slots here -- same setup PA4's own Bug 68 regression test
// uses. Drives applyAndReactPlayerActor directly (the real function
// Arcane Bleed's block lives in), same level this file's one other
// direct-call test (Mountain's Weight's sibling, calculateDamage.
// outgoingFlatBonus, in bruise_old_magic_ledger.js) already sits at.
record("ARCANE-BLEED-APPLIES-TO-THE-REAL-HIT-TARGET-NOT-THE-FACED-ENEMY-01", "arcane_bleed lands on enemySlot (the enemy this hit actually struck), not whichever enemy merely happens to be faced", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire");
  learn(s, "arcane_bleed", 1);
  const faced = sb.G("activeEnemySlot")(s.combat);
  const other = s.combat.enemies.find((e) => e !== faced);
  faced.hp = 100000; other.hp = 100000;
  const actor = sb.G("makePlayerCombatant")(s);
  const target = sb.G("findEnemyCombatant")(s, other.creatureObj);
  const action = { damageType: "fromActiveElement", name: "Raw Bolt", flavorLine: () => [] };
  const dmgInfo = { edmg: 50, isPhysical: false, reportPhysical: false, activeElement: "fire" };
  sb.G("applyAndReactPlayerActor")(actor, target, dmgInfo, { state: s }, action);
  const facedGotIt = sb.G("enemyHasStatus")(faced, "arcane_bleed");
  const otherGotIt = sb.G("enemyHasStatus")(other, "arcane_bleed");
  return { pass: otherGotIt && !facedGotIt, facedGotIt, otherGotIt };
});

// ---- Grand Recollection ----
record("GRAND-RECOLLECTION-REPLAYS-UP-TO-THREE-DISTINCT-ABILITIES-AT-50-PCT-01", "three distinct captured abilities each deal half their own damage again", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire");
  learn(s, "flicker_of_the_old_ways", 1);
  learn(s, "recollection", 1);
  learn(s, "grand_recollection", 1);
  s.combat.player.lastElementalAbilitiesUsed = [
    { name: "Raw Bolt", damageDealt: 100, elementKey: "fire" },
    { name: "Wild Surge", damageDealt: 80, elementKey: "fire" },
    { name: "Scattershot", damageDealt: 60, elementKey: "fire" },
  ];
  const hpBefore = sb.G("activeEnemySlot")(s.combat).hp;
  const lines = sb.G("useTreeUtilityAbility")(s, "grand_recollection");
  const hpAfter = sb.G("activeEnemySlot")(s.combat).hp;
  return { pass: hpBefore - hpAfter === 50 + 40 + 30, dmg: hpBefore - hpAfter, lines };
});
// Bug fix (2 Jan 2027), Bug 91: same gap as Recollection's own fix
// above, exercised through Grand Recollection's 3-echo loop instead --
// the killing blow can land on any of the three replayed hits, but the
// fix (a single kill check after applyTreeUtilityAbilityEffect
// returns, not inside the loop itself) covers it regardless of which
// one it was.
record("GRAND-RECOLLECTION-KILL-RESOLVES-IMMEDIATELY-INSTEAD-OF-THE-DEAD-ENEMY-STILL-ACTING-01", "an enemy the first of three echoes drops to 0 HP falls right there -- no retaliation, even though two more echoes still replay after it", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire");
  s.combat.enemies.length = 1;
  sb.G("activeEnemySlot")(s.combat).hp = 10;
  sb.G("activeEnemySlot")(s.combat).maxHp = 10;
  learn(s, "flicker_of_the_old_ways", 1);
  learn(s, "recollection", 1);
  learn(s, "grand_recollection", 1);
  s.combat.player.lastElementalAbilitiesUsed = [
    { name: "Raw Bolt", damageDealt: 100, elementKey: "fire" },
    { name: "Wild Surge", damageDealt: 80, elementKey: "fire" },
    { name: "Scattershot", damageDealt: 60, elementKey: "fire" },
  ];
  const lines = sb.G("useTreeUtilityAbility")(s, "grand_recollection");
  return { pass: s.combat === null && !lines.some((l) => l.includes("hits back")), combatEnded: s.combat === null, lines };
});
record("GRAND-RECOLLECTION-RESOLVES-SAFELY-WITH-FEWER-THAN-THREE-CAPTURED-01", "only one captured ability still resolves cleanly, for less total damage, no crash", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire");
  learn(s, "flicker_of_the_old_ways", 1);
  learn(s, "recollection", 1);
  learn(s, "grand_recollection", 1);
  s.combat.player.lastElementalAbilitiesUsed = [{ name: "Raw Bolt", damageDealt: 100, elementKey: "fire" }];
  const hpBefore = sb.G("activeEnemySlot")(s.combat).hp;
  const lines = sb.G("useTreeUtilityAbility")(s, "grand_recollection");
  const hpAfter = sb.G("activeEnemySlot")(s.combat).hp;
  return { pass: hpBefore - hpAfter === 50, dmg: hpBefore - hpAfter, lines };
});
record("GRAND-RECOLLECTION-RESOLVES-SAFELY-WITH-NOTHING-CAPTURED-01", "an empty history resolves gracefully, no crash", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire");
  learn(s, "flicker_of_the_old_ways", 1);
  learn(s, "recollection", 1);
  learn(s, "grand_recollection", 1);
  const lines = sb.G("useTreeUtilityAbility")(s, "grand_recollection");
  return { pass: lines.some((l) => l.includes("nothing answers")), lines };
});

// ---- Battle Scholar ----
record("BATTLE-SCHOLAR-REDUCES-ELEMENTAL-ABILITY-COOLDOWNS-BY-15-OR-25-PCT-01", "rank 2 (25%) leaves a lower cooldown on an elemental cast than rank 1 (15%) -- Passing Strike's base-3 cooldown (Slipstream) is used since Raw Bolt's base-2 rounds both ranks back to the same integer", () => {
  const sb = buildSandbox(true);
  const s1 = freshBruiseInCombat(sb, "fire");
  learn(s1, "passing_strike", 1);
  s1.combat.player.position = "F2";
  learn(s1, "battle_scholar", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s1, "passing_strike"));
  const cd1 = s1.combat.cooldowns.passing_strike;

  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2, "fire");
  learn(s2, "passing_strike", 1);
  s2.combat.player.position = "F2";
  learn(s2, "battle_scholar", 2);
  withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "passing_strike"));
  const cd2 = s2.combat.cooldowns.passing_strike;

  return { pass: cd1 === 3 && cd2 === 2, cd1, cd2, baseCooldown: 3 };
});
record("BATTLE-SCHOLAR-DOES-NOT-TOUCH-A-NON-ELEMENTAL-ABILITYS-COOLDOWN-01", "a physical action's cooldown is untouched by Battle Scholar", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire");
  learn(s, "improvised_rune", 1);
  learn(s, "flicker_of_the_old_ways", 1);
  learn(s, "latent_reservoir", 2);
  learn(s, "battle_scholar", 2);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "improvised_rune"));
  return { pass: s.combat.cooldowns.improvised_rune === 3, cooldown: s.combat.cooldowns.improvised_rune };
});

// ---- Improvised Rune ----
record("IMPROVISED-RUNE-DEALS-A-MELEE-HIT-PLUS-A-GUARANTEED-ELEMENTAL-PROC-01", "rank 2 (70%) procs more elemental damage than rank 1 (50%) on an identical melee hit", () => {
  const sb = buildSandbox(true);
  const s1 = freshBruiseInCombat(sb, "fire");
  learn(s1, "improvised_rune", 1);
  const hpBefore1 = sb.G("activeEnemySlot")(s1.combat).hp;
  const lines1 = withForcedHit(sb, () => sb.G("useTreeAbility")(s1, "improvised_rune"));
  const hpAfter1 = sb.G("activeEnemySlot")(s1.combat).hp;

  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2, "fire");
  learn(s2, "improvised_rune", 2);
  const hpBefore2 = sb2.G("activeEnemySlot")(s2.combat).hp;
  const lines2 = withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "improvised_rune"));
  const hpAfter2 = sb2.G("activeEnemySlot")(s2.combat).hp;

  return {
    pass: lines1.some((l) => l.includes("rune you scrawled flares")) && lines2.some((l) => l.includes("rune you scrawled flares")) && (hpBefore2 - hpAfter2) > (hpBefore1 - hpAfter1),
    dmg1: hpBefore1 - hpAfter1, dmg2: hpBefore2 - hpAfter2,
  };
});

// ---- Waste Not ----
record("WASTE-NOT-DECAYS-STRAIN-20-OR-35-PCT-SLOWER-01", "rank 2 (35% slower) leaves more Strain after the same elapsed actions than rank 1 (20% slower)", () => {
  const sb = buildSandbox(true);
  const s1 = freshBruiseInCombat(sb);
  learn(s1, "waste_not", 1);
  s1.combat.player.wildcastingStrain = 5;
  s1.combat.player.wildcastingStrainLastRound = 0;
  s1.combat.player.actionCounter = 1;
  const strain1 = sb.G("currentWildcastingStrain")(s1);

  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2);
  learn(s2, "waste_not", 2);
  s2.combat.player.wildcastingStrain = 5;
  s2.combat.player.wildcastingStrainLastRound = 0;
  s2.combat.player.actionCounter = 1;
  const strain2 = sb2.G("currentWildcastingStrain")(s2);

  const sb3 = buildSandbox(true);
  const s3 = freshBruiseInCombat(sb3);
  s3.combat.player.wildcastingStrain = 5;
  s3.combat.player.wildcastingStrainLastRound = 0;
  s3.combat.player.actionCounter = 1;
  const strainBaseline = sb3.G("currentWildcastingStrain")(s3);

  return { pass: strainBaseline === 4 && strain1 > strainBaseline && strain2 > strain1, strainBaseline, strain1, strain2 };
});

// ---- Unified Theory ----
record("UNIFIED-THEORY-ADDS-50-OR-75-PCT-OF-THE-MAGIC-ATK-GAP-AS-FLAT-BONUS-01", "calculateDamage.outgoingFlatBonus sums to round(gap*pct) by rank, direct hook call -- same determinism approach Mountain's Weight's own test uses", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire");
  s.magic = 100; s.atk = 40;
  const creature = { magic: 0, element: null };
  learn(s, "unified_theory", 1);
  const rank1 = sb.G("sumNumeric")(sb.G("runHook")("calculateDamage.outgoingFlatBonus", s, "player", { state: s, holder: s, role: "player", creature, dmg: 50 }));
  s.learnedNodes.unified_theory = 2;
  const rank2 = sb.G("sumNumeric")(sb.G("runHook")("calculateDamage.outgoingFlatBonus", s, "player", { state: s, holder: s, role: "player", creature, dmg: 50 }));
  s.learnedNodes.unified_theory = 0;
  const noRank = sb.G("sumNumeric")(sb.G("runHook")("calculateDamage.outgoingFlatBonus", s, "player", { state: s, holder: s, role: "player", creature, dmg: 50 }));
  return { pass: rank1 === 30 && rank2 === 45 && noRank === 0, rank1, rank2, noRank };
});
record("UNIFIED-THEORY-GIVES-NOTHING-WHEN-ATK-MEETS-OR-BEATS-MAGIC-01", "a non-negative gap floor -- a Bruise with Magic <= Attack gets no bonus, not a negative one", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire");
  s.magic = 40; s.atk = 100;
  const creature = { magic: 0, element: null };
  learn(s, "unified_theory", 2);
  const bonus = sb.G("sumNumeric")(sb.G("runHook")("calculateDamage.outgoingFlatBonus", s, "player", { state: s, holder: s, role: "player", creature, dmg: 50 }));
  return { pass: bonus === 0, bonus };
});
// Bug fix (2 Jan 2027), Bugs 81/82: ctx.isSpell was never actually
// populated on this hook's own ctx at either real call site
// (combat.js/pipeline.js), so Unified Theory's old `ctx.isSpell` gate
// silently never excluded anything -- the bonus applied to a real
// elemental cast too, not just a weapon swing, exactly Bug 82's own
// report. Re-gated on ctx.action.magicPctByRank (the field that marks
// a real elemental ability apart from basic_attack, which declares
// none) instead of the class-wide isSpell/isPhysical determination,
// which stays untouched per Tyler's own ruling (Bug 81's "every Bruise
// attack counts as a spell" is a separate, broader class-design
// question, deliberately left alone here).
record("UNIFIED-THEORY-EXCLUDES-A-REAL-ELEMENTAL-CAST-VIA-ACTION-MAGICPCTBYRANK-01", "an action that declares magicPctByRank (a real spell, e.g. Raw Bolt) gets no bonus even though ctx.isSpell is absent from this hook's own ctx", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire");
  s.magic = 100; s.atk = 40;
  const creature = { magic: 0, element: null };
  learn(s, "unified_theory", 2);
  const spellAction = { magicPctByRank: [1.2, 1.3, 1.4] };
  const bonus = sb.G("sumNumeric")(sb.G("runHook")("calculateDamage.outgoingFlatBonus", s, "player", { state: s, holder: s, role: "player", creature, dmg: 50, action: spellAction }));
  return { pass: bonus === 0, bonus };
});
record("UNIFIED-THEORY-STILL-APPLIES-TO-A-WEAPON-SWING-ACTION-WITH-NO-MAGICPCTBYRANK-01", "an action with no magicPctByRank (a weapon swing) still gets the bonus", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire");
  s.magic = 100; s.atk = 40;
  const creature = { magic: 0, element: null };
  learn(s, "unified_theory", 2);
  const weaponAction = { name: "Attack" };
  const bonus = sb.G("sumNumeric")(sb.G("runHook")("calculateDamage.outgoingFlatBonus", s, "player", { state: s, holder: s, role: "player", creature, dmg: 50, action: weaponAction }));
  return { pass: bonus === 45, bonus };
});
record("UNIFIED-THEORY-REAL-BASIC-ATTACK-GETS-THE-BONUS-REAL-RAW-BOLT-CAST-DOES-NOT-01", "end to end, fixed RNG throughout: a real basic attack (no magicPctByRank on its action) gains more flat damage with Unified Theory than without, while a real Raw Bolt cast (a genuine magicPctByRank elemental ability) gains none", () => {
  const dmgOf = (learnUT) => {
    const sb = buildSandbox(true);
    const s = freshBruiseInCombat(sb, "fire");
    s.magic = 200; s.atk = 40;
    if (learnUT) learn(s, "unified_theory", 2);
    const lines = withForcedHit(sb, () => withForcedChance(sb, 0.5, () => sb.G("playerAttack")(s)));
    const m = lines.join(" ").match(/for (\d+) damage/);
    return Number(m[1]);
  };
  const rawBoltDmgOf = (learnUT) => {
    const sb = buildSandbox(true);
    const s = freshBruiseInCombat(sb, "fire");
    s.magic = 200; s.atk = 40;
    learn(s, "raw_bolt", 1);
    if (learnUT) learn(s, "unified_theory", 2);
    const lines = withForcedHit(sb, () => withForcedChance(sb, 0.5, () => sb.G("useTreeAbility")(s, "raw_bolt")));
    const m = lines.join(" ").match(/for (\d+) damage/);
    return Number(m[1]);
  };
  const dmgNoUT = dmgOf(false), dmgWithUT = dmgOf(true);
  const rawBoltNoUT = rawBoltDmgOf(false), rawBoltWithUT = rawBoltDmgOf(true);
  return { pass: dmgWithUT > dmgNoUT && rawBoltWithUT === rawBoltNoUT, dmgNoUT, dmgWithUT, rawBoltNoUT, rawBoltWithUT };
});
// Bug fix (2 Jan 2027), Bug 111: the bug 82 fix excluded a real
// elemental cast via ctx.action.magicPctByRank alone -- but none of
// the 9 base element abilities (Ignite/fire included) declare that
// field at all; getActionDef builds their action from
// ELEMENT_ABILITIES' own pipelinedElementAction, which stamps
// tags:["elementAbility"] instead. Unified Theory's gate now checks
// both families.
record("UNIFIED-THEORY-EXCLUDES-A-BASE-ELEMENT-ABILITY-VIA-ACTION-TAGS-ELEMENTABILITY-01", "an action tagged elementAbility (Ignite and its 8 siblings, none of which declare magicPctByRank) still gets no bonus", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire");
  s.magic = 100; s.atk = 40;
  const creature = { magic: 0, element: null };
  learn(s, "unified_theory", 2);
  const igniteAction = { tags: ["elementAbility"] };
  const bonus = sb.G("sumNumeric")(sb.G("runHook")("calculateDamage.outgoingFlatBonus", s, "player", { state: s, holder: s, role: "player", creature, dmg: 50, action: igniteAction }));
  return { pass: bonus === 0, bonus };
});
record("UNIFIED-THEORY-REAL-IGNITE-CAST-GAINS-NO-BONUS-END-TO-END-01", "end to end, fixed RNG: a real Ignite cast (getActionDef(\"fire\"), no magicPctByRank, tagged elementAbility) deals the same damage with Unified Theory learned as without", () => {
  const igniteDmgOf = (learnUT) => {
    const sb = buildSandbox(true);
    const s = freshBruiseInCombat(sb, "fire");
    s.magic = 200; s.atk = 40; s.knowledge = 50;
    if (learnUT) learn(s, "unified_theory", 2);
    const lines = withForcedHit(sb, () => withForcedChance(sb, 0.5, () => sb.G("useElementAbility")(s, "fire")));
    const m = lines.join(" ").match(/for (\d+) damage/);
    return Number(m[1]);
  };
  const igniteNoUT = igniteDmgOf(false), igniteWithUT = igniteDmgOf(true);
  return { pass: igniteWithUT === igniteNoUT, igniteNoUT, igniteWithUT };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
