#!/usr/bin/env node
/*
 * FRAGMENTA -- exports the game data the C# engine needs, from js/data to JSON.
 *
 *   node tools/unity/export_data.js           write engine-cs/data/basic_fight.json
 *   node tools/unity/export_data.js --check   exit 1 if that file is out of date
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

const OUT = path.join(__dirname, "..", "..", "engine-cs", "data", "basic_fight.json");
// Every normal creature that can join one of these in a group must be here too.
const CREATURES = [
  "gloomhawk", "stoneback_beetle", "mirrorfish", "cave_scorpion", "ridgeback_boar", "veilwing",
  "vampire_turned", "vampire_lesser", "street_bandit", "hired_blade",
];
const CLASS_IDS = ["warrior", "scout", "apothecary"]; // Mage and Bruise attack with elements, not ported yet

function buildData() {
  const { G } = buildSandbox(true);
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
  const damageTypes = new Set([...abilityIds.map((id) => ENEMY_ABILITIES[id].damageType), ...CREATURES.map((id) => BESTIARY[id].attackType)]);
  damageTypes.delete("inherit"); // "the creature's own attack type"

  const origins = Object.fromEntries(Object.entries(G("ORIGINS")).filter(([, o]) => o.raceKey)
    .map(([id, o]) => [id, { raceKey: o.raceKey, gold: o.gold, inventory: o.inventory, growthMult: o.growthMult || {} }]));
  const races = Object.fromEntries(Object.entries(G("RACES")).map(([id, r]) => [id, without(r, ["tagline"])]));
  const classes = Object.fromEntries(CLASS_IDS.map((id) => {
    const c = G("CLASSES")[id];
    return [id, { name: c.name, growthMult: c.growthMult, secondaryMult: c.secondaryMult, stealthMod: c.stealthMod || 0 }];
  }));

  const tierByRarity = G("ITEM_TIER_BY_SPAWN_RARITY");
  const lootPools = {};
  for (const id of CREATURES) {
    const tier = tierByRarity[BESTIARY[id].spawnRarity];
    lootPools[tier] = G("COMBAT_LOOT_POOL")[tier];
  }
  // Bonuses are a list because the order they print in matters.
  const itemNames = [...new Set([...Object.values(lootPools).flat(), ...Object.values(origins).flatMap((o) => o.inventory)])];
  const items = Object.fromEntries(itemNames.filter((n) => ITEM_DEFS[n]).map((n) => {
    const d = ITEM_DEFS[n];
    return [n, { slot: d.slot, tier: d.tier, bonuses: Object.entries(d.bonuses || {}).map(([stat, amount]) => ({ stat, amount })) }];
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
    races, origins, classes,
    creatures: Object.fromEntries(Object.entries(creatures).map(([id, c]) => [id, without(c, ["native", "tags"])])),
    packmates,
    // chargeOrPounce only matters to one ability-tree node, and nothing reads
    // selfBuffOnKill yet.
    abilities: Object.fromEntries(abilityIds.map((id) => [id, without(ENEMY_ABILITIES[id], ["chargeOrPounce", "selfBuffOnKill"])])),
    // The player's statuses escalate on the first reapply: escalatesAt is for enemies only.
    statuses: Object.fromEntries([...allStatusIds].map((id) => [id, without(G("getStatusEffect")(id), ["v2", "escalatesAt"])])),
    damageFamilies: pick(G("DAMAGE_TYPE_FAMILY"), [...damageTypes]),
    items, lootPools,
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
      backRowMeleePenalty: G("BACK_ROW_MELEE_PENALTY"),
    },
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

const text = JSON.stringify(buildData(), null, 1) + "\n";
if (process.argv.includes("--check")) {
  const same = fs.existsSync(OUT) && fs.readFileSync(OUT, "utf8") === text;
  console.log(same ? "C# data is up to date" : "C# data is OUT OF DATE: run node tools/unity/export_data.js");
  process.exit(same ? 0 : 1);
}
fs.writeFileSync(OUT, text);
console.log(`wrote ${path.relative(process.cwd(), OUT)} (${text.length} bytes)`);
