/*
 * FRAGMENTA — Creature Tags & Stat Generation
 * Replaces the old flat BESTIARY `tier` (0-5) danger number with four
 * independent tag axes, plus the formula that turns a species' hand-
 * authored base stats into the actual stats a specific encounter uses.
 *
 * - Habitat: where a creature can appear (multi-select; lives on each
 *   BESTIARY entry's existing `tags` array alongside the terrain ids
 *   TERRAIN_TAGS already produces — see data/world.js).
 * - Archetype: how it fights. Scales Health/Attack/Defense/Speed/
 *   Accuracy/Agility by a flat multiplier per role — a Tank and a
 *   Skirmisher of the same species, level, and rarity end up with very
 *   different stat shapes.
 * - Danger Class: Normal/Elite/Boss/World Boss. A coarse, preset "buffed
 *   state" bucket (the same shape as jobs.js's 1-5 skull difficulty —
 *   a small discrete category driving lookups, not a formula) layered on
 *   as one more multiplier.
 * - Spawn Rarity: Common/Uncommon/Rare/Epic/Unique. Replaces the old
 *   `rare`/`unique` booleans outright. Drives the per-level stat growth
 *   rate (`rarity weight`, 1-5; step 4c's job to retire), how often it's
 *   picked among an eligible pool (P4-8's spawnFrequency), and the level
 *   each rarity UNLOCKS at (never re-locks) -- see
 *   levelRangeForCreature/isLevelEligibleForCreature.
 *
 * None of the 29 existing BESTIARY creatures have `archetype`/`dangerClass`
 * assigned yet — retrofitting real values onto each is a deliberate,
 * separate content pass. Until then every lookup below falls back to a
 * neutral default (Archetype: no multiplier at all; Danger Class: Normal;
 * Spawn Rarity: Common) so nothing crashes or behaves oddly in the
 * meantime — see DEFAULT_DANGER_CLASS/DEFAULT_SPAWN_RARITY and
 * archetypeMultiplier's fallback.
 */

// Reference vocabulary for the `tags` array already used on BESTIARY
// entries (data/bestiary.js) — not all of these have a matching location
// yet (Jungle/Tundra/Lake/etc. are being added to the world over time);
// this is the full agreed list, not a claim that every tag is reachable
// today.
const HABITAT_TAGS = [
  "forest", "jungle", "plains", "hills", "mountains", "desert", "swamp",
  "tundra", "arctic", "coast", "ocean", "river", "lake", "cave",
  "underground", "ruins", "urban", "dungeon", "volcanic", "wetlands", "sky",
];

// Faction -> which pool of creatures can spawn together (see
// poolmatesFor/rollEncounterGroup below). Mirrors the top level of the
// author's own Enemy Codex; `group` (a BESTIARY field, open vocabulary —
// "wolf", "mercenaries", etc., growing as more creatures are authored) is
// the narrower label under it. Both must match for two creatures to be
// poolable — same `group` alone isn't enough (a `wild`/wolf shouldn't pool
// with a `magical`/wolf-flavored construct just because they share the
// narrower label).
// Vocabulary only (nothing at runtime reads it) — checked by
// tools/audit.js. "undead" and "construct" were missing even though 28
// bestiary creatures use them.
const CREATURE_FACTIONS = [
  "wild", "magical", "unnaturals", "kabal", "sanguivorum", "vaeloris",
  "thraekor", "norrvael", "sahrimor", "neutral", "undead", "construct",
];

// spawnGroup -> whether/how a creature groups at spawn time. Undefined
// defaults to "solitary" (every creature keeps spawning alone until
// explicitly retrofitted, the same safe-fallback precedent archetype/
// dangerClass/spawnRarity already established). "pack" (wild creatures)
// and "squad" (organized humanoids) are functionally identical — both just
// mean "eligible to pool with same-faction/same-group creatures" — the
// distinction is flavor-text only (see rollEncounterGroup's callers).
const SPAWN_GROUP_KINDS = ["solitary", "pack", "squad"]; // vocabulary only — checked by tools/audit.js

