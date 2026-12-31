/*
 * FRAGMENTA — Game State
 */

// v0.11 combat retune: base Attack 5 -> 12 and base Magic 3 -> 8 (both
// before PLAYER_STAT_SCALE, below). The codex creatures were measured
// ~2x too tough for a level 1-10 character and about right by level 15+:
// early-game damage is base-stat dominated while late-game damage is
// gear dominated, so raising the BASE lifts the early end of the curve
// far more than the late end, flattening the mismatch instead of
// shifting it.
const BASE_ATK = 12;
const BASE_DEF = 2;
const BASE_HEALTH = 20;
const BASE_MAGIC = 8; // v0.11 — see BASE_ATK above
const BASE_KNOWLEDGE = 3;
const BASE_SPEED = 5;
const BASE_ACCURACY = 5;
const BASE_AGILITY = 5;

// v0.11 combat retune: the player's combat-stat scale. Before this, a
// level-3 character had ~26 Health and hit for ~6, while the hand-
// authored Enemy Codex creatures at the same level carried 50-80 Health
// and 15+ Attack — the two sides were authored on different scales. 2x is
// the value at which the codex's own authored Health lands, on median,
// almost exactly in its Danger Class band (measured with tools/
// combatsim.js — see the v0.11 notes there). Rather
// than shrinking every codex creature down to the player's scale (which
// left early enemies at 1-20 Health, where a single crit or miss decides
// the whole fight and archetype identity has no room to show), the
// player's own Attack/Defense/Health/Magic come up to the codex's scale.
//
// Applied ONCE, at the stat-total level: everything summed into
// atk/def/maxHealth/magic in recomputeStats (base, Race, point-buy,
// growth, gear, set bonuses) and recomputeAllyStats is multiplied by it,
// and flat in-combat bonuses (Regalia stacks, potion/tactic buffs) go
// through flatStat(). Item and set data stay authored in "stat points";
// the tooltip shows the scaled value (formatItemBonuses) so what an item
// says it gives is what it actually gives. Speed/Accuracy/Agility/
// Knowledge are NOT scaled — they feed hit-chance/initiative thresholds
// and Knowledge gates, which are scale-free comparisons.
const PLAYER_STAT_SCALE = 2;
const SCALED_COMBAT_STATS = { atk: true, def: true, health: true, magic: true };
function scaledStat(statKey, value) {
  return SCALED_COMBAT_STATS[statKey] ? Math.round(value * PLAYER_STAT_SCALE) : value;
}
function flatStat(value) {
  return Math.round(value * PLAYER_STAT_SCALE);
}
// Kabal Discipline's Kabal Training (23 Dec): a node can declare
// flatStatBonusByRank ({ stat, amountByRank }) for a flat raw-stat
// bonus that scales with its own learned rank, read generically here
// rather than naming any one node by id -- same "effect lives on a
// generic node field" convention as immuneTo/grantsSecondaryElementChoice
// (abilitytrees.js). Only Kabal Training declares it today; recomputeStats
// below is the only caller, same spot every other flat-addend
// (magicBoost, soulLedgerMagicBonus, ...) already lives.
function treeFlatStatBonus(state, statKey) {
  let total = 0;
  for (const nodeId of Object.keys(state.learnedNodes || {})) {
    const rank = state.learnedNodes[nodeId];
    if (!(rank > 0)) continue;
    const node = findAnyClassTreeNode(nodeId);
    const cfg = node && node.flatStatBonusByRank;
    if (!cfg || cfg.stat !== statKey) continue;
    total += cfg.amountByRank[Math.min(rank, cfg.amountByRank.length) - 1];
  }
  return total;
}

// Fatigue: how many days without a full sleep before each debuff kicks
// in. Checked from most-severe down so the worst applicable tier wins.
// Player-only — allies don't track their own time independently.
const FATIGUE_TIERS = [
  { minDays: 3, id: "dead_man_walking", label: "Dead Man Walking", mult: 0.5 },
  { minDays: 2, id: "exhausted", label: "Exhausted", mult: 0.8 },
  { minDays: 1, id: "tired", label: "Tired", mult: 0.9 },
];

function fatigueTierForDays(daysSinceSleep) {
  return FATIGUE_TIERS.find((t) => daysSinceSleep >= t.minDays) || null;
}

function fatigueTier(state) {
  return fatigueTierForDays(state.day - state.lastSleptDay);
}

// Party Cap request (Tyler, 6 Nov): the player plus at most this many
// companions — a party of four by design — enforced in recruitAlly
// below. Nothing previously enforced this; the Expected-Gear rerun's
// "largest party" cell (player + 5) described a party that can't
// actually exist in the shipped game.
const MAX_PARTY_ALLIES = 3;

// ---- Injury System v0.2 ("downed, not dead," rally, and the injuries a
// survived down leaves behind) ----
//
// Placeholder numbers below are the spec's own (v0.2) worked figures,
// used verbatim, not this implementation's invention: minor -10%/severe
// -25% stat penalty, 3 max injury slots, 6 max injuryLoad (3 severe =
// the 7th fall), and the level-15 cost examples (70/205 gold) the cure
// cost formulas reproduce exactly.
const INJURY_MINOR_PENALTY = 0.10; // -10% to the one stat a minor injury targets
const INJURY_SEVERE_PENALTY = 0.25; // -25% to the one stat a severe injury targets
const INJURY_MAX_SLOTS = 3; // D2: at most 3 injuries held at once
const INJURY_MAX_LOAD = 6; // D3: 3 severe injuries' worth — the 7th fall kills you

// Combat Rebuild Phase 4, Step 4a: Fading, the ally buffer before death
// (spec v0.2 P4-2/P4-3) — replaces the old instant-death-at-0-HP model
// (combat.js's killAlly) with a counted, visible countdown. An ally at 0
// HP falls and begins Fading (ally.fading = true, HP stays 0) instead of
// dying outright; every hit that lands on it while fading spends one
// Resolve mark and inflicts an injury, and only a hit with no Resolve
// left actually kills it. A mercenary has none, so the next hit after a
// fall kills them (Tyler, 28 Dec 2026). FADING_RESOLVE is keyed by `allyType`
// ("companion" | "mercenary", ALLY_DEFS' own field) — data, so the
// starting values are the gate's own tuning input (P4-1), not hardcoded
// into the mechanic. FADING_TARGET_WEIGHT is how likely an enemy is to go
// for a fallen ally compared with a standing one (pickEnemyAttackTarget,
// combat.js): mercenaries most, companions less.
const FADING_RESOLVE = { companion: 3, mercenary: 0 };
const FADING_TARGET_WEIGHT = { companion: 0.35, mercenary: 0.6 };
function fadingResolveFor(allyType) {
  return FADING_RESOLVE[allyType] != null ? FADING_RESOLVE[allyType] : FADING_RESOLVE.mercenary;
}
function fadingTargetWeightFor(allyType) {
  return FADING_TARGET_WEIGHT[allyType] != null ? FADING_TARGET_WEIGHT[allyType] : FADING_TARGET_WEIGHT.mercenary;
}

// Injury groups (spec §6) — damage type -> group, and each group's 2-3
// mechanical slots. The slot names below ARE the spec's own table
// ("fractured arm," "cracked ribs," ...) — flavor/writing is explicitly
// deferred to a later pass, but these aren't this implementation's own
// placeholders, they're copied straight from the spec.
const INJURY_GROUPS = {
  trauma: { damageTypes: ["physical", "force", "earth"], slots: ["fractured_arm", "cracked_ribs", "broken_leg"] },
  laceration: { damageTypes: ["bleed"], slots: ["deep_gash", "torn_tendon"] },
  burns: { damageTypes: ["fire", "lightning"], slots: ["burned_hands", "seared_skin"] },
  corrosion: { damageTypes: ["acid"], slots: ["acid_eaten_flesh", "damaged_eyes"] },
  exposure: { damageTypes: ["water", "air"], slots: ["frostbite", "fluid_filled_lungs"] },
  displacement: { damageTypes: ["transportation"], slots: ["dislocation_sickness", "fractured_mind"] },
};

// Built FROM INJURY_GROUPS (not hand-duplicated) so damage type -> group
// can't silently drift out of sync with group -> damage types.
const DAMAGE_TYPE_TO_INJURY_GROUP = {};
for (const [groupId, groupDef] of Object.entries(INJURY_GROUPS)) {
  for (const dt of groupDef.damageTypes) DAMAGE_TYPE_TO_INJURY_GROUP[dt] = groupId;
}

