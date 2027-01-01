#!/usr/bin/env node
/*
 * FRAGMENTA -- exports the game data the C# engine needs, from js/data to JSON.
 *
 *   node tools/unity/export_data.js           write engine-cs/data/
 *   node tools/unity/export_data.js --check   exit 1 if those files are out of date
 *
 * Only what the ported fights read: see engine-cs/README.md. Creatures and
 * abilities are exported with every field they have, except those left out by
 * name below. The C# loader refuses a field it doesn't know, so a new mechanic
 * on an exported creature stops the C# tests with a clear error instead of
 * being ignored.
 */
const fs = require("fs");
const path = require("path");
const { buildSandbox } = require("../sim/sim_common.js");
const { INERT_EFFECTS, companionInertEffects, companionFirstUnportedTier, PORTED_SET_BONUSES, SPELL_SET_BONUSES, TREE_SET_BONUSES, setBonuses, firstUnportedTier } = require("./ported_gear.js");

const DIR = path.join(__dirname, "..", "..", "engine-cs", "data");
// Every normal creature that can join one of these in a group must be here too.
const CREATURES = [
  "gloomhawk", "stoneback_beetle", "mirrorfish", "cave_scorpion", "ridgeback_boar", "veilwing",
  "vampire_turned", "vampire_lesser", "street_bandit", "hired_blade",
];
const CLASS_IDS = ["warrior", "scout", "apothecary", "mage", "bruise"];
// What the player can give an enemy with gear, an element or an ability tree.
const ENEMY_STATUS_IDS = [
  "burning", "bleed", "hamstrung", "shocked", "corrosion", "stagger", "chilled", "frozen", "stunned",
  "sunder_armor_r1", "sunder_armor_r2", "heavy_mastery_sunder",
  "pinned", "slowed", "rooted", "fear", "intimidated", "off_balance", "creeping_dread", "creeping_dread_2",
  "relentless_tracking_r1", "relentless_tracking_r2", "lancer_disarm_r1", "lancer_disarm_r2",
  "venom", "drowsy", "asleep", "disoriented", "obscured", "drenched", "crushed", "unsteady", "arcane_bleed",
];
// Classes whose ability trees are ported.
const TREE_CLASS_IDS = ["warrior", "scout", "apothecary", "mage", "bruise"];
// They call creatures to the player's side, and those aren't ported.
const UNPORTED_TREES = ["summoner", "necromancer"];
// Every field of an ability in a ported tree that the C# has, or that says
// what every ported attack does. Anything else stops the export.
const KNOWN_ATTACK_FIELDS = [
  "name", "actorKinds", "actionType", "targeting", "toHit", "damageType", "formula", "missLine", "flavorLine", "missProvokesRiposte", "onHitEffectsForm", "arenaRiposte",
  "followupForm", "repeatSameTarget", "requiresShield", "atkPctByRank", "splashAtkPctByRank", "splashConditionBelowHealthPct", "defIgnorePctByRank", "onHitChanceEffect",
  "runsLowHealthChecks", "selfDebuffOnCast", "extraHits", "randomSpreadHits", "hitCountByRank", "perHitAtkPctRange", "costsRage", "spendsRage", "addsStashedAtkPctBonus",
  "spendsAllRage", "spendsAllRageForHits", "perHitCritChanceBonus", "staggerAllEnemiesOnCast",
  "critChanceMultiplierByRank", "excludesTargetFromRetaliation", "splashFrontRowOnly", "piercesToColumnBehind", "executeFallback",
  "forcesSpellBranch", "magicPctByRank", "splashMagicPctByRank", "elementChoice", "bomb", "packedPowderSplashEligible", "spendsVolatility", "cleansesAllFriendliesForPurge",
  "appliesRiderChance", "appliesRiderChanceOverrideIfNodeRank", "riderDurationMultiplier", "splashSameRowOnly", "boltCount", "twinElementAttack", "missingHealthMagicPctPerTenth",
  "doublesBelowCasterHpPct", "secondaryAtkPctByRank", "selfBarrierPctOfDamageDealtByRankOfNode",
  "addsWildcastingStrain", "spendsWildcastingStrain", "addsStashedMagicPctBonus", "boltCountRange", "changesRow", "turnsTheTables", "oldMagicRunePctByRank",
  "cannotBeCountered",
  "unmakingConditionalBonus", // Never does anything: see Pipeline.Mage.cs.
  "ignoresCover", // Every ability does, because none has a delivery.
];
const KNOWN_ABILITY_FIELDS = [
  "cooldown", "action", "requiresShield", "requiresRage", "freeAction", "oncePerFight", "taunt", "partyBuff", "selfTimedField", "atkBuffPctByRank", "defBuffPctByRank",
  "incomingDmgIncreasePctByRank", "message", "selfHealthCostThenNextAttackBuff", "oathOfConviction", "titansStride",
  "cooldownByRank", "nextAttackBuff", "dodgeChanceBuffPctByRank", "alsoSetsTrueField", "entersConcealed", "alsoQueuesStaggerOnNextHit", "huntersMark", "coordinatedStrike", "runThemDown",
  "healFriendly", "cleanseFriendly", "buffFriendly", "tempHealthFriendly", "moveStatusToEnemy", "copyStatusesToOtherEnemies", "selfHealthCostThenHealFriendly",
  "infuseElementFriendly", "elementalWardFriendlyChoice", "infuseElementParty", "triggersElementistReactionOnEveryMarked", "waivesActionCostIfLearned",
  "elementalWardFriendly", "dispelEnemy", "tempHealthParty", "counterspellArm", "selfHarmChanceThenNextAttackBuff", "grantsRecurringSelfBarrier", "raiseAllEnemyCooldownsByRank",
  "selfOnly", "inflictOnEnemy", "purloinEnemy", "changesRow", "nextIncomingAttackAccDebuffByRank", "recollectsLastElementalAbility", "recollectsLastThreeElementalAbilities",
  "stepBetween", "unboundStep",
];

