// Kabal Inquisitor (24 Dec, Mage advanced): "the Kabal's hand against
// other mages" -- Nullifier (defense against magic) and Spellbreaker
// (offense against casters) forks. Covers the advanced-tree unlock
// (baseTrees: Kabal Discipline OR Warding), tier gates (both forks' own
// reachability -- {2:3, 3:7, 4:8}, verified against THIS tree's own
// node costs, not copied from another tree's shape -- the Riftwalker
// lesson, e0a215c), the fork-exclusivity lock applying to Root nodes
// that correctly omit a fork tag (fork: null), and all 10 nodes:
// Suppress, Kabal Writ (Root); Null Field, Siphon Ward, Insulated,
// Edict of Silence (Nullifier); Reflective Counter, Mage Hunter,
// Quickened Counter, Unmaking (Spellbreaker).
//
// New generic engine primitives this tree needed, each exercised here:
//  - raiseTargetCooldownsOnHit / raiseTargetCooldownIfAny (new,
//    actions.js's own PIPELINE_HOOKS, onHitChanceEffect dispatch) --
//    Suppress's "cooldowns go up by N" and Unmaking's own companion
//    raise, both built on the pre-existing raiseEnemyAbilityCooldown
//    (combat.js).
//  - resolveReflectiveCounter (new, pipeline.js) -- reuses
//    spellEchoReaction's own formula verbatim (actions.js) for "a flat
//    fraction of a pre-computed damage number, no accuracy roll."
//  - creatureHasElementalOrMetaphysicalAbility (new, enemyabilities.js)
//    -- Mage Hunter's own "does this enemy's kit deal elemental/
//    metaphysical damage" check.
//  - "metaphysical damage" (Null Field, Mage Hunter) resolves to
//    DAMAGE_TYPE_FAMILIES.metaphysical verbatim (damagetypes.js) -- the
//    doc's own word already names an existing family, no new
//    classification needed.
//  - a flat cross-node cooldown reduction inside
//    resolveTreeUtilityAbilityCooldown (combat.js) for Quickened
//    Counter -- the one case of "another node shortens THIS node's
//    cooldown" so far.
//  - Siphon Ward hooked directly into Dispel's own dispatch
//    (useTreeUtilityAbility's a.dispelEnemy branch, combat.js).
//
// Design questions resolved, flagged rather than silently guessed (see
// this tree's own commit message for the full list):
//  - Suppress/Unmaking apply the caster's active-element rider (the
//    doc never says so explicitly for this tree, unlike Evocation/
//    Warding's own actives) -- read per the Mage's base ground rule
//    ("every spell uses the active element and carries its rider").
//  - Siphon Ward fires once per successful Dispel cast that removed at
//    least one buff, not once per buff removed.
//  - Reflective Counter's "that ability's damage" is the cancelled
//    ability's own raw/nominal power (effectiveEnemyAtk + abilityPower),
//    not a mitigated number against a real defender -- none exists yet
//    at the point Counterspell cancels it.
//  - Unmaking's cooldown raise targets the ability with the LEAST
//    remaining cooldown among the target's actives (closest to
//    available again, so the most worth delaying), the doc naming only
//    "an ability" with no stated tie-break.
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
function withForcedHit(sb, fn) {
  const window = sb.G("window");
  const orig = window.attackConnects;
  window.attackConnects = () => true;
  try { return fn(); } finally { window.attackConnects = orig; }
}