// Slot id ("<group>_<slot>" — matches the spec's own worked example id,
// "trauma_fractured_arm") -> { group, stat, name }. `stat` is the ONE
// stat recomputeStats docks for this slot; "maxHealth" is new ground
// fatigue never touches (see recomputeStats below).
const INJURY_SLOT_DEFS = {
  trauma_fractured_arm: { group: "trauma", stat: "atk", name: "Fractured Arm" },
  trauma_cracked_ribs: { group: "trauma", stat: "maxHealth", name: "Cracked Ribs" },
  trauma_broken_leg: { group: "trauma", stat: "speed", name: "Broken Leg" },
  laceration_deep_gash: { group: "laceration", stat: "maxHealth", name: "Deep Gash" },
  laceration_torn_tendon: { group: "laceration", stat: "agility", name: "Torn Tendon" },
  burns_burned_hands: { group: "burns", stat: "accuracy", name: "Burned Hands" },
  burns_seared_skin: { group: "burns", stat: "def", name: "Seared Skin" },
  corrosion_acid_eaten_flesh: { group: "corrosion", stat: "def", name: "Acid-Eaten Flesh" },
  corrosion_damaged_eyes: { group: "corrosion", stat: "accuracy", name: "Damaged Eyes" },
  // Frostbite's own id is unchanged — only its group moves, from
  // "exposure" to the new "frost" group below (Damage Types spec v1.0
  // step 2 follow-ups, A1: Tyler's Reference document, 12 Nov 2026 —
  // "every shipped injury keeps its id; only its group changes
  // (Frostbite)"). `.group` here is unread by anything except this
  // object's own definition (recomputeStats/injurySlotName key off
  // `.stat`/`.name` only), so updating it changes no behavior on its
  // own — it's the NEW INJURY_GROUPS_V2 (js/data/damagetypes.js), not
  // this field, that actually decides which group a down maps a
  // Frost-type hit into once DAMAGE_TYPES_V2 is on.
  exposure_frostbite: { group: "frost", stat: "speed", name: "Frostbite" },
  exposure_fluid_filled_lungs: { group: "exposure", stat: "magic", name: "Fluid-Filled Lungs" },
  displacement_dislocation_sickness: { group: "displacement", stat: "agility", name: "Dislocation Sickness" },
  displacement_fractured_mind: { group: "displacement", stat: "magic", name: "Fractured Mind" },

  // The 23 new injuries (Damage Types spec v1.0 step 2 follow-ups, A1):
  // working names from Tyler's Reference document — Narrative owns the
  // final names (T11's own note). Unreachable while DAMAGE_TYPES_V2 is
  // off (nothing in the old 6-group INJURY_GROUPS roll path can ever
  // award one of these ids), so adding them here is a pure data
  // addition with no behavior change until the switch is on and
  // INJURY_GROUPS_V2 (js/data/damagetypes.js) actually rolls into them.
  laceration_severed_grip: { group: "laceration", stat: "accuracy", name: "Severed Grip" },
  puncture_pierced_shoulder: { group: "puncture", stat: "atk", name: "Pierced Shoulder" },
  puncture_punctured_lung: { group: "puncture", stat: "maxHealth", name: "Punctured Lung" },
  puncture_lodged_arrowhead: { group: "puncture", stat: "agility", name: "Lodged Arrowhead" },
  burns_smoke_scarred_lungs: { group: "burns", stat: "magic", name: "Smoke-Scarred Lungs" },
  shock_nerve_tremor: { group: "shock", stat: "accuracy", name: "Nerve Tremor" },
  shock_scrambled_reflexes: { group: "shock", stat: "speed", name: "Scrambled Reflexes" },
  shock_arrhythmia: { group: "shock", stat: "maxHealth", name: "Arrhythmia" },
  frost_numbed_fingers: { group: "frost", stat: "atk", name: "Numbed Fingers" },
  frost_brittle_bones: { group: "frost", stat: "def", name: "Brittle Bones" },
  exposure_burst_eardrum: { group: "exposure", stat: "agility", name: "Burst Eardrum" },
  exposure_waterlogged_wounds: { group: "exposure", stat: "maxHealth", name: "Waterlogged Wounds" },
  corrosion_dissolved_grip: { group: "corrosion", stat: "atk", name: "Dissolved Grip" },
  toxin_lingering_venom: { group: "toxin", stat: "maxHealth", name: "Lingering Venom" },
  toxin_nerve_damage: { group: "toxin", stat: "agility", name: "Nerve Damage" },
  toxin_weakened_blood: { group: "toxin", stat: "atk", name: "Weakened Blood" },
  rot_necrotic_wound: { group: "rot", stat: "maxHealth", name: "Necrotic Wound" },
  rot_withered_limb: { group: "rot", stat: "atk", name: "Withered Limb" },
  rot_grave_chill: { group: "rot", stat: "speed", name: "Grave Chill" },
  displacement_unanchored: { group: "displacement", stat: "def", name: "Unanchored" },
  soul_hollowed_soul: { group: "soul", stat: "magic", name: "Hollowed Soul" },
  soul_spirit_scar: { group: "soul", stat: "maxHealth", name: "Spirit Scar" },
  soul_haunted: { group: "soul", stat: "accuracy", name: "Haunted" },
};

function injurySlotName(id) {
  const slot = INJURY_SLOT_DEFS[id];
  return slot ? slot.name : id;
}

// injuryLoad (spec §4): each minor injury counts 1, each severe counts 2
// — 0 to INJURY_MAX_LOAD (6).
function injuryLoad(state) {
  return (state.injuries || []).reduce((sum, inj) => sum + (inj.severity === "severe" ? 2 : 1), 0);
}

// Town healer cure cost/time placeholders (spec §7). At level 15 these
// reproduce the spec's own worked examples exactly: minor 10+15*4=70
// gold/1 hour, severe 25+15*12=205 gold/overnight.
function injuryCureCost(state, severity) {
  return severity === "severe" ? 25 + state.level * 12 : 10 + state.level * 4;
}
function injuryCureMinutes(severity) {
  return severity === "severe" ? 480 : 60; // overnight (D13: counts as a full sleep) vs. 1 hour
}

// Save format version, stamped into every save by toJSON. Bump it whenever
// the save shape changes in a way fromJSON needs to know about.
const SAVE_KEY = "fragmenta_save";
const SAVE_VERSION = 2;

// Renamed registry keys: { oldId: newId }. Whenever a LOCATIONS or
// ALLY_DEFS key is renamed (the sylmae/sylmere, orethmare/drathmere class
// of fix), add the old -> new pair here so existing saves follow the rename
// instead of pointing at an id that no longer exists (which crashes every
// command that reads currentLocation()).
const SAVE_KEY_MIGRATIONS = {
  locations: {},
  allies: {},
};

// Single source of truth for the nested state objects that used to be
// spelled out separately in the constructor, applyCreation, and fromJSON.
// fromJSON merges a save's copy over these, so a save written before a
// sub-field existed still gets that field's default instead of undefined.
function defaultArenaState() {
  return {
    participant: false, // gated by talking to the Game Master at Zuevaron's Grand Ovum
    reputation: 0,
    rank: "copper",
    streak: 0, // consecutive wins — resets to 0 on any loss
    championDefeated: false,
    championHintGiven: false, // gates the "you've earned a shot at the Champion" line to once
    tournamentRound: 0, // >0 while mid-tournament — 0 means no tournament in progress
    tournamentTotal: 0,
    tournamentPurseAccrued: 0, // gold banked so far this tournament, doubled on a full clear
  };
}

function defaultKabalRoute() {
  return {
    engagementCount: 0, // +1 per completed quest flagged Kabal-story (none exist yet)
    supportedKabal: false,
    attemptedConspirator: false,
    turnedCabalAgainstPrimus: false,
    killedPrimusInAmbush: false,
    civilWarWon: false,
    rallyShardsCollected: false,
    rallyShardsTurnedIn: false,
    activelyOpposedCabal: false,
    huntedCabalMembers: false,
    collectedAnyShards: false,
    shardsHandedOver: false,
    foughtBack: false,
    terminalReached: null, // set once, by either the Override or the one-time gate — see checkMajorisOverride/evaluateMainQuestGate
  };
}

