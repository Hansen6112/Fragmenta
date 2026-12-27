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

// Phase 4 Step 4d addition (§2, 14 Dec): not every encounter spends its
// whole threat budget. Usually a HEAVY fill (70-100% of budget); about 1
// in 8 is deliberately LIGHT (25-50%), so an easy encounter can happen
// on its own merits (a real roll, not just "a low-cost anchor happened
// to spawn alone"). Named data, a tuning value for the gate -- same
// "starting values" spirit as LEVEL_BAND_THREAT_BUDGET and Fading's own
// Resolve numbers above.
const ENCOUNTER_FILL = { normal: [0.70, 1.00], light: [0.25, 0.50], lightChance: 0.125 };
function rollEncounterFillFraction() {
  const isLight = Math.random() < ENCOUNTER_FILL.lightChance;
  const [lo, hi] = isLight ? ENCOUNTER_FILL.light : ENCOUNTER_FILL.normal;
  return { fraction: lo + Math.random() * (hi - lo), isLight };
}

// Every non-scriptedOnly BESTIARY id sharing BOTH faction and group with
// the given template — the pool a pack/squad (or a Leader's underlings)
// draws from. Requires both fields to be actually set (an untagged
// creature never pools with another untagged one just because they're
// both undefined). Includes the template's own id, since duplicates are
// expected ("Wolf 1, Wolf 2, Ancient Wolf").
//
// 4d fix (Tyler, 14 Dec): a "solitary" member (the spawnGroup default
// for an untagged creature) never joins another creature's group, even
// one it shares the exact same faction+group with — "solitary" means
// its own power is the WHOLE encounter, every time, not just "it rolls
// no escort of its own." Checked on the CANDIDATE here, not the anchor
// — the anchor's own spawnGroup is what rollEncounterGroup itself gates
// on, below, before this function is even called.
function poolmatesFor(template) {
  if (!template || !template.faction || !template.group) return [];
  return Object.keys(BESTIARY).filter((id) => {
    const c = BESTIARY[id];
    if (!c || c.scriptedOnly) return false;
    if (c.faction !== template.faction || c.group !== template.group) return false;
    return (c.spawnGroup || "solitary") !== "solitary";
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
// Also carries a plain `isLightEncounter` property on the returned
// array itself (see rollEncounterFillFraction above) -- read by the sim
// harness only (tools/sim/sim_common.js wraps this function to observe
// it), never by combat.js or any other real game code, and deliberately
// NOT folded into state.combat: several frozen-fixture parity ledgers
// (tools/tests/phase1_step1*) do a full state.combat snapshot
// comparison against a pre-frozen string, so any new flat field there
// breaks every one of them on shape alone, independent of behavior.
//
// Phase 4 Step 4d (P4-1/§4 "4b. Encounter threat budget", 15 Dec; tag
// rules tightened 14 Dec per Tyler's own follow-up ruling, §1-2 below):
// THE REPLACEMENT for the old group-size roll. Escorts and underlings
// now come out of ONE shared threat budget (threatBudgetForLevel, sized
// to the PLAYER's level band) instead of two independent, additive
// rules (a weighted pack/squad size roll, PLUS a separate "+2
// underlings" for any Leader) that never looked at how strong the
// anchor itself already was:
// - The anchor's own cost (threatCostForCreature) is spent FIRST, out of
//   the same budget every escort draws from. A high-cost Boss/World-boss
//   anchor can eat most or all of its own band's budget just by
//   existing, leaving little or no room for extra members — fixing
//   "escorted bosses stop being 0%": the escort now comes out of the
//   anchor's own budget instead of being added on top of its full power.
// - `spawnGroup` fully GATES whether an anchor can draw company at all
//   (Tyler, 14 Dec — tightened from the first 4d cut, which let ANY
//   anchor with an eligible pool draw escorts regardless of its own
//   tag): "solitary" (the default for an untagged creature) always
//   spawns alone, period — its own power is the whole encounter, and it
//   never appears in anyone ELSE's group either (poolmatesFor, above).
//   "pack"/"squad" draw from the same faction+group pool as before,
//   including Leader/underling archetypes, now budget-gated instead of
//   an independent additive rule. A trivial lone Boss gets fixed by
//   RETAGGING it spawnGroup "squad" (content work, not this function),
//   not by forcing company onto something the Codex calls solitary.
// - An encounter doesn't always spend its WHOLE budget —
//   rollEncounterFillFraction rolls a fill target (usually 70-100%,
//   occasionally a deliberately light 25-50%) first, so an easy
//   encounter can happen on its own merits (§2).
// - Still capped by maxGroupSizeForLevel (today's hard body-count
//   ceiling, unchanged) — the budget decides how much total threat an
//   encounter can afford, the cap decides how many bodies can physically
//   be in it, same two-knob shape P4-4's own "not through party size"
//   framing describes.
// Every pick keeps its OWN natural Danger Class — never downgraded to
// fit the anchor's class (Gate 5B.8 Combat Testing Pass 3, Section 2) —
// and eligibility is enforced purely by excluding any pool member whose
// own levelRange doesn't cover this encounter's level or who outranks
// the anchor (same as before 4d; untouched below). If the eligible pool
// is smaller than the budget allows (or empty), the escort simply comes
// up short rather than looping forever or falling back to an ineligible
// pick.
function rollEncounterGroup(anchorId, level, playerLevel) {
  const template = BESTIARY[anchorId];
  const anchorDangerClass = (template && template.dangerClass) || DEFAULT_DANGER_CLASS;
  const members = [{ id: anchorId, dangerClass: anchorDangerClass }];
  if (!template || template.scriptedOnly) return members;
  // Tyler, 14 Dec: "solitary... Always spawns alone. Never draws
  // company... Its own power is the whole encounter." Checked BEFORE
  // ever looking at a pool — no budget, no fill roll, nothing: a
  // solitary anchor is simply never a multi-member encounter.
  const anchorSpawnGroup = template.spawnGroup || "solitary";
  if (anchorSpawnGroup === "solitary") return members;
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
  // Enemies audit, 18 Dec: a per-creature cap on top of the level-based
  // one above — e.g. Black Bear's own packs max out at 2, regardless of
  // how many a given level would otherwise allow. Scoped to the ANCHOR
  // only (template === BESTIARY[anchorId], above); a mixed group capping
  // how many of a capped creature join as escort is a follow-up, not
  // needed for Black Bear today (it's the sole `pack` member of its own
  // `bear` group, so nothing else could draw it as an escort pick).
  const cap = Math.min(maxGroupSizeForLevel(playerLevel != null ? playerLevel : encounterLevel), template.maxGroupSize || Infinity);
  const effectiveLevel = playerLevel != null ? playerLevel : encounterLevel;
  const totalBudget = threatBudgetForLevel(effectiveLevel);
  const { fraction: fillFraction, isLight } = rollEncounterFillFraction();
  members.isLightEncounter = isLight;
  let remainingBudget = totalBudget * fillFraction - threatCostForCreature(template);
  const cheapestPoolCost = Math.min(...pool.map((id) => threatCostForCreature(BESTIARY[id])));
  // Bounded attempt count, not an unconditional while(true): a random
  // pick can land on an unaffordable pool member several times in a row
  // even when a cheaper one exists, so this guards against spinning
  // indefinitely on bad luck alone, same spirit as "the squad simply
  // comes up short" above.
  let attempts = 0;
  const maxAttempts = pool.length * 10 + 10;
  while (members.length < cap && remainingBudget >= cheapestPoolCost && attempts < maxAttempts) {
    attempts++;
    const candidate = pickNatural();
    const cost = threatCostForCreature(BESTIARY[candidate.id]);
    if (cost > remainingBudget) continue;
    members.push(candidate);
    remainingBudget -= cost;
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

// Phase 4 Step 4d (P4-1/§4 "4b. Encounter threat budget", 15 Dec): "Each
// creature has a threat cost from its solved power." Tyler, 14 Dec:
// "Threat cost stays a placeholder until the first real solver run" --
// this reuses DANGER_CLASS_STAT_MULTS' own Health column (the same
// cost for every creature in a given Danger Class, not yet anything
// per-creature) as that placeholder: the column already calibrated (via
// tools/combatsim.js, not picked on paper) to "carry the full ratio
// between the bands' kill times," the best single number this codebase
// has today for "how much of a bigger deal is this creature."
//
// PLANNED CHANGE (not yet made): once the solver's first real run
// ships, this reads each creature's own SOLVED power instead -- worked
// out automatically, not hand-maintained here -- so two creatures in
// the same Danger Class can cost differently once their own solved
// stats actually differ. A creature added later gets its own real cost
// the first time it goes through the solver (Phase 5); until then, it
// falls back to this same placeholder.
function threatCostForCreature(creature) {
  return dangerClassStatMultiplier((creature && creature.dangerClass) || DEFAULT_DANGER_CLASS, "health");
}

// The total threat an encounter can spend (anchor + every escort/
// underling together), sized to the PLAYER's level band -- "smaller at
// low levels," same banding shape as GROUP_SIZE_CAP_BY_LEVEL above, but
// a separate table: that one caps how many BODIES can ever join (a hard
// ceiling regardless of budget -- "still capped by the band's group
// size"), this one caps how much combined THREAT they can represent.
// Starting values for the gate (like Fading's own Resolve numbers) --
// chosen so a Boss anchor's own cost (7.0) already consumes most of
// the budget even at the top band, leaving little or no room for extra
// escorts (fixing "escorted bosses stop being 0%": the escort now comes
// OUT OF the anchor's own budget instead of being added on top of its
// full power), while a cheap Normal anchor (1.0) has plenty of room
// left for company at any band past the forced-solo window.
const LEVEL_BAND_THREAT_BUDGET = [
  { maxLevel: 2, budget: 1.0 },
  { maxLevel: 5, budget: 2.0 },
  { maxLevel: 10, budget: 4.0 },
  { maxLevel: 15, budget: 9.0 },
  { maxLevel: Infinity, budget: 15.0 },
];
function threatBudgetForLevel(level) {
  const row = LEVEL_BAND_THREAT_BUDGET.find((r) => (level || 1) <= r.maxLevel);
  return row ? row.budget : LEVEL_BAND_THREAT_BUDGET[LEVEL_BAND_THREAT_BUDGET.length - 1].budget;
}

// Spawn Rarity -> { levelMin/levelMax (today's own FLAT rarity-band
// FALLBACK, used only for a creature with no `levelRange` of its own
// yet — see levelRangeForCreature below; inclusive at both ends, the
// small overlaps at 5/10/15 intentional, a smooth handoff rather than a
// hard cliff), spawnFrequency (Phase 4 P4-8, 12 Dec: how often a
// creature of this rarity is picked among an ELIGIBLE pool — commons
// most often, rarer tiers less; starting values for the gate, same as
// Fading's own Resolve numbers). Unique has no ceiling (levelMax:
// Infinity) — nothing above it exists.
//
// Step 2b (Phase 4 enemy-tuning handoff, 12 Dec approved / 27 Dec
// applied): this table used to also carry a `weight` field (a per-level
// stat growth RATE, 1-5 by rarity) that computeCreatureStats folded
// into every creature's hp/atk/def growth. Removed along with that use
// — Danger Class + level alone drive enemy power now that the Step 4c
// power solver re-derives stats that way, exactly what this comment
// block's own 12 Dec note already said would happen; a creature's
// rarity still governs WHEN it can appear (spawnFrequency, the
// levelMin/levelMax fallback) but no longer how much it scales once it
// does.
const SPAWN_RARITIES = {
  common: { levelMin: 1, levelMax: 5, spawnFrequency: 50 },
  uncommon: { levelMin: 5, levelMax: 10, spawnFrequency: 25 },
  rare: { levelMin: 10, levelMax: 15, spawnFrequency: 12 },
  epic: { levelMin: 15, levelMax: 19, spawnFrequency: 6 },
  unique: { levelMin: 20, levelMax: Infinity, spawnFrequency: 3 },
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
// Base") into the actual stats a specific leveled, archetyped,
// danger-classed encounter uses. Health/Attack/Defense:
//   Final = (Species Base + (Level-1) * CREATURE_GROWTH_SCALE) * Archetype Mult * Danger Class Stat Mult (v0.11: per-stat, see DANGER_CLASS_STAT_MULTS)
// Speed/Accuracy/Agility (see SECONDARY_STAT_GROWTH_PER_LEVEL below):
//   Final = (Species Base + (Level-1) * SECONDARY_STAT_GROWTH_PER_LEVEL) * Archetype Mult
// Health is floored at 1 (a creature can't exist at 0 Health); every other
// stat floors at 0 rather than 1, since some creatures are intentionally
// harmless or immobile (e.g. Vaelorn's atk: 0).
//
// Step 2b (Phase 4 enemy-tuning handoff, 12 Dec approved / 27 Dec
// applied): Health/Attack/Defense's growth used to ALSO multiply by
// spawnRarityWeight (1-5 by rarity, SPAWN_RARITIES' own former `weight`
// field) -- removed. Danger Class + level are now the only levers that
// scale a creature's power; rarity still governs when a creature can
// appear (spawnFrequency, the levelMin/levelMax fallback) and nothing
// else. This was a deliberate, reported rebalance, not a quiet
// side-effect: every non-Common creature's own growth term drops
// (a Unique's was 5x a Common's; now every rarity grows at the same
// rate), which is exactly the kind of change boss_sweep's own
// before/after comparison exists to surface. CREATURE_GROWTH_SCALE's
// own value is UNCHANGED by this -- retuning it, if the before/after
// numbers call for it, is its own separate decision, not folded in
// here.
//
// CREATURE_GROWTH_SCALE was tuned against actual simulated fights (not
// picked on paper) -- the original formula applied the SAME per-level
// growth and Danger Class multiplier to every one of the six stats, and
// a level-10 Uncommon/Normal creature came out with ~28 Accuracy/~30
// Agility against a same-level player's own ~9/~7 (an unwinnable gap
// even before Attack/Defense/Health entered into it), while a level-25
// Unique/Normal creature still ran away with the fight on Attack/
// Defense alone even after Speed/Accuracy/Agility were fixed.
// CREATURE_GROWTH_SCALE reins in Health/Attack/Defense's growth to be in
// the same ballpark as a player's own per-level growth (a Class's own
// growth rates are ~0.2-0.8 per stat per level).
const CREATURE_GROWTH_SCALE = 0.2;
// Accuracy/Agility/Speed deliberately DON'T scale off rarity or Danger
// Class at all — they feed threshold-y, near-binary combat math (hit
// chance clamps at 10%/90%; Speed decides who acts first outright)
// where a modest numeric edge swings outcomes far more than the same-sized
// edge in Health/Attack/Defense, which just shifts damage/HP pools
// smoothly. A World Boss should hit far harder and tank far more than a
// Normal creature — but not ALSO be several times more accurate/evasive/
// fast, or it becomes nearly unhittable and always acts first regardless
// of the player's own level. Instead they grow at a flat per-level rate
// (SECONDARY_STAT_GROWTH_PER_LEVEL) calibrated to roughly match a
// player's own average Accuracy/Agility/Speed growth (a Class's own
// growth rates are ~0.2-0.6 per stat per level) — Archetype is what
// differentiates them instead (a Skirmisher IS supposed to be quicker
// and more evasive than a Tank, at any danger class).
const SECONDARY_STAT_GROWTH_PER_LEVEL = 0.4;
function computeCreatureStats(creature, level) {
  const levels = Math.max(0, level - 1);
  const secondaryGrowth = levels * SECONDARY_STAT_GROWTH_PER_LEVEL;
  const scale = (base, statKey, floor, secondary) => {
    const g = secondary ? secondaryGrowth : levels * CREATURE_GROWTH_SCALE;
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
