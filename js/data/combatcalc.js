/*
 * FRAGMENTA -- combat calculator (combat design plan, 28 Dec 2026, step 1).
 *
 * Turns an enemy's labels (level, danger class, archetype, abilities, gear)
 * into finished stats and a price, and does the same for companions.
 *
 * Step 2 (28 Dec 2026): fights are built from these points and prices
 * (creaturetags.js rollEncounterGroup). An enemy only gets its STATS from
 * here if its bestiary entry has a `chart` field (step 3 is adding them).
 * Every number is a starting value from the plan unless a comment says so.
 */

const CALC_PLAYER_LEVEL_CAP = 25;
const CALC_ENEMY_LEVEL_CAP = 30;
const CALC_STAT_KEYS = ["health", "attack", "defense", "magic", "accuracy", "agility", "speed"];

// Level 1 stats, and what each level after the first adds.
const CALC_CHART = {
  tank: { base: { health: 41, attack: 20, defense: 15, accuracy: 7, agility: 2, speed: 2 }, growth: { health: 4.9, attack: 2.0, defense: 0.8 } },
  bruiser: { base: { health: 30, attack: 23, defense: 10, accuracy: 7, agility: 4, speed: 4 }, growth: { health: 3.6, attack: 2.5, defense: 0.6 } },
  skirmisher: { base: { health: 19, attack: 21, defense: 9, accuracy: 7, agility: 8, speed: 8 }, growth: { health: 2.3, attack: 2.3, defense: 0.5 } },
  assassin: { base: { health: 12, attack: 27, defense: 7, accuracy: 9, agility: 7, speed: 9 }, growth: { health: 1.5, attack: 2.5, defense: 0.4 } },
  artillery: { base: { health: 14, attack: 30, defense: 7, accuracy: 10, agility: 4, speed: 3 }, growth: { health: 1.8, attack: 2.7, defense: 0.4 } },
  controller: { base: { health: 24, attack: 24, defense: 10, accuracy: 7, agility: 5, speed: 5 }, growth: { health: 2.8, attack: 2.3, defense: 0.6 } },
};
const CALC_SHARED_GROWTH = { accuracy: 0.45, agility: 0.4, speed: 0.4 };
const CALC_ARCHETYPES = Object.keys(CALC_CHART);

// Lowers Health, Attack and Defense to make room for one ordinary ability,
// so an enemy that has one still costs about 20.
const CALC_ABILITY_ALLOWANCE = 0.93;

// Non-casters: Magic is only their defense against magic.
const CALC_MAGIC_FROM_DEFENSE = 0.6;
// Spellcasters: Magic starts at the Attack value and grows at 75% of its rate.
const CALC_CASTER_MAGIC_GROWTH = 0.75;
const CALC_CASTER_ATTACK_SHARE = 0.5;

// Elites and up keep only 40% of the difference between archetypes.
const CALC_BIG_ENEMY_SPREAD = 0.4;
// `alone` Health is only a starting point: calcEnemy resizes it.
const CALC_DANGER = {
  normal: { health: 1, attack: 1, points: 1, actives: [1, 2] },
  elite: { health: 3.3, attack: 1.3, points: 1.2, aloneShare: 0.95, actives: [2, 3] },
  boss: { health: 7, attack: 1.5, points: 1.4, aloneShare: 0.87, actives: [3, 4] },
  world_boss: { health: 25, attack: 1.7, points: 1.6, aloneShare: 0.85, actives: [4, 5] },
};

const CALC_TWEAK_LIMIT = 0.2;
const CALC_LONE_HEALTH_FROM = 16;
const CALC_LONE_HEALTH_GROWTH = 0.01;
// Lone elites are eased while the player's party is still small.
const CALC_LONE_SMALL_PARTY = { maxLevel: 9, share: 0.84 };

// A normal enemy that always fights alone is strengthened until it costs
// this share of the fight's points. Attack rises first, up to the limit;
// Health covers the rest. It is never weakened.
const CALC_SOLITARY_SHARE = 0.65;
const CALC_SOLITARY_ATTACK_LIMIT = 1.3;