class GameState {
  constructor() {
    this.playerName = "Wanderer";
    this.race = null;
    this.origin = null;
    this.class = null;
    this.pointBuy = {}; // stat -> extra points allocated at creation, see applyCreation
    this.scoutDeepenBonus = 0; // Scout-only level-15 "Deepen" choice: flat permanent bonus added to speed/accuracy/agility (v0.10 — was a multiplier, matched to Mage's flat +6 magicBoost instead)
    this.nation = "sanguivorum";
    this.location = "zuevaron";
    this.level = 1;
    this.xp = 0;
    // Knowledge removal item 6b, Category A: skill points, separate
    // from ability points (unchanged: 1/level 2-25). 1 earned at
    // creation; gainXp's level-up loop grants the rest (every odd
    // level 3-25, plus one extra each at 10 and 12 -- 15 total by the
    // level cap, see skillPointsEarnedAtLevel below). Spent on
    // profession ranks (data/professions.js) via the `profession`
    // command -- no profession mechanic exists yet beyond the rank
    // number itself (Category A's own gates aren't built: nothing
    // currently reads a profession rank at all).
    this.skillPoints = 1;
    this.professionRanks = {}; // PROFESSIONS id -> rank (0-PROFESSION_MAX_RANK); an absent key means rank 0
    this.professionRank5Quests = {}; // PROFESSIONS id -> true once that profession's own rank-5 quest is done; no such quest exists yet, so every rank 5 is unreachable today -- a structural stub, not a design decision
    // Ability Tree Framework (Tree Rules handoff, 23 Dec), step 2:
    // ability points, separate from skillPoints above -- 1 per level,
    // every level from 2 to 25 (24 total; denser than skillPoints' own
    // odd-level cadence, and starts one level earlier). 0 at creation;
    // gainXp's level-up loop grants the rest (abilityPointsEarnedAtLevel,
    // engine/leveling.js, same cross-checked-by-test-only discipline as
    // skillPointsEarnedAtLevel). Spent via `train` (engine/
    // abilitytrees.js's learnNode) raising an ability-tree node's rank.
    this.abilityPoints = 0;
    this.learnedNodes = {}; // ability-tree node id -> rank (0/absent = not learned); respec (step 4) resets this to {} and refunds abilityPoints in full
    this.passives = []; // every learned node's own id, kept in sync by learnNode/respec -- read by the modifier registry's sourceActiveOn (source.kind "passive", js/data/modifiers.js)
    // Bulwark's Steadfast (23 Dec): status ids a learned node declares via
    // its own `immuneTo` field, unioned in by learnNode the same way
    // `passives` is, cleared by respec the same way. isStatusImmune
    // (js/data/damagetypes.js) already reads holder.statusImmune as a
    // plain array -- nothing declared it for the player before now, so
    // this is the first real write to it, not a new check.
    this.statusImmune = [];
    // Ability Tree Framework step 3 (23 Dec): a secret tree's own
    // discovery is PERMANENT -- a respec never re-locks it (step 4).
    // An advanced tree's story flag is set once by content (or, until
    // real content exists, by the dev-only `unlockflag` command) and
    // never cleared; the OTHER half of an advanced tree's own unlock
    // (~8 points already spent in its related base tree) is a live
    // check against learnedNodes, not a flag, so it can newly fail
    // again after a respec.
    this.discoveredTrees = {}; // ability-tree id -> true once discovered
    this.unlockedAdvanced = {}; // story-flag id -> true once set
    this.atk = BASE_ATK;
    this.def = BASE_DEF;
    this.maxHealth = BASE_HEALTH;
    this.health = BASE_HEALTH;
    this.magic = BASE_MAGIC;
    this.knowledge = BASE_KNOWLEDGE;
    this.speed = BASE_SPEED;
    this.accuracy = BASE_ACCURACY;
    this.agility = BASE_AGILITY;
    this.magicBoost = 0; // permanent bonus from the level-15 "deepen primary" choice
    this.primaryElement = null;
    this.secondaryElement = null;
    this.tertiaryElement = null; // Conduit Ascendant's (Artifact) additional element, beyond the normal two
    // Player Abilities Engine Build List item 4 (element riders / active
    // element, 23 Dec): starts as primaryElement (set alongside it in
    // beginCharacter); switchActiveElement (engine/combat.js) is the only
    // other writer. Never random -- replaces pickElement's own random
    // alternation only once a real ability calls the new dispatcher; pickElement
    // itself is untouched by this item, so nothing live changes yet.
    this.activeElement = null;
    this.battleScholarBonus = 0; // Battle Scholar's (Artifact) permanent post-combat Knowledge, capped +50
    this.livingLegacyBonus = 0; // Living Legacy's (Artifact) permanent post-Elite-kill max Health, capped +100
    this.soulLedgerCount = 0; // Soul Ledger's (Divine Regalia) whole-game, uncapped kill counter
    this.soulLedgerHealthBonus = 0; // Soul Ledger's chosen permanent +Health, uncapped
    this.soulLedgerMagicBonus = 0; // Soul Ledger's chosen permanent +Magic, uncapped
    this.soulLedgerDefBonus = 0; // Soul Ledger's chosen permanent +Defense, uncapped
    this.archiveEternalSeen = []; // Archive Eternal's (Divine Regalia) whole-game list of recorded creature "species" keys
    this.archiveEternalKnowledgeBonus = 0; // Archive Eternal's permanent +1 Knowledge per new species, uncapped
    this.stealthMod = 0;
    this.gold = 25;
    this.inventory = ["a traveler's cloak", "a half-empty waterskin", "a few days' rations"];
    this.equipment = emptyEquipment();
    this.day = 1;
    this.hour = 8; // world clock — see engine/time.js's advanceTime/getDaypart
    this.minute = 0;
    this.lastSleptDay = 1; // last day a full 'sleep' was completed — see fatigueTier below
    this.subLocation = null; // key into the current city's `sublocations` (see world.js), null = the city's main square/gate
    this.flags = {};
    this.visited = new Set();
    // Bestiary ids the player has actually fought — powers the Lore tab's
    // Enemies category (engine/parser.js's buildLoreMenu), which only
    // lists a creature once you've encountered it. Populated in
    // combat.js's startCombat, one entry per distinct creature type
    // faced (a pack fight can add several at once).
    this.encounteredCreatures = new Set();
    // Apothecary crafting (data/recipes.js/schematics.js, engine/
    // crafting.js): document-gated unlocks a 'learn'ed item adds a key to
    // (see parser.js's cmdLearn) — knowledgeReq-gated recipes need no
    // entry here at all, just enough state.knowledge.
    this.knownRecipes = new Set();
    this.knownSchematics = new Set();
    this.combat = null; // { creatureId, hp, name } when engaged
    this.knownFragments = 0;
    this.reputation = initialReputation(); // factionId -> -100..100, all 0 until an Origin is applied
    this.activeJobs = [];
    // Hunt/Track (engine/parser.js's cmdHunt/cmdChoose, data/jobs.js's
    // trackSequence): { jobId, stepIndex } while mid-sequence, else null.
    // Not under `flags` (unlike the boolean pendingXChoice convention)
    // since it carries structured data — same reasoning as arena/party
    // below being their own top-level fields.
    this.activeTrack = null;
    // Dungeon Delve (data/dungeons.js, engine/dungeon.js): null outside a
    // run. Set at entry: { difficulty, entryLocation, floors, currentFloorIndex,
    // currentRoomIndex, torchHoursRemaining, floorsSinceRation, lootGainedThisRun,
    // goldGainedThisRun }. Plain nested object, not under `flags` — same
    // reasoning as activeTrack above (structured data, not a boolean).
    this.activeDungeon = null;
    // Main Quest Routing Tree (engine/kabalroute.js) — the flag/variable
    // schema the one-time gate-evaluation pass reads at the (not-yet-
    // built) world-clock's "final act begins" trigger, plus whatever the
    // Global Override (majorisEquippedCount, computed live from
    // state.equipment — see kabalroute.js) has already resolved. Kept as
    // one grouped object rather than loose top-level fields, same
    // reasoning as activeDungeon/activeTrack above. terminalReached is
    // null until either the Global Override fires (checked continuously,
    // can happen at any point in play) or the one-time gate is evaluated
    // — once set, it never changes.
    this.kabalRoute = defaultKabalRoute();
    // Investigate mini-game (engine/investigations.js). activeInvestigation
    // is structured data (not under flags — same reasoning as activeTrack/
    // activeDungeon/kabalRoute above), null outside a conversation:
    // { questId, targetId, nodeIndex, pointsSoFar }. investigationProgress
    // is durable and separate — { [questId]: { [targetId]: pointsEarned } }
    // — since a mission's several targets are each one-shot conversations
    // that need to accumulate toward one combined hunt bonus over time,
    // long after any single conversation has ended and activeInvestigation
    // has gone back to null.
    this.activeInvestigation = null;
    this.investigationProgress = {};
    this.boards = {}; // locationId -> { jobs: [...], lastRefresh: day }
    this.shops = {}; // locationId -> { stock: [...itemNames], lastRefresh: day } — see engine/shop.js
    this.party = []; // recruited allies — see recruitAlly/recomputeAllyStats below
    // Formation spec v0.1 step 1 (engine/formation.js): persisted
    // player-side position preferences, set by the `formation` command
    // and surviving between fights ("the player sets a formation
    // outside combat, and it persists"). Keyed by "player" or an
    // ally's defId -> a position id ("F1".."B3"); an unset key falls
    // back to automatic placement. Empty means "fully automatic."
    this.formation = {};
    this.fallenAllies = []; // { defId, name, level, diedDay, relationship } — bodies sent to the Sanctuary, awaiting revival (see parser.js)
    // Append-only record of every death in this run — player and allies —
    // for anything that later needs to know what happened (the multi-ending
    // gate, companion epilogues). Entries: { id, kind: "player"|"ally",
    // defId?, name, day, location, cause, resolution? }. Never pruned:
    // reviving an ally adds a resolution, it doesn't erase the death.
    this.deathLog = [];
    // Stable identity for this character across saves/reloads, so the
    // separate death ledger (recordPlayerDeath) can be matched back to it.
    this.runId = null;
    this.divineFavor = 0; // standing with the Pantheon's god of Death and Renewal — one of three revival paths
    // The Grand Ovum (engine/arena.js) — Ovum Reputation ("Fame") is a
    // hidden 0-100 tracker, entirely separate from the nation `reputation`
    // above; only ever shown to the player through the rank it crosses
    // into, never as a raw number.
    this.arena = defaultArenaState();
    // Injury System v0.2 — persistent, player-only (D8: stored per
    // combatant so allies can get their own list later with no rework).
    // At most INJURY_MAX_SLOTS (3) entries: { id, group, severity:
    // "minor"|"severe", acquiredDay, sourceDamageType, fieldTreated }.
    // Never cleared by resting (D4) — only a town healer (cmdHeal) or an
    // Apothecary field-treatment consumable (injuryDowngrade, severe-
    // only, once per entry) touches this array.
    this.injuries = [];
  }