// Group size (including the anchor spawn itself), weighted by the anchor's
// own Danger Class — a flat distribution regardless of tier meant a
// "normal" entry-level trash mob rolled the same odds of a 5-wide squad as
// a "boss". At level 1 (where a character's own power hasn't scaled at
// all yet) that turned an intended 1v1 into a coinflip-or-worse purely on
// this roll: a combat-sim balance pass (880 simulated fights) measured
// solo-vs-player win rate at 100% for every Danger Class/level, but a
// "normal" anchor rolling 2+ members at level 1 dropped that to 36%
// overall (16% without allies) — a cliff that had mostly closed by level
// 10 (73%) and was gone by level 20+ (99%), since the player's own gear/
// level had caught up to the same multiplicative threat by then. normal
// now leans hard toward staying solo; elite keeps the original flat
// distribution (already reasonably group-prone — a lone "elite" escort
// was never the common case); boss leans INTO bigger groups, matching
// several bosses' own flavor text ("reduce its entourage"); world_boss is
// defined for parity but currently unreachable — every world_boss
// BESTIARY entry uses spawnGroup "solitary", not "pack"/"squad".
// Index 0 -> size 1, index 4 -> size 5.
const GROUP_SIZE_WEIGHTS_BY_DANGER_CLASS = {
  normal: [70, 18, 7, 3, 2],
  elite: [45, 25, 15, 10, 5],
  boss: [25, 25, 20, 20, 10],
  world_boss: [25, 25, 20, 20, 10],
};

// v0.11c: the largest group (anchor included) that can spawn against a
// player of a given level. Under the v0.11 ratio Defense rule a hit never
// clamps to 0, so every squadmate is a real threat — several entry-tier
// attackers acting every round against one level-1 character was a
// near-certain loss (Combat Test v0.11b, §3). Rather than weakening group
// members (which would make a pack less dangerous than its members are
// alone), group SIZE is gated by level band, so groups grow as the
// character does: solo only through level 2 (v0.11d — the forced-solo
// window before a first mercenary hire is affordable), 2 through 5, 3
// through 10, 4 through 15, 5 from 16.
// Keyed off the PLAYER's level, not the encounter's rolled level (+/-3), so
// an unlucky high roll can't spawn a level-10-sized group on a level-5
// character. Leader underlings count toward the same cap.
const GROUP_SIZE_CAP_BY_LEVEL = [
  { maxLevel: 2, cap: 1 },
  { maxLevel: 5, cap: 2 },
  { maxLevel: 10, cap: 3 },
  { maxLevel: 15, cap: 4 },
  { maxLevel: Infinity, cap: 5 },
];
function maxGroupSizeForLevel(level) {
  const row = GROUP_SIZE_CAP_BY_LEVEL.find((r) => (level || 1) <= r.maxLevel);
  return row ? row.cap : 5;
}

// `cap` (optional) limits the roll to sizes 1..cap, re-weighting among the
// allowed sizes — the original odds BETWEEN allowed sizes are preserved
// (a level-1 Normal is 70:18 solo-vs-pair, i.e. ~80% solo / ~20% pair),
// rather than folding every disallowed 3-5 roll into the largest allowed
// size (which would have made pairs MORE common at level 1 than before).
function rollGroupSize(dangerClass, cap) {
  const allWeights = GROUP_SIZE_WEIGHTS_BY_DANGER_CLASS[dangerClass] || GROUP_SIZE_WEIGHTS_BY_DANGER_CLASS[DEFAULT_DANGER_CLASS];
  const weights = cap ? allWeights.slice(0, Math.max(1, cap)) : allWeights;
  const total = weights.reduce((a, b) => a + b, 0);
  let roll = Math.random() * total;
  for (let i = 0; i < weights.length; i++) {
    roll -= weights[i];
    if (roll < 0) return i + 1;
  }
  return weights.length;
}