// Points for a full fight, by the PLAYER's level. Normal fights have their
// own table, raised from level 6 on 30 Dec 2026 so full groups turn up more.
// Elites and bigger were already hard enough, so they stay on the old one
// (times CALC_DANGER's `points`).
const CALC_NORMAL_POINTS_BY_LEVEL = [
  { maxLevel: 1, points: 13 }, { maxLevel: 2, points: 15 }, { maxLevel: 3, points: 17 },
  { maxLevel: 4, points: 24 }, { maxLevel: 5, points: 35 }, { maxLevel: 6, points: 45 },
  { maxLevel: 9, points: 60 }, { maxLevel: 10, points: 80 }, { maxLevel: 11, points: 85 }, { maxLevel: 13, points: 90 },
  { maxLevel: 15, points: 100 },
  { maxLevel: Infinity, points: 110 },
];
const CALC_BIG_POINTS_BY_LEVEL = [
  { maxLevel: 1, points: 13 }, { maxLevel: 2, points: 15 }, { maxLevel: 3, points: 17 },
  { maxLevel: 4, points: 24 }, { maxLevel: 5, points: 35 }, { maxLevel: 6, points: 40 },
  { maxLevel: 9, points: 55 }, { maxLevel: 10, points: 70 }, { maxLevel: 11, points: 75 }, { maxLevel: 13, points: 85 },
  { maxLevel: 15, points: 95 },
  { maxLevel: Infinity, points: 100 },
];

const CALC_THREAT_SCALE = 23.8;
const CALC_SPEED_VALUE = 0.035;

// The typical player: the average of the Warrior (Onslaught) and Scout
// (Lancer) in ordinary gear, frozen on 28 Dec 2026 at commit 61feeee. It is
// a fixed table on purpose, so changing a class never reprices enemies.
// Columns: health, attack, defense, magic, accuracy, agility, speed.
const CALC_TYPICAL_PLAYER = [
  [52, 28, 18, 20, 7, 5, 5], // 1
  [54, 29, 18, 20, 7, 5, 5], // 2
  [56, 30, 20, 20, 8, 6, 6], // 3
  [58, 31, 20, 20, 8, 6, 6], // 4
  [60, 32, 21, 20, 9, 7, 6.5], // 5
  [70, 35, 33, 19, 10, 7, 7], // 6
  [72, 35, 35, 19, 10, 7, 7.5], // 7
  [73, 37, 35, 20, 11, 8, 8], // 8
  [75, 38, 36, 20, 11, 8, 8.5], // 9
  [78, 39, 37, 20, 12, 9, 8.5], // 10
  [80, 40, 37, 20, 12, 9, 9.5], // 11
  [89, 54, 36, 22, 11, 10, 9.5], // 12
  [91, 56, 36, 22, 12, 11, 10], // 13
  [93, 56, 38, 23, 12, 11, 10.5], // 14
  [95, 58, 38, 23, 13, 12, 11], // 15
  [97, 59, 39, 23, 13, 12, 11], // 16
  [99, 59, 39, 23, 13, 12, 12], // 17
  [85, 55, 66, 33, 15, 12, 12], // 18
  [87, 55, 67, 33, 15, 12, 12.5], // 19
  [89, 57, 69, 34, 16, 13, 13], // 20
  [90, 57, 72.5, 34, 16, 13, 13.5], // 21
  [93, 58, 74.5, 35, 16, 13, 14], // 22
  [95, 60, 75.5, 35, 17, 14, 14.5], // 23
  [97, 60, 75.5, 35, 17, 14, 14.5], // 24
  [98, 62, 77.5, 35, 18, 15, 15.5], // 25
];