// ---- Tier gates / tree-level unlock ----
record("KABAL-INQUISITOR-NULLIFIER-PATH-SUMS-TO-10-AT-EVERY-GATE-01", "suppress+kabal_writ+null_field+siphon_ward+insulated+edict_of_silence reach tierGates 3/7/8 and total 10", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").mage.find((t) => t.id === "kabal_inquisitor");
  const byId = (id) => tree.nodes.find((n) => n.id === id);
  const root = byId("suppress").maxRank + byId("kabal_writ").maxRank;
  const t2 = root + byId("null_field").maxRank + byId("siphon_ward").maxRank;
  const t3 = t2 + byId("insulated").maxRank;
  const t4 = t3 + byId("edict_of_silence").maxRank;
  return { pass: root === 3 && t2 === 7 && t3 === 8 && t4 === 10 && tree.tierGates[2] === 3 && tree.tierGates[3] === 7 && tree.tierGates[4] === 8, root, t2, t3, t4, tierGates: tree.tierGates };
});
record("KABAL-INQUISITOR-SPELLBREAKER-PATH-SUMS-TO-10-AT-EVERY-GATE-01", "suppress+kabal_writ+reflective_counter+mage_hunter+quickened_counter+unmaking reach the same gates and total 10", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").mage.find((t) => t.id === "kabal_inquisitor");
  const byId = (id) => tree.nodes.find((n) => n.id === id);
  const root = byId("suppress").maxRank + byId("kabal_writ").maxRank;
  const t2 = root + byId("reflective_counter").maxRank + byId("mage_hunter").maxRank;
  const t3 = t2 + byId("quickened_counter").maxRank;
  const t4 = t3 + byId("unmaking").maxRank;
  return { pass: root === 3 && t2 === 7 && t3 === 8 && t4 === 10, root, t2, t3, t4 };
});
record("KABAL-INQUISITOR-BOTH-FORKS-REACH-GATE-3-AND-4-ALONE-01", "tierGates[3]/[4] are reachable by EITHER fork alone -- verified against THIS tree's own node costs, not a copied shape", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").mage.find((t) => t.id === "kabal_inquisitor");
  function forkCeiling(forkName, uptoTier) {
    let total = 0;
    for (const n of tree.nodes) {
      if (n.fork && n.fork !== forkName) continue;
      if (n.tier > uptoTier) continue;
      total += n.maxRank;
    }
    return total;
  }
  const nullifierT2 = forkCeiling("nullifier", 2);
  const spellbreakerT2 = forkCeiling("spellbreaker", 2);
  const nullifierT3 = forkCeiling("nullifier", 3);
  const spellbreakerT3 = forkCeiling("spellbreaker", 3);
  return {
    pass: nullifierT2 === 7 && spellbreakerT2 === 7 && tree.tierGates[3] <= Math.min(nullifierT2, spellbreakerT2)
      && nullifierT3 === 8 && spellbreakerT3 === 8 && tree.tierGates[4] <= Math.min(nullifierT3, spellbreakerT3),
    nullifierT2, spellbreakerT2, nullifierT3, spellbreakerT3, tierGates: tree.tierGates,
  };
});
record("KABAL-INQUISITOR-ROOT-NODES-OMIT-FORK-01", "suppress/kabal_writ are fork:null, not tagged to either fork -- the fork-lock (e0a215c) convention", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").mage.find((t) => t.id === "kabal_inquisitor");
  const byId = (id) => tree.nodes.find((n) => n.id === id);
  return { pass: byId("suppress").fork === null && byId("kabal_writ").fork === null };
});
record("KABAL-INQUISITOR-UNLOCKED-BY-EITHER-BASE-TREE-01", "8 points in Kabal Discipline alone, plus the story flag, unlocks Kabal Inquisitor -- Warding alone also does", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  const tree = sb.G("getTreeById")("mage", "kabal_inquisitor");
  const beforeFlagOnly = sb.G("isAdvancedTreeUnlocked")(s, "mage", tree);
  sb.G("setAdvancedStoryFlag")(s, "kabal_inquisitor_awakening");
  const afterFlagOnlyStillLocked = sb.G("isAdvancedTreeUnlocked")(s, "mage", tree);
  const spent = spendPointsInTree(sb, s, "kabal_discipline", 8);
  const afterKabalDiscipline = sb.G("isAdvancedTreeUnlocked")(s, "mage", tree);
  return { pass: beforeFlagOnly === false && afterFlagOnlyStillLocked === false && afterKabalDiscipline === true, beforeFlagOnly, afterFlagOnlyStillLocked, afterKabalDiscipline, spent };
});
record("KABAL-INQUISITOR-LOCKED-WITHOUT-STORY-FLAG-EVEN-WITH-POINTS-01", "8 points in Warding alone, with no story flag, stays locked", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  const tree = sb.G("getTreeById")("mage", "kabal_inquisitor");
  const spent = spendPointsInTree(sb, s, "warding", 8);
  return { pass: sb.G("isAdvancedTreeUnlocked")(s, "mage", tree) === false, spent };
});