// Every non-scriptedOnly BESTIARY id sharing BOTH faction and group with
// the given template — the pool a pack/squad (or a Leader's underlings)
// draws from. Requires both fields to be actually set (an untagged
// creature never pools with another untagged one just because they're
// both undefined). Includes the template's own id, since duplicates are
// expected ("Wolf 1, Wolf 2, Ancient Wolf").
function poolmatesFor(template) {
  if (!template || !template.faction || !template.group) return [];
  return Object.keys(BESTIARY).filter((id) => {
    const c = BESTIARY[id];
    return c && !c.scriptedOnly && c.faction === template.faction && c.group === template.group;
  });
}

const DANGER_CLASS_BY_RANK_LIST = ["normal", "elite", "boss", "world_boss"];

// A pool candidate is eligible to join an encounter rolled at `level` if
// its own BESTIARY `levelRange: [min, max]` (Gate 5B.8 approved-band data)
// contains that level. A creature with no `levelRange` (everything outside
// the 40 Gate 5B.8 identities — wildlife packs, legacy human squads) is
// always eligible, same as before this field existed, so their long-
// established pooling behavior is untouched.
function isLevelEligible(creature, level) {
  if (!creature || !creature.levelRange) return true;
  const [min, max] = creature.levelRange;
  return level >= min && level <= max;
}

// Rolls the full spawn group for an encounter anchored on `anchorId`
// (the creature the game already decided should appear, e.g. via
// creaturesForTags), at the encounter's already-rolled `level`. Returns an
// array of { id, dangerClass } — combat.js's startCombat still does the
// actual per-member level clamp/stat-scaling (clampLevelToRarityBand/
// computeCreatureStats), same as it already does for a single creature.
//
// Two independent, additive rules:
// - Pack/Squad: only if the anchor itself is tagged spawnGroup "pack" or
//   "squad" AND an eligible pool exists. Rolls a weighted group size (1-5,
//   via rollGroupSize/GROUP_SIZE_WEIGHTS_BY_DANGER_CLASS, keyed off the
//   anchor's own Danger Class), filling any additional slots with random
//   picks from the pool, left at the anchor's level (same level band, per
//   design). A pick keeps its OWN natural Danger Class — it is never
//   downgraded to fit the anchor's class (Gate 5B.8 Combat Testing Pass 3,
//   Section 2: approved Normal/Elite/Boss classification must be
//   preserved) — eligibility is enforced purely by excluding any pool
//   member whose own levelRange doesn't cover this encounter's level
//   (same source, point 5: exclude ineligible candidates rather than
//   scale/downgrade them in). If the eligible pool is smaller than the
//   rolled size (or empty), the squad simply comes up short rather than
//   looping forever or falling back to an ineligible pick.
// - Leader underlings: ANY archetype "leader" creature (regardless of its
//   own spawnGroup tag) brings up to 2 underlings from the same eligible
//   pool, each kept at its own natural Danger Class — added on top of
//   whatever the pack/squad roll already produced, capped at 5 total.
function rollEncounterGroup(anchorId, level, playerLevel) {
  const template = BESTIARY[anchorId];
  const anchorDangerClass = (template && template.dangerClass) || DEFAULT_DANGER_CLASS;
  const members = [{ id: anchorId, dangerClass: anchorDangerClass }];
  if (!template || template.scriptedOnly) return members;
  const fullPool = poolmatesFor(template);
  if (!fullPool.length) return members;
  const encounterLevel = typeof level === "number" ? level : template.levelRange ? template.levelRange[0] : 1;
  // v0.11d: a group's extra members never outrank its anchor. Every
  // member still keeps its own natural Danger Class (Pass 3, Section 2 —
  // nothing is downgraded); outranking members are simply EXCLUDED, the
  // same way level-ineligible ones are (Section 2, point 5). Without this,
  // wildlife pools — whose members mostly have no levelRange, so they're
  // "eligible" at every level — let a level-8 Razorback pack draw Tusk
  // King, a World Boss, as an ordinary packmate.
  const anchorRank = DANGER_CLASS_RANK[anchorDangerClass] ?? 0;
  // Phase 0 hotfix: a Boss-or-higher anchor's packmates must be STRICTLY
  // lower rank — equal rank previously let a Boss recruit other Bosses
  // (at the top of a level band, sometimes exclusively other Bosses,
  // producing unwinnable 3-5-boss squads). Normal/Elite anchors keep equal
  // rank, since packs of Normals and squads of Elites are intended.
  const maxMemberRank = anchorRank >= DANGER_CLASS_RANK.boss ? anchorRank - 1 : anchorRank;
  const pool = fullPool.filter((id) => isLevelEligible(BESTIARY[id], encounterLevel) && dangerClassRank(BESTIARY[id]) <= maxMemberRank);
  if (!pool.length) return members;
  const pickNatural = () => {
    const pickId = pool[Math.floor(Math.random() * pool.length)];
    const pick = BESTIARY[pickId];
    const dangerClass = (pick && pick.dangerClass) || DEFAULT_DANGER_CLASS;
    return { id: pickId, dangerClass };
  };
  const cap = maxGroupSizeForLevel(playerLevel != null ? playerLevel : encounterLevel);
  if (template.spawnGroup === "pack" || template.spawnGroup === "squad") {
    const size = rollGroupSize(anchorDangerClass, cap);
    while (members.length < size) members.push(pickNatural());
  }
  if (template.archetype === "leader") {
    for (let i = 0; i < 2 && members.length < cap; i++) {
      members.push(pickNatural());
    }
  }
  return members;
}