// The standard companion in ordinary gear, frozen the same day. It equals
// Kessa's Health, Attack and Defense, but is NOT read from her: she can
// change without moving the standard.
// Columns: health, attack, defense, accuracy, agility, speed.
const CALC_STANDARD_COMPANION = [
  [56, 32, 18, 7, 6, 6], // 1
  [60, 34, 18, 7, 6, 6], // 2
  [64, 34, 20, 8, 7, 6], // 3
  [70, 36, 20, 8, 7, 7], // 4
  [74, 38, 22, 8, 7, 7], // 5
  [86, 42, 34, 10, 7, 7], // 6
  [90, 42, 34, 10, 8, 7], // 7
  [94, 44, 36, 10, 8, 7], // 8
  [100, 46, 36, 10, 8, 8], // 9
  [104, 46, 38, 11, 8, 8], // 10
  [108, 48, 38, 11, 9, 8], // 11
  [116, 64, 36, 10, 10, 8], // 12
  [120, 64, 38, 11, 10, 8], // 13
  [126, 66, 38, 11, 10, 9], // 14
  [130, 68, 40, 11, 11, 9], // 15
  [134, 70, 40, 12, 11, 9], // 16
  [138, 70, 40, 12, 11, 9], // 17
  [130, 66, 68, 13, 10, 9], // 18
  [136, 68, 68, 13, 11, 10], // 19
  [140, 68, 70, 14, 11, 10], // 20
  [144, 70, 70, 14, 11, 10], // 21
  [148, 72, 70, 14, 11, 10], // 22
  [152, 72, 72, 15, 12, 10], // 23
  [158, 74, 72, 15, 12, 11], // 24
  [162, 76, 74, 15, 12, 11], // 25
];

// Companion specialists. Attack is worked out so total strength matches the
// standard. Health and Defense shares come from the plan's level 10 examples.
const CALC_COMPANION_SPREADS = {
  allrounder: { health: 1, defense: 1 },
  tank: { health: 1.4, defense: 1.5 },
  striker: { health: 0.7, defense: 0.71 },
};

// What an ability adds to the price of the enemy that has it.
const CALC_ABILITY_PRICES = { basic: 0, utility: 0, heavy: 0.2, afflicting: 0.2, area: 0.5 };
// An attack's own Accuracy bonus costs 2% a point, up to 20%, on top of its
// group price (Tyler, 29 Dec 2026): +10 measured the same as a heavy hit.
const CALC_ACCURACY_BONUS_PRICE = 0.02;
const CALC_ACCURACY_BONUS_PRICE_MAX = 0.2;
// An enemy uses one ability a turn, so only its best one counts in full.
const CALC_EXTRA_ABILITY_SHARE = 0.25;
// The strongest heavy hit the review tested was 1.6x. Anything past this is
// reported as unpriced instead of quietly costing the same.
const CALC_HEAVY_HIT_TESTED_MAX = 1.8;
const CALC_UNTESTED_ABILITY_FIELDS = ["summon", "healOnHitPct", "healSelfPct", "selfHealPct", "executeBelowPct", "grantsPreparedState"];

function calcClampLevel(level, cap) {
  return Math.max(1, Math.min(cap, Math.round(level || 1)));
}

function calcTypicalPlayer(playerLevel) {
  const [health, attack, defense, magic, accuracy, agility, speed] = CALC_TYPICAL_PLAYER[calcClampLevel(playerLevel, CALC_PLAYER_LEVEL_CAP) - 1];
  return { health, attack, defense, magic, accuracy, agility, speed };
}

function calcFightPoints(playerLevel, dangerClass) {
  const level = calcClampLevel(playerLevel, CALC_PLAYER_LEVEL_CAP);
  const danger = dangerClass || "normal";
  const table = danger === "normal" ? CALC_NORMAL_POINTS_BY_LEVEL : CALC_BIG_POINTS_BY_LEVEL;
  return table.find((r) => level <= r.maxLevel).points * CALC_DANGER[danger].points;
}

// Same rules as combat.js's mitigate() and hit chance, repeated here because
// data files load before the engine. The calculator test checks they agree.
function calcDamage(power, defense) {
  return power > 0 ? (power * power) / (power + Math.max(0, defense || 0)) : 0;
}
function calcHitChance(accuracy, agility) {
  return Math.min(0.9, Math.max(0.1, 0.5 + 0.03 * (accuracy - agility)));
}