// The text comes from functions that take a creature. This name keeps its
// place in the text, and starts with "the" so that no other is added.
const target = "the {target}";
// The same for the elements of a Mage's spells. The verb has the whole phrase for a hit.
const elementStandIns = { "{element}": { name: "{element}", verb: () => "{verb}" }, "{primary}": { name: "{primary}" }, "{secondary}": { name: "{secondary}" } };
const caster = { activeElement: "{element}", primaryElement: "{primary}", secondaryElement: "{secondary}" };

// The ability of one node, with the numbers of each rank. What it does with
// them is written in C#.
function abilityData(node) {
  const a = node.ability, act = a.action || {};
  const unknown = [...Object.keys(a).filter((k) => !KNOWN_ABILITY_FIELDS.includes(k)), ...Object.keys(act).filter((k) => !KNOWN_ATTACK_FIELDS.includes(k))];
  if (unknown.length) throw new Error(`${node.id}: ${unknown.join(", ")} isn't ported`);
  // What an Apothecary does for one person, and for the party or the enemies.
  const friendly = a.healFriendly || a.cleanseFriendly || a.buffFriendly || a.tempHealthFriendly || a.infuseElementFriendly || a.elementalWardFriendlyChoice;
  // JAVASCRIPT BUG, copied: Bitter Cure and Transfusion can't be used on a companion, although
  // their code allows for one (`matchTreeAbilityVerb`, `useTreeUtilityAbility`).
  const other = friendly || a.moveStatusToEnemy || a.selfHealthCostThenHealFriendly || a.infuseElementParty || a.copyStatusesToOtherEnemies || a.triggersElementistReactionOnEveryMarked || {};
  // Each element with the status it gives, if any. Its damage always has the same name.
  const elements = (c) => c && Object.fromEntries((Array.isArray(c.vocabulary) ? c.vocabulary.map((e) => [e, null]) : Object.entries(c.vocabulary)).map(([e, v]) => {
    if (v && v.damageType && v.damageType !== e) throw new Error(`${node.id}: ${e} does ${v.damageType} damage`);
    return [e, v && v.statusId ? v.statusId : v];
  }));
  const choice = act.elementChoice || other.elementChoice;
  const magic = act.twinElementAttack ? act.twinElementAttack.magicPctByRank : act.magicPctByRank, ward = a.elementalWardFriendly || {}, rider = act.appliesRiderChanceOverrideIfNodeRank;
  if (rider && rider.chance !== 1) throw new Error(`${node.id}: a better chance that isn't certain isn't ported`);
  if ((act.boltCount || act.boltCountRange) && act.splashMagicPctByRank.join() !== act.magicPctByRank.join()) throw new Error(`${node.id}: bolts that differ aren't ported`);
  if (act.forcesSpellBranch && !act.magicPctByRank) throw new Error(`${node.id}: a spell without magicPctByRank isn't ported`);
  const rounds = a.buffFriendly || a.infuseElementFriendly || a.elementalWardFriendlyChoice || a.infuseElementParty || a.taunt || a.partyBuff || a.selfTimedField || a.titansStride || a.runThemDown || a.inflictOnEnemy || {};
  const present = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null));
  const hit = act.onHitChanceEffect || {}, onCast = act.selfDebuffOnCast || {};
  if (onCast.key && !["incomingDmgIncreasePct", "dodgeChanceBuff"].includes(onCast.key)) throw new Error(`${node.id}: ${onCast.key} isn't ported`);
  const perRank = Array(node.maxRank).fill(0);
  return present({
    cooldown: a.cooldown, cooldowns: a.cooldownByRank, needsShield: a.requiresShield || act.requiresShield, needsRage: a.requiresRage, freeAction: a.freeAction, oncePerFight: a.oncePerFight,
    turns: rounds.turns, turnsByRank: rounds.turnsByRank, bonusTurnsFrom: rounds.bonusTurnsFromNode && rounds.bonusTurnsFromNode.node,
    tauntsAll: a.taunt && a.taunt.scopeByRank.map((scope) => scope === "all"),
    onFriend: (friendly && !a.selfOnly) ? true : null, tonic: rounds.tonic, secondDose: rounds.secondTargetIfNodeRank && rounds.secondTargetIfNodeRank.minRank,
    selfSpeed: rounds.selfOnlyExtra && rounds.selfOnlyExtra.amountByRank, alsoDefense: rounds.secondary && rounds.secondary.selfPctByRank, freeOnceWith: a.waivesActionCostIfLearned,
    elements: a.action ? null : elements(choice), defaultElement: a.action || !choice ? null : choice.default,
    self: other.pctByRank || other.healPctByRank || other.amountByRank || other.countByRank || other.durationScaleByRank || a.raiseAllEnemyCooldownsByRank || rounds.selfPctByRank || rounds.maxHealthPctByRank || a.atkBuffPctByRank || a.defBuffPctByRank || (a.selfHealthCostThenNextAttackBuff || a.selfHarmChanceThenNextAttackBuff || a.nextAttackBuff || a.coordinatedStrike || {}).pctByRank
      || a.dodgeChanceBuffPctByRank || (a.entersConcealed || {}).chancePctByRank || a.nextIncomingAttackAccDebuffByRank || (a.recollectsLastElementalAbility || {}).pctByRank
      || (a.recollectsLastThreeElementalAbilities && [a.recollectsLastThreeElementalAbilities.pct]),
    healthCost: (a.selfHealthCostThenNextAttackBuff || a.selfHarmChanceThenNextAttackBuff || {}).costPct || other.costPct || rounds.selfDrainMaxHpPctPerTurn,
    chance: (a.selfHarmChanceThenNextAttackBuff || {}).chancePct, ward: ward.pctByRank, barrier: (a.tempHealthParty || a.grantsRecurringSelfBarrier || {}).pctByRank,
    allies: rounds.allyPctByRank, takesMore: (a.incomingDmgIncreasePctByRank || [])[0],
    attack: a.action && present({
      name: act.name, missLine: act.missLine && act.missLine(null, { name: target })[0], neverMisses: act.toHit === "none" || null, hitLine: act.flavorLine(caster, { name: target })[0],
      damageType: ["inherit", "fromElementChoice", "fromActiveElement", "fromLastTurnedAbility"].includes(act.damageType) ? null : act.damageType, magic,
      twin: act.twinElementAttack ? true : null, bolts: act.boltCount, boltRange: act.boltCountRange, ofElement: act.damageType === "fromActiveElement" ? true : null, strain: act.addsWildcastingStrain, spendsStrain: act.spendsWildcastingStrain, changesRow: act.changesRow, uncounterable: act.cannotBeCountered,
      turned: act.turnsTheTables && act.turnsTheTables.magicPctByRank, rune: act.oldMagicRunePctByRank, magicPerMissingTenth: act.missingHealthMagicPctPerTenth, doublesBelowHealth: act.doublesBelowCasterHpPct, attackToo: act.secondaryAtkPctByRank,
      elementHits: act.appliesRiderChance, elementHitsSurely: rider && { node: rider.node, rank: rider.minRank }, elementTurns: act.riderDurationMultiplier, shieldFrom: act.selfBarrierPctOfDamageDealtByRankOfNode && act.selfBarrierPctOfDamageDealtByRankOfNode.pctByRank,
      elements: elements(choice), defaultElement: choice && choice.default, bomb: act.bomb, packedPowder: act.packedPowderSplashEligible, spendsVolatility: act.spendsVolatility, purges: act.cleansesAllFriendliesForPurge, damage: act.atkPctByRank, damageRange: act.perHitAtkPctRange, ignoresDefense: act.defIgnorePctByRank,
      others: act.splashAtkPctByRank || act.splashMagicPctByRank, hitsOthers: act.targeting === "packSplash" || act.piercesToColumnBehind || null, othersInFront: act.splashFrontRowOnly, othersInRow: act.splashSameRowOnly, othersBehind: act.piercesToColumnBehind, othersBelowHealth: act.splashConditionBelowHealthPct,
      followUp: act.extraHits && act.extraHits[0].atkPctByRank, followUps: act.extraHits && act.extraHits.length, spread: act.randomSpreadHits && act.randomSpreadHits.countByRank, spreadDamage: act.randomSpreadHits && act.randomSpreadHits.atkPct,
      hits: act.hitCountByRank,
      statuses: hit.statusIdByRank || (hit.statusId && perRank.map(() => hit.statusId)), alsoStatus: hit.extraStatusId, alsoStatusRank: hit.extraStatusIdMinRank, alsoStatusTurns: hit.extraStatusTurnsByRank, statusTurns: hit.turnsByRank || (hit.turns && [hit.turns, hit.turns]),
      special: hit.hookName && hit.hookName !== "inflictStatusOnHit" ? hit.hookName : null,
      takesMore: onCast.key === "incomingDmgIncreasePct" ? onCast.amount : null, dodge: onCast.key === "dodgeChanceBuff" ? onCast.amountByRank[0] : null, holdsTheLine: act.runsLowHealthChecks,
      spendsRage: act.spendsRage, rageCost: act.costsRage, damagePerRage: act.spendsAllRage && act.spendsAllRage.pctPerPointByRank, leastRage: act.spendsAllRage && act.spendsAllRage.minimum,
      ragePerHit: act.spendsAllRageForHits && act.spendsAllRageForHits.hitsPerPoints, critChance: act.perHitCritChanceBonus, critMultiplier: (act.critChanceMultiplierByRank || [])[0],
      decoys: act.excludesTargetFromRetaliation, executesBelow: act.executeFallback && act.executeFallback.thresholdPctByRank,
      staggersAll: act.staggerAllEnemiesOnCast && act.staggerAllEnemiesOnCast.turns,
    }),
  });
}