// Archetype -> flat multiplier per stat. Applied to the WHOLE level-scaled
// result (see computeCreatureStats), so archetype identity gets more
// pronounced at higher levels, not just at the starting base.
const ARCHETYPES = {
  skirmisher: { health: 1.00, attack: 1.00, defense: 0.90, speed: 1.15, accuracy: 1.10, agility: 1.20 },
  bruiser: { health: 1.25, attack: 1.20, defense: 1.00, speed: 0.85, accuracy: 0.95, agility: 0.80 },
  tank: { health: 1.50, attack: 0.85, defense: 1.30, speed: 0.65, accuracy: 0.90, agility: 0.60 },
  assassin: { health: 0.80, attack: 1.35, defense: 0.75, speed: 1.30, accuracy: 1.25, agility: 1.40 },
  leader: { health: 1.20, attack: 1.10, defense: 1.10, speed: 1.00, accuracy: 1.05, agility: 1.00 },
  support: { health: 0.90, attack: 0.70, defense: 0.90, speed: 1.00, accuracy: 1.15, agility: 1.05 },
  controller: { health: 1.00, attack: 0.85, defense: 1.10, speed: 0.95, accuracy: 1.20, agility: 0.95 },
  artillery: { health: 0.85, attack: 1.40, defense: 0.70, speed: 0.90, accuracy: 1.30, agility: 0.75 },
  summoner: { health: 0.95, attack: 0.75, defense: 0.90, speed: 0.90, accuracy: 1.15, agility: 0.90 },
  juggernaut: { health: 1.75, attack: 1.30, defense: 1.40, speed: 0.50, accuracy: 0.85, agility: 0.50 },
  berserker: { health: 1.10, attack: 1.45, defense: 0.80, speed: 1.05, accuracy: 1.00, agility: 0.90 },
};

// Danger Class -> flat multiplier. Still the single "how big a deal is
// this kill" number for XP (engine/leveling.js) and loot drop chance
// (data/items.js) — but NO LONGER applied to combat stats (v0.11).
const DANGER_CLASSES = { normal: 1.0, elite: 1.5, boss: 2.5, world_boss: 4.0 };