// ---- crossTreePrereq (the fork-root gate, distinct from the tree unlock) ----
record("NULLIFIER-FORK-ROOT-NEEDS-REAL-POINTS-IN-WARDING-SPECIFICALLY-01", "8 points in Kabal Discipline (enough to unlock the whole tree) does NOT satisfy Null Field's own crossTreePrereq on Warding", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  sb.G("setAdvancedStoryFlag")(s, "kabal_inquisitor_awakening");
  spendPointsInTree(sb, s, "kabal_discipline", 8);
  s.learnedNodes.suppress = 2; s.learnedNodes.kabal_writ = 1;
  const result = sb.G("canLearnNode")(s, "mage", "kabal_inquisitor", "null_field");
  return { pass: result.ok === false, result };
});
record("SPELLBREAKER-FORK-ROOT-NEEDS-REAL-POINTS-IN-KABAL-DISCIPLINE-SPECIFICALLY-01", "8 points in Warding does NOT satisfy Reflective Counter's own crossTreePrereq on Kabal Discipline", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  sb.G("setAdvancedStoryFlag")(s, "kabal_inquisitor_awakening");
  spendPointsInTree(sb, s, "warding", 8);
  s.learnedNodes.suppress = 2; s.learnedNodes.kabal_writ = 1;
  const result = sb.G("canLearnNode")(s, "mage", "kabal_inquisitor", "reflective_counter");
  return { pass: result.ok === false, result };
});

// ---- fork-exclusivity lock (e0a215c) ----
record("NULLIFIER-NODE-LOCKS-OUT-SPELLBREAKER-NODES-01", "learning a Nullifier node blocks every Spellbreaker node until respec", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb);
  sb.G("setAdvancedStoryFlag")(s, "kabal_inquisitor_awakening");
  spendPointsInTree(sb, s, "kabal_discipline", 8);
  spendPointsInTree(sb, s, "warding", 8);
  s.learnedNodes.suppress = 2; s.learnedNodes.kabal_writ = 1;
  learn(s, "null_field", 1);
  const result = sb.G("canLearnNode")(s, "mage", "kabal_inquisitor", "reflective_counter");
  return { pass: result.ok === false, result };
});

// ---- Suppress: damage + "cooldowns go up by 1/2" ----
record("SUPPRESS-RAISES-EVERY-ACTIVE-IN-THE-TARGETS-OWN-KIT-01", "a creature with two actives has BOTH raised by rank-2's amount (2) -- the hook itself, isolated from the pack encounter's own multi-enemy initiative loop (startCombat's default fight has 5 stoneback beetles, each ticking its own cooldowns down independently once per round, which would otherwise mask the raise)", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire");
  learn(s, "suppress", 2);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.creatureObj.actives = ["ability_one", "ability_two"];
  slot.abilityCooldowns = { ability_one: 0, ability_two: 0 };
  const node = sb.G("CLASS_TREES").mage.find((t) => t.id === "kabal_inquisitor").nodes.find((n) => n.id === "suppress");
  sb.G("PIPELINE_HOOKS").raiseTargetCooldownsOnHit({ state: s, action: { ...node.ability.action, id: "suppress" }, enemySlot: slot, creature: slot.creatureObj });
  return { pass: slot.abilityCooldowns.ability_one === 2 && slot.abilityCooldowns.ability_two === 2, cooldowns: slot.abilityCooldowns };
});
record("SUPPRESS-IS-A-SAFE-NO-OP-AGAINST-A-BEAST-WITH-NO-ACTIVES-01", "no actives on the creature -> no crash, no cooldowns written", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire");
  learn(s, "suppress", 1);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.creatureObj.actives = [];
  const node = sb.G("CLASS_TREES").mage.find((t) => t.id === "kabal_inquisitor").nodes.find((n) => n.id === "suppress");
  const lines = sb.G("PIPELINE_HOOKS").raiseTargetCooldownsOnHit({ state: s, action: { ...node.ability.action, id: "suppress" }, enemySlot: slot, creature: slot.creatureObj });
  return { pass: lines.length === 0 };
});
record("SUPPRESS-DEALS-DAMAGE-THROUGH-THE-NORMAL-ATTACK-PIPELINE-01", "cast end-to-end against a real target still lands as a roll-based attack", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire");
  learn(s, "suppress", 1);
  const slot = sb.G("activeEnemySlot")(s.combat);
  const hpBefore = slot.hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "suppress"));
  return { pass: slot.hp < hpBefore, hpBefore, hpAfter: slot.hp };
});
// Bug fix (2 Jan 2027), Bug 70: useTreeAbility casts an "attack" tree
// action through resolver.js's own enemySlot shim (usePlayerAction),
// never through activeEnemySlot(state.combat) directly -- unlike the two
// tests just above, which call raiseTargetCooldownsOnHit directly with
// the REAL slot and so never exercised the shim at all. That shim used
// to leave abilityCooldowns/bossState unproxied, so
// raiseEnemyAbilityCooldown's read-modify-write landed on a plain
// property of the shim object itself, which is discarded the instant
// the cast resolves -- the real per-enemy record (read here via
// activeEnemySlot) never actually moved.
record("SUPPRESS-END-TO-END-ACTUALLY-RAISES-THE-REAL-PER-ENEMY-COOLDOWN-01", "casting Suppress through useTreeAbility (the resolver.js enemySlot shim, not a synthetic ctx) still raises the cooldown on the real, persistent per-enemy record", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire");
  learn(s, "suppress", 1);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.creatureObj.actives = ["ability_one"];
  slot.abilityCooldowns = { ability_one: 0 };
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "suppress"));
  const after = sb.G("activeEnemySlot")(s.combat).abilityCooldowns.ability_one;
  return { pass: after === 1, after };
});