// Chart stats for a normal enemy, before rounding.
function calcChartStats(archetype, level) {
  const row = CALC_CHART[archetype];
  const n = level - 1;
  const out = {};
  for (const k of ["health", "attack", "defense"]) out[k] = (row.base[k] + row.growth[k] * n) * CALC_ABILITY_ALLOWANCE;
  for (const k of ["accuracy", "agility", "speed"]) out[k] = row.base[k] + CALC_SHARED_GROWTH[k] * n;
  out.casterMagic = (row.base.attack + row.growth.attack * CALC_CASTER_MAGIC_GROWTH * n) * CALC_ABILITY_ALLOWANCE;
  return out;
}

// Pulls an elite, boss or world boss toward the average archetype.
function calcSoftenedStats(archetype, level) {
  const own = calcChartStats(archetype, level);
  const all = CALC_ARCHETYPES.map((a) => calcChartStats(a, level));
  const out = {};
  for (const k of Object.keys(own)) {
    const mean = all.reduce((sum, s) => sum + s[k], 0) / all.length;
    out[k] = mean + (own[k] - mean) * CALC_BIG_ENEMY_SPREAD;
  }
  return out;
}

// Which price group an enemyabilities.js entry falls in. null = no tested
// price exists yet.
function calcAbilityGroup(ability) {
  if (!ability) return null;
  // A call that obeys the fight's points costs nothing extra: whoever comes
  // is paid for on arrival.
  if (ability.summon && ability.summon.obeysGroupLimit) return "utility";
  // Measured 30 Dec 2026, now that a guard comes with an attack: nothing for
  // Defense, damage reduction or a one-turn dodge. Dodging for two turns or
  // more is worth 9-18%, so it costs the same as a heavy hit. Other
  // self-buffs are untested.
  if (ability.selfBuff && ability.selfBuff.agi && ability.selfBuff.turns >= 2) return "heavy";
  if (ability.selfBuff && Object.keys(ability.selfBuff).some((k) => !["def", "dmgReduction", "agi", "spd", "turns"].includes(k))) return null;
  if (CALC_UNTESTED_ABILITY_FIELDS.some((f) => ability[f])) return null;
  const mult = ability.dmgMult || 0;
  if (ability.aoe) return mult > 0 ? "area" : null;
  if (mult < 1) return "utility";
  if (mult > CALC_HEAVY_HIT_TESTED_MAX) return null;
  if (ability.inflict) return mult > 1 ? "afflicting" : "basic";
  return mult >= 1.3 ? "heavy" : "basic";
}

// What one ability costs, Accuracy bonus included. null = no tested price.
function calcAbilityCost(ability) {
  const group = calcAbilityGroup(ability);
  if (group === null) return null;
  const accuracy = ability.dmgMult > 0 ? Math.max(0, ability.accBonus || 0) : 0;
  return CALC_ABILITY_PRICES[group] + Math.min(CALC_ACCURACY_BONUS_PRICE_MAX, accuracy * CALC_ACCURACY_BONUS_PRICE);
}

// What a whole kit adds to the price: the best ability in full, plus a share
// of each other one.
function calcAbilityPrice(added) {
  const best = Math.max(0, ...added);
  const total = added.reduce((sum, v) => sum + v, 0);
  return best + (total - best) * CALC_EXTRA_ABILITY_SHARE;
}

// ---- elites and bigger: price the whole kit (30 Dec 2026) ----
// A flat price per ability suits normal enemies, whose fights are short. A
// boss works through its whole kit for ten rounds against a full party, so
// its price comes from the damage it does in an average turn, where a basic
// attack is 1. An area attack counts once for everybody it hits.
const CALC_KIT_PARTY_BY_LEVEL = [{ maxLevel: 3, size: 1 }, { maxLevel: 6, size: 2 }, { maxLevel: 9, size: 3 }, { maxLevel: Infinity, size: 4 }];
// An effect left on whoever is hit is worth this share of the hit.
const CALC_KIT_EFFECT_SHARE = 0.1;
// Conditional bonuses (against a status, below half Health) apply this often.
const CALC_KIT_BONUS_SHARE = 0.4;
// Healing itself for X% of its Health this often is worth X% more Health
// for each use; a fight has time for about ten turns.
const CALC_KIT_TURNS = 10;