// v0.11 combat retune: Danger Class's effect on combat stats, split per
// stat. The old single multiplier scaled Health, Attack AND Defense
// together, so a World Boss was 4x as durable, 4x as hard-hitting and 4x
// as armored at once — multiplicative on both sides of every exchange
// (~16x the effective threat of a Normal, not 4x). Now Health carries
// most of a bigger Danger Class's weight (longer fights), Attack and
// Defense much less (they still hit harder and shrug off more, without
// one-shotting or becoming unhittable). The Health column was calibrated
// against the bands with tools/combatsim.js, not picked on paper: the
// Enemy Codex authors a Boss's base Health about the same as a Normal's
// (Iron Tusk and Razorback are both 48) and relies on this multiplier for
// the difference, so it carries the full ratio between the bands' kill
// times. Bands these were tuned toward
// (level-matched, tier-appropriate gear, basic Attack only, no allies —
// skilled play with tactics/cooldowns/items is meant to beat these):
//   Normal: ~3-5 rounds to kill, 12+ rounds to die
//   Elite: ~6-10 to kill, 8-10 to die
//   Boss: ~15-25 to kill, 6-8 to die   (basic attacks alone lose)
//   World Boss: ~30-50 to kill, 4-5 to die  (needs a party/a plan)
// These are averages per Danger Class, not per-creature limits —
// Archetype deliberately pushes individual creatures off-center.
//
// v0.11d — party-first: the game is meant to be played with a party of
// four (player + 3), solo being the hardest way to play. Elite/Boss/World
// Boss multipliers are calibrated against the FLOOR party (player + 3
// independent mercenaries at ~72% of a unique ally's stats, tier gear) at
// each creature's approved MINIMUM level, so basic attacks alone don't
// win reliably and better allies, gear and play are what push the odds:
//   Elite: party ~60% basic-attack win   Boss: ~35%   World Boss: ~10%
// Normals stay tuned from the solo side (a lone character must be able to
// win one), and threaten a party through group size instead. The Attack
// column isn't monotonic across classes because it corrects for how the
// Enemy Codex authored each class's base stats — the in-fight result is
// what's ordered, not the multiplier.
const DANGER_CLASS_STAT_MULTS = {
  normal: { health: 1.0, attack: 1.0, defense: 1.0 },
  elite: { health: 2.9, attack: 2.45, defense: 1.15 },
  boss: { health: 7.0, attack: 2.4, defense: 1.3 },
  world_boss: { health: 13.0, attack: 1.7, defense: 1.5 },
};
function dangerClassStatMultiplier(dangerClassId, statKey) {
  const row = DANGER_CLASS_STAT_MULTS[dangerClassId] || DANGER_CLASS_STAT_MULTS[DEFAULT_DANGER_CLASS];
  return row[statKey] != null ? row[statKey] : 1;
}
const DANGER_CLASS_RANK = { normal: 0, elite: 1, boss: 2, world_boss: 3 };
const DEFAULT_DANGER_CLASS = "normal";