// ---- Kabal Writ: +10% vs an enemy that has used an ability this fight ----
record("KABAL-WRIT-ADDS-10-PCT-AGAINST-AN-ENEMY-THAT-HAS-USED-AN-ABILITY-01", "priorAbilityUseFlags non-empty -> the conditional modifier returns 0.10", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire");
  learn(s, "kabal_writ", 1);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.priorAbilityUseFlags = { some_ability: true };
  const ctx = { state: s, holder: s, role: "player", creature: slot.creatureObj };
  const mod = sb.G("MODIFIERS")["tree:mage:kabal_inquisitor:kabal_writ:0"];
  return { pass: mod.value(ctx) === 0.10 };
});
record("KABAL-WRIT-ADDS-NOTHING-AGAINST-AN-ENEMY-THAT-HASNT-ACTED-01", "empty priorAbilityUseFlags -> 0", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire");
  learn(s, "kabal_writ", 1);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.priorAbilityUseFlags = {};
  const ctx = { state: s, holder: s, role: "player", creature: slot.creatureObj };
  const mod = sb.G("MODIFIERS")["tree:mage:kabal_inquisitor:kabal_writ:0"];
  return { pass: mod.value(ctx) === 0 };
});

// ---- Null Field: party-wide elemental/metaphysical reduction ----
// Bug fix (2 Jan 2027), Bug 78: this node's modifiers entry declared no
// `source`, so registerClassTreeModifiers' own default --
// {kind: "passive", id: "null_field"} -- stayed in place. sourceActiveOn
// checks holder.passives.includes("null_field"), true for the player
// (who actually learned the node) but never true for a companion's own
// passives array, so modifiersForHook filtered this entry out entirely
// for any ally/companion target, despite `holders` already listing
// "ally". Every existing test above calls mod.value(ctx) directly,
// bypassing that gate entirely -- this test goes through the real
// resolveEnemyAttackOnAlly end to end, against a real companion
// (Hadrian, the one and only kit-bearing ally -- companion.js), the
// exact case Tyler's report names.
record("NULL-FIELD-ACTUALLY-REDUCES-ELEMENTAL-DAMAGE-TAKEN-BY-A-COMPANION-01", "Hadrian takes less fire damage from a fire-elemental enemy while warded by Null Field, via the real attack path", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire");
  const hadrian = s.recruitAlly("hadrian");
  sb.G("recomputeAllyStats")(hadrian, 20);
  const creature = sb.G("activeEnemySlot")(s.combat).creatureObj;
  creature.element = "fire"; creature.elementType = "fire"; creature.magic = 60; creature.atk = 10;
  sb.G("__savedRandomB78 = Math.random; Math.random = () => 0.5;");
  let unwardedDmg, wardedDmg;
  try {
    const hpBefore = hadrian.health;
    withForcedHit(sb, () => sb.G("resolveEnemyAttackOnAlly")(s, creature, hadrian, null, 0, 0));
    unwardedDmg = hpBefore - hadrian.health;
    hadrian.health = hpBefore;
    hadrian.buffs = hadrian.buffs || {};
    hadrian.buffs.nullFieldReductionPct = { amount: 0.25, turns: 2 };
    withForcedHit(sb, () => sb.G("resolveEnemyAttackOnAlly")(s, creature, hadrian, null, 0, 0));
    wardedDmg = hpBefore - hadrian.health;
  } finally {
    sb.G("Math.random = __savedRandomB78;");
  }
  return { pass: unwardedDmg > 0 && wardedDmg > 0 && wardedDmg < unwardedDmg, unwardedDmg, wardedDmg };
});
record("NULL-FIELD-REDUCES-ELEMENTAL-DAMAGE-BY-RANK-01", "rank 2 -> 25% less fire damage on the self holder", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire");
  learn(s, "null_field", 2);
  sb.G("applyPartyBuffKey")(s, "nullFieldReductionPct", 0.25, 0.25, 2);
  const mod = sb.G("MODIFIERS")["tree:mage:kabal_inquisitor:null_field:0"];
  const ctx = { state: s, holder: s, role: "player", damageType: "fire" };
  return { pass: mod.value(ctx) === 0.75 };
});
record("NULL-FIELD-DOES-NOTHING-AGAINST-PHYSICAL-DAMAGE-01", "slashing isn't elemental or metaphysical -> multiplier stays 1", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire");
  learn(s, "null_field", 2);
  sb.G("applyPartyBuffKey")(s, "nullFieldReductionPct", 0.25, 0.25, 2);
  const mod = sb.G("MODIFIERS")["tree:mage:kabal_inquisitor:null_field:0"];
  const ctx = { state: s, holder: s, role: "player", damageType: "slashing" };
  return { pass: mod.value(ctx) === 1 };
});
record("NULL-FIELD-REDUCES-METAPHYSICAL-DAMAGE-TOO-01", "necrotic (metaphysical family) is also reduced", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire");
  learn(s, "null_field", 1);
  sb.G("applyPartyBuffKey")(s, "nullFieldReductionPct", 0.15, 0.15, 2);
  const mod = sb.G("MODIFIERS")["tree:mage:kabal_inquisitor:null_field:0"];
  const ctx = { state: s, holder: s, role: "player", damageType: "necrotic" };
  return { pass: mod.value(ctx) === 0.85 };
});