  // Adds a new party member from ALLY_DEFS, at the player's current level,
  // with empty gear and an aggressive default stance. Returns null (and
  // adds nothing) if that ally is already in the party, the id is
  // unknown, or the party is already at MAX_PARTY_ALLIES — the caller
  // (parser.js's cmdRecruit, maybeTalkToKessa, cmdRevive; arena.js's
  // acceptHadrianOffer) is responsible for any recruitment gating and for
  // turning a null return into a clear message; this just does the
  // actual joining.
  // `opts.revived`: a Sanctuary revival (parser.js's cmdRevive) — skips the
  // ally's starting gear (it already went back to the pack when they fell;
  // re-issuing it duplicated it on every death/revive cycle) and restores
  // the relationship value they had when they died.
  recruitAlly(defId, opts = {}) {
    if (!ALLY_DEFS[defId] || this.party.some((a) => a.defId === defId)) return null;
    // Party-cap request: the player plus MAX_PARTY_ALLIES companions, a
    // party of four (Tyler's design) — counted against LIVING members
    // only. A fallen ally briefly stays in this.party (alive: false)
    // until the player resolves them with 'send <name> home' or 'leave
    // <name>' (both splice it out — see parser.js's cmdSendAllyHome/
    // cmdLeaveAlly), so counting every entry regardless of alive would
    // block a new recruit during that brief unresolved window even
    // though a slot is, functionally, already free.
    // Summons and traps spec v0.2 (22 Dec), §1.1: "a summon... doesn't
    // count toward player + 3" -- summons live on this SAME array
    // (engine/summons.js's own header explains why), so every cap check
    // against it must exclude them explicitly.
    if (this.party.filter((a) => a.alive && !a.summon).length >= MAX_PARTY_ALLIES) return null;
    const ally = {
      defId,
      name: ALLY_DEFS[defId].name,
      level: this.level,
      stance: "aggressive",
      equipment: emptyEquipment(),
      alive: true,
      // Hidden 0-100 relationship meter — never shown to the player as a
      // raw number, same design as Ovum Reputation (engine/arena.js).
      // Raised by shared experience (engine/jobs.js's job.completed
      // listener, for now); nothing currently reads it for a reveal —
      // that's future companion-quest work, not built yet.
      relationship: opts.relationship || 0,
      // Crafted-potion buffs used on this ally (see engine/combat.js's
      // applyConsumableEffectToAlly and companion.js's allyBuffStatTotal/
      // tickAllyBuffs) — keyed by stat, same { amount, turns } shape
      // as combat.player.playerBuffs. Lives on the ally itself, not per-fight
      // companion state, since 'use <item> on <ally>' only ever happens
      // OUT of combat (see useItemOnAlly) — a buff applied before a fight
      // needs to survive until that fight's own beginTurn starts ticking
      // it down.
      buffs: {},
      // Phase 4 4a (P4-3/P4-5): "companion" | "mercenary", derived from
      // the definition — decides this ally's own Fading Resolve
      // (FADING_RESOLVE above). injuries: the player's own 3-slot
      // minor/severe injury system (INJURY_SLOT_DEFS), extended to
      // allies — persists across fights (unlike fading/resolve, reset
      // fresh every fight by startCombat).
      allyType: ALLY_DEFS[defId].allyType || "mercenary",
      injuries: [],
      // Fading (P4-2): startCombat resets these fresh at the start of
      // EVERY fight (ally.resolve is a per-fight pool, not persistent),
      // but they're given a valid default here too, rather than left
      // undefined until the next fight starts, so a freshly recruited
      // ally is never caught mid-combat (however that comes about) with
      // no Resolve pool to read.
      fading: false,
      resolve: fadingResolveFor(ALLY_DEFS[defId].allyType),
      fadeDamageType: null,
    };
    // Some allies (Hadrian — data/hadrian.js) arrive already wearing
    // their own signature gear rather than starting empty-handed like
    // Kessa; recomputeAllyStats below picks its stat bonuses up normally
    // through the usual equipmentBonus() path.
    if (ALLY_DEFS[defId].startingEquipment && !opts.revived) {
      Object.assign(ally.equipment, ALLY_DEFS[defId].startingEquipment);
    }
    recomputeAllyStats(ally, this.level);
    ally.health = ally.maxHealth;
    this.party.push(ally);
    return ally;
  }

  // Applies a chosen Race + Origin + Class's stats, kit, location, and
  // flags. Called once at character creation (see main.js beginCharacter).
  // pointBuy is a plain {stat: extraPoints} map from the boot-time
  // allocation step (main.js's ask_pointbuy stage / parser.js's 'add'/
  // 'sub' commands) — additive only, on top of Race's own values.
  applyCreation(raceKey, originKey, classKey, pointBuy) {
    const origin = ORIGINS[originKey];
    const cls = CLASSES[classKey];
    this.race = raceKey;
    this.origin = originKey;
    this.class = classKey;
    this.pointBuy = pointBuy || {};
    this.level = 1;
    this.xp = 0;
    this.magicBoost = 0;
    this.scoutDeepenBonus = 0;
    this.primaryElement = null;
    this.secondaryElement = null;
    this.tertiaryElement = null;
    this.activeElement = null;
    this.battleScholarBonus = 0;
    this.livingLegacyBonus = 0;
    this.soulLedgerCount = 0;
    this.soulLedgerHealthBonus = 0;
    this.soulLedgerMagicBonus = 0;
    this.soulLedgerDefBonus = 0;
    this.archiveEternalSeen = [];
    this.archiveEternalKnowledgeBonus = 0;
    this.arena = defaultArenaState();
    this.runId = "run_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
    this.deathLog = [];
    this.stealthMod = cls.stealthMod || 0;
    this.gold = origin.gold;
    this.inventory = [...origin.inventory];
    this.equipment = emptyEquipment();
    this.flags = { ...(origin.flags || {}) };
    // isMage is kept as a derived flag (not a free-standing choice) so the
    // many existing call sites that already gate on state.flags.isMage
    // (crit flavor, elemental attack resolution, cmdSkills/cmdStatus,
    // the mage level-15 choice) keep working unchanged — only Class
    // decides it now, via Mage/Bruise's forced-Class special Origins.
    this.flags.isMage = !!cls.isMage;
    // Bruise/Novitiate (mage) are their own derived flags too — parser.js
    // already reads state.flags.isBruise/isNovitiate (Kabal/Sanguivorum
    // location flavor gating) from before the Race/Class/Origin migration,
    // but nothing has set them since; both branches have been dead code
    // ever since. Class alone decides them now, same as isMage above.
    this.flags.isBruise = this.class === "bruise";
    this.flags.isNovitiate = this.class === "mage";
    this.nation = origin.nation || this.deriveNationFromLocation(origin.startLocation);
    this.location = origin.startLocation;
    this.reputation = initialReputation(origin.reputation);
    this.recomputeStats(false); // false = full heal to new max, not a level-up top-up
  }