// Returns the number to multiply a big enemy's threat by. Summoned creatures
// aren't counted: see `kitPrice` on the bestiary entry's chart.
function calcKitFactor(abilities, playerLevel) {
  const party = CALC_KIT_PARTY_BY_LEVEL.find((r) => playerLevel <= r.maxLevel).size;
  const uses = (abilities || []).filter(Boolean).map((a) => {
    let value = a.dmgMult || 0;
    if (value > 0) {
      const bonus = (a.bonusVsStatus && a.bonusVsStatus.mult > 1 ? a.bonusVsStatus.mult - 1 : 0) + (a.bonusVsHealthBelowPct ? a.bonusVsHealthBelowPct.mult - 1 : 0) + (a.executeBelowPct || 0);
      value *= 1 + bonus * CALC_KIT_BONUS_SHARE + (a.inflict ? CALC_KIT_EFFECT_SHARE : 0) + Math.min(0.2, (a.accBonus || 0) * CALC_ACCURACY_BONUS_PRICE);
      if (a.aoe) value *= Math.min(party, a.aoeMaxTargets || party);
    } else if ((a.selfBuff || a.packAuraBuff) && !a.inflict && !a.summon) {
      value = 1; // a guard comes with a basic attack; a war cry about pays for itself
    }
    return { value, often: 1 / ((a.cooldown || 1) + 1), heal: (a.healSelfPct || 0) + (a.healOnHitPct || 0) * 0.1 };
  });
  const busy = uses.reduce((sum, u) => sum + u.often, 0);
  const fit = busy > 1 ? 1 / busy : 1;
  let output = 1 - busy * fit, health = 1;
  for (const u of uses) { output += u.often * fit * u.value; health += u.often * fit * u.heal * CALC_KIT_TURNS; }
  return Math.sqrt(output * health);
}

// What passives add to the price (Tyler, 30 Dec 2026), on top of the ability
// price: free, +10% or +20%, and never more than 20% for the whole enemy.
// A passive that isn't listed has no tested price: it's unmeasured, or no
// engine code runs it yet. Measure it, then add it here.
const CALC_PASSIVE_PRICE_MAX = 0.2;
const CALC_PASSIVE_PRICES = {
  // Accuracy on the first attack or while an ally lives, counterattacks,
  // small bonuses that build as Health drops
  small: { price: 0.1, ids: ["prepared_opening", "patient_hunter", "silent_hunter", "range_calculation", "sang_iag_executioners_patience",
    "criminal_command", "marine_discipline", "section_discipline", "sang_iag_mercenary_authority", "combined_arms_authority",
    "quills", "sang_sec_arena_riposte", "sang_iag_arena_counter", "dominance", "kings_fury",
    // measured 30 Dec 2026: pack bonuses, dodging, the attack after a shift, 20% damage reduction
    "swarm", "mob_confidence", "illusory_form", "forest_camouflage", "blink_predator", "tunnel_hunter",
    "thick_hide_2", "wing_guard", "hardened_exoskeleton", "elder_carapace"] },
  // Big Accuracy bonuses that build or last, full-strength counterattacks
  large: { price: 0.2, ids: ["apex_predator", "runic_core", "endless_mourning", "territorial_apex", "rage_unbound",
    "adaptive_carapace", "ancient_predator", "sky_sovereign", "residual_memory"] },
  // Healing every turn: free in a group, where fights are too short for it
  healing: { price: 0, alonePrice: 0.2, ids: ["black_ichor", "living_timber", "ancient_resilience", "rootbound", "living_heart"] },
  free: { price: 0, ids: [
    // low-health and lost-health bonuses without Accuracy
    "cornered", "shed_skin", "perfect_construction", "arena_ferocity", "veterans_guard", "battle_hardened", "commanders_resolve",
    "sang_sec_veteran_enforcement", "sang_iag_battle_tested", "sang_iag_arena_resolve", "sang_iag_warleaders_resolve",
    "ancient_apex", "ancient_majesty", "royal_instinct", "primal_core", "unyielding", "veteran_discipline", "resolute_command", "last_stand",
    // damage reduction of 10-15%, measured again once allies felt it too
    "hardened_carapace", "earthen_form", "thick_hide", "thick_scales", "crystal_hide", "ancient_preservation", "reinforced_frame", "perfect_fleshcraft",
    // first-hit damage, small reactions, one-time and situational effects
    "burrow_ambush", "canopy_hunter", "ambush_predator", "desert_predator", "impact_discipline", "field_experience",
    "barbed_hide", "crystal_hide_reflect", "powdered_wings", "countering_guard", "apex_instinct", "predators_momentum", "roadlords_momentum",
    "draconic_presence", "predators_presence", "haunting_presence", "smugglers_caution", "rapid_reconnaissance", "sang_iag_watchful_approach",
    // the rest of the 24 normal enemies' passives, measured 30 Dec 2026 at 7% or less
    "pack_hunter", "keen_senses", "crushing_jaws", "opportunist", "killer_instinct", "relentless_pursuit", "ambush_bonus",
    "tunnel_fighter", "winter_coat", "ash_hide", "draconic_insight", "elemental_form", "reinforced_bones", "lingering_regret",
    // Attack or Defense while an ally lives
    "pack_discipline", "ruthless_authority", "command_discipline", "handlers_discipline", "sang_sec_captains_authority",
    "sang_iag_arena_handler", "sang_iag_militia_authority",
    // constant stat bonuses: already in the finished stats the price is read from
    "mil_veteran_discipline", "sang_sec_veteran_watch_discipline", "sang_sec_gatekeepers_discipline", "sang_sec_analytical_discipline",
    "sang_sec_arena_veterans_discipline_acc", "sang_sec_arena_veterans_discipline_def", "sang_iag_rough_fighter",
    "sang_iag_professional_guard", "sang_iag_arena_training", "sang_iag_champions_discipline",
  ] },
};