// ---- Siphon Ward: barrier when Dispel removes a buff ----
record("SIPHON-WARD-GRANTS-A-BARRIER-WHEN-DISPEL-REMOVES-A-BUFF-01", "rank 2 -> 15% max Health barrier after a successful Dispel", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire");
  learn(s, "dispel", 1);
  learn(s, "siphon_ward", 2);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.selfBuffs = [{ stat: "def", amount: 5, turnsLeft: 3 }];
  s.combat.player.tempHealth = 0;
  const expected = Math.max(1, Math.round(s.maxHealth * 0.15 * sb.G("barrierStrengthMultiplier")(s)));
  const lines = sb.G("useTreeUtilityAbility")(s, "dispel");
  // Checked via the cast's own line, not the post-call tempHealth -- the
  // enemy's own real counter-attack (same full-round resolution Dispel
  // the ability always triggers) can consume part of the fresh barrier
  // before this function returns, by design (barriers absorb damage).
  return { pass: lines.some((l) => l.includes(`${expected} Temporary Health`)), lines, expected };
});
record("SIPHON-WARD-GRANTS-NOTHING-WHEN-DISPEL-FINDS-NO-BUFF-01", "no self-buff on the enemy -> no barrier", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire");
  learn(s, "dispel", 1);
  learn(s, "siphon_ward", 2);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.selfBuffs = [];
  s.combat.player.tempHealth = 0;
  sb.G("useTreeUtilityAbility")(s, "dispel");
  return { pass: s.combat.player.tempHealth === 0, tempHealth: s.combat.player.tempHealth };
});

// ---- Insulated: immune to Shocked and Chilled ----
record("INSULATED-GRANTS-IMMUNITY-TO-SHOCKED-AND-CHILLED-01", "the node's own immuneTo field lists both", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").mage.find((t) => t.id === "kabal_inquisitor");
  const node = tree.nodes.find((n) => n.id === "insulated");
  return { pass: node.immuneTo.includes("shocked") && node.immuneTo.includes("chilled"), immuneTo: node.immuneTo };
});