function statBonus({ id, flatStatBonusByRank: { stat, amountByRank } }) {
  if (!["magic", "speed"].includes(stat)) throw new Error(`${id}: more ${stat} isn't ported`);
  return { [`${stat}Bonus`]: amountByRank };
}

function buildData(G) {
  const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, obj[k]]));
  // Text the C# engine never shows or reads.
  const without = (obj, keys) => Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k)));

  const BESTIARY = G("BESTIARY"), ENEMY_ABILITIES = G("ENEMY_ABILITIES"), ITEM_DEFS = G("ITEM_DEFS");
  const creatures = pick(BESTIARY, CREATURES);
  const abilityIds = [...new Set(CREATURES.flatMap((id) => BESTIARY[id].actives || []))];
  const statusIds = [...new Set(abilityIds.map((id) => ENEMY_ABILITIES[id].inflict && ENEMY_ABILITIES[id].inflict.status).filter(Boolean))];
  // A status can turn into another one, such as Drowsy into Asleep. A Set
  // also visits what is added while it is being read.
  const allStatusIds = new Set(statusIds);
  for (const id of allStatusIds) { const next = G("getStatusEffect")(id).escalatesTo; if (next) allStatusIds.add(next); }

  // Who can join each creature's group, in the order the game picks from.
  // Elites and bosses never join a normal creature's group.
  const packmates = {};
  for (const id of CREATURES) {
    if (BESTIARY[id].dangerClass !== "normal") throw new Error(`${id}: only normal creatures are ported`);
    if ((BESTIARY[id].spawnGroup || "solitary") === "solitary") continue;
    packmates[id] = G("poolmatesFor")(BESTIARY[id]).filter((other) => BESTIARY[other].dangerClass === "normal");
    const missing = packmates[id].filter((other) => !CREATURES.includes(other));
    if (missing.length) throw new Error(`${id} can now appear with ${missing.join(", ")}: add to CREATURES`);
  }
  const elements = Object.fromEntries(Object.entries(G("ELEMENTS")).map(([id, e]) => {
    const a = G("ELEMENT_ABILITIES")[id], { missLine, extraElementMultiplier } = a.action;
    return [id, {
      name: e.name, damageType: G("elementKeyToDamageType")(id), weakTo: G("ATTUNEMENT_TAG_PAIRS")[id].weak, verb: e.verb(target), deathLine: G("deathFlavorLine")({ name: target }, id),
      ability: a.name, knowledgeRequired: a.knowledgeReq, cooldown: a.cooldown, damageMult: extraElementMultiplier || 1,
      ...(missLine ? { missLine: missLine(null, { name: target })[0] } : {}),
    }];
  }));
  const enemyStatuses = Object.fromEntries(ENEMY_STATUS_IDS.map((id) => {
    const s = G("getStatusEffect")(id);
    return [id, {
      id, name: s.name, ...(s.damageType ? { damageType: s.damageType } : {}), turns: s.turns, maxStacks: s.stackable ? s.maxStacks : 1,
      debuff: s.debuff || {},
      ...(s.escalatesTo ? { escalatesTo: s.escalatesTo } : {}),
      ...(s.consumedByAction ? { skipsTurn: true } : {}),
    }];
  }));
  Object.assign(G("ELEMENTS"), elementStandIns);
  const trees = Object.fromEntries(TREE_CLASS_IDS.map((classId) => [classId, G("getClassTrees")(classId).filter((tree) => tree.kind === "secret" || !UNPORTED_TREES.includes(tree.id)).map((tree) => ({
    id: tree.id, name: tree.name, kind: tree.kind, ...(tree.kind === "advanced" ? pick(tree.unlock, ["storyFlag", "baseTrees", "basePoints"]) : {}),
    tierPoints: { ...G("TREE_TIER_GATES"), ...tree.tierGates },
    ...(tree.attunementAtTier ? { attunement: { ...tree.attunementAtTier, name: G("elementDisplayName")(tree.attunementAtTier.element), weakTo: G("ATTUNEMENT_TAG_PAIRS")[tree.attunementAtTier.element].weak } } : {}),
    // A secret one is listed before it is found, so it is here without anything to learn.
    nodes: (UNPORTED_TREES.includes(tree.id) ? [] : tree.nodes).map((n) => ({
      ...pick(n, ["id", "name", "tier", "maxRank"]),
      ...Object.fromEntries(["prereq", "fork", "crossTreePrereq", "exclusiveWith", "maxHealthPctBonus"].filter((k) => n[k]).map((k) => [k, n[k]])),
      ...(n.flatStatBonusByRank ? statBonus(n) : {}), ...(n.immuneTo ? { immuneTo: n.immuneTo } : {}), ...(n.ability ? { ability: abilityData(n) } : {}),
    })),
  }))]));
  for (const id of Object.keys(elementStandIns)) delete G("ELEMENTS")[id];
  const damageTypes = new Set([...Object.values(trees).flat().flatMap((t) => t.attunement ? [t.attunement.element] : []), ...abilityIds.map((id) => ENEMY_ABILITIES[id].damageType), ...CREATURES.map((id) => BESTIARY[id].attackType), ...Object.values(elements).map((e) => e.damageType)]);
  damageTypes.delete("inherit"); // "the creature's own attack type"

  const origins = Object.fromEntries(Object.entries(G("ORIGINS")).filter(([, o]) => o.raceKey)
    .map(([id, o]) => [id, { raceKey: o.raceKey, gold: o.gold, inventory: o.inventory, growthMult: o.growthMult || {} }]));
  const races = Object.fromEntries(Object.entries(G("RACES")).map(([id, r]) => [id, without(r, ["tagline"])]));
  const classes = Object.fromEntries(CLASS_IDS.map((id) => {
    const c = G("CLASSES")[id];
    return [id, { name: c.name, growthMult: c.growthMult, secondaryMult: c.secondaryMult, isMage: c.isMage, stealthMod: c.stealthMod || 0 }];
  }));

  const tierByRarity = G("ITEM_TIER_BY_SPAWN_RARITY");
  const lootPools = {};
  for (const id of CREATURES) {
    const tier = tierByRarity[BESTIARY[id].spawnRarity];
    lootPools[tier] = G("COMBAT_LOOT_POOL")[tier];
  }
  // Bonuses are a list because the order they print in matters.
  const items = Object.fromEntries(Object.entries(ITEM_DEFS).map(([name, d]) => [name, {
    ...without(d, ["source", "region", "dismantle", "useEffect", "revives", "teachesRecipe", "teachesSchematic", "respecToken"]),
    bonuses: Object.entries(d.bonuses || {}).map(([stat, amount]) => ({ stat, amount })),
    ...(d.useEffect && d.useEffect.type === "rallyFromDowned" ? { rallyPct: d.useEffect.pct } : {}),
  }]));
  // Some starting belongings have no definition. The game guesses their slot from the name.
  const undefinedItemSlots = Object.fromEntries(Object.values(origins).flatMap((o) => o.inventory)
    .filter((n) => !ITEM_DEFS[n] && G("inferEquipSlot")(n)).map((n) => [n, G("inferEquipSlot")(n)]));
  const sets = Object.fromEntries(Object.entries(G("SETS")).map(([name, set]) => {
    const stop = firstUnportedTier(set);
    const tiers = Object.entries(set.bonuses).filter(([tier]) => stop == null || Number(tier) < stop);
    const specials = Object.fromEntries(tiers.flatMap(([tier, b]) => setBonuses(b).filter((id) => [...PORTED_SET_BONUSES, ...SPELL_SET_BONUSES, ...TREE_SET_BONUSES].includes(id)).map((id) => [id, Number(tier)])));
    return [name, { bonuses: Object.fromEntries(tiers.map(([tier, b]) => [tier, b.bonuses || {}])), specials, firstUnportedTier: stop, companionFirstUnportedTier: companionFirstUnportedTier(set) }];
  }));

  // Every companion the player can recruit. The data keeps functions for text
  // in the abilities; JSON leaves those out and the C# has them.
  const mods = (d) => Object.fromEntries(["atk", "def", "health", "magic", "knowledge", "speed", "accuracy", "agility"].map((s) => [s, d[`${s}Mod`] || 0]));
  const companions = Object.fromEntries(Object.entries(G("ALLY_DEFS")).filter(([id]) => !id.startsWith("__")).map(([id, d]) => {
    const kit = d.abilityKit;
    return [id, {
      name: d.name, mods: mods(d), growth: d.growth || {}, resolve: G("fadingResolveFor")(d.allyType), fadingTargetWeight: G("fadingTargetWeightFor")(d.allyType),
      startingEquipment: d.startingEquipment || {},
      kit: kit ? {
        // Left out: what only the quest reward uses, and what nothing in js/ reads.
        actives: kit.actives.map((a) => without(a, ["ascendedDefIgnoreBonus", "ascendedEmpoweredStrikeBonus", "targeting", "cleanse", "ultimateDefPct", "cdrOnHit", "halvesVulnerabilityDamage"])),
        passives: kit.passives.map((p) => without(p, ["trigger", "cleanseOne", "oncePerCombat", "atkBonusPct", "cleanseSelfAndLowestAlly", "allyDmgReductionPct", "allyBuffTurns"])),
        vulnerability: kit.vulnerability,
      } : null,
    }];
  }));

  return {
    player: {
      base: {
        atk: G("BASE_ATK"), def: G("BASE_DEF"), health: G("BASE_HEALTH"), magic: G("BASE_MAGIC"), knowledge: G("BASE_KNOWLEDGE"),
        speed: G("BASE_SPEED"), accuracy: G("BASE_ACCURACY"), agility: G("BASE_AGILITY"),
      },
      growthBase: G("PLAYER_GROWTH_BASE"),
      secondaryGrowthRate: G("PLAYER_SECONDARY_GROWTH_RATE"),
      statScale: G("PLAYER_STAT_SCALE"),
      levelCap: G("LEVEL_CAP"),
      fatigueTiers: G("FATIGUE_TIERS"),
    },
    races, origins, classes, companions,
    injuries: {
      minorPenalty: G("INJURY_MINOR_PENALTY"), severePenalty: G("INJURY_SEVERE_PENALTY"), maxSlots: G("INJURY_MAX_SLOTS"), maxLoad: G("INJURY_MAX_LOAD"),
      slots: Object.fromEntries(Object.entries(G("INJURY_SLOT_DEFS")).map(([id, d]) => [id, pick(d, ["name", "stat"])])),
      slotsByDamageType: Object.fromEntries(Object.entries(G("DAMAGE_TYPE_TO_INJURY_GROUP_V2")).map(([type, group]) => [type, G("INJURY_GROUPS_V2")[group].slots])),
    },
    creatures: Object.fromEntries(Object.entries(creatures).map(([id, c]) => [id, without(c, ["native", "tags"])])),
    packmates,
    // Nothing reads selfBuffOnKill yet.
    abilities: Object.fromEntries(abilityIds.map((id) => [id, without(ENEMY_ABILITIES[id], ["selfBuffOnKill"])])),
    // The player's statuses escalate on the first reapply: escalatesAt is for enemies only.
    statuses: Object.fromEntries([...allStatusIds].map((id) => [id, without(G("getStatusEffect")(id), ["v2", "escalatesAt"])])),
    elements, enemyStatuses, trees,
    damageTagMultipliers: G("DAMAGE_TAG_MULTIPLIER"),
    spellPowerDivisor: G("SPELL_POWER_DIVISOR"),
    // Berserker's attacks are just "physical", which isn't a type of its own.
    damageFamilies: { ...pick(G("DAMAGE_TYPE_FAMILY"), [...damageTypes]), physical: G("damageFamily")("physical") },
    items, lootPools, undefinedItemSlots, sets,
    inertEffects: INERT_EFFECTS,
    companionInertEffects: companionInertEffects(Object.keys(G("EFFECT_DEFS"))),
    // Rewards from Hadrian's quest. Whatever they do is written into his fighting code by name.
    companionUnportedItems: [...Object.values(G("HADRIAN_ASCENSION_MAP")), "The Roll of the Ferratum", "Astra Sa'Lahru's Broken Crest"],
    equipSlots: G("EQUIP_SLOTS").map((id) => ({ id, label: G("EQUIP_SLOT_LABELS")[id], capacity: G("EQUIP_SLOT_CAPACITY")[id] })),
    twoHandedCategories: G("TWO_HANDED_WEAPON_CATEGORIES"), offhandWeaponCategories: G("OFFHAND_WEAPON_CATEGORIES"),
    itemTierNames: G("ITEM_RARITY_NAMES"),
    itemTierBySpawnRarity: tierByRarity,
    statLabels: G("STAT_LABELS"),
    dangerClassMultipliers: G("DANGER_CLASSES"),
    spawnRarityRanks: G("SPAWN_RARITY_RANK"),
    spawnRarityUnlockLevels: G("SPAWN_RARITY_UNLOCK_LEVEL"),
    encounters: {
      groupSizeCaps: G("GROUP_SIZE_CAP_BY_LEVEL"),
      normalFill: G("ENCOUNTER_FILL").normal, lightFill: G("ENCOUNTER_FILL").light, lightChance: G("ENCOUNTER_FILL").lightChance,
    },
    formation: {
      coverAccuracyBonus: G("COVER_ACCURACY_BONUS"),
      coverDamageReduction: Math.min(G("MOD_BUCKET_CAPS").incomingMitigation, G("COVER_INCOMING_MITIGATION")),
      backRowMeleePenalty: G("BACK_ROW_MELEE_PENALTY"),
      playerTargetShareWeight: G("PLAYER_TARGET_SHARE_WEIGHT"), playerTargetShareFloor: G("PLAYER_TARGET_SHARE_FLOOR"),
      targetPositionFactors: G("ENEMY_TARGET_POSITION_FACTORS"),
    },
    damageBonusCaps: pick(G("MOD_BUCKET_CAPS"), ["conditional", "stacking", "burst", "incomingMitigation"]),
    // For the enemies the calculator doesn't cover yet.
    handWrittenStats: {
      archetypes: G("ARCHETYPES"), growthPerLevel: G("CREATURE_GROWTH_SCALE"), secondaryGrowthPerLevel: G("SECONDARY_STAT_GROWTH_PER_LEVEL"),
    },
    noHigherEnemiesThroughLevel: G("NO_HIGHER_ENEMIES_THROUGH_LEVEL"),
    dayparts: Object.entries(G("DAYPARTS")).map(([id, r]) => ({ id, start: r.start, end: r.end, line: G("DAYPART_TRANSITION_LINES")[id] })),
    calculator: {
      playerLevelCap: G("CALC_PLAYER_LEVEL_CAP"), enemyLevelCap: G("CALC_ENEMY_LEVEL_CAP"),
      chart: G("CALC_CHART"), sharedGrowth: G("CALC_SHARED_GROWTH"),
      abilityAllowance: G("CALC_ABILITY_ALLOWANCE"), magicFromDefense: G("CALC_MAGIC_FROM_DEFENSE"),
      solitaryShare: G("CALC_SOLITARY_SHARE"), solitaryAttackLimit: G("CALC_SOLITARY_ATTACK_LIMIT"),
      // JSON has no Infinity: the last row's null means "every higher level".
      normalPointsByLevel: G("CALC_NORMAL_POINTS_BY_LEVEL"),
      threatScale: G("CALC_THREAT_SCALE"), speedValue: G("CALC_SPEED_VALUE"),
      typicalPlayer: G("CALC_TYPICAL_PLAYER"),
      abilityPrices: G("CALC_ABILITY_PRICES"),
      accuracyBonusPrice: G("CALC_ACCURACY_BONUS_PRICE"), accuracyBonusPriceMax: G("CALC_ACCURACY_BONUS_PRICE_MAX"),
      extraAbilityShare: G("CALC_EXTRA_ABILITY_SHARE"), heavyHitTestedMax: G("CALC_HEAVY_HIT_TESTED_MAX"),
    },
  };
}

const { items, ...rest } = buildData(buildSandbox(true).G);
const files = {
  "basic_fight.json": JSON.stringify(rest, null, 1) + "\n",
  // One item per line, so that a change to one is easy to see.
  "items.json": `{"items":{\n${Object.entries(items).map(([n, d]) => `${JSON.stringify(n)}:${JSON.stringify(d)}`).join(",\n")}\n}}\n`,
};
let stale = 0;
for (const [name, text] of Object.entries(files)) {
  const file = path.join(DIR, name);
  if (!process.argv.includes("--check")) { fs.writeFileSync(file, text); console.log(`wrote ${name} (${text.length} bytes)`); continue; }
  if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== text) { stale++; console.log(`OUT OF DATE: ${name}`); }
}
if (stale) { console.log("Run node tools/unity/export_data.js"); process.exitCode = 1; }
else if (process.argv.includes("--check")) console.log("C# data is up to date");