// One passive's price by id, or null if it has no tested one.
function calcPassiveCost(id, alone) {
  const tier = Object.values(CALC_PASSIVE_PRICES).find((t) => t.ids.includes(id));
  if (!tier) return null;
  return alone && tier.alonePrice != null ? tier.alonePrice : tier.price;
}
function calcPassivePrice(ids, alone) {
  return Math.min(CALC_PASSIVE_PRICE_MAX, (ids || []).reduce((sum, id) => sum + (calcPassiveCost(id, alone) || 0), 0));
}

// Acting twice a turn (`flurry`) doubles the damage, so threat rises by the
// square root of 2.
const CALC_FLURRY_FACTOR = Math.SQRT2;

// Everything that multiplies the threat of an enemy's bare stats.
function calcTraitFactor({ dangerClass, abilities, abilityPrice, passivePrice, flurry, kitPrice }, playerLevel) {
  const kit = (dangerClass || "normal") === "normal" ? 1 + abilityPrice : calcKitFactor(abilities, playerLevel);
  return (kit + passivePrice) * (flurry ? CALC_FLURRY_FACTOR : 1) * (1 + (kitPrice || 0));
}

// Threat of finished stats, measured against the typical player of
// `playerLevel` -- never against the enemy's own level.
function calcThreat(stats, playerLevel, spellcaster) {
  const p = calcTypicalPlayer(playerLevel);
  const hitsSurvived = stats.health / calcDamage(p.attack, stats.defense);
  const hurt = spellcaster ? calcDamage(stats.magic, (2 * p.magic + p.defense) / 3) : calcDamage(stats.attack, p.defense);
  const hitFactor = calcHitChance(stats.accuracy, p.agility) / calcHitChance(p.accuracy, stats.agility);
  const speedFactor = Math.max(0.1, 1 + CALC_SPEED_VALUE * (stats.speed - p.speed));
  return CALC_THREAT_SCALE * Math.sqrt(hitsSurvived * (hurt / p.health) * hitFactor) * speedFactor;
}

/*
 * The calculator. `labels`:
 *   level, dangerClass, archetype          required
 *   playerLevel   who it's priced against; default: the enemy's own level, up to 25
 *   spellcaster   true if it attacks with Magic
 *   alone         true if it never has company. An elite or bigger has its
 *                 Health resized so its price equals the whole fight's
 *                 points; a normal enemy is strengthened (CALC_SOLITARY_*)
 *   tweaks        { health: 1.1, ... }, each within 20%
 *   gear          { health: 12, attack: 4, ... }, added in full
 *   abilities     its active abilities: enemyabilities.js entries (objects)
 *   passives      its passive ids
 * Returns { stats, price, rewardMult, errors, unpriced }. `rewardMult` is how
 * much a solitary normal enemy's price rose, for its XP and gold. Errors mean it breaks a rule;
 * unpriced lists abilities and passives with no tested price, so the price is too low.
 */