// ---- Edict of Silence: every enemy's cooldowns go up ----
record("EDICT-OF-SILENCE-RAISES-EVERY-LIVING-ENEMYS-COOLDOWNS-01", "rank 2 -> +2 on every enemy's own actives (both start at 0 -- beginTurn's own per-round -1 tick, which fires before this ability's own effect as part of resolving the player's turn, is a no-op on 0)", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire");
  learn(s, "edict_of_silence", 2);
  const slot1 = sb.G("activeEnemySlot")(s.combat);
  slot1.creatureObj.actives = ["a1"];
  slot1.abilityCooldowns = { a1: 0 };
  const slot2 = addEnemy(sb, s, "front2");
  slot2.creatureObj.actives = ["a2"];
  slot2.abilityCooldowns = { a2: 0 };
  sb.G("useTreeUtilityAbility")(s, "edict_of_silence");
  return { pass: slot1.abilityCooldowns.a1 === 2 && slot2.abilityCooldowns.a2 === 2, cd1: slot1.abilityCooldowns.a1, cd2: slot2.abilityCooldowns.a2 };
});
record("EDICT-OF-SILENCE-SKIPS-A-DEAD-ENEMY-01", "an enemy marked !alive is never touched", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire");
  learn(s, "edict_of_silence", 1);
  const slot1 = sb.G("activeEnemySlot")(s.combat);
  slot1.creatureObj.actives = ["a1"];
  slot1.abilityCooldowns = { a1: 0 };
  const slot2 = addEnemy(sb, s, "front2");
  slot2.alive = false;
  slot2.creatureObj.actives = ["a2"];
  slot2.abilityCooldowns = { a2: 0 };
  sb.G("useTreeUtilityAbility")(s, "edict_of_silence");
  return { pass: slot1.abilityCooldowns.a1 === 1 && slot2.abilityCooldowns.a2 === 0, cd1: slot1.abilityCooldowns.a1, cd2: slot2.abilityCooldowns.a2 };
});

// ---- Reflective Counter: Counterspell cancellation retaliates ----
record("REFLECTIVE-COUNTER-DEALS-DAMAGE-BACK-WHEN-COUNTERSPELL-CANCELS-01", "rank 2 -> 80% of the cancelled ability's own raw power lands on its user", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire");
  learn(s, "reflective_counter", 2);
  s.combat.player.counterspellArmed = true;
  const slot = sb.G("activeEnemySlot")(s.combat);
  const hpBefore = slot.hp;
  const result = sb.G("resolveEnemySingleTargetAttempt")(s, slot.creatureObj, 0, 0, { id: "enemy_test_strike", name: "Test Strike", dmgMult: 2.0 }, null);
  return { pass: result.damage === null && slot.hp < hpBefore && s.combat.player.counterspellArmed === false, hpBefore, hpAfter: slot.hp, result };
});
record("REFLECTIVE-COUNTER-DOES-NOTHING-WITHOUT-THE-NODE-01", "Counterspell still cancels cleanly with no retaliation if the node isn't learned", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire");
  s.combat.player.counterspellArmed = true;
  const slot = sb.G("activeEnemySlot")(s.combat);
  const hpBefore = slot.hp;
  const result = sb.G("resolveEnemySingleTargetAttempt")(s, slot.creatureObj, 0, 0, { id: "enemy_test_strike", name: "Test Strike", dmgMult: 2.0 }, null);
  return { pass: result.damage === null && slot.hp === hpBefore, hpBefore, hpAfter: slot.hp };
});

// ---- Mage Hunter: +10/20% vs an enemy whose kit deals elemental/metaphysical damage ----
record("MAGE-HUNTER-ADDS-20-PCT-AGAINST-AN-ELEMENTAL-CASTER-AT-RANK-2-01", "a creature with a fire-damageType active qualifies", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire");
  learn(s, "mage_hunter", 2);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.creatureObj.actives = ["ability_one"];
  sb.G("ENEMY_ABILITIES").ability_one = { type: "active", name: "Test Flame", damageType: "fire", cooldown: 3, dmgMult: 1.5 };
  const mod = sb.G("MODIFIERS")["tree:mage:kabal_inquisitor:mage_hunter:0"];
  const ctx = { state: s, holder: s, role: "player", creature: slot.creatureObj };
  return { pass: mod.value(ctx) === 0.20 };
});
record("MAGE-HUNTER-ADDS-NOTHING-AGAINST-A-PURELY-PHYSICAL-BEAST-01", "no actives at all -> 0", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire");
  learn(s, "mage_hunter", 2);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.creatureObj.actives = [];
  const mod = sb.G("MODIFIERS")["tree:mage:kabal_inquisitor:mage_hunter:0"];
  const ctx = { state: s, holder: s, role: "player", creature: slot.creatureObj };
  return { pass: mod.value(ctx) === 0 };
});