  // Recalculates atk/def/maxHealth/magic/knowledge/speed/accuracy/agility
  // from scratch (base + Race mod + point-buy + growth + equipped gear's
  // bonuses) — always derived from current level/gear rather than
  // accumulated incrementally, so there's no rounding drift across many
  // level-ups, and equipping/unequipping is just another recompute rather
  // than a separate code path. Growth itself is Class-shaped (the bigger
  // multiplier) and Origin-nudged (the smaller one) on top of a single
  // shared PLAYER_GROWTH_BASE/PLAYER_SECONDARY_GROWTH_RATE (data/
  // classes.js) — atk/def/health/magic/knowledge scale freely per Class,
  // while speed/accuracy/agility deliberately share ONE flat base rate for
  // every Class (only ever scaled by a multiplier, never a faster base),
  // mirroring data/creaturetags.js's computeCreatureStats split for the
  // exact same reason: those three feed threshold-y combat math (hitChance
  // clamps, turn order) where a runaway *base* rate reproduces the
  // unwinnable-gap bug that system already found and fixed for enemies.
  // `healOnGain` controls what happens to current health when maxHealth
  // changes: on level-up or a gear change, the gained amount is added to
  // current health (you feel stronger, not proportionally weaker); at
  // character creation, health is simply set to the new max (full heal).
  // Either way, health is clamped to the new max afterward — unequipping a
  // +Health item can lower the ceiling below current health.
  recomputeStats(healOnGain) {
    const race = RACES[this.race];
    const cls = CLASSES[this.class];
    if (!race || !cls) return;
    const origin = ORIGINS[this.origin] || {};
    const originMult = origin.growthMult || {};
    const om = (stat) => (originMult[stat] != null ? originMult[stat] : 1);
    const pb = this.pointBuy || {};
    const n = this.level - 1;
    const oldMaxHealth = this.maxHealth;
    this.atk = scaledStat("atk", BASE_ATK + (race.atkMod || 0) + (pb.atk || 0) + Math.round(PLAYER_GROWTH_BASE.atk * cls.growthMult.atk * om("atk") * n) + equipmentBonus(this, "atk") + setStatBonus(this, "atk") + (this.flags.victorsMomentumStacks || 0));
    this.def = scaledStat("def", BASE_DEF + (race.defMod || 0) + (pb.def || 0) + Math.round(PLAYER_GROWTH_BASE.def * cls.growthMult.def * om("def") * n) + equipmentBonus(this, "def") + setStatBonus(this, "def") + (this.soulLedgerDefBonus || 0));
    // Bug fix (31 Dec 2026), Bugs 4 & 8: treeMaxHealthBonusApplied
    // (Thick-Skinned's own stashed +15% delta -- see learnNode's
    // comment, abilitytrees.js) and titansStrideHealthBonusApplied
    // (Titan's Stride's own stashed +20/30% delta for its 4-round
    // window -- see combat.js) used to be added ONLY once, directly,
    // at the instant each was granted -- every recompute after that
    // threw them away, since this formula never once read either,
    // recalculating maxHealth from scratch with no knowledge they
    // existed. For Thick-Skinned, a later respecAbilityTrees call then
    // subtracted the SAME stashed delta from an already-deflated
    // maxHealth a second time ("respec removes it twice"); for Titan's
    // Stride, ANY recomputeStats call mid-window (resolveKill alone
    // calls this on every kill, combat.js) silently erased the buff
    // early, well before its own 4-round expiry. Added OUTSIDE
    // scaledStat's own call, same as calculateStatMultiplier is for
    // atk/def just below -- both deltas are already real, post-scale
    // Health amounts (computed off the live this.maxHealth at grant
    // time), not raw pre-scale point values like the other terms
    // scaledStat wraps.
    this.maxHealth = scaledStat("health", BASE_HEALTH + (race.healthMod || 0) + (pb.health || 0) + Math.round(PLAYER_GROWTH_BASE.health * cls.growthMult.health * om("health") * n) + equipmentBonus(this, "health") + setStatBonus(this, "health") + (this.livingLegacyBonus || 0) + (this.soulLedgerHealthBonus || 0)) + (this.flags.treeMaxHealthBonusApplied || 0) + ((this.combat && this.combat.player.titansStrideHealthBonusApplied) || 0);
    this.magic = scaledStat("magic", BASE_MAGIC + (race.magicMod || 0) + (pb.magic || 0) + Math.round(PLAYER_GROWTH_BASE.magic * cls.growthMult.magic * om("magic") * n) + (this.magicBoost || 0) + equipmentBonus(this, "magic") + setStatBonus(this, "magic") + (this.flags.passingWhisperStacks || 0) + (this.soulLedgerMagicBonus || 0) + treeFlatStatBonus(this, "magic"));
    this.knowledge = BASE_KNOWLEDGE + (race.knowledgeMod || 0) + (pb.knowledge || 0) + Math.round(PLAYER_GROWTH_BASE.knowledge * cls.growthMult.knowledge * om("knowledge") * n) + equipmentBonus(this, "knowledge") + setStatBonus(this, "knowledge") + (this.battleScholarBonus || 0) + (this.archiveEternalKnowledgeBonus || 0);
    this.speed = BASE_SPEED + (race.speedMod || 0) + (pb.speed || 0) + Math.round(PLAYER_SECONDARY_GROWTH_RATE * cls.secondaryMult.speed * om("speed") * n) + (this.scoutDeepenBonus || 0) + equipmentBonus(this, "speed") + setStatBonus(this, "speed") + treeFlatStatBonus(this, "speed");
    this.accuracy = BASE_ACCURACY + (race.accuracyMod || 0) + (pb.accuracy || 0) + Math.round(PLAYER_SECONDARY_GROWTH_RATE * cls.secondaryMult.accuracy * om("accuracy") * n) + (this.scoutDeepenBonus || 0) + equipmentBonus(this, "accuracy") + setStatBonus(this, "accuracy");
    this.agility = BASE_AGILITY + (race.agilityMod || 0) + (pb.agility || 0) + Math.round(PLAYER_SECONDARY_GROWTH_RATE * cls.secondaryMult.agility * om("agility") * n) + (this.scoutDeepenBonus || 0) + equipmentBonus(this, "agility") + setStatBonus(this, "agility");
    // Bug fix (31 Dec 2026): The Empty Hand/Throw Caution (any
    // statMultiplier registry entry for "atk"/"def") used to be baked
    // in right here, permanently, into this.atk/this.def. Since
    // recomputeStats recalculates every OTHER term from scratch each
    // call but these two lines compounded the SAME still-active
    // multiplier on top of an already-multiplied cached value, calling
    // recomputeStats again while the multiplier was still active (it
    // runs on EVERY kill, see resolveKill (combat.js)) multiplied it
    // again on top of itself -- a permanent -20% Defense passive like
    // Throw Caution would shrink a little more with every single kill
    // in a fight, without bound, instead of staying a flat -20%.
    // effectivePlayerDef (combat.js) already applies this SAME
    // multiplier live, once, every time it's actually read for combat
    // math -- computeEffectivePlayerAtk now does the same (its own
    // fix for the sibling bug: an atkPctBuff granted mid-fight, e.g.
    // War-Chant/Frenzy/Kar'Mhal's Chosen, had no effect until some
    // unrelated later event happened to call recomputeStats again).
    // This cached this.atk/this.def are correctly left as the pure,
    // unmultiplied stat from here on -- perfectBalanceBonus (combat.js)
    // already explicitly wanted exactly that ("checked against the
    // character's raw stats, not already-boosted combat values").
    // Fatigue: going too long without a full sleep saps every combat/
    // utility stat (not max Health — this shouldn't put you at death's
    // door on its own, just make you worse at everything). Cleared by
    // cmdSleep updating lastSleptDay; see engine/time.js for the daily
    // narration and FATIGUE_TIERS below for the thresholds.
    const fatigue = fatigueTier(this);
    if (fatigue) {
      this.atk = Math.round(this.atk * fatigue.mult);
      this.def = Math.round(this.def * fatigue.mult);
      this.magic = Math.round(this.magic * fatigue.mult);
      this.knowledge = Math.round(this.knowledge * fatigue.mult);
      this.speed = Math.round(this.speed * fatigue.mult);
      this.accuracy = Math.round(this.accuracy * fatigue.mult);
      this.agility = Math.round(this.agility * fatigue.mult);
    }
    // Injuries (spec v0.2 §4/§5): minor -10%/severe -25% to the ONE stat
    // each held injury's slot targets (INJURY_SLOT_DEFS), multiplying
    // with fatigue on whatever stat they happen to share — same step,
    // same "multiply with it" rule the spec states. Unlike fatigue (which
    // deliberately spares max Health), two injury slots (Cracked Ribs,
    // Deep Gash) target maxHealth directly — new ground fatigue has no
    // equivalent for, computed here while maxHealth is still live, before
    // the healOnGain/clamp logic right below reads it.
    if (this.injuries && this.injuries.length) {
      const injuryMult = {};
      for (const inj of this.injuries) {
        const slot = INJURY_SLOT_DEFS[inj.id];
        if (!slot) continue; // defensive: an unknown/stale id in an old save
        const pct = inj.severity === "severe" ? INJURY_SEVERE_PENALTY : INJURY_MINOR_PENALTY;
        injuryMult[slot.stat] = (injuryMult[slot.stat] || 1) * (1 - pct);
      }
      if (injuryMult.atk) this.atk = Math.round(this.atk * injuryMult.atk);
      if (injuryMult.def) this.def = Math.round(this.def * injuryMult.def);
      if (injuryMult.magic) this.magic = Math.round(this.magic * injuryMult.magic);
      if (injuryMult.speed) this.speed = Math.round(this.speed * injuryMult.speed);
      if (injuryMult.accuracy) this.accuracy = Math.round(this.accuracy * injuryMult.accuracy);
      if (injuryMult.agility) this.agility = Math.round(this.agility * injuryMult.agility);
      if (injuryMult.maxHealth) this.maxHealth = Math.round(this.maxHealth * injuryMult.maxHealth);
    }
    if (healOnGain) {
      this.health += Math.max(0, this.maxHealth - oldMaxHealth);
    } else {
      this.health = this.maxHealth;
    }
    this.health = Math.min(this.health, this.maxHealth);
    // Conduit Ascendant (Artifact): offers a one-time third-element choice
    // the instant a mage who already knows both elements gains this effect
    // (surfaced by the caller — see parser.js's cmdEquip); withdrawn if the
    // granting item is unequipped again before the choice is made.
    if (hasEffect(this, "conduit_ascendant") && this.primaryElement && this.secondaryElement && !this.tertiaryElement) {
      this.flags.pendingConduitAscendantChoice = true;
    } else if (!hasEffect(this, "conduit_ascendant")) {
      this.flags.pendingConduitAscendantChoice = false;
    }
  }