function calcEnemy(labels) {
  const errors = [];
  const dangerClass = labels.dangerClass || "normal";
  const danger = CALC_DANGER[dangerClass];
  if (!danger) return { stats: null, price: null, rewardMult: 1, errors: [`unknown danger class "${dangerClass}"`], unpriced: [] };
  if (!CALC_CHART[labels.archetype]) return { stats: null, price: null, rewardMult: 1, errors: [`unknown archetype "${labels.archetype}"`], unpriced: [] };

  const level = calcClampLevel(labels.level, CALC_ENEMY_LEVEL_CAP);
  const ownPlayerLevel = Math.min(level, CALC_PLAYER_LEVEL_CAP);
  const playerLevel = labels.playerLevel == null ? ownPlayerLevel : calcClampLevel(labels.playerLevel, CALC_PLAYER_LEVEL_CAP);
  const abilities = labels.abilities || [];
  const alone = !!labels.alone;

  const chart = dangerClass === "normal" ? calcChartStats(labels.archetype, level) : calcSoftenedStats(labels.archetype, level);
  const raw = {
    health: chart.health * danger.health,
    attack: chart.attack * danger.attack * (labels.spellcaster ? CALC_CASTER_ATTACK_SHARE : 1),
    defense: chart.defense,
    magic: labels.spellcaster ? chart.casterMagic * danger.attack : chart.defense * CALC_MAGIC_FROM_DEFENSE,
    accuracy: chart.accuracy, agility: chart.agility, speed: chart.speed,
  };
  const stats = {};
  for (const k of CALC_STAT_KEYS) {
    const tweak = (labels.tweaks && labels.tweaks[k]) || 1;
    if (Math.abs(tweak - 1) > CALC_TWEAK_LIMIT + 1e-9) errors.push(`${k} tweak is over 20%`);
    stats[k] = Math.round(raw[k] * tweak) + ((labels.gear && labels.gear[k]) || 0);
  }
  stats.health = Math.max(1, stats.health);

  const unpriced = [];
  const added = [];
  for (const a of abilities) {
    const cost = calcAbilityCost(a);
    if (a && a.aoe && dangerClass === "normal") errors.push(`${a.name || "an ability"}: area attacks are for elites and above`);
    if (cost === null) unpriced.push((a && a.name) || "unknown");
    else added.push(cost);
  }
  for (const id of labels.passives || []) if (calcPassiveCost(id, alone) === null) unpriced.push(id);
  const traits = {
    dangerClass, abilities, flurry: labels.flurry, kitPrice: labels.kitPrice,
    abilityPrice: calcAbilityPrice(added), passivePrice: calcPassivePrice(labels.passives, alone),
  };
  const actives = abilities.filter((a) => a && a.type !== "passive").length;
  if (actives > danger.actives[1]) errors.push(`${actives} active abilities; the most for this danger class is ${danger.actives[1]}`);

  const priceAt = (pl) => calcThreat(stats, pl, labels.spellcaster) * calcTraitFactor(traits, pl);
  let rewardMult = 1;
  if (alone && dangerClass === "normal") {
    // The share is of the PLAYER's fight points, so a lone enemy a few levels
    // above the player isn't built for a bigger fight (30 Dec 2026).
    const sizeLevel = Math.min(ownPlayerLevel, playerLevel);
    const unsized = priceAt(sizeLevel);
    const target = calcFightPoints(sizeLevel, "normal") * CALC_SOLITARY_SHARE;
    if (unsized < target) {
      const power = labels.spellcaster ? "magic" : "attack";
      const before = stats[power];
      stats[power] = Math.round(before * CALC_SOLITARY_ATTACK_LIMIT);
      while (stats[power] > before && priceAt(sizeLevel) > target) stats[power] -= 1;
      stats.health = Math.round(stats.health * Math.max(1, Math.pow(target / priceAt(sizeLevel), 2)));
      rewardMult = priceAt(sizeLevel) / unsized;
    }
  } else if (alone) {
    // Price rises with the square root of Health, so this lands exactly.
    const sizeLevel = Math.min(ownPlayerLevel, playerLevel);
    const target = calcFightPoints(sizeLevel, dangerClass) * danger.aloneShare * (sizeLevel <= CALC_LONE_SMALL_PARTY.maxLevel ? CALC_LONE_SMALL_PARTY.share : 1);
    stats.health = Math.max(1, Math.round(stats.health * Math.pow(target / priceAt(sizeLevel), 2)));
    // Fight points stop rising at player level 16, but Attack keeps growing,
    // so on its own the rule above would take Health away with every level.
    // From there Health is kept and grows slowly; Attack gives way instead.
    if (level > CALC_LONE_HEALTH_FROM) {
      const at = calcEnemy(Object.assign({}, labels, { level: CALC_LONE_HEALTH_FROM, playerLevel: null }));
      stats.health = Math.round(at.stats.health * (1 + CALC_LONE_HEALTH_GROWTH * (level - CALC_LONE_HEALTH_FROM)));
      const power = labels.spellcaster ? "magic" : "attack";
      let low = 1, high = stats[power] * 2;
      while (high - low > 1) { stats[power] = Math.floor((low + high) / 2); if (priceAt(sizeLevel) > target) high = stats[power]; else low = stats[power]; }
      stats[power] = low;
    }
  }
  return { stats, price: priceAt(playerLevel), rewardMult, errors, unpriced };
}