// Spawn Rarity -> { weight (per-level stat growth rate, step 4c's job to
// retire once the power solver re-derives stats from Danger Class +
// level instead — untouched here), levelMin/levelMax (today's own FLAT
// rarity-band FALLBACK, used only for a creature with no `levelRange` of
// its own yet — see levelRangeForCreature below; inclusive at both ends,
// the small overlaps at 5/10/15 intentional, a smooth handoff rather
// than a hard cliff), spawnFrequency (Phase 4 P4-8, 12 Dec: how often a
// creature of this rarity is picked among an ELIGIBLE pool — commons
// most often, rarer tiers less; a separate field from `weight` on
// purpose, since reusing that one field for two very differently-scaled
// purposes, growth RATE vs. pick FREQUENCY, would silently wreck
// computeCreatureStats' own growth formula the moment real frequency
// numbers landed; starting values for the gate, same as Fading's own
// Resolve numbers). Unique has no ceiling (levelMax: Infinity) — nothing
// above it exists.
const SPAWN_RARITIES = {
  common: { weight: 1, levelMin: 1, levelMax: 5, spawnFrequency: 50 },
  uncommon: { weight: 2, levelMin: 5, levelMax: 10, spawnFrequency: 25 },
  rare: { weight: 3, levelMin: 10, levelMax: 15, spawnFrequency: 12 },
  epic: { weight: 4, levelMin: 15, levelMax: 19, spawnFrequency: 6 },
  unique: { weight: 5, levelMin: 20, levelMax: Infinity, spawnFrequency: 3 },
};
const SPAWN_RARITY_RANK = { common: 0, uncommon: 1, rare: 2, epic: 3, unique: 4 };
const DEFAULT_SPAWN_RARITY = "common";
// P4-8 (Tyler, 12 Dec, approved): "rarity unlocks a tier at a level and
// never locks it again" -- replaces SPAWN_RARITIES' own levelMin as a
// hard per-creature CEILING-and-floor. A creature can spawn from the
// LATER of its own levelRange's start and its rarity's unlock level
// here, up to its own levelRange's end (no rarity-driven ceiling at
// all) -- see levelRangeForCreature. Unique's own levelMax stays
// Infinity above for the SPAWN_RARITIES-fallback path (a creature with
// no levelRange of its own yet); this table only ever supplies a FLOOR.
const SPAWN_RARITY_UNLOCK_LEVEL = { common: 1, uncommon: 6, rare: 11, epic: 16, unique: 21 };
function spawnFrequencyWeight(spawnRarityId) {
  const row = SPAWN_RARITIES[spawnRarityId];
  return row ? row.spawnFrequency : SPAWN_RARITIES[DEFAULT_SPAWN_RARITY].spawnFrequency;
}

function archetypeMultiplier(statKey, archetypeId) {
  const row = ARCHETYPES[archetypeId];
  return row && typeof row[statKey] === "number" ? row[statKey] : 1;
}

function dangerClassMultiplier(dangerClassId) {
  return DANGER_CLASSES[dangerClassId] ?? DANGER_CLASSES[DEFAULT_DANGER_CLASS];
}

function dangerClassRank(creature) {
  return DANGER_CLASS_RANK[creature.dangerClass || DEFAULT_DANGER_CLASS] ?? 0;
}

function spawnRarityWeight(spawnRarityId) {
  const row = SPAWN_RARITIES[spawnRarityId];
  return row ? row.weight : SPAWN_RARITIES[DEFAULT_SPAWN_RARITY].weight;
}

function spawnRarityRank(creature) {
  return SPAWN_RARITY_RANK[creature.spawnRarity || DEFAULT_SPAWN_RARITY] ?? 0;
}

// P4-8 (Tyler, 12 Dec, approved): the [lo, hi] window a creature can
// actually be encountered/scaled at. With a real per-creature
// `levelRange` (BESTIARY field — Codex content, still a candidate list
// pending Tyler/Codex review for most of the bestiary): lo is the LATER
// of that range's own start and its rarity's unlock level
// (SPAWN_RARITY_UNLOCK_LEVEL) -- "unlocks and never locks again," so
// nothing above lo ever re-clamps a creature back down; hi is that
// range's own end, with NO rarity-driven ceiling at all (a common wolf
// with levelRange [1, 25] is a real, scaling level-25 wolf). Without one
// yet, falls back to today's own flat SPAWN_RARITIES band unchanged --
// this is a stopgap for content not yet reviewed, not a design choice of
// its own, and every creature that gets a real levelRange immediately
// stops needing it.
function levelRangeForCreature(spawnRarityId, levelRange) {
  const unlockLevel = SPAWN_RARITY_UNLOCK_LEVEL[spawnRarityId] ?? SPAWN_RARITY_UNLOCK_LEVEL[DEFAULT_SPAWN_RARITY];
  if (levelRange) return [Math.max(levelRange[0], unlockLevel), levelRange[1]];
  const row = SPAWN_RARITIES[spawnRarityId] || SPAWN_RARITIES[DEFAULT_SPAWN_RARITY];
  return [row.levelMin, row.levelMax];
}