  // Adds XP and levels up as many times as the total earns (capped at
  // LEVEL_CAP), returning any level-up announcement lines for the caller
  // to print. A no-op once the level cap is reached.
  gainXp(amount) {
    const lines = [];
    if (this.level >= LEVEL_CAP || amount <= 0) return lines;
    this.xp += amount;
    lines.push(`(+${amount} XP)`);
    while (this.level < LEVEL_CAP && this.xp >= xpToNextLevel(this.level)) {
      this.xp -= xpToNextLevel(this.level);
      this.level += 1;
      // Knowledge removal item 6b, Category A: every odd level 3-25
      // grants 1 skill point, plus one extra each at 10 and 12 (so
      // skillPointsEarnedAtLevel(this.level) always matches the sum of
      // every award made on the way there, including the 1 from
      // creation -- the two are deliberately never computed from each
      // other at runtime, only cross-checked by test).
      if (this.level >= 3 && this.level <= 25 && this.level % 2 === 1) this.skillPoints += 1;
      if (this.level === 10 || this.level === 12) this.skillPoints += 1;
      // Ability Tree Framework step 2: 1 ability point every level
      // from 2 to 25 (abilityPointsEarnedAtLevel always matches the
      // sum of every award made on the way there -- cross-checked by
      // test, never computed from each other at runtime, same as
      // skillPoints/skillPointsEarnedAtLevel above).
      if (this.level >= 2 && this.level <= 25) this.abilityPoints += 1;
      this.recomputeStats(true);
      Events.emit("player.leveledUp", { newLevel: this.level, state: this });
      lines.push(`*** Level up! You are now level ${this.level}. ***`);
      // Kabal Discipline (23 Dec): the old level-15 Mage choice (deepen
      // primary / open a second element) is retired, not added
      // alongside -- Kabal Training's own +6 Magic at max rank replaces
      // "boost", and Twin Attunement (a tree point, ~level 9) replaces
      // "open a second element," earlier than this used to fire. No
      // trigger here means a new Mage is never offered the old choice;
      // see learnNode's own grantsSecondaryElementChoice read
      // (abilitytrees.js) for Twin Attunement's own replacement trigger.
      if (this.level === 15 && this.class === "scout" && !this.flags.scoutLevel15ChoiceMade) {
        this.flags.pendingScoutLevel15Choice = true;
        lines.push(
          `You've reached a threshold few scouts ever feel coming. Deepen your instincts permanently (type 'choose deepen'), ` +
            `or learn to vanish at the first sign of a fight (type 'choose branch').`
        );
      }
      // Apothecary's own level-15 "Attendant's Instinct vs. Self-
      // Reliant" choice is retired too, same reasoning as Mage's
      // retirement just above: it used to set a flag
      // (apothecaryAttendantInstinct/apothecarySelfReliant) that
      // apothecaryPotencyMultiplier read -- both gone, 25 Dec, once
      // the legacy Knowledge-gated kit (that function's only caller)
      // was removed. Attendant's Instinct/Self-Reliant are real
      // Remedies tree nodes now (js/data/abilitytrees.js), learned
      // with ability points like any other node, mutually exclusive
      // via their own exclusiveWith -- no separate prompt needed.
    }
    return lines;
  }

  deriveNationFromLocation(locId) {
    const loc = getLocation(locId);
    return loc ? loc.nation : "sanguivorum";
  }

  currentLocation() {
    return getLocation(this.location);
  }

  // The specific place you've wandered into within the current city (see
  // world.js's `sublocations`), or null if you're at its main square/gate
  // — every city that hasn't been broken up into sublocations yet just
  // stays null forever.
  currentSublocation() {
    const loc = this.currentLocation();
    return loc && loc.sublocations && this.subLocation ? loc.sublocations[this.subLocation] || null : null;
  }

  // Whichever place actually gates rest/shop/guild access right now: the
  // specific sublocation if you're standing in one, otherwise the city
  // itself — unchanged behavior for every city without sublocations. Once
  // a city HAS been broken into sublocations, though, its own square no
  // longer inherits the city's flat services list — that's the whole
  // point of tying rest/shop/guild to specific buildings — so standing at
  // the square of a broken-up city offers nothing until you walk to the
  // right place.
  currentPlace() {
    const sub = this.currentSublocation();
    if (sub) return sub;
    const loc = this.currentLocation();
    if (loc && loc.sublocations) return { ...loc, services: [] };
    return loc;
  }

  visit(id) {
    this.visited.add(id);
  }

  // Damage Types spec v1.0, step 2d (T4/A1, off by default): the player's
  // own tag map, derived fresh from their attunement every time it's
  // read -- NOT a stored field, since primaryElement can change after
  // creation (level 15's Deepen choice, Conduit Ascendant opening a
  // second/third element) and a getter can never drift out of sync the
  // way a field set once at creation time could. dmgTagMultiplier
  // (js/data/damagetypes.js) reads this the same way it reads any other
  // holder's dmgTags -- no special-casing needed there.
  get dmgTags() {
    return DAMAGE_TYPES_V2 ? playerAttunementDmgTags(this) : null;
  }

  toJSON() {
    return {
      saveVersion: SAVE_VERSION,
      playerName: this.playerName,
      race: this.race,
      origin: this.origin,
      class: this.class,
      pointBuy: this.pointBuy,
      scoutDeepenBonus: this.scoutDeepenBonus,
      nation: this.nation,
      location: this.location,
      level: this.level,
      xp: this.xp,
      atk: this.atk,
      def: this.def,
      health: this.health,
      maxHealth: this.maxHealth,
      magic: this.magic,
      knowledge: this.knowledge,
      speed: this.speed,
      accuracy: this.accuracy,
      agility: this.agility,
      magicBoost: this.magicBoost,
      primaryElement: this.primaryElement,
      secondaryElement: this.secondaryElement,
      tertiaryElement: this.tertiaryElement,
      activeElement: this.activeElement,
      // Permanent Artifact/Divine Regalia progression — recomputeStats folds
      // these into atk/def/maxHealth/magic/knowledge, so leaving them out of
      // the save wiped them on the first recompute after every load.
      battleScholarBonus: this.battleScholarBonus,
      livingLegacyBonus: this.livingLegacyBonus,
      soulLedgerCount: this.soulLedgerCount,
      soulLedgerHealthBonus: this.soulLedgerHealthBonus,
      soulLedgerMagicBonus: this.soulLedgerMagicBonus,
      soulLedgerDefBonus: this.soulLedgerDefBonus,
      archiveEternalSeen: this.archiveEternalSeen,
      archiveEternalKnowledgeBonus: this.archiveEternalKnowledgeBonus,
      stealthMod: this.stealthMod,
      gold: this.gold,
      inventory: this.inventory,
      equipment: this.equipment,
      day: this.day,
      hour: this.hour,
      minute: this.minute,
      lastSleptDay: this.lastSleptDay,
      subLocation: this.subLocation,
      flags: this.flags,
      visited: Array.from(this.visited),
      encounteredCreatures: Array.from(this.encounteredCreatures),
      knownRecipes: Array.from(this.knownRecipes),
      knownSchematics: Array.from(this.knownSchematics),
      knownFragments: this.knownFragments,
      reputation: this.reputation,
      activeJobs: this.activeJobs,
      activeTrack: this.activeTrack,
      activeDungeon: this.activeDungeon,
      kabalRoute: this.kabalRoute,
      activeInvestigation: this.activeInvestigation,
      investigationProgress: this.investigationProgress,
      boards: this.boards,
      shops: this.shops,
      party: this.party,
      formation: this.formation,
      fallenAllies: this.fallenAllies,
      divineFavor: this.divineFavor,
      arena: this.arena,
      runId: this.runId,
      deathLog: this.deathLog,
      injuries: this.injuries,
      skillPoints: this.skillPoints,
      professionRanks: this.professionRanks,
      professionRank5Quests: this.professionRank5Quests,
      abilityPoints: this.abilityPoints,
      learnedNodes: this.learnedNodes,
      passives: this.passives,
      statusImmune: this.statusImmune,
      discoveredTrees: this.discoveredTrees,
      unlockedAdvanced: this.unlockedAdvanced,
    };
  }