// Price of a creature the engine has already built (buildFightCreature), from
// its finished stats, gear and abilities. Works for old and new stats alike.
function calcCreaturePrice(creature, playerLevel) {
  const stats = {
    health: creature.hp, attack: creature.atk, defense: creature.def, magic: creature.magic || 0,
    accuracy: creature.acc, agility: creature.agi, speed: creature.spd,
  };
  const added = (creature.actives || []).map((id) => calcAbilityCost(getEnemyAbility(id)) || 0);
  const passivePrice = calcPassivePrice(creature.passives, creature.spawnGroup === "solitary" || !!creature.fightsAlone);
  return calcThreat(stats, playerLevel, !!creature.spellcaster) * calcTraitFactor({
    dangerClass: creature.dangerClass, abilities: (creature.actives || []).map((id) => getEnemyAbility(id)), abilityPrice: calcAbilityPrice(added),
    passivePrice, flurry: creature.flurry, kitPrice: creature.chart && creature.chart.kitPrice,
  }, playerLevel);
}

// A companion's Health, Attack and Defense, ordinary gear included. Every
// spread has the standard's total strength: hits survived x damage dealt,
// against the average normal enemy of that level.
function calcCompanion(archetype, level) {
  const spread = CALC_COMPANION_SPREADS[archetype];
  if (!spread) return null;
  const lv = calcClampLevel(level, CALC_PLAYER_LEVEL_CAP);
  const [health, attack, defense, accuracy, agility, speed] = CALC_STANDARD_COMPANION[lv - 1];
  const foes = CALC_ARCHETYPES.map((a) => calcChartStats(a, lv));
  const foeAttack = foes.reduce((s, f) => s + f.attack, 0) / foes.length;
  const foeDefense = foes.reduce((s, f) => s + f.defense, 0) / foes.length;
  const survive = (h, d) => h / calcDamage(foeAttack, d);
  const out = { health: Math.round(health * spread.health), defense: Math.round(defense * spread.defense) };
  const damageNeeded = (survive(health, defense) * calcDamage(attack, foeDefense)) / survive(out.health, out.defense);
  // Inverse of calcDamage: the Attack that deals `damageNeeded`.
  out.attack = Math.round((damageNeeded + Math.sqrt(damageNeeded * damageNeeded + 4 * damageNeeded * foeDefense)) / 2);
  return { health: out.health, attack: out.attack, defense: out.defense, accuracy, agility, speed };
}