// Whether `level` falls within the creature's own eligibility window
// (levelRangeForCreature above). Consulted by encounter SELECTION
// (data/bestiary.js creaturesEligibleAtLevel) to decide which creatures
// are even candidates at a given level, and by clampLevelToRarityBand
// below to decide what level a chosen one actually scales at.
function isLevelEligibleForCreature(level, spawnRarityId, levelRange) {
  const [lo, hi] = levelRangeForCreature(spawnRarityId, levelRange);
  return level >= lo && level <= hi;
}
// Old rarity-only signature, kept for anything that only has a
// spawnRarityId in hand and no creature object (none left in this
// codebase today, but cheap to keep call-compatible) -- always takes the
// no-levelRange fallback path.
function isLevelEligibleForRarity(level, spawnRarityId) {
  return isLevelEligibleForCreature(level, spawnRarityId, null);
}

// Clamps a rolled encounter level into the creature's own eligibility
// window (levelRangeForCreature above). Without this, a high-level
// player would scale even a trash creature's Attack/Defense up to their
// own level via computeCreatureStats (since no creature has an
// Archetype/Danger Class to temper that yet) — staying weak regardless
// of the player's level is the whole point of a low-end creature's own
// window; only something whose own range (or rarity unlock) reaches that
// high should ever scale toward a high-level player.
//
// levelBandExempt (BESTIARY field — Independent Armed Groups/Criminal
// Underworld codex identities, Gate 5B.8): a hand-authored identity whose
// own stated spawn levels span wider than any single Spawn Rarity band
// (e.g. Mercenary Veteran's 18-25 crosses Epic/Unique) skips this clamp
// entirely — unlike `special` (which also skips computeCreatureStats'
// scaling altogether, wrong for something that's meant to keep leveling
// across its whole band), this ONLY lifts the eligibility clamp; the
// creature still scales normally through buildFightCreature at whatever
// level an encounter/quest explicitly places it at (preRolledLevel). Most
// of these 87 identities already carry their own levelRange too, so once
// every caller passes it through, levelBandExempt stops doing anything
// DIFFERENT from just having a wide-enough levelRange — kept rather than
// removed, since nothing forces every hand-placed identity to carry one.
function clampLevelToRarityBand(level, spawnRarityId, levelBandExempt, levelRange) {
  if (levelBandExempt) return level;
  const [lo, hi] = levelRangeForCreature(spawnRarityId, levelRange);
  return Math.max(lo, Math.min(hi, level));
}

// A "big kill" check shared by Kingslayer/Living Legacy and similar
// effects — Boss/World Boss danger class OR Epic/Unique rarity counts,
// regardless of the other axis (a Boss-tagged common critter is still a
// big kill; so is a plain Unique).
function isNotableCreature(creature) {
  return dangerClassRank(creature) >= DANGER_CLASS_RANK.boss || spawnRarityRank(creature) >= SPAWN_RARITY_RANK.epic;
}

// Rolls the level a spawned creature encounter uses: the player's own
// level, plus or minus up to 3, floored at 1 (nothing can be level 0).
// Quest/job-tied creatures (BESTIARY's `special` flag, or any dynamically
// generated creature a job/quest builds directly) are exempt from this —
// callers simply don't route those through this function.
function rollEncounterLevel(playerLevel) {
  return Math.max(1, (playerLevel || 1) + randInt(-3, 3));
}