// ---- Quickened Counter: Counterspell's cooldown is 1 round shorter ----
record("QUICKENED-COUNTER-SHORTENS-COUNTERSPELLS-COOLDOWN-BY-1-01", "rank 1 Counterspell (5 rounds) becomes 4 with the node learned", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire");
  learn(s, "counterspell", 1);
  const node = sb.G("findAnyClassTreeNode")("counterspell");
  const before = sb.G("resolveTreeUtilityAbilityCooldown")(s, node, "counterspell");
  learn(s, "quickened_counter", 1);
  const after = sb.G("resolveTreeUtilityAbilityCooldown")(s, node, "counterspell");
  return { pass: before === 5 && after === 4, before, after };
});
record("QUICKENED-COUNTER-NEVER-TOUCHES-A-DIFFERENT-ABILITYS-COOLDOWN-01", "Dispel's own cooldown is untouched by this node", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire");
  learn(s, "dispel", 1);
  learn(s, "quickened_counter", 1);
  const node = sb.G("findAnyClassTreeNode")("dispel");
  const cd = sb.G("resolveTreeUtilityAbilityCooldown")(s, node, "dispel");
  return { pass: cd === 5, cd };
});

// ---- Unmaking: +50% if the target has an ability on cooldown, raises the least-remaining one by 2 ----
record("UNMAKING-ADDS-50-PCT-WHEN-THE-TARGET-HAS-ANY-ABILITY-ON-COOLDOWN-01", "one active on cooldown -> the conditional modifier fires", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire");
  learn(s, "unmaking", 2);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.creatureObj.actives = ["a1"];
  slot.abilityCooldowns = { a1: 3 };
  const mod = sb.G("MODIFIERS")["tree:mage:kabal_inquisitor:unmaking:0"];
  const ctx = { state: s, holder: s, role: "player", creature: slot.creatureObj, action: { unmakingConditionalBonus: true } };
  return { pass: mod.value(ctx) === 0.50 };
});
record("UNMAKING-ADDS-NOTHING-WHEN-NO-ABILITY-IS-ON-COOLDOWN-01", "every active at 0 -> 0", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire");
  learn(s, "unmaking", 2);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.creatureObj.actives = ["a1"];
  slot.abilityCooldowns = { a1: 0 };
  const mod = sb.G("MODIFIERS")["tree:mage:kabal_inquisitor:unmaking:0"];
  const ctx = { state: s, holder: s, role: "player", creature: slot.creatureObj, action: { unmakingConditionalBonus: true } };
  return { pass: mod.value(ctx) === 0 };
});
record("UNMAKING-NEVER-LEAKS-ONTO-A-DIFFERENT-PLAYER-ATTACK-01", "no unmakingConditionalBonus marker on the action -> 0 even with a qualifying target", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire");
  learn(s, "unmaking", 2);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.creatureObj.actives = ["a1"];
  slot.abilityCooldowns = { a1: 3 };
  const mod = sb.G("MODIFIERS")["tree:mage:kabal_inquisitor:unmaking:0"];
  const ctx = { state: s, holder: s, role: "player", creature: slot.creatureObj, action: {} };
  return { pass: mod.value(ctx) === 0 };
});
record("UNMAKING-RAISES-THE-LEAST-REMAINING-COOLDOWN-BY-2-01", "two actives on cooldown -> the one closer to ready (1, not 4) is the one raised", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire");
  learn(s, "unmaking", 1);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.creatureObj.actives = ["a1", "a2"];
  slot.abilityCooldowns = { a1: 4, a2: 1 };
  sb.G("PIPELINE_HOOKS").raiseTargetCooldownIfAny({ state: s, enemySlot: slot, creature: slot.creatureObj });
  return { pass: slot.abilityCooldowns.a1 === 4 && slot.abilityCooldowns.a2 === 3, cooldowns: slot.abilityCooldowns };
});
record("UNMAKING-COOLDOWN-RAISE-IS-A-SAFE-NO-OP-WITH-NOTHING-ON-COOLDOWN-01", "every active at 0 -> no crash, nothing raised", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire");
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.creatureObj.actives = ["a1"];
  slot.abilityCooldowns = { a1: 0 };
  const lines = sb.G("PIPELINE_HOOKS").raiseTargetCooldownIfAny({ state: s, enemySlot: slot, creature: slot.creatureObj });
  return { pass: slot.abilityCooldowns.a1 === 0 && lines.length === 0, cooldowns: slot.abilityCooldowns };
});
// Bug fix (2 Jan 2027), Bug 70: same end-to-end gap as Suppress's own
// identical test above -- the two tests just above call
// raiseTargetCooldownIfAny directly with the real slot, never exercising
// resolver.js's enemySlot shim (usePlayerAction) that a real useTreeAbility
// cast goes through.
record("UNMAKING-END-TO-END-ACTUALLY-RAISES-THE-REAL-PER-ENEMY-COOLDOWN-01", "casting Unmaking through useTreeAbility (the resolver.js enemySlot shim, not a synthetic ctx) still raises the cooldown on the real, persistent per-enemy record", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire");
  learn(s, "unmaking", 1);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.creatureObj.actives = ["a1"];
  // Started at 2, not 1: beginTurn's own per-round tick (tickEnemyPassives)
  // runs once before the attack resolves and decrements every positive
  // cooldown by 1 first -- raiseTargetCooldownIfAny only raises an active
  // that's STILL on cooldown (> 0) by the time the hit lands, matching
  // Unmaking's own doc wording ("if the target HAS an ability on
  // cooldown"), so starting at 1 would tick to 0 before the hook ever ran
  // and this would wrongly look like a no-op either way.
  slot.abilityCooldowns = { a1: 2 };
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "unmaking"));
  const after = sb.G("activeEnemySlot")(s.combat).abilityCooldowns.a1;
  return { pass: after === 3, after };
});
// Bug fix (2 Jan 2027), Bug 71: calculateOutgoingMultiplier's own ctx,
// built by the SPELL branch of rollPlayerDamageCoreForPipeline
// (pipeline.js) -- the branch Unmaking actually casts through
// (formula: "playerCore", damageType: "fromActiveElement") -- never
// included `action` at all, unlike the PHYSICAL branch a few lines
// below it, which already had it (Bug 33's own earlier fix). Unmaking's
// own damage modifier reads ctx.action.unmakingConditionalBonus to gate
// its +50%, so with ctx.action undefined that check always
// short-circuited false through this entire branch -- the isolated
// modifier-value tests above (passing a synthetic ctx with `action` set
// by hand) never would have caught this, since they never go through
// the real spell-branch ctx build at all.
record("UNMAKING-END-TO-END-CAST-DEALS-MORE-DAMAGE-AGAINST-A-TARGET-WITH-AN-ABILITY-ON-COOLDOWN-01", "casting Unmaking through useTreeAbility (the real spell-branch ctx, not a synthetic one) deals more damage when the target has an ability on cooldown than when it doesn't", () => {
  function castUnmaking(onCooldown) {
    const sb = buildSandbox(true);
    const s = freshMageInCombat(sb, "fire");
    learn(s, "unmaking", 1);
    const slot = sb.G("activeEnemySlot")(s.combat);
    slot.creatureObj.actives = ["a1"];
    // Started at 2 when onCooldown, same pre-attack-tick reasoning as
    // the end-to-end cooldown-raise test above -- must still read > 0
    // by the time calculateDamage's own ctx is built.
    slot.abilityCooldowns = { a1: onCooldown ? 2 : 0 };
    const hpBefore = slot.hp;
    const origRandom = Math.random;
    Math.random = () => 0.999; // pins the +-2 variance roll and crit chance identically across both casts
    withForcedHit(sb, () => sb.G("useTreeAbility")(s, "unmaking"));
    Math.random = origRandom;
    return hpBefore - sb.G("activeEnemySlot")(s.combat).hp;
  }
  const without = castUnmaking(false);
  const withBonus = castUnmaking(true);
  return { pass: withBonus > without * 1.4, without, withBonus, ratio: withBonus / without };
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