  static fromJSON(data) {
    const s = new GameState();
    Object.assign(s, data);
    // Saves from before fatigue existed have no lastSleptDay — treat them
    // as just having slept, rather than retroactively penalizing whatever
    // day count they'd already reached.
    if (data.lastSleptDay == null) s.lastSleptDay = s.day;
    // Knowledge removal item 6b, Category A: a save from before
    // skillPoints existed grants the full total this character's
    // level has earned (skillPointsEarnedAtLevel, engine/leveling.js)
    // -- "grant the points the character's level has earned, and keep
    // any ranks they already have without charging for them" (Tyler,
    // 18 Dec). Nothing to keep for free here: professionRanks didn't
    // exist before this field either, so Object.assign already left
    // it at the constructor's empty default, same as a brand-new
    // character -- there's no rank to have paid for retroactively.
    if (data.skillPoints == null) s.skillPoints = skillPointsEarnedAtLevel(s.level);
    // Ability Tree Framework step 2: a save from before abilityPoints
    // existed grants the full total this character's level has earned
    // (abilityPointsEarnedAtLevel, engine/leveling.js), with nothing
    // learned -- same "existing saves" rule skillPoints above already
    // established. learnedNodes/passives have nothing to keep for
    // free either (neither field existed before this, so Object.assign
    // already left the constructor's empty defaults).
    if (data.abilityPoints == null) s.abilityPoints = abilityPointsEarnedAtLevel(s.level);
    if (!s.learnedNodes || typeof s.learnedNodes !== "object") s.learnedNodes = {};
    if (!Array.isArray(s.passives)) s.passives = [];
    if (!Array.isArray(s.statusImmune)) s.statusImmune = []; // a save from before Steadfast existed
    // Ability Tree Framework step 3: neither field existed before
    // this -- a save from before it grants no free discoveries/story
    // flags, same as a brand-new character.
    if (!s.discoveredTrees || typeof s.discoveredTrees !== "object") s.discoveredTrees = {};
    if (!s.unlockedAdvanced || typeof s.unlockedAdvanced !== "object") s.unlockedAdvanced = {};
    // Player Abilities Engine Build List item 4: a save from before
    // activeElement existed has no opinion recorded -- default it to the
    // same element every pre-existing mage/bruise has always effectively
    // led with (primaryElement), rather than leaving it null for a
    // character who already has one.
    if (data.activeElement == null && s.primaryElement) s.activeElement = s.primaryElement;
    // Saves from before the Injury System existed have no `injuries` at
    // all — Object.assign above leaves the constructor's `[]` default in
    // that case already, but guard against a corrupted non-array value
    // too (recomputeStats reads .length/iterates it unconditionally).
    if (!Array.isArray(s.injuries)) s.injuries = [];
    // Saves from before the Grand Ovum existed have no `arena` at all —
    // the constructor's own default already covers that (Object.assign
    // above never touched it). A save mid-arena-development missing just
    // one newer sub-field still gets that field's default filled in.
    s.arena = Object.assign(defaultArenaState(), data.arena || {});
    // Same treatment for the routing-tree flags and faction meters: a save
    // from before a flag/faction existed gets its default, never undefined
    // (undefined + 1 is NaN, and a NaN engagementCount can never reach
    // KABAL_STORY_QUEST_THRESHOLD).
    s.kabalRoute = Object.assign(defaultKabalRoute(), data.kabalRoute || {});
    s.reputation = Object.assign(initialReputation(), data.reputation || {});
    for (const id of Object.keys(s.reputation)) {
      const v = Number(s.reputation[id]);
      s.reputation[id] = Number.isFinite(v) ? Math.max(-100, Math.min(100, v)) : 0;
    }
    // Non-fatal problems found while loading, for main.js to print once.
    s.loadWarnings = [];
    // Renamed location/ally keys (SAVE_KEY_MIGRATIONS above), then a hard
    // fallback if the location still doesn't exist — otherwise every
    // command that reads currentLocation() throws.
    const locMap = SAVE_KEY_MIGRATIONS.locations;
    if (locMap[s.location]) s.location = locMap[s.location];
    if (!getLocation(s.location)) {
      const origin = ORIGINS[s.origin];
      const fallback = origin && getLocation(origin.startLocation) ? origin.startLocation : "zuevaron";
      s.loadWarnings.push(`Your saved location ("${s.location}") no longer exists; you've been moved to ${getLocation(fallback).name}.`);
      s.location = fallback;
      s.subLocation = null;
    }
    const allyMap = SAVE_KEY_MIGRATIONS.allies;
    s.party = (data.party || []).map((a) => (allyMap[a.defId] ? { ...a, defId: allyMap[a.defId] } : a)).filter((a) => {
      if (ALLY_DEFS[a.defId]) return true;
      s.loadWarnings.push(`A companion in this save ("${a.name || a.defId}") no longer exists and was removed from the party.`);
      return false;
    });
    s.fallenAllies = (data.fallenAllies || []).map((f) => (allyMap[f.defId] ? { ...f, defId: allyMap[f.defId] } : f));
    // A NaN anywhere in a stat serializes as null — never let that load
    // back in as a 0-Health or null-Health character.
    if (!Number.isFinite(s.health)) s.health = Number.isFinite(s.maxHealth) ? s.maxHealth : BASE_HEALTH;
    s.party.forEach((a) => {
      if (!Number.isFinite(a.health)) a.health = Number.isFinite(a.maxHealth) ? a.maxHealth : BASE_HEALTH;
      // Phase 4 4a save compatibility: a save from before Fading/ally
      // injuries existed has neither field at all -- injuries defaults
      // to empty (same treatment as the player's own pre-Injury-System
      // saves above), allyType derives from ALLY_DEFS the same way
      // startCombat's own defensive fallback does. fading/resolve are
      // per-fight only (never serialized -- state.combat itself isn't
      // part of the save), so they need no migration here at all.
      if (!Array.isArray(a.injuries)) a.injuries = [];
      if (a.allyType !== "companion" && a.allyType !== "mercenary") {
        a.allyType = (ALLY_DEFS[a.defId] && ALLY_DEFS[a.defId].allyType) || "mercenary";
      }
    });
    // data/jobs.js's id counter is module state, not saved state — on a
    // fresh page load it restarts at 1 and would mint ids that collide with
    // jobs already in this save (the job.completed listener filters by id,
    // so completing one would silently delete the other).
    reseedJobIdCounter(s);
    // Player deaths are never in the save itself (the game stops before
    // another save can happen) — pull them back in from the durable ledger
    // so reloading an earlier save doesn't erase that the death happened.
    if (!Array.isArray(s.deathLog)) s.deathLog = [];
    if (!s.runId) s.runId = "run_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8); // pre-ledger save
    const known = new Set(s.deathLog.map((d) => d.id));
    for (const entry of readDeathLedger()) {
      if (entry.runId === s.runId && !known.has(entry.id)) s.deathLog.push({ ...entry, reloadedFromEarlierSave: true });
    }
    // Normalizes away anything that can't be a valid current sublocation:
    // saves from before this existed (undefined), a city that's never had
    // sublocations, or a stale id left over from a since-changed city.
    const cityAtLoad = getLocation(s.location);
    if (!cityAtLoad || !cityAtLoad.sublocations || !cityAtLoad.sublocations[s.subLocation]) {
      s.subLocation = null;
    }
    s.visited = new Set((data.visited || []).map((id) => locMap[id] || id));
    // Saves from before the Lore tab's Enemies category existed have no
    // encounteredCreatures at all — defaults to empty, same as a fresh
    // game (they just won't see past fights retroactively added).
    s.encounteredCreatures = new Set(data.encounteredCreatures || []);
    // Saves from before crafting existed have neither at all — same
    // empty-default treatment as encounteredCreatures above.
    s.knownRecipes = new Set(data.knownRecipes || []);
    s.knownSchematics = new Set(data.knownSchematics || []);
    if (Array.isArray(data.equipment)) {
      // Pre-slot save format: return those items to inventory rather than
      // losing them, and start with fresh (empty) slots.
      s.inventory = [...(data.inventory || []), ...data.equipment];
      s.equipment = emptyEquipment();
    } else {
      s.equipment = Object.assign(emptyEquipment(), data.equipment || {});
      if (!Array.isArray(s.equipment.trinkets)) s.equipment.trinkets = [];
    }
    s.combat = null;
    return s;
  }