// Turns a species' hand-authored hp/atk/def/spd/acc/agi (the "Species
// Base") into the actual stats a specific leveled, rarity-weighted,
// archetyped, danger-classed encounter uses. Health/Attack/Defense:
//   Final = (Species Base + (Level-1) * Rarity Weight * CREATURE_GROWTH_SCALE) * Archetype Mult * Danger Class Stat Mult (v0.11: per-stat, see DANGER_CLASS_STAT_MULTS)
// Speed/Accuracy/Agility (see SECONDARY_STAT_GROWTH_PER_LEVEL below):
//   Final = (Species Base + (Level-1) * SECONDARY_STAT_GROWTH_PER_LEVEL) * Archetype Mult
// Health is floored at 1 (a creature can't exist at 0 Health); every other
// stat floors at 0 rather than 1, since some creatures are intentionally
// harmless or immobile (e.g. Vaelorn's atk: 0).
//
// Both constants were tuned against actual simulated fights (not picked on
// paper) — the original formula applied the SAME per-level growth and
// Danger Class multiplier to every one of the six stats, and a level-10
// Uncommon/Normal creature came out with ~28 Accuracy/~30 Agility against a
// same-level player's own ~9/~7 (an unwinnable gap even before Attack/
// Defense/Health entered into it), while a level-25 Unique/Normal creature
// still ran away with the fight on Attack/Defense alone even after Speed/
// Accuracy/Agility were fixed. CREATURE_GROWTH_SCALE reins in Health/
// Attack/Defense's growth to be in the same ballpark as a player's own
// per-level growth (a Class's own growth rates are ~0.2-0.8 per stat per
// level; RarityWeight alone was 1-5 per level, before this).
const CREATURE_GROWTH_SCALE = 0.2;
// Accuracy/Agility/Speed deliberately DON'T scale off RarityWeight or
// Danger Class at all — they feed threshold-y, near-binary combat math
// (hit chance clamps at 10%/90%; Speed decides who acts first outright)
// where a modest numeric edge swings outcomes far more than the same-sized
// edge in Health/Attack/Defense, which just shifts damage/HP pools
// smoothly. A Unique World Boss should hit far harder and tank far more
// than a Common Normal creature — but not ALSO be several times more
// accurate/evasive/fast, or it becomes nearly unhittable and always acts
// first regardless of the player's own level. Instead they grow at a flat
// per-level rate (SECONDARY_STAT_GROWTH_PER_LEVEL) calibrated to roughly
// match a player's own average Accuracy/Agility/Speed growth (a Class's
// own growth rates are ~0.2-0.6 per stat per level) — Archetype is what
// differentiates them instead (a Skirmisher IS supposed to be quicker and
// more evasive than a Tank, at any rarity or danger class).
const SECONDARY_STAT_GROWTH_PER_LEVEL = 0.4;
function computeCreatureStats(creature, level) {
  const rarityWeight = spawnRarityWeight(creature.spawnRarity);
  const levels = Math.max(0, level - 1);
  const secondaryGrowth = levels * SECONDARY_STAT_GROWTH_PER_LEVEL;
  const scale = (base, statKey, floor, secondary) => {
    const g = secondary ? secondaryGrowth : levels * rarityWeight * CREATURE_GROWTH_SCALE;
    const d = secondary ? 1 : dangerClassStatMultiplier(creature.dangerClass, statKey); // v0.11: per-stat split
    return Math.max(floor, Math.round((((base || 0) + g) * archetypeMultiplier(statKey, creature.archetype)) * d));
  };
  return {
    hp: scale(creature.hp, "health", 1, false),
    atk: scale(creature.atk, "attack", 0, false),
    def: scale(creature.def, "defense", 0, false),
    spd: scale(creature.spd, "speed", 0, true),
    acc: scale(creature.acc, "accuracy", 0, true),
    agi: scale(creature.agi, "agility", 0, true),
  };
}