  // Returns true on success. Keeps the previous save under a backup key so
  // one bad write (or a corrupt save) never costs the whole journey.
  save() {
    try {
      const previous = localStorage.getItem(SAVE_KEY);
      if (previous) localStorage.setItem(SAVE_KEY + "_backup", previous);
      localStorage.setItem(SAVE_KEY, JSON.stringify(this.toJSON()));
      return true;
    } catch (e) {
      console.error("Fragmenta: save failed", e);
      return false;
    }
  }

  static load() {
    for (const key of [SAVE_KEY, SAVE_KEY + "_backup"]) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      try {
        const data = JSON.parse(raw);
        // Pre-Race/Origin/Class saves (the old single `background` field)
        // are an intentional breaking change, not a migration target — see
        // data/origins.js's header. Treat one as if no save exists at all
        // rather than let fromJSON's blanket Object.assign hand back a
        // GameState with no race/class and crash the first time
        // recomputeStats runs.
        if (!data.race || !data.class) return null;
        const s = GameState.fromJSON(data);
        if (key !== SAVE_KEY) s.loadWarnings.push("Your main save was unreadable; the previous save was loaded instead.");
        return s;
      } catch (e) {
        console.error(`Fragmenta: could not load ${key}`, e);
      }
    }
    return null;
  }

  static hasSave() {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return false;
    try {
      const data = JSON.parse(raw);
      return !!(data.race && data.class);
    } catch (e) {
      return false;
    }
  }
}

// ---- Death tracking ----

const DEATH_LEDGER_KEY = "fragmenta_death_ledger";

function readDeathLedger() {
  try {
    const raw = localStorage.getItem(DEATH_LEDGER_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return [];
  }
}

function recordDeath(state, entry) {
  const full = {
    id: "death_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
    day: state.day,
    location: state.location,
    cause: state.combat ? state.combat.name || null : null,
    ...entry,
  };
  state.deathLog.push(full);
  return full;
}

// Called by main.js the moment the player's Health hits 0. Writes to the
// run's deathLog AND to a separate append-only localStorage ledger keyed
// by runId — so the death survives "refresh and load the last save"
// without this function deciding the permadeath question (it never
// touches the save slot itself).
// `extraEntry` (Injury System v0.2): combat.js's resolvePlayerDefeatOrDowned/
// killAlly already know WHY this death is happening (the 7th fall vs. an
// ordinary party wipe) at the moment it's decided, long before main.js's
// own single "health hit 0 and stayed there" check runs — they stash it
// on state.flags.pendingDeathCause and main.js forwards it here as
// { cause: "injuries" | "combat" }, which recordDeath's own `...entry`
// spread (above) applies over its generic state.combat.name-or-null
// default cleanly.
function recordPlayerDeath(state, extraEntry) {
  const entry = recordDeath(state, Object.assign({ kind: "player", name: state.playerName }, extraEntry || {}));
  try {
    const ledger = readDeathLedger();
    ledger.push({ runId: state.runId, ...entry });
    localStorage.setItem(DEATH_LEDGER_KEY, JSON.stringify(ledger));
  } catch (e) {
    console.error("Fragmenta: could not write death ledger", e);
  }
  return entry;
}

function playerDeathCount(state) {
  return state.deathLog.filter((d) => d.kind === "player").length;
}

// Marks the most recent unresolved death of this ally with what the player
// chose ("sanctuary" | "left") or what happened later ("revived").
function resolveAllyDeath(state, defId, resolution) {
  for (let i = state.deathLog.length - 1; i >= 0; i--) {
    const d = state.deathLog[i];
    if (d.kind === "ally" && d.defId === defId && (!d.resolution || resolution === "revived")) {
      d.resolution = resolution;
      return;
    }
  }
}

// Recalculates an ally's atk/def/maxHealth/accuracy/agility/speed from
// scratch — ALLY_DEFS's flat mod + Math.round(growth * (level-1)), on top
// of the same BASE_* constants the player uses, plus whatever's in the
// ally's own equipment (equipmentBonus only ever reads its argument's
// .equipment field, so passing the ally object directly works exactly
// like passing `state` does for the player). Called on recruit, on every
// player level-up (allies share the player's level, at least until they
// have their own XP/quest-driven growth), and after any gear change.
// Mirrors GameState.recomputeStats's healOnGain behavior: gained max
// Health is added to current health, not just reset to full.
function recomputeAllyStats(ally, level) {
  const def = ALLY_DEFS[ally.defId];
  if (!def) return;
  const n = level - 1;
  const g = def.growth || {};
  const oldMaxHealth = ally.maxHealth || 0;
  ally.level = level;
  ally.atk = scaledStat("atk", BASE_ATK + (def.atkMod || 0) + Math.round((g.atk || 0) * n) + equipmentBonus(ally, "atk")); // v0.11 PLAYER_STAT_SCALE
  ally.def = scaledStat("def", BASE_DEF + (def.defMod || 0) + Math.round((g.def || 0) * n) + equipmentBonus(ally, "def")); // v0.11 PLAYER_STAT_SCALE
  ally.maxHealth = scaledStat("health", BASE_HEALTH + (def.healthMod || 0) + Math.round((g.health || 0) * n) + equipmentBonus(ally, "health")); // v0.11 PLAYER_STAT_SCALE
  ally.accuracy = BASE_ACCURACY + (def.accuracyMod || 0) + Math.round((g.accuracy || 0) * n) + equipmentBonus(ally, "accuracy");
  ally.agility = BASE_AGILITY + (def.agilityMod || 0) + Math.round((g.agility || 0) * n) + equipmentBonus(ally, "agility");
  ally.speed = BASE_SPEED + (def.speedMod || 0) + Math.round((g.speed || 0) * n) + equipmentBonus(ally, "speed");
  // Magic/Knowledge: unused by Kessa (no def.magicMod/knowledgeMod, so
  // both stay at BASE_* for her, same no-op as before this existed) but
  // needed for Hadrian's stat sheet (data/hadrian.js) — nothing in
  // combat reads an ally's Magic/Knowledge today, so these are inert
  // numbers for now, kept accurate for anything that reads them later.
  ally.magic = scaledStat("magic", BASE_MAGIC + (def.magicMod || 0) + Math.round((g.magic || 0) * n) + equipmentBonus(ally, "magic")); // v0.11 PLAYER_STAT_SCALE
  ally.knowledge = BASE_KNOWLEDGE + (def.knowledgeMod || 0) + Math.round((g.knowledge || 0) * n) + equipmentBonus(ally, "knowledge");
  // Phase 4 4a (P4-5): same injury stat-penalty block as
  // GameState.recomputeStats's own (minor -10%/severe -25% to the ONE
  // stat each held injury's slot targets, multiplied together per stat
  // if more than one applies) -- an ally's own stat names (atk/def/
  // maxHealth/speed/accuracy/agility/magic) match INJURY_SLOT_DEFS'
  // `stat` values exactly, so the same slot table applies unchanged.
  // Computed here, before the healOnGain-style maxHealth adjustment
  // below, same ordering the player's own version uses.
  if (ally.injuries && ally.injuries.length) {
    const injuryMult = {};
    for (const inj of ally.injuries) {
      const slot = INJURY_SLOT_DEFS[inj.id];
      if (!slot) continue; // defensive: an unknown/stale id in an old save
      const pct = inj.severity === "severe" ? INJURY_SEVERE_PENALTY : INJURY_MINOR_PENALTY;
      injuryMult[slot.stat] = (injuryMult[slot.stat] || 1) * (1 - pct);
    }
    if (injuryMult.atk) ally.atk = Math.round(ally.atk * injuryMult.atk);
    if (injuryMult.def) ally.def = Math.round(ally.def * injuryMult.def);
    if (injuryMult.magic) ally.magic = Math.round(ally.magic * injuryMult.magic);
    if (injuryMult.speed) ally.speed = Math.round(ally.speed * injuryMult.speed);
    if (injuryMult.accuracy) ally.accuracy = Math.round(ally.accuracy * injuryMult.accuracy);
    if (injuryMult.agility) ally.agility = Math.round(ally.agility * injuryMult.agility);
    if (injuryMult.maxHealth) ally.maxHealth = Math.round(ally.maxHealth * injuryMult.maxHealth);
  }
  if (ally.health == null) {
    ally.health = ally.maxHealth;
  } else {
    ally.health = Math.min(ally.health + Math.max(0, ally.maxHealth - oldMaxHealth), ally.maxHealth);
  }
}

// Listener: allies share the player's level, so every level-up recomputes
// each party member's stats too — a pure side effect with nothing to
// print, so it's a listener rather than an inline call inside gainXp.
Events.on("player.leveledUp", ({ newLevel, state }) => {
  state.party.forEach((ally) => recomputeAllyStats(ally, newLevel));
});
