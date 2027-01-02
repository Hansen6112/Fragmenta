/*
 * FRAGMENTA — Combat Resolution
 * A narrative encounter layer, not a full tactics simulator: plain
 * `fight`/`flee` plus a small Knowledge-gated actions layer. Fighters get
 * the universal tactics (data/tactics.js — Feint, Decoy, Ambush, Disarm);
 * mages get their element's signature ability instead (data/
 * elementabilities.js), REPLACING the tactics menu entirely rather than
 * stacking on top of it. Creature `tier` (0-5) drives how hard the fight is.
 *
 * Mage-flagged characters (isMage, once they've picked an element) deal
 * damage through rollPlayerDamage/attackFlavorLine instead of the plain
 * attack-stat formula — magic-driven, elementally flavored, and scaled by
 * a multiplier tied to the Magic stat itself (see data/elements.js).
 *
 * Once a mage has two elements (level 15+), useElementAbility checks
 * data/synergy.js for a bonus each cast, keyed off which element was used
 * immediately before this one.
 *
 * A large layer of equipment-set bonuses (data/sets.js) hooks into nearly
 * every function below — where a set bonus is just "take the strongest
 * override of an existing number," the resolver lives in sets.js
 * (crushingImpactMultiplier, spellWardMultiplier, etc.) and this file
 * just calls it; where it's a genuinely new mechanic, it's implemented
 * inline here with a comment naming which set grants it.
 */

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

// Combat targets are either a static BESTIARY entry (creatureId is a
// string key) or a dynamically generated one, like an enemy mage
// (creatureId is that object's own id, and the full object is stashed on
// state.combat.creatureObj since it isn't in BESTIARY to look up). Most
// ordinary BESTIARY encounters ALSO get a creatureObj now — a per-fight
// clone with a freshly rolled level and stats scaled from the species'
// base via data/creaturetags.js computeCreatureStats (see startCombat) —
// so the shared BESTIARY dict entry is never mutated. state.combat.dynamicCreature
// (not creatureObj's truthiness) is the real "is this an enemy mage, not
// a BESTIARY species" signal — see archiveEternalOnKill, js/data/modifiers.js.
function getCombatCreature(state) {
  if (!state.combat) return null;
  const slot = activeEnemySlot(state.combat);
  return slot.creatureObj || BESTIARY[slot.creatureId];
}

// Multi-enemy support (pack/squad encounters): state.combat.enemies is an
// array, one entry per creature in the fight, each holding its own
// hp/maxHp/creatureObj plus every debuff that's genuinely inflicted ON a
// specific creature (Disarm, Corrode, Hamstring, burn/bleed, Reinforced's
// counter, the stun flag, its own last-damage-type). state.combat.activeIndex
// is whichever enemy the player is currently targeting. PER_ENEMY_FIELDS
// below is just the list of field names that live there, not on
// state.combat itself — activeEnemySlot(combat), right after it, is how
// every call site reaches them.
const PER_ENEMY_FIELDS = [
  "creatureId", "creatureObj", "dynamicCreature", "name",
  "hp", "maxHp",
  "enemyAtkPenalty", "enemyDefPenalty",
  "reinforcedAttackCount", "lastDamageType",
  "actedEarlyThisRound",
  // Bug fix (2 Jan 2027), Bug 106: one-shot marker set when this
  // enemy's "asleep" status is consumed by its own skipped turn
  // (consumeEnemySleepCharge, enemystatus.js) -- survives that, so the
  // player's next hit still reads a guaranteed crit (critMultiplier/
  // peekPlayerCritChance, below) even though "asleep" itself is gone
  // by then.
  "sureCritPending",
  // Enemy status system, spec v0.2: the real status bag — keyed by status
  // id, each entry { turnsLeft, stacks, appliedBy, source, dotPerTurn,
  // appliedThisTurn } — see js/engine/enemystatus.js. Step 2 migrated
  // burn/bleed/chill/enemyStunCharges here (burning/bleed/chilled-frozen/
  // stunned); step 3 (LIVE) migrated Disarm/Corrode/Hamstring the same
  // way (disarmed/corrosion/hamstrung), removing their own corroded/
  // disarmed/hamstringApplied once-per-fight lock fields entirely —
  // reapplying any of the three now just refreshes the bag entry.
  // enemyAtkPenalty/enemyDefPenalty stay alive permanently above, for
  // Unsettling/synergy.js/allyDefensiveAction's own unrelated writes.
  "statuses",
  // Enemy Ability Engine (data/enemyabilities.js) — per-enemy so a pack of
  // several creatures each track their own cooldowns/stacks independently.
  "abilityCooldowns", "selfBuffs", "passiveOnceFlags", "firstActiveUsed",
  "healthLostStacks", "hitsTakenFromPlayer", "lastAttackTargetKind", "consecutiveTargetStacks",
  "summonSourceKey", // null for anything rolled into the fight normally; set to the summoning ability's own id for anything summoned mid-fight — see resolveEnemySummon
];

// Step 1h-iv: until this step, the ~50 existing damage/effect functions
// throughout this file read/wrote these fields as flat combat.<field>
// properties, transparently proxied (via wireActiveEnemyProxy, now
// deleted) to combat.enemies[combat.activeIndex][field]. Every call site
// now calls activeEnemySlot(combat) directly at each individual access
// point instead (rather than caching its return value across a span of
// code that might itself change activeIndex, e.g. resolveKill advancing
// to a survivor), which re-reads activeIndex fresh on every call exactly
// like the old proxy's own get/set did — unconditionally safe at any call
// depth, matching the deleted proxy's behavior exactly. Where a function
// already holds a stable local reference to the specific enemy record it
// means (one that provably doesn't change out from under it for the span
// it's used), that local is used directly instead, for both clarity and
// because it's often the record that call site needs regardless of
// whatever "active" currently means elsewhere.
function activeEnemySlot(combat) {
  return combat.enemies[combat.activeIndex];
}

// Step 1e §3.3: the 34 fields the handoff listed as player-owned turned out
// to include three already enemy-owned via PER_ENEMY_FIELDS above (burn,
// creatureObj, hamstringApplied — confirmed by cross-reference, not assumed)
// — this is the real remaining 31. Real storage moves into a private store
// closed over by the accessors below; combat.<field> stays a transparent
// alias (get/set) on top of it, same pattern as PER_ENEMY_FIELDS/
// wireActiveEnemyProxy just above, so every existing call site (migrated or
// not) keeps working unchanged until step 1h removes the alias. NOTE for
// the field ledger (tools/combat_field_ledger.js):
// that tool's "closed" count is a literal text-scan for the `combat.<field>`
// spelling inside step-tracked functions — exactly the same mechanism that
// already keeps PER_ENEMY_FIELDS entries open until their call sites stop
// spelling them that way. This alias makes the move real (confirmed via the
// full regression suite + Layer 2 exact-match, zero behavior change) but,
// like the enemy-field precedent, does NOT by itself move the ledger's
// count — most of these 31 fields are read/written by small shared helpers
// (applyEndlessStudy, the checkAvatarOfX family, applyOpeningReach, ...)
// called from several 1e-tagged orchestrators, so rewriting every one of
// those call sites off the alias spelling is a materially larger, separate
// pass better scoped with step 1h's cleanup (where the alias itself is
// removed) than bundled into this field-ownership move.
const PLAYER_FIELDS = [
  "actionTypeHistory", "avatarOfBloomUsed", "avatarOfChaosUsed", "avatarOfCreationUsed",
  "avatarOfDevotionUsed", "avatarOfEnduranceUsed", "avatarOfFateUsed", "avatarOfFreedomUsed",
  "avatarOfKnowledgeUsed", "avatarOfPassingUsed", "avatarOfRenewalUsed", "avatarOfTimeUsed",
  "avatarOfWarUsed", "endlessStudyKeys", "firstPhysicalAttackDone", "holdTheLineUsed",
  "hourglassReserveReady", "lastActionType", "lastElementUsed", "loveEnduresUsed",
  "noviceFreeCastUsed", "perfectMemoryKeys", "perfectTimingUsed",
  "rallyTheLineUsed", "recentActionKeys", "rootedResolveUsed", "spellCastCounter",
  "surgingConduitUsesLeft", "swiftPassageReady", "tacticalMemoryUsed",
  // Items gear-fix (24 Dec): Patient Aim's one-shot "primed by a non-
  // damaging cast, consumed by the next attack" flag, and Feinting
  // Edge's per-fight "which ability keys already got their one-time
  // cooldown discount" list -- same once-per-fight shape as the flags
  // just above.
  "patientAimPrimed", "feintingEdgeUsed",
  // Step 1g-iii: batch 1 of the 117-field move -- once-per-fight/cooldown
  // flags (19 fields), moved as-is, no redesign of their own stacking/
  // duration logic.
  "betweenWorldsUsed", "elderBarkSaveUsed", "firstHitTakenUsed",
  "lastStandUsed", "mercyOfTheVeilUsed", "mirrorSoulUsed",
  "naturesPersistenceUsed", "preparedResponseWitnessed", "scoutStealthUsed", "sharedBurdenUsed",
  "stormBarrierUsed", "threadsOfConsequencePending", "trailblazerUsed",
  "unbreakableUsed", "unlikelyOutcomeGuaranteedCrit", "unyieldingWallCooldown",
  // guardianSpiritUsed/guidedFootstepsUsed/timelessGuardCooldown moved
  // off this list under Amendment 1 (Phase 2 step 2c rework) -- their
  // state lives under their own registry entries now, initialized
  // directly on combat.player.modifierState, never flat on combat.
  // Step 1g-iv: batch 2 of the 117-field move -- every remaining avatarOf*
  // field (the …Used flags moved already, in 1e). One family, read
  // together; no redesign of the stacking/duration logic itself.
  "avatarOfChaosAtkBonus", "avatarOfChaosDefBonus", "avatarOfChaosKnowledgeBonus",
  "avatarOfChaosMagicBonus", "avatarOfChaosTurns",
  "avatarOfCreationAtkStacks", "avatarOfCreationMagicStacks", "avatarOfCreationTurns",
  "avatarOfDevotionSaveUsed", "avatarOfDevotionTurns",
  "avatarOfEnduranceAtkBonus", "avatarOfEnduranceDefBonus", "avatarOfEnduranceTurns",
  "avatarOfFateSaveUsed", "avatarOfFateTurns",
  "avatarOfFreedomTurns", "avatarOfKnowledgeTurns", "avatarOfPassingTurns",
  "avatarOfRenewalTurns", "avatarOfTimeTurns", "avatarOfWarTurns",
  // Step 1g-v: batch 3 of the 117-field move -- set/gear stacks and
  // bonuses (37 fields; the handoff's own "about 41" was approximate,
  // per its own instruction that the ledger's grouping is the
  // authority). What Phase 2 will turn into modifier entries; moved
  // as-is here, no redesign.
  "adaptiveTideMagicStacks", "adaptiveTidePhysicalStacks", "adaptiveWardElement",
  "battleTemperedAtkStacks", "battleTemperedDefStacks", "blessingOfFortuneCritStacks",
  "calmWatersDefBonus", "calmWatersMagicBonus", "calmWatersTurns",
  "compassionsGraceDefStacks", "endlessCurrentStacks", "endlessStudyMagicBonus",
  "everyChoiceAtkStacks", "everyChoiceMagicStacks", "forestGuardianBonus",
  "groundbreakerDebuffs", "lastStandAtkBonus", "livingCurrentStacks", "livingSteelBonus",
  "orderedMindDefStacks", "perfectMemoryMagicBonus", "queenCarapaceBonus",
  // riverWardenMagicBonus moved off this list under Amendment 1 (Phase
  // 2 step 2c rework) -- see "set:River Warden:6"'s own registry entry.
  "reinforcedDefStacks", "sovereigntyTurnsLeft", "temperedSteelStacks",
  "unbrokenLineHitCount", "unwaveringDevotionStacks", "wallsEndureDefStacks",
  "whiteWatchRiposteDefBonus", "windsOfChangeAtk", "windsOfChangeDef", "windsOfChangeKnowledge",
  "windsOfChangeMagic", "workRefinesAtkStacks", "workRefinesMagicStacks", "worthyChallengeStacks",
  // Step 1g-vi: batch 4 of the 117-field move -- core player combat
  // state. The handoff's own list named 24 fields and asked to check
  // whether summonLifetimeCounts/enemyActedFirstThisRound are really
  // fight-wide rather than player-owned: they are (summonLifetimeCounts
  // caps an enemy summon ability fight-wide, regardless of which pack
  // member casts it; enemyActedFirstThisRound describes this ROUND's
  // initiative order, not any one fighter's own state) -- both moved to
  // STRUCTURAL in tools/combat_field_ledger.js instead, leaving the
  // real 22 below.
  "atkBuffAmount", "atkBuffTurns", "defBuffAmount", "defBuffTurns",
  "magicBuffAmount", "magicBuffTurns", "knowledgeBuffAmount", "damageReductionTurns",
  "playerBuffs", "playerStatuses", "regen", "tempHealth",
  // evasiveGuardBonus moved off this list under Amendment 1 (Phase 2
  // step 2c rework) -- see "effect:evasive_guard"'s own registry entry.
  "evasionCharges", "evasionTurns", "exposedTarget",
  "playerLastHitType", "actionCounter", "weaponAttackCounter",
  // siegeCorpsAtkCharge moved off this list under the 2e §3 follow-up
  // (20 Nov) -- see "set:Siege Corps:6"'s own registry entry.
  "momentumStacks", "momentumUnboundStacks",
  // Player Abilities Engine Build List item 4 (23 Dec): switchActiveElement's
  // own once-per-round gate and the signal a future Patchwork Casting reads.
  "lastElementSwitchRound",
  // Engine Build List Tier 2 item 2 (23 Dec): isConcealed's own flag for
  // the player side (Nightblade, Predator's Way's Aunel, Slipstream's
  // Gone in the Mist, Riftwalker's Exodus).
  "concealed",
  // Engine Build List Tier 2 item 4 (23 Dec): getForcedTaunt's own flag
  // for the player side (Bulwark's Challenge, Spellblade's Bastion of
  // the Rivers, Summoner's Standing Guard) -- the ally/summon side
  // already had tauntTurnsLeft.
  "tauntTurnsLeft",
  // Bulwark's Challenge rank 1 (23 Dec): the single-target half of the
  // same taunt -- see getForcedTaunt's own header (companion.js).
  "singleTauntCreature", "singleTauntTurnsLeft",
  // Bulwark's Punishing Block (23 Dec): see combat.player's own field
  // comment above.
  "punishingBlockStacks",
  // Bulwark's Interpose/The Last Wall (23 Dec): see combat.player's own
  // field comments above.
  "interposeUsedThisRound", "lastWallUsesThisCombat",
  // Onslaught's Pressing Advance/Unending Onslaught (23 Dec): see
  // combat.player's own init-literal comments below.
  "pressingAdvanceStacks", "unendingOnslaughtTurnsLeft",
  // Kar'Mhal's Rite's Red Tithe/War-Chant/Oath of Conviction/Bloodied
  // Resolve/Kar'Mhal's Chosen (23 Dec): see combat.player's own
  // init-literal comments below.
  "pendingNextAttackBuff", "karMhalChosenTurnsLeft", "oathOfConvictionSworn",
  "bloodiedResolveUsedThisRound",
  // Marksman's Patient Draw/Weak Point/Deadeye (23 Dec): see
  // combat.player's own init-literal comments below.
  "tookDamageThisRound", "patientDrawStacks", "weakPointCritPreroll",
  "pendingCritChanceMultiplier",
  // Skirmisher's Countercut/Unseen Opening/Untouchable (23 Dec): see
  // combat.player's own init-literal comments below.
  "countercutUsedThisRound", "firstEnemyAttackResolved", "untouchableTurnsLeft",
  // Deepfire Alchemy's Volatility/Packed Powder/Gethak Unbound (23 Dec):
  // see combat.player's own init-literal comments below.
  "deepfireVolatilityStacks", "packedPowderFraction", "pendingGethakUnboundBonusPct",
  // Wildcasting's Strain/Exhaustion/Overflow/Unbound (24 Dec): see
  // combat.player's own init-literal comments below.
  "wildcastingStrain", "wildcastingStrainLastRound", "mustSkipNextAction",
  "unboundTurnsLeft", "pendingOverflowMagicPctBonus",
  // Slipstream's Slip/Gone in the Mist (24 Dec): see combat.player's
  // own init-literal comments below.
  "pendingSlipAccDebuffPts", "goneInTheMistTurnsLeft",
  // Berserker's Rage/Frenzy (24 Dec): see combat.player's own init-
  // literal comments below.
  "rage", "frenzyTurnsLeft", "frenzyAutoAttackInFlight",
  "pendingBerserkerRageBonusPct", "pendingBerserkerGambleHits", "perHitCritChanceBonusInFlight",
  // Juggernaut's Brace for Impact/Iron Mountain/Titan's Stride (24 Dec):
  // see combat.player's own init-literal comments below. Plating itself
  // is NOT a new field -- it's the existing tempHealth (already on this
  // list), per the tree's own doc text ("built on the engine's existing
  // Temporary Health").
  "bracedForImpactTurns", "ironMountainUsedThisFight", "ironMountainTurns",
  "titansStrideTurns", "titansStrideHealthBonusApplied",
  // Nightblade's Opening Act/Twice the Knife/Master of Shadows (24
  // Dec): see combat.player's own init-literal comments below.
  "openingActUsedThisFight", "pendingOpeningActBonusPct",
  "pendingTwiceTheKnifeFollowup", "masterOfShadowsTurnsLeft",
  // Hunt Master's Hunter's Mark/Coordinated Strike/Alpha's Resolve/
  // Press the Advantage/Apex Predator/Run Them Down (24 Dec): see
  // combat.player's own init-literal comments below.
  "huntersMarkTargetIndex", "pendingCoordinatedStrikeBonusDmg",
  "packInstinctBonusPct", "apexPredatorUsedThisFight",
  "runThemDownTurns",
];

// Step 1h-iii: the explicit player combat store. Captures each
// PLAYER_FIELDS entry's current value (set moments earlier by the big
// state.combat object literal in startCombat) into a real, inspectable
// object hanging off state.combat.player -- makePlayerCombatant's own
// `store` points here (combatant.js), the same shape every ally/enemy
// combatant view already has (store: ally / store: enemySlot) -- a
// tight, fighter-specific bag instead of the whole combat object.
//
// wirePlayerFieldsProxy (the backward-compatible combat.<field>/
// state.combat.<field> accessor layer this replaced -- step 1h-iii's own
// first commit built it on top of this same store, specifically so the
// alias and the real spelling could coexist with zero risk of drifting
// apart while every call site was rewritten one batch at a time) is
// deleted now that none exist anymore: a full-repo grep (every tracked
// .js/.html file) found zero remaining combat.<field>/state.combat.
// <field> occurrences for any of these 130 names before this deletion.
//
// Deletes each field off combat itself after copying its initial value
// (set moments earlier by the big state.combat object literal) into the
// store: wirePlayerFieldsProxy used to achieve the same end result by
// REDEFINING the property as an accessor, which has the same practical
// effect of removing the flat data property -- without an explicit
// delete here, that stale initial value would keep sitting on combat,
// untouched and disconnected from combat.player, forever (returning its
// frozen fight-start value to anything that reads it, not undefined --
// worse than a loud failure). The delete is what actually proves
// "accessing the old way returns undefined, nothing was missed" true.
function makePlayerCombatStore(combat) {
  const store = {};
  PLAYER_FIELDS.forEach((field) => {
    store[field] = combat[field];
    delete combat[field];
  });
  return store;
}

// Every enemy still standing, in roster order.
function aliveEnemies(state) {
  return state.combat ? state.combat.enemies.filter((e) => e.alive) : [];
}

// Shared loop-continuation predicate for the initiative pipeline
// (resolveSpeedInitiative/resolveRemainingInitiativeActions): a fight
// keeps resolving allies' and enemies' turns as long as there's still a
// fight (state.combat), someone left to fight it (aliveEnemies), and
// either the player is still standing OR the player is merely downed
// (state.playerDowned — see resolvePlayerDefeatOrDowned) rather than
// truly defeated. A downed player persistently sits at <=0 Health for
// the rest of the fight, so "state.health > 0" alone would stop these
// loops dead the instant they go down; playerDowned is what tells them
// to keep going without the player, exactly as if nothing happened.
function combatOngoing(state) {
  return !!state.combat && (state.health > 0 || state.playerDowned) && aliveEnemies(state).length > 0;
}

// Master of Arms (Artifact): whether the given effect id is specifically
// on the equipped Main Hand item (not just equipped somewhere), so its
// "doubles if applicable" clause can target only that source. A general
// presence check across all gear can't answer this.
function mainhandGrants(state, effectId) {
  const item = state.equipment.mainhand;
  const def = item && ITEM_DEFS[item];
  return !!(def && def.effects && def.effects.includes(effectId));
}
// 2e §3 ruling (Tyler, 20 Nov): the registry's own "effect:master_of_arms"
// entry (js/data/modifiers.js) is now the single source of truth for
// WHICH effect keys Master of Arms amplifies -- its own `amplifies`
// array, not a hardcoded id repeated at each of this function's 9 call
// sites. Every existing call site is unchanged; only this function's
// own internals now consult the registry's data.
function masterOfArmsDoubles(holder, effectId) {
  // 2g: swapped the raw hasEffect for sourceActiveOn -- this function is
  // itself the shared presence-check helper every one of its 9 call
  // sites goes through, so the check genuinely needs to stay here.
  // M2 close-out (30 Nov): param renamed state -> holder -- already
  // holder-generic (several call sites already pass `holder`/
  // `ctx.holder`, not just the player's `state`), so this was the
  // literal "state" text match only, no behavior change.
  const entry = MODIFIERS["effect:master_of_arms"];
  return sourceActiveOn(holder, { kind: "effect", id: "master_of_arms" }) && entry.amplifies.includes(effectId) && mainhandGrants(holder, effectId);
}

// Creature names that are already articled ("The Turned") or proper nouns
// ("Druith, the Ancient") shouldn't get a second "A"/"An"/"the" stuck in front.
function isSelfArticled(name) {
  return /^(the|a|an)\s/i.test(name) || name.includes(",");
}

function articled(name) {
  if (isSelfArticled(name)) return name;
  const vowel = /^[aeiou]/i.test(name);
  return `${vowel ? "An" : "A"} ${name}`;
}

// "the Stoneback Beetle" vs. "The Turned" / "Druith, the Ancient" as-is
function withThe(name, capitalize) {
  const out = isSelfArticled(name) ? name : `the ${name}`;
  return capitalize ? out.charAt(0).toUpperCase() + out.slice(1) : out;
}

// Disarm applies a lasting penalty to the creature's effective attack for
// the rest of the encounter; everything that computes enemy retaliation
// damage should go through this instead of reading creature.atk directly.
function effectiveEnemyAtk(state, creature) {
  // Enemy mages (data/enemymages.js) have `magic` and no `atk` at all —
  // reading creature.atk directly made every physical-path hit from one
  // (a failed flee, any swing at an ally) NaN, which then poisoned
  // state.health / ally.health permanently. Fall back to their magic.
  // A bestiary spellcaster (`spellcaster: true`) has both, and always hits
  // with its Magic.
  const usesMagic = creature.magic != null && (creature.spellcaster || creature.atk == null);
  const base = usesMagic ? creature.magic : creature.atk != null ? creature.atk : 1;
  // Phase 3 3c: stat.atk (calculateStatBonus, modifiers.js) -- DRA-P03/
  // First Sword's Legacy's own +3 Attack while their attempt.start-set
  // flag is active, a non-mutating read replacing the old bespoke
  // resolver's own creature.atk += 3 / -= 3 bracket (deleted Step 3d;
  // see tools/tests/fixtures/dregnar_golden_turns.json for its
  // preserved per-turn output). A no-op for every other creature
  // (nothing else registers on "stat.atk" today).
  const bonus = calculateStatBonus(creature, "enemy", "atk", { holder: creature, role: "enemy", creature });
  const slot = activeEnemySlot(state.combat);
  const statusPenalty = enemyStatusFlatStatTotal(slot, "atk");
  // Lancer's Disarm (23 Dec): the atkPct sibling of effectiveEnemyDefense's
  // own defPct read (Breaker's fix, just above in this file's history) --
  // enemyStatusPctStatTotal already reads any statKey generically; atkPct
  // was declared on several statuses (intimidated, fear, sang_iag_poison,
  // predators_presence, lingering_regret) but genuinely never read from
  // here before now, confirmed by direct grep. Applied as a multiplier on
  // the creature's own base Attack, same point effectiveEnemyDefense's
  // own pctPenalty is applied, before the additive flat terms.
  const pctPenalty = enemyStatusPctStatTotal(slot, "atkPct");
  const own = enemySlotForCreature(state, creature);
  const passivePct = own && own.passiveAttackMods ? own.passiveAttackMods.atkPct : 0;
  return Math.max(1, base * (1 + pctPenalty + passivePct) - (slot.enemyAtkPenalty || 0) + statusPenalty + bonus);
}

// Enemy status system, spec v0.2, step 1 -- the enemyDefPenalty sibling of
// effectiveEnemyAtk above. No existing call reads creature.def directly
// for an enemy without ALSO reading enemyDefPenalty inline (rollPlayerDamage,
// pipeline.js's own physical/magic branches) -- both route through this
// instead, same "a NEW effectiveEnemyDefense" the spec calls for. Raw
// enemyDefPenalty stays alive (Corrode's own write migrates to the status
// bag in step 3; Unsettling/synergy.js's unrelated writes to this same
// field are untouched either way) -- this sums both halves.
function effectiveEnemyDefense(state, creature) {
  // "Whoever happens to be active" isn't guaranteed to be the one being
  // hit (AOE, a reaction against a non-active pack member, ...) -- same
  // reasoning applyEnemySelfModifier's own lookup-by-creature-object
  // already documents, so this finds the creature's own slot rather than
  // assuming activeEnemySlot the way effectiveEnemyAtk's pre-existing
  // convention does (a narrower assumption that already held for Disarm,
  // since the player can only ever Disarm their current target).
  const slot = state.combat && state.combat.enemies.find((e) => e.creatureObj === creature);
  if (!slot) return creature.def || 0;
  // enemyStatusFlatStatTotal's own debuff values are already negative
  // (a status's def: -8 IS the signed delta), so it's added, same
  // convention as playerStatusStatTotal's own callers.
  const statusPenalty = enemyStatusFlatStatTotal(slot, "def");
  // Breaker's Sunder Armor/Heavy Mastery (23 Dec): the first percentage-
  // based enemy Defense debuff -- enemyStatusPctStatTotal already reads
  // ANY statKey generically (slowed's own spdPct/agiPct, intimidated's
  // atkPct are the existing precedent); "defPct" was simply never read
  // from here before now. Applied as a multiplier on the creature's own
  // base Defense, same point in the formula flat penalties are added.
  const pctPenalty = enemyStatusPctStatTotal(slot, "defPct");
  return Math.max(0, (creature.def || 0) * enemyPassiveDefenseMult(slot) * (1 + pctPenalty)) - (slot.enemyDefPenalty || 0) + statusPenalty;
}
// Breaker (23 Dec): the shared creature->slot lookup effectiveEnemyDefense
// already does inline, factored out so Weight of Iron's own status check
// (and anything else that needs a creature's slot from a bare
// calculateDamage.outgoing ctx, which carries `creature` but not the
// slot) doesn't repeat it.
function enemySlotForCreature(state, creature) {
  return state.combat && state.combat.enemies.find((e) => e.creatureObj === creature);
}

// A3 (Tyler 13 Nov, approved): Chilled/Frozen's own debuff on an enemy --
// Agility -10 for either tier, plus Speed -10/Accuracy -5 once it's
// escalated to Frozen (A1's own "strictly worse than Chilled" values).
// Enemy status system spec v0.2 step 2: chilled/frozen now live in the
// bag (frostOnHit, enemystatus.js), each with its own STATUS_EFFECTS
// debuff entry matching these exact numbers -- enemyStatusFlatStatTotal
// below already sums them with no separate chill-specific helper needed
// (the old enemyChillPenalty, which read the now-removed `chill` field,
// is deleted). Immunity (Winter Coat/statusImmune) is still checked once
// at application (PIPELINE_HOOKS.frostOnHit), unchanged.
// Everything that reads an enemy's own Agility/Speed/Accuracy for combat
// math (hit chance, initiative order) should go through these instead of
// creature.agi/.spd/.acc directly, same convention effectiveEnemyAtk
// already set for Disarm's own attack penalty. Takes the enemy's own
// PER_ENEMY_FIELDS wrapper (NOT creatureObj) -- see the comment above.
function effectiveEnemyAgility(enemySlot) {
  // Bug fix (2 Jan 2027), Bug 45: Slowed's own agiPct/spdPct (-0.1/-0.2,
  // enemyabilities.js) were declared from the very first enemy status
  // system commit but never actually read for an enemy here -- same
  // "declared but never read" gap Disarm's atkPct/Sunder Armor's defPct
  // (effectiveEnemyAtk/effectiveEnemyDefense, just above) already had
  // before their own fixes. Applied as a multiplier on the creature's
  // own base stat, same point pctPenalty lands in those two siblings.
  const pctPenalty = enemyStatusPctStatTotal(enemySlot, "agiPct");
  return Math.max(0, (enemySlot.creatureObj.agi || 0) * (1 + pctPenalty) + enemyStatusFlatStatTotal(enemySlot, "agi") + enemyPassiveAgility(enemySlot));
}
function effectiveEnemySpeed(enemySlot) {
  // Bug fix (2 Jan 2027), Bug 45: same spdPct gap as effectiveEnemyAgility's
  // own agiPct fix just above.
  const pctPenalty = enemyStatusPctStatTotal(enemySlot, "spdPct");
  return Math.max(0, (enemySlot.creatureObj.spd || 0) * (1 + pctPenalty) + enemyStatusFlatStatTotal(enemySlot, "spd"));
}
function effectiveEnemyAccuracy(enemySlot) {
  return Math.max(0, (enemySlot.creatureObj.acc || 0) + enemyStatusFlatStatTotal(enemySlot, "acc") + (enemySlot.passiveAttackMods ? enemySlot.passiveAttackMods.acc : 0));
}

// Whether an attack connects at all, before any damage math or special
// miss/evasion effect runs — a contested Accuracy-vs-Agility roll, 50/50
// at equal stats, shifting 3% per point of difference either way and
// clamped to [10%, 90%] so neither side can ever guarantee a hit or a
// miss purely by stacking one stat. Both the player's own attacks
// (state.accuracy vs creature.agi) and enemy retaliation (creature.acc vs
// state.agility) go through this, in that same attacker/defender shape.
// extraChance: a direct hit-chance-percentage bonus/penalty (0.02 = +2
// percentage points), layered on top of the Accuracy/Agility formula
// rather than converted into "equivalent Accuracy points" — used by
// Veteran of a Hundred Battles (engine/companion.js), whose "+2%
// Accuracy" reads as a hit-chance bonus, not a stat increase.
// Ability-tree engine rules, item 3 (18 Dec): `dodge` (the DEFENDER's
// own effectiveDodgeChance, modifiers.js -- already capped at 0.50
// there) subtracts from the raw formula BEFORE the existing [0.10,
// 0.90] clamp below, not from its already-clamped output -- so the
// 10% minimum always holds (dodge can never push a hit chance below
// it) and a defender's dodge is never wasted against an attacker
// whose own raw accuracy would have clamped to 90% anyway (subtracting
// after that clamp would silently cap how much dodge could ever matter
// at high attacker accuracy; subtracting before it doesn't). Optional
// and defaults to 0 -- every existing caller that doesn't pass it is
// byte-identical to before this item.
function hitChance(attackerAccuracy, defenderAgility, extraChance, dodge) {
  return Math.max(0.10, Math.min(0.90, 0.5 + ((attackerAccuracy || 0) - (defenderAgility || 0)) * 0.03 + (extraChance || 0) - (dodge || 0)));
}

function attackConnects(attackerAccuracy, defenderAgility, extraChance, dodge) {
  return Math.random() < hitChance(attackerAccuracy, defenderAgility, extraChance, dodge);
}

// ---- v0.11 combat retune: unified Defense mitigation ----
// Every damage path in the game (player physical, player spell, enemy
// physical, enemy ability, enemy mage, failed flee, allies/companions in
// both directions) used to carry its own Defense rule — subtract 100%,
// 50%, 33% or 10% of Defense, floor at 0 or 1. Subtractive Defense has a
// cliff at both ends: once Defense >= incoming power the hit does nothing
// (geared players became immune to Normal/Elite enemies by mid-game), and
// once power >> Defense the hit is effectively unmitigated (World Bosses
// one-shot). This replaces all of them with one RATIO rule:
//
//   damage = power^2 / (power + defense * DEF_WEIGHT)
//
// power == defense -> half damage; defense 3x power -> a quarter; defense
// never zeroes a hit and never stops mattering. Every connecting hit with
// any power behind it deals at least 1. Damage multipliers (crits, Feint,
// set bonuses, dmgReduction) apply AFTER mitigation, so a 1.5x crit is
// exactly 1.5x the damage, not 1.5x the pre-armor power (which the
// squared term would amplify to ~2x).
const DEF_WEIGHT = 1.0;
function mitigate(power, defense) {
  if (!(power > 0)) return 0;
  const d = Math.max(0, defense || 0) * DEF_WEIGHT;
  return (power * power) / (power + d);
}
// Bulwark's Interpose (23 Dec): "using your Defense" -- by the time an
// ally-protection hook sees `edmg`, it's already been mitigated against
// the ALLY's own Defense (the ally-damage pipeline resolves that before
// ON_INCOMING_DAMAGE_ALLY_HOOKS ever runs), and this hook has no access
// to the original hit's pre-mitigation power, only that post-mitigation
// number. mitigate()'s own curve (power^2/(power+d)) is cleanly
// invertible (the quadratic power^2 - edmg*power - edmg*d = 0), so this
// re-derives the implied power from (edmg, the ally's own effective
// Defense) and reapplies the SAME curve against the player's own
// Defense -- a disclosed approximation of "the hit, recomputed against
// your Defense instead," not a second random roll against the
// original attacker (nothing here has the attacker's own atk/formula
// in scope to re-roll from).
function interposeRedirectedDamage(state, ally, edmg) {
  const d = Math.max(0, effectiveAllyDef(ally) || 0) * DEF_WEIGHT;
  const impliedPower = (edmg + Math.sqrt(edmg * edmg + 4 * edmg * d)) / 2;
  return Math.max(1, Math.round(mitigate(impliedPower, effectivePlayerDef(state))));
}
// Random spread for an enemy ability hit — abilities used to be a fixed
// atk * dmgMult with no variance at all, unlike every ordinary swing.
function abilityPower(atk, dmgMult) {
  return atk * dmgMult * (0.9 + Math.random() * 0.2);
}

// Elemental Sovereignty (First Sword's Regalia 10pc, exclusive): +15% to
// Attack/Defense/Magic/Accuracy/Agility/Speed (not Health) for 2 global
// turns after a qualifying water-element cast, applied here at each of
// those stats' own single "effective" accessor — the same convention
// dungeonTorchRationMultiplier already uses — so it's computed off the
// already-scaled-and-equipped value, never recursively re-applied across
// a refresh (each call just re-reads the live base, it doesn't compound).
function sovereigntyMultiplier(state) {
  return state.combat && state.combat.player.sovereigntyTurnsLeft > 0 ? 1.15 : 1;
}

// Earth's Stoneskin adds a temporary universal defense bonus; Evasive
// Guard and Queen Carapace's carapace_adaptation each add a permanent-
// for-the-fight bonus (capped +3 and +9 respectively) whenever their
// trigger fires — everything that computes damage taken should go
// through this instead of state.def.
function effectivePlayerDef(state) {
  const combat = state.combat;
  const buff = combat.player.defBuffTurns > 0 ? combat.player.defBuffAmount || 0 : 0;
  // Ordered Mind (Regalia): +2 Defense (cap +12) every time a negative
  // status is resisted/ignored — see applyPlayerStatus. Calm Waters
  // (Regalia): a temporary Defense bonus whenever Cleansing Current clears
  // a status — see applyStatusCleanseOnHeal.
  const calmWatersDef = combat.player.calmWatersTurns > 0 ? combat.player.calmWatersDefBonus || 0 : 0;
  // v0.11: flat in-combat stacks scale through flatStat (PLAYER_STAT_SCALE);
  // `buff` and playerBuffs are already scaled where they're granted.
  // Evasive Guard's stack now lives on its own registry entry's state
  // (Amendment 1, Phase 2 step 2c rework), not combat.player.evasiveGuardBonus.
  const evasiveGuardStacks = modifierStateFor(state, "player", "effect:evasive_guard", MODIFIERS["effect:evasive_guard"]).stacks || 0;
  const flatStacks = evasiveGuardStacks + (combat.player.forestGuardianBonus || 0) + (combat.player.queenCarapaceBonus || 0) + (combat.player.whiteWatchRiposteDefBonus || 0) + calculateStatBonus(state, "player", "def", { holder: state, role: "player" }) + (combat.player.livingSteelBonus || 0) + (combat.player.battleTemperedDefStacks || 0) + (combat.player.compassionsGraceDefStacks || 0) * 2 + (combat.player.windsOfChangeDef || 0) + (combat.player.avatarOfChaosDefBonus || 0) + (combat.player.wallsEndureDefStacks || 0) + (combat.player.avatarOfEnduranceDefBonus || 0) + (combat.player.reinforcedDefStacks || 0) + (combat.player.orderedMindDefStacks || 0) + calmWatersDef;
  const additiveBase = state.def + buff + flatStat(flatStacks) + playerBuffStatTotal(state, "def");
  // "stat.def" statMultiplier entries (The Empty Hand, Tonics' defPctBuff,
  // Throw Caution's -20%) scale the additive total -- same two-stage
  // additive-then-multiplicative shape calculateStatBonus/
  // calculateStatMultiplier already split for every other derived stat.
  const base = calculateStatMultiplier(state, "player", "def", { holder: state, role: "player" }, additiveBase);
  // Enemy Ability Engine (data/enemyabilities.js): a Defense-reducing
  // status an enemy's active ability just inflicted (Shield Crush, ...),
  // summed across whatever's currently active in combat.player.playerStatuses.
  // Already negative (a debuff's own `def` value IS the signed delta —
  // -10 means "10 less Defense"), so it's added, not subtracted.
  const penalty = playerStatusStatTotal(state, "def");
  // dungeonTorchRationMultiplier (engine/dungeon.js): Dungeon Delve's
  // rationless debuff, applied to the whole effective value (same
  // treatment as effectivePlayerAtk below) rather than just state.def —
  // a no-op (returns 1) outside an active dungeon run.
  const ratioMult = dungeonTorchRationMultiplier(state, "def") * sovereigntyMultiplier(state);
  if (penalty >= 0) return Math.round(base * ratioMult);
  // Bedrock (Regalia): Defense reductions can never push effective Defense
  // below 75% of its own unreduced base — floors the penalty rather than
  // negating it outright, unlike Unbreakable/Corrosionproof below (which
  // shrink or fully ignore the FIRST reduction at the moment it's applied).
  const reduced = base + penalty;
  // Bedrock's floor is now a registry behavior dispatched via
  // applyStatDefFloor (Amendment 1, js/data/modifiers.js), for whichever
  // fighter's Defense is being read -- effectiveAllyDef/stat()'s enemy
  // "def" case call the same helper.
  const floored = applyStatDefFloor(state, "player", base, reduced);
  return Math.round(floored * ratioMult);
}

// ---- Enemy Ability Engine: player-facing status effects ----
// state.combat.player.playerStatuses is keyed by a status id (STATUS_EFFECTS'
// own keys for named statuses; "custom:<abilityId>:<stat>" for one-off
// magnitudes an ability defines inline via `inflict.custom` — namespaced
// per stat so, e.g., a Defense-reducing custom debuff and an
// Accuracy-reducing one from different abilities never collide or
// overwrite each other). Each entry: { name, debuff: {...}, dot: {...},
// turnsLeft, stacks }. Reapplying a non-stacking entry refreshes its
// duration in place, matching the codex's own repeated "does not stack;
// reapplication refreshes the duration" wording; Bleed/Constrict stack
// instead, up to their own cap.
// Crafted-potion buffs (data/items.js's useEffect.type "buff", see
// applyConsumableEffect below) — combat.player.playerBuffs is keyed by stat
// (abbreviated: def/agi/acc/spd, matching playerStatusStatTotal's own
// debuff keys below, not STAT_LABELS' full display names), one entry per
// stat rather than playerStatuses' per-source-id keying, since only one
// crafted buff can be active per stat at a time (drinking a second
// refreshes it, same non-stacking convention as a repeated status). A
// brand new system, deliberately NOT covered by Avatar of Time's
// buff-turn freeze (combat.js's beginTurn) — that freeze is narrowly
// scoped to the pre-existing defBuffTurns/atkBuffTurns/magicBuffTurns
// gear-set fields, not a general "every buff" rule.
function playerBuffStatTotal(state, statKey) {
  const buffs = (state.combat && state.combat.player.playerBuffs) || {};
  const entry = buffs[statKey];
  return entry ? entry.amount : 0;
}

// Tonics' Long Brew (23 Dec): "your tonics last 1/2 rounds longer" --
// a flat bonus added to every tonic-tagged buffFriendly/partyBuff's own
// `turns` at cast time (not re-read every tick), so a build that learns
// Long Brew mid-fight doesn't retroactively extend a buff already on
// the clock. Gated by the caller on cfg.tonic, not applied to every
// timed buff in the game (War-Chant/Hold Fast aren't tonics).
function tonicTurnsBonus(state) {
  const rank = state.learnedNodes.long_brew || 0;
  return [0, 1, 2][Math.min(rank, 2)];
}

// Tonics' Tempered Blood (23 Dec): "friendlies under any of your
// tonics take less damage" -- scans the holder's own buff bag for ANY
// entry carrying the `tonic: true` tag Rousing Tonic/Fortify/
// Quickening Draught/Elixir of the Unbroken all set, rather than
// naming a fixed list of buff keys (atkPctBuff is ALSO written by
// War-Chant/Kar'Mhal's Chosen, which are not tonics -- the tag is what
// actually means "this came from a Tonics active," not the key name).
function hasTonicBuff(holder, role) {
  const buffs = role === "ally" ? (holder.buffs || {}) : ((holder.combat && holder.combat.player.playerBuffs) || {});
  return Object.values(buffs).some((b) => b && b.tonic);
}

// Ticks every active crafted-potion buff down by one turn, deleting it
// once its turns run out — mirrors tickPlayerStatuses exactly (including
// its silent-on-expiry convention, no "wears off" line), just for a
// positive effect instead of a negative one.
function tickPlayerBuffs(state) {
  const buffs = state.combat.player.playerBuffs;
  const lines = [];
  for (const key of Object.keys(buffs)) {
    // Kar'Mhal's Rite's War-Chant (23 Dec): a generic "while this buff
    // is active, lose X% max Health per round" tick -- a brand new key
    // any future timed self-buff with the same cost shape can reuse,
    // read here (before the turns-- below) so War-Chant's own last
    // round still drains, same as its 3 rounds of Attack buff still apply.
    if (buffs[key].drainMaxHpPctPerTurn) {
      lines.push(...applySelfHealthCost(state, Math.ceil(state.maxHealth * buffs[key].drainMaxHpPctPerTurn)));
    }
    // Remedies' Lingering Salve (23 Dec): the player-side sibling of
    // tickAllyBuffs' own healPctPerTurn (companion.js) -- same generic
    // "heal X% of max Health per round" key, read the same way before
    // the turns-- below so the buff's own last round still heals.
    // Injury System v0.2 §3's "healing does nothing to a downed fighter"
    // rule, the same guard applyHeal's own call to healFighter sits
    // behind -- this is the one healFighter call site in the file that
    // ISN'T already behind that guard (fires from a round tick, not a
    // player action, so the parser's own downed-turn block never
    // reaches it).
    if (buffs[key].healPctPerTurn && state.combat && !state.playerDowned) {
      const amount = Math.max(1, Math.round(state.maxHealth * buffs[key].healPctPerTurn));
      const { lines: hLines } = healFighter(state, "player", amount, "lingering_salve", { state });
      lines.push(...hLines);
    }
    // Spellblade's Bastion of the Rivers (24 Dec): the recurring half
    // of "you regain a barrier... each round" for 3 rounds -- same
    // "read before turns-- below, so the last round still fires"
    // shape as healPctPerTurn/drainMaxHpPctPerTurn just above. Routes
    // through grantTempHealthBuffer (the one-buffer primitive), so a
    // bigger barrier already in place from elsewhere is never clobbered.
    if (buffs[key].barrierPctPerTurn && state.combat) {
      grantTempHealthBuffer(state.combat.player, Math.round(state.maxHealth * buffs[key].barrierPctPerTurn));
    }
    buffs[key].turns -= 1;
    if (buffs[key].turns <= 0) delete buffs[key];
  }
  return lines;
}

function playerStatusStatTotal(state, statKey) {
  const statuses = (state.combat && state.combat.player.playerStatuses) || {};
  let total = 0;
  for (const entry of Object.values(statuses)) {
    if (!entry.debuff) continue;
    const stacks = entry.stacks || 1;
    if (typeof entry.debuff[statKey] === "number") total += entry.debuff[statKey] * stacks;
  }
  return total;
}
function playerStatusStatPctTotal(state, statKey) {
  const statuses = (state.combat && state.combat.player.playerStatuses) || {};
  let total = 0;
  for (const entry of Object.values(statuses)) {
    if (!entry.debuff) continue;
    if (typeof entry.debuff[statKey] === "number") total += entry.debuff[statKey];
  }
  return total;
}
// 2e-1 (20 Nov): statPctTotal generalized by role -- playerStatusStatPctTotal
// itself is untouched (still read directly by every one of its existing
// player-only callers), but healingReceivedPct's own registry entry
// (heal.incoming) needs the SAME lookup for an ally receiver too, per
// Tyler's own ruling ("the status penalty on an ally is also a
// widening... the ally dispatch is wired, but it only applies when R1
// is on"). Reads ally.statuses (the per-ally status bag Toxic
// Preparation/Winter's Verdict's own ally branches already use), same
// {debuff: {...}} shape as combat.player.playerStatuses.
function statusStatPctTotalFor(holder, holderRole, statKey) {
  if (holderRole === "player") return playerStatusStatPctTotal(holder, statKey);
  const statuses = holder.statuses || {};
  let total = 0;
  for (const entry of Object.values(statuses)) {
    if (!entry.debuff) continue;
    if (typeof entry.debuff[statKey] === "number") total += entry.debuff[statKey];
  }
  return total;
}
function effectivePlayerAgility(state) {
  const pct = playerStatusStatPctTotal(state, "agiPct");
  // Bug fix (2 Jan 2027), Bug 43: Balanced Grip/Light Step's Agility half
  // (tree:lancer:balanced_grip, tree:skirmisher:light_step_agi,
  // modifiers.js) are registered as "stat.agi" statBonus entries, same
  // shape as Perfect Balance/Expanding Mind on "stat.atk"/"stat.magic" --
  // but unlike effectivePlayerAtk/effectivePlayerMagic, nothing here ever
  // called calculateStatBonus for "agi", so both nodes' own bonus was
  // computed by calculateStatBonus and then simply discarded.
  const base = state.agility + playerStatusStatTotal(state, "agi") + playerBuffStatTotal(state, "agi") + calculateStatBonus(state, "player", "agi", { holder: state, role: "player" });
  // dungeonTorchRationMultiplier (engine/dungeon.js): Dungeon Delve's
  // torchless debuff — a no-op (returns 1) outside an active dungeon run.
  return Math.max(0, Math.round(base * (1 + pct) * dungeonTorchRationMultiplier(state, "agility") * sovereigntyMultiplier(state)));
}
function effectivePlayerAccuracy(state) {
  const base = state.accuracy + playerStatusStatTotal(state, "acc") + playerBuffStatTotal(state, "acc");
  return Math.max(0, Math.round(base * dungeonTorchRationMultiplier(state, "accuracy") * sovereigntyMultiplier(state)));
}
// Shared core of effectivePlayerAtk/peekPlayerAtk below — every term
// except the Siege Corps charge, which the two callers supply differently
// (one consumes it, one peeks it). Splitting it out means the formula
// itself can never drift between the two — same reasoning combatant.js's
// stat()-purity rule exists for in the first place (step 1e handoff §3.2).
function computeEffectivePlayerAtk(state, siegeCorpsTerm) {
  const combat = state.combat;
  const atkBuff = combat.player.atkBuffTurns > 0 ? combat.player.atkBuffAmount || 0 : 0;
  const everyChoiceAtk = combat.player.everyChoiceAtkStacks || 0;
  const battleTemperedAtk = combat.player.battleTemperedAtkStacks || 0;
  // v0.11: every in-combat stack below is a flat "+N Attack" authored in
  // stat points, so the sum goes through flatStat (PLAYER_STAT_SCALE).
  // atkBuff and playerBuffs are already scaled where they're granted.
  const flatStacks =
    siegeCorpsTerm +
    calculateStatBonus(state, "player", "atk", { holder: state, role: "player" }) +
    (combat.player.lastStandAtkBonus || 0) +
    (combat.player.livingSteelBonus || 0) +
    everyChoiceAtk * 2 +
    battleTemperedAtk +
    (combat.player.windsOfChangeAtk || 0) +
    (combat.player.avatarOfChaosAtkBonus || 0) +
    (combat.player.avatarOfEnduranceAtkBonus || 0) +
    (combat.player.workRefinesAtkStacks || 0) +
    (combat.player.avatarOfCreationAtkStacks || 0) +
    (combat.player.vanguardMomentumStacks || 0);
  const additiveAtk = state.atk + flatStat(flatStacks) + atkBuff + playerBuffStatTotal(state, "atk");
  // Bug fix (31 Dec 2026): "stat.atk" statMultiplier entries (The Empty
  // Hand, War-Chant/Frenzy/Kar'Mhal's Chosen's atkPctBuff) now scale the
  // additive total here, live, every time Attack is actually computed
  // for combat math -- same two-stage additive-then-multiplicative
  // shape effectivePlayerDef already uses for "stat.def" just above.
  // Previously this multiplier was only ever baked into state.atk by
  // recomputeStats (state.js), so a buff granted mid-fight (no
  // recomputeStats call of its own) had no effect on real damage until
  // some unrelated later event happened to call recomputeStats again.
  const atk = calculateStatMultiplier(state, "player", "atk", { holder: state, role: "player" }, additiveAtk);
  // Attack penalties from enemy statuses, same order as effectiveAllyAtk:
  // flat ones (Weapon Hook, Boarding Hook, ...), then percentage ones
  // (Disarm, Feared, Lingering Regret, ...).
  const statusPct = Math.max(-0.9, playerStatusStatPctTotal(state, "atkPct"));
  return Math.round(Math.max(1, atk + playerStatusStatTotal(state, "atk")) * (1 + statusPct) * dungeonTorchRationMultiplier(state, "atk") * sovereigntyMultiplier(state));
}
function effectivePlayerAtk(state) {
  // Same formula rollPlayerDamage's physical branch has always inlined —
  // pulled out here so Dungeon Delve's rationless debuff (and anything
  // else later) has one place to read/scale, rather than re-deriving it.
  // Calls consumeSiegeCorpsAtkCharge exactly once, same as before this
  // was extracted — its charge-consuming side effect must not fire twice
  // in the same damage roll (see rollPlayerDamage, which now calls this
  // once and reuses the result for crushMult/craftsmanMult too).
  //
  // UNCHANGED by the step 1e handoff §3.2 purity fix below — this is the
  // function every not-yet-migrated player action (rollPlayerDamage, and
  // everything that still calls it: Decoy/Ambush/Disarm/element abilities)
  // keeps calling directly, so its consuming behavior must stay exactly
  // as it's always been until each of those is migrated in turn.
  return computeEffectivePlayerAtk(state, consumeSiegeCorpsAtkCharge(state));
}
// Pure twin of effectivePlayerAtk, for the new pipeline's own stat()
// accessor (combatant.js) and the step 1e basic-attack path
// (pipeline.js's calculateDamagePlayerActor): PEEKS the Siege Corps
// charge instead of consuming it. Reading a stat must never mutate state
// (combatant.js's hard rule) — effectivePlayerAtk violated that the
// moment stat()'s "atk" case started calling it directly (unnoticed until
// now, since nothing had yet called stat(player, "atk") more than once
// per hit, or outside of resolving a hit at all). The pipeline's own
// applyAndReactPlayerActor (step 5) is what actually spends the charge
// now, once, after a physical hit resolves — see that function's own
// comment in pipeline.js. Produces the IDENTICAL number as
// effectivePlayerAtk on any single call (same formula, same charge value
// read either way) — only WHEN the charge is spent moved, never what the
// roll comes out to; phase1_step1a_combatant_ledger.js's PARITY-PLAYER-07
// proves both halves of that directly.
function peekPlayerAtk(state) {
  return computeEffectivePlayerAtk(state, peekSiegeCorpsAtkCharge(state));
}
function effectivePlayerSpeedForInitiative(state) {
  const pct = playerStatusStatPctTotal(state, "spdPct");
  // Bug fix (2 Jan 2027), Bug 43: same gap as effectivePlayerAgility just
  // above -- Light Step's Speed half (tree:skirmisher:light_step_spd,
  // modifiers.js) is a "stat.spd" statBonus entry, but nothing here ever
  // called calculateStatBonus for "spd".
  const base = state.speed + playerStatusStatTotal(state, "spd") + playerBuffStatTotal(state, "spd") + calculateStatBonus(state, "player", "spd", { holder: state, role: "player" });
  return Math.max(0, Math.round(base * (1 + pct) * sovereigntyMultiplier(state)));
}

// Applies (or refreshes/stacks) a status onto the player, after checking
// every defensive effect that can intercept it — Immutable (Artifact, full
// negation, always), Fortune's Favor (Regalia, 35% chance to fail), Nature's
// Persistence (Regalia, the first crowd-control-shaped status each combat —
// anything with a `debuff`, as opposed to a pure damage-over-time like
// Bleed/Venom/Burning — is ignored), and Unbreakable/Corrosionproof
// specifically softening a Defense reduction. `spec` is either a
// STATUS_EFFECTS entry (named) or a raw { debuff, dot, turns } shape for an
// ability's own `inflict.custom`. Returns any line worth printing, or [].
function applyPlayerStatus(holder, key, spec, sourceName) {
  const state = holder;
  const combat = state.combat;
  if (!combat) return [];
  const label = spec.name || key;
  // Damage Types v2 (off by default, T3): status immunity is a separate
  // flag from damage tags (Ash Hide: Resist Fire *and* immune to
  // Burning) -- checked first, ahead of every existing defensive
  // interceptor below, since it's an absolute block, not a chance/one-
  // shot mitigation like those.
  if (DAMAGE_TYPES_V2 && isStatusImmune(state, key)) {
    return [`You're immune to ${label}.`];
  }
  // 2g: this whole block is live, reachable protective logic -- the
  // fork's own earlier survey mistook "no current content exercises it"
  // for "dead code." None of these 7 ids had a registry entry at all;
  // each hasEffect swapped for sourceActiveOn below, same primitive, no
  // behavior change, no new registry entries needed since nothing here
  // is hook-dispatched (every check is a sequential, early-returning
  // presence test already, not a fan-out). M2 close-out (30 Nov,
  // Tyler's own "fix it anyway" ruling): param renamed state -> holder
  // -- genuinely player-only (every write is combat.player.X), `const
  // state = holder` alias keeps the rest of the function unchanged.
  if (sourceActiveOn(holder, { kind: "effect", id: "immutable" })) {
    return [`Immutable turns ${label} aside completely.`];
  }
  if (sourceActiveOn(holder, { kind: "effect", id: "fortunes_favor" }) && Math.random() < 0.35) {
    combat.player.orderedMindDefStacks = Math.min(12, (combat.player.orderedMindDefStacks || 0) + 2);
    return [`Fortune's Favor lets ${label} simply fail to take hold.`];
  }
  const isCrowdControl = !!spec.debuff && !spec.dot;
  if (isCrowdControl && sourceActiveOn(holder, { kind: "effect", id: "natures_persistence" }) && !combat.player.naturesPersistenceUsed) {
    combat.player.naturesPersistenceUsed = true;
    if (sourceActiveOn(holder, { kind: "effect", id: "ordered_mind" })) combat.player.orderedMindDefStacks = Math.min(12, (combat.player.orderedMindDefStacks || 0) + 2);
    return [`Nature's Persistence shrugs off ${label} entirely.`];
  }
  let turns = spec.turns != null ? spec.turns : 2;
  // Blessing of Acceptance (Regalia of the Final Veil 2pc): every negative
  // status lands with 1 fewer round of duration (never below 1).
  if (sourceActiveOn(holder, { kind: "effect", id: "blessing_of_acceptance" })) turns = Math.max(1, turns - 1);
  let debuff = spec.debuff;
  if (debuff && debuff.def && (sourceActiveOn(holder, { kind: "effect", id: "unbreakable" }) || sourceActiveOn(holder, { kind: "effect", id: "corrosionproof" }))) {
    // Unbreakable (Legendary): the FIRST Defense reduction each fight is
    // ignored outright. Corrosionproof (defensive utility): every
    // Defense-reducing status lands 2 points softer, floored at 0.
    if (sourceActiveOn(holder, { kind: "effect", id: "unbreakable" }) && !combat.player.unbreakableUsed) {
      combat.player.unbreakableUsed = true;
      return [`Unbreakable ignores the Defense loss from ${label} entirely.`];
    }
    if (sourceActiveOn(holder, { kind: "effect", id: "corrosionproof" })) {
      debuff = { ...debuff, def: Math.min(0, debuff.def + 2) };
    }
  }
  const existing = combat.player.playerStatuses[key];
  // Content Load follow-up, T8 (off by default): reapplying a status
  // while it's already active can escalate it instead of just
  // refreshing it -- see escalatedStatusOnReapply's own comment.
  const escalated = escalatedStatusOnReapply(existing, key, spec);
  if (escalated) {
    delete combat.player.playerStatuses[key];
    combat.player.playerStatuses[escalated.key] = { name: escalated.name, debuff: escalated.debuff, dot: escalated.dot, turnsLeft: escalated.turnsLeft, stacks: escalated.stacks };
    return [`${sourceName ? withThe(sourceName, true) + " inflicts" : "You suffer"} ${escalated.name} as ${label} intensifies.`];
  }
  if (spec.stackable) {
    const stacks = Math.min(spec.maxStacks || 1, (existing ? existing.stacks : 0) + 1);
    combat.player.playerStatuses[key] = { name: label, debuff, dot: spec.dot, turnsLeft: turns, stacks };
  } else {
    combat.player.playerStatuses[key] = { name: label, debuff, dot: spec.dot, turnsLeft: turns, stacks: 1 };
  }
  return [`${sourceName ? withThe(sourceName, true) + " inflicts" : "You suffer"} ${label}.`];
}

// Rolls and applies whatever `inflict` an active ability specifies —
// either a named STATUS_EFFECTS entry (`{ status, chance }`) or a bespoke
// one-off magnitude (`{ custom: { ...debuff, turns }, chance }`) that
// doesn't match any named status. Called from resolveEnemyAttackOnPlayer
// after a hit lands.
function applyAbilityInflict(state, inflict, sourceName) {
  if (!inflict || Math.random() >= (inflict.chance != null ? inflict.chance : 1)) return [];
  if (inflict.status) {
    const def = getStatusEffect(inflict.status);
    if (!def) return [];
    return applyPlayerStatus(state, inflict.status, def, sourceName);
  }
  if (inflict.custom) {
    const { turns, ...debuff } = inflict.custom;
    return applyPlayerStatus(state, "custom:" + sourceName + ":" + Object.keys(debuff).join(","), { debuff, turns, name: sourceName }, sourceName);
  }
  return [];
}

// ---- Enemy Ability Engine: ally-facing status effects ----
// An ally's own parallel to combat.player.playerStatuses — same STATUS_EFFECTS
// table, same { name, debuff, dot, turnsLeft, stacks } shape, keyed the
// same way (a named status's own id, or "custom:<source>:<stat,...>" for
// an ability's inline inflict.custom) — but stored on the ally itself
// (ally.statuses), not per-fight combat state, and with none of the
// player-only defensive interceptors applyPlayerStatus checks first
// (Immutable, Fortune's Favor, Nature's Persistence, Unbreakable/
// Corrosionproof, Blessing of Acceptance all key off the PLAYER's own
// equipped Divine Regalia/Legendary gear via the player's own state — no
// ally has an equivalent gear-immunity system today, so applying one of
// those checks to an ally would be inventing a mechanic, not wiring an
// existing one). Lazy-initialized like ally.buffs, so a save from before
// this field existed still works the first time something tries to use
// it on that ally.
function allyStatusStatTotal(ally, statKey) {
  const statuses = ally.statuses || {};
  let total = 0;
  for (const entry of Object.values(statuses)) {
    if (!entry.debuff) continue;
    const stacks = entry.stacks || 1;
    if (typeof entry.debuff[statKey] === "number") total += entry.debuff[statKey] * stacks;
  }
  return total;
}
function allyStatusStatPctTotal(ally, statKey) {
  const statuses = ally.statuses || {};
  let total = 0;
  for (const entry of Object.values(statuses)) {
    if (!entry.debuff) continue;
    if (typeof entry.debuff[statKey] === "number") total += entry.debuff[statKey];
  }
  return total;
}
function applyAllyStatus(ally, key, spec, sourceName) {
  // Damage Types v2 (off by default, T3) -- see applyPlayerStatus's own
  // comment for the full reasoning.
  if (DAMAGE_TYPES_V2 && isStatusImmune(ally, key)) {
    return [`${ally.name} is immune to ${spec.name || key}.`];
  }
  if (!ally.statuses) ally.statuses = {};
  const label = spec.name || key;
  const turns = spec.turns != null ? spec.turns : 2;
  const existing = ally.statuses[key];
  // Content Load follow-up, T8 (off by default) -- see
  // escalatedStatusOnReapply's own comment (applyPlayerStatus above).
  const escalated = escalatedStatusOnReapply(existing, key, spec);
  if (escalated) {
    delete ally.statuses[key];
    ally.statuses[escalated.key] = { name: escalated.name, debuff: escalated.debuff, dot: escalated.dot, turnsLeft: escalated.turnsLeft, stacks: escalated.stacks };
    return [sourceName ? `${withThe(sourceName, true)} inflicts ${escalated.name} on ${ally.name} as ${label} intensifies.` : `${ally.name} suffers ${escalated.name} as ${label} intensifies.`];
  }
  if (spec.stackable) {
    const stacks = Math.min(spec.maxStacks || 1, (existing ? existing.stacks : 0) + 1);
    ally.statuses[key] = { name: label, debuff: spec.debuff, dot: spec.dot, turnsLeft: turns, stacks };
  } else {
    ally.statuses[key] = { name: label, debuff: spec.debuff, dot: spec.dot, turnsLeft: turns, stacks: 1 };
  }
  return [sourceName ? `${withThe(sourceName, true)} inflicts ${label} on ${ally.name}.` : `${ally.name} suffers ${label}.`];
}
// Ally-targeted sibling of applyAbilityInflict — same roll/shape, applied
// via applyAllyStatus instead of applyPlayerStatus. Called from
// resolveEnemyAttackOnAlly after a hit on an ally lands.
function applyAbilityInflictOnAlly(ally, inflict, sourceName) {
  if (!inflict || Math.random() >= (inflict.chance != null ? inflict.chance : 1)) return [];
  if (inflict.status) {
    const def = getStatusEffect(inflict.status);
    if (!def) return [];
    return applyAllyStatus(ally, inflict.status, def, sourceName);
  }
  if (inflict.custom) {
    const { turns, ...debuff } = inflict.custom;
    return applyAllyStatus(ally, "custom:" + sourceName + ":" + Object.keys(debuff).join(","), { debuff, turns, name: sourceName }, sourceName);
  }
  return [];
}
// Ticks every active ally status by one turn, same cadence/shape as
// tickPlayerStatuses — called from beginTurn for every living ally,
// right alongside tickAllyBuffs. Hadrian's Ankahru-wound vulnerability
// (data/hadrian.js's HADRIAN.vulnerability, read here via
// ALLY_DEFS[ally.defId].abilityKit) is the one ally-side status
// multiplier this engine defines — a no-op for any ally without one.
function tickAllyStatuses(state, ally) {
  const lines = [];
  const statuses = ally.statuses;
  if (!statuses) return lines;
  for (const [key, entry] of Object.entries(statuses)) {
    if (entry.dot && ally.alive) {
      // The ally-kit vulnerability multiplier and (further down, the
      // pipeline's own applyAndReactTickOnAlly) the arena non-lethal
      // floor are now tickStatusAlly's/that tail's own job -- step
      // 1f-iv §5. This loop still owns the raw pre-formula number
      // (maxHealth * pctMaxHp * stacks) and the per-tick resolver call.
      const stacks = entry.stacks || 1;
      const rawDmg = Math.max(0, Math.round(ally.maxHealth * entry.dot.pctMaxHp * stacks));
      const result = resolveAllyDotTick(state, ally, key, rawDmg, entry.name);
      lines.push(...result.lines);
    }
    entry.turnsLeft -= 1;
    if (entry.turnsLeft <= 0) delete statuses[key];
  }
  return lines;
}

// Content Load follow-up, T8 (off by default): escalation fires on
// REAPPLICATION while the status is already active (build-up) -- NOT
// at natural expiry (an earlier pass here had it backwards; a lone
// Chilled now simply expires harmlessly, same as today). A second
// frost hit while still Chilled becomes Frozen instead of refreshing
// Chilled's own duration; a second Drowsy the same way becomes Asleep,
// a lossless side effect of using the existing escalatesTo field
// generically rather than special-casing Chilled alone. Restricted to
// non-stackable statuses (`!spec.stackable`) so this never touches
// Constrict/Blight Seed's own STACK-count escalation (escalatesAt
// counts stacks there, not reapplications, and is still unwired).
// Shared by applyPlayerStatus/applyAllyStatus, both of which already
// hold `existing` (the status's own current entry, if any) right where
// this is called. Gated by the switch since Chilled already gets
// inflicted today, unconditionally, by frost_bite/dra_cleave/
// dra_frostbite_brand -- this must change nothing about any of those
// existing fights with the switch off.
function escalatedStatusOnReapply(existing, key, spec) {
  if (!DAMAGE_TYPES_V2 || !existing || spec.stackable) return null;
  const def = getStatusEffect(key);
  if (!def || !def.escalatesTo) return null;
  const nextDef = getStatusEffect(def.escalatesTo);
  if (!nextDef) return null;
  return { key: def.escalatesTo, name: nextDef.name, debuff: nextDef.debuff, dot: nextDef.dot, turnsLeft: nextDef.turns != null ? nextDef.turns : 2, stacks: 1 };
}

// Ticks every active player status by one turn: damage-over-time first
// (Heatproof halves Burning specifically, per its own wording), then
// duration. Called from beginTurn, the same place enemy-side burn/bleed
// already tick.
function tickPlayerStatuses(state) {
  const combat = state.combat;
  const lines = [];
  for (const [key, entry] of Object.entries(combat.player.playerStatuses)) {
    if (entry.dot) {
      // Heatproof's halving is now tickStatusPlayer's own job (step
      // 1f-iv §5) -- this loop still owns the raw pre-formula number and
      // the dungeon-rescue-ends-combat early break.
      const stacks = entry.stacks || 1;
      const rawDmg = Math.max(0, Math.round(state.maxHealth * entry.dot.pctMaxHp * stacks));
      const result = resolvePlayerDotTick(state, key, rawDmg, entry.name);
      lines.push(...result.lines);
      if (result.comboEnded) break;
    }
    entry.turnsLeft -= 1;
    if (entry.turnsLeft <= 0) delete combat.player.playerStatuses[key];
  }
  return lines;
}

// Cleansing Current / Calm Waters (Regalia): whenever the player is
// healed, Cleansing Current clears one random active status, and if it
// actually cleared something, Calm Waters grants a temporary Defense/Magic
// bonus on top. Called from applyHeal.
function applyStatusCleanseOnHeal(holder) {
  const state = holder;
  // 2g: no registry entry wraps this -- called directly from applyHeal.
  // Swapped the raw hasEffect for sourceActiveOn, same primitive. M2
  // close-out (30 Nov): param renamed state -> holder -- genuinely
  // player-only, `const state = holder` alias keeps the rest unchanged.
  if (!sourceActiveOn(holder, { kind: "effect", id: "cleansing_current" })) return [];
  const combat = state.combat;
  if (!combat || !combat.player.playerStatuses) return [];
  const keys = Object.keys(combat.player.playerStatuses);
  if (!keys.length) return [];
  const key = keys[Math.floor(Math.random() * keys.length)];
  const cleared = combat.player.playerStatuses[key];
  delete combat.player.playerStatuses[key];
  const lines = [`Cleansing Current washes away ${cleared.name}.`];
  if (sourceActiveOn(holder, { kind: "effect", id: "calm_waters" })) {
    combat.player.calmWatersDefBonus = Math.min(12, (combat.player.calmWatersDefBonus || 0) + 4);
    combat.player.calmWatersMagicBonus = Math.min(12, (combat.player.calmWatersMagicBonus || 0) + 4);
    combat.player.calmWatersTurns = 2;
    // v0.11 PLAYER_STAT_SCALE: calmWatersDefBonus/MagicBonus are raw stat
    // points, folded into effectivePlayerDef/effectiveMagic's flatStat()'d
    // total — the +4 actually granted here is PLAYER_STAT_SCALE x bigger
    // by the time it reaches those stats, so the line names the real
    // number, not the raw per-proc design value.
    lines.push(`Calm Waters settles over you — +${flatStat(4)} Defense, +${flatStat(4)} Magic for 2 rounds.`);
  }
  return lines;
}

// Mercy of the Veil (Regalia of the Final Veil 4pc): the first time each
// combat the player's Health drops below 40%, every active status is
// removed outright. Checked anywhere player Health just changed downward,
// the same reactive-safety-net pattern Hold the Line/Rooted Resolve use.
function checkMercyOfTheVeil(holder) {
  const state = holder;
  const combat = state.combat;
  // 2g: no registry entry wraps this -- called directly from pipeline.js.
  // Swapped the raw hasEffect for sourceActiveOn, same primitive. M2
  // close-out (30 Nov): param renamed state -> holder -- genuinely
  // player-only, `const state = holder` alias keeps the rest unchanged.
  if (!combat || !sourceActiveOn(holder, { kind: "effect", id: "mercy_of_the_veil" }) || combat.player.mercyOfTheVeilUsed) return [];
  if (state.health > state.maxHealth * 0.4) return [];
  combat.player.mercyOfTheVeilUsed = true;
  const hadAny = Object.keys(combat.player.playerStatuses || {}).length > 0;
  combat.player.playerStatuses = {};
  return hadAny ? [`Mercy of the Veil strips away every affliction clinging to you.`] : [];
}

// Living Steel: migrated (task 40, 24 Nov) -- see modifiers.js's own
// effect:living_steel/livingSteelGrant for the real behavior, dispatched
// by key at this function's own former beginTurn call site.

// Perfect Balance (Legendary): whenever base Attack and Defense are within
// 2 points of each other, +2 to both during combat. Checked against the
// character's raw stats, not already-boosted combat values, so the bonus
// can't recursively push itself in or out of range.
function perfectBalanceBonus(state) {
  // 2g: only called from modifiers.js's own value fns for
  // effect:perfect_balance (statHook atk/def) -- already gated on source
  // presence, via calculateStatBonus, which is only ever invoked with
  // holderRole "player" today.
  return Math.abs(state.atk - state.def) <= flatStat(2) ? 2 : 0; // v0.11: threshold on scaled stats; the +2 itself is scaled by the caller's flatStat
}

// Expanding Mind (Divine Regalia -- Vestments of the First Scholar):
// extracted from effectiveMagic's own former inline computation (2e §3
// follow-up, 20 Nov) so the registry's "effect:expanding_mind" entry
// (statBonus, calculateStatBonus) can call the exact same formula --
// a live read off the CURRENT effective Knowledge stat (every 5 above
// 50 grants +1 Magic), not a stacking/triggered bonus. Avatar of
// Knowledge/Winds of Change/Avatar of Chaos all feed the Knowledge
// input here, the same deliberate scope limit as before (this formula
// only, not every knowledgeReq gate in the codebase). Items gear-fix
// (24 Dec): Perfect Memory no longer feeds this -- it grants Magic
// directly now (effectiveMagic's own perfectMemoryMagicBonus term).
function expandingMindMagicBonus(state) {
  // 2g: only called from modifiers.js's own value fn for
  // effect:expanding_mind (statHook magic) -- already gated on source
  // presence, same reasoning as perfectBalanceBonus's own note above.
  const combat = state.combat;
  const effectiveKnowledgeForExpandingMind = state.knowledge + ((combat && combat.player.knowledgeBuffAmount) || 0) + ((combat && combat.player.windsOfChangeKnowledge) || 0) + ((combat && combat.player.avatarOfChaosKnowledgeBonus) || 0);
  return Math.floor(Math.max(0, effectiveKnowledgeForExpandingMind - 50) / 5);
}

// Kingslayer (Legendary): +25% damage against Elite/Boss-equivalent
// creatures — now a direct read of the real Danger Class/Spawn Rarity
// tags (see data/creaturetags.js isNotableCreature) instead of the old
// tier>=4-or-unique proxy.
// 2g: this whole cluster (Kingslayer/Hunter's Instinct/Momentum/Master
// Duelist/Arcane Overflow/Execution Protocol/Temporal Echo) is each only
// called from its own modifiers.js value/behavior function, already
// gated on source presence (sourceActiveOn) before invocation -- the
// hasEffect check that used to open each function was always true by
// the time it ran. Removed as dead code, same precedent as
// applyShieldWall's own note (2g's first batch).
function kingslayerMultiplier(state, creature) {
  const bonus = masterOfArmsDoubles(state, "kingslayer") ? 1.5 : 1.25;
  return isNotableCreature(creature) ? bonus : 1;
}

// Hunter's Instinct (Legendary): +30% damage on the very first action of
// each fight. combat.player.actionCounter is incremented by beginTurn() before
// any damage roll happens, so a value of 1 here means "this is the first
// action that's executed this fight."
// R1b (28 Nov): generalized to (holder, holderRole) -- reads the new
// ally.actionCounter (beginTurn's per-ally loop) via modifierStateHost.
function huntersInstinctMultiplier(holder, holderRole) {
  if (holderRole === "player" && !holder.combat) return 1;
  const bonus = masterOfArmsDoubles(holder, "hunters_instinct") ? 1.6 : 1.3;
  return modifierStateHost(holder, holderRole).actionCounter === 1 ? bonus : 1;
}

// Momentum (Legendary): each of the player's own damage rolls this fight
// stacks +10% onto the next one, capped at +50% (5 stacks) — incremented
// once per rollPlayerDamage call, so normal attacks, Ambush, Disarm,
// elemental abilities, and Riposte all build the same stack. Reset by
// startCombat.
function momentumMultiplier(state) {
  const stacks = (state.combat && state.combat.player.momentumStacks) || 0;
  return 1 + Math.min(stacks, 5) * 0.1;
}

// Master Duelist (Legendary): enemy counterattacks (physical or
// elemental) deal 25% less damage — applied alongside Shield Wall at
// every point the player actually takes retaliation damage.
function applyMasterDuelist(state, dmg) {
  return Math.round(dmg * 0.75);
}

// Arcane Overflow (Mythic): elemental ability damage rolls get an
// additional flat 1.5x — mage-only, folded into rollPlayerDamage's magic
// branch alongside the other multipliers.
function arcaneOverflowMultiplier(state) {
  return masterOfArmsDoubles(state, "arcane_overflow") ? 2.0 : 1.5;
}

// Execution Protocol (Mythic): a harsher, independent Executioner —
// 2x damage (not 1.2x) at 20% Health (not 30/40%). Stacks multiplicatively
// with Executioner if a character somehow has both.
function executionProtocolMultiplier(state) {
  if (!state.combat) return 1;
  const mult = masterOfArmsDoubles(state, "execution_protocol") ? 3 : 2;
  return activeEnemySlot(state.combat).hp <= activeEnemySlot(state.combat).maxHp * 0.2 ? mult : 1;
}

// Temporal Echo (Mythic): every 5th combat action deals double damage.
// Reuses combat.player.actionCounter (already incremented once per action by
// beginTurn before any damage roll happens), so this folds into the same
// multiplication chain as Momentum/Hunter's Instinct rather than needing
// its own "replay the action" logic.
// R1b (28 Nov): generalized to (holder, holderRole) -- see
// huntersInstinctMultiplier's own note above.
function temporalEchoMultiplier(holder, holderRole) {
  if (holderRole === "player" && !holder.combat) return 1;
  const mult = masterOfArmsDoubles(holder, "temporal_echo") ? 3 : 2;
  const count = modifierStateHost(holder, holderRole).actionCounter;
  return count > 0 && count % 5 === 0 ? mult : 1;
}

// Spell multiplier (Tyler, 25 Dec live change): the spell-damage
// multiplier is `1 + <the caster's own raw, unscaled Magic> /
// SPELL_POWER_DIVISOR` — deliberately keyed off effectiveMagic(state)
// directly, never off an ability's own magicPct-scaled total (that was
// the old bug: pipeline.js's rollPlayerDamageCoreForPipeline used to
// compute multiplier from the ALREADY-scaled `magic` variable, so a
// 300%-power spell's multiplier was itself inflated by that same 300%,
// compounding the ability's own % twice over). Declared once here,
// next to effectiveMagic itself, and read by bare name from both
// combat.js (rollPlayerDamage, below) and pipeline.js
// (rollPlayerDamageCoreForPipeline) the same way effectiveMagic itself
// already is — combat.js loads before pipeline.js (index.html's own
// <script> order), no module system, so a plain global works. Old
// value was 60 (see the v0.9 playtest-fix comment on rollPlayerDamage's
// own multiplier, below, for why that slope was chosen);150 is Tyler's
// own replacement, not derived from the old one.
const SPELL_POWER_DIVISOR = 150;
// River Warden's 6pc set bonus (+2 Magic per "resist," max +8) is a
// combat-scoped bonus to the Magic stat itself, so it needs its own
// accessor the same way Defense has effectivePlayerDef — only
// rollPlayerDamage's magic-branch math reads this, not burn/heal/
// Stoneskin amounts (a narrower scope than a real stat change, by design).
function effectiveMagic(state) {
  const combat = state.combat;
  const magicBuff = combat && combat.player.magicBuffTurns > 0 ? combat.player.magicBuffAmount || 0 : 0;
  const everyChoiceMagic = ((combat && combat.player.everyChoiceMagicStacks) || 0) * 2;
  const endlessStudyMagic = (combat && combat.player.endlessStudyMagicBonus) || 0;
  // Expanding Mind (Divine Regalia — Vestments of the First Scholar): a
  // live formula off the CURRENT Knowledge stat (every 5 above 50 grants
  // +1 Magic), not a stacking/triggered bonus like the others here.
  // Avatar of Knowledge's (Endless Archive 6pc) "+25 Knowledge" feeds this
  // formula specifically, rather than being threaded through every
  // ability-unlock knowledgeReq check across the codebase for a single
  // 4-round buff — a deliberate scope limit.
  // Winds of Change (Divine Regalia — Garments of the Wandering Breeze) and
  // Avatar of Chaos (Regalia of the Laughing Gale 6pc) both also feed
  // Expanding Mind's Knowledge input, alongside Avatar of Knowledge above —
  // the same deliberate scope limit (this formula only, not every
  // knowledgeReq gate in the codebase).
  const expandingMindMagic = calculateStatBonus(state, "player", "magic", { holder: state, role: "player" });
  const unwaveringDevotionMagic = ((combat && combat.player.unwaveringDevotionStacks) || 0) * 2;
  const windsOfChangeMagic = (combat && combat.player.windsOfChangeMagic) || 0;
  const avatarOfChaosMagic = (combat && combat.player.avatarOfChaosMagicBonus) || 0;
  const workRefinesMagic = (combat && combat.player.workRefinesMagicStacks) || 0;
  const avatarOfCreationMagic = (combat && combat.player.avatarOfCreationMagicStacks) || 0;
  // Calm Waters (Regalia): a temporary Magic bonus granted whenever
  // Cleansing Current clears a status — see applyStatusCleanseOnHeal.
  const calmWatersMagic = combat && combat.player.calmWatersTurns > 0 ? combat.player.calmWatersMagicBonus || 0 : 0;
  // Perfect Memory (Divine Regalia — Robes of Endless Record): Items
  // gear-fix (24 Dec) -- a flat +1 Magic per distinct ability/spell
  // used this fight, capped at +8, applied directly here rather than
  // through Expanding Mind's Knowledge sum (it used to feed Knowledge;
  // it grants Magic now).
  const perfectMemoryMagic = (combat && combat.player.perfectMemoryMagicBonus) || 0;
  // River Warden 6pc's stack now lives on its own registry entry's state
  // (Amendment 1, Phase 2 step 2c rework), not combat.player.riverWardenMagicBonus.
  const riverWardenMagic = combat ? (modifierStateFor(state, "player", "set:River Warden:6", MODIFIERS["set:River Warden:6"]).stacks || 0) : 0;
  // v0.11: flat stacks scale through flatStat; magicBuff is scaled at grant.
  const total = state.magic + magicBuff + flatStat(riverWardenMagic + ((combat && combat.player.livingCurrentStacks) || 0) * 2 + everyChoiceMagic + endlessStudyMagic + expandingMindMagic + unwaveringDevotionMagic + windsOfChangeMagic + avatarOfChaosMagic + workRefinesMagic + avatarOfCreationMagic + calmWatersMagic + perfectMemoryMagic);
  return Math.round(total * sovereigntyMultiplier(state));
}

// Central heal entry point (Divine Regalia): every place that restores the
// player's Health — Regrowth, Blood Debt, Soul Leech, Heartwood Vitality,
// Water's self-heal, Endless Bloom, Blessing of Renewal, resting, and
// talking down a friendly creature — routes through here instead of
// touching state.health directly, so Flourishing Soul's +50% healing-
// received and Living Current's per-heal Magic stack apply uniformly
// everywhere, and Overflowing Life's overflow-to-Temporary-Health
// conversion lives in one place instead of being reimplemented at each
// call site. Does NOT cover the Elder Bark/Last Stand cheat-death resets
// (those set Health to 1 from a lethal hit — a survival mechanic, not a
// restorative heal, so they're deliberately left as direct assignments).
// Returns the actual amount healed (after Flourishing Soul, clamped to
// max) so the caller's own flavor line can report the real number, plus
// any extra lines (Overflowing Life's conversion message) to append.
// healFighter (2e-1, 20 Nov): the ONE way any heal reaches HP, for the
// player or an ally (never an enemy -- enemy self-heals/regen already
// call applyHealing directly today, with no gear/status heal.incoming
// chain to run for them). receiver: the raw holder (state for the
// player, the ally's own record for an ally -- NOT a combatant view).
// Runs heal.incoming (today's healing-RECEIVED modifiers, moved into the
// registry: Flourishing Soul, Blessing of Compassion, Avatar of
// Devotion/Endurance, Mercy's Gift, healingReceivedPct -- same order,
// same per-step rounding applyHeal's old inline chain always had), then
// writes HP through applyHealing (step 1g-ii §2b's own generic, audit-P1
// HP writer), then runs heal.applied unconditionally (Living Current,
// Compassion's Grace, Endless Current -- each entry's own `when` gates
// on ctx.amountHealed > 0, same as their old inline checks), then runs
// heal.overflow once IF there's unhealed overflow (First Bloom 4pc's
// Temporary Health conversion -- gated on overflow > 0 here rather than
// inside the entry itself, matching today's own `if (overflow > 0 && ...)`
// gate exactly). ctx.holder/ctx.role are set here, same convention
// calculateEnemyIncomingMultiplier's own call site already uses -- every
// heal.incoming/heal.applied/heal.overflow entry reads ctx.holder, not a
// bare "state". Returns { healed, overflow, lines }.
function healFighter(receiver, role, amount, source, ctx) {
  if (!(amount > 0)) return { healed: 0, overflow: 0, lines: [] };
  // Bug fix (31 Dec 2026), Bug 31: Injury System v0.2 §3 ("Healing...
  // does nothing to a downed fighter") was only ever enforced at
  // applyHeal's own guard (just below) -- but Living Forge/Heartwood
  // Vitality (turn.start, dispatched even while the player is downed,
  // the exact scenario applyHeal's own comment describes) and Blood Debt
  // (applyAndReact.onKill) all call THIS function directly, never
  // through applyHeal, so none of them were ever actually stopped: the
  // player's health silently rose while playerDowned stayed true (no
  // heal source outside Rally/the fight-end 25% revive is allowed to
  // clear that flag). Enforced here instead, the one real choke point
  // every heal source -- direct or through applyHeal -- funnels through.
  if (role === "player" && receiver.playerDowned) return { healed: 0, overflow: 0, lines: [] };
  ctx.holder = receiver;
  ctx.role = role;
  const { edmg: amt } = calculateHealIncoming(receiver, role, ctx, amount);
  // R2b (29 Nov, "Enemy heals route through healFighter, extended to
  // enemy receivers"): findEnemyCombatant(ctx.state, receiver) is the
  // same lookup-by-creature-object helper the pipeline's own enemy-side
  // entry points already use (combatant.js's own header on it) -- the
  // caller must set ctx.state for an enemy receiver, same as every
  // other enemy-role dispatch in this file already requires.
  const target = role === "player" ? makePlayerCombatant(receiver) : role === "ally" ? makeAllyCombatant(receiver) : findEnemyCombatant(ctx.state, receiver);
  const healed = applyHealing(target, amt, source, ctx);
  ctx.amountHealed = healed;
  const appliedLines = calculateHealApplied(receiver, role, ctx);
  const overflow = amt - healed;
  ctx.overflow = overflow;
  const lines = overflow > 0 ? calculateHealOverflow(receiver, role, ctx) : [];
  return { healed, overflow, lines: [...appliedLines, ...lines] };
}

function applyHeal(state, amount) {
  // Injury System v0.2 §3: "Healing (potions, Apothecary abilities,
  // passive regeneration) does nothing to a downed fighter." A downed
  // player can't act, so a self-cast heal can never reach here anyway.
  // Bug fix (31 Dec 2026), Bug 31: this comment used to claim this guard
  // was what actually stopped several Divine Regalia/set-bonus effects
  // (Endless Bloom, Blessing of Renewal, Lasting Foundation, Living
  // Forge, Heartwood Vitality, Blood Debt, ...) from quietly topping up
  // a downed player every round from inside beginTurn/onKill -- false:
  // every one of those calls healFighter directly, never through this
  // function, so none of them were ever actually gated. The real guard
  // now lives on healFighter itself (just above), the one choke point
  // every heal source -- direct or through this wrapper -- shares. Only
  // applyRallyItemOnPlayer and the D6 fight-ends-still-down 25% revive
  // set state.health directly, bypassing this guard, exactly as they
  // should.
  if (state.playerDowned) return { healed: 0, lines: [] };
  if (amount <= 0) return { healed: 0, lines: [] };
  const ctx = { state };
  const { healed, lines: overflowLines } = healFighter(state, "player", amount, "player_heal", ctx);
  const combat = state.combat;
  const lines = [...overflowLines];
  // Living Current, Compassion's Grace, Endless Current (2e-2, 23 Nov):
  // moved onto heal.applied (modifiers.js) -- healFighter dispatches all
  // three now, this function no longer touches their state directly.
  // Avatar of Devotion: whenever you restore Health during its window,
  // immediately gain +5 Attack/+5 Magic/+5 Defense for 2 rounds.
  if (healed > 0 && combat && combat.player.avatarOfDevotionTurns > 0) {
    combat.player.atkBuffTurns = Math.max(combat.player.atkBuffTurns || 0, 2);
    combat.player.atkBuffAmount = Math.max(combat.player.atkBuffAmount || 0, applyBlessingOfCreationBonus(state, "player", flatStat(5)));
    combat.player.magicBuffTurns = Math.max(combat.player.magicBuffTurns || 0, 2);
    combat.player.magicBuffAmount = Math.max(combat.player.magicBuffAmount || 0, applyBlessingOfCreationBonus(state, "player", flatStat(5)));
    combat.player.defBuffTurns = Math.max(combat.player.defBuffTurns, 2);
    combat.player.defBuffAmount = Math.max(combat.player.defBuffAmount, applyBlessingOfCreationBonus(state, "player", flatStat(5)));
  }
  // Cleansing Current / Calm Waters (Regalia): now genuinely live —
  // combat.player.playerStatuses (Enemy Ability Engine) means there's finally
  // something for a heal to cleanse. See applyStatusCleanseOnHeal.
  if (healed > 0 && combat) lines.push(...applyStatusCleanseOnHeal(state));
  return { healed, lines };
}

// Step 1g-ii §2b: the one shared healing primitive for ANY fighter in
// combat (player/ally/enemy), same role applyAndReact (pipeline.js)
// plays for damage. Today it's a pure pass-through -- every one of its
// six call sites' own existing clamping math (Math.min(max, current +
// amount)) is preserved exactly, just performed here instead of
// inline -- but it gives Phase 2's anti-heal/healing-boost modifiers
// exactly one place to hook into once they exist, instead of six.
// Deliberately NOT applyHeal's generalization: applyHeal carries real
// PLAYER-only baggage (Flourishing Soul, Blessing of Compassion,
// Avatar of Devotion/Endurance, Mercy's Gift, Overflowing Life, Living
// Current, Compassion's Grace, Endless Current, the cleanse-on-heal
// hook, the playerDowned guard) that none of this function's six
// callers ever had or need -- folding them in would be new behavior on
// an enemy/ally heal that today's game has never had.
// target: a combatant view (makePlayerCombatant/makeAllyCombatant/
// makeEnemyCombatant, combatant.js). amount: the caller's own, already-
// computed pre-clamp heal number (e.g. Math.max(1, Math.round(maxHp *
// pct)) -- that floor/rounding stays at the call site, unchanged).
// source: a short string naming what's healing (not yet read by
// anything here -- a Phase 2 registry hook, same spirit as
// calculateDamage's `kind`). ctx: {state, ...} where available; not yet
// read either. Returns the actual amount healed (post-clamp), matching
// applyHeal's own `healed` convention.
function applyHealing(target, amount, source, ctx) {
  if (!(amount > 0)) return 0;
  if (target.kind === "player") {
    const state = target.ref;
    const before = state.health;
    state.health = Math.min(state.maxHealth, state.health + amount);
    return state.health - before;
  }
  if (target.kind === "ally") {
    const ally = target.ref;
    const before = ally.health;
    ally.health = Math.min(ally.maxHealth, ally.health + amount);
    return ally.health - before;
  }
  if (target.kind === "enemy") {
    const enemySlot = target.store;
    const before = enemySlot.hp;
    enemySlot.hp = Math.min(enemySlot.maxHp, enemySlot.hp + amount);
    return enemySlot.hp - before;
  }
  throw new Error(`applyHealing(): unknown target kind "${target.kind}"`);
}

// Consumables (data/items.js's slot: "consumable"): usable in or out of
// combat. Outside a fight it's a free, instant action (nothing around to
// react to it). Mid-fight, using one is a full turn exactly like any Tactic or
// Elemental Ability — faster enemies still get their pre-emptive strike,
// and the whole pack still gets its normal retaliation afterward. Without
// this, a potion would be a risk-free way to heal that never lets the
// enemy respond, unlike literally every other action in this engine.
// arg is matched the same partial/case-insensitive way as cmdEquip/cmdDrop.
function useItem(state, arg) {
  if (!arg) return ["Use what?"];
  // "use <item> on <ally>" — same "on"-split shape as cmdGive's own
  // " to <ally>" parsing. Kept out of combat entirely (see
  // useItemOnAlly) rather than threading ally-targeting through the
  // turn/retaliation pipeline below, which is built around the player
  // being the one healed.
  const onSplit = arg.split(/\s+on\s+/);
  if (onSplit.length > 1) return useItemOnAlly(state, onSplit[0].trim(), onSplit.slice(1).join(" on ").trim());

  const needle = arg.toLowerCase();
  const idx = state.inventory.findIndex((i) => i.toLowerCase().includes(needle));
  if (idx < 0) return [`You aren't carrying "${arg}".`];
  const item = state.inventory[idx];

  // A ration pack is slot:"material" by design (matches every other
  // crafting material — not directly usable, only consumed by system
  // logic), but eating one is a real player action, not a crafting
  // ingredient. Special-cased here, ahead of the consumable check below,
  // rather than reclassifying the item and blurring a distinction that
  // matters everywhere else materials show up. This is the actual fix for
  // Dungeon Delve's rationless debuff: activeDungeon.rationSpentThisFloor
  // previously had no writer anywhere in the codebase, so floorsSinceRation
  // could only ever increase — see engine/dungeon.js's markRoomCleared.
  if (item === "a ration pack") {
    if (!state.activeDungeon) return ["No reason to eat that right now."];
    state.inventory.splice(idx, 1);
    state.activeDungeon.rationSpentThisFloor = true;
    return ["You eat, keeping the hunger at bay for now."];
  }

  const def = getItemDef(item);
  if (!def || def.slot !== "consumable") return [`${item} isn't something you can use like that.`];
  // A "buff" effect is a timed COMBAT bonus (turns = combat rounds,
  // ticked by tickPlayerBuffs) — unlike heal, it means nothing outside a
  // fight, so it's rejected here before the item is even touched, rather
  // than consumed for no effect.
  if (!state.combat && def.useEffect && def.useEffect.type === "buff") {
    return [`${item} is for the middle of a fight — save it for one.`];
  }
  // Injury System v0.2 §7: Apothecary field treatment (injuryDowngrade)
  // is the opposite restriction — "only works outside combat" — rejected
  // here, before the item is touched, same shape as the buff check above.
  // rallyFromDowned never reaches here at all: it's never self-used (see
  // resolveOneAllyAction/applyRallyItemOnPlayer), so useItem has no
  // branch for it either.
  if (state.combat && def.useEffect && def.useEffect.type === "injuryDowngrade") {
    return [`${item} needs a steady hand and a quiet moment — not the middle of a fight.`];
  }

  if (!state.combat) {
    const result = applyConsumableEffect(state, item, def.useEffect);
    if (result.consumed) state.inventory.splice(idx, 1);
    return result.lines;
  }

  let creature = getCombatCreature(state);
  const out = beginTurn(state);
  // beginTurn can itself end the fight — a burn/bleed tick on a non-active
  // pack member (or the active one) can finish it off before this action
  // even resolves.
  if (!state.combat) return out;
  state.combat.turnTaken = true;
  if (activeEnemySlot(state.combat).hp <= 0) {
    out.push(...resolveKill(state, creature));
    if (!state.combat || state.health <= 0) return out;
  }
  // Bug fix (31 Dec 2026): beginTurn's own per-round burn/bleed tick can
  // kill the active enemy and advance state.combat.activeIndex to its
  // replacement on its own, without tripping the hp<=0 check above. See
  // playerAttack's own identical fix (pipeline.js) for the full
  // reasoning -- a stale `creature` here would carry the dead enemy's
  // stats into maybeRiposte/resolveRemainingInitiativeActions below.
  creature = getCombatCreature(state);
  out.push(...resolveSpeedInitiative(state, creature));
  // !state.combat: a faster enemy's pre-emptive strike inside
  // resolveSpeedInitiative can trigger the dungeon rescue, which heals
  // the player back up and ends combat outright — checking health alone
  // would miss that and let this function keep going into further
  // combat-only logic (e.g. resolveRemainingInitiativeActions) with state.combat
  // already null.
  if (!state.combat || state.health <= 0) return out;
  // Same resync, same reason: resolveSpeedInitiative just above can
  // itself kill the active enemy and move state.combat.activeIndex on.
  creature = getCombatCreature(state);

  const result = applyConsumableEffect(state, item, def.useEffect);
  if (result.consumed) state.inventory.splice(idx, 1);
  out.push(...result.lines);
  if (!state.combat || state.health <= 0) return out;

  const retaliation = resolveRemainingInitiativeActions(state, creature, 2, 0);
  out.push(...retaliation.lines);
  if (state.health > 0) out.push(...lowHealthTriggerChecks(state));
  if (retaliation.damage === 0 && state.combat) out.push(...applyDodgeBlockNegateBonuses(state), ...applyLaughingGaleMissBonuses(state), ...applyEndlessHorizonEvasionBonuses(state));
  if ((retaliation.damage === 0 || (state.combat && state.combat.player.avatarOfWarTurns > 0)) && state.combat) out.push(...maybeRiposte(state, creature));
  const tl = tacticsLine(state);
  if (tl) out.push(tl);
  return checkReflectDeath(state, out);
}

// Phase 4 4a §1: "The player: a new combat action, `rally <ally>`, uses a
// rallyFromDowned item from the inventory on a fading ally." Same
// turn-economy shape as useItem above (beginTurn -> resolveSpeedInitiative
// -> apply the effect -> resolveRemainingInitiativeActions -> the usual
// post-processing) since rallying spends the player's whole action just
// like using an item does -- the only real difference is which function
// applies the effect, and that findAlly (parser.js) is used to resolve the
// target instead of an inventory needle.
function rallyAlly(state, arg) {
  if (!arg) return ["Rally whom?"];
  const target = findAlly(state, arg);
  if (!target) return [`No one in your party matches "${arg}".`];
  if (!target.fading) return [`${target.name} isn't fading — there's no one to rally.`];
  const rallyItem = state.inventory.find((i) => {
    const d = getItemDef(i);
    return d && d.useEffect && d.useEffect.type === "rallyFromDowned";
  });
  if (!rallyItem) return [`You have nothing that could rally ${target.name}.`];

  let creature = getCombatCreature(state);
  const out = beginTurn(state);
  if (!state.combat) return out;
  state.combat.turnTaken = true;
  if (activeEnemySlot(state.combat).hp <= 0) {
    out.push(...resolveKill(state, creature));
    if (!state.combat || state.health <= 0) return out;
  }
  // Bug fix (31 Dec 2026), same as useItem's own identical fix just
  // above: beginTurn's own burn/bleed tick can kill the active enemy
  // and move state.combat.activeIndex on without tripping the hp<=0
  // check above.
  creature = getCombatCreature(state);
  out.push(...resolveSpeedInitiative(state, creature));
  if (!state.combat || state.health <= 0) return out;
  // Same resync, same reason: resolveSpeedInitiative just above can
  // itself kill the active enemy and move state.combat.activeIndex on.
  creature = getCombatCreature(state);

  out.push(...applyRallyItemOnAlly(state, "You", target, rallyItem));
  if (!state.combat || state.health <= 0) return out;

  const retaliation = resolveRemainingInitiativeActions(state, creature, 2, 0);
  out.push(...retaliation.lines);
  if (state.health > 0) out.push(...lowHealthTriggerChecks(state));
  if (retaliation.damage === 0 && state.combat) out.push(...applyDodgeBlockNegateBonuses(state), ...applyLaughingGaleMissBonuses(state), ...applyEndlessHorizonEvasionBonuses(state));
  if ((retaliation.damage === 0 || (state.combat && state.combat.player.avatarOfWarTurns > 0)) && state.combat) out.push(...maybeRiposte(state, creature));
  const tl = tacticsLine(state);
  if (tl) out.push(tl);
  return checkReflectDeath(state, out);
}

// Branches on useEffect.type — currently "heal" (through the shared
// applyHeal entry point, so Flourishing Soul/Avatar of Devotion/etc. all
// apply to a potion's heal exactly like any other heal source), "buff",
// "cleanse", and "injuryDowngrade" — with a harmless fallback for a
// consumable authored without one yet. Returns { lines, consumed }:
// `consumed` is false whenever the effect would genuinely do nothing
// (already full Health with no Overflowing-Life-style conversion, no
// status to clear, no injury a splint can touch), so the item stays in
// the player's pack instead of being spent for nothing — useItem (both
// the in- and out-of-combat call sites) only splices it out of
// state.inventory when this says to.
function applyConsumableEffect(state, item, effect) {
  if (!effect) return { lines: [`You use ${item}, but nothing happens.`], consumed: false };
  if (effect.type === "heal") {
    const amount = Math.ceil(state.maxHealth * effect.pct);
    const { healed, lines } = applyHeal(state, amount);
    // healed<=0 with no lines means applyHeal's own guards (playerDowned,
    // amount<=0) or a full-Health clamp left nothing to report — EXCEPT
    // Overflowing Life (Regalia of the First Bloom 4pc), which still
    // produces a real line (Temporary Health from the "wasted" healing)
    // even when healed itself is 0, so that case still consumes the item.
    if (healed <= 0 && !lines.length) {
      return { lines: [`You're already at full health — ${item} would do nothing right now.`], consumed: false };
    }
    return { lines: [`You drink ${item}, mending ${healed} health.`, ...lines], consumed: true };
  }
  // useItem's own guard above already rejects a "buff" effect outside
  // combat, so state.combat is always live here.
  if (effect.type === "buff") {
    const amount = scaledStat(effect.stat, effect.amount); // v0.11 PLAYER_STAT_SCALE (Attack/Defense/Magic only)
    state.combat.player.playerBuffs[effect.stat] = { amount, turns: effect.turns };
    return { lines: [`You drink ${item} — +${amount} ${STAT_LABELS[effect.stat] || effect.stat} for ${effect.turns} turns.`], consumed: true };
  }
  if (effect.type === "cleanse") {
    // Nothing to clear outside combat either — state.combat.player.playerStatuses
    // only ever exists mid-fight, and a cleanse potion used outside one
    // would otherwise crash reading it.
    if (!state.combat) {
      return { lines: [`There's nothing to clear right now — ${item} would do nothing.`], consumed: false };
    }
    const cleared = effect.all
      ? Object.keys(state.combat.player.playerStatuses)
      : effect.statuses.filter((s) => state.combat.player.playerStatuses[s]);
    if (!cleared.length) {
      return { lines: [`There's nothing to clear right now — ${item} would do nothing.`], consumed: false };
    }
    cleared.forEach((s) => delete state.combat.player.playerStatuses[s]);
    return { lines: [`You drink ${item}, clearing: ${cleared.join(", ")}.`], consumed: true };
  }
  // Apothecary field treatment (Injury System v0.2 §7): severe -> minor,
  // never removes an injury, and each injury can only be field-treated
  // once (fieldTreated) — otherwise splints would hand out unlimited
  // downs in the field, per the spec's own stated reason for the limit.
  // useItem's own gate above already keeps this out of combat entirely.
  if (effect.type === "injuryDowngrade") {
    const target = (state.injuries || []).find((inj) => inj.severity === "severe" && !inj.fieldTreated);
    if (!target) {
      return { lines: [`There's nothing a splint can help with right now.`], consumed: false };
    }
    target.severity = "minor";
    target.fieldTreated = true;
    state.recomputeStats(true);
    return { lines: [`You use ${item} on your ${injurySlotName(target.id).toLowerCase()} — still hurt, but no longer as bad.`], consumed: true };
  }
  return { lines: [`You use ${item}, but nothing happens.`], consumed: false };
}

// Out-of-combat only (mid-fight healing is still self-only via useItem's
// own turn/retaliation pipeline above — this doesn't thread an ally
// target through that, just the calmer non-combat path). findAlly is
// parser.js's, same fuzzy match cmdGive/cmdReclaim already use.
function useItemOnAlly(state, itemNeedle, allyNeedle) {
  if (state.combat) return ["You can only tend to allies outside of combat."];
  if (!state.party.length) return ["You have no allies to use anything on."];
  const ally = findAlly(state, allyNeedle);
  if (!ally) return [`No one in your party matches "${allyNeedle}".`];
  if (!ally.alive) return [`${ally.name} is down — try the Sanctuary instead.`];
  const idx = state.inventory.findIndex((i) => i.toLowerCase().includes(itemNeedle.toLowerCase()));
  if (idx < 0) return [`You aren't carrying "${itemNeedle}".`];
  const item = state.inventory[idx];
  const def = getItemDef(item);
  if (!def || def.slot !== "consumable") return [`${item} isn't something you can use like that.`];
  state.inventory.splice(idx, 1);
  return applyConsumableEffectToAlly(item, ally, def.useEffect);
}

// Ally counterpart to applyConsumableEffect — deliberately simpler, with
// none of applyHeal's player-gear buff stacking (Flourishing Soul etc. are
// checked against the PLAYER's own effects/sets, not an ally's), matching
// how allies already heal themselves in companion.js.
function applyConsumableEffectToAlly(item, ally, effect) {
  if (!effect) return [`You use ${item} on ${ally.name}, but nothing happens.`];
  if (effect.type === "heal") {
    const amount = Math.ceil(ally.maxHealth * effect.pct);
    const healed = applyHealing(makeAllyCombatant(ally), amount, "consumable", null);
    return [`You give ${item} to ${ally.name}, mending ${healed} health.`];
  }
  // Unlike the player's combat.player.playerBuffs, an ally's buff lives directly
  // on the ally object (state.js's recruitAlly), not per-fight combat
  // state — useItemOnAlly only ever runs OUTSIDE combat (see its own
  // guard above), so a buff applied here has to survive until the next
  // fight actually starts ticking it down (companion.js's tickAllyBuffs,
  // called from combat.js's beginTurn).
  if (effect.type === "buff") {
    // Saves from before ally.buffs existed (state.js's recruitAlly) won't
    // have the field at all.
    if (!ally.buffs) ally.buffs = {};
    const amount = scaledStat(effect.stat, effect.amount); // v0.11 PLAYER_STAT_SCALE
    ally.buffs[effect.stat] = { amount, turns: effect.turns };
    return [`You give ${item} to ${ally.name} — +${amount} ${STAT_LABELS[effect.stat] || effect.stat} for their next ${effect.turns} rounds of combat.`];
  }
  // Same shape as the player's own cleanse branch above — ally.statuses
  // may still be carrying a status that hadn't finished ticking down when
  // the last fight ended (startCombat only resets it at the START of the
  // NEXT fight, so there's a real window between fights where this
  // matters), even though useItemOnAlly itself only ever runs outside
  // combat.
  if (effect.type === "cleanse") {
    if (!ally.statuses) ally.statuses = {};
    const cleared = effect.all
      ? Object.keys(ally.statuses)
      : effect.statuses.filter((s) => ally.statuses[s]);
    cleared.forEach((s) => delete ally.statuses[s]);
    return cleared.length
      ? [`You use ${item} on ${ally.name}, clearing: ${cleared.join(", ")}.`]
      : [`You use ${item} on ${ally.name}, but there's nothing clinging to them to clear.`];
  }
  // Phase 4 4a §4: "healed the same way as player: ... Apothecary field
  // treatment" -- same severe->minor, once-per-injury, never-removes
  // rule as the player's own applyConsumableEffect branch above.
  // useItemOnAlly's own guard already keeps this out of combat entirely.
  if (effect.type === "injuryDowngrade") {
    const target = (ally.injuries || []).find((inj) => inj.severity === "severe" && !inj.fieldTreated);
    if (!target) {
      return [`There's nothing a splint can help with on ${ally.name} right now.`];
    }
    target.severity = "minor";
    target.fieldTreated = true;
    recomputeAllyStats(ally, ally.level);
    return [`You use ${item} on ${ally.name}'s ${injurySlotName(target.id).toLowerCase()} — still hurt, but no longer as bad.`];
  }
  return [`You use ${item} on ${ally.name}, but nothing happens.`];
}

// Whether the player is carrying at least one usable consumable — gates
// whether "use" is worth suggesting in the tactics/options hint lines.
function hasUsableConsumable(state) {
  return state.inventory.some((i) => {
    const def = getItemDef(i);
    return def && def.slot === "consumable";
  });
}

// Legion's Shield Wall (4pc): a flat -10% on ALL incoming damage, applied
// last after every other reduction (Defense, Spell Ward, etc.) — used at
// every point the player actually takes damage (both branches of
// resolveEnemyAttackOnPlayer, and attemptFlee's failed-flee hit).
function applyShieldWall(state, dmg) {
  // 2g: the set-tier gate used to live here directly, but this function
  // is reached ONLY through modifiers.js's own
  // registerBehavior("shieldWallApply", ...), which the registry already
  // gates on source presence (sourceActiveOn, set:Legion:4) and holder
  // role before ever calling this -- so the check here was always true
  // by the time execution reached it. Confirmed via grep: no other
  // caller exists anywhere in the codebase.
  return Math.round(dmg * 0.9);
}

// Executioner (finisher damage vs. a badly wounded target) used to be
// two separate functions here -- executionerMultiplier(state) (player
// only, threshold-widening sets folded in) and the generalized
// executionerMultiplierFor(attacker, defenderHp, defenderMaxHp) (any
// attacker, flat 30%, no widening -- actions.js's ally/enemy damage
// formulas). Amendment 1 gap close (19 Nov) unified both into the
// registry's own "effect:executioner" entry (modifiers.js), dispatched
// by calculateOutgoingMultiplier for every attacker role -- see that
// entry's own notes for why the unification is byte-identical in both
// directions. executionerThreshold (data/sets.js) still resolves which
// sets widen the threshold, for the player role only.

// Dragonslayer (Drake Hunter 6pc): a final multiplier against creatures
// tagged draven (Drake, Dragon), "applied after all other damage
// calculations" per its own spec — so it's applied last, outside both
// branches below rather than folded into either one's own math.
function dragonslayerMultiplier(state, creature) {
  if (creature.monsterTag !== "draven") return 1;
  // 2g: see applyShieldWall's own note just above -- only called from
  // modifiers.js's own value fn for set:Drake Hunter:6, already gated
  // on source presence before this ever runs.
  return 1.2;
}

// Bleed Exploitation (Bonecaller 6pc): +20% damage while the TARGET is
// currently bleeding (state.combat.bleed is the Deep Cut DoT the player
// already inflicted on it).
// Bug fix (1 Jan 2027), Bug 38: used to check activeEnemySlot
// unconditionally -- "whoever the attacker is currently facing" --
// instead of the real creature this specific hit landed on, the exact
// same gap Bug 37's deepCutApply/hamstringApply fix just closed. A
// splash/multi-target hit (Cleave, Storm of Steel, Hadrian's own
// packSplash actives) can land on some OTHER enemy while activeIndex
// stays pointed at the primary, so this read the primary's bleed status
// instead of the one the hit actually connected with. Widened to take
// the real creature, same shape as dragonslayerMultiplier(holder,
// creature) right above it (the sibling entry on this exact hook that
// already reads ctx.creature correctly) -- enemySlotForCreature first,
// falling back to activeEnemySlot only if the creature's own slot can't
// be found, so an ordinary non-splash hit (creature IS the active
// enemy) stays byte-identical.
function bleedExploitationMultiplier(state, creature) {
  if (!state.combat) return 1;
  const slot = (creature && enemySlotForCreature(state, creature)) || activeEnemySlot(state.combat);
  if (!slot.statuses.bleed) return 1;
  // 2g: see applyShieldWall's own note above -- only called from
  // modifiers.js's own value fn for set:Bonecaller:6, already gated on
  // source presence before this ever runs.
  return 1.2;
}

// Siege Corps's 6pc set bonus grants a one-shot +2 Attack "next turn"
// whenever Brace fires (see useElementAbility's earth case) —
// consumed by whichever physical damage roll comes next, wherever that is.
// 2e §3 follow-up (20 Nov): the charge itself now lives in the
// registry's own entry state ("set:Siege Corps:6"), not a flat
// combat.player field.
// Bug fix (31 Dec 2026), Bug 22: `holder`/`holderRole` added (both
// default to the player, so every existing call below is unchanged) --
// the grant (siegeCorpsChargeGrant, modifiers.js) already fires for an
// ally today (R1, 27 Nov widened set:Siege Corps:6's own `holders` to
// include "ally", dispatched for real by an ally's Defensive/Support
// stance, combat.js's allyDefensiveAction/allySupportAction), but
// nothing on the ally side ever read or cleared the charge it banks --
// these two functions were hardcoded to "player". kitAllyBasic/
// kitAllyAbility (actions.js) now peek it the same way effectivePlayerAtk/
// peekPlayerAtk below do; applyAndReactAllyActor (pipeline.js) consumes
// it once per landed ally hit, the ally-side twin of
// applyAndReactPlayerActor's own `if (isPhysical) consumeSiegeCorpsAtkCharge(state)`.
function consumeSiegeCorpsAtkCharge(holder, holderRole) {
  holderRole = holderRole || "player";
  if (holderRole === "player" && !holder.combat) return 0;
  // Bug fix (31 Dec 2026), Bug 22 follow-up: for an ally, don't call
  // modifierStateFor at all unless modifierState already has this entry's
  // key -- modifierStateFor lazily STAMPS {charge:0} onto a brand-new
  // host.modifierState the first time it's asked for a key, and this
  // function is now called unconditionally on every ally hit
  // (applyAndReactAllyActor, pipeline.js). The player's own
  // combat.player.modifierState is already unconditionally touched
  // elsewhere every fight (effectivePlayerDef's evasiveGuardStacks read),
  // so this guard changes nothing there -- but an ally that never
  // triggered the grant (no Siege Corps 6pc + Brace) had NO modifierState
  // at all before this fix, and phase1_step1c/1d's own frozen pipeline-
  // parity fixtures snapshot that ally record byte-for-byte; stamping a
  // new always-present key onto every ally broke them exactly the way
  // Bug 18's own `= 0` vs `delete` lesson (combat.js's startCombat reset
  // loop) already flagged for this same class of regression.
  if (holderRole === "ally" && !(holder.modifierState && holder.modifierState["set:Siege Corps:6"])) return 0;
  const st = modifierStateFor(holder, holderRole, "set:Siege Corps:6", MODIFIERS["set:Siege Corps:6"]);
  if (!st.charge) return 0;
  st.charge = 0;
  return 2;
}
// Pure read of the same charge, for peekPlayerAtk (step 1e handoff §3.2)
// — never zeroes it. The pipeline's applyAndReactPlayerActor calls
// consumeSiegeCorpsAtkCharge above directly when it actually needs to
// spend the charge; this one is for a stat() read that must not.
function peekSiegeCorpsAtkCharge(holder, holderRole) {
  holderRole = holderRole || "player";
  if (holderRole === "player" && !holder.combat) return 0;
  // Same lazy-stamp guard as consumeSiegeCorpsAtkCharge above -- this is
  // called on EVERY ally atk read (effectiveAllyAtk/kitAllyBasic/
  // kitAllyAbility), so it's the more frequent offender of the two.
  if (holderRole === "ally" && !(holder.modifierState && holder.modifierState["set:Siege Corps:6"])) return 0;
  return modifierStateFor(holder, holderRole, "set:Siege Corps:6", MODIFIERS["set:Siege Corps:6"]).charge ? 2 : 0;
}

// Foreseen Strike (Divine Regalia — Loom of Destinies): every 3rd action
// (any physical attack or elemental cast — shares combat.player.actionCounter,
// already incremented once per action by beginTurn) ignores 50% of the
// target's effective Defense. Its "cannot miss" clause is trivially
// already true — the player's own attacks in this engine always deal at
// least 1 damage, with no miss/failure state to bypass.
// R1b (28 Nov): generalized to (holder, holderRole) -- see
// huntersInstinctMultiplier's own note above.
function foreseenStrikeDefMultiplier(holder, holderRole) {
  // 2g: only called from modifiers.js's own value fn for effect:foreseen_strike
  // -- already gated on source presence.
  if (holderRole === "player" && !holder.combat) return 1;
  const count = modifierStateHost(holder, holderRole).actionCounter;
  return count > 0 && count % 3 === 0 ? 0.5 : 1;
}

// Minimal player-side critical hit system (Divine Regalia — Blessing of
// Guidance / Avatar of Fate / Blessing of Insight). Nothing in this
// engine crit before Veylana's set, so it's scoped to exactly what these
// effects need: Blessing of Guidance (Woven Thread 2pc) is a one-shot
// +25% on the very first action of the fight (mirrors Hunter's Instinct's
// actionCounter === 1 check); Blessing of Insight (Endless Archive 2pc)
// is an unconditional +20% on every SPELL cast specifically (isSpell
// param), stacking additively with Blessing of Guidance if a character
// somehow has both. Avatar of Fate never grants chance, only doubles the
// bonus (+50% -> +100%) if a crit happens to land during its own 4-round
// window elsewhere.
function critMultiplier(state, isSpell, targetIndex) {
  const combat = state.combat;
  if (!combat) return 1;
  // Unlikely Outcome (Divine Regalia — Ring of Lucky Misfortune): consumes
  // its guaranteed-crit flag (set by applyLaughingGaleMissBonuses, below)
  // ahead of every other chance-based source — a guarantee, not a chance.
  if (combat.player.unlikelyOutcomeGuaranteedCrit) {
    combat.player.unlikelyOutcomeGuaranteedCrit = false;
    combat.player.weakPointCritPreroll = null;
    combat.player.pendingCritChanceMultiplier = 1;
    return combat.player.avatarOfFateTurns > 0 ? 2.0 : 1.5;
  }
  // Hunt Master's Run Them Down (24 Dec capstone): "3 rounds: attacks
  // against the Marked target... always crit" -- a real guaranteed
  // crit, same shape as Unlikely Outcome just above, but gated
  // additionally on the THIS HIT's real target actually being the
  // Marked one (and NOT one-shot -- it stays true for every qualifying
  // hit across the whole window, unlike unlikelyOutcomeGuaranteedCrit's
  // own consume-once flag).
  // Bug fix (2 Jan 2027), Run Them Down follow-up to Bug 51: this used
  // to gate on combat.activeIndex (the enemy the player is currently
  // FACING) instead of targetIndex (this hit's own real target,
  // threaded in by the "always:crit" behavior's own ctx.targetIndex,
  // modifiers.js) -- the same activeIndex-vs-real-target mixup Apex
  // Predator's own Bug 51 fix already caught for the floor-save half of
  // this same capstone's tree. targetIndex is undefined for any caller
  // that doesn't pass one (falls back to activeIndex, byte-identical
  // to before this parameter existed).
  if (combat.player.runThemDownTurns > 0 && (targetIndex !== undefined ? targetIndex : combat.activeIndex) === combat.player.huntersMarkTargetIndex) {
    return combat.player.avatarOfFateTurns > 0 ? 2.0 : 1.5;
  }
  // Bug fix (2 Jan 2027), Bug 58: Asleep's own guaranteed-crit half
  // (Tyler's own call, see enemyabilities.js's own asleep entry) --
  // same targetIndex-over-activeIndex resolution Run Them Down's own
  // check just above uses, so a splash hit lands this correctly on
  // whichever real target it's actually hitting, not just whoever the
  // player happens to be facing.
  const asleepTargetSlot = combat.enemies[targetIndex !== undefined ? targetIndex : combat.activeIndex];
  if (asleepTargetSlot && asleepTargetSlot.statuses && asleepTargetSlot.statuses.asleep) {
    return combat.player.avatarOfFateTurns > 0 ? 2.0 : 1.5;
  }
  // Bug fix (2 Jan 2027), Bug 106: consumeEnemySleepCharge (enemystatus.js)
  // already deletes "asleep" the instant this enemy's own turn is
  // skipped, which always happens before the player's next attack --
  // sureCritPending is the one-shot marker that survives that, so the
  // guaranteed crit still lands on the player's actual next hit. Cleared
  // here (not in the peek function below) since this is the function
  // that actually commits to the result.
  if (asleepTargetSlot && asleepTargetSlot.sureCritPending) {
    asleepTargetSlot.sureCritPending = false;
    return combat.player.avatarOfFateTurns > 0 ? 2.0 : 1.5;
  }
  // Marksman's Weak Point (23 Dec): "critical hits ignore 25% Defense"
  // needs this hit's crit status decided BEFORE effective Defense is
  // computed (pipeline.js's own physical branch, well before this
  // function is normally reached) -- peekPlayerCritChance below computes
  // the exact same chance this function would, early, and the decision
  // is cached here rather than rolled a second time. null/undefined
  // (every hit that isn't gated behind Weak Point+bow) falls through to
  // the normal roll, byte-identical to before this field existed.
  if (combat.player.weakPointCritPreroll !== null && combat.player.weakPointCritPreroll !== undefined) {
    const preRolled = combat.player.weakPointCritPreroll;
    combat.player.weakPointCritPreroll = null;
    combat.player.pendingCritChanceMultiplier = 1;
    return preRolled ? (combat.player.avatarOfFateTurns > 0 ? 2.0 : 1.5) : 1;
  }
  // M1 close-out (30 Nov, Tyler's own ruling: a new hook for this
  // composite roll). Blessing of Guidance/Insight/Fortune's own
  // additive chances now sum via stat.critChance (modifiers.js) --
  // still exactly ONE roll against the sum, same as the always:crit
  // entry's own note explains ("splitting them into three independent
  // rolls would change the odds").
  let chance = sumNumeric(runHook("stat.critChance", state, "player", { state, holder: state, role: "player", isSpell }));
  // Avatar of Chaos (Regalia of the Laughing Gale 6pc): doubles whatever
  // crit chance is on offer for its 4-round window.
  if (combat.player.avatarOfChaosTurns > 0) chance *= 2;
  // Marksman's Deadeye (23 Dec): a one-shot crit-chance multiplier for
  // THIS hit only, consumed here regardless of which branch resolves it
  // -- a generic slot (1 = no-op) any future tree ability can set the
  // same way, not Deadeye-specific.
  if (combat.player.pendingCritChanceMultiplier && combat.player.pendingCritChanceMultiplier !== 1) {
    chance *= combat.player.pendingCritChanceMultiplier;
  }
  combat.player.pendingCritChanceMultiplier = 1;
  // Ability-tree engine rules, item 4 (18 Dec): cap the rolled crit
  // chance at 0.50 AFTER all doubling (Avatar of Chaos included) --
  // guaranteed crits (unlikelyOutcomeGuaranteedCrit, above, and later
  // Backstab from Concealment) already bypass this entirely, since
  // they return before `chance` is even computed here. The x1.5/x2.0
  // multipliers themselves are unchanged -- only the CHANCE of
  // rolling one is capped.
  chance = Math.min(0.50, chance);
  if (chance <= 0 || Math.random() >= chance) return 1;
  return combat.player.avatarOfFateTurns > 0 ? 2.0 : 1.5;
}
// Marksman's Weak Point (23 Dec): the pure, non-rolling half of
// critMultiplier's own chance computation (stat.critChance sum, Avatar
// of Chaos doubling, Deadeye's one-shot multiplier) -- used to decide a
// hit's crit status EARLY (pipeline.js's physical branch, before effDef
// is computed), without touching pendingCritChanceMultiplier itself;
// critMultiplier's own weakPointCritPreroll branch (above) clears that
// exactly once, whichever branch actually resolves the hit.
function peekPlayerCritChance(state, isSpell, targetIndex) {
  const combat = state.combat;
  if (!combat) return 0;
  // Bug fix (2 Jan 2027), Run Them Down follow-up to Bug 51: same
  // activeIndex-vs-real-target mixup as critMultiplier's own identical
  // check above -- see that function's own comment. targetIndex is
  // undefined for any caller that doesn't pass one (falls back to
  // activeIndex, byte-identical to before this parameter existed).
  if (combat.player.runThemDownTurns > 0 && (targetIndex !== undefined ? targetIndex : combat.activeIndex) === combat.player.huntersMarkTargetIndex) return 1;
  // Bug fix (2 Jan 2027), Bug 58: same Asleep guaranteed-crit check as
  // critMultiplier's own identical block above.
  const peekAsleepTargetSlot = combat.enemies[targetIndex !== undefined ? targetIndex : combat.activeIndex];
  if (peekAsleepTargetSlot && peekAsleepTargetSlot.statuses && peekAsleepTargetSlot.statuses.asleep) return 1;
  // Bug fix (2 Jan 2027), Bug 106: same sureCritPending check as
  // critMultiplier's own identical block above -- consumed here too,
  // since this function's only caller (pipeline.js's Weak Point preroll)
  // always commits to the hit it peeked for, never speculatively.
  if (peekAsleepTargetSlot && peekAsleepTargetSlot.sureCritPending) {
    peekAsleepTargetSlot.sureCritPending = false;
    return 1;
  }
  let chance = sumNumeric(runHook("stat.critChance", state, "player", { state, holder: state, role: "player", isSpell }));
  if (combat.player.avatarOfChaosTurns > 0) chance *= 2;
  if (combat.player.pendingCritChanceMultiplier && combat.player.pendingCritChanceMultiplier !== 1) {
    chance *= combat.player.pendingCritChanceMultiplier;
  }
  return Math.min(0.50, chance);
}

// Loaded Dice (Divine Regalia — Trickster's Cane): a flat 20% chance per
// attack/spell to land on one of two equally-likely extremes — half
// damage or double damage — folded into rollPlayerDamage's multiplier
// chain like every other damage multiplier here. The favorable (double)
// outcome also counts as "a random effect favors you" for Twist of Fate
// (Regalia of the Laughing Gale 4pc); that follow-up fires and heals/eases
// a cooldown silently here, the same precedent Soul Leech/Avatar of War's
// leech already set for roll-time side effects with no narration channel
// of their own.
function loadedDiceMultiplier(state) {
  // 2g: only called from modifiers.js's own registerBehavior for
  // effect:loaded_dice -- already gated on source presence.
  if (!state.combat) return 1;
  if (Math.random() >= 0.2) return 1;
  if (Math.random() < 0.5) {
    runReactionHook("applyAndReact.onFavorableRoll", state, "player", { state, holder: state, role: "player" });
    return 2.0;
  }
  return 0.5;
}

// Avatar of Chaos (Regalia of the Laughing Gale 6pc): for its 4-round
// window, every hit's damage is randomized between 75% and 175% —
// independent of, and stacking with, Loaded Dice's own occasional swing.
// R1b (27 Nov): generalized to (holder, holderRole) -- modifierStateHost
// already resolves to holder.combat.player for the player (today's
// exact object, byte-identical) or bare holder for an ally.
function avatarOfChaosDamageMultiplier(holder, holderRole) {
  return modifierStateHost(holder, holderRole).avatarOfChaosTurns > 0 ? 0.75 + Math.random() : 1;
}

// Precision Formula (Divine Regalia — Gloves of Careful Script): magic
// attacks ignore 30% of the target's effective Defense (this engine has
// no separate "Magic Resistance" stat — creature.def is the same field
// both branches of rollPlayerDamage already read).
function precisionFormulaMultiplier(state) {
  // 2g: only called from modifiers.js's own value fn for
  // effect:precision_formula -- already gated on source presence.
  return 0.7;
}

// Avatar of Knowledge (Regalia of the Endless Archive 6pc): for its
// 4-round window, elemental matchup penalties are ignored (floor to 1)
// and advantages are flattened to exactly 1.5x (overriding Fragmenta
// 6pc's own 1.5x the same way, and actually a slight boost over the
// normal 1.3x otherwise).
function avatarOfKnowledgeMatchupOverride(state, matchup) {
  if (!state.combat || !(state.combat.player.avatarOfKnowledgeTurns > 0)) return matchup;
  if (matchup < 1) return 1;
  if (matchup > 1) return 1.5;
  return matchup;
}

// Endless Study (Divine Regalia — Codex of Infinite Horizons): the FIRST
// time each DISTINCT ability is used in a fight grants +2 Magic
// permanently for that fight, capped at +20 (10 distinct actions) — more
// than any single character actually has access to (at most a handful
// of tree actives or ~4 mage elements), so the cap is generous headroom
// rather than a real constraint. Called from every action's entry point
// (playerAttack, useTreeUtilityAbility, usePlayerAction's own generic
// path for a roll-based tree active, useElementAbility) with its own
// distinguishing key.
function applyEndlessStudy(state, actionKey) {
  // 2g: the hasEffect gate was redundant -- runHookEntry below already
  // checks source presence (sourceActiveOn) before dispatching, via the
  // registry's own effect:endless_study entry. !state.combat stays, since
  // state.combat.player is read unconditionally right after.
  if (!state.combat) return [];
  if (!state.combat.player.endlessStudyKeys) state.combat.player.endlessStudyKeys = [];
  // Migrated (task 40, 24 Nov) -- see modifiers.js's own
  // effect:endless_study/endlessStudyGrant, dispatched BY KEY at this
  // function's own 8 real call sites (unchanged).
  return runHookEntry("effect:endless_study", state, "player", { state, holder: state, role: "player", actionKey });
}

// Prepared Response (Divine Regalia — Librarian's Ward): the enemy in
// this engine only ever has ONE retaliation "ability" (its fixed physical
// or elemental attack), so "an ability you've already witnessed" is
// trivially true from the SECOND enemy retaliation onward — reduces that
// and every later hit by 25%.
function preparedResponseMultiplier(state) {
  // 2g: only called from modifiers.js's own registerBehavior for
  // effect:prepared_response -- already gated on source presence.
  if (!state.combat) return 1;
  const combat = state.combat;
  if (!combat.player.preparedResponseWitnessed) {
    combat.player.preparedResponseWitnessed = true;
    return 1;
  }
  return 0.75;
}

// Shared Burden (Divine Regalia — Heartward Embrace): the first time each
// combat an incoming hit would exceed 30% of max Health, reduce that
// specific hit by 40%. A one-shot magnitude-triggered reduction, checked
// against the RAW incoming damage before this multiplier applies.
function sharedBurdenMultiplier(state, dmg) {
  // 2g: only called from modifiers.js's own registerBehavior for
  // effect:shared_burden -- already gated on source presence.
  if (!state.combat) return 1;
  const combat = state.combat;
  if (combat.player.sharedBurdenUsed || dmg <= state.maxHealth * 0.3) return 1;
  combat.player.sharedBurdenUsed = true;
  return 0.6;
}

// Calming Presence (Divine Regalia — Cloak of Gentle Light): enemies deal
// 10% less damage during the first three rounds of combat — reuses the
// shared combat.player.actionCounter (already incremented once per action).
// R1b (28 Nov): generalized to (holder, holderRole) -- see
// huntersInstinctMultiplier's own note above.
function calmingPresenceMultiplier(holder, holderRole) {
  // 2g: only called from modifiers.js's own value fn for
  // effect:calming_presence -- already gated on source presence.
  if (holderRole === "player" && !holder.combat) return 1;
  const count = modifierStateHost(holder, holderRole).actionCounter;
  return count > 0 && count <= 3 ? 0.9 : 1;
}

// Avatar of Devotion (Regalia of the Eternal Heart 6pc): a flat 35% cut
// to all incoming damage for its 4-round window, layered into the same
// chain as Shield Wall/Master Duelist/Unbroken Line/Prepared Response/
// Calming Presence above.
// R1b (27 Nov): generalized to (holder, holderRole) -- see avatarOfChaosDamageMultiplier's
// own note above.
function avatarOfDevotionDamageMultiplier(holder, holderRole) {
  return modifierStateHost(holder, holderRole).avatarOfDevotionTurns > 0 ? 0.65 : 1;
}

// Blessing of Stone (Regalia of the Eternal Bastion 2pc): 15% Damage
// Reduction whenever current Health is above 50% max — a live, unconditional
// check against the CURRENT Health at the moment the hit lands (not a
// once-per-fight or stacking effect), layered into the same chain as
// Avatar of Devotion above.
function blessingOfStoneMultiplier(state) {
  // 2g: only called from modifiers.js's own value fn for
  // set:Regalia of the Eternal Bastion:2 -- already gated on source presence.
  return state.health > state.maxHealth * 0.5 ? 0.85 : 1;
}

// Avatar of Endurance (Regalia of the Eternal Bastion 6pc): a flat 50% cut
// to all incoming damage for its 4-round window — the strongest of the
// eight "Avatar of X" damage-reduction effects, fitting for the most
// defensively-themed god's own capstone.
// R1b (27 Nov): generalized to (holder, holderRole) -- see avatarOfChaosDamageMultiplier's
// own note above.
function avatarOfEnduranceDamageMultiplier(holder, holderRole) {
  return modifierStateHost(holder, holderRole).avatarOfEnduranceTurns > 0 ? 0.5 : 1;
}

// Avatar of Renewal (Regalia of the Endless Tide 6pc): a flat 30% cut to
// all incoming damage for its 4-round window, layered into the same
// chain as the other "Avatar of X" damage-reduction effects.
// R1b (27 Nov): generalized to (holder, holderRole) -- see avatarOfChaosDamageMultiplier's
// own note above.
function avatarOfRenewalDamageMultiplier(holder, holderRole) {
  return modifierStateHost(holder, holderRole).avatarOfRenewalTurns > 0 ? 0.7 : 1;
}

// Adaptive Tide (Divine Regalia — Vestments of the Endless Sea): -5% to a
// specific damage TYPE per stack, capped at 5 stacks (-25%), grown
// separately per type (physical vs magic — the only two incoming-damage
// types that actually reach the player in this engine; "Burn," cited as
// an example in the source text, is a DoT the player only ever inflicts
// on enemies, never receives, so there's a third bucket with nothing to
// ever grow it). Stacks grow in resolveEnemyAttackOnPlayer, right after each
// branch's damage is finalized.
function adaptiveTidePhysicalMultiplier(state) {
  // 2g: only called from modifiers.js's own value fn for effect:adaptive_tide
  // (kind-gated .physical entry) -- already gated on source presence.
  if (!state.combat) return 1;
  return 1 - Math.min(state.combat.player.adaptiveTidePhysicalStacks || 0, 5) * 0.05;
}
function adaptiveTideMagicMultiplier(state) {
  // 2g: see adaptiveTidePhysicalMultiplier's own note just above (.magic entry).
  if (!state.combat) return 1;
  return 1 - Math.min(state.combat.player.adaptiveTideMagicStacks || 0, 5) * 0.05;
}

// Unyielding Wall (Divine Regalia — Bulwark of Ages): the first hit that
// would exceed 25% of max Health instead deals exactly 25%, usable again
// every 3 rounds (unlike Shared Burden's once-per-fight gate) — a direct
// damage-value cap rather than a percentage multiplier, so it's applied
// as the very last step in the chain, on the fully-mitigated damage value.
function applyUnyieldingWall(state, dmg) {
  // 2g: only called from modifiers.js's own registerBehavior for
  // effect:unyielding_wall -- already gated on source presence.
  if (!state.combat) return dmg;
  const combat = state.combat;
  if ((combat.player.unyieldingWallCooldown || 0) > 0) return dmg;
  const cap = Math.round(state.maxHealth * 0.25);
  if (dmg <= cap) return dmg;
  combat.player.unyieldingWallCooldown = 3;
  return cap;
}

// Engine Build List Tier 2 item 13 (23 Dec): per-hit cap -- "Immovable's
// cap as a registry entry." The calculateDamage.cap hook itself
// already existed and already had two real members (Unyielding Wall
// above, Perfect Fleshcraft for the enemy side); this is a third,
// demonstrating the SAME hook generalizes to Juggernaut's own
// Immovable ("No single hit can take more than 25% of your max
// Health," no cooldown, unlike Unyielding Wall's gated one). Unlike
// applyUnyieldingWall, there's no internal "do I have this" check here
// -- sourceActiveOn's own "passive" case (modifiers.js) already gates
// the registry entry on state.passives.includes("immovable") before
// this is ever called, the same way hasEffect gates Unyielding Wall,
// so this trusts that and just applies the cap unconditionally. No
// ability-tree system grants any passive id for real yet (item 12's
// own finding), so state.passives is never populated with "immovable"
// today -- a safe no-op, through the registry's own existing gate
// rather than a redundant custom flag. Caveat for whoever eventually
// builds Immovable for real: applyDamageCap's own dispatch is "first
// numeric result wins," not "tightest cap wins" (see that function's
// header) -- registered at order 20, after Unyielding Wall's order 10,
// so a player who somehow had both would only ever see Unyielding
// Wall's own number (itself always a number, capped or not). Not a
// problem now since nothing grants the passive, but worth resolving
// deliberately once Immovable is a real, purchasable node.
function applyImmovableCap(state, dmg) {
  return Math.min(dmg, Math.round(state.maxHealth * 0.25));
}

// Momentum Unbound (Divine Regalia — Galecaller): +5% damage per stack,
// capped at +30% (6 stacks). The source text says each stack lasts "2
// rounds," but this engine has no precedent for independent per-stack
// expiry (every other stacking bonus here — Living Steel, Every Choice
// Matters, Battle Tempered, Compassion's Grace — is permanent for the
// rest of the fight once gained), so it's approximated the same way for
// consistency. Stacks are grown in applyActionTypeTracking below.
function momentumUnboundMultiplier(state) {
  // 2g: only called from modifiers.js's own value fn for
  // effect:momentum_unbound -- already gated on source presence.
  if (!state.combat) return 1;
  return 1 + Math.min(state.combat.player.momentumUnboundStacks || 0, 6) * 0.05;
}

// Tempered Steel (Divine Regalia — Forgefather's Hammer): +2% damage per
// successful attack (physical or spell — rollPlayerDamage is the single
// shared roll for both, and every existing per-hit stacking bonus here
// already treats "attack" uniformly across both branches), permanent for
// the rest of the fight, capped at +30% (15 stacks). Stacks grow after
// the roll, at the bottom of rollPlayerDamage.
function temperedSteelMultiplier(state) {
  // 2g: only called from modifiers.js's own value fn for
  // effect:tempered_steel -- already gated on source presence.
  if (!state.combat) return 1;
  return 1 + Math.min(state.combat.player.temperedSteelStacks || 0, 15) * 0.02;
}

// Master Craftsman (Divine Regalia — Smith's Grasp): +20% damage whenever
// the effective Attack used for THIS physical hit exceeds the enemy's
// (raw) Defense by 10 or more — a live, per-hit threshold check rather
// than a stacking bonus, scoped to the physical branch only (an
// Attack-vs-Defense comparison has no equivalent meaning for a Magic-vs-
// Defense spell roll).
function masterCraftsmanMultiplier(atk, creature) {
  return atk - creature.def >= flatStat(10) ? 1.2 : 1; // v0.11: margin on the PLAYER_STAT_SCALE'd scale
}

// Borrowed Seconds (Divine Regalia — Epochkeeper): every 4th action
// either refunds 50% of the cooldown it just set (Feint/Decoy/Disarm/an
// elemental cast) or, if the action has no cooldown at all (a plain
// Attack or Ambush), grants +15% damage to that same hit instead. A
// read-only check (no "used" flag) — "every 4th action" is naturally
// self-gating via the modulus, the same shape Calming Presence/Work
// Refines already use.
function borrowedSecondsActive(holder) {
  // 2g: this shared helper has 2 real callers (modifiers.js's own value
  // fn for the damage-bonus branch, and combat.js's own cooldown-refund
  // branch below) -- swapped the raw hasEffect for sourceActiveOn, same
  // primitive, check stays since both callers need it. M2 close-out (30
  // Nov): param renamed state -> holder -- genuinely player-only.
  return sourceActiveOn(holder, { kind: "effect", id: "borrowed_seconds" }) && holder.combat && holder.combat.player.actionCounter > 0 && holder.combat.player.actionCounter % 4 === 0;
}

// Timeless Guard (Divine Regalia — Chronal Dial): the first incoming
// attack every 3 rounds deals 0 damage entirely — a full negation
// (unlike Unyielding Wall's damage CAP), on its own 3-round recharge
// (unlike Shared Burden's once-per-fight gate). Amendment 1 (Phase 2
// step 2c rework): folded into the registry's "effect:timeless_guard"
// entry (cooldownGatedBlock behavior), dispatched alongside Guardian
// Spirit/Guided Footsteps/etc. in pipeline.js's rollToHit instead of
// being its own standalone function with its own direct presence check.
// Its cooldown is still ticked once per round -- see beginTurn's
// tickModifierCooldown call, in place of the old
// combat.player.timelessGuardCooldown decrement.

// Blessing of Creation (Regalia of the Eternal Forge 2pc): +25% to the
// MAGNITUDE of any temporary (duration-based) stat bonus granted —
// scoped specifically to the atk/magic/defBuffAmount-style buffs that
// already funnel through the shared Turns-based buff fields (Hold the
// Line, Rooted Resolve, Rally the Line, the various "Avatar of X"
// bursts, Wanderer's Reward, Ever Forward), NOT the separate permanent-
// for-the-fight stacking counters (Battle Tempered, Living Current,
// Every Choice Matters, Tempered Steel, Reinforced, Work Refines, etc.)
// — those are a different category ("permanent," not "temporary"),
// matching the source text's own word choice. Retrofitted into every
// existing call site that sets one of the shared buff-amount fields, the
// same "touch every enumerable call site" precedent
// applyBeneficialEffectBonuses already established for duration.
// R1b (27 Nov): holderRole added as an explicit, required 2nd param
// (same pattern as applyBeneficialEffectBonuses above) -- all 8
// existing call sites updated to pass "player" explicitly (zero
// behavior change for any of them), so the 3 ally-capable callers
// (checkHoldTheLine/RootedResolve/RallyTheLine, this slice) can pass
// "ally" instead and have resolveUpgradedValue's own
// `entry.holders.includes(holderRole)` check actually gate on the real
// holder's role -- passing a hardcoded "player" here regardless of who
// was checked would have been a real bug: sourceActiveOn(holder, ...)
// already respects whichever holder is passed, so an ally wearing
// Eternal Forge:2 would have incorrectly passed the holders check too
// (its own array trivially contains "player", a tautology against the
// hardcoded role, not a real per-holder check).
function applyBlessingOfCreationBonus(holder, holderRole, amount) {
  return Math.round(amount * resolveUpgradedValue("always:buff_magnitude", 1, holder, holderRole, "max"));
}

// Momentum Unbound (Divine Regalia — Galecaller) and Ever Forward
// (Regalia of the Endless Horizon 4pc) both track the same broad
// 3-category action-type signal ("attack", "tactic", or "elemental" —
// never a finer-grained key than that, unlike Wanderer's Reward/Endless
// Study below, which key off the SPECIFIC ability used instead of its
// category). Called at the same 6 action-entry points as
// applyEndlessStudy, right alongside it, with the same category string
// every one of those call sites already passes for that purpose.
function applyActionTypeTracking(holder, actionType) {
  const state = holder;
  if (!state.combat) return [];
  const combat = state.combat;
  const lines = [];
  // 2g: swapped the raw hasEffect for sourceActiveOn, same stack-growth
  // shape as tempered_steel/momentum/worthy_challenge (see that note).
  // M2 close-out (30 Nov): param renamed state -> holder -- genuinely
  // player-only, `const state = holder` alias keeps the rest unchanged.
  if (sourceActiveOn(holder, { kind: "effect", id: "momentum_unbound" }) && combat.player.lastActionType && combat.player.lastActionType !== actionType && (combat.player.momentumUnboundStacks || 0) < 6) {
    combat.player.momentumUnboundStacks = (combat.player.momentumUnboundStacks || 0) + 1;
    lines.push(`Momentum Unbound builds — the shift in rhythm adds +5% damage (now +${combat.player.momentumUnboundStacks * 5}%).`);
  }
  combat.player.lastActionType = actionType;
  combat.player.actionTypeHistory = [...(combat.player.actionTypeHistory || []), actionType].slice(-3);
  // Onslaught's Pressing Advance (23 Dec): "each consecutive turn you
  // attack adds +3/4/5% damage, up to 5 stacks; lost after a turn
  // spent not attacking" -- same shape as Momentum Unbound just above
  // (a stack counter fed by this exact tracking function), gated on
  // the node's own learned rank rather than an effect/hasEffect check.
  // Reads the JUST-UPDATED stack count later in the SAME attack's own
  // damage calc (the registered modifier below), so the hit that
  // extends the streak to a new stack also benefits from it --
  // matching Momentum Unbound's own established precedent exactly.
  // Unending Onslaught's active window (confirmed with Tyler: doesn't
  // also double Twin Strike's own hits, but DOES suspend losing this
  // streak) sets unendingOnslaughtTurnsLeft, checked here so a tactic
  // or non-attack turn during that window doesn't reset the stacks.
  const pressingAdvanceRank = (holder.learnedNodes && holder.learnedNodes.pressing_advance) || 0;
  if (pressingAdvanceRank > 0) {
    if (actionType === "attack") {
      combat.player.pressingAdvanceStacks = Math.min(5, (combat.player.pressingAdvanceStacks || 0) + 1);
    } else if (!(combat.player.unendingOnslaughtTurnsLeft > 0)) {
      combat.player.pressingAdvanceStacks = 0;
    }
  }
  // Ever Forward: migrated (task 40, 24 Nov) -- see modifiers.js's own
  // set:Regalia of the Endless Horizon:4/everForwardGrant, dispatched BY
  // KEY at this function's own 8 real call sites (unchanged). Momentum
  // Unbound above is a genuinely independent effect sharing only this
  // function, left untouched, not part of this task's scope.
  lines.push(...runHookEntry("set:Regalia of the Endless Horizon:4", state, "player", { state, holder: state, role: "player" }));
  return lines;
}

// Wanderer's Reward (Divine Regalia — Ring of Far Horizons): whenever the
// SPECIFIC ability/tactic used (the same granular actionKey Endless Study
// already keys off, not the broad 3-category type applyActionTypeTracking
// above uses) hasn't been used in either of the previous two turns, gain
// +4 Attack/+4 Magic for 2 rounds. Reads the rolling window BEFORE this
// action joins it, so the current action never counts as its own
// "previous" use. "An ability" is read to include the plain Attack too —
// the same generic actionKey Endless Study already treats uniformly.
function applyWanderersReward(holder, actionKey) {
  const state = holder;
  // 2g: swapped the raw hasEffect for sourceActiveOn -- kept explicit
  // (not just relying on runHookEntry's own internal gate below) since
  // the recentActionKeys tracking after it should stay gated exactly as
  // today, not run unconditionally. M2 close-out (30 Nov): param
  // renamed state -> holder -- genuinely player-only.
  if (!sourceActiveOn(holder, { kind: "effect", id: "wanderers_reward" }) || !state.combat) return [];
  // Migrated (task 40, 24 Nov) -- see modifiers.js's own
  // effect:wanderers_reward/wanderersRewardGrant, dispatched BY KEY at
  // this function's own 8 real call sites (unchanged). The grant check
  // reads recentActionKeys BEFORE this same action joins it, same order
  // as before.
  const lines = runHookEntry("effect:wanderers_reward", state, "player", { state, holder: state, role: "player", actionKey });
  const combat = state.combat;
  combat.player.recentActionKeys = [actionKey, ...(combat.player.recentActionKeys || [])].slice(0, 2);
  return lines;
}

// Perfect Memory (Divine Regalia — Robes of Endless Record): the first
// time each DISTINCT ability or spell is used in a fight grants +1
// Magic for that combat, capped at +8 (8 distinct actions) — Endless
// Study's exact shape, but its own separate tracking list rather than
// piggybacking on combat.player.endlessStudyKeys. Never plain Attack.
// Items gear-fix (24 Dec, Items Design & Audit Lead doc, approved 16
// Dec): used to be dispatched only via def.usesPerfectMemory
// (resolver.js), which only ELEMENT_ABILITIES entries set, plus the
// pre-removal Feint/Decoy/Ambush/Disarm -- now called unconditionally
// from every real player ability/spell dispatch site (resolver.js's
// generic path, useTreeUtilityAbility including its free-action/
// waiver branches, useElementAbility, the last of which already
// called this unconditionally for all 9 elements before this fix and
// needed no change), so a Warrior/Scout's own tree actives reach it
// again. Reworked from a Knowledge grant to a Magic
// grant (modifiers.js's own perfectMemoryGrant/effect:perfect_memory) --
// see effectiveMagic's own perfectMemoryMagicBonus term.
function applyPerfectMemory(holder, actionKey) {
  const state = holder;
  // 2g: see applyWanderersReward's own note just above. M2 close-out
  // (30 Nov): param renamed state -> holder -- genuinely player-only.
  if (!sourceActiveOn(holder, { kind: "effect", id: "perfect_memory" }) || !state.combat) return [];
  if (!state.combat.player.perfectMemoryKeys) state.combat.player.perfectMemoryKeys = [];
  // Migrated (task 40, 24 Nov) -- see modifiers.js's own
  // effect:perfect_memory/perfectMemoryGrant, dispatched BY KEY at this
  // function's own real call sites (element cast, plus resolver.js's
  // generic kit path conditionally on def.usesPerfectMemory -- basic
  // attack/apothecary never call this function at all, unchanged). The
  // old Feint/Decoy/Ambush/Disarm tactics were the other 4 call sites
  // before their removal (Tier 1 item 1, 24 Dec).
  return runHookEntry("effect:perfect_memory", state, "player", { state, holder: state, role: "player", actionKey });
}

// Trailblazer (Divine Regalia — Feather of the First Wind) and Avatar of
// Freedom (Regalia of the Endless Horizon 6pc) share the same "ignore
// this action's non-cooldown activation restrictions" bypass — Avatar of
// Freedom grants it for its whole 4-round window, Trailblazer grants it
// once (consumed by consumeTrailblazer below, right after the first
// Ability/Tactic that actually goes on to resolve). Read at every
// restriction gate EXCEPT cooldowns, per both effects' own wording
// ("cooldowns still apply normally").
function activationRestrictionsBypassed(holder) {
  const combat = holder.combat;
  if (!combat) return false;
  if (combat.player.avatarOfFreedomTurns > 0) return true;
  // 2g: no registry entry wraps this -- swapped the raw hasEffect for
  // sourceActiveOn, same primitive. M2 close-out (30 Nov): param
  // renamed state -> holder -- genuinely player-only.
  return sourceActiveOn(holder, { kind: "effect", id: "trailblazer" }) && !combat.player.trailblazerUsed;
}

// Consumes Trailblazer's one-time bypass, unconditionally, the moment any
// Ability/Tactic actually resolves — whether or not the bypass was
// actually needed for that particular use, the same "first use, no matter
// what" consumption Perfect Timing (Mythic) already established.
function consumeTrailblazer(holder) {
  // M2 close-out (30 Nov): param renamed state -> holder -- genuinely
  // player-only.
  if (holder.combat && sourceActiveOn(holder, { kind: "effect", id: "trailblazer" }) && !holder.combat.player.trailblazerUsed) {
    holder.combat.player.trailblazerUsed = true;
  }
}

// Open Road (Divine Regalia — Wayfinder's Compass): keys off the same
// "the enemy's retaliation this turn dealt zero damage" signal Every
// Choice Matters/Threads of Consequence/Unlikely Outcome already use —
// called at the same 5 call sites as applyDodgeBlockNegateBonuses.
// Blessing of Freedom's own heal-on-evade used to live here too
// (broadly gated on this same zero-damage signal, which also covers
// Timeless Guard's own "negation" and Guardian Spirit's own block, not
// just a genuine evasion) -- retired (2e-2 bug fix, 20 Nov, Tyler):
// now set:Regalia of the Endless Horizon:2:blessing_of_freedom_heal
// (js/data/modifiers.js), dispatched via applyAndReact.onEvade, fired
// only from the 3 mechanics the item's own text calls "Evasion."
function applyEndlessHorizonEvasionBonuses(state) {
  if (!state.combat) return [];
  const lines = [];
  lines.push(...runHookEntry("effect:open_road", state, "player", { state, holder: state, role: "player" }));
  return lines;
}

// Worthy Challenge (Divine Regalia — Warfather's Edge): "the enemy with
// the highest current Health" is trivially always THE enemy in this
// engine's single-target combat model, so this is unconditional — every
// attack stacks +5% permanent damage for the rest of the fight, capped at
// +50% (10 stacks). Reads the stack BEFORE this hit (Momentum's own
// pattern), incremented after the roll below.
function worthyChallengeMultiplier(state) {
  // 2g: only called from modifiers.js's own value fn for effect:worthy_challenge
  // -- already gated on source presence before this ever runs. (A separate
  // pipeline.js call site gates the STACK-INCREMENT, not this multiplier;
  // handled on its own, see that file's own 2g batch.)
  if (!state.combat) return 1;
  return 1 + Math.min(state.combat.player.worthyChallengeStacks || 0, 10) * 0.05;
}

// Blessing of Valor (Regalia of the Crimson Vanguard 2pc): the opening
// attack of the fight deals +30% damage — same actionCounter === 1 gate
// as Hunter's Instinct/critMultiplier. Its "restore 15% Health if it
// defeats the target" clause lives in resolveKill instead, since only
// resolveKill knows the hit was lethal.
// R1b (28 Nov): generalized to (holder, holderRole) -- see
// huntersInstinctMultiplier's own note above.
function blessingOfValorMultiplier(holder, holderRole) {
  // 2g: only called from modifiers.js's own value fn for
  // set:Regalia of the Crimson Vanguard:2 -- already gated on source
  // presence before this ever runs.
  if (holderRole === "player" && !holder.combat) return 1;
  return modifierStateHost(holder, holderRole).actionCounter === 1 ? 1.3 : 1;
}

// Commanding Presence (Regalia of the Crimson Vanguard 4pc): every 3rd
// attack fully ignores the target's Defense (a stronger version of
// Foreseen Strike's 50% ignore — the two stack multiplicatively if a
// character somehow has both, which still just zeroes effective Defense
// either way). Its "cannot miss"/"cannot be blocked" clauses are
// trivially already true, the same reasoning as Foreseen Strike/Avatar of
// Fate's equivalent clauses.
// R1b (28 Nov): generalized to (holder, holderRole) -- see
// huntersInstinctMultiplier's own note above.
function commandingPresenceDefMultiplier(holder, holderRole) {
  // 2g: only called from modifiers.js's own value fn for
  // set:Regalia of the Crimson Vanguard:4 -- already gated on source
  // presence before this ever runs.
  if (holderRole === "player" && !holder.combat) return 1;
  const count = modifierStateHost(holder, holderRole).actionCounter;
  return count > 0 && count % 3 === 0 ? 0 : 1;
}

// Faithful Heart (Divine Regalia — Ring of Sacred Vows) and Heartward
// Bond (Regalia of the Eternal Heart 4pc) both hook into the same "a
// beneficial (buff) effect was just granted" moment: Faithful Heart
// extends its duration by 1 round, Heartward Bond piggybacks +2 Attack/
// +2 Magic/+2 Defense for that same duration (via the shared atk/magic/
// defBuffTurns/Amount fields, Math.max-composed the same way every other
// temporary buff here already is — so this doesn't stack additively with
// itself across multiple simultaneous buffs, the same simplification
// those other buffs already make). Called at every place a temporary
// combat buff duration is set (Hold the Line, Rooted Resolve, the Avatar
// of X effects, Rally the Line, Endless Bloom's regen, Unbroken Line's
// damage reduction), returning the possibly-extended duration for that
// call site's own field.
// Faithful Heart / Heartward Bond (2e-2, 23 Nov): moved onto
// applyAndReact.onStatusApplied (modifiers.js, threadStatusAppliedDuration)
// verbatim -- Faithful Heart still extends the duration by 1, Heartward
// Bond still grants +2 Attack/Magic/Defense for that same duration, same
// order as today.
// R1b (27 Nov): holderRole added as an explicit, required 2nd param
// (every one of the 16 existing call sites below updated to pass
// "player" -- zero behavior change for any of them, same object as
// `holder` either way) so the 4 Avatar-of-X members this slice
// generalizes can pass "ally" instead. threadStatusAppliedDuration
// (modifiers.js) is already fully holder-generic; this was the only
// hardcode in the chain.
function applyBeneficialEffectBonuses(holder, holderRole, duration) {
  return threadStatusAppliedDuration(holder, holderRole, { state: holder, beneficial: true, status: null }, duration);
}

// Hardened Formation (MIL-IE001, Veteran Tower Shield V1-V3) / Officer's
// Bearing (MIL-IE007, Officer Signet V1-V2) — the codex's own "same
// mechanical pattern...not a second mechanical effect" merge note: two
// distinct effect ids (so each item declares its own) resolving through
// ONE shared, wearer-neutral mechanism. This generalizes the player-only
// Stonewarden 6pc precedent (combat.player.firstHitTakenUsed, set-tier
// gated, resolveEnemyAttackOnPlayer/attemptFlee below) the same
// way Ally Protection Reaction was generalized from its own
// Hadrian-specific precedent — but mirrored to the other side of the
// exchange: this fires on the WEARER's first incoming hit from the
// PLAYER's own damage, not the player's first hit taken from any enemy,
// so the flag lives on the creature object itself
// (enemyFirstHitTakenUsed) rather than on combat. No explicit per-combat
// reset is needed: every enemy creature object is rebuilt fresh by
// buildFightCreature at the start of each fight (same reasoning as
// commandersPoiseUsed/serratedOpeningUsed elsewhere in this file), so
// the flag simply starts undefined each time.
// Watchman's Resilience (SANG-SEC-IE004, Reinforced Watch Shield/Master
// Watch Shield, Sanguivorum Security and Enforcement): "first successful
// damaging attack received each combat, final damage x0.90, once/combat"
// — EXACTLY the Hardened Formation/Officer's Bearing mechanism above, a
// third effect id resolving through the same shared, wearer-neutral
// mechanism rather than a second one. Contractor's Endurance (SANG-IAG-IE002,
// Reinforced/Master Contract Shield, Sanguivorum Independent Armed Groups):
// identical wording ("first successful damaging hit taken each combat,
// final damage x0.90, once/combat") — a fourth id on the same mechanism.
const ONE_HIT_MITIGATION_EFFECT_IDS = ["sang_mil_ie001_hardened_formation", "sang_mil_ie007_officers_bearing", "sang_sec_ie004_watchmans_resilience", "sang_iag_ie002_contractors_endurance"];
function hasOneHitMitigationEffect(carrier) {
  // 2g: dispatched unconditionally (source:{kind:"always"}) from
  // modifiers.js's own always:sang_one_hit_mitigation entry -- the real
  // gate lives here, by design (the once-per-combat flag consumption
  // must happen regardless, same reasoning as Storm Barrier/Stonewarden).
  // Swapped the raw hasEffect for sourceActiveOn.
  return ONE_HIT_MITIGATION_EFFECT_IDS.some((id) => sourceActiveOn(carrier, { kind: "effect", id }));
}
function enemyOneHitMitigationMultiplier(creature) {
  if (!creature.enemyFirstHitTakenUsed && hasOneHitMitigationEffect(creature)) {
    creature.enemyFirstHitTakenUsed = true;
    return 0.9;
  }
  return 1;
}

// Duelist's Bulwark (SANG-SEC-IE007, Ovum Veteran Tower Shield,
// Sanguivorum Security and Enforcement) / Champion's Poise (SANG-IAG-IE006,
// Champion's Arena Shield, Sanguivorum Independent Armed Groups): "on
// successful damaging hit received, final damage x0.90; CD4 wearer turns;
// max twice/combat; no retaliation or reaction chain" — identical wording,
// two effect ids (so each item declares its own) resolving through ONE
// shared, repeatable mitigation mechanism, generalized the same way
// ONE_HIT_MITIGATION_EFFECT_IDS/hasOneHitMitigationEffect above share one
// mechanism across several once-per-combat ids. Unlike that flat
// once-per-combat flag, this one is REPEATABLE — gated by a cooldown and a
// 2-use cap instead, the same cooldown/cap bookkeeping shape as
// applyAllyProtectionReaction's own allyProtectionCooldown/
// allyProtectionUsesThisCombat (per-wearer fields living on the creature
// object itself, renamed from this mechanism's original duelistBulwark*
// naming to repeatableMitigation* now that a second, unrelated item shares
// them, ticked once per round in tickEnemyPassives below alongside
// smugglersGuardCooldown/tyrantsEdgeCooldown). "No retaliation or reaction
// chain" holds for free: this only ever scales the damage number
// rollPlayerDamage is already computing, the same as
// enemyOneHitMitigationMultiplier above — it never itself triggers any
// further action.
const REPEATABLE_MITIGATION_EFFECT_IDS = ["sang_sec_ie007_duelists_bulwark", "sang_iag_ie006_champions_poise"];
function hasRepeatableMitigationEffect(carrier) {
  // 2g: see hasOneHitMitigationEffect's own note above (always:sang_repeatable_mitigation).
  return REPEATABLE_MITIGATION_EFFECT_IDS.some((id) => sourceActiveOn(carrier, { kind: "effect", id }));
}
function enemyRepeatableMitigationMultiplier(creature) {
  if (!hasRepeatableMitigationEffect(creature)) return 1;
  const cooldown = creature.repeatableMitigationCooldown || 0;
  const uses = creature.repeatableMitigationUsesThisCombat || 0;
  if (cooldown > 0 || uses >= 2) return 1;
  creature.repeatableMitigationCooldown = 4;
  creature.repeatableMitigationUsesThisCombat = uses + 1;
  return 0.9;
}

// R2b (29 Nov, Tyler's own "each defender has one incoming-mitigation
// bucket" instruction): under R3, retires the flat, uncapped
// calculateEnemyIncomingMultiplier product + separate dmgReduction
// multiply (today's legacy shape, kept byte-identical with R3 off) in
// favor of routing the enemy defender through the SAME
// calculateIncomingDamage combinator the player/ally already use --
// the 4 always:sang_* entries (already real registry entries, already
// bucket:"incomingMitigation", already holders:["enemy"] -- they were
// just never actually COMBINED through the bucket math) and any
// R2-widened worn-gear incoming entries now add into ONE capped bucket
// (MOD_BUCKET_CAPS.incomingMitigation, 60%) alongside creature.dmgReduction
// (folded in as calculateIncomingDamage's own `extraMitigation` param --
// a transient per-fight self-buff value, not a registry entry, per
// that function's own comment). Thick Hide and its 9 siblings stay
// completely untouched -- a different hook entirely
// (calculateDamage.enemyFlatReduction, dispatched by key from
// applyEnemyFlatDamageReduction), deliberately isolated from this
// bucket since Tyler's own instruction is explicit that they "stay
// flat," not folded into the percentage sum.
// Formation spec v0.1 step 3 (18 Dec), §1.4: an enemy covered against a
// MELEE attack takes -30% -- folded in as part of the SAME extraMitigation
// value this function already threads for creature.dmgReduction (R3 on),
// or combined and capped by hand the same way (R3 off, legacy branch) --
// see enemyCombinedDmgReductionRatio's own header just below.
function enemyIncomingDamage(creature, state, preMitigation, sangMitLegacy, attackerDelivery) {
  // Position lives on the roster SLOT (state.combat.enemies[i]), not on
  // `creature` itself (the bare creatureObj this whole function, and its
  // caller rollPlayerDamage, has only ever taken) -- same "whoever this
  // creature's slot currently is" lookup findEnemyCombatant/
  // applyEnemySelfModifier already use, for the same reason.
  const enemySlot = state.combat && state.combat.enemies.find((e) => e.creatureObj === creature);
  const coverMit = coverIncomingMitigation(attackerDelivery || "melee", "enemy", enemySlot && enemySlot.position, state);
  if (COMBAT_UNIFY.R3) {
    // Bug fix (2 Jan 2027), Bug 54: enemySlot (already computed just
    // above) threaded into ctx -- weakenedHostDirectApply (modifiers.js)
    // needs it to read the enemy's own status bag, which lives on the
    // roster SLOT (enemySlot.statuses), not on ctx.holder (the bare
    // creatureObj this whole function's own header comment already
    // explains statuses never live on).
    return Math.max(1, calculateIncomingDamage(creature, "enemy", { state, holder: creature, role: "enemy", edmg: preMitigation, enemySlot }, (creature.dmgReduction || 0) + coverMit).edmg);
  }
  return Math.max(1, Math.round(preMitigation * enemyCombinedDmgReductionRatio(creature.dmgReduction, coverMit) * sangMitLegacy));
}
// The non-bucketed sibling of the combinator above: several older call
// sites (rollPlayerDamageCoreForPipeline's two branches, pipeline.js;
// allyPlain, actions.js) apply creature.dmgReduction as a plain inline
// `1 - dmgReduction` multiply instead of routing through
// calculateIncomingDamage at all (a pre-existing gap the R2b migration
// left for later, tools/combat_asymmetry_register.md) -- cover's own
// mitigation shares that SAME inline shape there, still summed and capped
// at MOD_BUCKET_CAPS.incomingMitigation (60%) by hand, so a creature that
// somehow carries both a high dmgReduction AND cover still can't be
// mitigated past the same floor the bucketed path enforces.
function enemyCombinedDmgReductionRatio(dmgReduction, coverMit) {
  return 1 - Math.min(MOD_BUCKET_CAPS.incomingMitigation, (dmgReduction || 0) + coverMit);
}

// Bug fix (2 Jan 2027), Bug 65: targetIndex (optional, 4th arg) is this
// hit's OWN real target -- threaded through to both calculateOutgoingMultiplier
// calls below so critMultiplier's own Run-Them-Down-follow-up-to-Bug-51
// gate (ctx.targetIndex, modifiers.js's criticalHitRoll entry) reads the
// enemy this hit actually lands on, not combat.activeIndex (whichever
// enemy is merely faced) -- the same fix playerAttack's own two call
// sites (pipeline.js) already got. rollPlayerDamage's only live callers
// are the three free-strike formulas (actions.js: riposteCounterPlayer/
// countercutCounterPlayer/setTheSpearCounter), each of which now passes
// its own real target.index here; a free strike can land on an enemy
// other than the one currently active (Set the Spear counters whichever
// attacker charges/pounces, never gated to activeIndex), so without this,
// Run Them Down's "always crits against the Marked target" window wrongly
// keyed off the faced enemy instead of the one the free strike actually
// hit. Left undefined for backward compatibility if anything else ever
// calls this without a target in mind -- critMultiplier's own `targetIndex
// !== undefined ? targetIndex : combat.activeIndex` fallback already
// handles that case exactly as it always has.
function rollPlayerDamage(state, creature, activeElement, targetIndex) {
  // Smuggler's Guard / Commander's Poise (Sanguivorum Criminal
  // Underworld) and Hardened Formation / Officer's Bearing (Sanguivorum
  // Imperial Military, above) — all consumed once here regardless of
  // which branch (spell or physical) below ends up computing this hit's
  // damage.
  // 2d, increment 3b (19 Nov): dispatched via the registry's own
  // calculateDamage.incoming entries for the enemy holder, instead of
  // the four hand-written calls -- see calculateEnemyIncomingMultiplier's
  // own header (js/data/modifiers.js) for why this hook needs a flat,
  // unrounded product here, unlike the player's own sequential chain.
  const sangMit = calculateEnemyIncomingMultiplier(creature, "enemy", { state, holder: creature, role: "enemy" });
  // Brace/Guarded Strike, generalized: this creature may have banked a
  // Defense bonus against its next incoming hit (resolveEnemyAction's own
  // non-damaging-action branch, or its own landed basic attack — see
  // resolveEnemyAttackOnPlayer/resolveEnemyAttackOnAlly) — consumed here, the
  // one place the player's own damage against any creature is computed.
  const bankedDefBonus = consumeRetaliationDefBonus(creature, "enemy");
  // Sure Foundation (DRA-E05): physical-only, so kept out of
  // bankedDefBonus above (which Brace/Guarded Strike apply to both the
  // magic and physical branches below) — only peeked here; the physical
  // branch itself decides whether to consume it, since "magic bypasses"
  // means a magic hit in between shouldn't spend the pending charge.
  const sureFoundationDef = creature.sureFoundationBonusDef || 0;
  const isSpell = state.flags.isMage && state.primaryElement;
  // 2d, increment 2: calculateDamage.defenseIgnore -- see modifiers.js's
  // own header on calculateDefenseIgnoreMultiplier for why multiplying
  // (1 - value) back together reproduces today's exact
  // foreseenDefMult * commandingDefMult * precisionFormulaMultiplier(state)
  // product. Armor Crack stays a separate flat subtraction, unchanged
  // (it was never part of this product).
  const defIgnore = calculateDefenseIgnoreMultiplier(state, "player", { state, holder: state, role: "player", creature, isSpell: !!isSpell });
  let dmg;
  // 2d, increment 1: the 19/21-factor independent-multiplier chain below
  // (crushMult..stonesPatienceMult) now comes from the registry's own
  // calculateDamage.outgoing entries instead of a hand-written list of
  // function calls -- see modifiers.js's own header on this entry group
  // for why it's still byte-identical (same functions, same RNG order).
  // `outgoing` is declared here, not inside either branch, because the
  // crit entry's own resolved factor is read again after the roll
  // (Blessing of Fortune/Avatar of Chaos's own stack growth, below).
  let outgoing;
  if (isSpell) {
    const magic = effectiveMagic(state);
    // Arcane Convergence (Artifact): rolls the base damage twice and keeps
    // the higher result — an "advantage" reroll rather than a flat
    // multiplier, so it still respects the natural magic-2..magic+2 spread.
    let base = randInt(magic - 2, magic + 2);
    base = calculateBaseRollAdvantage(state, "player", { holder: state, role: "player", base, magic });
    // v0.9 playtest fix: was /40 — quadratic in magic, and combined with
    // Mage's old 1.6x growth multiplier (see data/classes.js), an unspent
    // Mage was one-shotting elite-tier enemies by level 20-25. Splitting
    // the fix across both this slope and the growth multiplier (rather
    // than cutting the multiplier alone to ~0.6, which would gut the
    // class's identity below Warrior's own atk growth) moves each lever
    // less. Isolated to the player — enemy elemental attacks
    // (resolveEnemyAttackOnPlayer) use a different, non-quadratic formula,
    // and companions have their own separate damage path that doesn't
    // reference this constant. 25 Dec: slope changed from /60 to
    // /SPELL_POWER_DIVISOR (150, see that constant's own comment on
    // effectiveMagic above) -- `magic` here is already the raw,
    // unscaled value (no magicPct concept in this function), so this is
    // a direct divisor swap, not a restructure.
    const multiplier = 1 + magic / SPELL_POWER_DIVISOR;
    // Damage Types Step 4, A5: this is the ONE live caller of
    // rollPlayerDamage that still reaches the spell branch without going
    // through rollPlayerDamageCoreForPipeline -- Riposte (actions.js,
    // "rollPlayerDamage(state, creature)" with no 3rd arg) on a Mage.
    // Gated the same way that pipeline function's own equivalent spell
    // branch already is (pipeline.js), including bypassing Avatar of
    // Knowledge's old override under the switch. There's no `action`
    // object here (this function predates the pipeline's own action-
    // definition shape), and Riposte never passes activeElement (it
    // isn't a cast against a chosen target element the way a basic
    // attack's own orchestrator picks one) -- so this picks one itself,
    // the exact same way that orchestrator does (pickElement), rather
    // than falling through to the player's weapon (fixed alongside
    // pipeline.js's identical bug, Step 4 follow-up, Tyler 13 Nov): a
    // spell's damage type is the caster's own element, never their
    // weapon.
    // pickElement(state) is only ever evaluated inside the DAMAGE_TYPES_V2
    // branch (short-circuited by the ternary) -- the legacy matchup line
    // right above is untouched and must stay that way: it's still exercised
    // (with activeElement genuinely undefined, same as always) by the
    // historical fixture tests that pin the switch off for comparison, and
    // calling pickElement there would burn an extra Math.random() draw
    // those fixtures never budgeted for.
    const matchup = DAMAGE_TYPES_V2 ? 1 : avatarOfKnowledgeMatchupOverride(state, elementMultiplier(state, activeElement, creature.element));
    const effDef = Math.max(0, effectiveEnemyDefense(state, creature) + bankedDefBonus) * defIgnore.total;
    const spellDType = DAMAGE_TYPES_V2 ? elementKeyToDamageType(activeElement || pickElement(state)) : null;
    const spellMitigateDef = DAMAGE_TYPES_V2 ? resistingDefenseValue(spellDType, effDef, creature.magic) : effDef;
    // v0.11: spell power is mitigated by the target's FULL Defense through
    // the shared ratio rule (was a near-irrelevant flat -Defense/10), then
    // every multiplier applies to the post-armor result. Precision
    // Formula's 30% Defense-ignore (already folded into effDef above) is
    // now the spell-side armor-penetration tool rather than a rounding
    // error.
    const spellPower = base * multiplier;
    outgoing = calculateOutgoingMultiplier(state, "player", { state, holder: state, role: "player", creature, isSpell: true, defenderHp: activeEnemySlot(state.combat).hp, defenderMaxHp: activeEnemySlot(state.combat).maxHp, targetIndex });
    const preMitigation = Math.round(mitigate(spellPower, spellMitigateDef) * matchup * outgoing.total);
    // dmgReduction (Enemy Ability Engine — Guarded Stance/
    // Protective Cover/Last Stand, Gate 5B.8 skills codex): a flat final
    // percentage shave off whatever damage already made it through every
    // other multiplier and the Defense subtraction above — applied last,
    // same as a shield would be, not folded into the multiplier chain.
    dmg = enemyIncomingDamage(creature, state, preMitigation, sangMit, "spell");
    if (DAMAGE_TYPES_V2) {
      dmg = Math.round(dmg * dmgTagMultiplierForAttacker(state, "player", creature, spellDType));
    }
    // Avatar of Creation (Regalia of the Eternal Forge 6pc): every spell
    // cast during its 4-round window PERMANENTLY increases Magic by +2 —
    // unlike Avatar of Chaos/Endurance's own window-scoped bonus fields,
    // this one deliberately does NOT reset when the window ends (matching
    // the source text's own "permanently," in contrast to the "for 4
    // rounds" +40% Magic buff granted alongside it).
    if (state.combat.player.avatarOfCreationTurns > 0) {
      state.combat.player.avatarOfCreationMagicStacks = (state.combat.player.avatarOfCreationMagicStacks || 0) + 2;
    }
  } else {
    const armorCrack = armorCrackAmount(state);
    const effDef = Math.max(0, effectiveEnemyDefense(state, creature) + bankedDefBonus + sureFoundationDef - armorCrack) * defIgnore.total;
    // effectivePlayerAtk (above): the same formula this line used to
    // compute inline, now shared with anything else that needs the
    // player's effective Attack (Dungeon Delve's rationless debuff).
    // Called exactly once per damage roll, same as before extraction —
    // it consumes Siege Corps' one-shot Attack charge internally.
    const atk = effectivePlayerAtk(state);
    // v0.11: shared ratio mitigation (was a flat -Defense/3 before the
    // multiplier chain) — see mitigate() near the top of this file.
    const base = mitigate(randInt(Math.max(1, atk - 2), atk + 2), effDef);
    // Echoing Arsenal (Artifact): every 5th physical/weapon-attack roll
    // (playerAttack, Ambush, Decoy, Disarm — anything landing in this
    // "else" branch) deals double damage. Its own counter, separate from
    // combat.player.actionCounter, so mixing in elemental casts doesn't throw off
    // the count of actual weapon swings.
    state.combat.player.weaponAttackCounter = (state.combat.player.weaponAttackCounter || 0) + 1;
    // dmgReduction: see the magic branch above for why this is
    // the last step, after every other multiplier.
    outgoing = calculateOutgoingMultiplier(state, "player", { state, holder: state, role: "player", creature, isSpell: false, atk, effDef, defenderHp: activeEnemySlot(state.combat).hp, defenderMaxHp: activeEnemySlot(state.combat).maxHp, targetIndex });
    dmg = enemyIncomingDamage(creature, state, base * outgoing.total, sangMit, "melee");
    // Sure Foundation (DRA-E05): this physical hit just landed (dmg is
    // always >= 1 by this point — a miss never reaches rollPlayerDamage
    // at all) — so any pending charge is now spent (whether or not this
    // creature even carries the effect, consuming is unconditional on a
    // landed physical hit), and a fresh one is banked for the creature's
    // NEXT incoming physical hit if it still carries the effect. 2e-2
    // (23 Nov): registry's own applyAndReact.onHitTaken dispatch
    // (grantSureFoundationCharge, modifiers.js) now does both halves.
    grantSureFoundationCharge(creature, "enemy", { state, holder: creature, role: "enemy" });
    // Avatar of Creation (Regalia of the Eternal Forge 6pc): every
    // successful physical attack during its window PERMANENTLY increases
    // Attack by +2 — see the spell-branch comment above for why this
    // doesn't reset with the window.
    if (state.combat.player.avatarOfCreationTurns > 0) {
      state.combat.player.avatarOfCreationAtkStacks = (state.combat.player.avatarOfCreationAtkStacks || 0) + 2;
    }
  }
  // Tempered Steel (Divine Regalia — Forgefather's Hammer): every
  // successful attack (dmg is always >= 1 by this point) permanently
  // grows its own stack for the NEXT hit, capped at 15 (+30%) — the same
  // "read the stack before this roll, grow it after" ordering Momentum/
  // Worthy Challenge use above.
  // M2 close-out (30 Nov, Tyler's own directive): dispatched by key
  // (effect:<id>:growth, modifiers.js), at this exact position -- see
  // that entry's own note for why it's a distinct key from each
  // effect's own damage-multiplier entry, and its own dedicated hook
  // (not applyAndReact.onHitDealt, a real generic fan-out a few lines
  // below).
  runHookEntry("effect:tempered_steel:growth", state, "player", { state, holder: state, role: "player" });
  state.combat.player.threadsOfConsequencePending = false;
  state.combat.enemyActedFirstThisRound = false;
  runHookEntry("effect:momentum:growth", state, "player", { state, holder: state, role: "player" });
  runHookEntry("effect:worthy_challenge:growth", state, "player", { state, holder: state, role: "player" });
  // Blessing of Fortune (Regalia of the Laughing Gale 2pc) and Avatar of
  // Chaos (6pc): both key off THIS hit having just critted (the crit
  // entry's own resolved factor, outgoing.byKey[CRIT_MODIFIER_KEY] > 1,
  // read again here since the roll above only kept the overall product)
  // to grow their own effect for the NEXT hit — the
  // same "read the stack before this roll, grow it after" ordering
  // Momentum/Worthy Challenge use, and just as silent (no line) as those.
  if ((outgoing.byKey[CRIT_MODIFIER_KEY] || 1) > 1) {
    // M2 close-out (30 Nov): dispatched by key, same shape as the
    // tempered_steel/momentum/worthy_challenge batch above -- see
    // set:Regalia of the Laughing Gale:2:growth's own note.
    runHookEntry("set:Regalia of the Laughing Gale:2:growth", state, "player", { state, holder: state, role: "player" });
    if (state.combat.player.avatarOfChaosTurns > 0) {
      const stat = ["Atk", "Def", "Magic", "Knowledge"][Math.floor(Math.random() * 4)];
      const field = "avatarOfChaos" + stat + "Bonus";
      state.combat.player[field] = Math.min(30, (state.combat.player[field] || 0) + 10);
    }
  }
  // Avatar of War / Soul Leech / Avatar of Passing: dispatched via
  // applyAndReact.onHitDealt, same order as today's own back-to-back
  // inline chain -- see those entries (js/data/modifiers.js) for the
  // exact gating/formula each preserves. Silent today (this function's
  // return is never destructured at either call site) -- discarding
  // runReactionHook's own return reproduces that silence exactly.
  // Berserker's Bloodlust (24 Dec): isCrit added here too, reusing the
  // SAME outgoing.byKey[CRIT_MODIFIER_KEY] check this function's own
  // avatarOfChaos block just above already computed -- pipeline.js's
  // byte-identical sibling call site carries the same field.
  runReactionHook("applyAndReact.onHitDealt", state, "player", { state, holder: state, role: "player", edmg: dmg, isCrit: (outgoing.byKey[CRIT_MODIFIER_KEY] || 1) > 1 });
  // Enemy Ability Engine (data/enemyabilities.js): flat damage reduction
  // (Thick Hide-style) and on-hit reflect (Barbed Hide/Quills-style)
  // passives, read off the target creature's own `passives` array. Silent
  // like Soul Leech/Avatar of War/Passing above — this function only
  // returns a number, no message line to attach to.
  if (state.combat && creature.passives && creature.passives.length) {
    // Formation spec v0.1 step 2: the melee-reaction family (Barbed
    // Hide/Quills/Crystal Hide's reflect/Powdered Wings/Residual
    // Memory) never triggers off a spell -- a Mage/Bruise's own
    // Riposte uses this exact branch (see pipeline.js's byte-identical
    // sibling, rollPlayerDamageCoreForPipeline, for the full note).
    // applyEnemyFlatDamageReduction is passive armor, unaffected.
    dmg = applyEnemyIncomingPassives(state, creature, dmg, { physical: !isSpell, abilityKey: null });
    if (!isSpell) applyEnemyOnHitTakenPassives(state, creature, dmg);
  }
  if (state.combat) activeEnemySlot(state.combat).hitsTakenFromPlayer = (activeEnemySlot(state.combat).hitsTakenFromPlayer || 0) + 1;
  // Juggernaut's Mountain's Weight (24 Dec): see calculateDamage.
  // outgoingFlatBonus's own header (modifiers.js) for why this is a
  // flat add outside every %-multiplier chain, dispatched last (after
  // enemy flat reduction/on-hit-taken passives above) so a flat bonus
  // from max Health isn't itself shaved down by the target's own flat
  // armor reduction -- matching Mountain's Weight's own doc text
  // ("add ... as bonus damage," not "before mitigation").
  dmg += sumNumeric(runHook("calculateDamage.outgoingFlatBonus", state, "player", { state, holder: state, role: "player", creature, dmg }));
  return dmg;
}

function applyEnemyFlatDamageReduction(dmg, creature) {
  let mult = 1;
  for (const id of creature.passives) {
    const ability = getEnemyAbility(id);
    if (!ability || ability.trigger !== "flatDamageReduction") continue;
    const v = runHookEntryValue(`passive:${id}`, creature, "enemy", { holder: creature, role: "enemy" });
    if (typeof v === "number") mult *= v;
  }
  let result = mult === 1 ? dmg : Math.max(0, Math.round(dmg * mult));
  // Perfect Fleshcraft (2d increment 3, Tyler 19 Nov): dispatched through
  // the registry's calculateDamage.cap hook now (modifiers.js's
  // applyDamageCap), same hook Unyielding Wall uses -- "a damage-value
  // cap, not a percentage, applied after the reductions and the tags,
  // outside the buckets." enemyDamageCapPctMaxHp (below) is the unchanged
  // math, extracted so the registry's own behavior can wrap it verbatim.
  result = applyDamageCap(creature, "enemy", { holder: creature, role: "enemy", edmg: result });
  return result;
}

// Perfect Fleshcraft (Grand Voran-Daun): no single hit can exceed a
// fixed fraction of this creature's own max Health, regardless of how
// hard it landed. `creature.hp` is the species template's max — the
// live remaining Health lives on the per-fight enemy record instead.
// Extracted verbatim from applyEnemyFlatDamageReduction's own former
// inline loop (2d increment 3) so modifiers.js's "perfectFleshcraftCap"
// behavior can wrap it, same as every other migrated entry.
function enemyDamageCapPctMaxHp(creature, dmg) {
  let result = dmg;
  for (const id of creature.passives) {
    const ability = getEnemyAbility(id);
    if (ability && ability.trigger === "damageCapPctMaxHp") {
      const cap = Math.round((creature.hp || 0) * ability.pct);
      if (cap > 0) result = Math.min(result, cap);
    }
  }
  return result;
}

// Step 1f-iii §4: "on-hit-taken triggers... become reactions with those
// triggers." Already satisfied by this function's own shape, unchanged
// here: it never names a specific ability, only ever dispatches by its
// declared trigger === "onHitTaken" plus its own declared fields
// (reflectPctOfAtk, inflictStatusOnAttacker, counterChance/counterPctOfAtk)
// read generically off each entry in creature.passives.
function applyEnemyOnHitTakenPassives(state, creature, dmgDealt) {
  if (dmgDealt <= 0) return;
  for (const id of creature.passives) {
    const ability = getEnemyAbility(id);
    if (!ability || ability.trigger !== "onHitTaken") continue;
    runHookEntry(`passive:${id}`, creature, "enemy", { state, creature, holder: creature, role: "enemy" });
  }
}

// Picks which element flavors this particular hit — alternates between
// primary/secondary once a second element is unlocked at level 15.
// Player Abilities Engine Build List item 4 (23 Dec): the Mage/Bruise
// trees' own active element ("never random") is a DIFFERENT, separate
// mechanism -- state.activeElement, switched by switchActiveElement below.
// This function stays exactly as it was: nothing live calls activeElement
// yet (no tree ability exists to), so the 9 old signature abilities'
// basic-attack flavoring is untouched by this item.
function pickElement(state) {
  // tree.attunementAtTier (Offerendi, then Necromancer) overwrites
  // state.primaryElement with an attunement-only value (divine/
  // necrotic) that has no ELEMENTS entry -- "the active element is
  // unchanged" (that mechanism's own doc language) means a basic
  // attack's own random element pick should keep drawing from the
  // REAL element underneath, stashed at state.flags.attunementOverride.
  // originalElement for exactly this kind of read (abilitytrees.js
  // also uses it to restore on respec). Without this, a basic attack
  // from a tier-3+ Offerendi/Necromancer character crashed the instant
  // this function's own random pick landed on primaryElement.
  const primary = (state.flags.attunementOverride && state.flags.attunementOverride.originalElement) || state.primaryElement;
  const known = [primary, state.secondaryElement, state.tertiaryElement].filter(Boolean);
  if (known.length <= 1) return primary;
  return known[Math.floor(Math.random() * known.length)];
}

// Player Abilities Engine Build List item 4: a free action that doesn't
// call beginTurn (no cooldown decrement, no turnTaken write) and costs
// nothing -- at most once per round, per the tree-rules handoff's closing
// note ("the switch is a free action, once per turn"). The once-per-round
// gate compares against the round the NEXT real action will land in
// (combat.player.actionCounter + 1, since beginTurn increments
// actionCounter when that action actually resolves) rather than a boolean
// that would need a separate per-round reset -- self-resetting, and it
// doubles as the exact signal a future Patchwork Casting reads ("did the
// player switch for THIS cast?": lastElementSwitchRound === actionCounter,
// checked from inside the action that just incremented it). Outside combat
// there's no "round" to gate on, so switching there is always free.
function switchActiveElement(state, elementId) {
  const def = ELEMENTS[elementId];
  if (!def) return { ok: false, lines: [`There's no such element.`] };
  // Bug fix (2 Jan 2027), Bug 110: Offerendi/Necromancer's own
  // tree.attunementAtTier swap overwrites primaryElement with a
  // non-castable attunement key (divine/necrotic), stashing the real
  // starting element at state.flags.attunementOverride.originalElement
  // -- useElementAbility's own gate (Bug 69) already knows about this
  // stash; this one never did, so switching back to the original
  // element once it was no longer the literal primaryElement always
  // refused with "You haven't opened yourself to <it>," even though
  // the player could still CAST that element's own signature ability.
  const originalElement = state.flags.attunementOverride && state.flags.attunementOverride.originalElement;
  const known = [state.primaryElement, state.secondaryElement, state.tertiaryElement, originalElement].filter(Boolean);
  if (!known.includes(elementId)) return { ok: false, lines: [`You haven't opened yourself to ${def.name}.`] };
  if (elementId === state.activeElement) return { ok: false, lines: [`${def.name} is already your active element.`] };
  const combat = state.combat;
  if (combat) {
    const nextRound = combat.player.actionCounter + 1;
    if (combat.player.lastElementSwitchRound === nextRound) return { ok: false, lines: [`You've already changed your active element this turn.`] };
    combat.player.lastElementSwitchRound = nextRound;
  }
  state.activeElement = elementId;
  return { ok: true, lines: [`Your active element shifts to ${def.name}.`] };
}

// Player Abilities Engine Build List item 4: "element riders... reuse the
// existing per-element on-hit hooks (fireOnHit, frostOnHit and so on)"
// (Mage Ability Trees doc, Evocation's own header). Resolves state's
// CURRENT active element to its PIPELINE_HOOKS entry name -- the same
// `<element>OnHit` naming ELEMENT_ABILITIES' own static elementOnHit
// fields already use, just looked up dynamically instead of baked into
// one fixed ability.
// Mage class trees (23 Dec), Evocation: earth now HAS a real rider
// (Crushed, earthOnHit below) -- the doc's own table moves Stoneskin's
// OLD self-buff out to Warding, but Earth's rider slot itself is real
// (the Evocation doc's own header: "every spell... carries that
// element's rider"), so the old "earth has no onHit hook" exemption is
// gone. Nothing called this AT ALL until Evocation (the first tree to
// mark an active "applies rider"); the 9 old signature abilities keep
// using their own static action.elementOnHit, untouched.
function activeElementOnHitHookName(state) {
  const el = state.activeElement;
  return el ? `${el}OnHit` : null;
}

// Mage class trees (23 Dec), Evocation's Deepened Element (rank 1, "your
// riders last 1 round longer" -- a PASSIVE bonus to every rider-applying
// hit, regardless of which active cast it) and Elemental Apex (a
// PER-ACTION "at double duration" multiplier) both touch rider duration,
// from two different places (a learned node vs. the casting action's own
// declared field) -- centralized here once so every xOnHit hook below
// computes its own real duration the same way, instead of each hook
// re-deriving the same (base + bonus) * multiplier arithmetic. Additive
// bonus first, multiplier after (doubling 3 rounds-with-Deepened-Element
// gives 4, not 3 doubled-then-+1) -- the doc's own "at double duration"
// phrasing reads as doubling the WHOLE effective rider, consistent with
// Elemental Apex being the stronger, later effect layered on top of
// whatever the passive already grants. Math.round guards a future
// non-integer multiplier; every value in use today is already an integer
// either way.
function resolveRiderDuration(state, action, baseTurns) {
  const bonus = (state.learnedNodes && state.learnedNodes.deepened_element > 0) ? 1 : 0;
  const mult = (action && action.riderDurationMultiplier) || 1;
  return Math.round((baseTurns + bonus) * mult);
}

// Invokes activeElementOnHitHookName's hook with the same ctx shape the
// pipeline's own PIPELINE_HOOKS[action.elementOnHit] call already uses
// (pipeline.js, action resolution) -- the ready-to-call primitive a tree
// ability marked "applies rider" dispatches to (pipeline.js's own
// action.appliesRiderChance check, Evocation's first real caller).
function applyActiveElementRider(ctx) {
  const hookName = activeElementOnHitHookName(ctx.state);
  if (!hookName || !PIPELINE_HOOKS[hookName]) return { lines: [] };
  return PIPELINE_HOOKS[hookName](ctx);
}

// Opening Reach: the FIRST normal physical attack of the fight hits
// harder. The flag is consumed by the first qualifying attack regardless
// of whether the effect is equipped (it's a fact about the fight, not the
// gear) — Ambush/Blink/elemental abilities never call this, so an opening
// Ambush doesn't burn the bonus before a later normal attack gets it.
// 2d close-out (19 Nov): both this function and applyOpeningReachForActor
// below now delegate to the registry's own always:opening_reach entry
// (calculateLateOutgoingMultiplier, js/data/modifiers.js) -- one entry,
// unifying what used to be two separate implementations here, same
// precedent as Executioner's own Amendment 1 gap close. `holders`
// already covers player/ally/enemy (exactly what these two functions'
// own callers already reached), so this is not a widening.
// Bug fix (2 Jan 2027), Bug 41: calculateLateOutgoingMultiplier's own
// modifiersForHook call re-evaluates EVERY "calculateDamage.outgoing"
// entry's `when` for the player, not just entries in this function's
// own "openingReach" group (the group filter only narrows the RESULT,
// after every when() has already run) -- so Hunt Master's Pack
// Instinct (`when: aliveAllies(ctx.state)...`) and Kill Zone
// (`when: ctx.state.combat...`) both need a real ctx.state here, same
// as every other player-role call of this function (Riposte/Countercut/
// Set the Spear in actions.js; the ambush/borrowedSeconds groups in
// pipeline.js). Without it, learning either node turned any hit that
// reaches this point into a crash (ctx.state undefined) -- the ctx's
// own `holder` field is this exact state for player role already, but
// nothing here was named `state`, which is the only name either node's
// own `when` reads.
function applyOpeningReach(state, dmg) {
  return calculateLateOutgoingMultiplier(state, "player", { holder: state, role: "player", state, edmg: dmg }, "openingReach").edmg;
}

// Generalized Opening Reach, for an enemy or ally attacker -- see
// applyOpeningReach's own note above.
function applyOpeningReachForActor(actor, dmg, role) {
  return calculateLateOutgoingMultiplier(actor, role, { holder: actor, role, edmg: dmg }, "openingReach").edmg;
}

// Deep Cut (Bleed) and Hamstring both roll off any successful physical
// hit — shared by playerAttack, Decoy, Ambush, and Disarm's normal-hit
// component (not elemental abilities, which aren't physical attacks).
// deepCutChance (data/sets.js) resolves Bonecaller's higher proc chance.
function applyPhysicalOnHitEffects(state, creature) {
  const lines = [];
  // M1 close-out (30 Nov, item 2): both dispatched by key, at this
  // exact position -- deep_cut's own Math.random() roll must stay
  // right here in the call sequence (see effect:deep_cut's own note,
  // modifiers.js). Replaces the old inline sourceActiveOn checks.
  lines.push(...runHookEntry("effect:deep_cut", state, "player", { state, holder: state, role: "player", creature }));
  lines.push(...runHookEntry("effect:hamstring", state, "player", { state, holder: state, role: "player", creature }));
  lines.push(...checkCounteringGuard(state, creature));
  lines.push(...checkEnemyLowHealthTriggers(state, creature));
  return lines;
}

// H06 Countering Guard (Security and Enforcement/Sahrimor Military
// codices, Gate 5B.8): "an explicit out-of-turn reaction dealing 40%
// Attack damage. Maximum once per round; cannot trigger recursively."
// Checked at the same chokepoint as checkEnemyLowHealthTriggers, right
// after the player's own hit against the active creature lands and it
// survives — a genuine extra action outside the creature's normal
// initiative slot (the other deliberate exception to "every combatant
// acts exactly once a round," alongside flurry's guaranteed extra swing;
// flurry is keyed off Speed, this is keyed off being hit). Reuses
// resolveEnemyAttackOnPlayer for the actual attack roll/damage/mitigation —
// the same Accuracy-vs-Agility check, Guardian Spirit/evasion/Timeless
// Guard interactions, and "uses <name> on you" flavor line any other
// named attack already gets — passing a minimal synthetic abilityCtx
// shaped just like resolveEnemyActiveAbility's own return value.
// counterGuardUsedThisRound (reset in resolveSpeedInitiative alongside
// actedEarlyThisRound) caps this at once per creature per round; "cannot
// trigger recursively" holds by construction, since this counter-attack
// is resolved directly here, never routed back through the player's own
// on-hit pipeline that could re-enter this same check.
function checkCounteringGuard(state, creature) {
  const combat = state.combat;
  const enemy = combat.enemies[combat.activeIndex];
  if (!enemy || !enemy.alive || enemy.hp <= 0 || enemy.counterGuardUsedThisRound) return [];
  const pid = (creature.passives || []).find((id) => {
    const p = getEnemyAbility(id);
    return p && p.trigger === "counterOnHit";
  });
  if (!pid) return [];
  const data = runHookEntryValue(`passive:${pid}`, creature, "enemy", { holder: creature, role: "enemy" });
  if (!data) return [];
  enemy.counterGuardUsedThisRound = true;
  const result = resolveEnemyAttackOnPlayer(state, creature, 2, 0, data);
  return [`${withThe(creature.name, true)} reacts with a counter —`, ...result.lines];
}

// Enemy-side counterpart to the player's own lowHealthTriggerChecks — runs
// right after a hit against the active creature lands and it survives,
// checking its own "survivedBelowPct" passives (Veteran Discipline/
// Resolute Command/Last Stand, Gate 5B.8 skills codex) against its current
// Health fraction. Distinct from tickEnemyPassives' round-tick
// "healthBelowPct" trigger (checked once at the top of the NEXT round, and
// a PERMANENT buff via applyPermanentSelfBuff) — this fires immediately,
// the same round the hit landed, and grants an ordinary timed selfBuff/
// packAuraBuff that expires and reverses like any other. Called from
// applyPhysicalOnHitEffects (playerAttack/Decoy/Ambush/Disarm) and
// directly from useElementAbility, after its damage switch — the only two
// places a hit against the active creature can land.
// Step 1f-iii §4: "low-health... triggers... become reactions with those
// triggers." Already satisfied by this function's own shape, unchanged
// here: it never names a specific passive, only ever dispatches by its
// declared trigger === "survivedBelowPct" plus its own declared fields
// (pct, oncePerCombat, selfBuff, packAuraBuff) read generically off each
// entry in creature.passives — the same shape lowHealthTriggerChecks
// (combat.js, LOW_HEALTH_REACTIONS table) now also uses on the player side.
function checkEnemyLowHealthTriggers(state, creature) {
  const combat = state.combat;
  const enemy = combat.enemies[combat.activeIndex];
  if (!enemy || !enemy.alive || enemy.hp <= 0) return [];
  const lines = [];
  for (const pid of creature.passives || []) {
    const p = getEnemyAbility(pid);
    if (!p || p.trigger !== "survivedBelowPct") continue;
    if (p.oncePerCombat && enemy.passiveOnceFlags[pid]) continue;
    if (enemy.hp > enemy.maxHp * p.pct) continue;
    if (p.oncePerCombat) enemy.passiveOnceFlags[pid] = true;
    runHookEntry(`passive:${pid}`, creature, "enemy", { state, holder: creature, role: "enemy", enemySlot: enemy, creature, combat });
    lines.push(`${withThe(creature.name, true)} grits through the pain — ${p.name} takes hold.`);
  }
  return lines;
}

// activeElement must be the SAME value already passed to rollPlayerDamage
// for this hit — computing it independently here risked picking a different
// element for the flavor text than the one the damage roll (and any
// matchup multiplier) was actually based on.
function attackFlavorLine(state, creature, dmg, activeElement) {
  if (state.flags.isMage && state.primaryElement) {
    const el = ELEMENTS[activeElement || pickElement(state)];
    return `${el.verb(withThe(creature.name, false))} for ${dmg} damage.`;
  }
  return `You strike ${withThe(creature.name, false)} for ${dmg} damage.`;
}

// Heartwood Vitality (Heartwood 6pc): every third combat action the
// player takes, heal 2% max Health. Counts any action that reaches
// beginTurn (i.e. actually executes), not rejected/invalid attempts.
function applyHeartwoodVitality(state) {
  const combat = state.combat;
  // combat.player.actionCounter: an UNCONDITIONAL shared counter, read by
  // several other effects too (Work Refines, Lasting Foundation, Patient
  // Current, Blessing of Valor, Hunter's Instinct, Temporal Echo, ...) --
  // stays inline here, never owned by set:Heartwood:6's own registry
  // entry, per Tyler's own established ruling on the identical
  // spellCastCounter/Seedbearer conflict.
  combat.player.actionCounter += 1;
  return runHookEntry("set:Heartwood:6", state, "player", { state, holder: state, role: "player" });
}

// Speed (state.speed, data/races.js/classes.js/bestiary.js/enemymages.js
// `spd`; an ally's own `speed` field — engine/state.js's recalcAllyStats):
// how quickly a combatant acts in combat. Every alive combatant — the
// player, every alive ally, every alive non-friendly enemy — gets exactly
// one slot in a single round-wide order, fastest first; ties favor the
// player/allies over enemies (the same default this engine has always
// used, back when it only ever compared the player to one enemy).
//
// `actsFirst` outranks Speed entirely when set, breaking ties among
// several actsFirst entries by Speed same as normal — a generic hook
// (creature.actsFirst for an enemy, ally.actsFirst for an ally) that
// nothing currently grants, ready for a future passive/effect to flip.
// Unhurried Step (Divine Regalia — Sandals of the Unbroken Path) grants
// the PLAYER this same actsFirst status unconditionally — "Enemy Haste,
// Speed, or Turn-order manipulation has no effect on you."
function effectiveAllySpeed(ally) {
  // allyStatusStatTotal/allyStatusStatPctTotal: Slowed/Stagger/Pinned/...
  // lowering this ally's own Speed, same flat-then-pct shape
  // effectivePlayerSpeedForInitiative already uses for the player.
  const base = (ally.speed || 0) + allyBuffStatTotal(ally, "spd") + allyStatusStatTotal(ally, "spd");
  return Math.max(0, Math.round(base * (1 + allyStatusStatPctTotal(ally, "spdPct"))));
}
function buildInitiativeOrder(state) {
  const combat = state.combat;
  const entries = [];
  // Phase 4 4a §1: "[a fading ally] doesn't act. It's skipped in
  // initiative, like a dead ally is today." -- standingAllies, not
  // aliveAllies.
  // Bug fix (2 Jan 2027), Bug 97: standingAllies (below) includes a
  // summon (state.party entries carry a.summon true, engine/summons.js),
  // but a summon's own turn is NOT speed-based -- it already gets one,
  // unconditionally, right after its owner's action, via summons.js's
  // own resolveSummonActions (playerAttack, pipeline.js; see that call
  // site's own "a summon's timing is NOT speed-based" comment). Without
  // this exclusion, a summon also got a SECOND, independent turn here
  // every round a speed-ordered ally action actually ran (resolveSpeedInitiative's
  // own early-actor pass, or resolveRemainingInitiativeActions' own
  // main pass right after resolveSummonActions) -- a real live summon
  // attacking twice for every one player basic attack.
  for (const ally of standingAllies(state)) {
    if (ally.summon) continue;
    entries.push({ kind: "ally", ref: ally, group: 0, speed: effectiveAllySpeed(ally), actsFirst: !!ally.actsFirst });
  }
  // M2 close-out (30 Nov): `state` genuinely means the whole combat
  // state in this function (it also builds the ally/enemy entries) --
  // renaming the SIGNATURE to "holder" would be wrong here. `playerHolder`
  // is the same object, named for what this one call actually needs.
  const playerHolder = state;
  // Slipstream's First Move (24 Dec): "you always act first in the
  // first round" -- doesn't fit hasModifier's own presence-only
  // contract (it's conditional on being round 1, not just on the node
  // being learned), so read directly here, the same "bare passive read
  // outside the generic dispatch" convention this engagement already
  // uses for mechanics with no matching generic shape. actionCounter
  // === 1 is the established "this is the player's first action this
  // fight" idiom (combat.js's own calculateStatBonus-adjacent callers,
  // e.g. Heartwood Vitality) -- true for exactly round 1, since
  // beginTurn increments it once per player action before this ever
  // runs. Rank 2's own "+10% damage that round" is a separate
  // calculateDamage.outgoing entry (modifiers.js) reading the same
  // condition independently.
  const firstMoveActsFirst = (state.learnedNodes.first_move || 0) > 0 && state.combat.player.actionCounter === 1;
  entries.push({ kind: "player", group: 0, speed: effectivePlayerSpeedForInitiative(state), actsFirst: hasModifier(playerHolder, "player", "effect:unhurried_step") || firstMoveActsFirst });
  combat.enemies.forEach((e, i) => {
    if (!e.alive || !e.creatureObj || e.creatureObj.friendly) return;
    entries.push({ kind: "enemy", ref: e, index: i, group: 1, speed: effectiveEnemySpeed(e), actsFirst: !!e.creatureObj.actsFirst });
  });
  entries.sort((a, b) => {
    if (a.actsFirst !== b.actsFirst) return a.actsFirst ? -1 : 1;
    if (b.speed !== a.speed) return b.speed - a.speed;
    return a.group - b.group;
  });
  return entries;
}

// Resolves this round's turn order for whoever's initiative slot
// (buildInitiativeOrder, above) comes BEFORE the player's own — anyone,
// ally or enemy, fast enough to act before the player's chosen action
// gets a chance to resolve. Called once at the very top of every player
// action function, immediately after beginTurn(). Its counterpart,
// resolveRemainingInitiativeActions (below), resolves everyone whose slot
// comes after — together the two cover the whole round exactly once per
// combatant (a `flurry` creature's own deliberate extra swing aside — see
// resolveEnemyActionWithFlurry).
//
// Reuses resolveEnemyAttackOnPlayer for the actual damage/mitigation math
// (defined further below, but plain function declarations are hoisted) —
// using its default spread and no bonus Defense, since none of the
// action-specific defensive bonuses (Brace, Guarded Strike, ...) exist yet
// at this point in the round. That also means every "the enemy's first
// attack this fight" gate (Guardian Spirit, Guided Footsteps, Timeless
// Guard, Reinforced, ...) applies here exactly as it would to a later hit,
// since an early strike genuinely can be that first attack.
//
// combat.enemyActedFirstThisRound is left set for the rest of this action
// to read — Stone's Patience (Divine Regalia — Foundation's Hammer) keys
// directly off it in rollPlayerDamage.
// creature (the caller's captured active target) is only used as the
// legacy single-enemy early-return guard below — the real work walks the
// whole initiative order, so a pack of 3 faster wolves each get their own
// early strike, fastest first, not just the active one.
function resolveSpeedInitiative(state, creature) {
  const combat = state.combat;
  // Riftwalker's Unbound Step (24 Dec capstone): "this round, act
  // twice." This function is the engine's one real round-boundary --
  // every per-round reset below plus the whole enemy/ally turn loop --
  // called as the LAST step of every player-action resolver
  // (state.combat.turnTaken = true; ...resolveSpeedInitiative(...),
  // this file, ~10 call sites). Short-circuiting it ENTIRELY for the
  // first of Unbound Step's two actions means none of that runs yet --
  // the round genuinely hasn't ended -- so the player is simply
  // prompted for a second action, and THAT action's own call reaches
  // this function normally, consuming nothing stale (every per-round
  // flag this function would have reset moved zero ticks, exactly as
  // if the first action had never called this at all). One-shot,
  // cleared the instant it's read.
  if (combat && combat.player.unboundStepPendingExtraAction) {
    combat.player.unboundStepPendingExtraAction = false;
    return [];
  }
  combat.enemyActedFirstThisRound = false;
  // Onslaught's Press the Gap (23 Dec): per-enemy-slot "an ally hit
  // this target this round" counter, reset alongside every other
  // per-round-per-enemy flag here.
  combat.enemies.forEach((e) => { e.actedEarlyThisRound = false; e.counterGuardUsedThisRound = false; e.creatureObj.riposteUsedThisRound = false; e.alliesHitCountThisRound = 0; });
  aliveAllies(state).forEach((a) => { a.actedEarlyThisRound = false; a.riposteUsedThisRound = false; });
  // Bulwark's Interpose (23 Dec): "once per round" -- reset here, same
  // per-round cadence as riposteUsedThisRound just above.
  combat.player.interposeUsedThisRound = false;
  // Kar'Mhal's Rite's Bloodied Resolve (23 Dec): same per-round cadence.
  combat.player.bloodiedResolveUsedThisRound = false;
  // Skirmisher's Countercut (23 Dec): same per-round cadence -- "once
  // per round" (Untouchable's own window bypasses this flag entirely,
  // see maybeRiposte's own header).
  combat.player.countercutUsedThisRound = false;
  // Marksman's Patient Draw (23 Dec): the round that's ENDING (not the
  // one about to start) gets judged here, before tookDamageThisRound is
  // reset for the new round -- same read-then-reset order as every
  // other per-round flag on this object.
  if (state.learnedNodes && state.learnedNodes.patient_draw && !combat.player.tookDamageThisRound) {
    gainCounter(combat.player, "patientDrawStacks", 1, 3);
  }
  combat.player.tookDamageThisRound = false;
  if (!creature || creature.friendly) return [];
  const lines = [];
  const order = buildInitiativeOrder(state);
  const playerPos = order.findIndex((entry) => entry.kind === "player");
  for (let pos = 0; pos < playerPos; pos++) {
    // combatOngoing: an early strike from an earlier entry in this same
    // loop can be lethal, triggering the dungeon rescue (which heals the
    // player back up and ends combat outright) or a kill that empties the
    // enemy roster — without this check, the loop would keep handing out
    // free actions a resolved fight can't answer. A player knocked down
    // (not dead — see resolvePlayerDefeatOrDowned) doesn't stop the loop;
    // their allies and the enemy keep right on going without them.
    if (!combatOngoing(state)) break;
    const entry = order[pos];
    if (entry.kind === "ally") {
      if (!entry.ref.alive) continue;
      entry.ref.actedEarlyThisRound = true;
      lines.push(...resolveOneAllyAction(state, entry.ref));
      continue;
    }
    // Formation/Ambush spec v0.2, step 6: the party's own surprise
    // round -- the enemy side is surprised and does nothing, for
    // exactly this one round (combat.partySurpriseRoundPending,
    // cleared at the end of resolveRemainingInitiativeActions below).
    // Unreachable in live play today (ambush.detectChance is always
    // 0), but the check costs nothing on every other fight.
    if (combat.partySurpriseRoundPending) continue;
    const e = combat.enemies[entry.index];
    if (!e.alive) continue;
    combat.enemyActedFirstThisRound = true;
    e.actedEarlyThisRound = true;
    const prevActive = combat.activeIndex;
    combat.activeIndex = entry.index;
    const result = resolveEnemyActionWithFlurry(state, e.creatureObj, 2, 0);
    combat.activeIndex = prevActive;
    lines.push(`${withThe(e.creatureObj.name, true)} is faster than you and acts first this round!`, ...result.lines);
  }
  return lines;
}

// One ally's single action for the round — the same stance/kit dispatch
// that used to run for the whole party as a block (the old
// resolveAllyActions) — factored out so each ally takes their own slot in
// the Speed-ordered round instead of every ally always acting together,
// unconditional of Speed, before anyone else.
// Injury System v0.2 §3: an ally rallies the player — spends the item,
// gets the player up at ceil(injured maxHealth * effect.pct) (the
// spec's own default, 0.25), and clears playerDowned. The rally item is
// consumed from state.inventory (the PLAYER's own pack, shared loot —
// not the ally's own equipment), since v1 ships no ally-held item slot
// for this. `state.maxHealth` is already the fatigue/injury-adjusted
// value here (recomputeStats applies both in the same step, well before
// combat), so this needs no separate injury lookup of its own.
function applyRallyItemOnPlayer(state, ally, item) {
  const idx = state.inventory.indexOf(item);
  if (idx >= 0) state.inventory.splice(idx, 1);
  const def = getItemDef(item);
  const pct = (def && def.useEffect && def.useEffect.pct) || 0.25;
  state.playerDowned = false;
  state.health = Math.max(1, Math.ceil(state.maxHealth * pct));
  return [`${ally.name} breaks off to kneel at your side, breaking ${item} under your nose — the world snaps back into focus and you're back on your feet at ${state.health} Health.`];
}

// Phase 4 4a §1's own ally-side rally rule, same shape as
// applyRallyItemOnPlayer just above: spends a shared-pack rallyFromDowned
// item, gets the fading ally up at ceil(maxHealth * effect.pct), and
// clears fading -- "keeps its current Resolve for the rest of the
// fight" (not reset to FADING_RESOLVE's full value), since Resolve is a
// per-fight pool, not a per-Fading-episode one. `rescuerName` is a
// string, not an ally object -- the player rallying an ally (rallyAlly,
// below) has no ally record of their own to read a .name off of.
function applyRallyItemOnAlly(state, rescuerName, target, item) {
  const idx = state.inventory.indexOf(item);
  if (idx >= 0) state.inventory.splice(idx, 1);
  const def = getItemDef(item);
  const pct = (def && def.useEffect && def.useEffect.pct) || 0.25;
  target.fading = false;
  target.fadeDamageType = null;
  target.health = Math.max(1, Math.ceil(target.maxHealth * pct));
  // rescuerName is "You" for the player's own rally command (rallyAlly,
  // below) and an ally's name for the ally-AI rally path above --
  // conjugation has to follow which one it is ("You break" vs "<Name>
  // breaks").
  const verb = rescuerName === "You" ? "break" : "breaks";
  return [`${rescuerName} ${verb} off to kneel at ${target.name}'s side, breaking ${item} under their nose — ${target.name} is back on their feet at ${target.health} Health (${target.resolve} Resolve left).`];
}

function resolveOneAllyAction(state, ally) {
  // Bug fix (2 Jan 2027), Bug 64: state.combat.player.wasConcealedThisAttack
  // is only ever CLEARED by Grim Harvest's own onKill hook
  // (grimHarvestOnKill, modifiers.js), which only runs on an actual
  // kill -- so a Concealed player attack that didn't kill left the flag
  // true indefinitely, and resolveKill's own applyAndReact.onKill
  // dispatch (always holder: state, i.e. the player, for EVERY kill in
  // the game) let an ally's own later kill right here wrongly inherit
  // the stale "it was a Concealed hit" reward. An ally's turn is never
  // "the player's own Concealed attack" -- cleared at the very top of
  // every ally's turn, before anything this function can do might
  // dispatch a kill, same convention the three free-strike entry
  // points (resolveRiposteCounterPlayer etc., pipeline.js) now use.
  // Guarded on state.combat.player existing -- a few tests (e.g.
  // injury_ledger.js's INJ-14, injury_items_ledger.js) call this
  // function against a deliberately minimal combat stub (just
  // { downs: [] }, to exercise the rally-item branch right below in
  // isolation) that never had a .player sub-object to begin with.
  if (state.combat.player) state.combat.player.wasConcealedThisAttack = false;
  // Injury System v0.2 §3: once the player is downed, the FIRST ally to
  // act each round checks the PLAYER's own inventory (not the ally's)
  // for a rally item (useEffect.type "rallyFromDowned" — v1 ships
  // exactly one, the spec's own placeholder "smelling salts") and spends
  // their WHOLE action on it instead of their normal turn. Checked before
  // the Companion Ability Engine dispatch below, so it preempts even a
  // kit-bearing ally's (Hadrian's) own turn. Because this function runs
  // once per living ally per round, in initiative order, whichever
  // ally's call clears state.playerDowned first makes every LATER ally
  // this same round simply fall through to its own normal action below
  // — "the first ally to act" falls out for free, no extra bookkeeping.
  // No rally item in the player's pack: allies fight on as normal (D10 —
  // nothing brings a downed player back without one).
  // Phase 4 4a §1: "The player has priority: if the player is downed,
  // allies rally the player first, as today" — checked ahead of the
  // ally-rallies-ally branch below for exactly that reason.
  if (state.playerDowned) {
    const rallyItem = state.inventory.find((i) => {
      const d = getItemDef(i);
      return d && d.useEffect && d.useEffect.type === "rallyFromDowned";
    });
    if (rallyItem) return applyRallyItemOnPlayer(state, ally, rallyItem);
  } else {
    // Phase 4 4a §1: "when the player is standing and an ally is fading,
    // the first ally to act each round with a rally item available
    // rallies the fading ally" — same "first to act, in initiative
    // order" shape as the player-rally branch above, just gated on the
    // player NOT being down instead. Picks the first fading ally found
    // in party order when more than one is fading (no priority rule
    // beyond that is specified); standingAllies already excludes this
    // ally itself from ever being the target of its own rally.
    const fadingAlly = (state.party || []).find((a) => a.fading);
    if (fadingAlly) {
      const rallyItem = state.inventory.find((i) => {
        const d = getItemDef(i);
        return d && d.useEffect && d.useEffect.type === "rallyFromDowned";
      });
      if (rallyItem) return applyRallyItemOnAlly(state, ally.name, fadingAlly, rallyItem);
    }
  }
  // Companion Ability Engine (engine/companion.js): an ally whose
  // ALLY_DEFS entry carries an abilityKit (Hadrian) runs its own real
  // kit instead of the generic 3-stance dispatch below — everyone else
  // (Kessa) is entirely unaffected.
  const def = ALLY_DEFS[ally.defId];
  if (def && def.abilityKit) return resolveCompanionAction(state, ally);
  if (ally.stance === "defensive") return allyDefensiveAction(state, ally);
  if (ally.stance === "support") return allySupportAction(state, ally);
  return allyAggressiveAction(state, ally);
}

// Shared by both resolveSpeedInitiative and
// resolveRemainingInitiativeActions: one enemy's whole action for the
// round — try an Active ability first
// (Enemy Ability Engine), and if it's an AoE one, resolve it against the
// player AND every alive ally instead of the usual single pickEnemyAttackTarget
// roll (an AoE active always hits the whole party, not a coin-flip subset
// of it). Otherwise falls straight through to the existing single-target
// player-or-ally roll, exactly as before this engine existed.
function resolveEnemyAction(state, creatureObj, atkSpread, extraDef) {
  // Any creature with phase data (BOSS_KITS, js/data/bosskits.js) goes
  // through the generic boss engine instead of the shared random-
  // eligible-pick system below (resolveEnemyActiveAbility) -- by DATA,
  // not by id (Phase 3 3b, B4): no `bossKit === "dregnar_ashvein"` check
  // anywhere in this file any more. The bespoke, pre-3b state machine
  // this replaced (resolveDregnarAction) is deleted (Step 3d); its own
  // per-turn output, for every tools/tests/phase3_boss_kit_parity.js
  // scenario, is preserved in tools/tests/fixtures/
  // dregnar_golden_turns.json, which that file now compares
  // resolveBossTurn against instead of a live call.
  if (creatureObj.bossKit && BOSS_KITS[creatureObj.bossKit]) return resolveBossTurn(state, creatureObj, BOSS_KITS[creatureObj.bossKit], atkSpread, extraDef);
  // Stun, listed change D1 (Tyler, 9 Nov): consumed per ACTION SLOT,
  // before an ability/summon/target is ever chosen — a stunned enemy's
  // whole action is skipped, whatever it would have attacked. This used
  // to be checked only deep inside the player-targeted branch of pipeline
  // chooseAction (js/engine/pipeline.js), so a stunned enemy that happened
  // to roll an ally as its target, or that used an active ability or a
  // summon, acted anyway and kept the charge until it eventually targeted
  // the player. Moved up here, matching the per-action-slot stun check
  // resolveBossTurn (below) now shares with every other boss kit's own
  // slots -- Dregnar's own bespoke resolver already did this correctly
  // before it was deleted (Step 3d). Looked up by creatureObj rather than
  // combat.activeIndex for the same reason findEnemyCombatant is
  // (combatant.js): whoever happens to be "active" isn't guaranteed to be
  // the one acting (matches the existing applyEnemySelfModifier
  // convention). resolveEnemyActionWithFlurry calls this function twice
  // for a Flurry creature's second action, so each action slot re-checks
  // and consumes its own charge independently, same as Dregnar's normal
  // vs. bonus action.
  // damage: 0, not null, deliberately -- matches exactly what this same
  // skip returned before D1 for the player-targeted case (chooseAction
  // returning null used to bubble up to the pipeline orchestrator's own
  // `{damage: 0}` fallback). That 0 is load-bearing several call sites up
  // (resolveRemainingInitiativeActions -> its own callers' own
  // `retaliation.damage === 0` checks gate applyDodgeBlockNegateBonuses/
  // maybeRiposte): a stun-skip has always counted as "no damage landed"
  // for granting the player's own dodge/Riposte bonuses, same as a flat
  // miss. Deliberately NOT matching Dregnar's own stunned-skip, which
  // already returns damage: null and therefore does NOT grant those same
  // bonuses -- a pre-existing Dregnar/ordinary-enemy inconsistency this
  // fix doesn't touch either way (out of scope for D1; flagged in the
  // asymmetry register as its own row).
  const stunSlot = state.combat.enemies.find((slot) => slot.creatureObj === creatureObj);
  if (stunSlot && consumeEnemyStunCharge(stunSlot)) {
    return { lines: [`${withThe(creatureObj.name, true)} is still reeling and doesn't attack.`], damage: 0 };
  }
  // Bug fix (2 Jan 2027), Bug 58: Asleep skips the whole action slot,
  // same shape and same spot as Stunned just above (consumedByAction,
  // enemyabilities.js) -- checked here, before an ability/target is
  // ever chosen, for the same reason the stun check sits here (D1's own
  // comment above). A boss/world_boss never actually holds "asleep" to
  // begin with (controlResistStatusId substitutes it to "drowsy" on
  // application, enemystatus.js) -- this never fires for one, so it
  // doesn't matter that resolveBossTurn (above) returns before reaching
  // this line.
  if (stunSlot && consumeEnemySleepCharge(stunSlot)) {
    return { lines: [`${withThe(creatureObj.name, true)} is fast asleep and doesn't attack.`], damage: 0 };
  }
  const abilityCtx = resolveEnemyActiveAbility(state, creatureObj);
  prepareEnemyPassiveAttack(state, creatureObj, abilityCtx);
  // Hedgecraft's Turn the Tables (24 Dec): captures the last NAMED
  // enemy ability used against the party this fight (dmgMult/
  // damageType/name only -- the doc-sanctioned damage-only replay, see
  // that node's own comment in abilitytrees.js for why non-damage side
  // effects aren't carried over). Set unconditionally once an ability
  // is CHOSEN here, regardless of hit/miss or which party member ends
  // up targeted -- matches "used," not "landed." A plain basic attack
  // (abilityCtx null) never overwrites a real prior capture, so Turn
  // the Tables always has the last REAL ability to replay, not "no
  // ability was used this round." Boss-kit creatures (resolveBossTurn,
  // just above) have their own separate resolver and are NOT captured
  // here -- a real, narrow scope limit, flagged rather than silently
  // assumed: Turn the Tables has nothing to replay from a boss's own
  // named kit abilities, only from an ordinary enemy ability used
  // earlier in the same fight (including by the boss itself, if its
  // kit ever falls through to this path).
  if (abilityCtx) {
    state.combat.lastEnemyAbilityUsed = { name: abilityCtx.name, dmgMult: abilityCtx.dmgMult, damageType: abilityCtx.damageType };
  }
  // packAuraBuff/selfBuff/selfDebuff/healSelfPct (Guarded Stance, Committed
  // Assault, Heavy Commitment, Focused Rally, Defensive Command, Resolute
  // Command, Adaptive Orders, Breakthrough Order, ...): the cost or
  // side-effect of USING the ability — "wearer suffers -5 Defense,"
  // "grant allies +5 Accuracy" — not an on-hit consequence of whichever
  // target the roll below happens to land on (or miss). Resolved once
  // here, unconditionally, before any hit/miss or player-vs-ally
  // branching. Applying them deeper in the single-target paths instead
  // (as all four used to) silently dropped them on a miss, and never
  // applied them at all when pickEnemyAttackTarget rolled an ally
  // (resolveEnemyAttackOnAlly has no hook for any of these). inflict and
  // healOnHitPct stay genuinely on-hit, resolved further down.
  if (abilityCtx) {
    if (abilityCtx.packAuraBuff) applyPackAuraBuff(state.combat, creatureObj, abilityCtx.packAuraBuff);
    if (abilityCtx.selfDebuff) applyEnemySelfModifier(state.combat, creatureObj, abilityCtx.selfDebuff);
    if (abilityCtx.selfBuff) applyEnemySelfModifier(state.combat, creatureObj, abilityCtx.selfBuff);
    if (abilityCtx.healSelfPct) {
      const heal = Math.round(activeEnemySlot(state.combat).maxHp * abilityCtx.healSelfPct);
      if (heal > 0) applyHealing(makeEnemyCombatant(state, state.combat.enemies[state.combat.activeIndex], state.combat.activeIndex), heal, "enemy_self_heal", { state });
    }
    // Prepare Ballista (Ingenum Ballistarius, Sanguivorum Imperial
    // Military): banks the prepared state on the enemy RECORD (this
    // function already has it at hand via combat.activeIndex), consumed
    // by Ballista Discharge/Scattershot's own requiresPreparedState gate
    // above, ticked down in tickEnemyPassives.
    if (abilityCtx.grantsPreparedState) {
      const enemySlot = state.combat.enemies[state.combat.activeIndex];
      enemySlot.ballistaPreparedTurnsLeft = abilityCtx.grantsPreparedState.turns || 2;
    }
    // Calculated Preparation (Ingenum Field Engineer, Sanguivorum Imperial
    // Military): banks a flat ACC bonus for the wearer's own next damaging
    // attack attempt (resolveEnemyAttackOnPlayer/resolveEnemyAttackOnAlly
    // consume it), unlike grantsPreparedState above this lives on the
    // creature object itself (same convention as sureFoundationBonusDef).
    if (abilityCtx.banksNextAttackAccBonus) {
      creatureObj.bankedAttackAccBonus = abilityCtx.banksNextAttackAccBonus.amount;
      creatureObj.bankedAttackAccBonusTurnsLeft = abilityCtx.banksNextAttackAccBonus.turns;
      // Silent Preparation (Veiled Executor, Sanguivorum Independent Armed
      // Groups): banksNextAttackAccBonus's new optional dmgMultBonus field
      // — carried on the SAME banked charge as the ACC bonus above (not a
      // separate turns-countdown or consumption hook), so both the ACC
      // bump and the damage bump land on the same next attack and expire
      // together. 0 (not undefined) when the ability carries no damage
      // component (Take Aim), so this field always reads as a safe no-op.
      creatureObj.bankedAttackDmgMultBonus = abilityCtx.banksNextAttackAccBonus.dmgMultBonus || 0;
    }
  }
  // Brace, generalized: the player's own version fires on a specific
  // no-damage tree active/spell (Stoneskin, the Earth no-damage cast —
  // see useTreeUtilityAbility/useElementAbility); an enemy has
  // no equivalent named action, so the closest honest analog is "this
  // creature's own chosen action this round deals no damage at all" — a
  // pure summon, or any dmgMult: 0 active (Protective Cover/Focused Rally/
  // Defensive Command — Guarded Stance etc. still roll an attack, just at
  // reduced power, so they don't qualify). Banked once, consumed by
  // whichever hit lands on this creature next (rollPlayerDamage,
  // resolveEnemyAttackOnAlly's target — wait, this creature IS the
  // attacker there — so really: rollPlayerDamage and allyAggressiveAction,
  // the two places something else's damage against THIS creature is
  // computed) — not scoped to "the very next action" the way the player's
  // own compound retaliation call is, since enemies have no symmetric
  // compound structure to hook into; an honest, slightly looser version of
  // the same idea.
  if (abilityCtx && (abilityCtx.summon || abilityCtx.dmgMult === 0)) {
    runOnActionUsed(creatureObj, "enemy", { holder: creatureObj, role: "enemy", actionTags: ["appliesBraceDefense"] });
  }
  // A guard and a basic attack in the same turn: the buff is already on
  // (above), so what's left is an ordinary attack.
  if (enemyGuardsAndAttacks(creatureObj, abilityCtx)) {
    const attack = resolveEnemySingleTargetAttempt(state, creatureObj, atkSpread, extraDef, null, firstAttackPassiveBonus(state, creatureObj));
    return Object.assign({}, attack, { lines: [`${withThe(creatureObj.name, true)} uses ${abilityCtx.name} and attacks.`, ...attack.lines] });
  }
  // Summons (Burrow Call, Nest Call, Brood Call, Grave Bloom) are a pure
  // support action — nothing is attacked, so this returns before ever
  // reaching the aoe/single-target damage paths below.
  if (abilityCtx && abilityCtx.summon) {
    const lines = resolveEnemySummon(state, creatureObj.level, abilityCtx.summon, abilityCtx.id, creatureObj.name, creatureObj);
    return { lines, damage: null };
  }
  if (abilityCtx && abilityCtx.aoe) {
    const lines = [];
    const playerResult = resolveEnemyAttackOnPlayer(state, creatureObj, atkSpread, extraDef, abilityCtx);
    lines.push(...playerResult.lines);
    // H16 Calculated Volley ("no more than 3 distinct targets"): the
    // player always counts as the first target, so aoeMaxTargets - 1 is
    // how many allies still get struck. Abilities with no aoeMaxTargets
    // (every other aoe active — Earthshaker, Ground Slam, Bone Storm,
    // ...) keep hitting every alive ally, unchanged.
    const allies = aliveAllies(state);
    const aoeAllies = abilityCtx.aoeMaxTargets != null ? allies.slice(0, Math.max(0, abilityCtx.aoeMaxTargets - 1)) : allies;
    for (const ally of aoeAllies) {
      if (!state.combat) break;
      const allyResult = resolveEnemyAttackOnAlly(state, creatureObj, ally, abilityCtx);
      lines.push(...allyResult.lines);
    }
    return { lines, damage: playerResult.damage };
  }
  // H08 Prepared Opening et al: an active cast already folded its
  // firstAttack bonus into abilityCtx (resolveEnemyActiveAbility); a plain
  // basic attack (abilityCtx null) never ran that check at all, so it's
  // applied here instead — exactly once per action either way, since
  // firstAttackPassiveBonus always consumes the flag when called.
  const basicFirstBonus = abilityCtx ? null : firstAttackPassiveBonus(state, creatureObj);
  return resolveEnemySingleTargetAttempt(state, creatureObj, atkSpread, extraDef, abilityCtx, basicFirstBonus);
}

// Step 1g-i: the single shared "roll a target, then dispatch to whichever
// per-target-kind pipeline orchestrator applies" step every single-target
// enemy damaging attempt goes through pipeline chooseTargets — extracted so
// every boss-kit damaging action (resolveBossNamedAbility/resolveBossTurn)
// and the ordinary case above call the exact same function instead of each
// keeping its own private copy of the pickEnemyAttackTarget + dispatch
// logic -- Dregnar's own bespoke equivalent (dregnarResolveDamagingAttempt)
// called it too, before Step 3d deleted the whole old resolver; its own
// per-turn output is preserved in tools/tests/fixtures/
// dregnar_golden_turns.json. resolveEnemyAttackOnPlayer/
// resolveEnemyAttackOnAlly (pipeline.js) each call chooseTargets
// internally once ctx.target is set, so routing every caller through
// here is routing every caller through that one shared step.
function resolveEnemySingleTargetAttempt(state, creatureObj, atkSpread, extraDef, abilityCtx, basicFirstBonus) {
  // Phase 3 3c: attempt.start/attempt.end (modifiers.js) fire around
  // EVERY enemy's own single-target attempt here, generic, not boss-
  // only -- replaced the old bespoke resolver's own bracketing of
  // DRA-P03/Legacy's +3 Attack (now a stat.atk read, spent/cleared by
  // these two hooks) and Black-Ice Reserve's "spent on the attempt,
  // even a miss" rule. A no-op for every other creature -- nothing else
  // is registered on either hook today.
  runReactionHook("attempt.start", creatureObj, "enemy", { state, holder: creatureObj, role: "enemy", creature: creatureObj });
  // Kabal Discipline's Counterspell (23 Dec): "the next enemy ability
  // aimed at your party is cancelled (basic attacks aren't)." This
  // shared step is the one choke point every real enemy ability --
  // ordinary (resolveEnemyActiveAbility) AND boss-named
  // (resolveBossNamedAbility) alike -- already funnels through before
  // either target-kind resolver runs below, so one check here covers
  // both the player-target and ally-target halves of "your party" at
  // once. A basic attack never builds an abilityCtx, so this never
  // touches one, matching the doc's own carve-out. Boss flag: a boss's
  // own pending signature/windup ability is protected, same inline
  // isControlResistant + slot.bossState.pendingWindup check
  // raiseEnemyAbilityCooldown's own header documents as the real
  // convention (isBossKitAbilityProtected's own contract expects a
  // shape no real creatureObj/slot has, so it's left untouched here
  // too) -- an ORDINARY boss ability is still cancellable, same as
  // Dispel's own "ordinary boss self-buff IS dispellable" reading of
  // the identical doc language for Warding.
  if (abilityCtx && state.combat.player.counterspellArmed) {
    const slot = enemySlotForCreature(state, creatureObj);
    const protectedWindup = isControlResistant(creatureObj) && slot && slot.bossState && slot.bossState.pendingWindup === abilityCtx.id;
    if (!protectedWindup) {
      state.combat.player.counterspellArmed = false;
      const lines = [`Counterspell unravels ${withThe(creatureObj.name, false)}'s ${abilityCtx.name} before it ever takes shape.`];
      // Kabal Inquisitor's Reflective Counter (24 Dec): "its user takes
      // 50/80% of that ability's damage." Computed HERE, before any
      // real target/hit roll ever exists for the cancelled ability --
      // effectiveEnemyAtk + abilityPower is the same pre-mitigation
      // "ability's own raw power" calc actions.js's own ally-target
      // enemy-ability branch already uses, read directly since there's
      // no mitigated number against a real defender to reuse (flagged
      // as an interpretation in this tree's own commit report).
      const reflectiveCounterRank = state.learnedNodes && state.learnedNodes.reflective_counter;
      if (reflectiveCounterRank) {
        const pct = [0.50, 0.80][Math.min(reflectiveCounterRank, 2) - 1];
        const power = abilityPower(effectiveEnemyAtk(state, creatureObj), (abilityCtx.dmgMult != null ? abilityCtx.dmgMult : 1));
        lines.push(...resolveReflectiveCounter(state, creatureObj, power, pct));
      }
      return { lines, damage: null };
    }
  }
  const target = pickEnemyAttackTarget(state, enemyAttackDelivery(creatureObj, abilityCtx), creatureObj);
  // Bug fix (2 Jan 2027), Bug 44: target.concealedAccuracyPenalty used to
  // be computed by pickEnemyAttackTarget (Tier 2 item 2's own Concealed
  // exclusion) and then dropped right here -- threaded through to both
  // resolvers now, which plumb it into rollToHit's own accBonus.
  const result = target.kind === "ally"
    ? resolveEnemyAttackOnAlly(state, creatureObj, target.ally, abilityCtx, basicFirstBonus, target.concealedAccuracyPenalty)
    : resolveEnemyAttackOnPlayer(state, creatureObj, atkSpread, extraDef, abilityCtx, basicFirstBonus, target.concealedAccuracyPenalty);
  runReactionHook("attempt.end", creatureObj, "enemy", { state, holder: creatureObj, role: "enemy", creature: creatureObj, result });
  return result;
}

// Wraps resolveEnemyAction with the BESTIARY `flurry` flag (a handful of
// fast, dangerous, rare/unique monsters — Thunderbird, Drake, Dragon,
// Banshee, +4 others): a genuine second action, back-to-back, wherever
// this creature's own initiative slot falls — the one deliberate
// exception the initiative system allows to "every combatant acts exactly
// once a round." Unlike the old pre-emptive-strike/retaliation split, this
// no longer depends on which phase of the round the creature landed in —
// it always gets its extra swing immediately after its first one.
function resolveEnemyActionWithFlurry(state, creatureObj, atkSpread, extraDef) {
  const first = resolveEnemyAction(state, creatureObj, atkSpread, extraDef);
  if (!creatureObj.flurry || !combatOngoing(state)) return first;
  const second = resolveEnemyAction(state, creatureObj, atkSpread, extraDef);
  return {
    lines: [...first.lines, `${withThe(creatureObj.name, true)} is fast enough to strike again!`, ...second.lines],
    damage: second.damage,
  };
}

// ---- Generic boss engine (Combat Rebuild Phase 3, Step 3b; Dregnar's
// own bespoke resolveDregnarAction/resolveDregnarAttempt/
// dregnarResolveDamagingAttempt/dregnarAbilityEligible/DRA_*_PRIORITY
// state machine deleted in Step 3d) ----
// Data-driven, driven entirely by BOSS_KITS data (js/data/bosskits.js)
// instead of Dregnar-specific branches, so a second kit can reuse this
// same engine (Phase 3 3e's own test-only "enrage boss", proving it
// really is generic). The deleted old resolver's own per-turn output,
// for every tools/tests/phase3_boss_kit_parity.js scenario, is
// preserved in tools/tests/fixtures/dregnar_golden_turns.json -- that
// file now compares resolveBossTurn against those stored frames
// instead of a live call to the old resolver. See
// resolveEnemyAction's own dispatch, switched to resolveBossTurn below.
// `{name}` substitution for every kit-data line goes through this one
// helper, never baked into bosskits.js itself (P3-4: Narrative owns the
// lines; nothing here hardcodes a creature's own name).
function kitLine(template, name) {
  return template.replace(/\{name\}/g, name);
}

// Eligible = off cooldown, and if the ability is itself a telegraphed
// wind-up (has a `windups` entry), not forbidden on this slot and not a
// SECOND wind-up while one is already pending -- the data-driven
// generalization of the old bespoke resolver's own dregnarAbilityEligible
// (which hardcoded exactly one id, "dra_judgment", and was deleted
// along with it in Step 3d).
function bossAbilityEligible(e, kit, abilityId, slotName) {
  if (((e.abilityCooldowns || {})[abilityId] || 0) > 0) return false;
  const windup = kit.windups && kit.windups[abilityId];
  if (windup) {
    if ((windup.forbiddenSlots || []).includes(slotName)) return false;
    if (e.bossState.pendingWindup) return false;
  }
  return true;
}

// Resolves one named ability by id for the generic engine -- the
// data-driven counterpart to resolveDregnarAttempt (deleted Step 3d).
// A SELF-BUFF ability
// (ENEMY_ABILITIES[id].selfBuff present -- e.g. dra_barrier) is resolved
// by that data flag, never by id (P4/B4: no bossKit/creature-id/name
// check anywhere in this function). Every other ability now calls
// resolveEnemySingleTargetAttempt directly (Phase 3 3c) -- the attempt.
// start/attempt.end hooks it fires internally are what P03/Legacy/
// Black-Ice Reserve now bracket through, replacing the old bespoke
// resolver's own dregnarResolveDamagingAttempt and its own version of
// the same bracketing (that function is deleted, Step 3d; see
// tools/tests/fixtures/dregnar_golden_turns.json for its own preserved
// per-turn output).
function resolveBossNamedAbility(state, e, creatureObj, kit, abilityId, atkSpread, extraDef) {
  const ability = getEnemyAbility(abilityId);
  e.abilityCooldowns[abilityId] = ability.cooldown;
  if (ability.selfBuff) {
    applyEnemySelfModifier(state.combat, creatureObj, ability.selfBuff);
    // DRA-P01 Guarded Concentration: a real registry entry now (Phase 3
    // 3c), dispatched by key -- see passive:dra_p01_guarded_concentration's
    // own header (modifiers.js) for why by-key, not fan-out, matching
    // Flowing Discipline's own identical, pre-existing choice right below.
    runHookEntry("passive:dra_p01_guarded_concentration", creatureObj, "enemy", { creature: creatureObj, holder: creatureObj, role: "enemy", actionTags: ability.tags || [] });
    // Flowing Discipline (First Sword's Regalia 6pc, exclusive): already
    // generic -- keyed on the wearer's own equipped set tier, not on
    // identity -- see that entry's own header comment (modifiers.js) for
    // the full by-key reasoning; kept unconditional here for the same
    // reason.
    runHookEntry("set:First Sword's Regalia:6", creatureObj, "enemy", { creature: creatureObj, holder: creatureObj, role: "enemy" });
    const line = kit.selfBuffLines && kit.selfBuffLines[abilityId];
    return { lines: line ? [kitLine(line, withThe(creatureObj.name, true))] : [], damage: null };
  }
  const abilityCtx = { id: abilityId, name: ability.name, dmgMult: ability.dmgMult, inflict: ability.inflict, delivery: ability.delivery };
  return resolveEnemySingleTargetAttempt(state, creatureObj, atkSpread, extraDef, abilityCtx, null);
}

// `when: { turnsInState }` / `{ hpBelowPct }` / `{ onEvent }` -- all
// three implemented now per Step 3 spec §3 even though Dregnar's own
// kit only ever uses turnsInState, so a future kit (3e) can use the
// other two without engine changes. hpBelowPct fires once, the first
// time it's observed, same "once per combat" shape as DRA-P03's own
// 40% trigger. onEvent is wired for a future event producer; nothing in
// this engagement posts one yet, so it's always false today.
function bossTransitionWhenMet(when, e) {
  if (!when) return false;
  if (when.turnsInState != null) return e.bossState.turnsInState >= when.turnsInState;
  if (when.hpBelowPct != null) {
    e.bossState.hpBelowPctFired = e.bossState.hpBelowPctFired || {};
    if (e.bossState.hpBelowPctFired[when.hpBelowPct]) return false;
    if (e.maxHp > 0 && e.hp / e.maxHp <= when.hpBelowPct) {
      e.bossState.hpBelowPctFired[when.hpBelowPct] = true;
      return true;
    }
    return false;
  }
  if (when.onEvent) return !!(e.bossState.pendingEvents && e.bossState.pendingEvents[when.onEvent]);
  return false;
}

// The generic boss turn: lazily initializes e.bossState (replacing
// draState/draStateTurns/draAnnouncePending/draJudgmentPending --
// Step 3b.3), then: applies a pending transition's own enterLine,
// advances turnsInState, fires turn.start for this creature's own
// passive-sourced entries (DRA-P03's grant -- the generic PER-ROUND
// turn.start fan-out, tickEnemyPassives above, deliberately excludes
// passive-source entries, so this is the one place they're reached) +
// the onLowHealth hook, resolves each slot of the current state in
// authored order, then evaluates this state's own transitions.
function resolveBossTurn(state, creatureObj, kit, atkSpread, extraDef) {
  const combat = state.combat;
  const e = combat.enemies[combat.activeIndex];
  if (e.bossState == null) {
    e.bossState = { state: kit.initialState, turnsInState: 0, announcePending: false, pendingWindup: null, pendingEnterLine: null };
  }
  const name = withThe(creatureObj.name, true);
  const lines = [];
  // A transition decided at the END of the previous turn takes effect,
  // and is announced, at the START of this one -- never retroactively
  // affecting the turn whose own end-of-turn bookkeeping decided it.
  if (e.bossState.announcePending) {
    e.bossState.announcePending = false;
    if (e.bossState.pendingEnterLine) lines.push(kitLine(e.bossState.pendingEnterLine, name));
    e.bossState.pendingEnterLine = null;
  }
  const stateThisTurn = e.bossState.state; // captured before any transition decided THIS turn can affect it
  e.bossState.turnsInState = (e.bossState.turnsInState || 0) + 1;

  // DRA-P03 First Sword's Resolve (modifiers.js's own
  // passive:dra_p03_first_swords_resolve, Phase 3 3c): a real registry
  // entry now -- dispatched here, filtered to passive-sourced entries
  // only (the complement of tickEnemyPassives's own per-round turn.start
  // fan-out, which excludes them), so it never double-fires.
  for (const r of runHook("turn.start", creatureObj, "enemy", { state, holder: creatureObj, role: "enemy", enemySlot: e, creature: creatureObj }, (entry) => entry.source.kind !== "passive")) {
    if (typeof r.result === "string") lines.push(r.result);
    else if (Array.isArray(r.result)) lines.push(...r.result);
  }
  // First Sword's Legacy (First Sword's Regalia 10pc): a real registry
  // entry (modifiers.js's set:First Sword's Regalia:10/
  // firstSwordsLegacyGrant, dispatched via applyAndReact.onLowHealth for
  // role:"enemy") -- dispatched at the same point in the turn the old,
  // deleted resolver (Step 3d) dispatched it inline.
  lines.push(...runReactionHook("applyAndReact.onLowHealth", creatureObj, "enemy", { state, holder: creatureObj, role: "enemy", e }));

  const stateDef = kit.states[stateThisTurn];
  const slotNames = Object.keys(stateDef.slots);
  let damage = null;
  for (let si = 0; si < slotNames.length; si++) {
    const slotName = slotNames[si];
    const slotDef = stateDef.slots[slotName];
    // A non-primary slot (e.g. Dregnar's own genuine bonus action) only
    // fires while the fight is still actually happening for the player
    // side -- the same guard the old, deleted resolver's own bonus-action
    // branch used (not combatOngoing(state), which also requires an
    // alive enemy -- always true here, since this very enemy is the one
    // acting this turn).
    if (slotDef.guardOngoing && !(state.combat && (state.health > 0 || state.playerDowned))) continue;
    let slotResult;
    if (consumeEnemyStunCharge(e)) {
      const pendingWindup = e.bossState.pendingWindup && kit.windups[e.bossState.pendingWindup];
      // If this slot would have resolved the pending wind-up, that's an
      // explicit cancellation (the doc's own rule), not left pending.
      if (pendingWindup && !(pendingWindup.forbiddenSlots || []).includes(slotName)) {
        lines.push(kitLine(pendingWindup.cancelledByStun.line, name));
        const windupAbility = getEnemyAbility(e.bossState.pendingWindup);
        e.abilityCooldowns[e.bossState.pendingWindup] = windupAbility.cooldown;
        e.bossState.pendingWindup = null;
      } else {
        lines.push(kitLine(slotDef.stunLine, name));
      }
      slotResult = { lines: [], damage: null };
    } else {
      const pendingWindupId = e.bossState.pendingWindup;
      const pendingHere = pendingWindupId && !(kit.windups[pendingWindupId].forbiddenSlots || []).includes(slotName);
      if (pendingHere) {
        // Resolution is checked before any priority-list selection -- the
        // very next eligible action slot always resolves it.
        const windup = kit.windups[pendingWindupId];
        lines.push(kitLine(windup.resolveLine, name));
        slotResult = resolveBossNamedAbility(state, e, creatureObj, kit, pendingWindupId, atkSpread, extraDef);
        e.bossState.pendingWindup = null;
        lines.push(...slotResult.lines);
      } else {
        const chosen = (slotDef.priority || []).find((id) => bossAbilityEligible(e, kit, id, slotName));
        if (chosen && kit.windups && kit.windups[chosen]) {
          // Wind-up: consumes this slot, deals no damage, and does NOT
          // set its own cooldown yet -- only resolution/force-
          // cancellation does.
          e.bossState.pendingWindup = chosen;
          lines.push(kitLine(kit.windups[chosen].windupLine, name));
          slotResult = { lines: [], damage: null };
        } else {
          if (slotDef.announceLine) lines.push(kitLine(slotDef.announceLine, name));
          slotResult = chosen
            ? resolveBossNamedAbility(state, e, creatureObj, kit, chosen, atkSpread, extraDef)
            : resolveEnemySingleTargetAttempt(state, creatureObj, atkSpread, extraDef, null, null);
          lines.push(...slotResult.lines);
        }
      }
    }
    if (si === 0) damage = slotResult.damage;
    else if (slotResult.damage != null) damage = slotResult.damage;
    if (slotDef.tickBookkeeping) {
      // Bookkeeping that ticks once per PRIMARY slot only (never a bonus
      // one), unconditional regardless of whether this slot was
      // stunned -- the same ordering the old, deleted resolver (Step 3d)
      // used. Phase 3 3c: the five inline decrements that used to live
      // here (pending Accuracy, P03, Legacy, Flowing Discipline, Black-
      // Ice Reserve) are now real registry entries on boss.timerTick,
      // in that exact order (each entry's own `order` field) -- see
      // modifiers.js's own pendingAccuracyTick/attemptAtkChargeTick
      // (x2)/flowingDisciplineTick/blackIceReserveTick.
      for (const r of runHook("boss.timerTick", creatureObj, "enemy", { state, holder: creatureObj, role: "enemy", enemySlot: e, creature: creatureObj })) {
        if (typeof r.result === "string") lines.push(r.result);
        else if (Array.isArray(r.result)) lines.push(...r.result);
      }
    }
  }

  // --- End-of-turn state transition ---
  if (state.combat) {
    for (const t of stateDef.transitions || []) {
      const hardCapMet = t.hardCapTurns != null && e.bossState.turnsInState >= t.hardCapTurns;
      // Hard cap: never stay in a state one turn longer than
      // hardCapTurns allows. A pending wind-up can only still be pending
      // here if resolution was somehow skipped above, since the
      // extension below only ever happens while one is pending, and the
      // very next eligible slot always resolves it first -- kept as a
      // direct safety net for the doc's own explicit rule, the same
      // safety net the old, deleted resolver (Step 3d) also kept.
      if (!hardCapMet && !(bossTransitionWhenMet(t.when, e) && !e.bossState.pendingWindup)) continue;
      if (hardCapMet && e.bossState.pendingWindup) {
        const windupAbility = getEnemyAbility(e.bossState.pendingWindup);
        e.abilityCooldowns[e.bossState.pendingWindup] = windupAbility.cooldown;
        e.bossState.pendingWindup = null;
      }
      e.bossState.state = t.to;
      e.bossState.turnsInState = 0;
      e.bossState.announcePending = true;
      e.bossState.pendingEnterLine = t.enterLine;
      break; // only one transition fires per turn
    }
    // else: a transition whose `when` is met but is still being extended
    // by a pending wind-up (and whose hardCapTurns hasn't been reached
    // either) simply doesn't fire this turn -- the state extends by one
    // turn instead.
  }

  return { lines, damage };
}

// Resolves this round's turn order for whoever's initiative slot comes
// AFTER the player's own chosen action has already resolved — the
// counterpart to resolveSpeedInitiative above. Anyone (ally or enemy) who
// already took their slot earlier this round (actedEarlyThisRound, set by
// resolveSpeedInitiative) is skipped here, without touching `damage` in a
// way that could be confused for a miss (damage stays null, not 0, so
// downstream "retaliation.damage === 0" dodge/riposte bonuses correctly
// don't fire off of it) — this just picks up wherever that phase left
// off, in the same Speed order, so nobody acts twice except a `flurry`
// creature's own deliberate extra swing (resolveEnemyActionWithFlurry).
//
// `damage` on the returned object specifically reflects the CALLER'S
// active target (matching the original single-enemy contract exactly), so
// riposte/dodge bonuses stay scoped to "the thing you just traded blows
// with," not the whole pack.
//
// excludeIndex silently skips one specific enemy entirely (no line, no
// damage) — Decoy/Ambush's own "this one specifically doesn't act" case,
// which already gets its own dedicated flavor line at the call site and
// isn't an early-strike situation, so it deliberately does NOT reuse
// actedEarlyThisRound's "already acted first" message.
function resolveRemainingInitiativeActions(state, creature, atkSpread, extraDef, excludeIndex) {
  const combat = state.combat;
  const callerActiveIndex = combat.activeIndex;
  const lines = [];
  let activeDamage = null;
  const order = buildInitiativeOrder(state);
  for (const entry of order) {
    // combatOngoing: the dungeon rescue, or a kill that empties the enemy
    // roster, can fire mid-loop — without this check, the next entry in
    // this same loop would still get its own action, with no rescue left
    // to answer it. A knocked-down (not dead) player doesn't stop this
    // either — see combatOngoing's own comment.
    if (!combatOngoing(state)) break;
    if (entry.kind === "player") continue;
    if (entry.kind === "ally") {
      if (!entry.ref.alive || entry.ref.actedEarlyThisRound) continue;
      lines.push(...resolveOneAllyAction(state, entry.ref));
      continue;
    }
    // Same party-surprise-round suppression as resolveSpeedInitiative
    // above -- the enemy side does nothing for exactly this one round.
    if (combat.partySurpriseRoundPending) continue;
    const i = entry.index;
    const e = combat.enemies[i];
    if (!e.alive) continue;
    if (i === excludeIndex) continue;
    const prevActive = combat.activeIndex;
    combat.activeIndex = i;
    let result;
    if (e.actedEarlyThisRound) {
      e.actedEarlyThisRound = false;
      result = { lines: [`${withThe(e.creatureObj.name, true)} already acted first this round and doesn't get a follow-up strike.`], damage: null };
    } else {
      result = resolveEnemyActionWithFlurry(state, e.creatureObj, atkSpread, extraDef);
    }
    combat.activeIndex = prevActive;
    lines.push(...result.lines);
    if (i === callerActiveIndex) activeDamage = result.damage;
  }
  // The surprise round is exactly one round long -- this is the LAST
  // of the two initiative passes each player action runs
  // (resolveSpeedInitiative, then the player's own action, then this
  // function), so clearing it here means round 2 onward sees enemies
  // acting normally again, while this same round's own
  // resolveSpeedInitiative call (already run before this one) still
  // saw it set.
  combat.partySurpriseRoundPending = false;
  return { lines, damage: activeDamage };
}

// ---- Party / Allies ----
// Allies live on state.party (engine/state.js), persistent across fights —
// combat reads/writes an ally's .health directly rather than keeping a
// separate per-fight copy, so nothing needs to be synced back whenever a
// fight ends (win, flee, or otherwise). Each alive ally gets their own
// Speed-based slot in the round's initiative order (buildInitiativeOrder,
// resolveSpeedInitiative/resolveRemainingInitiativeActions above) — not a
// group acting together regardless of Speed. Death IS a real threat here,
// in every fight, not just Boss/World Boss ones: enemies split their
// attacks between the player and any alive allies (pickEnemyAttackTarget),
// and an ally who's struck below 0 health falls permanently (killAlly) —
// there's no in-fight "downed, recovers after combat" state. Reviving them
// is deliberately not easy; see parser.js's sanctuary/pray/rite/revive
// commands.
function aliveAllies(state) {
  return (state.party || []).filter((a) => a.alive);
}
// Plague Doctor's Leech Draught (24 Dec): "heals your lowest-Health
// friendly" -- the FRIENDLY-side sibling of pickLowestHpRecipient
// above (that one reads ENEMY-shaped records, hp/maxHp/creatureObj;
// a friendly uses health/maxHealth, aliveAllies' own shape). Always
// finds at least the player (never empty -- self is never excluded),
// so unlike pickLowestHpRecipient this never needs to handle "no
// candidates." Returns {isSelf, holder}, the same shape healFriendly's
// own per-target loop (Panacea) already builds.
function pickLowestHpFriendly(state) {
  const candidates = [{ isSelf: true, holder: state }, ...aliveAllies(state).map((a) => ({ isSelf: false, holder: a }))];
  return candidates.reduce((lowest, c) => (c.holder.health / c.holder.maxHealth < lowest.holder.health / lowest.holder.maxHealth ? c : lowest));
}

// Tier 2 item 2 (23 Dec): Concealed state -- a flag on the player
// (combat.player.concealed) or an ally (ally.concealed), serving
// Nightblade, Predator's Way's Aunel, Slipstream's Gone in the Mist and
// Riftwalker's Exodus. isConcealed itself already exists (js/engine/
// formation.js, an earlier §1.6 formation/targeting spec's own step 4 --
// "Concealed units aren't candidates for single-target attacks," wired
// so far only into resolveTargetShape's "single" case, which is the
// PLAYER's own offensive shape resolution against a concealed ENEMY,
// not this file's own pickEnemyAttackTarget below, the enemy's reverse
// choice of player/ally); reused here rather than redeclared, since
// combat.js and formation.js already share one global scope and a
// second top-level declaration is exactly what tools/audit.js's own
// [dup-function] check exists to catch. Set by nothing yet -- no tree
// ability exists -- so every call below is a no-op for every existing
// fight.
// "Using a taunt ends your Concealment" (decided, tree-rules handoff).
// A plain clear, for whichever future taunt-activation point grants a
// taunt to a Concealed holder to call. Not wired into today's one real
// taunt-activation call site (companion.js's Hadrian-kit resolver,
// `ally.tauntTurnsLeft = ability.tauntTurns`) since no ally has
// Concealment to break; Tier 2 item 4's own generalized player/summon
// taunt will need this too, once it and a Concealment-granting ability
// both exist.
function endConcealmentOnTaunt(holder) {
  if (holder) holder.concealed = false;
}
// Tree Rules review (23 Dec): "the generic taunt primitive should call
// endConcealmentOnTaunt itself, so no taunt ability can forget it."
// The single setter every taunt-granting call site should route
// through from now on -- companion.js's own Hadrian-kit resolver is
// migrated to call this below; Tier 2 item 4's own player/summon
// taunt gains the same guarantee automatically, the moment some future
// ability grants either one, with no further engine change needed.
function grantTaunt(holder, turns) {
  holder.tauntTurnsLeft = turns;
  endConcealmentOnTaunt(holder);
}
// Single-target selection's own exclusion rule, called from
// pickEnemyAttackTarget only (never from whatever gathers an area
// attack's targets -- "area attacks still hit it" is satisfied simply
// by never calling this there, leaving aliveAllies/allyTargetCandidates'
// own unfiltered list as every AoE target-gatherer already sees it). A
// Concealed unit (player or ally) is excluded from the candidate pool
// UNLESS excluding every Concealed one would leave no living friendly
// at all -- the "alone" case, where the sole survivor(s) are candidates
// after all, flagged so the caller's own hit roll can apply the -25
// Accuracy penalty the handoff specifies instead.
function concealmentAdjustedCandidates(state, allies, playerIsCandidate) {
  const playerConcealed = playerIsCandidate && isConcealed(state.combat.player);
  const nonConcealedAllies = allies.filter((a) => !isConcealed(a));
  const nonConcealedPlayer = playerIsCandidate && !playerConcealed;
  if (nonConcealedPlayer || nonConcealedAllies.length > 0) {
    return { allies: nonConcealedAllies, playerIsCandidate: nonConcealedPlayer, alone: false };
  }
  return { allies, playerIsCandidate, alone: playerConcealed || allies.some(isConcealed) };
}

// The player still draws the plurality of enemy attention (they're the
// one actually swinging a weapon at it, after all), but allies standing
// in a fight aren't safe just for existing — the remainder is split
// evenly across however many are currently alive.
//
// v0.11d: the player's share now shrinks with party size instead of a
// flat 60% — 70% with one ally, ~47% with two, 35% with a full party of
// four (PLAYER_TARGET_SHARE_WEIGHT / party size, never below the floor).
// A flat 60% meant a full party barely protected the player, whose death
// ends the run, so ally quality hardly moved outcomes: a measured party of
// three independent mercenaries and one of three company mercenaries won
// at the same rate. Scaled this way allies genuinely take hits (and,
// with permadeath, can be lost to them), and better allies win more.
const PLAYER_TARGET_SHARE_WEIGHT = 1.4;
const PLAYER_TARGET_SHARE_FLOOR = 0.35;
function playerTargetShare(aliveAllyCount) {
  if (aliveAllyCount <= 0) return 1;
  return Math.min(1, Math.max(PLAYER_TARGET_SHARE_FLOOR, PLAYER_TARGET_SHARE_WEIGHT / (aliveAllyCount + 1)));
}
// Phase 4 4a §2, widened by Formation spec v0.1 step 3 (18 Dec), §1.6:
// picks one ally from `allies` (a mix of standing and fading ones),
// weighting each fading ally at its FADING_TARGET_WEIGHT (by allyType) of a
// standing ally's own share, THEN multiplying by its own position factor
// (targetPositionFactor, engine/formation.js) — further reshaped by melee/ranged/spell × front/back-
// row/cover. `positionInWeight` is a value already in
// [0, sum of these weights) — the caller derives it from its OWN single
// Math.random() draw (never a second one here), the same "one roll maps
// deterministically to a target" shape this function always had.
function allyTargetWeight(a, delivery, state) {
  return (a.fading ? fadingTargetWeightFor(a.allyType) : 1) * targetPositionFactor(delivery, "player", a.position, state);
}
function weightedAllyAt(allies, positionInWeight, delivery, state) {
  let acc = 0;
  for (const a of allies) {
    acc += allyTargetWeight(a, delivery, state);
    if (positionInWeight < acc) return a;
  }
  return allies[allies.length - 1];
}
// Summons and traps spec v0.2 (22 Dec), §1.5: "a familiar group counts
// as one candidate's weight, split evenly between its living
// familiars." Every familiar shares one position (engine/summons.js's
// own placeSummonPosition), so collapsing them into a single
// representative — the first living one — before weighting reproduces
// that position's own factor exactly once, not once per body; without
// this, N familiars at the same spot would each roll full weight and
// draw N times the attacks the spec calls for.
function allyTargetCandidates(state) {
  const allies = aliveAllies(state);
  const familiars = allies.filter((a) => a.summon && a.summonKind === "familiar");
  if (familiars.length <= 1) return allies;
  return allies.filter((a) => !(a.summon && a.summonKind === "familiar")).concat([familiars[0]]);
}
// Swaps the weighted draw's own familiar REPRESENTATIVE (allyTargetCandidates'
// stand-in) back out for a specific, evenly-chosen living familiar —
// "split evenly between its living familiars" is a plain uniform pick
// here, independent of position factors (those already did their job
// deciding THAT the familiar slot was hit at all).
function expandFamiliarCandidate(state, chosen) {
  if (!chosen || !chosen.summon || chosen.summonKind !== "familiar") return chosen;
  const familiars = aliveAllies(state).filter((a) => a.summon && a.summonKind === "familiar");
  return familiars[randInt(0, familiars.length - 1)];
}
// `delivery` (added step 3, 18 Dec) is the ATTACKING enemy's own
// resolved delivery (enemyAttackDelivery, engine/formation.js) — every
// existing caller either passes it explicitly or, for the few that
// still don't (the mocked-out test callers), falls back to "melee"
// here, which reproduces every position factor at 1.0 for a creature
// still in its default (step-1) placement group.
// Summoner's Standing Guard (24 Dec): thin wrapper around the real
// selection logic (now pickEnemyAttackTargetCore, renamed, body
// otherwise byte-identical) so the redirect above can run on the
// RESULT without touching any of the weighted-draw math or its single
// Math.random() call.
function pickEnemyAttackTarget(state, delivery, attackerCreature) {
  return applyStandingGuardRedirect(state, pickEnemyAttackTargetCore(state, delivery, attackerCreature));
}
function pickEnemyAttackTargetCore(state, delivery, attackerCreature) {
  // Companion Ability Engine (engine/companion.js): a taunt in effect
  // (Shielding Presence/Champion's Challenge/Last Bastion) overrides the
  // random split below entirely, for as long as it's active. A fading
  // ally can never hold one (startAllyFading clears tauntTurnsLeft), so
  // getForcedAllyTarget can never return one here. Tier 2 item 4 (23
  // Dec) generalizes this to the player too, via getForcedTaunt --
  // combat.player.tauntTurnsLeft defaults to 0 and nothing sets it yet,
  // so this is byte-identical to the old direct getForcedAllyTarget
  // call for every existing fight.
  // Bulwark's Challenge (23 Dec): rank 1 is a SINGLE enemy, not the
  // blanket "every enemy" shape tauntTurnsLeft already covers --
  // `attackerCreature` (the creature object actually taking this turn,
  // the same object resolveEnemySingleTargetAttempt already has in
  // scope) lets getForcedTaunt tell "is THIS the one Challenged enemy"
  // apart from every other enemy, who taunt it or not. Callers that
  // don't pass one (every existing call site, until Challenge's own
  // commit touches them) simply never match a single-target taunt --
  // byte-identical to today.
  const forcedTaunt = getForcedTaunt(state, attackerCreature);
  if (forcedTaunt) return forcedTaunt;
  const dlv = delivery || "melee";
  // Summons and traps spec v0.2 (22 Dec), §1.5: summons are candidates
  // here like any other ally -- no code change needed for that, a
  // living summon already sits in aliveAllies(state) with fading always
  // false. The one exception: "a familiar group counts as one
  // candidate's weight, split evenly between its living familiars" --
  // allyTargetCandidates collapses every living familiar (they all
  // share one position anyway) into a single representative for the
  // weighted draw below, and expandFamiliarCandidate swaps the
  // representative back out for a specific, evenly-chosen living
  // familiar once that draw has already picked "the familiar slot."
  // Tier 2 item 2 (23 Dec): Concealed state's own exclusion, applied
  // before any of the existing weight math below ever runs -- with
  // nothing Concealed (true for every existing fight: no tree ability
  // sets the flag yet), concealmentAdjustedCandidates returns `allies`
  // and `playerIsCandidate` unchanged and `alone: false`, so every line
  // below reduces to exactly its pre-existing behavior, same
  // Math.random() call count and all.
  const adjusted = concealmentAdjustedCandidates(state, allyTargetCandidates(state), !state.playerDowned);
  const allies = adjusted.allies;
  const concealedAccuracyPenalty = adjusted.alone ? 25 : 0;
  const standingCount = allies.filter((a) => !a.fading).length;
  const totalWeight = allies.reduce((sum, a) => sum + (a.fading ? fadingTargetWeightFor(a.allyType) : 0), standingCount);
  const alliesWeightFactored = allies.reduce((sum, a) => sum + allyTargetWeight(a, dlv, state), 0);
  // A downed player (state.playerDowned — resolvePlayerDefeatOrDowned) is
  // out of the fight entirely, same as a dead ally: never a valid target.
  // By construction this function is never reached with the player
  // downed AND zero allies left (killAlly ends the fight the instant the
  // last ally falls while the player is down) — but written defensively
  // regardless, falling back to the player rather than crashing if that
  // invariant is ever broken.
  if (state.playerDowned) {
    if (!allies.length) return { kind: "player", concealedAccuracyPenalty };
    return { kind: "ally", ally: expandFamiliarCandidate(state, weightedAllyAt(allies, Math.random() * alliesWeightFactored, dlv, state)), concealedAccuracyPenalty };
  }
  if (!allies.length) return { kind: "player", concealedAccuracyPenalty };
  // §1.6: the player's own base weight, chosen algebraically so that
  // with EVERY position factor at 1.0 (the pre-step-3 baseline, and
  // still every case where nobody's covered), the player's realized
  // share reproduces playerTargetShare(totalWeight) exactly -- see
  // tools/formation_ambush_notes.md's own step 3 section for the proof.
  // playerShare < 1 is guaranteed here (totalWeight > 0, since
  // allies.length > 0 past the guard above), so this never divides by 0.
  // Concealed and not alone: adjusted.playerIsCandidate is false, so
  // playerWeight is forced to 0 -- the roll below can never land on the
  // player, with no extra Math.random() call to do it.
  const playerShare = playerTargetShare(totalWeight);
  // Bug fix (31 Dec 2026), Bug 19: playerTargetShare's own
  // Math.min(1, ...) clamp (PLAYER_TARGET_SHARE_WEIGHT / (totalWeight + 1))
  // reaches exactly 1 whenever totalWeight <= 0.4 -- which a lone fading
  // ally can hit on its own, since FADING_TARGET_WEIGHT.companion is
  // 0.35 (state.js), well under that line (mercenary's 0.6 stays clear).
  // At playerShare === 1 the algebraic solve below (totalWeight *
  // playerShare / (1 - playerShare)) divides by zero, handing
  // playerWeight AND totalCandidateWeight both Infinity -- so
  // `roll < playerWeight` becomes `Infinity < Infinity`, which is
  // ALWAYS false, the exact opposite of what a 100% player share
  // should mean. The enemy's only live candidate (the fading companion)
  // won every roll forever instead of the player drawing every attack.
  // Short-circuit the boundary directly: a share of 1 already means
  // "every attack goes to the player," no roll needed.
  if (adjusted.playerIsCandidate && playerShare >= 1) return { kind: "player", concealedAccuracyPenalty };
  const playerWeight = adjusted.playerIsCandidate
    ? ((totalWeight * playerShare) / (1 - playerShare)) * targetPositionFactor(dlv, "player", state.combat.player.position, state)
    : 0;
  const totalCandidateWeight = playerWeight + alliesWeightFactored;
  // Exactly one Math.random() call, same invariant every forced-roll
  // parity test in this engagement already depends on -- just scaled to
  // an absolute weight instead of a [0,1) fraction compared to a share.
  const roll = Math.random() * totalCandidateWeight;
  if (roll < playerWeight) return { kind: "player", concealedAccuracyPenalty };
  return { kind: "ally", ally: expandFamiliarCandidate(state, weightedAllyAt(allies, roll - playerWeight, dlv, state)), concealedAccuracyPenalty };
}

// H08 Prepared Opening ("First damaging attack attempt gains +10 Accuracy
// and x1.20 damage... consumed even on a miss") and the Ambush/Silent
// Hunter/Patient Hunter/Ambush Predator family: these firstAttack-trigger
// passives apply to whichever ATTACK this creature happens to make first
// each fight — a basic attack if it has no eligible active that turn, an
// active cast otherwise, per the codex's own "whether basic or active"
// wording. Extracted so both paths consume the SAME flag exactly once:
// resolveEnemyActiveAbility calls this when an active is selected;
// resolveEnemyAction calls it directly for a plain basic attack when
// resolveEnemyActiveAbility returns null. enemy.firstActiveUsed is set
// unconditionally, before any hit/miss roll happens elsewhere, so
// "consumed even on a miss" holds for both paths.
function firstAttackPassiveBonus(state, creature) {
  const enemy = state.combat.enemies[state.combat.activeIndex];
  let dmgMultBonus = 1;
  let accBonus = 0;
  if (!enemy.firstActiveUsed) {
    for (const pid of creature.passives || []) {
      const p = getEnemyAbility(pid);
      if (!p || p.trigger !== "firstAttack") continue;
      const v = runHookEntryValue(`passive:${pid}`, creature, "enemy", { holder: creature, role: "enemy" });
      if (v && typeof v.dmgMultBonus === "number") dmgMultBonus *= v.dmgMultBonus;
      if (v && typeof v.accBonus === "number") accBonus += v.accBonus;
    }
  }
  enemy.firstActiveUsed = true;
  return { dmgMultBonus, accBonus };
}

// Enemy Ability Engine (data/enemyabilities.js): picks one off-cooldown
// Active ability from this creature's own `actives` list, puts it on
// cooldown, resolves any conditional damage-multiplier bonuses (a
// first-attack bonus if this is its first active use this fight, bonus
// damage against a status the player/target is suffering, bonus damage
// against a Health threshold), and returns a context object
// resolveEnemyAttackOnPlayer/resolveEnemyAttackOnAlly read to replace their
// usual flat attack roll — or null, meaning this creature just makes a
// normal attack this turn (no eligible ability, or it has none at all —
// every BESTIARY creature without an `actives` array behaves exactly as
// it did before this engine existed). resolveEnemyAction applies
// firstAttackPassiveBonus itself when this returns null, so a plain
// basic attack isn't left out of H08's own "whether basic or active" rule.
// Press the Advantage (Sanguivorum Criminal Underworld, IA-28): true if
// any currently-active combat.player.playerStatuses entry carries a negative
// `acc` or `spd` debuff — covers both a named status (chilled's own agi
// debuff doesn't count; this is scoped to acc/spd specifically, matching
// the codex's own wording) and an ability's inline "custom:..." inflict
// (feinting_slash's -8 Accuracy, shield_bash's -15 Speed, ...).
function playerHasAccOrSpdDebuff(state) {
  const statuses = (state.combat && state.combat.player.playerStatuses) || {};
  return Object.values(statuses).some((entry) => entry.debuff && ((entry.debuff.acc || 0) < 0 || (entry.debuff.spd || 0) < 0));
}
// Trident Combination (Ovum Prizefighter, Sanguivorum Independent Armed
// Groups): "1.5x, or 1.7x if target has reduced ACC OR ATK" — the same
// playerHasAccOrSpdDebuff shape just above, but checking acc/atk instead
// of acc/spd (its own narrower pair, per the codex's own wording).
function playerHasAccOrAtkDebuff(state) {
  const statuses = (state.combat && state.combat.player.playerStatuses) || {};
  return Object.values(statuses).some((entry) => entry.debuff && ["acc", "atk", "atkPct"].some((k) => (entry.debuff[k] || 0) < 0));
}
// Opportunistic Strike (Contract Blade, Sanguivorum Independent Armed
// Groups): "1.6x, or 1.8x vs a target with ANY negative combat status" —
// broader than playerHasAccOrSpdDebuff/playerHasAccOrAtkDebuff above (not
// scoped to any particular stat pair): true iff any currently-active
// combat.player.playerStatuses entry's debuff object has ANY negative-value stat
// field at all.
function playerHasAnyNegativeStatus(state) {
  const statuses = (state.combat && state.combat.player.playerStatuses) || {};
  return Object.values(statuses).some((entry) => entry.debuff && Object.values(entry.debuff).some((v) => typeof v === "number" && v < 0));
}
// Disciplined Riposte/Measured Counteroffensive (Sanguivorum Imperial
// Military): "has an active defensive effect" = this creature's own
// enemy record carries a live (turnsLeft > 0) selfBuffs entry with
// stat === "def" — the same bookkeeping applyEnemySelfModifier (below)
// pushes an entry onto and tickEnemyPassives counts down. Finds the
// enemy record the same way applyEnemySelfModifier does.
function hasActiveDefBuff(combat, creature) {
  const enemy = combat.enemies.find((e) => e.creatureObj === creature);
  return !!(enemy && (enemy.selfBuffs || []).some((b) => b.stat === "def" && b.turnsLeft > 0));
}
function resolveEnemyActiveAbility(state, creature) {
  if (!creature.actives || !creature.actives.length) return null;
  const combat = state.combat;
  const enemy = combat.enemies[combat.activeIndex];
  const cooldowns = enemy.abilityCooldowns || (enemy.abilityCooldowns = {});
  // Final Exchange (Ovum Champion, Sanguivorum Independent Armed Groups):
  // "requires Champion's Guard used since previous Final Exchange" — a
  // new, generically-reusable eligibility gate. priorAbilityUseFlags is a
  // small, generic bookkeeping object keyed by ability id, set to true
  // below whenever ANY active is successfully selected (not specific to
  // Champion's Guard), and cleared by consumesPriorAbilityUse (below) —
  // the same lazy-init-on-the-enemy-record shape as abilityCooldowns just
  // above.
  const priorFlags = enemy.priorAbilityUseFlags || (enemy.priorAbilityUseFlags = {});
  const eligible = creature.actives.filter((id) => {
    const a = getEnemyAbility(id);
    if (!a || cooldowns[id] > 0) return false;
    // Nest Call-style: "may successfully summon only once per encounter" —
    // reuses passiveOnceFlags (already there for oncePerCombat passives)
    // rather than a separate field just for actives.
    if (a.oncePerCombat && enemy.passiveOnceFlags[id]) return false;
    // Nest Call's own "only if fewer than N allies remain" gate — checked
    // here so the creature simply doesn't pick this active at all when the
    // pack is still healthy, rather than picking it and no-oping.
    if (a.summon && a.summon.onlyIfAlliesBelow != null) {
      const allyCount = combat.enemies.filter((e) => e.alive).length;
      if (allyCount >= a.summon.onlyIfAlliesBelow) return false;
    }
    // Militia calls: not used at all when nobody could come, so the turn
    // isn't wasted.
    if (a.summon && a.summon.obeysGroupLimit && summonRoomInGroupLimit(state, a.summon, id) <= 0) return false;
    // Final Directive (Arbitarius Commander, Sanguivorum Imperial
    // Military): a new eligibility gate — "only usable at wearer HP<=40%"
    // — checked here against the enemy record's own e.hp/e.maxHp, same
    // placement as onlyIfAlliesBelow just above; the creature simply never
    // picks this active above the threshold rather than picking it and
    // no-oping.
    if (a.selfHealthBelowPct != null && enemy.hp / enemy.maxHp > a.selfHealthBelowPct) return false;
    // Ballista Discharge/Scattershot (Ingenum Ballistarius, Sanguivorum
    // Imperial Military): require Prepare Ballista's own banked state
    // (enemy.ballistaPreparedTurnsLeft, set in resolveEnemyAction below,
    // ticked down in tickEnemyPassives) — the same banked-charge shape as
    // Brace/Guarded Strike/Sure Foundation elsewhere in this file,
    // generalized to a SEPARATE ability consuming a DIFFERENT ability's
    // charge instead of the same one that granted it.
    if (a.requiresPreparedState && !(enemy.ballistaPreparedTurnsLeft > 0)) return false;
    // Final Exchange's own gate — see priorFlags comment above.
    if (a.requiresPriorAbilityUse && !priorFlags[a.requiresPriorAbilityUse]) return false;
    return true;
  });
  if (!eligible.length) return null;
  const abilityId = eligible[Math.floor(Math.random() * eligible.length)];
  const ability = getEnemyAbility(abilityId);
  if (ability.oncePerCombat) enemy.passiveOnceFlags[abilityId] = true;
  // Feinting Edge/Tactical Memory, generalized: both are written against
  // the player's own named Tactics (Feint's cooldown specifically;
  // Feint/Decoy/Disarm's cooldowns generally) that an enemy has no
  // equivalent of, so the closest honest analog is this creature's own
  // Active cooldown — a proportional -1 rather than Feinting Edge's flat
  // override-to-1 (which would be a wildly bigger effect on an active with
  // a 5-7 round cooldown than Feint's own 2-round one).
  let setCooldown = ability.cooldown;
  if (setCooldown && hasModifier(creature, "enemy", "effect:feinting_edge")) setCooldown = Math.max(1, setCooldown - 1);
  if (setCooldown && !enemy.tacticalMemoryUsed && hasModifier(creature, "enemy", "effect:tactical_memory") && Math.random() < 0.2) {
    enemy.tacticalMemoryUsed = true;
    setCooldown = Math.max(1, setCooldown - 1);
  }
  cooldowns[abilityId] = setCooldown;
  // Final Exchange's own generic bookkeeping half — see priorFlags comment
  // above the eligible filter. Set for EVERY ability selected here (not
  // just Champion's Guard), so any future requiresPriorAbilityUse gate can
  // read it.
  priorFlags[abilityId] = true;
  // Ballista Discharge/Scattershot: "requires AND consumes" Prepare
  // Ballista's prepared state — consumed here, on selection, the same
  // instant-on-activation timing Duelist's Measure's own pending-target
  // field is cleared at.
  if (ability.consumesPreparedState) enemy.ballistaPreparedTurnsLeft = 0;
  // Final Exchange's own consuming half: clears Champion's Guard's own
  // flag so the NEXT Final Exchange again requires a fresh Champion's
  // Guard use in between — mirrors consumesPreparedState's exact shape.
  if (ability.consumesPriorAbilityUse) priorFlags[ability.consumesPriorAbilityUse] = false;
  let dmgMult = ability.dmgMult;
  // Content Load handoff §2b (off by default): a variant can override
  // this specific ability's own base numbers (Heated Mist's breath
  // becomes an AoE at 150% instead of inherited_breath's base 1.8x
  // single-target) -- applied to the BASE dmgMult, before every
  // multiplicative bonus below, exactly like reading a different
  // ability.dmgMult would have been.
  const abilityOverride = DAMAGE_TYPES_V2 && creature.variantAbilityOverrides && creature.variantAbilityOverrides[abilityId];
  if (abilityOverride && abilityOverride.dmgMult != null) dmgMult = abilityOverride.dmgMult;
  // First-attack bonuses (Ambush, Silent Hunter, Patient Hunter, Ambush
  // Predator, Prepared Opening/H08) — see firstAttackPassiveBonus above.
  // A guard leaves the bonus for the basic attack that follows it.
  const firstBonus = enemyGuardsAndAttacks(creature, ability) ? { dmgMultBonus: 1, accBonus: 0 } : firstAttackPassiveBonus(state, creature);
  dmgMult *= firstBonus.dmgMultBonus;
  const firstAttackAccBonus = firstBonus.accBonus;
  if (ability.bonusVsStatus) {
    // A5 (off by default): an elemental-variant creature's own
    // signature status (e.g. a White Draven-Drak's Chilled) replaces
    // the ability's fixed status here too, not just in `inflict` below
    // -- Elemental Surge's whole point is "bonus if the target already
    // carries the SAME status this creature's own variant inflicts."
    const statusKey = DAMAGE_TYPES_V2 && ability.damageType === "fromCreature" && creature.variantStatus ? creature.variantStatus : ability.bonusVsStatus.status;
    if (combat.player.playerStatuses && combat.player.playerStatuses[statusKey]) dmgMult *= ability.bonusVsStatus.mult;
  }
  if (ability.bonusVsHealthBelowPct && state.health <= state.maxHealth * ability.bonusVsHealthBelowPct.pct) {
    dmgMult *= ability.bonusVsHealthBelowPct.mult;
  }
  if (ability.bonusVsHealthAbovePct && state.health >= state.maxHealth * ability.bonusVsHealthAbovePct.pct) {
    dmgMult *= ability.bonusVsHealthAbovePct.mult;
  }
  // Press the Advantage (Sanguivorum Criminal Underworld, IA-28): "1.6x,
  // or 1.85x if the target currently carries an Accuracy or Speed debuff"
  // — reads the player's own combat.player.playerStatuses (named AND custom
  // inflicts both land there — see applyAbilityInflict), same table
  // bonusVsStatus above already reads, just checking any entry's debuff
  // shape instead of one specific status id.
  if (ability.bonusVsAccOrSpdDebuff && playerHasAccOrSpdDebuff(state)) {
    dmgMult *= ability.bonusVsAccOrSpdDebuff.mult;
  }
  // Trident Combination (Ovum Prizefighter, Sanguivorum Independent Armed
  // Groups): the narrower acc/atk sibling of bonusVsAccOrSpdDebuff above.
  if (ability.bonusVsAccOrAtkDebuff && playerHasAccOrAtkDebuff(state)) {
    dmgMult *= ability.bonusVsAccOrAtkDebuff.mult;
  }
  // Opportunistic Strike (Contract Blade, Sanguivorum Independent Armed
  // Groups): "1.6x, or 1.8x vs a target with ANY negative combat status" —
  // the broadest of the three, checking playerHasAnyNegativeStatus instead
  // of one specific stat pair.
  if (ability.bonusVsAnyNegativeStatus && playerHasAnyNegativeStatus(state)) {
    dmgMult *= ability.bonusVsAnyNegativeStatus.mult;
  }
  // H11 Coordinated Assault ("increased to 145% when another human ally
  // is alive", Gate 5B.8 skills codex): any other alive, non-friendly
  // packmate in this same fight counts — these creatures are always
  // fought alongside their own kind (escorts, squads, guard details),
  // not literally gated on a "human" species tag no other ability here
  // checks either.
  if (ability.bonusVsAllyAlive && combat.enemies.some((e) => e.alive && e.creatureObj !== creature && !e.creatureObj.friendly)) {
    dmgMult *= ability.bonusVsAllyAlive.mult;
  }
  // Coordinated Strike (Aqualis Marine, Sanguivorum Imperial Military):
  // the same bonusVsAllyAlive shape just above, but scoped to a specific
  // `family` instead of "any other non-friendly enemy" — "1.4x, or 1.65x
  // if another allied Aqualis unit alive."
  if (ability.bonusVsFamilyAllyAlive && combat.enemies.some((e) => e.alive && e.creatureObj !== creature && e.creatureObj.family === ability.bonusVsFamilyAllyAlive.family)) {
    dmgMult *= ability.bonusVsFamilyAllyAlive.mult;
  }
  // Measured Counteroffensive (Vigilis Unit Commander, Sanguivorum
  // Imperial Military): 1.65x, or 1.85x "when wearer has an active
  // defensive buff" — hasActiveDefBuff (below) looks up this creature's
  // own enemy record's selfBuffs for a live stat:"def" entry.
  if (ability.bonusIfOwnDefBuffActive && hasActiveDefBuff(combat, creature)) {
    dmgMult *= ability.bonusIfOwnDefBuffActive.mult;
  }
  // Contract Bolt (Contract Marksman, Sanguivorum Independent Armed
  // Groups): "+10% final damage if Take Aim active, consuming it" — Take
  // Aim's own banksNextAttackAccBonus already banked the state on
  // creature.bankedAttackAccBonusTurnsLeft; checked here (read-only) and
  // consumed, as always, by this very attack's own normal
  // resolveEnemyAttackOnPlayer/resolveEnemyAttackOnAlly consumption below —
  // this check never itself touches/clears the banked state.
  if (ability.bonusIfPreparedState && creature.bankedAttackAccBonusTurnsLeft > 0) {
    dmgMult *= ability.bonusIfPreparedState.mult;
  }
  // Apex Instinct (Rau-Thauln): unlike the ability-specific bonuses above,
  // this applies to EVERY active the creature has, so it lives on the
  // passive itself rather than needing to be copy-pasted onto each one.
  for (const pid of creature.passives || []) {
    const p = getEnemyAbility(pid);
    if (p && p.trigger === "bonusVsHealthBelowPctAlways" && state.health <= state.maxHealth * p.pct) {
      const v = runHookEntryValue(`passive:${pid}`, creature, "enemy", { holder: creature, role: "enemy" });
      if (typeof v === "number") dmgMult *= v;
    }
  }
  // H18 Adaptive Orders ("grant up to 3 other allies either +5 Defense or
  // +5 Accuracy... selected deterministically using the commander's 50%
  // Health threshold"): the codex doesn't say which side of the
  // threshold maps to which bonus, so this is an inferred default —
  // healthy (above the threshold) presses the advantage with Accuracy;
  // hurt (at or below) calls for a defensive order instead. Resolved
  // once here, at cast time, into the same packAuraBuff shape every
  // other pack-buffing active already uses — applyPackAuraBuff itself
  // needs no changes.
  let packAuraBuff = ability.packAuraBuff;
  if (ability.conditionalPackAuraBuff) {
    const c = ability.conditionalPackAuraBuff;
    // "The commander's" own Health threshold — combat.hp/maxHp (the
    // PER_ENEMY_FIELDS proxy) already reads whichever enemy is active,
    // which is this same casting creature, not the player.
    packAuraBuff = activeEnemySlot(combat).hp > activeEnemySlot(combat).maxHp * c.pct ? c.abovePct : c.atOrBelowPct;
  }
  // Disciplined Riposte/Shielded Thrust (Sanguivorum Imperial Military):
  // "+5 ACC when a defensive effect is active" — same hasActiveDefBuff
  // check as Measured Counteroffensive's conditional dmgMult above, folded
  // as an additive ACC bonus instead.
  const condAccBonus = ability.accBonusIfOwnDefBuffActive && hasActiveDefBuff(combat, creature) ? ability.accBonusIfOwnDefBuffActive : 0;
  // Veiled Precision (Veiled Executor, Sanguivorum Independent Armed
  // Groups): "1.65x ATK; IF prepared, on hit -10 target ACC" — a plain
  // existing-pattern conditional inflict, not a new mechanism: just read
  // the same banked-state flag Contract Bolt's bonusIfPreparedState above
  // reads, BEFORE this attack's own normal consumption clears it, and omit
  // the inflict entirely when it isn't set.
  let inflict = ability.inflictRequiresPreparedState && !(creature.bankedAttackAccBonusTurnsLeft > 0) ? undefined : ability.inflict;
  // A5 (off by default): an elemental-variant creature's own signature
  // status replaces the ability's fixed one -- "Each variant's signature
  // status replaces the ability's fixed inflict (today they're all
  // Burning)."
  if (DAMAGE_TYPES_V2 && ability.damageType === "fromCreature" && creature.variantStatus && inflict) {
    inflict = Object.assign({}, inflict, { status: creature.variantStatus });
  }
  return {
    id: abilityId,
    name: ability.name,
    // Step 1f-ii: read off the ability's own merged definition
    // (getEnemyAbility's ENEMY_ACTIVE_ACTION_SHAPE merge, js/data/
    // enemyabilities.js) rather than a hardcoded constant in the
    // pipeline orchestrator -- every active shares the same value today
    // (enemyCore), but this is the ability's own declared field, read
    // generically, the same as a player action's own `formula` is read
    // off getActionDef(id), never assumed by the caller.
    formula: ability.formula,
    // Damage Types spec v1.0 step 2 follow-ups, A5: the ability's own
    // declared damageType (e.g. "fromCreature" for Breath Weapon) --
    // read generically by resolveDamageType via the action object
    // resolveEnemyAttackOnPlayer/OnAlly build from this abilityCtx.
    damageType: ability.damageType,
    // Formation spec v0.1 step 2/3 follow-up (Enemies audit, 18 Dec): the
    // ability's own declared delivery, when it differs from the wielder's
    // basic attack (e.g. Dragon's Breath Weapon is ranged on a melee-basic
    // creature) -- read by enemyAttackDelivery (formation.js), which falls
    // back to the creature's own `delivery` when an ability doesn't set one.
    delivery: ability.delivery,
    // Lancer's Set the Spear (23 Dec): the ability's own declared
    // chargeOrPounce tag, read generically the same way delivery/
    // damageType/formula already are -- pipeline.js's rollToHit (the
    // enemy-vs-player branch specifically) reads this to fire a
    // counter-hit before the attack's own to-hit roll.
    chargeOrPounce: !!ability.chargeOrPounce,
    dmgMult,
    accBonus: (ability.accBonus || 0) + firstAttackAccBonus + condAccBonus || undefined,
    aoe: abilityOverride && abilityOverride.aoe != null ? abilityOverride.aoe : !!ability.aoe,
    aoeMaxTargets: ability.aoeMaxTargets,
    inflict,
    selfDebuff: ability.selfDebuff,
    selfBuff: ability.selfBuff,
    healOnHitPct: ability.healOnHitPct,
    healSelfPct: ability.healSelfPct,
    packAuraBuff,
    summon: ability.summon,
    // Prepare Ballista / Calculated Preparation (Sanguivorum Imperial
    // Military): dispatched in resolveEnemyAction alongside selfBuff/
    // packAuraBuff — see the comments there.
    grantsPreparedState: ability.grantsPreparedState,
    banksNextAttackAccBonus: ability.banksNextAttackAccBonus,
  };
}

// Builds one summoned enemy in the exact shape startCombat's own roster
// uses (see the `enemies` array built there) — a summon mid-fight is
// otherwise indistinguishable from a creature that was in the encounter
// from the start: it can be targeted, it acts on its own initiative, it
// pays out its own XP/gold/loot on death. `sourceKey` (the summoning
// ability's own id) is what resolveEnemySummon below counts against a
// spec's maxActive cap.
// arrivalHpPct (H22 Call the Crew/H23 Guard Reinforcements, Gate 5B.8
// skills codex — "arrives at 60% of its normal maximum Health"): scales
// the summon's starting hp down from its freshly rolled max, same as any
// other wounded-on-arrival summon would. noArrivalAttack ("no
// arrival-round attack") sets actedEarlyThisRound true instead of false —
// the initiative system (buildInitiativeOrder/resolveSpeedInitiative/
// resolveRemainingInitiativeActions) already treats that as "already took
// its slot this round," so the summon simply sits out combat until next
// round with no new mechanism needed; the very next round's
// resolveSpeedInitiative resets the flag to false like it does for
// everyone else.
function buildSummonedEnemyRecord(id, creature, sourceKey, dynamicCreature, arrivalHpPct, noArrivalAttack) {
  const maxHp = creature.hp;
  return {
    creatureId: id,
    creatureObj: creature,
    dynamicCreature: !!dynamicCreature, // true for a fully dynamic creature (engine/arena.js's gladiators) rather than a real BESTIARY id — see archiveEternalOnKill (js/data/modifiers.js), which skips species-tracking for those exactly like generateEnemyMage's own encounters already do
    name: creature.name,
    hp: arrivalHpPct != null ? Math.max(1, Math.round(maxHp * arrivalHpPct)) : maxHp,
    maxHp,
    alive: true,
    actedEarlyThisRound: !!noArrivalAttack,
    counterGuardUsedThisRound: false,
    enemyAtkPenalty: 0,
    enemyDefPenalty: 0,
    lastDamageType: null,
    reinforcedAttackCount: 0,
    statuses: {},
    abilityCooldowns: {},
    selfBuffs: [],
    passiveOnceFlags: {},
    firstActiveUsed: false,
    healthLostStacks: 0,
    hitsTakenFromPlayer: 0,
    lastAttackTargetKind: null,
    consecutiveTargetStacks: 0,
    summonSourceKey: sourceKey,
  };
}

// Summoner archetype support (Burrow Call, Nest Call, Brood Call, Grave
// Bloom, Corrupted Grove): adds 1+ new enemies to the roster mid-fight.
// `spec` shape: { creatureId } or { pool: [ids] } picks what to summon
// (a fixed species or a random one per summon); `count`/`countMin`/
// `countMax` how many; `maxActive` caps how many summons FROM THIS SAME
// SPEC can be alive at once (already-summoned-and-killed ones don't
// count against it, matching the codex's own "no more than N active"
// wording, not "no more than N ever"). `sourceKey` is the summoning
// ability's own id, stamped onto every summoned record so this count is
// scoped to this one ability even if several abilities summon in the
// same fight. Caller decides the summoned creatures' level — always the
// summoner's own level, same as ordinary pack members share the anchor's.
// How many more this summon may bring: the group limit for the player's
// level, what the fight's points can still pay for, and its own total for
// the fight. Fallen enemies free up both.
function summonRoomInGroupLimit(state, spec, sourceKey) {
  const combat = state.combat;
  const living = combat.enemies.filter((e) => e.alive);
  const spent = living.reduce((sum, e) => sum + calcCreaturePrice(Object.assign({}, e.creatureObj, { hp: e.maxHp }), state.level), 0);
  const level = Math.max(...living.map((e) => e.creatureObj.level || 1));
  const each = calcCreaturePrice(buildFightCreature(BESTIARY[spec.creatureId], level, null, spec.creatureId), state.level);
  const leader = combat.enemies[0].creatureObj.dangerClass || "normal";
  const affordable = Math.floor((calcFightPoints(state.level, leader) - spent) / each);
  const room = Math.min(affordable, maxGroupSizeForLevel(state.level) - living.length);
  if (spec.maxLifetime == null) return room;
  const used = (combat.summonLifetimeCounts || {})[spec.capKey || sourceKey] || 0;
  return Math.min(room, spec.maxLifetime - used);
}
function resolveEnemySummon(state, level, spec, sourceKey, summonerName, summonerCreature) {
  const combat = state.combat;
  // `capKey` lets two different summoning abilities on the SAME creature
  // (Dreadroot's Grave Bloom active and Corrupted Grove passive both cap
  // at "4 summons" against one shared undead-army count, per the codex)
  // count against one shared pool instead of each getting its own 4.
  const key = spec.capKey || sourceKey;
  const maxActive = spec.maxActive;
  const alreadyActive = maxActive != null
    ? combat.enemies.filter((e) => e.alive && e.summonSourceKey === key).length
    : 0;
  let room = maxActive != null ? Math.max(0, maxActive - alreadyActive) : Infinity;
  // maxLifetime (Call Outlaw Hounds, Sanguivorum Criminal Underworld
  // division): a SECOND, independent cap on top of maxActive — "max 3
  // active AND 6 lifetime summons per combat" — every other summon spec
  // in this file only ever caps currently-active count, so this is a
  // separate running total per key, not a reinterpretation of maxActive.
  if (spec.maxLifetime != null) {
    combat.summonLifetimeCounts = combat.summonLifetimeCounts || {};
    const usedLifetime = combat.summonLifetimeCounts[key] || 0;
    room = Math.min(room, Math.max(0, spec.maxLifetime - usedLifetime));
  }
  if (spec.obeysGroupLimit) room = Math.min(room, summonRoomInGroupLimit(state, spec, sourceKey));
  let count = spec.count != null ? spec.count : randInt(spec.countMin, spec.countMax);
  count = Math.min(count, room);
  if (count <= 0) {
    return [`${withThe(summonerName, true)} tries to call for reinforcements, but none answer.`];
  }
  const summoned = [];
  const summonedRecords = [];
  for (let i = 0; i < count; i++) {
    const id = spec.creatureId || spec.pool[Math.floor(Math.random() * spec.pool.length)];
    const template = BESTIARY[id];
    if (!template) continue;
    const creature = buildFightCreature(template, level, template.dangerClass, id);
    // groupOverride (Call Outlaw Hounds): retags this specific summoned
    // instance's `group` so applyPackAuraBuff's existing group-match (Pack
    // Signal) treats it as the handler's own packmate — the summoned
    // creature's BESTIARY template (timberWolf/duskWolf's own `group:
    // "wolf"`) is never mutated, only this one fight-cloned copy.
    if (spec.groupOverride) creature.group = spec.groupOverride;
    const record = buildSummonedEnemyRecord(id, creature, key, false, spec.arrivalHpPct, spec.noArrivalAttack);
    combat.enemies.push(record);
    summonedRecords.push(record);
    summoned.push(creature.name);
  }
  if (spec.maxLifetime != null) combat.summonLifetimeCounts[key] = (combat.summonLifetimeCounts[key] || 0) + summoned.length;
  if (!summoned.length) {
    return [`${withThe(summonerName, true)} tries to call for reinforcements, but none answer.`];
  }
  // Hunter's Call (SANG-CU-IE009, Packmaster's Whistle, Criminal
  // Underworld) / Boarding Discipline (MIL-IE006, Boarding Command
  // Whistle V1-V2, Sanguivorum Imperial Military): moved onto
  // applyAndReact.onSummon (modifiers.js, 2e-2, 23 Nov) -- see that
  // hook's registry entries for the actual buff (same shared once-per-
  // fight flag, same random-pick-from-this-cast's-summons mechanism).
  if (summonerCreature) {
    runReactionHook("applyAndReact.onSummon", summonerCreature, "enemy", { state, combat, summons: summonedRecords });
  }
  return [`${withThe(summonerName, true)} calls for reinforcements — ${summoned.join(", ")} ${summoned.length === 1 ? "joins" : "join"} the fight!`];
}

// Buffs every OTHER alive packmate sharing this creature's own `group`
// (Rallying Roar, Grave Formation, ...) — the same temporary, reversible
// shape as applyEnemySelfModifier, just fanned out across the roster
// instead of just the caster. Packmates with no shared `group` (a solitary
// creature, or one with no group tag at all) simply have no one to buff.
// spec.maxTargets (Focused Rally/Defensive Command/Resolute Command/
// Adaptive Orders: "up to 2/3 other allies") caps the recipients to the
// first N found in roster order; omitted entirely for the older,
// uncapped pack-buffs (Rallying Roar, Grave Formation, ...), which keep
// buffing the whole group as before.
// spec.groupKey (Pack Coordination, Sanguivorum Imperial Military — Legion
// Houndmaster): an override group to match recipients against, instead of
// the caster's own `creature.group` — lets one creature's actives target
// two DIFFERENT pack scopes (Legion Houndmaster's own shared
// "sang_mil_imperial_military" group for receiving commander buffs, vs.
// its own hounds' narrower "sang_mil_legion_hounds" group, which
// groupKey reaches here without touching the caster's own `group` tag).
// Every pre-existing call omits groupKey, so `creature.group` remains the
// default, unchanged.
// Company Standard/Rallying Standard (Sanguivorum Independent Armed
// Groups, below): pick the recipient at lowest current HP%/ATK among the
// `recipients` array applyPackAuraBuff just buffed — the opposite of
// Imperial Authority's own `recipients[0]` ("first in resolution order")
// rule. `other` is an enemy record (combat.enemies entry): HP lives on
// the record itself (other.hp/other.maxHp, same field pair
// resolveEnemyActiveAbility's own e.hp/e.maxHp eligibility checks read),
// while ATK lives on other.creatureObj (the live, equipment-and-buff-
// inclusive stat every other read in this file uses).
function pickLowestHpRecipient(recipients) {
  return recipients.reduce((lowest, r) => (lowest == null || r.hp / r.maxHp < lowest.hp / lowest.maxHp ? r : lowest), null);
}
function pickLowestAtkRecipient(recipients) {
  return recipients.reduce((lowest, r) => (lowest == null || r.creatureObj.atk < lowest.creatureObj.atk ? r : lowest), null);
}
function applyPackAuraBuff(combat, creature, spec) {
  const groupKey = spec.groupKey || creature.group;
  if (!groupKey) return;
  const turns = spec.turns || 1;
  let recipients = combat.enemies.filter((other) => other.alive && other.creatureObj !== creature && other.creatureObj.group === groupKey);
  if (spec.maxTargets != null) recipients = recipients.slice(0, spec.maxTargets);
  for (const other of recipients) {
    for (const [key, amount] of Object.entries(spec)) {
      if (key === "turns" || key === "maxTargets" || key === "groupKey" || typeof amount !== "number") continue;
      // A "...Pct" key (Rallying Roar's atkPct) buffs a fraction of the
      // recipient's OWN current value — resolved to a flat delta here, at
      // application time, so the reversal in tickEnemyPassives can just
      // subtract the exact same number back off, same as every other
      // selfBuffs entry.
      const stat = key.endsWith("Pct") ? key.slice(0, -3) : key;
      const delta = key.endsWith("Pct") ? Math.round((other.creatureObj[stat] || 0) * amount) : amount;
      other.creatureObj[stat] = (other.creatureObj[stat] || 0) + delta;
      other.selfBuffs.push({ stat, amount: delta, turnsLeft: turns });
    }
  }
  // Imperial Authority / Company Standard / Rallying Standard (2e-2, 23
  // Nov): moved onto applyAndReact.onStatusApplied (modifiers.js) --
  // each is its own independent registry entry (not a shared dispatcher),
  // so a creature carrying more than one still fires all of them off the
  // same call, same as today. `recipients` is already empty whenever
  // nothing was actually buffed (no group, or no living packmate to
  // find), so the granter-side dispatch is skipped entirely in that case
  // -- same "not triggered by a self-only buff" guarantee as today.
  if (recipients.length) {
    const granterCtx = { combat, source: creature, target: recipients, beneficial: true, status: null };
    runReactionHook("applyAndReact.onStatusApplied", creature, "enemy", { ...granterCtx, side: "granter", holder: creature, role: "enemy" });
    for (const other of recipients) {
      runReactionHook("applyAndReact.onStatusApplied", other.creatureObj, "enemy", { ...granterCtx, target: other.creatureObj, side: "receiver", holder: other.creatureObj, role: "enemy" });
    }
  }
}

// An enemy attacking an ally instead of the player — its own smaller,
// ally-scoped sibling of resolveEnemyAttackOnPlayer, since that function's
// mitigation pipeline is threaded through with player-only Divine
// Regalia/Legendary/Mythic effects that have no bearing on an ally's own
// (shared-inventory) gear. `damage` on the returned object is always
// null, never 0 — this attack didn't target the player at all, so it
// must not read as "the player dodged" to the dodge/riposte bonuses that
// key off resolveRemainingInitiativeActions's returned damage.
// abilityCtx (Enemy Ability Engine, data/enemyabilities.js): set only when
// this same action is an AoE active ability also striking every ally —
// the player-facing half already resolved the ability's own selection/
// cooldown/name/self-buff bookkeeping, so this just needs the resolved
// dmgMult to scale the hit the same way.
// Ally Protection Reaction (Sanguivorum Gatekeeper's Stand / Protective
// Intercession / Officer's Intercession — three flavor names across two
// divisions for one mechanically identical effect, per the owner's own
// "build once" decision): any OTHER living ally, or the player, wearing
// one of these three carries a reaction that shaves 10% off final damage
// the next time a DIFFERENT ally gets hit — CD5 wearer turns, max twice
// per combat, no stacking. Entirely independent of (and checked
// alongside, not instead of) maybeHadrianAllyProtection below — both can
// fire on the same hit. Applied AFTER Hadrian's own redirect/discount
// resolves, so this shaves 10% off whatever damage is actually left once
// his own protection (if any) has already been taken into account —
// an arbitrary but documented order, since the two mechanisms are
// independent flat/ratio adjustments to the same number either way.
//
// Per-wearer state (allyProtectionCooldown/allyProtectionUsesThisCombat)
// lives on the wearer object itself — state for the player, the ally
// object for an ally — same convention as braceBonusDef/
// riposteUsesThisCombat/unshakenCommandCharges elsewhere in this file.
// Reset at combat start in startCombat.
//
// Only the FIRST eligible protector found applies — the source catalog's
// own "one intercession per hit; no double mitigation" rule holds across
// the whole party, not just within one wearer: even if two different
// party members each wear a copy of one of these three items with a
// charge available, only one fires, and only that one consumes a charge.
const ALLY_PROTECTION_EFFECT_IDS = ["sang_sec_ie005_gatekeepers_stand", "sang_sec_ie010_protective_intercession", "sang_cu_ie010_officers_intercession"];
function hasAllyProtectionEffect(carrier) {
  // 2g: see hasOneHitMitigationEffect's own note above (always:sang_ally_protection).
  return ALLY_PROTECTION_EFFECT_IDS.some((id) => sourceActiveOn(carrier, { kind: "effect", id }));
}
// Enemy-side mirror of the reaction above: the player-side version only
// ever fires from resolveEnemyAttackOnAlly (an ENEMY hitting a PLAYER
// ally) — there was no symmetric path for an enemy protecting a FELLOW
// enemy from the PLAYER's own attack, which is exactly how Frontier
// Gatekeeper/Watch Captain are meant to use Gatekeeper's Stand/Protective
// Intercession when fighting alongside squadmates (Sanguivorum Security
// and Enforcement). Reuses the same ALLY_PROTECTION_EFFECT_IDS/
// hasAllyProtectionEffect check and the same allyProtectionCooldown/
// allyProtectionUsesThisCombat field convention — just scoped to
// state.combat.enemies instead of aliveAllies(state), and living on the
// enemy's own creatureObj (ticked in tickEnemyPassives below, reset for
// free each combat since every enemy creature object is rebuilt fresh by
// buildFightCreature). Folded silently into rollPlayerDamage's sangMit
// chain, consistent with every other mitigation multiplier already
// composed there (enemyOneHitMitigationMultiplier, enemyRepeatable
// MitigationMultiplier) — none of them emit a line; the player just sees
// the smaller final number.
function enemyAllyProtectionMultiplier(state, targetCreature) {
  if (!state.combat) return 1;
  for (const other of state.combat.enemies) {
    if (!other.alive || other.creatureObj === targetCreature) continue;
    const carrier = other.creatureObj;
    if (!hasAllyProtectionEffect(carrier)) continue;
    const cooldown = carrier.allyProtectionCooldown || 0;
    const uses = carrier.allyProtectionUsesThisCombat || 0;
    if (cooldown > 0 || uses >= 2) continue;
    carrier.allyProtectionCooldown = 5;
    carrier.allyProtectionUsesThisCombat = uses + 1;
    return 0.9;
  }
  return 1;
}
function applyAllyProtectionReaction(state, targetAlly, dmg) {
  // A downed (not dead) player has no agency left this fight (see
  // resolvePlayerDefeatOrDowned) — excluded as a candidate protector, same
  // as they're already excluded from enemy targeting.
  const candidates = [];
  if (!state.playerDowned) candidates.push(state);
  candidates.push(...aliveAllies(state).filter((a) => a !== targetAlly));
  for (const carrier of candidates) {
    if (!hasAllyProtectionEffect(carrier)) continue;
    const cooldown = carrier.allyProtectionCooldown || 0;
    const uses = carrier.allyProtectionUsesThisCombat || 0;
    if (cooldown > 0 || uses >= 2) continue;
    carrier.allyProtectionCooldown = 5;
    carrier.allyProtectionUsesThisCombat = uses + 1;
    const reduced = Math.round(dmg * 0.9);
    const protectorLine = carrier === state ? `You step in to take the edge off the blow aimed at ${targetAlly.name}.` : `${carrier.name} steps in to take the edge off the blow aimed at ${targetAlly.name}.`;
    return { dmg: reduced, lines: [protectorLine] };
  }
  return { dmg, lines: [] };
}


// Permanent, not "downed for this fight" — enemies inflicting genuine,
// lasting death is the whole point (see the file-header comment above).
// Their shared-inventory gear returns to the pack immediately (nothing
// about it requires the wearer to still be alive), leaving only their
// identity for the player to decide what becomes of, via parser.js's
// 'send <name> home'/'leave <name>' commands.
// ---- Phase 4 4a: Fading, the ally buffer before death (spec v0.2
// P4-2/P4-3) ----
// An ally at 0 HP falls and begins Fading instead of dying outright —
// standingAllies (alive AND NOT fading) is the new "can still act, can
// still carry the fight" set; aliveAllies (unchanged, just alive) keeps
// its existing meaning everywhere else (AoE attacks hit a fading ally
// normally -- Phase 4 4a §2 -- single-target enemy attacks weight one at
// FADING_TARGET_WEIGHT via pickEnemyAttackTarget below).
function standingAllies(state) {
  return (state.party || []).filter((a) => a.alive && !a.fading);
}

// Bug fix (2 Jan 2027), Bug 93: standingAllies (above) counts a summon
// (state.party entries carry a.summon true, engine/summons.js) as just
// as able to "carry the fight" as a real companion -- but a summon can
// never rally the player, and Summons and traps spec v0.2 §1.6 makes a
// summon fall the instant its owner does ("the owner falls -- all the
// owner's summons fall," fallOwnerSummons, right where
// resolvePlayerDefeatOrDowned's own standingAllies check below used to
// live). With only summons left beside the player, the old check still
// saw them as "standing," put the player down as if a companion could
// carry it, then immediately fell every one of those same summons --
// leaving no one who could ever rally the player and nothing that could
// trigger the party-wipe check either, since THAT check (
// checkPartyWipeOnLastAllyDown) also read standingAllies and kept
// seeing 0 only once the summons eventually died on their own, by
// which point playerDowned was already stuck true with no ally left to
// act -- the fight simply never ended. Used only where the question is
// "can someone else actually carry/rescue the player" (resolvePlayerDefeatOrDowned's
// down-vs-defeat branch, checkPartyWipeOnLastAllyDown) -- buildInitiativeOrder
// and the failed-flee skip loop still use standingAllies itself
// unchanged, since a summon still needs its own turn there.
function standingRealAllies(state) {
  return standingAllies(state).filter((a) => !a.summon);
}

// Fading has exactly one rule for death (below) -- "there's no bleeding
// out" -- so whatever harmful status an ally was carrying is cleared the
// instant it falls, same as a BESTIARY creature's own statuses never
// outlive it. tauntTurnsLeft is cleared here too: a fading ally can't
// hold a taunt, and its taunt ends when it falls (Phase 4 4a §2).
function clearAllyHarmfulStatuses(ally) {
  ally.statuses = {};
  ally.tauntTurnsLeft = 0;
}

// Bugfix (12 Dec, Tyler): the party-wipe check (player downed, no ally
// STANDING left to carry the fight) has to fire the instant the LAST
// standing ally stops standing -- whether that's by dying for real
// (killAlly) or by starting to Fade (startAllyFading, right below).
// Before this fix it only ran inside killAlly, so with the player down,
// enemies kept hitting an already-fading last ally -- spending its
// Resolve for nothing, since the fight was already over the moment it
// started fading -- until it actually died, before the wipe ever fired.
// One shared helper, called from both places the instant either one
// just removed the last standing ally, so neither can get out of sync
// with the other again. Returns the wipe's own lines (NOT including the
// caller's own "<name> falls[...]" line -- that stays the caller's,
// since killAlly's and startAllyFading's own opening lines read
// differently) if the wipe fired, or null if the fight isn't actually
// over (some ally is still standing, or the player isn't down).
// resolveFadingAlliesAtFightEnd's own loop picks up THIS ally too, as
// long as the caller hasn't already cleared its own .fading flag before
// calling this (startAllyFading never does; killAlly clears it first,
// since that ally really died, not faded).
function checkPartyWipeOnLastAllyDown(state) {
  if (!(state.playerDowned && state.combat && standingRealAllies(state).length === 0)) return null;
  const combat = state.combat;
  state.playerDowned = false;
  // Injury System v0.2 D12/O1: the last ally standing falling (dying or
  // fading, either way) is this engine's OTHER party-wipe trigger (the
  // first being a fresh lethal hit with no ally left, handled in
  // resolvePlayerDefeatOrDowned) -- inside a dungeon it's the Mugamiir
  // rescue, with the same injuries a win would have cost for every down
  // already banked this fight, applied before dungeonRescue nulls
  // state.combat (it reads combat.downs first), and resolveFadingAlliesAtFightEnd
  // carries every fading ally (including this one, if it's the one that
  // just started fading) out with them. dungeonRescue clears
  // state.combat itself -- don't also null it here, or the second clear
  // is a silent no-op at best.
  if (state.activeDungeon) {
    const injuryLines = applyInjuriesFromDowns(state, state, combat.downs);
    const fadingLines = resolveFadingAlliesAtFightEnd(state);
    const rescueMsg = dungeonRescue(state);
    return [...injuryLines, ...fadingLines, rescueMsg];
  }
  state.flags.pendingDeathCause = "combat";
  // Summons and traps spec v0.2 (22 Dec), §1.6: "the fight ends -- all
  // summons removed."
  clearAllSummons(state);
  state.combat = null;
  return [`Through the haze, you watch the last of them go down. There's no one left to carry you out of this, and nothing left in you to carry yourself.`];
}

// An ally reaching 0 HP falls and begins Fading. Resolve (FADING_RESOLVE,
// by allyType) was already set at fight start (startCombat) and is only
// ever spent once a hit actually lands while fading (resolveFadingHit,
// below) -- this just starts the state and reports what's left.
// fadeDamageType records the damage type of the hit that dropped it, for
// the "one more injury for having fallen" a win/successful flee/dungeon
// rescue applies (resolveFadingAlliesAtFightEnd). Bugfix (12 Dec): also
// runs the shared party-wipe check -- a fading ally never counted as
// "standing" (standingAllies), so if THIS one was the last ally still
// standing and the player is already down, the fight is over right now,
// not whenever this ally eventually dies for real.
function startAllyFading(state, ally, damageType) {
  ally.fading = true;
  ally.fadeDamageType = damageType;
  clearAllyHarmfulStatuses(ally);
  const fellLine = ally.resolve > 0
    ? `${ally.name} falls and begins to fade (Resolve ${ally.resolve}).`
    : `${ally.name} falls and begins to fade. The next hit will kill them.`;
  const wipeLines = checkPartyWipeOnLastAllyDown(state);
  return wipeLines ? [fellLine, ...wipeLines] : [fellLine];
}

// A hit that lands on an ALREADY-fading ally (any damaging hit or area
// hit -- Phase 4 4a §1/§2, "lands" meaning it reached this far, whatever
// the mitigated damage number came out to): Resolve > 0 spends one mark
// and inflicts one injury, from THIS hit's own damage type (not the
// original fall's) via the 36-injury table; Resolve 0 is the one death
// rule Fading has -- today's killAlly, Sanctuary choice and all,
// unchanged.
// Returns { lines, died } -- `died` is true only on a REAL kill (Resolve
// 0), so callers that gate onKill-passive processing on "this hit
// actually killed the ally" (pipeline.js's own three call sites) don't
// misfire it just because a hit started or continued Fading.
function resolveFadingHit(state, ally, damageType) {
  if (ally.resolve > 0) {
    ally.resolve -= 1;
    const typeToGroup = DAMAGE_TYPES_V2 ? DAMAGE_TYPE_TO_INJURY_GROUP_V2 : DAMAGE_TYPE_TO_INJURY_GROUP;
    const group = typeToGroup[damageType] || "trauma";
    const lines = applyOneInjuryToGroup(state, ally, group);
    lines.push(`${ally.name} is still fading (${ally.resolve} Resolve left).`);
    return { lines, died: false };
  }
  ally.fading = false;
  return { lines: killAlly(state, ally), died: true };
}

// Replaces the bare "if (ally.health <= 0) killAlly(...)" check at all
// three ally-damage call sites (pipeline.js's own applyAndReact ally-
// target body, applyAndReactReactionOnAlly, applyAndReactTickOnAlly —
// the DOT-tick case the handoff's own wording calls out separately): an
// already-fading ally being hit again goes through resolveFadingHit; a
// STANDING ally just dropped to 0 begins Fading instead of dying. A no-op
// ({ lines: [], died: false }) for an ordinary hit that didn't drop
// anyone to 0.
function resolveAllyHitOutcome(state, ally, damageType) {
  // Ability-tree engine rules, item 2 (18 Dec): "summons don't Fade."
  // A combatant flagged summon:true (construct/skeleton/familiar) is
  // destroyed outright at 0 Health -- never enters Fading, never rolls
  // an injury, and never counts toward the ally-loss limits. Checked
  // first, ahead of the ordinary ally routing below, so a summon never
  // falls into the Fading branch at all.
  if (ally.summon) {
    if (!ally.alive) return { lines: [], died: false }; // already destroyed -- a later hit on the same corpse no-ops, same guard ally.fading gives a real ally below
    if (ally.health <= 0) return { lines: destroySummon(state, ally), died: true };
    return { lines: [], died: false };
  }
  if (ally.fading) return resolveFadingHit(state, ally, damageType);
  if (ally.health <= 0) {
    // Tier 2 item 5 (23 Dec): the generalized survive-at-1 floor gets
    // first refusal here, exactly where checkDeathPrevention sits
    // relative to the player's own Fading-equivalent (downed) path --
    // always returns null today (no ally-holders cheat-death entry
    // exists), so this falls through to startAllyFading unchanged.
    const savedMsg = checkAllyDeathPrevention(state, ally);
    if (savedMsg) return { lines: [savedMsg], died: false };
    return { lines: startAllyFading(state, ally, damageType), died: false };
  }
  return { lines: [], died: false };
}

// Ability-tree engine rules, item 2 (18 Dec): a summon's own death --
// no Fading, no injury roll, no body-choice narrative (Sanctuary/leave
// is a companion/mercenary-only mechanic, killAlly's own domain), and
// deliberately NOT killAlly's own "ally.died" event -- every ally-loss
// tally (deathLog's recordDeath, the gear-return listener, and every
// sim harness's own companionDeaths/mercenaryDeaths counters) is wired
// to that one event, so emitting a DIFFERENT event here is exactly
// what keeps a summon's death from counting toward any of them, per
// the handoff's own "never counts toward the ally-loss limits."
// Summons and traps spec v0.2, Part 3 step 1 (22 Dec): widened with an
// optional `opts` so every later ending path (owner falls, a timed
// summon's expiry, fight end) can reuse this SAME function/event rather
// than inventing a parallel one -- the spec's own Bone Burst footnote
// ("a skeleton falling for any reason -- including expiry, or its
// owner falling -- counts as 'falls'") needs exactly one event a future
// ability can listen to, not three. `opts.reason` labels why (default
// "health", the original 0-HP case); `opts.silent` suppresses the
// narrative line for a quiet bulk cleanup (fight end) that shouldn't
// print one per summon; `opts.line` overrides the line for an ending
// that isn't "destroyed" (a timed expiry reads oddly with that word).
// Every existing 2-arg call site is untouched -- opts defaults to {}.
function destroySummon(state, summon, opts = {}) {
  summon.alive = false;
  summon.health = 0;
  Events.emit("summon.destroyed", { summon, state, reason: opts.reason || "health" });
  if (opts.silent) return [];
  return [opts.line || `${summon.name} is destroyed.`, ...triggerBoneBurstIfSkeletonFell(state, summon), ...triggerConstructResummonTimerIfConstructFell(state, summon, opts)];
}

// Summoner's Construct path (Mage advanced, 24 Dec): "Resummon 5 rounds
// after it's destroyed." Only a construct destroyed IN COMBAT (health
// reaching 0 -- opts.reason === "health", destroySummon's own default)
// starts a timer; one lost because its owner fell (opts.reason ===
// "ownerFell") or the fight simply ended (opts.silent, already
// short-circuited above) never does -- there's no benefit to a
// resummon in either case. Pushes one entry per fallen construct onto
// state.combat.player.constructResummonTimers (an array, not a single
// counter, since Twin Sentinels can have two constructs out at once and
// each should resummon independently on its own 5-round clock) --
// ticked down by tickConstructResummonTimers, called alongside
// tickSummonExpiries (pipeline.js).
function triggerConstructResummonTimerIfConstructFell(state, summon, opts) {
  if (!state.combat || summon.owner !== "player" || summon.summonKind !== "construct") return [];
  // Bug fix (2 Jan 2027), Bug 99: the normal 0-HP death path
  // (combat.js's own health<=0 branch above) calls destroySummon(state,
  // ally) with NO opts argument at all, so opts.reason is undefined --
  // not the literal string "health" destroySummon's own Events.emit
  // line defaults it to. That raw undefined !== "health" comparison
  // rejected EVERY ordinary in-combat construct death, the one case
  // this timer exists for, so a destroyed construct never resummoned.
  if (((opts && opts.reason) || "health") !== "health") return [];
  if (!((state.learnedNodes && state.learnedNodes.summon_construct) > 0)) return [];
  state.combat.player.constructResummonTimers = state.combat.player.constructResummonTimers || [];
  state.combat.player.constructResummonTimers.push({ roundsLeft: 5 });
  return [];
}

// Summoner (24 Dec): a construct's Health/Attack at the given rank of
// Summon Construct -- "rank 1 a single-piece suit with 50% of your max
// Health and Attack equal to 30% of your Magic; rank 2 a segmented suit
// with 65%/40%." Twin Sentinels rank 2's own "+20% max Health" (both
// constructs) is folded in here, not just at the initial cast, so a
// RESUMMONED construct (triggerConstructResummonTimerIfConstructFell's
// own timer, below) gets the same bonus a freshly-cast one would --
// it's a permanent passive on every construct you have, not a one-shot
// cast-time bonus.
function constructStatsForRank(state, rank) {
  const healthPct = [0.50, 0.65][Math.min(rank, 2) - 1];
  const atkPct = [0.30, 0.40][Math.min(rank, 2) - 1];
  let maxHealth = Math.max(1, Math.round(state.maxHealth * healthPct));
  const atk = Math.max(1, Math.round(stat(state, makePlayerCombatant(state), "magic") * atkPct));
  const twinRank = (state.learnedNodes && state.learnedNodes.twin_sentinels) || 0;
  if (twinRank >= 2) maxHealth = Math.round(maxHealth * 1.2);
  return { maxHealth, atk };
}

// Summoner's Summon Construct (24 Dec, "once per fight"): Twin
// Sentinels (any rank) doubles the count to 2, per its own "Summon
// Construct calls a second construct." Used both by the actual cast
// (applyTreeUtilityAbilityEffect's summonConstructForPlayer branch) and
// by a resummon timer expiring (tickConstructResummonTimers) -- a
// resummon only ever replaces ONE lost body (see that function's own
// header for why), so `count` defaults to 1 and the cast site is the
// only caller that passes 2.
function summonOnePlayerConstruct(state) {
  const rank = (state.learnedNodes && state.learnedNodes.summon_construct) || 0;
  if (!rank) return { created: false, lines: [] };
  const { maxHealth, atk } = constructStatsForRank(state, rank);
  return createSummon(state, { kind: "construct", name: "Animated Construct", health: maxHealth, maxHealth, atk, ownerRole: "player" });
}
function summonConstructsForPlayer(state, count) {
  const lines = [];
  for (let i = 0; i < count; i++) {
    const result = summonOnePlayerConstruct(state);
    lines.push(...result.lines);
    if (!result.created) break;
  }
  return lines;
}

// Summoner's Bind Familiars (24 Dec): "1/2 spirit familiars, each with
// 15% of your max Health and very high Agility, dealing 20% Magic as
// Frost damage to a random enemy each round." "Very high Agility" has
// no number in the doc -- picked as 2x the player's own current Agility
// (summons.js's own SUMMON_KIND_FACTORS.familiar.agi is already exactly
// 2.0 for this reason, snapshotted off the owner the same way every
// other summon stat is -- see that table's own header comment), the
// same order of magnitude Scout's own Agility-boosting actives
// (Quickstep/Blur, +2-20) operate in relative to a baseline, scaled up
// rather than left at parity since "very high" is explicitly meant to
// read as faster than the player, not merely fast. Swarm of Echoes (any
// rank) adds a third familiar on top of Bind Familiars' own 1/2; rank 2's
// own "+25% damage" is a flat outgoing modifier (modifiers.js), not a
// count change, so it isn't read here.
function summonFamiliarsForPlayer(state, rank) {
  const lines = [];
  const baseCount = [1, 2][Math.min(rank, 2) - 1];
  const swarmRank = (state.learnedNodes && state.learnedNodes.swarm_of_echoes) || 0;
  const count = baseCount + (swarmRank > 0 ? 1 : 0);
  const maxHealth = Math.max(1, Math.round(state.maxHealth * 0.15));
  // Deepened Bond (24 Dec): "your familiars deal 25%/30% Magic instead
  // of 20%" -- read at CAST time (bare node, no ability/modifiers field
  // of its own), the same snapshot-once convention every other summon
  // stat already follows (summons.js's own header).
  const deepenedBondRank = (state.learnedNodes && state.learnedNodes.deepened_bond) || 0;
  const atkPct = deepenedBondRank > 0 ? [0.25, 0.30][Math.min(deepenedBondRank, 2) - 1] : 0.20;
  const atk = Math.max(1, Math.round(stat(state, makePlayerCombatant(state), "magic") * atkPct));
  for (let i = 0; i < count; i++) {
    const result = createSummon(state, { kind: "familiar", name: "Spirit Familiar", health: maxHealth, maxHealth, atk, ownerRole: "player" });
    lines.push(...result.lines);
    if (!result.created) break;
  }
  return lines;
}

// Summoner's Standing Guard (24 Dec): "Your constructs draw
// single-target attacks aimed at your lowest-Health friendly." A
// NARROWER redirect than the existing player-taunt primitive
// (getForcedTaunt, pickEnemyAttackTarget's own first check above) --
// Standing Guard only intercepts an attack that would otherwise have
// landed on the CURRENT lowest-Health friendly, not every attack, so it
// can't just set tauntTurnsLeft on the construct. Implemented as a
// post-hoc redirect on pickEnemyAttackTarget's own RESULT (see that
// function's own thin-wrapper split below) rather than a change to its
// weighted-draw math, specifically to leave the "exactly one
// Math.random() call" invariant that function's own header is explicit
// about completely untouched -- this adds zero rolls.
function lowestHealthFriendlyForStandingGuard(state) {
  const candidates = [];
  if (!state.playerDowned) candidates.push({ ref: "player", pct: state.health / state.maxHealth });
  for (const a of aliveAllies(state)) candidates.push({ ref: a, pct: a.health / a.maxHealth });
  if (!candidates.length) return null;
  candidates.sort((x, y) => x.pct - y.pct);
  // A construct that happens to BE the lowest-Health friendly is its
  // own no-op redirect below (result.ally already points at it), not
  // excluded from candidacy here -- excluding it would wrongly make
  // the player "the lowest" by default whenever no other real ally is
  // out, regardless of the player's own actual relative Health.
  return candidates[0].ref;
}
function applyStandingGuardRedirect(state, result) {
  if (!((state.learnedNodes && state.learnedNodes.standing_guard) > 0)) return result;
  const guards = livingSummonsForOwner(state, "player").filter((s) => s.summonKind === "construct");
  if (!guards.length) return result;
  const lowest = lowestHealthFriendlyForStandingGuard(state);
  if (!lowest) return result;
  const targetIsLowest = (result.kind === "player" && lowest === "player") || (result.kind === "ally" && result.ally === lowest);
  if (!targetIsLowest) return result;
  return Object.assign({}, result, { kind: "ally", ally: guards[0] });
}

// Necromancer's Bone Burst (24 Dec): "when one of your skeletons
// falls, it bursts for 60% Magic as Necrotic damage to its row" --
// hooked here rather than via the Events.emit just above, since
// Events' own header comment is explicit that a handler's return value
// is never collected ("if a caller needs output text... call the
// function directly instead"), and this needs to both print lines and
// deal real damage. destroySummon's own opts.silent early-return above
// already keeps this from firing during clearAllSummons' fight-end
// cleanup (state.combat is gone by then anyway -- the guard below is
// for the same reason, belt and suspenders). Reuses resolveEnemyDotTick
// (the same self-contained "deal a precomputed flat amount, bypassing
// outgoing modifiers" path reflectDamageToAttacker already uses) once
// per living enemy in the fallen skeleton's row -- "blight" is borrowed
// here purely as resolveEnemyDotTick's own damage-TYPE key (Blight's
// own STATUS_EFFECTS entry already declares damageType: "necrotic",
// enemyabilities.js), not as the Blight debuff itself; no debuff or DoT
// is applied by this, only a one-time burst.
function triggerBoneBurstIfSkeletonFell(state, summon) {
  if (!state.combat || summon.owner !== "player" || summon.summonKind !== "skeleton") return [];
  if (!((state.learnedNodes && state.learnedNodes.bone_burst) > 0)) return [];
  const row = summon.position && summon.position[0];
  if (!row) return [];
  const actor = makePlayerCombatant(state);
  const rawDmg = Math.max(1, Math.round(stat(state, actor, "magic") * 0.6));
  const lines = [`${summon.name} bursts apart in a wave of grave-cold rot.`];
  for (const enemySlot of [...state.combat.enemies]) {
    if (!state.combat) break;
    if (!enemySlot.alive || !enemySlot.position || enemySlot.position[0] !== row) continue;
    const idx = state.combat.enemies.indexOf(enemySlot);
    const tick = resolveEnemyDotTick(state, enemySlot, idx, "tickStatusEnemy", (creature, edmg) => `${withThe(creature.name, true)} takes ${edmg} necrotic damage from the blast.`, state.combat.activeIndex, rawDmg, "blight");
    lines.push(...tick.lines);
  }
  return lines;
}

// Fight-end survival for every ally still fading when the fight ends in
// the party's favor (win, successful flee, or the Mugamiir dungeon
// rescue) — Phase 4 4a §1's own "the party carries them out" rule: 1 HP,
// its own already-taken injuries plus one MORE for having fallen at all
// (P4-5), using the damage type of the hit that actually dropped it
// (fadeDamageType, set by startAllyFading). Called from every one of
// those three exit points, before anything nulls state.combat — same
// timing applyInjuriesFromDowns' own callers already need, and safe
// regardless since this only reads/writes state.party, never
// state.combat. (Out of scope, unchanged, per the handoff: the scripted
// Thalvora ambush's own "a successful flee costs Hadrian his life" rule,
// engine/arena.js's markHadrianLostInAmbush — that's a quest-flag loss on
// an ally who was never actually recruited into state.party for that
// fight, so it can never interact with Fading at all; recorded here as
// the one known exception, since there's no Phase 4 catalogue doc yet.)
function resolveFadingAlliesAtFightEnd(state) {
  const lines = [];
  const typeToGroup = DAMAGE_TYPES_V2 ? DAMAGE_TYPE_TO_INJURY_GROUP_V2 : DAMAGE_TYPE_TO_INJURY_GROUP;
  for (const ally of state.party || []) {
    if (!ally.fading) continue;
    const group = typeToGroup[ally.fadeDamageType || "physical"] || "trauma";
    lines.push(...applyOneInjuryToGroup(state, ally, group));
    ally.fading = false;
    ally.fadeDamageType = null;
    ally.health = 1;
    lines.push(`${ally.name} is carried out, battered but breathing.`);
  }
  return lines;
}

function killAlly(state, ally) {
  ally.alive = false;
  ally.fading = false;
  ally.pendingBodyChoice = true;
  Events.emit("ally.died", { ally, state });
  // The last ally STANDING falling while the player is downed
  // (resolvePlayerDefeatOrDowned) is the true, final end of the fight —
  // the player has no one left to carry them, and there's no one left
  // standing to decide what becomes of the dead. Bugfix (12 Dec): shares
  // checkPartyWipeOnLastAllyDown with startAllyFading now (see that
  // helper's own header) instead of checking this inline, so the two
  // paths can't disagree about when the fight is actually over.
  const wipeLines = checkPartyWipeOnLastAllyDown(state);
  if (wipeLines) return [`${ally.name} falls.`, ...wipeLines];
  return [
    `${ally.name} falls.`,
    `You'll need to decide what becomes of them — 'send ${ally.name.split(" ")[0]} home' to carry the body to the Sanctuary, or 'leave ${ally.name.split(" ")[0]}' to let them go. Revival won't be easy, but it isn't impossible ('sanctuary' explains how).`,
  ];
}

// Listener: an ally's gear returns to the shared pack the instant they
// fall — nothing about it requires the wearer to still be alive, and it
// doesn't contribute anything to what's printed, so it's a clean first
// real listener rather than staying hardwired inside killAlly itself.
// Listener: every ally death goes on the run's permanent deathLog
// (engine/state.js) — including ones later left behind, which otherwise
// left no trace anywhere once the body was dealt with.
Events.on("ally.died", ({ ally, state }) => {
  recordDeath(state, { kind: "ally", defId: ally.defId, name: ally.name, relationship: ally.relationship || 0 });
});

Events.on("ally.died", ({ ally, state }) => {
  for (const slot of EQUIP_SLOTS) {
    if (slot === "trinkets") {
      state.inventory.push(...ally.equipment.trinkets);
      ally.equipment.trinkets = [];
    } else if (ally.equipment[slot]) {
      state.inventory.push(ally.equipment[slot]);
      ally.equipment[slot] = null;
    }
  }
});

// Aggressive stance: pile onto whichever enemy the player is currently
// targeting, using the same Accuracy-vs-Agility hit check as everything
// else, and a damage roll loosely scaled off the ally's own Attack — not
// routed through rollPlayerDamage, since that formula is threaded through
// with player-only Divine Regalia/Legendary/Mythic bonuses that have
// nothing to do with an ally's own gear.
// Smuggler's Guard (SANG-CU-IE006, Smuggler's Guard Buckler) / Commander's
// Poise (SANG-CU-IE011, Commander's Insignia): both react to a damaging
// hit landing on the WEARER by shaving 10% off that same hit's final
// damage — Smuggler's Guard is a repeatable cooldown-gated reaction (CD4
// wearer turns, ticked in tickEnemyPassives); Commander's Poise is a
// single once-per-combat consumption. Multiplicative with each other on
// the rare creature wearing both (not a codex-stated interaction either
// way). Shared by rollPlayerDamage and allyAggressiveAction — the two
// places something else's damage against an enemy creature is computed.
function sangCuDefenderMitigation(creature) {
  // 2g: dispatched unconditionally (source:{kind:"always"}) from
  // modifiers.js's own always:sang_cu_defender_mitigation entry -- the
  // real gate lives here, by design (both ids' own cooldown/once-flag
  // consumption must happen regardless, same reasoning as Storm
  // Barrier/Stonewarden). Swapped the raw hasEffect for sourceActiveOn.
  let mult = 1;
  if (sourceActiveOn(creature, { kind: "effect", id: "sang_cu_ie006_smugglers_guard" }) && !(creature.smugglersGuardCooldown > 0)) {
    creature.smugglersGuardCooldown = 4;
    mult *= 0.9;
  }
  if (sourceActiveOn(creature, { kind: "effect", id: "sang_cu_ie011_commanders_poise" }) && !creature.commandersPoiseUsed) {
    creature.commandersPoiseUsed = true;
    mult *= 0.9;
  }
  return mult;
}

// Defensive stance: weaken the active enemy's attack rather than damage
// it — reuses Disarm's own enemyAtkPenalty field (a flat, lasting
// reduction to effectiveEnemyAtk), capped so a long fight can't let it
// stack into "the enemy can no longer hurt you at all."
function allyDefensiveAction(state, ally) {
  const combat = state.combat;
  const target = combat.enemies[combat.activeIndex];
  if (!target || !target.alive) return [];
  // Brace, generalized: Defensive stance deals no damage at all — the
  // ally's own "no-damage action" equivalent to the player's Feint/
  // Stoneskin, same as a dmgMult: 0 enemy active. Banked against whatever
  // hits this ally next (see allyAggressiveAction/resolveEnemyAttackOnAlly).
  runOnActionUsed(ally, "ally", { holder: ally, role: "ally", actionTags: ["appliesBraceDefense"] });
  const cap = 6;
  if ((target.enemyAtkPenalty || 0) >= cap) {
    return [`${ally.name} keeps ${withThe(target.creatureObj.name, false)} off balance.`];
  }
  target.enemyAtkPenalty = (target.enemyAtkPenalty || 0) + 1;
  return [`${ally.name} disrupts ${withThe(target.creatureObj.name, false)}'s footing, weakening its attack.`];
}

// Support stance: mend whoever's lowest on health, player included — in
// Phase 1 that's almost always the player, since enemies can't hurt
// allies yet, but the comparison is written generally so it keeps working
// once Phase 2 lets allies take damage too.
function allySupportAction(state, ally) {
  // Brace, generalized — see allyDefensiveAction's own copy of this
  // comment; Support stance is this ally's other no-damage action.
  runOnActionUsed(ally, "ally", { holder: ally, role: "ally", actionTags: ["appliesBraceDefense"] });
  const candidates = [{ isPlayer: true, hp: state.health, maxHp: state.maxHealth }].concat(
    aliveAllies(state)
      .filter((a) => a !== ally)
      .map((a) => ({ isPlayer: false, ref: a, hp: a.health, maxHp: a.maxHealth }))
  );
  candidates.sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp);
  const target = candidates[0];
  if (target.hp >= target.maxHp) return [`${ally.name} keeps watch — no one needs mending.`];
  const amount = Math.ceil(target.maxHp * 0.15);
  if (target.isPlayer) {
    const { healed, lines } = applyHeal(state, amount);
    return [`${ally.name} tends to your wounds, mending ${healed} health.`, ...lines];
  }
  const healed = applyHealing(makeAllyCombatant(target.ref), amount, "ally_support", { state });
  return [`${ally.name} tends to ${target.ref.name}'s wounds, mending ${healed} health.`];
}

// Ages cooldowns and status-effect durations by one turn, and applies any
// active burn/bleed damage (Fire's Ignite; Deep Cut). Called at the start
// of whichever combat action actually executes (not on rejected/invalid
// attempts, which don't consume a turn). Returns lines for anything that
// happened, and the caller must check state.combat.hp afterward — burn or
// bleed alone can finish a creature off before the player's own action
// resolves. Burn and Bleed tick independently and don't interact.
// Kabal Discipline's Practiced Forms (23 Dec): "+1 round faster
// recharge" for any of YOUR OWN tree abilities (keyed by nodeId, same
// as every other key in combat.cooldowns) whose own BASE cooldown
// clears this rank's threshold (5+ at rank 1, 4+ at rank 2); capstones
// (tier 4) are excluded per the doc. Reads the node's OWN declared
// cooldown/cooldownByRank[0] (the ability's rank-1 base, never the
// rank the player actually has it trained to) -- Counterspell's own
// 5/4 CD-by-rank still reads its rank-1 base of 5 here, consistently.
// Harmless/0 for every key that isn't a learned tree node (every other
// class, companion/tactic cooldowns, etc.).
function practicedFormsExtraDecrement(state, nodeId) {
  const rank = (state.learnedNodes && state.learnedNodes.practiced_forms) || 0;
  if (!rank) return 0;
  const node = findAnyClassTreeNode(nodeId);
  if (!node || node.tier >= 4 || !node.ability) return 0;
  const baseCooldown = node.ability.cooldown || (node.ability.cooldownByRank && node.ability.cooldownByRank[0]);
  if (!baseCooldown) return 0;
  const threshold = rank >= 2 ? 4 : 5;
  return baseCooldown >= threshold ? 1 : 0;
}
function beginTurn(holder) {
  const state = holder;
  const combat = state.combat;
  const lines = [];
  // Kabal Discipline's Counterspell (23 Dec): "this round" -- an armed-
  // but-unconsumed Counterspell fizzles at the start of the player's
  // own next turn, rather than lingering into a later round. Harmless
  // when it's false already (every other class).
  combat.player.counterspellArmed = false;
  // M2 close-out (30 Nov): param renamed state -> holder -- genuinely
  // player-only (this function never touches an ally/enemy; those have
  // their own separate tick functions). `const state = holder` alias
  // keeps the rest of this large function unchanged.
  // Avatar of Freedom (Regalia of the Endless Horizon 6pc) and Avatar of
  // Creation (Regalia of the Eternal Forge 6pc): both speed up cooldown
  // recovery for their own 4-round windows — read BEFORE the decrement
  // below, so the window's final round still gets the faster recovery.
  // Blessing of the Hour (Regalia of the Eternal Hour 2pc): the same
  // extra-decrement bonus, but only every 4th round — combat.player.actionCounter
  // hasn't been incremented for THIS round yet (that happens further down,
  // via applyHeartwoodVitality), so "+1" here predicts what it's about to
  // become.
  // Blessing of the Hour / Living Forge: migrated (2e-3, 25 Nov) -- see
  // modifiers.js's own set:Regalia of the Eternal Hour:2/effect:living_forge
  // entries. The hasSetTier/hasEffect presence reads below moved to
  // hasModifier; the modulus condition, the decrement formula, and the
  // completion-counting loop itself all stay exactly inline.
  const blessingOfTheHourRound = hasModifier(holder, "player", "set:Regalia of the Eternal Hour:2") && (combat.player.actionCounter + 1) % 4 === 0;
  const cooldownDecrement = combat.player.avatarOfFreedomTurns > 0 || combat.player.avatarOfCreationTurns > 0 || blessingOfTheHourRound ? 2 : 1;
  let livingForgeCompletions = 0;
  const livingForgeActive = hasModifier(holder, "player", "effect:living_forge");
  for (const key of Object.keys(combat.cooldowns)) {
    const before = combat.cooldowns[key];
    if (before > 0) {
      combat.cooldowns[key] = Math.max(0, before - cooldownDecrement - practicedFormsExtraDecrement(state, key));
      if (livingForgeActive && combat.cooldowns[key] === 0) livingForgeCompletions += 1;
    }
  }
  lines.push(...runHookEntry("effect:living_forge", state, "player", { state, holder: state, role: "player", livingForgeCompletions }));
  // Avatar of Time (Regalia of the Eternal Hour 6pc): "buff durations no
  // longer decrease" for its window — scoped to these 3 shared buff-turn
  // fields, the same "temporary stat bonus" scope Blessing of Creation
  // already uses.
  const avatarOfTimeFreezesBuffs = combat.player.avatarOfTimeTurns > 0;
  if (combat.player.defBuffTurns > 0 && !avatarOfTimeFreezesBuffs) combat.player.defBuffTurns -= 1;
  if (combat.player.atkBuffTurns > 0 && !avatarOfTimeFreezesBuffs) combat.player.atkBuffTurns -= 1;
  if (combat.player.magicBuffTurns > 0 && !avatarOfTimeFreezesBuffs) combat.player.magicBuffTurns -= 1;
  if (combat.player.avatarOfPassingTurns > 0) combat.player.avatarOfPassingTurns -= 1;
  if (combat.player.avatarOfFateTurns > 0) combat.player.avatarOfFateTurns -= 1;
  if (combat.player.avatarOfWarTurns > 0) combat.player.avatarOfWarTurns -= 1;
  if (combat.player.avatarOfKnowledgeTurns > 0) {
    combat.player.avatarOfKnowledgeTurns -= 1;
    if (combat.player.avatarOfKnowledgeTurns === 0) combat.player.knowledgeBuffAmount = 0;
  }
  if (combat.player.avatarOfDevotionTurns > 0) combat.player.avatarOfDevotionTurns -= 1;
  if (combat.player.avatarOfChaosTurns > 0) {
    combat.player.avatarOfChaosTurns -= 1;
    if (combat.player.avatarOfChaosTurns === 0) {
      combat.player.avatarOfChaosAtkBonus = 0;
      combat.player.avatarOfChaosDefBonus = 0;
      combat.player.avatarOfChaosMagicBonus = 0;
      combat.player.avatarOfChaosKnowledgeBonus = 0;
    }
  }
  if (combat.player.avatarOfEnduranceTurns > 0) {
    combat.player.avatarOfEnduranceTurns -= 1;
    if (combat.player.avatarOfEnduranceTurns === 0) {
      combat.player.avatarOfEnduranceAtkBonus = 0;
      combat.player.avatarOfEnduranceDefBonus = 0;
    }
  }
  if (combat.player.avatarOfFreedomTurns > 0) combat.player.avatarOfFreedomTurns -= 1;
  // Elemental Sovereignty (First Sword's Regalia 10pc, exclusive):
  // refresh-only, no stack — granted/refreshed in useElementAbility's
  // water case, decayed here at the same once-per-round cadence every
  // other player-side "Turns" buff above already uses.
  if (combat.player.sovereigntyTurnsLeft > 0) combat.player.sovereigntyTurnsLeft -= 1;
  // Avatar of Creation (Regalia of the Eternal Forge 6pc): the +40%
  // Attack/Magic buff (via the shared atk/magicBuffTurns fields) expires
  // normally above, but the PERMANENT +2-per-attack/+2-per-spell stacks
  // it grows (see rollPlayerDamage) deliberately do NOT reset here when
  // the window ends — "permanently," per the source text.
  if (combat.player.avatarOfCreationTurns > 0) combat.player.avatarOfCreationTurns -= 1;
  if (combat.player.avatarOfRenewalTurns > 0) combat.player.avatarOfRenewalTurns -= 1;
  if (combat.player.unyieldingWallCooldown > 0) combat.player.unyieldingWallCooldown -= 1;
  tickModifierCooldown(state, "player", "effect:timeless_guard");
  // Avatar of Time (Regalia of the Eternal Hour 6pc): "when the effect
  // ends, all cooldowns resume from whatever value they would have
  // naturally reached" is simplified here to "cooldowns simply remain at
  // 0" instead — reconstructing a parallel shadow-cooldown ledger just
  // to restore the exact natural value would be a bespoke, one-off
  // tracking system for a minor edge case; this is a deliberate,
  // documented simplification (slightly favors the player) rather than
  // that added complexity.
  if (combat.player.avatarOfTimeTurns > 0) combat.player.avatarOfTimeTurns -= 1;
  if (combat.player.damageReductionTurns > 0) combat.player.damageReductionTurns -= 1;
  if (combat.player.calmWatersTurns > 0) combat.player.calmWatersTurns -= 1;
  if (combat.player.evasionTurns > 0) combat.player.evasionTurns -= 1;
  // Battle Tempered (Divine Regalia — Armor of the First Legion): every
  // round spent in combat grants +1 Attack/+1 Defense, capped +10/+10.
  // Unconditional per-action, unlike Living Steel's every-3rd-action gate.
  runHookEntry("effect:battle_tempered", state, "player", { state, holder: state, role: "player" });
  // Unwavering Devotion (Divine Regalia — Vestments of Boundless
  // Devotion): every round survived grants +2 Magic, capped +20 (10
  // stacks) — Battle Tempered's exact shape, one stat instead of two.
  // "Losing combat resets the effect" is automatically true here: every
  // new fight starts this counter fresh at 0 regardless of how the last
  // one ended.
  runHookEntry("effect:unwavering_devotion", state, "player", { state, holder: state, role: "player" });
  // Winds of Change (Divine Regalia — Garments of the Wandering Breeze): at
  // the start of every round, replace last round's random +6 stat bonus
  // with a freshly rolled one (Attack/Defense/Magic/Knowledge, equally
  // likely) — four mutually exclusive fields so exactly one is ever
  // nonzero at a time, rather than an independent per-stack timer. Its
  // re-roll always favors the player (there's no "no bonus" outcome), so
  // it also counts as "a random effect favors you" for Twist of Fate.
  // 2g: swapped the raw hasEffect for sourceActiveOn -- still needed here
  // even though runHookEntry below has its own internal gate, since the
  // onFavorableRoll fan-out on the next line has no gate of its own.
  if (sourceActiveOn(holder, { kind: "effect", id: "winds_of_change" })) {
    lines.push(...runHookEntry("effect:winds_of_change", state, "player", { state, holder: state, role: "player" }));
    lines.push(...runReactionHook("applyAndReact.onFavorableRoll", state, "player", { state, holder: state, role: "player" }));
  }
  // Burn/Bleed tick per-enemy, not just against whoever's currently
  // targeted — igniting one wolf and then switching to another shouldn't
  // silently freeze the first one's burn. playerTargetIndex is the enemy
  // the player is actually fighting (set before this loop runs); if some
  // OTHER, non-active enemy's DOT finishes it off mid-tick, resolveKill's
  // own "advance to a survivor" logic gets overridden back to
  // playerTargetIndex right after, since the player's real target is still
  // alive and shouldn't change just because an unrelated pack member died.
  const playerTargetIndex = combat.activeIndex;
  for (let i = 0; i < combat.enemies.length; i++) {
    const e = combat.enemies[i];
    if (!e.alive) continue;
    // Enemy status system, spec v0.2, step 2: burn/bleed/chill/stun now
    // live in e.statuses (applied by fireOnHit/deepCutApply/frostOnHit/
    // tryApplyEnemyStun and synergy.js's own burn amplifiers), ticked here
    // at exactly the same per-round point the four separate blocks this
    // replaced used to run at -- same formula names (tickBurnEnemy/
    // tickBleedEnemy), same fixed burn-then-bleed-then-chill order, same
    // silent burn/bleed expiry and exact Chilled/Frozen thaw wording (see
    // ENEMY_STATUS_EXPIRY_LINE, enemystatus.js).
    // Bug fix (31 Dec 2026), Bug 27: `statusResult.killed` used to `continue`
    // past tickEnemyPassives below whenever Burning (not Bleed) was what
    // finished the enemy off -- a faithfully-reproduced legacy asymmetry
    // (the old burn block's own `if (burnResult.killed) continue;` skipped
    // tickEnemyPassives/the hp<=0 dispatch below; the old bleed block had
    // no such continue). resolveKill (applyAndReactTickOnEnemy, pipeline.js)
    // already runs identically for EITHER DOT the instant it finishes the
    // enemy off, so by this point the enemy is just as dead either way --
    // this `continue` only ever decided whether tickEnemyPassives itself
    // (an ability-cooldown/self-buff-decay tick with no effect on an enemy
    // that will never act again) ran on an already-dead enemy. Removed so
    // a burn kill ticks it the same way a bleed kill already did.
    const statusResult = tickEnemyStatusBag(state, e, i, playerTargetIndex);
    lines.push(...statusResult.lines);
    if (statusResult.comboEnded) return lines;
    // Enemy Ability Engine: this creature's own self-buff countdown and
    // recurring Health-based/regen passives — same per-enemy, every-round
    // cadence as burn/bleed above.
    lines.push(...tickEnemyPassives(state, e));
    if (e.hp <= 0 && e.alive) {
      combat.activeIndex = i;
      lines.push(...resolveKill(state, e.creatureObj));
      if (!state.combat) return lines;
      if (i !== playerTargetIndex && combat.enemies[playerTargetIndex] && combat.enemies[playerTargetIndex].alive) {
        combat.activeIndex = playerTargetIndex;
      }
    }
  }
  // Enemy Ability Engine: the player's own active statuses (Bleed, Venom,
  // Constrict, Pinned, ...) tick the same way, right after every enemy's
  // own burn/bleed/passive upkeep above. tickPlayerStatuses handles its
  // own death-check per DOT tick internally (mirroring the enemy-side
  // burn/bleed loop above), so nothing further is needed here.
  lines.push(...tickPlayerStatuses(state));
  // combatOngoing, not a bare health check: a downed (not dead) player
  // must not freeze everything below for the rest of the fight — ally
  // buff/status ticks and combat.player.actionCounter (several cadence-based
  // effects read it) need to keep advancing exactly as if the player
  // were still standing, even though the player themselves isn't acting.
  if (!combatOngoing(state)) return lines;
  // Crafted-potion buffs (playerBuffs) and any ally's own (companion.js's
  // tickAllyBuffs) age down the same way, once per round.
  lines.push(...tickPlayerBuffs(state));
  // Ally Protection Reaction's own CD5 cooldown — ticks here, the one
  // per-round point that runs unconditionally for the player and every
  // living ally regardless of kit (tickCompanionCombatTimers below only
  // ever runs for a kit-bearing ally, i.e. Hadrian, which this effect is
  // explicitly NOT restricted to).
  if ((state.allyProtectionCooldown || 0) > 0) state.allyProtectionCooldown -= 1;
  // Tier 2 item 4 (23 Dec): the player's own taunt (Bulwark's Challenge,
  // Spellblade's Bastion of the Rivers, Summoner's Standing Guard),
  // ticked the same unconditional, every-round, not-kit-gated way as
  // allyProtectionCooldown just above -- tickCompanionCombatTimers'
  // own ally.tauntTurnsLeft decrement only ever runs for a kit-bearing
  // ally, which the player obviously never is.
  if (combat.player.tauntTurnsLeft > 0) combat.player.tauntTurnsLeft -= 1;
  // Bulwark's Challenge rank 1 (23 Dec): the single-target half of the
  // same taunt, ticked the same way -- clears singleTauntCreature once
  // its own 2 rounds run out so a stale reference can't still match a
  // LATER fight's differently-built creature object.
  if (combat.player.singleTauntTurnsLeft > 0) {
    combat.player.singleTauntTurnsLeft -= 1;
    if (combat.player.singleTauntTurnsLeft === 0) combat.player.singleTauntCreature = null;
  }
  // Onslaught's Unending Onslaught (23 Dec): ticked the same
  // unconditional, every-round way as every other timed combat.player
  // window above.
  if (combat.player.unendingOnslaughtTurnsLeft > 0) combat.player.unendingOnslaughtTurnsLeft -= 1;
  // Kar'Mhal's Rite's Kar'Mhal's Chosen (23 Dec): ticked the same way --
  // "when it ends, lose 20% of max Health" fires on the tick that
  // brings the window to 0, read off the node's own rank (the field is
  // generic; the penalty % isn't, so it's resolved here by rank rather
  // than a second generic field).
  if (combat.player.karMhalChosenTurnsLeft > 0) {
    combat.player.karMhalChosenTurnsLeft -= 1;
    if (combat.player.karMhalChosenTurnsLeft === 0) {
      lines.push(...applySelfHealthCost(state, Math.ceil(state.maxHealth * 0.2)));
    }
  }
  // Skirmisher's Untouchable (23 Dec): ticked the same way -- its own
  // two effects (the dodge-chance buff, and Countercut firing uncapped
  // at full damage on every dodge) both just READ untouchableTurnsLeft
  // directly (tree:skirmisher:dodge_chance_buff, maybeRiposte), so no
  // second field is needed here.
  if (combat.player.untouchableTurnsLeft > 0) combat.player.untouchableTurnsLeft -= 1;
  // Kabal Discipline's Hand of the Kabal (23 Dec): ticked the same way
  // -- both of its own effects (the +15/25% spell-damage modifier,
  // calculateDamage.outgoing; the guaranteed second-element rider,
  // pipeline.js's appliesRiderChance dispatch) just READ
  // handOfTheKabalTurnsLeft directly.
  if (combat.player.handOfTheKabalTurnsLeft > 0) combat.player.handOfTheKabalTurnsLeft -= 1;
  // Bug fix (2 Jan 2027), Bug 73: Evocation's Elemental Avatar
  // (abilitytrees.js, selfTimedField) set elementalAvatarTurnsLeft to 3
  // on cast but was never added to this per-round decrement list --
  // every reader of the field (appliesRiderChanceGuaranteedWhileField/
  // damageBonusPctByRankOfNodeWhileField, actions.js) only ever checks
  // "> 0," so with no tick the window silently never expired and the
  // guaranteed rider + damage bonus lasted for the rest of the fight
  // instead of 3 rounds. Same plain decrement shape as every other
  // selfTimedField window above -- both its own effects just read the
  // field directly, so no expiry side effect is needed here.
  if (combat.player.elementalAvatarTurnsLeft > 0) combat.player.elementalAvatarTurnsLeft -= 1;
  // Wildcasting's Unbound (24 Dec capstone): same decrement-with-expiry-
  // side-effect shape as avatarOfKnowledgeTurns/avatarOfChaosTurns
  // above -- while active, wildcastingStrainCap (combat.js) reads this
  // directly and returns Infinity; the moment it naturally expires,
  // "you're Exhausted and Strain resets" fires here, the doc's own
  // stated price for the window, not a side door around Exhaustion.
  if (combat.player.unboundTurnsLeft > 0) {
    combat.player.unboundTurnsLeft -= 1;
    if (combat.player.unboundTurnsLeft === 0) {
      resetCounter(combat.player, "wildcastingStrain");
      combat.player.mustSkipNextAction = true;
    }
  }
  // Slipstream's Gone in the Mist (24 Dec capstone): same decrement-
  // with-expiry shape as unboundTurnsLeft just above. concealed is set
  // true once, at cast time, and held true for the whole window --
  // "attacking doesn't break it" needs no extra handling, since the
  // ONLY two things that ever clear combat.player.concealed today
  // (endConcealmentOnTaunt; pipeline.js's own pendingNextAttackBuff-
  // consumption sites, Aunel's "ends when you attack") are both gated
  // on something this window's own cast never sets -- cleared here the
  // moment the window naturally ends, the doc's own "Concealed for
  // 1/2 rounds."
  if (combat.player.goneInTheMistTurnsLeft > 0) {
    combat.player.goneInTheMistTurnsLeft -= 1;
    if (combat.player.goneInTheMistTurnsLeft === 0) combat.player.concealed = false;
  }
  // Nightblade's Master of Shadows (24 Dec capstone): the same decrement-
  // with-expiry shape as goneInTheMistTurnsLeft just above, and for the
  // identical reason -- alsoSetsTrueField holds .concealed true for the
  // whole window (useTreeUtilityAbility, applyTreeUtilityAbilityEffect's
  // own selfTimedField dispatch), and pipeline.js's own new
  // maybeBreakNightbladeConcealmentOnAttack already exempts this exact
  // field, so "Concealment itself cannot break" needs no extra code
  // here either -- only the natural end-of-window clear does.
  if (combat.player.masterOfShadowsTurnsLeft > 0) {
    combat.player.masterOfShadowsTurnsLeft -= 1;
    if (combat.player.masterOfShadowsTurnsLeft === 0) combat.player.concealed = false;
  }
  // Nightblade's Creeping Dread (24 Dec): "each round you're Concealed,
  // the active enemy's Accuracy drops 5/8%, stacking." Modeled as a
  // real, stacking enemy-side status (creeping_dread, enemyabilities.js)
  // rather than a bespoke counter -- applyEnemyStatus's own refresh-vs-
  // stack handling (enemystatus.js) already does exactly "reapply
  // refreshes duration, stacks up to maxStacks" for free, the same
  // mechanism Bleed/Venom/Constrict already lean on, so a round where
  // Concealed drops and comes back doesn't lose progress as long as the
  // previous stacks haven't actually expired (turns: 2 -- one missed
  // round of reapplication is forgiven, two in a row decays it).
  // Deliberately uncapped at a high maxStacks (STATUS_EFFECTS' own
  // table) rather than pre-nerfed -- the doc's own "Playtest watch
  // items" names this exact snowball ("can make a single enemy nearly
  // unable to act") as something Tyler wants to SEE in the playtest
  // pass, not something this tree should quietly cap away first.
  if (combat.player.concealed && (state.learnedNodes.creeping_dread || 0) > 0) {
    const statusId = state.learnedNodes.creeping_dread >= 2 ? "creeping_dread_2" : "creeping_dread";
    const slot = activeEnemySlot(combat);
    if (slot) applyEnemyStatus(slot, statusId, { turns: 2, appliedBy: "player" });
  }
  // Berserker's Frenzy (24 Dec): the same decrement-with-expiry-side-
  // effect shape as unboundTurnsLeft/goneInTheMistTurnsLeft above --
  // "Rage empties when it ends" is the doc's own stated price for the
  // window, applied the instant it naturally expires (resetCounter,
  // Tier 2 item 6's own primitive), not a side door around it.
  if (combat.player.frenzyTurnsLeft > 0) {
    combat.player.frenzyTurnsLeft -= 1;
    if (combat.player.frenzyTurnsLeft === 0) resetCounter(combat.player, "rage");
  }
  // Juggernaut's Iron Mountain (24 Dec): plain decrement, no expiry
  // side effect -- the 20% reduction it gates (tree:warrior:
  // iron_mountain_reduction, modifiers.js) just stops applying once
  // this hits 0.
  if (combat.player.ironMountainTurns > 0) combat.player.ironMountainTurns -= 1;
  // Riftwalker's Rend the Veil (24 Dec capstone): plain decrement, no
  // expiry side effect -- the back-row-melee-penalty bypass it gates
  // (backRowMeleeOutgoingMultiplier, formation.js) just stops applying
  // once this hits 0, same shape as ironMountainTurns just above.
  if (combat.player.rendTheVeilTurns > 0) combat.player.rendTheVeilTurns -= 1;
  // Juggernaut's Iron Hide (24 Dec): see applyPlatingGain's own header
  // for why this reuses tempHealth directly rather than a new field.
  // Bug fix (31 Dec 2026), Bug 34: applyPlatingGain (below) reads
  // combat.player.bracedForImpactTurns to decide whether THIS round's
  // Plating gain doubles. That decrement used to run right here, BEFORE
  // applyPlatingGain was ever called -- so by the time applyPlatingGain
  // checked it, the window it was supposed to be reading had already
  // ticked down to 0, and the double never fired. Moved the decrement
  // below applyPlatingGain's own call, the same ordering Titan's
  // Stride's own (correct) decrement already uses relative to this
  // same read.
  lines.push(...applyPlatingGain(state));
  if (combat.player.bracedForImpactTurns > 0) combat.player.bracedForImpactTurns -= 1;
  // Juggernaut's Titan's Stride (24 Dec capstone): decrement-with-expiry,
  // same shape as unboundTurnsLeft/goneInTheMistTurnsLeft/frenzyTurnsLeft
  // above -- maxHealth has no modifier hook (see titansStrideHealthBonusApplied's
  // own field comment), so the +20/30% max Health half of this window is
  // reversed by exactly subtracting back the flat amount that was added
  // on cast, clamping current health down if it now exceeds the lowered
  // max (same convention recomputeStats's own header already documents
  // for an unequipped +Health item: "clamped to the new max afterward").
  if (combat.player.titansStrideTurns > 0) {
    combat.player.titansStrideTurns -= 1;
    if (combat.player.titansStrideTurns === 0 && combat.player.titansStrideHealthBonusApplied) {
      state.maxHealth -= combat.player.titansStrideHealthBonusApplied;
      clampPlayerHealthToMax(state);
      combat.player.titansStrideHealthBonusApplied = 0;
    }
  }
  // Hunt Master's Run Them Down (24 Dec capstone): plain decrement, no
  // expiry side effect -- rollToHitPlayerActor/critMultiplier just stop
  // seeing the override once this hits 0.
  if (combat.player.runThemDownTurns > 0) combat.player.runThemDownTurns -= 1;
  aliveAllies(state).forEach((ally) => {
    lines.push(...tickAllyBuffs(ally, state));
    // R1b: an ally's own actionCounter -- the direct parallel of
    // combat.player.actionCounter (incremented once per round by
    // applyHeartwoodVitality, below), unblocking the whole
    // actionCounter-cadence family (Hunter's Instinct, Temporal Echo,
    // Foreseen Strike, Calming Presence, Blessing of Valor, Commanding
    // Presence, Lasting Foundation, Work Refines) for an ally. Lives
    // directly on the ally record (modifierStateHost's own bare-holder
    // resolution), incremented only while the ally is alive -- aliveAllies
    // already filters this loop to alive allies, so a downed ally's own
    // counter simply pauses, the ally-side equivalent of combatOngoing's
    // guard a few lines above protecting the player's increment. Ever
    // Forward (actionTypeHistory, a rolling window of action TYPES, not
    // this counter) stays player-only: an ally only ever has one action
    // type (its basic swing), so "three different action types in a row"
    // has no meaning for one -- confirmed moot, not merely deferred.
    ally.actionCounter = (ally.actionCounter || 0) + 1;
    if ((ally.allyProtectionCooldown || 0) > 0) ally.allyProtectionCooldown -= 1;
    // R1b (27 Nov): the Avatar of Devotion/Chaos/Endurance/Renewal window
    // fields this slice generalized live directly on the ally record
    // (modifierStateHost's own bare-holder resolution for a non-player
    // role) -- decremented here, the ally-side equivalent of beginTurn's
    // own combat.player.avatarOfXTurns decrements a few lines above this
    // function's own start. Only these 4 fields: the other ~10 Avatar-of-X
    // members (and every other combat.player.*Turns field) stay
    // player-only until a later R1b slice generalizes them too.
    if (ally.avatarOfDevotionTurns > 0) ally.avatarOfDevotionTurns -= 1;
    if (ally.avatarOfEnduranceTurns > 0) ally.avatarOfEnduranceTurns -= 1;
    if (ally.avatarOfRenewalTurns > 0) ally.avatarOfRenewalTurns -= 1;
    if (ally.avatarOfChaosTurns > 0) ally.avatarOfChaosTurns -= 1;
    if (ally.avatarOfFreedomTurns > 0) ally.avatarOfFreedomTurns -= 1;
    if (ally.avatarOfWarTurns > 0) ally.avatarOfWarTurns -= 1;
    if (ally.avatarOfCreationTurns > 0) ally.avatarOfCreationTurns -= 1;
    // R1b slice 6: Passing/Fate/Knowledge/Time's own window fields --
    // same ally-side decrement pattern as the 10 above.
    if (ally.avatarOfPassingTurns > 0) ally.avatarOfPassingTurns -= 1;
    if (ally.avatarOfFateTurns > 0) ally.avatarOfFateTurns -= 1;
    if (ally.avatarOfKnowledgeTurns > 0) {
      ally.avatarOfKnowledgeTurns -= 1;
      if (ally.avatarOfKnowledgeTurns === 0) ally.knowledgeBuffAmount = 0;
    }
    if (ally.avatarOfTimeTurns > 0) ally.avatarOfTimeTurns -= 1;
    // R1b: Timeless Guard's own cooldown, the ally-side counterpart of
    // the player's own tickModifierCooldown call a few lines above.
    tickModifierCooldown(ally, "ally", "effect:timeless_guard");
    // R1b: Lasting Foundation / Work Refines -- turn.start has no generic
    // ally fan-out (every entry on it is dispatched BY KEY from this same
    // function), so these two need their own explicit ally-side call,
    // the same pattern Avatar of Renewal's per-round heal would need if
    // that were ever generalized too (not part of this slice).
    lines.push(...runHookEntry("effect:lasting_foundation", ally, "ally", { state, holder: ally, role: "ally" }));
    runHookEntry("effect:work_refines", ally, "ally", { state, holder: ally, role: "ally" });
    // R1b slice 11: Heartwood Vitality -- same actionCounter-cadence,
    // explicit-ally-dispatch pattern as Lasting Foundation/Work Refines
    // just above.
    lines.push(...runHookEntry("set:Heartwood:6", ally, "ally", { state, holder: ally, role: "ally" }));
    lines.push(...tickAllyStatuses(state, ally));
  });
  // tickAllyStatuses' own DOT tick can call killAlly, whose party-wipe
  // branch (the player already downed, and this the last living ally)
  // nulls state.combat — same "a kill mid-loop can end the fight" case
  // the enemy-DOT loop above already guards for (combat.enemies' own
  // "if (!state.combat) return lines;"), just reached from the ally side
  // instead. Everything below this point reads combat.player.actionCounter
  // (applyHeartwoodVitality re-reads state.combat itself, fresh, so the
  // `combat` local captured at the top of this function going stale
  // doesn't save it) and crashes without this same early-return.
  if (!combatOngoing(state)) return lines;
  // Endless Bloom (Divine Regalia — Seed of First Dawn): a 5-round
  // Regeneration HoT set up once at combat start (see startCombat),
  // ticked here identically in shape to burn/bleed but healing instead of
  // damaging — routed through applyHeal so Flourishing Soul/Overflowing
  // Life/Living Current all still apply to it.
  lines.push(...runHookEntry("always:endless_bloom_tick", state, "player", { state, holder: state, role: "player" }));
  // Blessing of Renewal (Regalia of the First Bloom 2pc): an unconditional
  // 3% max Health heal at the start of every round, for as long as the set
  // bonus is active — no duration or once-per-fight gate, unlike Endless
  // Bloom above.
  lines.push(...runHookEntry("set:Regalia of the First Bloom:2", state, "player", { state, holder: state, role: "player" }));
  lines.push(...applyHeartwoodVitality(state));
  lines.push(...runHookEntry("effect:living_steel", state, "player", { state, holder: state, role: "player" }));
  // Lasting Foundation (Divine Regalia — Keystone of Endurance): at the end
  // of every third combat round, restore 10% max Health — reuses the same
  // combat.player.actionCounter Heartwood Vitality/Calming Presence already read,
  // checked right after applyHeartwoodVitality has incremented it for
  // this round.
  lines.push(...runHookEntry("effect:lasting_foundation", state, "player", { state, holder: state, role: "player" }));
  // Work Refines (Divine Regalia — Ring of Endless Labor): every third
  // action permanently grants +2 Attack/+2 Magic, capped at +20/+20 (10
  // triggers) — the same actionCounter cadence Lasting Foundation/
  // Heartwood Vitality already read.
  runHookEntry("effect:work_refines", state, "player", { state, holder: state, role: "player" });
  // Flowing Waters (Divine Regalia — Tidecaller): restore 3% max Health at
  // the end of every round — its "3% Mana" half is a no-op, the same
  // standing limitation cited for every other Mana-flavored clause (this
  // engine has no Mana resource).
  lines.push(...runHookEntry("effect:flowing_waters", state, "player", { state, holder: state, role: "player" }));
  // Patient Current (Divine Regalia — Sandals of the River): every
  // second round spent in combat, ease a random currently-cooling-down
  // Ability/Tactic by 1 turn — the same random-pick-and-ease pattern
  // Universal Understanding/Twist of Fate already established.
  lines.push(...runHookEntry("effect:patient_current", state, "player", { state, holder: state, role: "player" }));
  // Avatar of Renewal (Regalia of the Endless Tide 6pc): restore 10% max
  // Health at the end of every round during its 4-round window. Its
  // "automatically cleanse one negative effect each round" clause is
  // inert — no negative-status mechanic exists on the player side — and
  // its "every healing effect also restores an equal amount of Mana"
  // clause is a no-op for the same Mana-resource reason as Flowing Waters.
  lines.push(...runHookEntry("always:avatar_of_renewal_heal", state, "player", { state, holder: state, role: "player" }));
  // Companion cooldown/buff-turn bookkeeping ages down every round
  // regardless of whether (or when) an ally's own action actually lands —
  // allies now take their action as part of the Speed-ordered initiative
  // split (resolveSpeedInitiative/resolveRemainingInitiativeActions, both
  // called by every action function right after this one returns), not
  // here.
  if (state.combat) tickCompanionCombatTimers(state);
  return lines;
}

// ---- Injury System v0.2, §4/§5: applying the downs a survived fight
// leaves behind ----
//
// Called exactly once per fight, from every "the player survived this"
// exit point (resolveKill's victory branch, attemptFlee's successful
// flee, and — O1 — the Mugamiir dungeon rescue fired from either
// resolvePlayerDefeatOrDowned's or killAlly's own party-wipe branch,
// treated as a survived fight for injury purposes even though it's also
// a rescue) — NEVER from a true, un-rescued defeat (D11: injuries only
// apply if you survive). `downs` is state.combat.downs, read by the
// caller before state.combat is nulled (dungeonRescue nulls it itself).
function applyInjuriesFromDowns(state, holder, downs) {
  const lines = [];
  // Damage Types spec v1.0 step 2 follow-ups, A1 (off by default): the
  // new 12-group table/roster once DAMAGE_TYPES_V2 is on, instead of
  // the old 6-group one -- js/data/damagetypes.js's INJURY_GROUPS_V2/
  // DAMAGE_TYPE_TO_INJURY_GROUP_V2.
  const typeToGroup = DAMAGE_TYPES_V2 ? DAMAGE_TYPE_TO_INJURY_GROUP_V2 : DAMAGE_TYPE_TO_INJURY_GROUP;
  for (const damageType of downs || []) {
    // T9: First River never causes an injury (and is never displayed) --
    // only reachable at all once DAMAGE_TYPES_V2 is on and something
    // actually sets playerLastHitType to it.
    if (DAMAGE_TYPES_V2 && damageType === FIRST_RIVER) continue;
    // Judgment call: every real call site always sets playerLastHitType
    // to one of the known keys (physical/bleed/the 8 ELEMENTS keys, or
    // under the switch, a real DAMAGE_TYPES member) before a down can be
    // pushed, so this fallback is only a defensive guard against a
    // stale/unmapped value, never expected to fire.
    const group = typeToGroup[damageType] || "trauma";
    lines.push(...applyOneInjuryToGroup(state, holder, group));
  }
  return lines;
}

// Phase 4 4a (P4-5): generalized to take a `holder` (state itself for the
// player, or an ally record) instead of always reading/writing
// state.injuries -- allies get the same 3-slot/minor-severe/upgrade-on-
// repeat rules the player always has, just against holder.injuries.
// Phrasing branches on holder === state (the player's own "Your X" /
// "You come away with...") vs an ally ("<Name>'s X" / "<Name> comes away
// with..."), everything else byte-identical to the player-only version
// this replaces. `state.day` is still read for acquiredDay regardless of
// holder -- it's a world-calendar value, not a per-character one.
function applyOneInjuryToGroup(state, holder, group) {
  const isPlayer = holder === state;
  const subjectPossessive = isPlayer ? "Your" : `${holder.name}'s`;
  const subjectName = isPlayer ? "You" : holder.name;
  // A1 (off by default): INJURY_GROUPS_V2's own slots are already full
  // ids (no "<group>_" prefix to prepend) -- see that table's own
  // comment for why (it's what lets Frostbite keep its legacy id while
  // moving groups).
  const groupDef = DAMAGE_TYPES_V2 ? INJURY_GROUPS_V2[group] : INJURY_GROUPS[group];
  const groupSlotIds = DAMAGE_TYPES_V2 ? groupDef.slots : groupDef.slots.map((s) => group + "_" + s);
  // Rule 2: already have a minor injury in this group -> upgrade it.
  const minorInGroup = holder.injuries.find((inj) => groupSlotIds.includes(inj.id) && inj.severity === "minor");
  if (minorInGroup) {
    minorInGroup.severity = "severe";
    return [`${subjectPossessive} ${injurySlotName(minorInGroup.id).toLowerCase()} worsens — it's severe now.`];
  }
  // Rule 3: fewer than 3 injuries held -> add a new minor from this
  // group, skipping any slot you already hold (a severe one in this
  // same group that rule 2 didn't match, i.e. no minor sibling to
  // upgrade).
  if (holder.injuries.length < INJURY_MAX_SLOTS) {
    const available = groupSlotIds.filter((id) => !holder.injuries.some((inj) => inj.id === id));
    if (available.length) {
      const id = available[Math.floor(Math.random() * available.length)];
      holder.injuries.push({ id, group, severity: "minor", acquiredDay: state.day, sourceDamageType: null, fieldTreated: false });
      return [`${subjectName} come${isPlayer ? "" : "s"} away with a new injury: ${injurySlotName(id)} (minor).`];
    }
    // Edge case the spec's own rule 3 doesn't literally cover: fewer than
    // 3 injuries held overall, but EVERY slot in this specific group is
    // already taken (and, since rule 2 above already failed, all of them
    // are severe — a 2-slot group can reach this with just 2 total
    // injuries). Judgment call: fall through to rule 4's upgrade
    // behavior rather than silently dropping the down.
  }
  // Rule 4: upgrade a minor injury to severe — same group if possible,
  // otherwise a random one elsewhere. (Reachable both "normally," with 3
  // injuries already held, and via the rule-3 fallback just above.)
  const sameGroupMinor = holder.injuries.find((inj) => groupSlotIds.includes(inj.id) && inj.severity === "minor");
  const anyMinor = sameGroupMinor || holder.injuries.filter((inj) => inj.severity === "minor");
  const target = sameGroupMinor || (Array.isArray(anyMinor) && anyMinor.length ? anyMinor[Math.floor(Math.random() * anyMinor.length)] : null);
  if (target) {
    target.severity = "severe";
    return [`${subjectPossessive} ${injurySlotName(target.id).toLowerCase()} worsens — it's severe now.`];
  }
  // No minor injury exists anywhere to upgrade (every held injury is
  // already severe). Per the real-time 7th-fall check in
  // resolvePlayerDefeatOrDowned, injuryLoad can never reach 6 without
  // that check killing the player first, so this should be unreachable
  // for the player -- an ally has no equivalent hard cap (Fading's
  // Resolve is the ally death rule, not injuryLoad), so this is a real,
  // reachable no-op for a heavily-injured ally rather than purely
  // defensive.
  return [];
}

// Elder Bark's plain 1-HP save prevents an otherwise-fatal hit, once per
// fight — checked wherever state.health has just dropped to 0 or below,
// in place of the usual "Everything goes dark" line.
function checkDeathPrevention(state) {
  if (state.health > 0) return null;
  // Bug fix (2 Jan 2027), Bug 94: a barrier-break reflect (Retaliating
  // Ward, triggerRetaliatingWardIfBarrierBroke -- combat.js) can kill
  // the enemy that just landed THIS SAME lethal hit, and if it was the
  // last one standing, that kill's own victory resolution already ran
  // and nulled state.combat before pipeline.js's own post-hit
  // `if (state.health <= 0)` check gets here -- there's no fight left
  // to prevent a death FOR (the encounter already ended, won), but
  // every cheatDeath behavior below (elderBarkSave/lastStandSave/
  // betweenWorldsSave/avatarOfFateSave/...) unconditionally reads
  // ctx.holder.combat.player, crashing instead of just declining to
  // fire. Bailing out here before ever dispatching the hook leaves
  // every real (combat still live) case completely unchanged.
  if (!state.combat) return null;
  const combat = state.combat;
  // The Grand Ovum (engine/arena.js): a non-lethal arena bout was never
  // going to kill anyone regardless — checked first, ahead of every real
  // cheat-death effect below, so a friendly match doesn't spend one of
  // those precious per-fight charges surviving something that was never
  // actually lethal.
  const arenaResult = maybeArenaNonLethalLoss(state);
  if (arenaResult) return arenaResult;
  // Ability-tree engine rules, item 1 (18 Dec): step 5, the survive-at-1
  // floor is once per fight PER COMBATANT, ACROSS ALL SOURCES -- not
  // once per source. Elder Bark:6/Last Stand/Between Worlds/Avatar of
  // Fate/Avatar of Devotion (the cheatDeath chain, modifiers.js) each
  // already have their own per-source used-flag, but nothing stopped a
  // SECOND, different source from firing after a first one already
  // saved this same fight -- this one shared flag closes that gap
  // without touching any of those five entries' own when/behavior.
  // Read/write directly against combat.player (not modifierStateHost --
  // this function is player-only, and some narrow unit fixtures build
  // a bare `state.combat` stub with no `.player` sub-object at all;
  // treating that as "nothing to track" is correct, since real
  // gameplay always has one, from startCombat onward).
  const floorHost = combat && combat.player;
  if (floorHost && floorHost.cheatDeathFloorUsed) return null; // the floor already spent itself this fight -- fall through to the real resolution below
  const cheatDeathHit = firstStop(runHook("cheatDeath", state, "player", { state, holder: state, role: "player" }));
  let msg = cheatDeathHit ? cheatDeathHit.msg : null;
  if (msg) {
    if (floorHost) floorHost.cheatDeathFloorUsed = true;
    const followup = runHookEntry("set:Regalia of the Eternal Heart:6:avatar_of_devotion_followup", state, "player", { state, holder: state, role: "player" });
    if (followup.length) msg += " " + followup[0];
  }
  // The Mugamiir Safor's dungeon rescue USED to have its own unconditional
  // fallback branch right here, firing the instant a lethal hit landed
  // inside a dungeon — before resolvePlayerDefeatOrDowned (below) ever
  // got a chance to check whether an ally could carry the fight instead.
  // That's exactly the bug Injury System v0.2 D12 calls out: a party
  // inside a dungeon could never go down at all, and any lethal hit on
  // the player ended the run outright. The rescue's real trigger is now
  // "the whole party has wiped" (no living ally AND the player has just
  // taken a lethal hit), which only resolvePlayerDefeatOrDowned's own
  // party-wipe branch (and killAlly's matching one) can actually
  // determine — so it moved there, and nothing here calls dungeonRescue
  // for a lethal-hit-triggered rescue anymore. checkTrapDeathPrevention's
  // OWN direct dungeonRescue call (for a Trap room failure, outside
  // combat/this function entirely) is unrelated and unchanged.
  return msg;
}

// Engine Build List Tier 2 item 5 (23 Dec): "make the floor flag per
// combatant" -- generalizes checkDeathPrevention's own registry
// dispatch (runHook("cheatDeath", ...), already generic over holder/
// role) to any ally, for Bulwark's The Last Wall, Offerendi's Martyr's
// Resolve, Rider's mount floor. runHook already filters registry
// entries by their own declared `holders` array, so the player's 5
// existing cheat-death gear entries (every one holders: ["player"])
// never fire here -- this is a safe no-op today, the same way
// checkDeathPrevention itself is a no-op for a player with none of
// that gear equipped. The shared, cross-source used-flag lives
// directly on the ally record (ally.cheatDeathFloorUsed, reset per
// fight in startCombat's own ally loop, same `delete` convention as
// tempHealth) rather than combat.player -- same contract, different
// holder. Called from resolveAllyHitOutcome, right where it's about to
// start an ally Fading; a future ability registers itself with
// holders: ["ally"] and starts dispatching here with no further engine
// change.
function checkAllyDeathPrevention(state, ally) {
  if (ally.health > 0) return null;
  if (ally.cheatDeathFloorUsed) return null;
  const cheatDeathHit = firstStop(runHook("cheatDeath", ally, "ally", { state, holder: ally, role: "ally" }));
  if (!cheatDeathHit) return null;
  ally.cheatDeathFloorUsed = true;
  return cheatDeathHit.msg;
}

// The single entry point every lethal-hit-on-the-player call site uses in
// place of the old `checkDeathPrevention(state) || "Everything goes
// dark."` idiom. Gear-based cheat-death (checkDeathPrevention, above)
// still gets first refusal, completely unchanged. Once that's exhausted,
// Injury System v0.2 §2 runs, in order: the 7th-fall injury death, then
// knocked down (if at least one ally is still standing to carry the
// fight), then the party-wipe branch (dungeon rescue, or real defeat).
//
// `state.playerDowned` itself is the single flag that keeps the fight
// going without the player afterward (see combatOngoing, pickEnemyAttackTarget,
// resolveDownedRound, killAlly, resolveKill, and main.js's own end-of-
// command check) — set once here, the moment it happens, never touched
// by this function again. A null return means "nothing new to print" —
// either an already-downed player's Health sitting at <=0 is being
// rechecked incidentally by some other code path (DOT ticks, a reflect
// passive, ...) with no fresh thing to announce, or a true solo defeat
// already got its one line from a different branch below.
function resolvePlayerDefeatOrDowned(state) {
  // Bug fix (2 Jan 2027), Bug 94: same root cause as checkDeathPrevention's
  // own new guard just above (which this function calls first,
  // immediately below) -- the fight can already be fully over (most
  // often a win, via a barrier-break reflect killing the last enemy in
  // the very same exchange) before this function ever runs. Nothing
  // below this point is meaningful -- or even safe -- against a
  // state.combat that's already gone (e.g. the activeDungeon branch's
  // own unconditional combat.player.playerLastHitType read) -- checked
  // first, ahead of even the health check, since a fight that's
  // already over makes the player's own post-hit Health moot either way.
  if (!state.combat) return null;
  const saved = checkDeathPrevention(state);
  if (saved) return saved;
  if (state.health > 0) return null; // the gear check itself only ever acts on a lethal hit; nothing lethal happened here after all
  if (state.playerDowned) return null; // already knocked down earlier this same fight — don't re-trigger or re-print
  const combat = state.combat;
  const pendingDowns = combat && combat.downs ? combat.downs.length : 0;
  // §2 step 2: the 7th fall. injuryLoad (persistent, from past fights) +
  // pendingDowns (this fight's own downs, not yet turned into injuries)
  // reaching 6 means this lethal hit would be a 7th survivable down — it
  // isn't survivable. Final, even inside a dungeon (D3): this is the
  // player's own death from accumulated injuries, not a party wipe, so
  // the Mugamiir rescue never gets a say. (>= rather than spec's literal
  // == as a defensive margin — injuryLoad+pendingDowns should never
  // legitimately exceed 6, since this same check already gates every
  // down that could have pushed it past that.)
  if (injuryLoad(state) + pendingDowns >= INJURY_MAX_LOAD) {
    state.flags.pendingDeathCause = "injuries";
    return `This fall isn't like the others. Everything you've already survived catches up with you at once, and this time your own body is what gives out — not the fight.`;
  }
  // §2 step 3: down, if at least one ally can carry the fight. Phase 4
  // 4a: standingAllies, not aliveAllies — a fading ally can't act and
  // doesn't count as able to carry anything (Phase 4 4a §1's own "Fading
  // allies count as not standing," replacing this check's old "no ally
  // alive" condition). The down's own damage type (playerLastHitType,
  // set at whichever call site actually landed this hit) is banked now,
  // for applyInjuriesFromDowns to turn into a real injury IF this fight
  // is ultimately survived (D11) — never applied here, never applied at
  // all if the run ends in a true defeat instead.
  if (standingRealAllies(state).length > 0) {
    state.playerDowned = true;
    if (combat) {
      combat.downs = combat.downs || [];
      combat.downs.push(combat.player.playerLastHitType || "physical");
    }
    // Summons and traps spec v0.2 (22 Dec), §1.6: "the owner falls
    // (death or defeat) -- all the owner's summons fall." A down is the
    // one case that DOESN'T go on to null state.combat (the fight
    // continues with the player's allies carrying it), so this is the
    // one spot clearAllSummons' own fight-end cleanup below would never
    // reach -- fallOwnerSummons is called here for its side effect.
    // Bug fix (2 Jan 2027), Bug 103: fallOwnerSummons's own return (each
    // fallen summon's line, plus a skeleton's own Bone Burst explosion
    // text) used to be discarded outright -- every one of this
    // function's 9 call sites only ever pushes/joins its return as a
    // single line, so the summons' own narrative is folded into that
    // same string (space-joined, same convention the dungeon-rescue
    // branch below already uses) rather than returned separately.
    const summonFallLines = fallOwnerSummons(state, "player");
    return [`The hit takes everything out of you — you go down hard, the world swimming, and there's nothing left in you to answer it with. Your allies close ranks and keep fighting; whatever happens next isn't yours to decide.`, ...summonFallLines].join(" ");
  }
  // §2 step 4: party wipe — no ally STANDING to carry the fight, whether
  // solo from the start, every ally has since fallen, or every ally left
  // is fading (Phase 4 4a). D12/O1: inside a dungeon this is the
  // Mugamiir rescue, and the rescue costs the SAME injuries a win would
  // have for every down already banked this fight (applied before
  // dungeonRescue nulls state.combat, since that's what holds the downs
  // list) — on top of the rescue's own loot/gold cost, never instead of
  // it. Phase 4 4a: the rescue carries any still-fading ally out too,
  // with their own injuries (resolveFadingAlliesAtFightEnd). Anywhere
  // else, it's the real, permanent end — no survival, so D11 means no
  // injuries (for the player OR a fading ally) either.
  // D14: the wipe-causing hit itself — the one that just landed with no
  // ally left to catch it — counts as a down too, same as any other;
  // it was never pushed onto combat.downs (step 3 above is the only
  // place that happens, and it didn't run this time), so it's appended
  // here instead of being silently dropped. The step-2 check already
  // guaranteed injuryLoad+pendingDowns < INJURY_MAX_LOAD before this
  // point, so adding exactly one more down here can't push the result
  // past INJURY_MAX_LOAD (6) — the cap D14 asks for falls out for free.
  if (state.activeDungeon) {
    const downsIncludingWipeHit = (combat && combat.downs ? combat.downs : []).concat([combat.player.playerLastHitType || "physical"]);
    const injuryLines = applyInjuriesFromDowns(state, state, downsIncludingWipeHit);
    const fadingLines = resolveFadingAlliesAtFightEnd(state);
    const rescueMsg = dungeonRescue(state);
    return [...injuryLines, ...fadingLines, rescueMsg].join(" ");
  }
  state.flags.pendingDeathCause = "combat";
  return `Everything goes dark.`;
}

// Counterpart to checkDeathPrevention, for a lethal Trap room failure —
// traps resolve outside state.combat entirely (engine/dungeon.js), and
// every branch above unconditionally reads combat.xxx for its own
// per-fight "used" flag, so calling checkDeathPrevention there would
// throw. This only ever checks the one save that doesn't need a fight in
// progress: the Mugamiir Safor's dungeon rescue. Equipment/Regalia
// cheat-deaths (Elder Bark, Last Stand, ...) don't apply here — they're
// framed as combat saves, and have nowhere safe to store their per-fight
// flag without one.
function checkTrapDeathPrevention(state) {
  if (state.health > 0) return null;
  if (state.activeDungeon) return dungeonRescue(state);
  return null;
}

// Some enemy on-hit-taken passives (Quills-style reflect, Residual
// Memory-style counter — applyEnemyOnHitTakenPassives, called from deep
// inside rollPlayerDamage) deal damage straight to state.health with no
// checkDeathPrevention call of their own: rollPlayerDamage only ever
// returns a number, and every other silent side effect threaded through
// it (Soul Leech, Avatar of War's lifesteal, ...) only ever heals, so
// nothing there has ever needed one before. If that reflect alone was
// lethal, and the round's own retaliation afterward happens to miss or
// get evaded (every one of those branches returns out of
// resolveEnemyAttackOnPlayer before it ever reaches its own
// state.health <= 0 check), nothing else catches it — the fight would
// otherwise sit at 0 Health with combat still active, forever. Every
// action that can deal damage to an enemy (and so risk triggering one of
// these passives) calls this once, right before its own final return, as
// a last-resort net alongside the checks that already run inline
// wherever a hit is applied directly.
function checkReflectDeath(state, out) {
  if (state.health > 0) return out;
  // In combat, this now goes through resolvePlayerDefeatOrDowned (same as
  // every other lethal-hit call site) rather than checkDeathPrevention
  // directly, so a reflect/counter passive that lands the killing blow
  // can also knock the player down instead of ending the run outright —
  // and, if the player went down earlier THIS SAME action from a
  // different hit, correctly prints nothing a second time rather than a
  // redundant "Everything goes dark." Outside combat (a trap's own reflect-
  // style failure), there are no allies to fall back on, so
  // checkTrapDeathPrevention's plain solo handling is unchanged.
  const msg = state.combat ? resolvePlayerDefeatOrDowned(state) : (checkTrapDeathPrevention(state) || `Everything goes dark.`);
  if (msg) out.push(msg);
  return out;
}

// The Mugamiir Safor's guaranteed rescue (per Tyler): strips only what
// was gained THIS run (existing belongings are untouched), charges the
// guild's own fee on top, and wakes the player at an inn in the nearest
// city offering rest service — a real Dijkstra walk of the connections
// graph (engine/travel.js's findNearestLocation), not an assumption that
// every dungeon sits next to one. "Awaken" is read as a real night's
// rest, not a bare 1-HP cheat-death: free lodging, a full heal, and the
// same 8-hour time cost (and fatigue-clearing) as a normal night's sleep
// — the Safor's own fee is what's actually charged, not the room.
function dungeonRescue(state) {
  const dungeon = state.activeDungeon;
  for (const item of dungeon.lootGainedThisRun) {
    const idx = state.inventory.indexOf(item);
    if (idx >= 0) state.inventory.splice(idx, 1);
  }
  state.gold = Math.max(0, state.gold - dungeon.goldGainedThisRun);
  // First-pass, flagged as unverified during the handoff review — expect
  // a follow-up balance pass once this has actually been played.
  const fee = dungeon.difficulty * 50;
  state.gold = Math.max(0, state.gold - fee);
  const nearest = findNearestLocation(dungeon.entryLocation, (id, loc) => loc.isCity && effectiveServices(loc).includes("rest"));
  state.activeDungeon = null;
  // The player has just been physically pulled out of the dungeon, so
  // whatever fight was in progress ends here too — otherwise a second
  // pack member's retaliation later in this same round would find the
  // rescue already spent and the player un-saveable a second time. Every
  // loop that iterates multiple enemies/DOT ticks within one player action
  // already checks `!state.combat` as its stop condition for exactly this
  // reason (see resolveRemainingInitiativeActions, resolveSpeedInitiative,
  // tickPlayerStatuses, beginTurn).
  // Summons and traps spec v0.2 (22 Dec), §1.6: "the fight ends -- all
  // summons removed."
  clearAllSummons(state);
  state.combat = null;
  state.health = state.maxHealth;
  advanceTime(state, 480, "dungeon rescue");
  state.lastSleptDay = state.day;
  if (nearest) {
    state.location = nearest.id;
    state.subLocation = null;
  }
  const townName = nearest ? LOCATIONS[nearest.id].name : "the nearest town";
  return `The Mugamiir Safor pull you from the dark, ${fee} gold poorer for it — you wake at an inn in ${townName}, everything you found down there left behind.`;
}

// Resolves the enemy's retaliation for this turn, respecting Force's stun,
// Air's evasion window/Evasive Release's one-shot charges, and Earth's
// defense buff. Shared by every action that lets the enemy hit back on a
// normal (non-fatal) turn. Enemy mages (creature.element set) counter with
// magic instead of a physical attack stat, and their element is checked
// against the player's own active element (if any) through the same
// matchup table used for the player's own casts — so the strengths/
// weaknesses run both directions (state is deliberately NOT passed to
// elementMultiplier here, since the enemy is the attacker in this call —
// Fragmenta's set bonus only strengthens the PLAYER's own outgoing matchup
// advantage, never the enemy's).
//
// Returns { lines, damage } instead of just lines — callers use `damage`
// to check for Riposte (which fires on a zero-damage retaliation). `extraDef`
// is an optional one-shot Defense bonus for THIS call only (Guarded Strike,
// Brace) — it never persists beyond this single retaliation.
// Player Abilities Engine Build List item 5 (temporary Health buffers, 23
// Dec): a generic grant, usable for the player (holder.tempHealth ==
// combat.player.tempHealth) or an ally (holder.tempHealth lives directly
// on the ally record -- js/data/modifiers.js's own overflowingLifeConvert
// comment already anticipated this exact shape). "One buffer per friendly,
// the larger applies" (the Fragmenta Ability Tree Framework's defensive-
// stacking rule, Warding's own barriers -- Ward/Jury-Rigged Ward/Self-Ward/
// Sanctum, none built yet): granting a NEW buffer never stacks onto an
// existing one, it only raises it if the new amount is bigger. Overflowing
// Life (Regalia of the First Bloom 4pc) is a separate, pre-existing, ADDITIVE
// mechanic (modifiers.js writes combat.player.tempHealth directly, never
// through this function) -- untouched by this item, since it isn't one of
// the framework's own barriers and nothing asked for its behavior to change.
function grantTempHealthBuffer(holder, amount) {
  if (!(amount > 0)) return;
  holder.tempHealth = Math.max(holder.tempHealth || 0, amount);
}

// The absorption half of item 5: consumed identically for the player
// (applyPlayerDamage below) and an ally (pipeline.js's own ally-damage
// sites) -- shields and temporary HP absorb before real Health does,
// lethal-hit resolution order step 4 (ability-tree engine rules item 1).
// Returns the damage left after absorption and an optional flavor line;
// never mutates `dmg` itself, matching every other pure-ish helper here.
// `efficiency` (31 Dec 2026, Bug 16 fix, Endure the Storm): how much
// damage one point of the buffer absorbs -- 1 for every caller except
// applyPlayerDamage's own isTick path, which passes 2 when Endure the
// Storm is learned ("damage over time uses up only half as much
// Plating"). absorbed is capped by dmg same as before; the buffer's
// own cost is absorbed/efficiency, so a 30-damage tick against a
// Plating pool of 100 still fully absorbs (absorbed=30) but only
// costs 15 Plating -- a direct hit (efficiency 1) is byte-identical
// to the original math.
function consumeTempHealthBuffer(holder, dmg, label, efficiency) {
  efficiency = efficiency || 1;
  if (!(holder.tempHealth > 0) || !(dmg > 0)) return { remaining: dmg, lines: [] };
  const absorbed = Math.min(holder.tempHealth * efficiency, dmg);
  const cost = Math.min(holder.tempHealth, Math.round(absorbed / efficiency));
  holder.tempHealth -= cost;
  return { remaining: dmg - absorbed, lines: [`${label} Temporary Health absorbs ${absorbed} of it.`] };
}

// Juggernaut's Iron Hide (24 Dec): Plating is NOT a new resource --
// it's the player's own existing tempHealth (Item 5 above), topped up
// every round instead of granted once by a ward/item, so every existing
// tempHealth consumer (consumeTempHealthBuffer itself, Spiked Plating's
// own absorb-tracking, Retaliating Ward's break-detection shape) keeps
// working on it for free. 4%/6% of max Health by rank; +50% (a
// multiplier on the GAIN, not +50 flat percentage points) while
// wearing heavy armor (isWearingHeavyArmor, equipment.js -- real
// armorWeight data loaded as of Bug 15's fix, 31 Dec 2026); doubled for any round
// Brace for Impact or Titan's Stride covers (both read directly, no
// extra consumption -- beginTurn's own decrements above already own
// clearing those fields; a round where BOTH are active compounds to
// x4, the literal reading of two independent "double Plating gain"
// effects with no stated interaction rule -- flagged for Tyler to
// confirm). Caps the TOTAL at 20% of max Health, not the per-tick gain
// -- tempHealth may already sit below that ceiling from absorbing a
// hit last round, so this tops it back up to the cap rather than
// adding a flat amount that could overshoot it. Silent (no flavor
// line) every round, same as every other passive beginTurn tick above
// (cooldowns, buff-turn decrements) -- a line every single round of
// every fight would be pure spam.
function applyPlatingGain(state) {
  const rank = state.learnedNodes.iron_hide || 0;
  if (rank < 1 || !state.combat) return [];
  let gain = state.maxHealth * [0.04, 0.06][Math.min(rank, 2) - 1];
  if (isWearingHeavyArmor(state)) gain *= 1.5;
  if (state.combat.player.bracedForImpactTurns > 0) gain *= 2;
  if (state.combat.player.titansStrideTurns > 0) gain *= 2;
  const cap = Math.round(state.maxHealth * 0.20);
  const before = state.combat.player.tempHealth || 0;
  state.combat.player.tempHealth = Math.min(cap, before + Math.round(gain));
  return [];
}
// Juggernaut's Iron Mountain (24 Dec capstone): "when Plating breaks:
// 2 rounds of 20% damage reduction and Plating refilled to half; once/
// twice per fight" -- same break-detection shape as Retaliating Ward's
// own triggerRetaliatingWardIfBarrierBroke just below (tempBefore was
// real and positive, tempHealth is now exactly 0), same narrow scope
// (the main enemy-hits-player path, pipeline.js -- not the flee-hit/
// riposte-counter edge cases, for the identical reason that function's
// own header gives). The 20% reduction itself is read generically off
// ironMountainTurns by tree:warrior:iron_mountain_reduction
// (modifiers.js); this function only owns the trigger gate, the once/
// twice-per-fight counter, and the half-refill.
function triggerIronMountainIfPlatingBroke(state, holder, tempBefore) {
  if (!(tempBefore > 0) || (holder.tempHealth || 0) > 0) return [];
  const rank = state.learnedNodes.iron_mountain || 0;
  if (rank < 1) return [];
  if ((holder.ironMountainUsedThisFight || 0) >= rank) return [];
  holder.ironMountainUsedThisFight = (holder.ironMountainUsedThisFight || 0) + 1;
  holder.ironMountainTurns = 2;
  holder.tempHealth = Math.round(state.maxHealth * 0.10);
  return ["Your Plating shatters, but Iron Mountain holds -- the impact staggers you upright, damage reduction surging in its place."];
}

// Engine Build List Tier 2 item 6 (23 Dec): "per-fight counters" -- a
// generic resource that builds, caps, decays, triggers at cap, and is
// spendable, resetting each fight. Serves three future resources, each
// under its own field name on whatever holder owns it (today always
// combat.player, since all three are player-side trees, but kept
// generic the same way every other Tier 2 primitive is):
//
// - Berserker's Rage: 0-100, +5 per hit landed, +1 per 2% max Health a
//   hit takes, no decay, no cap-trigger of its own -- abilities just
//   gate on a minimum and spend it.
// - Deepfire's Volatility: 0-5, +1 per bomb thrown, no decay, an
//   ONGOING side effect while AT cap (every bomb also self-burns)
//   rather than a one-shot trigger.
// - Wildcasting's Strain: 0-5 (6/7 with Ragged Conduit), +1 per spell
//   cast, decays by 1 on any turn that doesn't add it, a ONE-SHOT
//   trigger at cap (Exhaustion) that also resets the counter.
//
// This primitive only owns gain/decay/spend/cap-reporting -- it never
// decides what reaching the cap actually DOES, since that differs by
// tree (a self-burn, a lost action, or nothing at all). Strain's own
// doc calls out that Exhaustion "uses the lose-next-action effect
// built for the Juggernaut's Bull Rush" -- that's a future PLAYER-side
// self-stun neither ability has built yet, out of this item's own
// scope (distinct from item 11's already-built ENEMY-side stun via
// applyEnemyStatus). No field name is reserved in PLAYER_FIELDS here:
// nothing calls any of this yet, so there's no real field to default.
function gainCounter(holder, field, amount, cap) {
  const before = holder[field] || 0;
  const after = Math.max(0, Math.min(cap, before + amount));
  holder[field] = after;
  return { before, after, gained: after - before, atCap: after >= cap };
}
function decayCounter(holder, field, amount) {
  const before = holder[field] || 0;
  const after = Math.max(0, before - amount);
  holder[field] = after;
  return { before, after };
}
function spendCounter(holder, field, amount) {
  const before = holder[field] || 0;
  if (before < amount) return { spent: 0, before, after: before, insufficient: true };
  holder[field] = before - amount;
  return { spent: amount, before, after: holder[field], insufficient: false };
}
function spendAllCounter(holder, field, minimum) {
  const before = holder[field] || 0;
  if (minimum != null && before < minimum) return { spent: 0, before, after: before, insufficient: true };
  holder[field] = 0;
  return { spent: before, before, after: 0, insufficient: false };
}
function resetCounter(holder, field) {
  holder[field] = 0;
}

// Juggernaut's Titan's Stride (24 Dec capstone): found while verifying
// Berserker (audit.js's own P1 HP-write check flagged this, not part
// of Berserker itself) -- beginTurn's own inline
// "state.health = Math.min(state.health, state.maxHealth)" clamp,
// written directly when maxHealth shrinks back down on expiry, isn't
// inside applyAndReact's/applyHealing's own call graph (P1_ALLOWED_FNS,
// audit.js), since it's neither damage nor healing, just bookkeeping --
// the SAME category recomputeStats' own equivalent clamp (state.js,
// "clamped to the new max afterward") already is, just outside
// state.js's scope here. A tiny, dedicated, narrowly-named function
// (added to P1_ALLOWED_FNS below, same disclosed-exemption discipline
// every other entry there already follows) rather than widening an
// existing allowed function's own name to cover an unrelated call site.
function clampPlayerHealthToMax(state) {
  state.health = Math.min(state.health, state.maxHealth);
}

// Juggernaut's Titan's Stride (24 Dec): the other half of the same
// gap -- granting the "+20/30% max Health" bonus (applyTreeUtilityAbilityEffect's
// own a.titansStride branch) moves maxHealth AND current health by the
// SAME delta together ("you grow larger, your Health swelling"),
// which is neither damage nor healing either -- same P1 category as
// clampPlayerHealthToMax just above, its exact inverse.
function grantPlayerMaxHealthBonus(state, bonus) {
  state.maxHealth += bonus;
  state.health += bonus;
}

// Wildcasting's Strain (24 Dec): the per-fight counter item 6's own
// header named this tree for explicitly. Decay ("drops by 1 at the end
// of any turn you don't cast a Wildcasting spell") is applied LAZILY
// here rather than hooked into every player action front door
// (usePlayerAction/useTreeAbility/useTreeUtilityAbility/playerAttack/
// useElementAbility/... all call beginTurn once per action, but none
// of them know "did THIS action add Strain" generically) -- compared
// against combat.player.actionCounter, already incremented once per
// action by beginTurn (see its own header comment), so every read or
// gain catches Strain up to the current round first. gainWildcastingStrain
// is the only writer besides this decay, and it stamps
// wildcastingStrainLastRound itself so the SAME round's own gain is
// never immediately re-decayed by a later read in that round.
// Old Magic's Waste Not (24 Dec): "Strain decays 20%/35% slower" -- a
// multiplier on elapsed (the number of actions since the last decay),
// not a flat reduction, so it still decays by whole-ish amounts at low
// elapsed rather than ever rounding all the way down to a no-op.
function currentWildcastingStrain(state) {
  const p = state.combat.player;
  const elapsed = (p.actionCounter || 0) - (p.wildcastingStrainLastRound || 0);
  if (elapsed > 0) {
    const wasteNotRank = (state.learnedNodes && state.learnedNodes.waste_not) || 0;
    const decayMult = wasteNotRank > 0 ? 1 - [0.20, 0.35][Math.min(wasteNotRank, 2) - 1] : 1;
    decayCounter(p, "wildcastingStrain", elapsed * decayMult);
    p.wildcastingStrainLastRound = p.actionCounter;
  }
  return p.wildcastingStrain || 0;
}
// Ragged Conduit (23 Dec doc, tier 3): "Exhaustion triggers at 6/7
// Strain instead of 5" -- read by rank directly, same as every other
// sibling-node-rank read elsewhere in this series. Unbound (capstone):
// "Strain has no cap and can't Exhaust you" for its own timed window
// (unboundTurnsLeft, selfTimedField) -- checked first since it
// overrides Ragged Conduit's own raised cap entirely, not stacks with it.
// Old Magic's Latent Reservoir (24 Dec): "+15%/25% max Strain cap" --
// a multiplier on the WHOLE base+Ragged-Conduit cap, applied after
// Ragged Conduit's own flat add (a cross-tree bonus layering on top of
// a same-tree flat increase, same order Titan's Stride's own "doubles
// Mountain's Weight" layers on top of that node's own by-rank value).
function wildcastingStrainCap(state) {
  if (state.combat.player.unboundTurnsLeft > 0) return Infinity;
  const base = 5 + ((state.learnedNodes && state.learnedNodes.ragged_conduit) || 0);
  const reservoirRank = (state.learnedNodes && state.learnedNodes.latent_reservoir) || 0;
  const reservoirPct = reservoirRank > 0 ? [0.15, 0.25][Math.min(reservoirRank, 2) - 1] : 0;
  return Math.round(base * (1 + reservoirPct));
}
// Called from useTreeAbility right before a Wildcasting spell's own
// usePlayerAction resolves (same "stack added on cast, not on hit"
// timing Deepfire's Volatility gain already established). At cap,
// Exhaustion fires immediately: the counter resets and the player's
// own next action is skipped (mustSkipNextAction, resolved generically
// by parser.js/resolveSkippedPlayerAction, the same shape
// resolveDownedRound already uses for "no verb below is the player's
// to use" -- this tree's own doc explicitly calls out that this is a
// future shared primitive, "the lose-next-action effect built for the
// Juggernaut's Bull Rush": Juggernaut hasn't been built yet, so
// Wildcasting's Exhaustion is this primitive's first real caller, not
// a borrower of Juggernaut's own tree data).
// Hedgecraft's Old Tricks (24 Dec): "the first time (rank 1) or first
// two times (rank 2) you'd become Exhausted each fight, you don't;
// Strain still resets." A cross-tree passive with no Hedgecraft-side
// call site of its own -- it modifies WILDCASTING's own mechanism, the
// same "read by rank, right here" shape Ragged Conduit's cap-raise
// already uses a few lines below in wildcastingStrainCap. oldTricksUsed
// is a plain per-fight count (not the passiveOnceFlags dict shape,
// since a rank-2 Old Tricks needs up to 2 charges, not a single
// used/unused flag), lazily created on first Exhaustion the same way
// freeActionsUsed is lazily created on first free action.
function gainWildcastingStrain(state, amount) {
  currentWildcastingStrain(state);
  const p = state.combat.player;
  const result = gainCounter(p, "wildcastingStrain", amount, wildcastingStrainCap(state));
  // Bug fix (2 Jan 2027), Bug 83: this runs from useTreeAbility's own
  // pre-cast block, BEFORE usePlayerAction's beginTurn() increments
  // actionCounter for this action (same "hasn't been incremented for
  // THIS round yet" gap applyHeartwoodVitality's own comment already
  // documents) -- stamping with the stale p.actionCounter here made
  // THIS round's own fresh gain look exactly 1 round old the instant
  // beginTurn ran moments later, so any same-action read of Strain
  // (Volatility's own per-Strain damage bonus, abilitytrees.js) decayed
  // it right back down before ever using it. +1 predicts the value
  // beginTurn is about to set, the same predictive shape Blessing of
  // the Hour's own extra-decrement check already uses for this exact gap.
  p.wildcastingStrainLastRound = p.actionCounter + 1;
  if (result.atCap) {
    resetCounter(p, "wildcastingStrain");
    const oldTricksRank = (state.learnedNodes && state.learnedNodes.old_tricks) || 0;
    if (oldTricksRank > 0 && (p.oldTricksUsed || 0) < oldTricksRank) {
      p.oldTricksUsed = (p.oldTricksUsed || 0) + 1;
      return { ...result, exhausted: false, oldTricksSaved: true };
    }
    p.mustSkipNextAction = true;
  }
  return { ...result, exhausted: !!result.atCap };
}

// Engine Build List Tier 2 item 7 (23 Dec): "free actions... still to
// do: generic 'doesn't use the turn' flag with optional once-per-fight
// limit." Being a free action is structural -- the action's own
// resolver simply never calls beginTurn or writes turnTaken, exactly
// how switchActiveElement already works (that one's own gate,
// lastElementSwitchRound, tracks a single element-switch action by
// ROUND; a different shape from the once-per-FIGHT limit some future
// free actions need, e.g. Unwritten Rite, "free action, once per
// fight, that resets a chosen cooldown"). What's generic and still
// missing is a shared once-per-fight gate any such free action can
// reuse. Mirrors the enemy side's own passiveOnceFlags dictionary shape
// (a flagKey -> true dict on the holder) rather than item 6's counters
// -- a free action either has or hasn't fired yet this fight, nothing
// to build or decay. No field is reserved in PLAYER_FIELDS: nothing
// calls this yet (no such free action exists), so freeActionsUsed is
// lazily created on first use, same choice item 6 made for its own
// counters.
function canUseFreeAction(holder, actionId) {
  return !(holder.freeActionsUsed && holder.freeActionsUsed[actionId]);
}
function markFreeActionUsed(holder, actionId) {
  if (!holder.freeActionsUsed) holder.freeActionsUsed = {};
  holder.freeActionsUsed[actionId] = true;
}

// Engine Build List Tier 2 item 10 (23 Dec): damage reflection --
// "reflect onto attacker; not a hit; can't trigger reactions;
// melee-only reflection never fires on ranged/spell." Serves
// Juggernaut's Spiked Plating ("melee attackers take 10% / 20% of the
// damage your Plating absorbs") and Mage's Reflective Counter ("when
// Counterspell cancels an ability, its user takes 50% / 80% of that
// ability's damage" -- any delivery, since Counterspell cancels any
// enemy ability, not just melee ones).
//
// Reuses the exact no-hit, no-reaction pipeline shape the enemy-side
// DoT ticks already use (resolveEnemyDotTick, pipeline.js -- isTick:
// true, toHit: "none", dispatched through PIPELINE_FORMULAS by name,
// never through rollToHit/applyAndReact's own hit-and-reaction
// cascade) via the already-generic tickStatusEnemy formula -- its own
// comment already calls it "not reachable yet: no ability applies a
// bag DoT other than burning/bleed," the same "nothing live yet" gap
// this item closes safely, with no new pipeline code needed:
// applyAndReactTickOnEnemy already subtracts the HP, calls resolveKill
// (and so item 8's own onKill hook) on a kill, and restores
// combat.activeIndex afterward -- all for free.
//
// "Melee-only ... never fires on ranged/spell" is left to the caller
// (only Spiked Plating needs it, not Reflective Counter) -- reuses
// item 3's own meleeReactionEligible(delivery) rather than baking a
// melee check into this generic primitive.
function reflectDamageToAttacker(state, enemySlot, enemyIndex, amount, flavorLineFn) {
  if (!(amount > 0)) return { lines: [] };
  const playerTargetIndex = state.combat.activeIndex;
  return resolveEnemyDotTick(state, enemySlot, enemyIndex, "tickStatusEnemy", flavorLineFn, playerTargetIndex, Math.round(amount), "reflect");
}

// Engine Build List Tier 2 item 12 (23 Dec): exclusive ability pair --
// "taking one node locks the other until a respec." No ability-tree
// point-allocation system exists anywhere in this engine yet (no
// module tracks purchased nodes/ranks at all -- this is a character-
// BUILD-time rule, not a combat-time one, for whichever future system
// tracks a player's spent points). Serves the Mage's Summoner
// ("Summon Construct or Bind Familiars... taking one locks the other
// AND ITS FORK until a respec") and the Apothecary's Remedies
// ("Attendant's Instinct or Self-Reliant... taking one locks the other
// until a respec," a simple two-node pair with no fork).
//
// Operates generically on any "unlocked node ids" dict (nodeId -> true
// or a rank number, both read as truthy) -- the same "a plain dict on
// whatever holder owns it" shape every other Tier 2 primitive uses,
// not tied to a specific tree data structure since none exists yet.
// Summoner's whole-fork lock and Remedies' plain two-node lock are the
// SAME primitive: the caller's own exclusivePartnerIds list is just
// one id for a simple pair, or every node in the other fork for a
// fork-wide lock -- nothing here needs to know which.
function canTakeExclusiveNode(unlockedNodes, exclusivePartnerIds) {
  if (!unlockedNodes || !exclusivePartnerIds) return true;
  return !exclusivePartnerIds.some((id) => !!unlockedNodes[id]);
}
function takeNode(unlockedNodes, nodeId) {
  unlockedNodes[nodeId] = true;
}
function respecNode(unlockedNodes, nodeId) {
  delete unlockedNodes[nodeId];
}

// Overflowing Life's (Regalia of the First Bloom 4pc) Temporary Health
// buffer absorbs incoming damage before real Health does — a shield-style
// layer, consumed here once rather than reimplemented at each of the 3
// places an enemy hit actually reduces the player's Health.
function applyPlayerDamage(state, dmg, opts) {
  // NaN <= 0 is false, so a NaN used to fall straight through to
  // `state.health -= NaN`. Refuse it loudly instead of corrupting the save.
  if (!Number.isFinite(dmg)) {
    console.error("Fragmenta: non-finite damage to player ignored", dmg);
    return [];
  }
  if (dmg <= 0) return [];
  const combat = state.combat;
  let remaining = dmg;
  const lines = [];
  // Item 5 (23 Dec): factored out into consumeTempHealthBuffer, same exact
  // math and flavor-line text as before -- byte-identical.
  if (combat) {
    // Bug fix (31 Dec 2026), Bug 16, Endure the Storm: `opts.isTick`
    // (set only by applyAndReactTickOnPlayer, pipeline.js, the one
    // real DoT-tick-on-player call site) plus the node learned ->
    // Plating absorbs a DoT tick at double efficiency (half the cost
    // for the same damage absorbed). A direct hit (no opts, or opts
    // without isTick) always gets the default efficiency of 1 --
    // "Direct hits stay the same," per Tyler.
    const efficiency = (opts && opts.isTick && (state.learnedNodes.endure_the_storm || 0) >= 1) ? 2 : 1;
    const result = consumeTempHealthBuffer(combat.player, remaining, "Your", efficiency);
    remaining = result.remaining;
    lines.push(...result.lines);
  }
  state.health -= remaining;
  // Walls Endure (Regalia of the Eternal Bastion 4pc): migrated (task 40,
  // 24 Nov) -- see modifiers.js's own set:Regalia of the Eternal
  // Bastion:4/wallsEndureGrant. Dispatched via the SAME applyAndReact.
  // onHitTaken hook mitigateAndApplyHitOnPlayer's own dispatch uses
  // (Queen Carapace), but at THIS site -- applyPlayerDamage has 4 real
  // callers (reflect/counter/mitigateAndApplyHitOnPlayer/pipeline.js's
  // enemy-attack path), a genuinely broader surface than Queen
  // Carapace's single site, so ctx.site distinguishes the two (see both
  // entries' own `when`, modifiers.js) rather than letting either widen
  // onto the other's trigger. Still gated on the same `combat &&` check
  // this function's own dmg > 0 early-return already makes redundant for
  // `dmg` itself, kept inline (combat can still be absent in some caller).
  if (combat) runReactionHook("applyAndReact.onHitTaken", state, "player", { state, holder: state, role: "player", site: "applyPlayerDamage" });
  // Avatar of Endurance (Regalia of the Eternal Bastion 6pc): during its
  // 4-round window, every hit taken also grants +2 Attack/+2 Defense,
  // capped at +20/+20 for the window's duration — silent, the same
  // "roll/hit-time side effect with no narration channel" precedent Soul
  // Leech/Momentum/Blessing of Fortune's stack growth already established.
  if (combat && combat.player.avatarOfEnduranceTurns > 0) {
    combat.player.avatarOfEnduranceAtkBonus = Math.min(20, (combat.player.avatarOfEnduranceAtkBonus || 0) + 2);
    combat.player.avatarOfEnduranceDefBonus = Math.min(20, (combat.player.avatarOfEnduranceDefBonus || 0) + 2);
  }
  return lines;
}

// Kar'Mhal's Rite (23 Dec): "you pay in your own blood for power" --
// Red Tithe's cast cost, War-Chant's per-round drain, and Kar'Mhal's
// Chosen's end-of-window penalty are all a SELF-inflicted Health cost.
// Combat Rebuild P1 (this file's own audit rule, tools/audit.js) only
// allows a combat creature's Health to be written inside
// applyAndReact's own call graph or applyPlayerDamage/
// checkDeathPrevention -- a closed list, deliberately not meant to
// grow a third way to move Health -- so this routes through
// applyPlayerDamage exactly like a hit taken (Temporary Health can
// absorb it, Bloodied Resolve/onHitTaken can react to it; thematically
// fitting for a tree about paying in blood, not just an audit
// workaround) rather than a raw `state.health -=`, then checks
// resolvePlayerDefeatOrDowned exactly like any other source that can
// drop Health to 0 -- this tree's own flavor text leans into the risk
// of that happening, not around it.
function applySelfHealthCost(state, amount) {
  if (!Number.isFinite(amount) || amount <= 0) return [];
  const lines = applyPlayerDamage(state, amount);
  if (state.health > 0) return lines;
  const msg = resolvePlayerDefeatOrDowned(state);
  return msg ? [...lines, msg] : lines;
}

// Unbroken Line (Divine Regalia — Bulwark of Champions): every 3rd
// instance of taking damage grants 25% Damage Reduction for the next 2
// rounds, then the counter resets — checked against the OLD reduction
// window (so the hit that trips the 3rd count isn't itself reduced by
// the window it just opened), then the counter advances/resets for next
// time. Called on the raw incoming damage, before applyPlayerDamage
// consumes Temporary Health, mirroring where Shield Wall/Master Duelist
// already sit in the existing damage-reduction chain.
function applyUnbrokenLine(state, dmg) {
  // 2g: only called from modifiers.js's own registerBehavior for
  // effect:unbroken_line -- already gated on source presence.
  if (!state.combat) return dmg;
  const combat = state.combat;
  const reduced = combat.player.damageReductionTurns > 0 ? Math.round(dmg * 0.75) : dmg;
  if (dmg > 0) {
    combat.player.unbrokenLineHitCount = (combat.player.unbrokenLineHitCount || 0) + 1;
    if (combat.player.unbrokenLineHitCount >= 3) {
      combat.player.unbrokenLineHitCount = 0;
      combat.player.damageReductionTurns = applyBeneficialEffectBonuses(state, "player", 2);
    }
  }
  return reduced;
}

// abilityCtx (Enemy Ability Engine, data/enemyabilities.js): when set,
// this creature is using a named Active ability instead of its plain
// retaliation — resolveEnemyActiveAbility (below) already resolved which
// one, its cooldown, and any conditional damage-multiplier bonuses, so
// this just needs to use the resolved dmgMult (a fixed % of Attack,
// deterministic rather than the usual randInt spread — the codex phrases
// every active as "Deal X% Attack," not a range) and, after the hit lands,
// roll any `inflict`/apply any `selfBuff`/`selfDebuff`/`healOnHitPct` it
// specifies. Elemental creatures (enemy mages) never carry `actives`, so
// abilityCtx only ever reaches the physical branch below.
// Scout level-15 "Branch" choice (engine/parser.js's cmdChoose sets
// state.flags.scoutStealthBranchUnlocked) — same "first enemy attack this
// fight only" shape as Guardian Spirit/Guided Footsteps just below, but a
// stat bonus rather than a miss override: the enemy's accuracy roll against
// the player is computed as if the player's Agility were temporarily +8,
// for that one roll only. Mutates combat.player.scoutStealthUsed as a side effect
// (mirrors combat.player.guardianSpiritUsed's check-and-consume pattern) so this
// is safe to call unconditionally at every resolveEnemyAttackOnPlayer call.
function scoutStealthOpeningBonus(state, combat) {
  if (!state.flags.scoutStealthBranchUnlocked || combat.player.scoutStealthUsed) return 0;
  combat.player.scoutStealthUsed = true;
  return 8;
}

// ================= Ability-tree engine rules, item 5 (18 Dec): boss
// control resistance =================
// One rule, keyed on danger class boss/world_boss, applied CENTRALLY
// where control effects land -- not per ability -- so every tree
// ability that inflicts one of these later inherits it automatically,
// with no per-entry check of its own. Most of what this rule covers
// (the 8 named short-control statuses, Drowsy/Asleep, executes,
// cooldown raises) has no real call site in js/ yet -- confirmed by
// direct search, not assumed -- so those are pure filter functions,
// proven by the stub-status tests below rather than by any existing
// gameplay. The one REAL existing mechanism this rule changes is
// enemyStunCharges (immediately below): "immune to lose-next-action
// effects" and "boss-kit abilities can't be cancelled" are the SAME
// fix for that one mechanism, since a stun charge consumption always
// skips the enemy's current action slot (lose-next-action) and, when
// a boss-kit windup happens to be pending, also cancels it
// (bosskits.js's own cancelledByStun) -- a stun that's never granted
// in the first place can't do either to a boss/world_boss. A LATER
// cancel/delay/dispel mechanic that doesn't go through the stun-charge
// system still needs its own check against isBossKitAbilityProtected.
function isControlResistant(creature) {
  const dc = (creature && creature.dangerClass) || "normal";
  return dc === "boss" || dc === "world_boss";
}
// The 8 named statuses the handoff lists, capped to at most 1 round
// against a control-resistant creature. Keyed on the TARGET creature
// only, per "this includes statuses moved or copied onto a boss" --
// it doesn't matter how the status got there.
// Predator's Way (23 Dec): fixed a pre-existing typo -- "feared" never
// matched any real status id (the real key is "fear"; "Feared" is only
// its display NAME, enemyabilities.js), so Fear was never actually
// capped to 1 round against a boss/world_boss despite being one of the
// handoff's own named 8. Confirmed by direct grep: "feared" appears
// nowhere else in js/ as a real status id. Kaeven Breaker is the first
// real source of player-applied Fear, which is what surfaced this.
const CONTROL_RESIST_SHORT_STATUSES = new Set([
  "rooted", "pinned", "stagger", "fear", "disoriented", "intimidated", "off_balance", "frozen",
]);
// Call wherever a status is about to land on a creature, with the
// duration it would otherwise get -- returns the (possibly reduced)
// turns. A non-boss/world_boss creature, or a status outside the
// named 8, passes through unchanged.
function controlResistStatusTurns(creature, turns, statusId) {
  if (!isControlResistant(creature) || !CONTROL_RESIST_SHORT_STATUSES.has(statusId)) return turns;
  return Math.min(1, turns);
}
// "A boss can be Drowsy but never Asleep" -- Asleep is Drowsy's own
// escalatesTo target (js/data/enemyabilities.js's own drowsy entry).
// Call wherever a status id is about to be WRITTEN (after any
// escalation decision is made), not controlResistStatusTurns above --
// that one caps DURATION; this one substitutes the id itself, since
// Asleep's own turns (1) already sits at or under the short-status
// cap, so duration-capping alone would never catch it. Falls back to
// Drowsy itself (the status Asleep would have escalated FROM) rather
// than blocking the inflict outright, matching "can be Drowsy."
function controlResistStatusId(creature, statusId) {
  return isControlResistant(creature) && statusId === "asleep" ? "drowsy" : statusId;
}
// Immune: executes (instant-kill-by-threshold effects). No execute
// mechanic exists in js/ yet -- this is the hook point a future one
// checks before applying to any target.
function isImmuneToExecute(creature) {
  return isControlResistant(creature);
}
// Engine Build List Tier 2 item 13 (23 Dec): execute -- "kill below HP
// threshold with rank exemption." isImmuneToExecute (above) already
// existed; still to do was the decision itself. Serves the Scout's
// Rau-Mael: "a Normal or Elite enemy below 25% / 30% Health dies
// outright; a Boss or World Boss takes 250% Attack instead" -- the
// exemption swaps the execute for a flat fallback effect rather than
// simply doing nothing, so this reports `exempt` distinctly from a
// plain "not low enough yet" miss. A pure decision, same as every
// other Tier 2 primitive: the caller applies the actual kill (through
// resolveKill, so item 8's own onKill hook still fires normally) or
// the fallback damage.
function resolveExecute(slot, thresholdPct) {
  if (isImmuneToExecute(slot.creatureObj)) return { executed: false, exempt: true };
  return { executed: slot.hp / slot.maxHp < thresholdPct, exempt: false };
}
// Predator's Way (23 Dec): Thaun's Shadow -- "enemies begin each fight
// Intimidated for 1/2/3 rounds." Same fight-start hook-point shape as
// maybeSetTripwireAtFightStart (traps.js): called once, right after
// ambushState reaches its final value, from the same
// `!creature.friendly && state.combat` guard. Applies to EVERY enemy
// in the fight (not just the active one) through the same
// applyEnemyStatus every other status source already uses, so boss
// control resistance (controlResistStatusTurns, "intimidated" is one
// of the named 8) and immunity are both respected automatically, with
// no Predator's Way-specific carve-out.
function maybeApplyThaunsShadowAtFightStart(state) {
  const rank = (state.learnedNodes && state.learnedNodes.thauns_shadow) || 0;
  if (!rank || !state.combat) return [];
  const turns = [0, 1, 2, 3][Math.min(rank, 3)];
  const lines = [];
  for (const enemySlot of state.combat.enemies) {
    if (!enemySlot.alive) continue;
    const result = applyEnemyStatus(enemySlot, "intimidated", { turns, appliedBy: "player" });
    if (result.applied) lines.push(`${withThe(enemySlot.creatureObj.name, true)} flinches at the shadow stalking it -- Intimidated.`);
  }
  return lines;
}
// Spellblade's Self-Ward (24 Dec): "you start every fight with a
// barrier of 10/15% of your max Health" -- the SAME fight-start hook-
// point shape as maybeApplyThaunsShadowAtFightStart just above (called
// once, right alongside it, from the same `!creature.friendly &&
// state.combat` guard). grantTempHealthBuffer is the one-buffer
// primitive (Item 5); a fresh fight's own tempHealth is always 0
// (startCombat's own reset, Item 5's header), so this never needs to
// compare against a leftover value from the previous fight.
function maybeApplySelfWardAtFightStart(state) {
  const rank = (state.learnedNodes && state.learnedNodes.self_ward) || 0;
  if (!rank || !state.combat) return [];
  const pct = [0, 0.10, 0.15][Math.min(rank, 2)];
  grantTempHealthBuffer(state.combat.player, Math.round(state.maxHealth * pct));
  return [`A ward you wove before the fight even began settles over you.`];
}
// Cooldown raises: at most +1 round per ability per application. No
// mechanic that raises an ENEMY's own ability cooldown exists in js/
// yet -- this is the hook point a future one calls with the raise it
// was about to apply.
function capCooldownRaise(creature, raiseAmount) {
  return isControlResistant(creature) ? Math.min(1, raiseAmount) : raiseAmount;
}
// Boss-kit abilities (BOSS_KITS, Phase 3) can't be cancelled, delayed
// or dispelled; ordinary boss abilities/self-buffs can. Checked
// against the creature's own pending windup (bosskits.js's own
// kit.windups) -- the one boss-kit-specific state there is to cancel
// at all today. A future cancel/delay/dispel mechanic that ISN'T the
// stun-charge system below calls this before acting on a pending
// windup; the stun-charge system itself is already covered by
// isControlResistant's own gate in tryApplyEnemyStun, so it never
// reaches here for that one real mechanism.
function isBossKitAbilityProtected(creature) {
  return isControlResistant(creature) && !!(creature.bossState && creature.bossState.pendingWindup);
}

// Tier 2 item 1 (23 Dec): Dispel's own shape -- removes one or every
// active self-buff from an enemy. "Boss flags: ... Dispel on boss
// buffs" (the Mage tree handoff) means an ORDINARY boss self-buff IS
// removable (isBossKitAbilityProtected's own comment above: "ordinary
// boss abilities/self-buffs can [be dispelled]") -- nothing here
// special-cases a boss. filterFn picks which one for a single removal
// (the caller's own choice of "which"); omit it to remove the most
// recently applied.
// Bug fix (2 Jan 2027), Bug 72: applyEnemySelfModifier adds `amount`
// straight onto creature[stat] the instant a self-buff is granted, and
// only tickEnemyPassives's own natural-expiry branch ever subtracted it
// back off. Splicing an entry out of selfBuffs here (Dispel/Purloin/
// Severing Cut, every caller of these two functions) removed the
// TRACKING of the buff without ever reversing the stat change itself --
// the creature kept the stat bonus permanently, with no selfBuffs entry
// left for a later natural-expiry tick to ever catch. Same reversal
// tickEnemyPassives already does on expiry, just triggered by early
// removal instead of the clock running out.
function reverseEnemySelfBuffStat(enemy, buff) {
  const creature = enemy.creatureObj;
  if (creature) creature[buff.stat] = (creature[buff.stat] || 0) - buff.amount;
}
function removeEnemySelfBuff(enemy, filterFn) {
  const buffs = enemy.selfBuffs || [];
  const idx = filterFn ? buffs.findIndex(filterFn) : buffs.length - 1;
  if (idx < 0 || idx >= buffs.length) return null;
  const [removed] = buffs.splice(idx, 1);
  reverseEnemySelfBuffStat(enemy, removed);
  return removed;
}
function removeAllEnemySelfBuffs(enemy) {
  const buffs = enemy.selfBuffs || [];
  const removed = buffs.slice();
  for (const buff of removed) reverseEnemySelfBuffStat(enemy, buff);
  enemy.selfBuffs = [];
  return removed;
}
// Suppress/Edict of Silence/Unmaking's own shape -- raises one of an
// enemy's own ability cooldowns. Takes the SLOT (combat.enemies[i]),
// since abilityCooldowns lives there, not on creatureObj -- same for
// bossState (resolveBossTurn's own `e.bossState =`, above, is keyed off
// the slot too). isControlResistant/capCooldownRaise both read
// dangerClass, which DOES live on creatureObj, so this reads slot.
// creatureObj for those two and slot.bossState directly for the pending-
// windup check, rather than going through isBossKitAbilityProtected
// (that function's own existing contract, fixed by
// treerules_item5_boss_control_resist_ledger.js's TR5-BOSS-KIT-PENDING-
// WINDUP-PROTECTED-01, takes one flat stub object with both dangerClass
// AND bossState on it -- a shape no real slot or creatureObj actually
// has, so it's left untouched rather than reused incorrectly here).
// capCooldownRaise already caps the raise to +1 against a boss/
// world_boss (this is that hook point's first real caller); blocking
// the raise outright additionally when that SAME ability is the
// creature's own pending boss-kit windup matches isBossKitAbilityProtected's
// own comment just above ("a future cancel/delay/dispel mechanic that
// isn't the stun-charge system calls this before acting on a pending
// windup") -- an ordinary (non-windup) ability on a boss is still
// delayable, just capped at +1.
function raiseEnemyAbilityCooldown(slot, abilityId, amount) {
  const creature = slot.creatureObj;
  if (isControlResistant(creature) && slot.bossState && slot.bossState.pendingWindup === abilityId) {
    return { applied: false, reason: "bossKitProtected" };
  }
  const raise = capCooldownRaise(creature, amount);
  if (!(raise > 0)) return { applied: false, reason: "noRaise" };
  if (!slot.abilityCooldowns) slot.abilityCooldowns = {};
  slot.abilityCooldowns[abilityId] = (slot.abilityCooldowns[abilityId] || 0) + raise;
  return { applied: true, raise, newCooldown: slot.abilityCooldowns[abilityId] };
}

// A Stun application against an enemy either lands (incrementing the
// shared per-enemy charge counter resolveEnemyAttackOnPlayer/
// resolveBossTurn consume from, one at a time, per eligible action)
// or is negated by Unshaken Command (Dregnar Ashvein's First Sword's
// Regalia, DRA-E02) — two charges per combat, reset at combat start (see
// startCombat), stored on the CREATURE object itself (hasEffect's own
// wearer-neutral convention — any future wearer, not just Dregnar, gets
// this for free), not the enemy slot. Every Stun-inflicting source should
// route through this instead of writing combat.enemyStunCharges directly
// — today that's only the Force element ability, but a later source gets
// the same negation check with no extra wiring.
function tryApplyEnemyStun(state, creature) {
  // Lazy 2-charge default (undefined/null == "fresh, hasn't used any
  // charges this combat yet") rather than requiring an explicit reset
  // everywhere a wearer could come from: a BESTIARY enemy's creatureObj
  // is already rebuilt fresh every fight (so undefined correctly means
  // "2 available" each new combat with no extra wiring); startCombat's
  // existing per-combat ally/player reset block additionally clears this
  // back to null for the one kind of wearer that DOES persist across
  // fights, so a future ally/player wearer gets the same fresh-2 start.
  // Checked BEFORE the item-5 boss-immunity check below: Unshaken
  // Command is Dregnar Ashvein's (a world_boss) own named gear piece,
  // with its own specific, documented, charge-limited behavior (2 per
  // combat) that predates this rule and must keep working exactly as
  // before for its own 2 charges -- reordering this after the blanket
  // immunity would make Unshaken Command's own mechanic permanently
  // unreachable (dead code) for the only creature class it was ever
  // built for, which the handoff never asked for.
  const negated = runHookEntry("effect:dra_e02_unshaken_command", creature, "enemy", { state, holder: creature, role: "enemy" });
  if (negated.length) return negated;
  // Ability-tree engine rules, item 5 (18 Dec, LIVE): once Unshaken
  // Command's own charges (if any) are exhausted, or for a boss/
  // world_boss creature with no such item at all, control resistance
  // takes over -- immune outright, no charge limit. See this
  // section's own header for why this single check covers both
  // "immune to lose-next-action" and "boss-kit abilities can't be
  // cancelled" for Concuss, the only real stun source today.
  if (isControlResistant(creature)) return [`${withThe(creature.name, true)} is too steady to be stunned.`];
  // Enemy status system spec v0.2 step 2: enemyStunCharges's own write
  // side -- applyEnemyStatus's stacking branch reproduces the old
  // counter's unbounded accumulate-one-per-cast behavior (stunned is
  // stackable with a generous maxStacks, see enemyabilities.js); its own
  // immunity/control-resistance checks are harmless no-ops here since
  // nothing declares statusImmune:["stunned"] and "stunned" isn't one of
  // the short-control-capped ids -- the real boss gate is the explicit
  // isControlResistant check just above, unchanged.
  applyEnemyStatus(activeEnemySlot(state.combat), "stunned", { turns: 1, appliedBy: "player" });
  return [];
}


// Applies a temporary self-modifier from an active ability directly onto
// the ACTING creature's own (already-per-fight-cloned, so safe to mutate)
// stats — Reckless Charge's self-Defense-penalty, Savage Rush's self-Speed
// buff, and so on. `sign` is -1 for a selfDebuff, +1 for a selfBuff (both
// specs use the same shape: positive amounts meaning "grant this much",
// the sign here just decides whether that amount helps or hurts). Reversed
// exactly, turn for turn, in beginTurn's per-enemy loop below.
// spec's own values are already correctly signed (selfDebuff: { def: -10 },
// selfBuff: { spd: 15 }) — no sign flip needed here, just apply them.
function applyEnemySelfModifier(combat, creature, spec) {
  // Book the reversal on the record that actually owns `creature`, not
  // whoever happens to be active — the onKill path (an enemy finishing an
  // ally) isn't guaranteed to be the active enemy.
  const enemy = combat.enemies.find((e) => e.creatureObj === creature) || combat.enemies[combat.activeIndex];
  const turns = spec.turns || 1;
  for (const [key, raw] of Object.entries(spec)) {
    if (key === "turns" || typeof raw !== "number") continue;
    // `xPct` keys (Predator's Momentum, Endless Pursuit, Overclock, the
    // onActiveUse family) used to be added verbatim as a junk `atkPct`
    // field — the Attack bonus never happened. Convert to a flat amount of
    // the stat's current value, same convention as applyPermanentSelfBuff.
    const isPct = key.endsWith("Pct");
    const stat = isPct ? key.slice(0, -3) : key;
    const amount = isPct ? Math.round((creature[stat] || 0) * raw) : raw;
    if (!amount) continue;
    creature[stat] = (creature[stat] || 0) + amount;
    enemy.selfBuffs.push({ stat, amount, turnsLeft: turns });
  }
}

// Adds a PERMANENT-for-the-fight self-buff directly onto a creature's own
// stats — used by the once-per-combat/staged/stacking Health-based
// passives below (Cornered, Unyielding, King's Fury, ...), which the
// codex phrases as "until the end of combat"/"for the encounter" rather
// than a plain few-turn window, so unlike applyEnemySelfModifier's
// selfBuffs bookkeeping, nothing here ever reverses it. `xPct` keys scale
// the stat's CURRENT value (Cornered's +20% Attack); plain keys add flat.
function applyPermanentSelfBuff(creature, buff) {
  if (!buff) return;
  for (const [stat, amount] of Object.entries(buff)) {
    if (stat === "turns" || typeof amount !== "number") continue;
    if (stat.endsWith("Pct")) {
      const baseStat = stat.slice(0, -3);
      creature[baseStat] = Math.round((creature[baseStat] || 0) * (1 + amount));
    } else {
      creature[stat] = (creature[stat] || 0) + amount;
    }
  }
}

// Enemy Ability Engine: per-round passive upkeep for one alive enemy —
// reversing any expired temporary self-buff/self-debuff from an Active
// (Reckless Charge's -Defense, Savage Rush's +Speed, ...), plus the
// recurring Health-based/regen passives that fire every round regardless
// of whether this creature's own action this round was an Active or a
// plain attack (resolveEnemyActiveAbility only ever resolves the reactive,
// "when I act" passives — firstAttack/bonusVsX — not these).
function tickEnemyPassives(state, e) {
  const lines = [];
  const creature = e.creatureObj;
  e.selfBuffs = (e.selfBuffs || []).filter((b) => {
    b.turnsLeft -= 1;
    if (b.turnsLeft > 0) return true;
    creature[b.stat] = (creature[b.stat] || 0) - b.amount;
    return false;
  });
  // abilityCooldowns was set (resolveEnemyActiveAbility) and read (its own
  // eligibility filter) but never counted back down anywhere — an active
  // ability, once used, stayed locked out for the rest of the fight
  // instead of recovering after its own authored cooldown. One tick per
  // round here, the same cadence selfBuffs above already ticks at.
  for (const id of Object.keys(e.abilityCooldowns || {})) {
    if (e.abilityCooldowns[id] > 0) e.abilityCooldowns[id] -= 1;
  }
  // Sure Foundation (DRA-E05): "expires after one full global turn if
  // unused" — ticked here, the same once-per-round cadence selfBuffs/
  // abilityCooldowns above already use, since the charge is granted by
  // whoever ATTACKS this creature (rollPlayerDamage), not by anything on
  // this creature's own turn, so it has no other natural tick point.
  if (creature.sureFoundationBonusDef && creature.sureFoundationBonusDefTurnsLeft > 0 && --creature.sureFoundationBonusDefTurnsLeft <= 0) {
    creature.sureFoundationBonusDef = 0;
  }
  if (!e.alive || e.maxHp <= 0) return lines;
  lines.push(...tickEnemyPassiveForms(e));
  for (const pid of creature.passives || []) {
    const p = getEnemyAbility(pid);
    if (!p) continue;
    if (p.trigger === "regenPerTurn") {
      lines.push(...runHookEntry(`passive:${pid}`, creature, "enemy", { state, holder: creature, role: "enemy", enemySlot: e, creature }));
    } else if (p.trigger === "healthBelowPct" && !e.passiveOnceFlags[pid] && e.hp / e.maxHp <= p.threshold) {
      e.passiveOnceFlags[pid] = true;
      runHookEntry(`passive:${pid}`, creature, "enemy", { state, holder: creature, role: "enemy", enemySlot: e, creature, combat: state.combat });
      lines.push(`${withThe(creature.name, true)} is hurt, and hits back harder for it.`);
    } else if (p.trigger === "whileAllyAlive") {
      // Pack Discipline/Criminal Command/Ruthless Authority (Sanguivorum
      // Criminal Underworld): a continuous, reversible conditional self-buff
      // — "while a summon/ally lives" toggles cleanly on and off as that
      // condition changes, unlike every other once-per-combat trigger
      // above. scope "summon" checks a specific summonKey (Pack
      // Discipline's own handler-summon-only condition); the default scope
      // reuses H11's bonusVsAllyAlive precedent — "any other alive,
      // non-friendly enemy counts as an ally," no species/group tag check.
      // Section Discipline/Command Discipline (Sanguivorum Imperial
      // Military, scope "division") / Marine Discipline (scope "family"):
      // two new scope values — "division" matches iff any OTHER alive
      // enemy shares this creature's own `division` BESTIARY tag
      // ("imperial_military"); "family" matches iff any other alive enemy
      // shares its own narrower `family` tag ("aqualis", ...). Same
      // reversible toggle-via-applyPermanentSelfBuff/negation shape as the
      // "summon"/default scopes above — just a different match condition.
      const flagKey = pid + ":active";
      const matches = p.scope === "summon"
        ? state.combat.enemies.some((x) => x.alive && x !== e && x.summonSourceKey === (p.summonKey || pid))
        : p.scope === "division"
        ? state.combat.enemies.some((x) => x.alive && x !== e && creature.division && x.creatureObj.division === creature.division)
        : p.scope === "family"
        ? state.combat.enemies.some((x) => x.alive && x !== e && creature.family && x.creatureObj.family === creature.family)
        : state.combat.enemies.some((x) => x.alive && x !== e && !x.creatureObj.friendly);
      const wasActive = !!e.passiveOnceFlags[flagKey];
      if (matches !== wasActive) {
        const selfBuff = runHookEntryValue(`passive:${pid}`, creature, "enemy", { holder: creature, role: "enemy" });
        if (selfBuff) {
          if (matches) {
            e.passiveOnceFlags[flagKey] = true;
            applyPermanentSelfBuff(creature, selfBuff);
          } else {
            e.passiveOnceFlags[flagKey] = false;
            const negated = {};
            for (const [stat, amount] of Object.entries(selfBuff)) negated[stat] = -amount;
            applyPermanentSelfBuff(creature, negated);
          }
        }
      }
    } else if (p.trigger === "whileAlliesDiverse") {
      // Combined-Arms Authority (Arbitarius Commander, Sanguivorum
      // Imperial Military): a genuinely new passive trigger — matches iff
      // at least `minDistinct` DISTINCT `family` values are alive among
      // this creature's own `division` (counting the creature's own
      // family as one of them). Same reversible toggle shape as
      // whileAllyAlive just above, placed as a sibling branch in the same
      // per-round passive-upkeep loop.
      const flagKey = pid + ":active";
      const distinctFamilies = new Set(
        state.combat.enemies.filter((x) => x.alive && x.creatureObj.division === creature.division).map((x) => x.creatureObj.family)
      );
      const matches = distinctFamilies.size >= (p.minDistinct || 2);
      const wasActive = !!e.passiveOnceFlags[flagKey];
      if (matches !== wasActive) {
        const selfBuff = runHookEntryValue(`passive:${pid}`, creature, "enemy", { holder: creature, role: "enemy" });
        if (selfBuff) {
          if (matches) {
            e.passiveOnceFlags[flagKey] = true;
            applyPermanentSelfBuff(creature, selfBuff);
          } else {
            e.passiveOnceFlags[flagKey] = false;
            const negated = {};
            for (const [stat, amount] of Object.entries(selfBuff)) negated[stat] = -amount;
            applyPermanentSelfBuff(creature, negated);
          }
        }
      }
    } else if (p.trigger === "healthStagedBuff") {
      const flagKey = pid + ":stage";
      const reached = (p.stages || []).filter((s) => e.hp / e.maxHp <= s).length;
      const already = e.passiveOnceFlags[flagKey] || 0;
      if (reached > already) {
        runHookEntry(`passive:${pid}`, creature, "enemy", { state, holder: creature, role: "enemy", enemySlot: e, creature, stagesToApply: reached - already });
        e.passiveOnceFlags[flagKey] = reached;
        lines.push(`${withThe(creature.name, true)} grows steadier under punishment.`);
      }
    } else if (p.trigger === "everyPctHealthLostStacking") {
      const lostFraction = 1 - e.hp / e.maxHp;
      const stacks = Math.floor(lostFraction / p.pct);
      if (stacks > e.healthLostStacks) {
        runHookEntry(`passive:${pid}`, creature, "enemy", { state, holder: creature, role: "enemy", enemySlot: e, creature, stacksToApply: stacks - e.healthLostStacks });
        e.healthLostStacks = stacks;
        lines.push(`${withThe(creature.name, true)} grows more dangerous as the fight wears on.`);
      }
    } else if (p.trigger === "periodicSummon") {
      // Corrupted Grove: "at the end of every third turn" — counted per
      // round here (this creature's own passive tick already only runs
      // once per round), reusing passiveOnceFlags as a plain counter the
      // same way healthStagedBuff's own flagKey does above.
      const counterKey = pid + ":turns";
      const turns = (e.passiveOnceFlags[counterKey] || 0) + 1;
      e.passiveOnceFlags[counterKey] = turns;
      if (turns % p.everyNTurns === 0) {
        lines.push(...runHookEntry(`passive:${pid}`, creature, "enemy", { state, holder: creature, role: "enemy", enemySlot: e, creature }));
      }
    }
  }
  // ---- Sanguivorum Criminal Underworld item effects: per-round cooldown
  // ticks and HP-threshold reactions. Unlike the passives loop above,
  // these key off the wearer's own equipped-item presence directly (not
  // a creature.passives entry) — same wearer-neutral convention as
  // guarded_strike/brace already use elsewhere in this file.
  if (creature.smugglersGuardCooldown > 0) creature.smugglersGuardCooldown -= 1;
  if (creature.tyrantsEdgeCooldown > 0) creature.tyrantsEdgeCooldown -= 1;
  // Duelist's Bulwark/Champion's Poise (shared repeatableMitigation*
  // fields, Sanguivorum Security and Enforcement / Independent Armed
  // Groups) / Arena Riposte (intrinsic, Security and Enforcement) / Arena
  // Counter (intrinsic, Independent Armed Groups — shares Arena Riposte's
  // own arenaRiposteCooldown/arenaRiposteUsesThisCombat field pair, a
  // per-creature-instance mechanism, never cross-contaminating a
  // DIFFERENT creature that also happens to carry a counterOnSuccessfulHit
  // passive) — all their own CD4 cooldowns, same once-per-round tick as
  // the two lines above.
  if (creature.repeatableMitigationCooldown > 0) creature.repeatableMitigationCooldown -= 1;
  if (creature.arenaRiposteCooldown > 0) creature.arenaRiposteCooldown -= 1;
  // Enemy-side Ally Protection Reaction mirror (enemyAllyProtectionMultiplier
  // above) — same CD5 tick cadence as the player-side version's own
  // allyProtectionCooldown decrement (resolveSpeedInitiative/beginTurn).
  if (creature.allyProtectionCooldown > 0) creature.allyProtectionCooldown -= 1;
  // Prepare Ballista's banked state (lives on the enemy RECORD, `e` —
  // see resolveEnemyAction/resolveEnemyActiveAbility) and Calculated
  // Preparation's banked ACC bonus (lives on `creature`, same convention
  // as sureFoundationBonusDef above) — both Sanguivorum Imperial
  // Military — decay by one of the wearer's own rounds per tick, same
  // once-per-round cadence as every other countdown in this function.
  if (e.ballistaPreparedTurnsLeft > 0) e.ballistaPreparedTurnsLeft -= 1;
  if (creature.bankedAttackAccBonusTurnsLeft > 0 && --creature.bankedAttackAccBonusTurnsLeft <= 0) {
    creature.bankedAttackAccBonus = 0;
    // Silent Preparation's dmgMultBonus (Sanguivorum Independent Armed
    // Groups) decays alongside the ACC bonus it was banked with — same
    // single countdown, not a separate one.
    creature.bankedAttackDmgMultBonus = 0;
  }
  // M1/M3 close-out (1 Dec, Tyler's own item 3): Handler's Resilience/
  // Conqueror's Resolve used to be their own bespoke inline block here
  // (a presence-only registry entry covered the M1 catalogue gap only,
  // per the earlier note this replaces) -- now real registry entries
  // (modifiers.js's own effect:sang_cu_ie008_handlers_resilience/
  // effect:sang_cu_ie013_conquerors_resolve, hook "turn.start"), picked
  // up by the SAME generic fan-out just below this comment (nothing
  // else runs between the old inline position and that fan-out's own
  // call, so the dispatch position is unobservably the same) -- not
  // excluded by that fan-out's own passive-source filter, since both
  // are gear-sourced effects, not creature.passives entries.
  // R2b (30 Nov, Tyler's own "build the remaining enemy-side dispatch
  // sites" item 1): a generic turn.start fan-out for the enemy's OWN
  // WORN-GEAR entries (set bonuses, items, statuses) -- the gear-based
  // counterpart to beginTurn's own per-key turn.start dispatch for the
  // player. Excludes any `source.kind === "passive"` entry: those are
  // already dispatched by this same function's own per-pid loop above
  // (passive:<pid> keys, via runHookEntry/runHookEntryValue) -- firing
  // them again here by hook name would run their behavior twice for the
  // same tick. No gear-based entry has ever been authored with an R2
  // `when` gate on a passive source (passives are already
  // enemy-exclusive; nothing to widen), so this exclusion is safe for
  // every entry registered today and any future R2-widened one. No
  // registry entry's holders include "enemy" for a non-passive
  // turn.start source yet, so this is always a no-op, byte-identical.
  for (const r of runHook("turn.start", creature, "enemy", { state, holder: creature, role: "enemy", enemySlot: e, creature }, (entry) => entry.source.kind === "passive")) {
    if (typeof r.result === "string") lines.push(r.result);
    else if (Array.isArray(r.result)) lines.push(...r.result);
  }
  return lines;
}

// Engine Build List Tier 2 item 3 (23 Dec): shared reaction-hook
// primitives serving Lancer's Set the Spear, Kabal Discipline's
// Counterspell, Kabal Inquisitor's Reflective Counter and Skirmisher's
// Countercut. "Respond to an enemy action as it happens: cancel it, or
// counter first" splits into two shapes -- Counterspell's own CANCEL
// (the triggering ability never resolves at all) and Set the Spear's
// own COUNTER-FIRST (the reaction's hit lands before the enemy's own
// attack, which still goes on to resolve afterward) -- plus a shared
// exclusivity rule with the already-live Riposte mechanic and a melee-
// only gate for the two melee reactions. "Surprised units get no
// reactions during a surprise round" needs no new code here: every one
// of these primitives is meant to be called from inside the normal
// per-creature turn dispatch, the same place maybeRiposte already lives
// and which resolveEnemyAmbushSurpriseRound's own header comment
// already confirms it NEVER reaches ("that only fires from inside a
// PLAYER action function... not reachable from here"). Nothing live
// calls any of this yet -- Counterspell/Set the Spear/Reflective
// Counter/Countercut are all still "named but unbuilt" (ambush.js's own
// phrase for this exact situation) -- so every existing fight is
// unaffected.
//
// Counterspell's own shape: "This round, the next enemy ability aimed
// at your party is cancelled (basic attacks aren't)." Armed by the
// player (or any future holder), consumed by tryReactionCancel the
// first time a matching enemy ACTIVE ability (never a basic attack --
// the caller's own job to only call this for one) is about to resolve.
function armReactionCancel(holder, opts) {
  holder.pendingReactionCancel = { matchTags: (opts && opts.matchTags) || null, armedRound: (opts && opts.armedRound) != null ? opts.armedRound : null };
}
function clearReactionCancel(holder) {
  holder.pendingReactionCancel = null;
}
// Call wherever an enemy's active ability is about to resolve, before
// any roll/damage. `enemyAbility` is the ability about to fire (read
// for its own `tags`, matched against `matchTags` if armReactionCancel
// was given one -- omit matchTags to cancel the next active regardless
// of tags, Counterspell's own plain shape); `enemySlot` is that
// creature's own roster slot. "Boss flag: cancelling a boss's signature
// ability" -- blocked outright while enemyAbility is that boss's own
// currently-pending kit windup, the same real data (slot.bossState,
// slot.creatureObj's own dangerClass) and reasoning item 1's
// raiseEnemyAbilityCooldown already established for "boss-kit abilities
// can't be delayed" -- cancelling is the same protection, a different
// verb. Consumes the armed reaction on a successful cancel (one
// cancellation per arming, not per round) -- a miss (no match, boss-kit
// protected, or nothing armed) leaves it armed for the next attempt.
function tryReactionCancel(state, holder, enemyAbility, enemySlot) {
  const pending = holder.pendingReactionCancel;
  if (!pending) return { cancelled: false, reason: "notArmed" };
  const creature = enemySlot.creatureObj;
  if (isControlResistant(creature) && enemySlot.bossState && enemySlot.bossState.pendingWindup === enemyAbility.id) {
    return { cancelled: false, reason: "bossKitProtected" };
  }
  if (pending.matchTags && !pending.matchTags.some((t) => (enemyAbility.tags || []).includes(t))) {
    return { cancelled: false, reason: "noTagMatch" };
  }
  clearReactionCancel(holder);
  return { cancelled: true, cancelledAbility: enemyAbility };
}
// Set the Spear's own shape: "When an enemy uses a charge or pounce on
// you, counter-hit it first." A pure eligibility check (does this
// ability's own tags match what the reaction watches for) -- the actual
// counter-hit's damage formula belongs to whichever future ability
// defines it (each of the 4 trees' own %), the same "primitive decides,
// a future ability dispatches its own numeric application" split item
// 1's consumeEnemyStatusStacks/raiseEnemyAbilityCooldown already drew.
function matchesReactionTrigger(enemyAbility, matchTags) {
  return !!(enemyAbility && matchTags && matchTags.some((t) => (enemyAbility.tags || []).includes(t)));
}
// "Melee reactions never fire on ranged/spell attacks" -- Set the
// Spear/Countercut (melee reactions) only fire against a melee
// delivery; Counterspell/Reflective Counter are delivery-agnostic (a
// spell cancel isn't limited to melee) and never call this. `delivery`
// is the attacking enemy's own resolved delivery (enemyAttackDelivery,
// js/engine/formation.js), the same value pickEnemyAttackTarget already
// threads through.
function meleeReactionEligible(delivery) {
  return delivery === "melee";
}
// "Only one counter per missed attack: Riposte and Countercut never
// both fire; the stronger one does." Pass either candidate as
// `{ magnitude, ... }` (its own damage multiplier/percentage, whatever
// scale the two counters share) or null/undefined if that one isn't
// even eligible this instance; returns whichever one should actually
// fire (null if neither is). A tie keeps `a` -- Riposte is expected to
// be passed as `a`, preserving its existing precedence as the one real,
// live mechanic today.
function pickStrongerCounter(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return b.magnitude > a.magnitude ? b : a;
}
// "A reaction's own damage counts as a hit, but can never trigger
// another reaction." A plain marker any reaction's own damage-
// application ctx can carry down to whatever it calls, for a future
// nested check (none exists today -- every reaction above is new) to
// read and bail out on, rather than each reaction re-deriving its own
// ad hoc recursion guard.
function isInsideReaction(ctx) {
  return !!(ctx && ctx.insideReaction);
}

// Riposte: a free follow-up hit whenever the enemy's retaliation dealt
// zero damage (stunned, evaded, Decoy, or reduced to 0 by defense). Called
// by every action that either goes through resolveEnemyAttackOnPlayer (when
// its returned damage is 0) or otherwise guarantees a damage-free counter
// (Decoy, which doesn't call resolveEnemyAttackOnPlayer at all). White
// Watch's 4pc set bonus raises the multiplier from 0.5x to 0.75x; its 6pc
// grants a stacking +2 Defense for the rest of the fight each time this fires.
// Step 1f-iii §4 (found while scoping audit rule P1, after 1f-iv): this
// is the "maybeRiposte" the handoff's own reaction list names alongside
// riposteCounterOnPlayer/riposteCounterByAllyOnEnemy/riposteCounterByEnemyOnAlly/
// arenaRiposteCounterOnPlayer -- the PLAYER's own Riposte gear, countering
// the ENEMY, the one direction the rest of 1f-iii's work never touched.
// Eligibility ("does the player even have Riposte, is the target already
// dead") stays outside the pipeline, same as every other reaction's own
// wrapper; the actual roll/damage/kill now runs through
// resolveRiposteCounterPlayer, steps 2-5.
// Skirmisher's Countercut (23 Dec): its own rank% by rank 1-3 -- not a
// node.ability field (Countercut is a bare passive, same "pure data
// marker" convention The Blooding/Ash and Ember use), so it lives here
// as a small local constant, same precedent Unending Onslaught's own
// inline [0.5, 0.7] array (resolver.js) already set.
const COUNTERCUT_PCT_BY_RANK = [0.4, 0.5, 0.6];
// Lancer's Set the Spear (23 Dec): "counter-hit it first for 60/80/100%" -- read by resolveEnemyAttackOnPlayer (pipeline.js).
const SET_THE_SPEAR_PCT_BY_RANK = [0.6, 0.8, 1.0];
function maybeRiposte(holder, creature) {
  // M2 close-out (30 Nov): param renamed state -> holder -- genuinely
  // player-only (the player's own Riposte; see the comment just below
  // on why enemy/ally Riposte is a separate, parallel mechanism).
  if (!holder.combat || activeEnemySlot(holder.combat).hp <= 0) return [];
  const hasGearRiposte = hasModifier(holder, "player", "effect:riposte");
  const countercutRank = (holder.learnedNodes && holder.learnedNodes.countercut) || 0;
  // Untouchable (23 Dec): "every dodge triggers Countercut at full
  // damage" for its own window -- uncapped (no once-per-round gate)
  // and at 100%, overriding Countercut's own rank% entirely while active.
  const untouchableActive = holder.combat.player.untouchableTurnsLeft > 0;
  const countercutAvailable = countercutRank > 0 && (untouchableActive || !holder.combat.player.countercutUsedThisRound);
  // Scout doc rule: "Countercut and the Riposte gear effect never both
  // fire; the stronger one does" -- compared by their own real damage
  // percentages at the point both would trigger, not a hardcoded
  // assumption either way.
  if (!hasGearRiposte && !countercutAvailable) return [];
  const countercutPct = untouchableActive ? 1.0 : COUNTERCUT_PCT_BY_RANK[Math.min(countercutRank, COUNTERCUT_PCT_BY_RANK.length) - 1];
  if (countercutAvailable && (!hasGearRiposte || countercutPct > riposteMultiplier(holder))) {
    if (!untouchableActive) holder.combat.player.countercutUsedThisRound = true;
    return resolveCountercutCounterPlayer(holder, creature, countercutPct);
  }
  if (!hasGearRiposte) return [];
  return resolveRiposteCounterPlayer(holder, creature);
}

// Generalized Riposte, for an enemy or ally wearer: the same "a free 0.5x
// follow-up when the incoming hit deals zero damage" idea as maybeRiposte
// above, mirrored at the three places a non-player wearer's own attacker
// can land a zero-damage hit (a miss) on it — called right at each of
// those miss branches rather than through a shared "retaliation dealt 0"
// signal, since enemies/allies have no equivalent compound retaliation
// call for that signal to live in. No Clash of Steel/White Watch
// widening — both are player-only Regalia systems.
//
// Non-player trigger cap (G5B8-EQ-REG-01 follow-up, Enemy-Design-approved
// Option C): a floor party generates far more miss-events per fight than
// a single attacker does, so an uncapped non-player Riposte scales with
// party size rather than fight length — confirmed severe on at least one
// natural carrier (Naqari Section Leader). Capped at once per round
// (riposteUsedThisRound, reset in resolveSpeedInitiative alongside
// counterGuardUsedThisRound/actedEarlyThisRound) AND twice total per
// combat (riposteUsesThisCombat, never reset mid-fight — a fresh
// creature/ally record every combat already gives it a clean slate).
// The damage formula and eligible triggers below are byte-for-byte
// unchanged from before this cap existed; this only gates whether a
// non-player wearer's reaction fires THIS instance. The player's own
// Riposte (maybeRiposte above) is untouched — uncapped, as before.
function nonPlayerRiposteCapAllows(wearer) {
  if (!wearer) return false;
  if (wearer.riposteUsedThisRound) return false;
  if ((wearer.riposteUsesThisCombat || 0) >= 2) return false;
  return true;
}
function markNonPlayerRiposteFired(wearer) {
  wearer.riposteUsedThisRound = true;
  wearer.riposteUsesThisCombat = (wearer.riposteUsesThisCombat || 0) + 1;
}
// Riposte, generalized, for the enemy wearer whose own retaliation the
// PLAYER'S attack just missed -- reached today from basic_attack's own
// declared missLine (js/data/actions.js's PLAYER_ACTION_DEFS.basic_
// attack), never hardcoded into rollToHitPlayerActor itself. Step 1f-iii
// §4: the actual counter-strike now runs through steps 2-5, target
// fixed to the attacker (the player) -- resolveRiposteCounterOnPlayer,
// pipeline.js. Eligibility/cap bookkeeping stays here, outside the
// pipeline, matching every other reaction's own pre-check.
function riposteCounterOnPlayer(state, creature) {
  if (!hasModifier(creature, "enemy", "effect:riposte") || !state.combat || activeEnemySlot(state.combat).hp <= 0) return [];
  // Predator's Way's Aunel (23 Dec): "your next attack... can't be
  // countered" -- a one-shot flag riding the SAME pendingNextAttackBuff
  // slot Red Tithe/Feint already consume (so it shares their exact
  // lifecycle: set on a kill, cleared the moment the next attack
  // actually lands), read here AND in arenaRiposteCounterOnPlayer below
  // so "can't be countered" covers both of this engine's real
  // counter-on-player mechanisms, not just one.
  if (state.combat.player.pendingNextAttackBuff && state.combat.player.pendingNextAttackBuff.cannotBeCountered) return [];
  if (!nonPlayerRiposteCapAllows(creature)) return [];
  markNonPlayerRiposteFired(creature);
  return resolveRiposteCounterOnPlayer(state, creature);
}
// Arena Riposte (Ovum Veteran Guard, Sanguivorum Security and
// Enforcement) — a genuinely new mechanism, the OPPOSITE trigger
// condition of riposteCounterOnPlayer just above (which fires on a MISS):
// "on a damaging hit landed against the wearer BY THE PLAYER, 0.8x the
// wearer's own Attack as a counter-strike back at the player; CD4 wearer
// turns, max twice per combat; no recursive reactions." Modeled closely
// on riposteCounterOnPlayer — same effectiveEnemyAtk/effectivePlayerDef/
// mitigate/mitigateAndApplyHitOnPlayer/resolvePlayerDefeatOrDowned helper
// calls, and the same randInt(atk-1, atk+2) damage-roll shape — but
// hooked into playerAttack's SUCCESSFUL-hit branch instead of the miss
// branch, and gated by its OWN independent cooldown/cap pair
// (arenaRiposteCooldown/arenaRiposteUsesThisCombat) rather than
// riposteUsedThisRound/riposteUsesThisCombat, which belong to the
// unrelated miss-triggered Riposte mechanic above — reusing those would
// double-gate (or cross-contaminate caps) for a creature that somehow had
// both. Arena Riposte is an INTRINSIC ability (creature.passives), not an
// item effect, so it's gated the same way checkCounteringGuard's own
// "counterOnHit" passive lookup is (creature.passives.map(getEnemyAbility)
// .find(...)), NOT via an equipped-item presence check (which only ever
// reads *equipped item* effects, never an intrinsic passive). "No
// recursive reactions" holds for free from where this is called
// (playerAttack's own successful-hit branch, never re-entered by anything
// this function itself does): the counter-strike below only ever calls
// mitigateAndApplyHitOnPlayer/resolvePlayerDefeatOrDowned against the
// PLAYER, nothing that could trigger Arena Riposte again.
function hasArenaRiposteAbility(creature) {
  return (creature.passives || []).some((pid) => {
    const p = getEnemyAbility(pid);
    return p && p.trigger === "counterOnSuccessfulHit";
  });
}
// Step 1f-iii §4: the actual counter-strike now runs through steps 2-5,
// target fixed to the player -- resolveArenaRiposteCounterOnPlayer
// (pipeline.js). Eligibility/cooldown/cap bookkeeping, and the passive's
// own declared multiplier, stay here, outside the pipeline.
function arenaRiposteCounterOnPlayer(state, creature) {
  if (!hasArenaRiposteAbility(creature)) return [];
  if (!state.combat || activeEnemySlot(state.combat).hp <= 0) return [];
  // Predator's Way's Aunel (23 Dec): same cannotBeCountered check as
  // riposteCounterOnPlayer above -- see that function's own comment.
  if (state.combat.player.pendingNextAttackBuff && state.combat.player.pendingNextAttackBuff.cannotBeCountered) return [];
  const cooldown = creature.arenaRiposteCooldown || 0;
  const uses = creature.arenaRiposteUsesThisCombat || 0;
  if (cooldown > 0 || uses >= 2) return [];
  creature.arenaRiposteCooldown = 4;
  creature.arenaRiposteUsesThisCombat = uses + 1;
  const pid = (creature.passives || []).find((id) => {
    const p = getEnemyAbility(id);
    return p && p.trigger === "counterOnSuccessfulHit";
  });
  const mult = runHookEntryValue(`passive:${pid}`, creature, "enemy", { holder: creature, role: "enemy" });
  return resolveArenaRiposteCounterOnPlayer(state, creature, mult || 0.8);
}
// Wearer = the ENEMY an ally's attack just missed (target, not the ally) —
// the enemy counters the ally. Called from rollToHitAllyActor's own miss
// branches (step 1f-iii §4: through steps 2-5, target fixed to the
// ally -- resolveRiposteCounterByEnemyOnAlly, pipeline.js). Eligibility/
// cap bookkeeping stays here, outside the pipeline.
function riposteCounterByEnemyOnAlly(state, target, ally) {
  if (!target || !target.alive || !hasModifier(target.creatureObj, "enemy", "effect:riposte")) return [];
  if (!nonPlayerRiposteCapAllows(target.creatureObj)) return [];
  markNonPlayerRiposteFired(target.creatureObj);
  return resolveRiposteCounterByEnemyOnAlly(state, target, ally);
}
// Wearer = the ALLY an enemy's attack just missed — the ally counters the
// enemy. Called from rollToHitAllyActor's own miss branch (step 1f-iii
// §4: through steps 2-5, target fixed to the attacker --
// resolveRiposteCounterByAllyOnEnemy, pipeline.js). Eligibility/cap
// bookkeeping stays here, outside the pipeline, matching every other
// reaction's own pre-check (maybeCompanionRetaliate's own shape).
function riposteCounterByAllyOnEnemy(state, ally, enemySlot) {
  if (!enemySlot || !enemySlot.alive || !hasModifier(ally, "ally", "effect:riposte")) return [];
  if (!nonPlayerRiposteCapAllows(ally)) return [];
  markNonPlayerRiposteFired(ally);
  return resolveRiposteCounterByAllyOnEnemy(state, ally, enemySlot);
}
// Every Choice Matters (Divine Regalia — Ring of Unbroken Consequence)
// and Threads of Consequence (Regalia of the Woven Thread 4pc) both key
// off the same "the enemy's retaliation this turn dealt zero damage"
// signal Riposte already uses (dodge, stun, Decoy, or reduced to 0 by
// Defense) — called at the same 5 call sites as maybeRiposte.
function applyDodgeBlockNegateBonuses(state) {
  if (!state.combat) return [];
  const lines = [];
  // Every Choice Matters / Threads of Consequence: migrated (task 40, 24
  // Nov; Threads of Consequence moved off its own inline if-block onto
  // this same fan-out R1b slice 10, 28 Nov) -- see modifiers.js's own
  // effect:every_choice_matters/set:Regalia of the Woven Thread:4:
  // threads_of_consequence_trigger, the first real dispatches of
  // applyAndReact.onZeroDamage (declared, never dispatched before task
  // 40). Fan-out is safe here -- nothing else is registered on this hook.
  lines.push(...runReactionHook("applyAndReact.onZeroDamage", state, "player", { state, holder: state, role: "player" }));
  return lines;
}

// Resolves a cooldowns object key (an element id or a tree node id) to
// its display name — ELEMENT_ABILITIES is keyed by id with its own
// .name, so this works for a mage's currently-cooling-down technique;
// anything else (a tree node id, including every Apothecary active
// now that APOTHECARY_ABILITIES is gone) falls through to
// findAnyClassTreeNode below.
function cooldownDisplayName(key) {
  if (ELEMENT_ABILITIES[key]) return ELEMENT_ABILITIES[key].name;
  const node = findAnyClassTreeNode(key);
  if (node) return node.name;
  return key;
}

// Twist of Fate (Regalia of the Laughing Gale 4pc): migrated for real
// into the registry's own twistOfFateReaction behavior (js/data/modifiers.js,
// applyAndReact.onFavorableRoll, fired from loadedDiceMultiplier/Winds of
// Change/applyLaughingGaleMissBonuses) -- this function is retired.

// Unlikely Outcome (Divine Regalia — Ring of Lucky Misfortune): whenever
// an attack against the player fails to land — the same "retaliation
// dealt zero damage" signal Every Choice Matters/Threads of Consequence
// key off, above — the player's next attack is a guaranteed critical hit.
// Called at the same 5 call sites as applyDodgeBlockNegateBonuses.
function applyLaughingGaleMissBonuses(state) {
  if (!state.combat) return [];
  const lines = [];
  // M1 close-out (30 Nov): Unlikely Outcome's own grant moved onto
  // applyDodgeBlockNegateBonuses's own applyAndReact.onZeroDamage
  // fan-out (effect:unlikely_outcome, modifiers.js) -- see that entry's
  // own note for why. This function keeps only its own onFavorableRoll
  // dispatch now.
  lines.push(...runReactionHook("applyAndReact.onFavorableRoll", state, "player", { state, holder: state, role: "player" }));
  return lines;
}

function availableActionNames(state) {
  if (!state.combat) return [];
  // Bug fix (2 Jan 2027), Bug 66: a Mage's six ability trees (Evocation,
  // Warding, Kabal Discipline, Offerendi, Spellblade, Kabal Inquisitor)
  // are learned and typed-command-usable exactly like any other class's
  // own tree, but this used to RETURN here with only the element
  // abilities for a mage, never falling through to the
  // learnedActiveAbilities call below -- so a Mage's own tree actives
  // never showed up in this list at all (buildCombatMenu's "attack"
  // stage mirrors this exact isMage branch, same gap, fixed the same
  // way right below). Typed commands for a tree active never went
  // through this list in the first place (matchTreeAbilityVerb), which
  // is why they always worked regardless.
  if (state.flags.isMage) {
    // Bug fix (2 Jan 2027), Bug 69: tree.attunementAtTier (Offerendi,
    // then Necromancer) overwrites state.primaryElement with a non-
    // castable attunement key once its own tier gate is crossed -- the
    // player's real starting element, stashed at state.flags.
    // attunementOverride.originalElement (same stash pickElement and
    // useElementAbility's own gate already read), was dropped from this
    // list entirely the instant that happened, so its ability vanished
    // from the menu/action list even though useElementAbility's own
    // gate (now fixed the same way) still let it be cast by typed name.
    const originalElement = state.flags.attunementOverride && state.flags.attunementOverride.originalElement;
    const elementNames = [originalElement, state.primaryElement, state.secondaryElement]
      .filter(Boolean)
      .filter((el) => elementAbilityAvailable(state, el))
      .map((el) => ELEMENT_ABILITIES[el].name.toLowerCase());
    const treeNames = learnedActiveAbilities(state, state.class).filter((node) => treeAbilityAvailable(state, node.id)).map((node) => node.name.toLowerCase());
    return elementNames.concat(treeNames);
  }
  // Tier 1 item 1 (24 Dec) removed Warrior/Scout's Feint/Decoy/Ambush/
  // Disarm; this second pass (24 Dec, same ruling restated: "all
  // Knowledge gated skills from the legacy need to be removed in their
  // entirety") removes Apothecary's own separate Knowledge-gated kit
  // (APOTHECARY_ABILITIES, data/tactics.js) the same way -- every class
  // now lists only its own learned tree actives here.
  return learnedActiveAbilities(state, state.class).filter((node) => treeAbilityAvailable(state, node.id)).map((node) => node.name.toLowerCase());
}

// Slipstream (24 Dec): the one choke point every row-change source
// routes through -- Slip (useTreeUtilityAbility), Passing Strike
// (useTreeAbility's action.changesRow), and Gone in the Mist's free
// "shift" verb (parser.js) all call this directly instead of each
// re-deriving the target position or re-checking Blur. Moves the
// player to formation.js's oppositeRowPosition of its current slot via
// moveOrSwapPosition (swapping with whoever's there, same as every
// other caller of that primitive); on success, Blur's own "+10/15/20
// Agility for 1 round" is granted here, the SAME playerBuffs.agi bag
// Evocation's Air rider already writes (Math.max-merged, same
// convention Untouchable/Kar'Mhal's Chosen already use for their own
// playerBuffs keys) -- so it fires no matter which ability caused the
// change. A failed move (e.g. the player isn't on the field, which
// can't happen in a live fight, or an invalid position, which never
// gets passed here) is silently a no-op; the caller's own cast still
// resolves normally either way, same as moveOrSwapPosition's own
// documented failure contract.
function performPlayerRowChange(state, opts) {
  if (!state.combat) return { moved: false, lines: [] };
  const playerUnit = { kind: "player" };
  const from = getUnitPosition(playerUnit, state);
  const target = oppositeRowPosition(from);
  if (!target) return { moved: false, lines: [] };
  const result = moveOrSwapPosition(playerUnit, target, state);
  if (!result.ok) return { moved: false, lines: [] };
  const blurRank = state.learnedNodes.blur || 0;
  if (blurRank > 0) {
    const amount = [10, 15, 20][Math.min(blurRank, 3) - 1];
    const existing = state.combat.player.playerBuffs.agi;
    // Bug fix (2 Jan 2027), Bug 86: same defect, same fix, as Bug 74's
    // own identical turns:1 write on this exact playerBuffs.agi key
    // (Blade Channel's Flicker Step grant, above) -- tickPlayerBuffs
    // (beginTurn) always decrements turns BEFORE that round's own
    // attack/retaliation resolves, so a turns:1 buff was always ticked
    // to 0 and deleted before anyone could act under it. turns:2 is
    // the right fix for every caller EXCEPT Passing Strike: Slip
    // (applyTreeUtilityAbilityEffect) and the free "shift" verb
    // (useShift, which never calls beginTurn at all) both reach here
    // with no beginTurn of THIS action still to come, same as Flicker
    // Step's own post-cast grant above -- but Passing Strike's
    // changesRow call (useTreeAbility's pre-cast block) runs BEFORE
    // usePlayerAction's beginTurn for this SAME cast, so that one
    // extra tick already happens before anyone could even read the
    // buff once. opts.preBeginTurn (set only by that one call site)
    // grants turns:3 to absorb it, landing at the same turns:2
    // (one full surviving round) every other caller gets for free.
    const turns = (opts && opts.preBeginTurn) ? 3 : 2;
    state.combat.player.playerBuffs.agi = { amount: Math.max(existing ? existing.amount : 0, amount), turns };
  }
  notifyPlayerPositionChanged(state);
  return { moved: true, lines: [] };
}
// Riftwalker's Parting Shot (24 Dec): "whenever you change row or
// position, your next attack gains +15/25% crit chance." A SEPARATE
// choke point from performPlayerRowChange's own one ("every row-change
// source routes through this," that function's own header) is needed
// because Step Between (applyTreeUtilityAbilityEffect, above) moves the
// player to an arbitrary ally's position via moveOrSwapPosition
// directly, never through performPlayerRowChange (which only ever
// targets oppositeRowPosition) -- but the doc's own trigger is "change
// row OR position," not "use Slip specifically," so both sources need
// to notify the SAME pending bonus. Stashed (not applied immediately)
// since the triggering move is never itself an attack; consumed by
// stat.critChance's own tree:riftwalker:parting_shot entry
// (modifiers.js) the instant a real crit roll actually happens, same
// "one-shot pending bonus, cleared by the reader" shape Marksman's
// Deadeye already established for pendingCritChanceMultiplier
// (critMultiplier, this file).
function notifyPlayerPositionChanged(state) {
  if (!state.combat) return;
  const rank = state.learnedNodes && state.learnedNodes.parting_shot;
  if (!rank) return;
  const pct = [0.15, 0.25][Math.min(rank, 2) - 1];
  state.combat.player.pendingPartingShotCritPct = Math.max(state.combat.player.pendingPartingShotCritPct || 0, pct);
}

// Slipstream's Gone in the Mist (24 Dec): "you can change rows for
// free each turn" -- genuinely NOT the same shape as an existing
// freeAction node (Oath of Conviction's own contract is "never calls
// beginTurn or writes turnTaken," but Slip's own 2-round cooldown
// would still block a repeat cast even if ITS resolver skipped the
// turn cost -- the cooldown CHECK, useTreeUtilityAbility's own gate,
// runs before any freeAction branch could bypass it). This is instead
// a standalone command (parser.js's "shift" verb), independent of
// Slip's own node/cooldown entirely, gated only on the capstone's own
// window -- never calls beginTurn, never touches state.combat.cooldowns,
// same "doesn't cost the turn" contract, just reached a different way.
function useShift(state) {
  if (!state.combat) return ["There's nothing here to do that."];
  if (!(state.combat.player.goneInTheMistTurnsLeft > 0)) return ["There's nothing to shift away from right now."];
  const result = performPlayerRowChange(state);
  if (!result.moved) return [`You're already as far from ${withThe(getCombatCreature(state).name, false)} as the mist allows.`];
  return [`You drift silently to the other row.`];
}

// Berserker's Frenzy (24 Dec): "each turn a 30% chance you attack a
// random enemy instead of your chosen action. Never targets a
// friendly." pickSummonAttackTarget's own "pick a random ALIVE enemy"
// idiom (summons.js), reused rather than duplicated -- that function's
// own familiar branch is the exact same "random among alive indices"
// shape this needs.
function pickRandomLivingEnemyIndex(state) {
  const enemies = state.combat.enemies;
  const aliveIndices = enemies.map((e, i) => i).filter((i) => enemies[i].alive);
  if (aliveIndices.length === 0) return -1;
  return aliveIndices[Math.floor(Math.random() * aliveIndices.length)];
}

// Berserker's Frenzy (24 Dec): the 30% redirect roll itself, called
// from parser.js's own early intercept (handleInput) right before it
// would otherwise dispatch "fight" or a Berserker tree ability
// normally. Returns { redirected: false } to tell the caller to fall
// through to its own normal dispatch unchanged; { redirected: true,
// lines } when the roll hits and this function already resolved a
// forced basic attack against a random living enemy in its place --
// activeIndex is swapped only for the duration of that one call
// (playerAttack always attacks whatever's currently active) and
// restored afterward if the original target is still alive, the same
// "don't leave targeting in a state normal play could never produce"
// care performPlayerRowChange's own callers already take.
function maybeFrenzyRedirect(state) {
  if (Math.random() >= 0.3) return { redirected: false };
  const originalIndex = state.combat.activeIndex;
  const randomIndex = pickRandomLivingEnemyIndex(state);
  if (randomIndex < 0) return { redirected: false };
  state.combat.activeIndex = randomIndex;
  const targetName = getCombatCreature(state).name;
  state.combat.player.frenzyAutoAttackInFlight = true;
  const lines = playerAttack(state);
  // The fight can end mid-call (the random enemy or the player's own
  // death) -- state.combat is null by the time playerAttack returns in
  // that case, same "check before touching combat state again" care
  // every other post-attack cleanup in this file already takes.
  if (state.combat) {
    state.combat.player.frenzyAutoAttackInFlight = false;
    if (state.combat.enemies[originalIndex] && state.combat.enemies[originalIndex].alive) {
      state.combat.activeIndex = originalIndex;
    }
  }
  return { redirected: true, lines: [`The red mist seizes your arm -- you strike out at ${withThe(targetName, false)} instead.`, ...lines] };
}

// Bulwark (23 Dec): the generic availability check for ANY class-tree
// active -- cooldown (same perfect_recall bypass usePlayerAction/
// useTreeUtilityAbility both already honor) plus requiresShield,
// wherever that field actually lives (node.ability.requiresShield for
// a useTreeUtilityAbility-shaped node, node.ability.action.requiresShield
// for a usePlayerAction-shaped one) -- read generically, never by id.
function treeAbilityAvailable(state, nodeId) {
  if (!state.combat) return false;
  const node = findAnyClassTreeNode(nodeId);
  if (!node || !node.ability) return false;
  if ((state.combat.cooldowns[nodeId] || 0) > 0 && !hasModifier(state, "player", "effect:perfect_recall")) return false;
  const requiresShield = node.ability.requiresShield || (node.ability.action && node.ability.action.requiresShield);
  if (requiresShield && !isWieldingShield(state)) return false;
  // Berserker (24 Dec): the SAME dual-location generic read
  // requiresShield just above uses -- a minimum Rage the player must
  // already have banked before this ability even shows up as
  // selectable (Frenzy needs 100; Skullsplitter/Wild Swings/
  // Worldbreaker/Butcher's Gamble each need their own real cost banked
  // first, same "can't start a cast you can't pay for" contract every
  // cooldown/requiresShield check here already enforces).
  const requiresRage = node.ability.requiresRage || (node.ability.action && node.ability.action.requiresRage);
  if (requiresRage && (state.combat.player.rage || 0) < requiresRage) return false;
  return true;
}

// Bulwark (23 Dec): the single dispatcher every real class-tree active
// goes through once matched by name (parser.js's matchTreeAbilityVerb)
// -- branches purely on which shape the node declares (ability.action
// means "roll-based, route through the existing generic
// usePlayerAction/getActionDef path"; anything else means "utility,
// route through useTreeUtilityAbility"), never on node identity.
// Remedies (23 Dec): targetArg is the optional "on <ally>" tail the
// parser now carries through for any tree ability that declares
// healFriendly/cleanseFriendly (matchTreeAbilityVerb) -- every existing
// caller (and every node that isn't friendly-targeted) just passes
// nothing through, so this stays additive.
function useTreeAbility(state, nodeId, targetArg) {
  const node = findAnyClassTreeNode(nodeId);
  if (node && node.ability && node.ability.action) {
    // Bug fix (31 Dec 2026), Bug 36: the SAME "still recovering" cooldown
    // check usePlayerAction (resolver.js) runs on def.cooldownKey -- but
    // usePlayerAction is only reached at the very end of this block,
    // AFTER costsRage/spendsAllRage/spendsAllRageForHits (below) have
    // already spent their Rage. A cast refused here for still being on
    // cooldown (Skullsplitter/Wild Swings/Worldbreaker/Butcher's Gamble,
    // all real cooldowns) paid its Rage cost anyway and got nothing for
    // it. Checked here instead, before ANY pre-cast side effect, same
    // reasoning and same early-exit shape as the requiresRage gate right
    // below it (added for the identical reason, same date) -- nodeId
    // IS def.cooldownKey for every action-shaped tree ability
    // (getActionDef, actions.js: `cooldownKey: id`), so this reads the
    // exact same state.combat.cooldowns entry resolver.js's own check
    // reads, with the same effect:perfect_recall bypass.
    if ((state.combat.cooldowns[nodeId] || 0) > 0 && !hasModifier(state, "player", "effect:perfect_recall")) {
      return [`${node.name} is still recovering — ${state.combat.cooldowns[nodeId]} more turn(s).`];
    }
    // Bug fix (31 Dec 2026): requiresRage (Berserker's Skullsplitter/
    // Wild Swings/Worldbreaker/Twin Fury's Butcher's Gamble) was only
    // ever read by treeAbilityAvailable (combat.js), which gates the
    // player-facing availableActionNames list, not this real dispatch
    // path -- matchTreeAbilityVerb (parser.js) matches on name alone,
    // so any of these could be cast at any Rage total, including 0.
    // Checked here, before ANY of this block's own pre-cast side
    // effects, because several of these actions spend their Rage cost
    // right in this same block (costsRage/spendsAllRage/
    // spendsAllRageForHits, below) -- a gate placed inside
    // usePlayerAction instead (the natural place for requiresShield's
    // own identical gate) would always see Rage already spent to
    // whatever was left (sometimes 0, by spendsAllRage's own design) by
    // the time it ran, wrongly refusing a cast that had already paid
    // for itself. Same generic field useTreeUtilityAbility's own
    // requiresRage gate reads, directly off node.ability.
    if (node.ability.requiresRage && (state.combat.player.rage || 0) < node.ability.requiresRage) {
      return [`${node.name} needs at least ${node.ability.requiresRage} Rage.`];
    }
    // Toxins' Reagent Flask (23 Dec): the first roll-based tree action
    // whose own effect varies by a player CHOICE at cast time (which of
    // 3 elements) rather than just its rank. action.elementChoice is a
    // new, generic, declared field -- {vocabulary: {<key>: {statusId,
    // damageType}}, default}. usePlayerAction's own signature stays
    // untouched (it drives EVERY roll-based player action in the game,
    // too central a function to widen for one ability's own need); the
    // choice is instead stashed as a transient, one-shot field on
    // combat.player, read by inflictStatusOnHit (actions.js) and by
    // rollPlayerDamageCoreForPipeline's spellDType resolution
    // (pipeline.js, DAMAGE_TYPES_V2-only -- dormant today, wired for
    // when it isn't). targetArg is matchTreeAbilityVerb's own "as
    // <element>" tail (parser.js), gated the same way the pre-existing
    // "on <ally>" tail is -- a bare cast with no match falls back to
    // choice.default, never an error, same as any other optional tail.
    const choice = node.ability.action.elementChoice;
    if (choice) {
      const requested = (targetArg || "").replace(/^as\s+/i, "").trim().toLowerCase();
      const key = requested && choice.vocabulary[requested] ? requested : choice.default;
      const entry = choice.vocabulary[key];
      state.combat.player.pendingElementChoiceStatusId = entry.statusId;
      state.combat.player.pendingElementChoiceDamageType = entry.damageType;
    }
    // Deepfire Alchemy's Volatility (23 Dec): "each bomb you throw adds
    // a Volatility stack" -- action.bomb is a new, generic, declared
    // flag (Velth Charge/Athek Pot/Valdrek Charge; Gethak Unbound is
    // deliberately excluded, see its own spendsVolatility branch below)
    // gated on the player having actually learned Volatility (rank 0:
    // no stacking at all, same as every other passive-gated mechanic in
    // this series). Unconditional on cast, not on hit -- "throw", not
    // "land". gainCounter is Tier 2 item 6's own per-fight-counter
    // primitive, built with this tree's own Volatility explicitly in
    // mind (see its own header comment). The stack is added BEFORE
    // usePlayerAction resolves this hit, so the bomb that pushes the
    // count up also benefits from its own new stack in Volatility's own
    // calculateDamage.outgoing entry (modifiers.js) -- a judgment call
    // (the doc doesn't say either way), not an ambiguity worth
    // escalating. At 5 stacks (cap), every bomb ALSO burns the caster
    // for 5% of max Health -- Skrel (if learned) reduces that burn the
    // same way it reduces any other incoming Fire damage, applied
    // inline here rather than through the full calculateDamage.incoming
    // chain, since this is a self-inflicted cost (Red Tithe's own
    // Health cost is the precedent) that no OTHER incoming-mitigation
    // effect is meant to touch -- only Skrel's own stated exception.
    const preLines = [];
    if (node.ability.action.bomb && (state.learnedNodes.volatility || 0) > 0) {
      const gain = gainCounter(state.combat.player, "deepfireVolatilityStacks", 1, 5);
      if (gain.atCap) {
        const skrelRank = state.learnedNodes.skrel || 0;
        const skrelMult = skrelRank ? 1 - [0.15, 0.30][Math.min(skrelRank, 2) - 1] : 1;
        const burn = Math.ceil(state.maxHealth * 0.05 * skrelMult);
        preLines.push(`Volatility surges past its limit -- the blaze licks back at you.`, ...applySelfHealthCost(state, burn));
        if (!state.combat) return preLines;
      }
    }
    // Deepfire Alchemy's Packed Powder (23 Dec): "each bomb also hits
    // the other enemies in the target's row, for 10/15/20% of its own
    // damage" -- only meaningful for a bomb that's still single-target
    // (action.packedPowderSplashEligible; Athek Pot/Valdrek Charge/
    // Gethak Unbound already hit a row or the whole field, so there's
    // no "other enemies" left for this to add). Stashed as a transient
    // fraction on combat.player (same shape as every other one-shot
    // cast-time stash in this series) rather than cloning the action
    // object -- pipeline.js's chooseTargets/resolver.js's
    // resolvePlayerSplashTargets read it generically from there,
    // computing that cast's own splash pct on the fly from the
    // primary's base pct array, since the fraction depends on a rank
    // the player chose at build time, not on anything the action's own
    // authored fields could carry statically.
    state.combat.player.packedPowderFraction = node.ability.action.packedPowderSplashEligible && (state.learnedNodes.packed_powder || 0) > 0
      ? [0.10, 0.15, 0.20][Math.min(state.learnedNodes.packed_powder, 3) - 1] : 0;
    // Deepfire Alchemy's Gethak Unbound (23 Dec): "spends all Volatility:
    // every enemy takes 80% plus 15%/20% per stack spent" -- the stack
    // count is read and spent ONCE here, before the hit resolves, into
    // a frozen one-shot multiplier (pendingGethakUnboundBonusPct) so
    // every packSplash target in this SAME cast gets the identical
    // bonus, rather than each of packSplash's independent per-target
    // damage calcs re-reading (and re-spending) a live counter the
    // first target's own calc would already have zeroed.
    if (node.ability.action.spendsVolatility) {
      const stacksSpent = spendAllCounter(state.combat.player, "deepfireVolatilityStacks").spent;
      const rank = state.learnedNodes[nodeId] || 1;
      const pctPerStack = [0.15, 0.20][Math.min(rank, 2) - 1];
      state.combat.player.pendingGethakUnboundBonusPct = stacksSpent * pctPerStack;
    }
    // Wildcasting's Strain (24 Dec): action.addsWildcastingStrain is a
    // new, generic, declared field (the amount by which THIS spell
    // raises Strain -- 1 for most of the tree's own actives, 2 for
    // Wild Surge) read the same "by name, not by action identity" way
    // action.bomb/spendsVolatility are just above. gainWildcastingStrain
    // (combat.js, alongside gainCounter) handles the atCap->Exhaustion
    // trigger itself. Overflow/Unbound deliberately omit this field --
    // see each node's own comment (abilitytrees.js) for why.
    if (node.ability.action.addsWildcastingStrain) {
      const gain = gainWildcastingStrain(state, node.ability.action.addsWildcastingStrain);
      if (gain.exhausted) preLines.push(`Strain overwhelms you — you're Exhausted.`);
      else if (gain.oldTricksSaved) preLines.push(`Strain overwhelms you, but old habits catch you before you fall -- Strain resets, and you're still standing.`);
    }
    // Wildcasting's Overflow (24 Dec): "spends all Strain without
    // Exhausting you" -- spendAllCounter directly, never touching
    // gainWildcastingStrain's own atCap check, so there is no
    // Exhaustion side effect to bypass in the first place. The spent
    // amount is frozen into pendingOverflowMagicPctBonus (same "spend
    // once, every packSplash target reads the identical frozen number"
    // shape as pendingGethakUnboundBonusPct just above), folded
    // directly into magicPct by pipeline.js's own generic
    // addsStashedMagicPctBonus field rather than a calculateDamage.outgoing
    // modifier -- at high Strain (up to 7, with Ragged Conduit) the
    // intended range comfortably exceeds every modifier bucket's own cap.
    if (node.ability.action.spendsWildcastingStrain) {
      currentWildcastingStrain(state);
      const strainSpent = spendAllCounter(state.combat.player, "wildcastingStrain").spent;
      // Bug fix (2 Jan 2027), Bug 83: same pre-beginTurn staleness as
      // gainWildcastingStrain's own identical stamp -- see that
      // function's comment.
      state.combat.player.wildcastingStrainLastRound = state.combat.player.actionCounter + 1;
      const rank = state.learnedNodes[nodeId] || 1;
      const pctPerStrain = [0.30, 0.40][Math.min(rank, 2) - 1];
      state.combat.player.pendingOverflowMagicPctBonus = strainSpent * pctPerStrain;
    }
    // Slipstream's Passing Strike (24 Dec): "change rows and cast...
    // as one action" -- the row change happens BEFORE the cast
    // resolves (same order the doc's own wording gives), through the
    // shared performPlayerRowChange choke point (combat.js) every
    // other row-change source uses.
    if (node.ability.action.changesRow) {
      performPlayerRowChange(state, { preBeginTurn: true });
    }
    // Hedgecraft's Turn the Tables (24 Dec): reads state.combat.
    // lastEnemyAbilityUsed (captured in resolveEnemyAction, same file)
    // and freezes this cast's own magicPct bonus + damageType into the
    // SAME one-shot-stash shape Overflow/Gethak Unbound already use --
    // pipeline.js's generic addsStashedMagicPctBonus/the
    // fromLastTurnedAbility damageType sentinel read them back. Nothing
    // captured yet this fight (lastEnemyAbilityUsed still unset, e.g.
    // cast before any enemy has acted) leaves the stash at 0/undefined
    // -- the attack still resolves (rolls to hit, same as any other
    // cast), just for no real damage, with its own flavor line here
    // instead of a crash.
    if (node.ability.action.turnsTheTables) {
      const captured = state.combat.lastEnemyAbilityUsed;
      const cfg = node.ability.action.turnsTheTables;
      const rank = state.learnedNodes[nodeId] || 1;
      const pct = cfg.magicPctByRank[Math.min(rank, cfg.magicPctByRank.length) - 1];
      if (captured) {
        state.combat.player.pendingTurnTheTablesMagicPctBonus = (captured.dmgMult || 0) * pct;
        state.combat.player.pendingTurnTheTablesDamageType = captured.damageType || "physical";
      } else {
        state.combat.player.pendingTurnTheTablesMagicPctBonus = 0;
        state.combat.player.pendingTurnTheTablesDamageType = "physical";
        preLines.push(`There's nothing to turn against them yet.`);
      }
    }
    // Berserker's Skullsplitter/Wild Swings (24 Dec): a FLAT Rage cost,
    // spent once here before the cast resolves -- this function's own
    // requiresRage gate just above (bug fix 31 Dec 2026) already
    // refused the cast if Rage was short, so spendCounter here can never
    // report insufficient; the spend still happens through that
    // primitive (not a bare subtraction) for the same "one real choke
    // point" discipline every other counter spend in this series keeps.
    if (node.ability.action.costsRage) {
      spendCounter(state.combat.player, "rage", node.ability.action.costsRage);
    }
    // Berserker's Worldbreaker (24 Dec capstone): "spends all Rage
    // (minimum 50); 100% Attack plus 2%/2.5% per Rage spent" -- the
    // per-Rage bonus is frozen into pendingBerserkerRageBonusPct ONCE
    // here (same "spend once, every reader gets the identical frozen
    // number" shape pendingOverflowMagicPctBonus/
    // pendingGethakUnboundBonusPct already established), read back by
    // tree:warrior:berserker_worldbreaker_bonus (modifiers.js,
    // calculateDamage.outgoing).
    if (node.ability.action.spendsAllRage) {
      const cfg = node.ability.action.spendsAllRage;
      const spent = spendAllCounter(state.combat.player, "rage", cfg.minimum).spent;
      const rank = state.learnedNodes[nodeId] || 1;
      const pctPerPoint = cfg.pctPerPointByRank[Math.min(rank, cfg.pctPerPointByRank.length) - 1];
      state.combat.player.pendingBerserkerRageBonusPct = spent * pctPerPoint;
    }
    // Berserker's Butcher's Gamble (24 Dec capstone): "spend all Rage
    // for one hit per 10 Rage at 40%/50% Attack, each with +25%
    // critical chance" -- the hit COUNT isn't rank-indexed (it depends
    // on however much Rage was actually banked at cast time), so it's
    // frozen into pendingBerserkerGambleHits the same one-shot way
    // pendingBerserkerRageBonusPct is, read by pipeline.js's own
    // randomBolts dispatch in place of hitCountByRank. The per-hit
    // Attack% itself IS rank-indexed (atkPctByRank inside this same
    // cfg), read by perHitAtkPctRange's own sibling below -- see that
    // field's own comment (pipeline.js).
    if (node.ability.action.spendsAllRageForHits) {
      const cfg = node.ability.action.spendsAllRageForHits;
      const spent = spendAllCounter(state.combat.player, "rage").spent;
      state.combat.player.pendingBerserkerGambleHits = Math.floor(spent / cfg.hitsPerPoints);
    }
    // Berserker's Butcher's Gamble (24 Dec capstone): "+25% critical
    // chance" on every one of THIS cast's own hits -- stashed the same
    // one-shot way packedPowderFraction already is, read generically
    // by tree:warrior:berserker_gamble_crit_bonus (modifiers.js,
    // stat.critChance), cleared right after the cast resolves below so
    // it never bleeds into the player's next, unrelated attack.
    state.combat.player.perHitCritChanceBonusInFlight = node.ability.action.perHitCritChanceBonus || 0;
    // Berserker's Worldbreaker (24 Dec capstone): "the shockwave
    // Staggers every enemy" -- a new, generic, declared
    // ability.staggerAllEnemiesOnCast field (independent of this
    // action's own single-target damage), applied to every living
    // enemy via applyEnemyStatus, the same generic status applier
    // Shield Slam/Sunder Armor's own onHitChanceEffect already calls
    // under the hood. Applied BEFORE the cast resolves (same order
    // every other pre-cast side effect in this block runs in) --
    // Worldbreaker's own single-target hit can still kill its primary
    // target the same round; Stagger on an already-dead enemy is
    // simply inert, same as applying any status to a corpse.
    if (node.ability.action.staggerAllEnemiesOnCast) {
      const cfg = node.ability.action.staggerAllEnemiesOnCast;
      for (const slot of aliveEnemies(state)) {
        applyEnemyStatus(slot, cfg.statusId, { turns: cfg.turns, appliedBy: "player" });
      }
    }
    // Riftwalker's Rift Strike (24 Dec): "cannot be countered" --
    // merges cannotBeCountered onto the SAME pendingNextAttackBuff slot
    // Predator's Way's Aunel already writes (combat.js's only two
    // enemy-counters-the-player mechanisms both read it, per that
    // node's own comment) rather than a new field. Preserves whatever
    // pct/forceDamageType a DIFFERENT, unrelated source may already have
    // pending (Aunel/Red Tithe/Feint) instead of overwriting it outright
    // -- pct defaults to 0 so Rift Strike's own damage, which comes
    // entirely from its own atkPctByRank, isn't double-boosted by this
    // slot's unrelated flat-pct consumption in rollPlayerDamageCoreForPipeline.
    if (node.ability.action.cannotBeCountered) {
      const existing = state.combat.player.pendingNextAttackBuff;
      state.combat.player.pendingNextAttackBuff = { pct: (existing && existing.pct) || 0, forceDamageType: existing && existing.forceDamageType, cannotBeCountered: true };
    }
    // Plague Doctor's Purge (24 Dec): "removes every status from every
    // friendly; one enemy takes 50% Poison damage per status removed" --
    // the party-wide cleanse is unconditional (happens here, before the
    // attack roll, same order as every other pre-cast side effect in
    // this block), and its own total count freezes into
    // pendingPurgeBonusPct the same one-shot way pendingGethakUnboundBonusPct
    // does, so the follow-up attack (which CAN still miss) reads a fixed
    // number rather than re-counting after the party's already been
    // cleared. Reuses cleanseFriendlyStatuses (Remedies' Field Triage/
    // Panacea's own cleanseEach) per target rather than a bespoke loop,
    // just also tallies each call's own cleared-count for the bonus.
    if (node.ability.action.cleansesAllFriendliesForPurge) {
      let totalRemoved = 0;
      const selfCount = Object.keys(state.combat.player.playerStatuses || {}).length;
      totalRemoved += selfCount;
      preLines.push(...cleanseFriendlyStatuses(state, null, node.name));
      for (const ally of aliveAllies(state)) {
        totalRemoved += Object.keys(ally.statuses || {}).length;
        preLines.push(...cleanseFriendlyStatuses(state, ally, node.name));
      }
      state.combat.player.pendingPurgeBonusPct = totalRemoved * 0.5;
    }
    const result = [...preLines, ...usePlayerAction(state, nodeId)];
    // Found via balance_gate (not this tree's own ledger test): Butcher's
    // Gamble/Worldbreaker's own cast can end the fight outright (the
    // last enemy dies to this same action, or to Worldbreaker's own
    // AoE Stagger setting up a kill), leaving state.combat null by the
    // time this cleanup runs -- same "a reset flag write assumed the
    // fight was still live" shape as triggerRetaliatingWardIfBarrierBroke's
    // own !state.combat guard (companion.js) already fixed for.
    if (state.combat) state.combat.player.perHitCritChanceBonusInFlight = 0;
    // Spellblade's Flicker Step (24 Dec): "+15 Agility for 1 round
    // after Blade Channel" -- a post-cast self-buff keyed on THIS node
    // id, the same "a specific OTHER ability resolving triggers a
    // side-buff" shape as Slipstream's own Blur (performPlayerRowChange),
    // just keyed on the node id directly rather than a row-change
    // choke point, since nothing but Blade Channel itself needs to
    // trigger it. Same { amount, turns } shape, Math.max-merged, as
    // Blur's own write. No-op without state.combat (Blade Channel can
    // end the fight outright too, same reasoning as the cleanup above).
    // Bug fix (2 Jan 2027), Bug 74: tickPlayerBuffs (beginTurn) always
    // decrements turns BEFORE that round's own attack/retaliation
    // resolves, on every call -- a turns:1 buff granted here (after
    // THIS cast's own beginTurn already ran) survives only until the
    // PLAYER'S NEXT action, whose beginTurn is the very first thing
    // that runs, ticking 1 -> 0 and deleting it before that next
    // round's own retaliation ever reads it. The buff was doing nothing
    // by the time anyone could act under it. turns:2 survives that one
    // tick (2 -> 1, still present through the next round's own
    // retaliation) and is cleared by the round after that -- exactly
    // "for 1 round," given ticks always land before that round's own
    // combat resolves. (Blur/performPlayerRowChange's own identical
    // turns:1 write had this same defect -- fixed the same way, Bug 86.)
    if (nodeId === "blade_channel" && state.learnedNodes.flicker_step && state.combat) {
      const existing = state.combat.player.playerBuffs.agi;
      state.combat.player.playerBuffs.agi = { amount: Math.max(existing ? existing.amount : 0, 15), turns: 2 };
    }
    return result;
  }
  return useTreeUtilityAbility(state, nodeId, targetArg);
}

function elementAbilityAvailable(state, elementKey) {
  if (!state.combat) return false;
  const a = ELEMENT_ABILITIES[elementKey];
  // tree.attunementAtTier (Offerendi, then Necromancer) can swap
  // state.primaryElement to an attunement-only value (divine/necrotic/
  // spirit, elements.js's ATTUNEMENT_ONLY_ELEMENTS) that was
  // deliberately left out of ELEMENT_ABILITIES too -- same reasoning
  // ce50d82's fix gives for leaving it out of ELEMENTS: there's no
  // legacy signature ability for an attunement a player never chose.
  // availableActionNames' own filter (just above this function) feeds
  // state.primaryElement straight in here on every startCombat, so
  // this crashed in real play, not just display -- ce50d82 only
  // caught the display call sites.
  if (!a) return false;
  const bypass = activationRestrictionsBypassed(state);
  if (state.knowledge < a.knowledgeReq && !bypass) return false;
  // Bug fix (1 Jan 2027), Bug 28 follow-up: this used to block Corrode
  // outright while "corrosion" was already active, matching the OLD
  // "once per target, per fight" description Bug 28's own fix (a84265d)
  // rewrote to "reapplying refreshes the duration" (enemy status system
  // spec v0.2 step 3's real intent) -- but the gate itself was never
  // removed, so the new description promised a refresh the game still
  // refused to let happen. applyEnemyStatus (enemystatus.js) already
  // refreshes turnsLeft to the max of the existing and new values on a
  // reapply, same mechanism every other non-stackable status uses, so
  // removing this gate (and useElementAbility's own identical one,
  // pipeline.js) is all reapplying actually needs.
  return (state.combat.cooldowns[elementKey] || 0) <= 0;
}

// Reusable prompt suffix: "(fight / flee / feint / ambush)" or, for mages,
// "(fight / flee / ignite)" etc — listing only actions currently usable.
// "target" is appended whenever more than one enemy is still standing;
// "use" whenever the player is carrying at least one consumable.
function tacticsLine(state) {
  if (!state.combat) return null;
  const usable = availableActionNames(state);
  const targetOption = aliveEnemies(state).length > 1 ? ["target"] : [];
  const useOption = hasUsableConsumable(state) ? ["use"] : [];
  if (!usable.length && !targetOption.length && !useOption.length) return null;
  return `(fight / flee / ${[...usable, ...targetOption, ...useOption].join(" / ")})`;
}

// "target" (no argument): lists every living enemy with its current Health
// and whether it's the one currently being fought. "target <name>":
// switches the active enemy to the first living match — partial,
// case-insensitive, same matching leniency the rest of the parser uses
// elsewhere (see connectionMatchingName/findLocationByName).
function useTarget(state, arg) {
  if (!state.combat) return ["There's nothing here to fight."];
  const alive = state.combat.enemies.map((e, i) => ({ e, i })).filter(({ e }) => e.alive);
  if (alive.length <= 1) return ["There's only one thing to fight here."];
  if (!arg) {
    return alive.map(({ e, i }) => `${i === state.combat.activeIndex ? "-> " : "   "}${e.creatureObj.name} (${e.hp}/${e.maxHp} HP)${enemyStatusDisplayLine(e)}`);
  }
  const needle = arg.toLowerCase();
  const match = alive.find(({ e }) => e.creatureObj.name.toLowerCase().includes(needle));
  if (!match) return [`Nothing here matches "${arg}".`];
  state.combat.activeIndex = match.i;
  return [`You turn your attention to ${withThe(match.e.creatureObj.name, false)}.`];
}

// Structured {label, command} pairs for the combat menu (main.js renders
// one button per entry) — command is the exact same string handleInput()
// already accepts from typed input, so no parser/combat/state changes are
// needed here at all. Mirrors tacticsLine()'s own availability logic
// exactly, just returned as data instead of joined into a hint string.
//
// Drilled down across stages rather than one flat list — main.js tracks
// which stage the player is currently browsing (combatStage) and passes it
// in; combat.js only ever needs to know WHAT belongs in each stage, not how
// the player got there or navigates back (main.js's own "Back" button is
// pure UI, not a real command, so it's added there instead of here — same
// split shop.js/main.js already use for the buy-quantity Cancel button).
// A returned option with no `command` (only `nextStage`) is a pure UI
// transition; one with a `command` and no explicit `nextStage` resolves a
// real round and returns to "top" for the next one (main.js's default).
function buildCombatMenu(state, stage) {
  if (!state.combat) return [];

  const creature = getCombatCreature(state);
  const options = [];

  // A pending one-time choice (parser.js's buildChoiceMenu — e.g.
  // leveling to 15 off the kill that started this very fight) is
  // prepended rather than replacing the fight's own options: "choose" is
  // explicitly allowed mid-combat (handleInput's own combat-priority
  // whitelist), and nothing about it forces resolution before the next
  // attack — so don't strand the player behind a hidden input with no
  // way to answer it, but don't block Fight/Flee on it either. Prepended
  // regardless of stage, for the same reason.
  const pendingChoice = buildChoiceMenu(state);
  if (pendingChoice) options.push(...pendingChoice);

  // Friendly (non-hostile) encounters get their own two-option menu —
  // same branch handleInput() already special-cases. No staging here;
  // there's nothing to drill into.
  if (creature.friendly) {
    options.push({ label: "Talk", command: "talk" });
    options.push({ label: "Leave", command: "leave" });
    return options;
  }

  // "target <name>" only actually offers a choice with more than one
  // enemy still up — with just one, Fight skips straight to picking an
  // attack instead of making the player confirm a target of one.
  const hasChoiceOfTarget = aliveEnemies(state).length > 1;

  if (stage === "target") {
    aliveEnemies(state).forEach((e) => {
      options.push({
        label: `${e.creatureObj.name} (${e.hp}/${e.maxHp} HP)${enemyStatusDisplayLine(e)}`,
        command: `target ${e.creatureObj.name}`,
        nextStage: "attack",
      });
    });
    return options;
  }

  if (stage === "attack") {
    options.push({ label: "Attack", command: "fight" });
    // Element abilities / tree actives — identical source list and
    // identical availability check as availableActionNames(). The
    // typed verb for a mage ability is the ability's own NAME
    // (handleInput resolves it through ELEMENT_VERB_TO_KEY), not the
    // element key itself; a tree active's typed verb is likewise just
    // its own name (matchTreeAbilityVerb).
    if (state.flags.isMage) {
      // Bug fix (2 Jan 2027), Bug 69: see availableActionNames' own
      // identical comment above -- same gap, same fix.
      const originalElement = state.flags.attunementOverride && state.flags.attunementOverride.originalElement;
      [originalElement, state.primaryElement, state.secondaryElement]
        .filter(Boolean)
        .filter((el) => elementAbilityAvailable(state, el))
        .forEach((el) => {
          const ability = ELEMENT_ABILITIES[el];
          options.push({ label: ability.name, command: ability.name.toLowerCase() });
        });
      // Bug fix (2 Jan 2027), Bug 66: a Mage's six tree actives
      // (Evocation/Warding/Kabal Discipline/Offerendi/Spellblade/Kabal
      // Inquisitor) used to have no buttons at all -- this branch
      // returned right after the element-ability buttons above,
      // never falling through to the same learnedActiveAbilities call
      // every other class's own else-branch already makes below.
      // availableActionNames (this file) had the identical gap, fixed
      // the same way.
      learnedActiveAbilities(state, state.class)
        .filter((node) => treeAbilityAvailable(state, node.id))
        .forEach((node) => {
          options.push({ label: node.name, command: node.name.toLowerCase() });
        });
    } else {
      // Tier 1 item 1 (24 Dec) removed Warrior/Scout's Feint/Decoy/
      // Ambush/Disarm; this second pass (24 Dec, same ruling restated)
      // removes Apothecary's own separate Knowledge-gated kit the same
      // way -- every non-mage class now lists only its own learned
      // tree actives here, same bare-name button convention the Mage
      // branch above already uses. A friendly-targeted tree active
      // (Mending Draught, Rousing Tonic, ...) buttons as a self-cast,
      // same as it already did for every other class's own
      // friendly-targeted tree actives (Remedies/Tonics never had a
      // menu sub-stage for ally-targeting either, only a typed "<name>
      // on <ally>") -- the apothecary_target: sub-stage the legacy kit
      // used to need is gone with it, not replaced, since nothing else
      // in this engine has ever had one.
      learnedActiveAbilities(state, state.class)
        .filter((node) => treeAbilityAvailable(state, node.id))
        .forEach((node) => {
          options.push({ label: node.name, command: node.name.toLowerCase() });
        });
    }
    return options;
  }

  if (stage === "item") {
    // One button per distinct usable consumable, since bare "use" with no
    // argument just answers "Use what?" (useItem's own first check)
    // rather than doing anything on its own.
    const usableCounts = new Map();
    for (const item of state.inventory) {
      const def = getItemDef(item);
      if (def && def.slot === "consumable") usableCounts.set(item, (usableCounts.get(item) || 0) + 1);
    }
    for (const [item, count] of usableCounts) {
      options.push({
        label: count > 1 ? `${item} (x${count})` : item,
        command: `use ${item}`,
      });
    }
    return options;
  }

  // Top level: just the three-way decision the player actually has to
  // make each round. Fight/Use Item are pure navigation (no command —
  // main.js just switches stage); Flee resolves immediately, same as ever.
  options.push({ label: "Fight", nextStage: hasChoiceOfTarget ? "target" : "attack" });
  options.push({ label: "Use Item", nextStage: "item", disabled: !hasUsableConsumable(state) });
  options.push({ label: "Flee", command: "flee" });

  return options;
}

// creatureIdOrObject is either a BESTIARY key (string) or a dynamically
// generated combat target like an enemy mage (a full object, with its own
// .id) — see data/enemymages.js generateEnemyMage. `preRolledLevel` is
// optional — callers that already rolled a level to filter the encounter
// pool by (see data/bestiary.js creaturesEligibleAtLevel and its two
// parser.js call sites) pass it through so selection and scaling agree;
// omitted, a fresh level is rolled here exactly as before.
// Builds one per-fight enemy clone from a BESTIARY template at a given
// level — the same scaling startCombat has always done for a single
// creature (Object.assign the species base + computeCreatureStats), pulled
// out so it can also run once per member of a pack/squad roster.
// dangerClassOverride is set for packmates/underlings whose effective
// Danger Class was capped by rollEncounterGroup rather than their own
// natural one (never a higher tier than the encounter's anchor).
// bestiaryId (optional) stamps the resulting creature with its own real
// BESTIARY key as `bestiaryKey` — the template/computeCreatureStats
// spread below carries no species identity of its own (BESTIARY entries
// have no `id` field; that's purely the object key), so this is the one
// place a kill-resolution check (engine/jobs.js's checkJobProgressOnKill,
// for Hunt/Track bounties) can reliably learn "which species was this."
// Enemy equipment (BESTIARY `equipment` — a flat { slot: itemName } map,
// same shape as the player's own state.equipment) or `equipmentBands`
// (Criminal Underworld/Independent Armed Groups codices, Gate 5B.8 — a
// single identity whose gear changes at specific level thresholds, e.g.
// Bandit Cutthroat/Caravan Sellsword's V1/V2/V3, each entry's `maxLevel`
// the top of its band): resolved once per fight-build, below, into a flat
// per-stat bonus added on top of the level-scaled "unequipped" stats
// computeCreatureStats already produced — mirrors items.js's own
// equipmentBonus() for the player, just reading a creature's own gear
// instead of state.equipment. Knowledge bonuses are summed and stored
// (creatureObj.equipmentKnowledge) but never added to any live stat —
// these creatures have no Knowledge stat in this engine at all (the
// codices' own "tracked separately" caveat). Named/triggered wearer
// effects (Brace, Riposte, Feinting Edge, Heatproof, Stalwart,
// Surefooted, Guarded Strike, Opening Reach, Merchant's Eye, Tactical
// Memory, Executioner, ...) are NOT applied — every one of those effects
// is currently checked against the PLAYER's own equipment only; there's
// no engine hook for an enemy to carry one. Left
// declared-but-inert, consistent with this codebase's existing
// inert-effect convention, pending that future engine work.
function resolveEnemyEquipment(template, level) {
  if (template.equipmentBands) {
    const band = template.equipmentBands.find((b) => level <= b.maxLevel) || template.equipmentBands[template.equipmentBands.length - 1];
    return band.equipment;
  }
  return template.equipment || null;
}
function enemyEquipmentBonus(equipment, statKey) {
  if (!equipment) return 0;
  let total = 0;
  for (const value of Object.values(equipment)) {
    for (const item of [].concat(value || [])) {
      const def = ITEM_DEFS[item];
      if (def && def.bonuses && def.bonuses[statKey]) total += def.bonuses[statKey];
    }
  }
  return total;
}
// locationTags (Decisions Addendum §2, off by default): the current
// encounter's own resolved terrain tags, passed by startCombat -- used
// only to bias pickElementVariant below. Omitted by the one other
// caller (resolveEnemySummon), which falls back to a plain uniform pick
// -- a mid-fight summon has no location of its own to bias toward.
// Stats from the combat calculator, for a bestiary entry with a `chart`
// field: { archetype, tweaks } (archetype defaults to the entry's own). Gear
// goes in here, not afterwards, so a lone enemy is sized with it on.
function chartCreatureStats(template, level, equipment, playerLevel) {
  const gear = {};
  if (equipment) {
    for (const [stat, key, bonus] of [["health", "health", "health"], ["attack", "atk", "atk"], ["defense", "def", "def"], ["accuracy", "acc", "accuracy"], ["agility", "agi", "agility"]]) {
      gear[stat] = scaledStat(key, enemyEquipmentBonus(equipment, bonus));
    }
  }
  const { stats, rewardMult, errors } = calcEnemy({
    level, playerLevel, dangerClass: template.dangerClass, archetype: template.chart.archetype || template.archetype,
    spellcaster: template.spellcaster, tweaks: template.chart.tweaks, gear,
    alone: (template.spawnGroup || "solitary") === "solitary",
    abilities: (template.actives || []).map(getEnemyAbility),
    passives: template.passives,
  });
  if (!stats) throw new Error(`${template.name}: ${errors.join("; ")}`);
  return { rewardMult, scaled: { hp: stats.health, atk: stats.attack, def: stats.defense, magic: stats.magic, acc: stats.accuracy, agi: stats.agility, spd: stats.speed } };
}
// playerLevel (optional): sizes a lone normal enemy for the player's fight
// points when it is above the player's level; left out, its own level is used.
function buildFightCreature(template, level, dangerClassOverride, bestiaryId, locationTags, playerLevel) {
  const clampedLevel = clampLevelToRarityBand(level, template.spawnRarity, template.levelBandExempt, template.levelRange, template.unlockLevel);
  const effectiveTemplate = dangerClassOverride ? Object.assign({}, template, { dangerClass: dangerClassOverride }) : template;
  const equipment = resolveEnemyEquipment(effectiveTemplate, clampedLevel);
  const charted = effectiveTemplate.chart ? chartCreatureStats(effectiveTemplate, clampedLevel, equipment, playerLevel) : null;
  const scaled = charted ? charted.scaled : computeCreatureStats(effectiveTemplate, clampedLevel);
  if (equipment && !charted) {
    // v0.11: enemy gear goes through the same PLAYER_STAT_SCALE a player
    // wearing that item gets — the item is worth the same either way.
    scaled.hp += scaledStat("health", enemyEquipmentBonus(equipment, "health"));
    scaled.atk += scaledStat("atk", enemyEquipmentBonus(equipment, "atk"));
    scaled.def += scaledStat("def", enemyEquipmentBonus(equipment, "def"));
    // Sanguivorum Criminal Underworld: the first enemy-equipment batch to
    // actually carry Accuracy/Agility bonuses (Softstep Boots +2 AGI,
    // Spotter's Lens +2 ACC, ...) — every prior division's enemy gear only
    // ever granted health/atk/def (+ the always-inert knowledge below), so
    // this was never wired. Bonus KEY is "accuracy"/"agility" (full word)
    // — the same key items.js's equipmentBonus() reads for the player's
    // and allies' own accuracy/agility (state.js) — even though the
    // computed creature stat it feeds lands in the abbreviated scaled.acc/
    // scaled.agi fields below, matching computeCreatureStats' own naming.
    // scaledStat leaves both unscaled (SCALED_COMBAT_STATS doesn't list
    // them), so this is a pure additive extension — any existing
    // creature's equipment with no accuracy/agility bonus field
    // contributes 0 here, unchanged.
    scaled.acc += scaledStat("acc", enemyEquipmentBonus(equipment, "accuracy"));
    scaled.agi += scaledStat("agi", enemyEquipmentBonus(equipment, "agility"));
  }
  const creature = Object.assign({}, effectiveTemplate, scaled, { level: clampedLevel, bestiaryKey: bestiaryId });
  if (charted && charted.rewardMult !== 1) creature.rewardMult = charted.rewardMult;
  // The chart archetype is the real one: formation.js puts tanks in front by it.
  if (charted && effectiveTemplate.chart.archetype) creature.archetype = effectiveTemplate.chart.archetype;
  if (equipment) {
    creature.equipment = equipment;
    creature.equipmentKnowledge = enemyEquipmentBonus(equipment, "knowledge");
  }
  // Veteran Discipline (Ferratum Veteran, Sanguivorum Imperial Military):
  // "constant +5 Defense while alive — no trigger, cooldown, or expiry."
  // No existing convention in this file expresses a flat, untriggered
  // passive stat bonus (every other passives entry is read either
  // per-action via firstAttackPassiveBonus/resolveEnemyActiveAbility, or
  // per-round via tickEnemyPassives) — this adds one, a minimal
  // `flatStatBonus` trigger applied once right here at creature-build
  // time, the same place equipment bonuses are folded in just above, so
  // it is never re-applied or double-counted.
  for (const pid of creature.passives || []) {
    const p = getEnemyAbility(pid);
    if (p && p.trigger === "flatStatBonus" && p.stat) {
      const v = runHookEntryValue(`passive:${pid}`, creature, "enemy", { holder: creature, role: "enemy" });
      creature[p.stat] = (creature[p.stat] || 0) + (typeof v === "number" ? v : 0);
    }
  }
  // Damage Types spec v1.0 step 2 follow-ups, A5 (off by default): a
  // creature carrying elementVariants gets ONE picked, weighted, right
  // here at build time -- the fighter's own elementType/variantStatus
  // are what resolveDamageType's "fromCreature" branch and
  // resolveEnemyActiveAbility's inflict-override (js/engine/combat.js)
  // both read, and the variant's own displayName/auto-Resist apply for
  // this whole fight, same as any other creature-build-time decision
  // (equipment, passives) above.
  if (DAMAGE_TYPES_V2 && creature.elementVariants && creature.elementVariants.length) {
    const variant = pickElementVariant(creature.elementVariants, locationTags);
    if (variant) {
      creature.elementType = variant.damageType;
      creature.variantStatus = variant.status;
      // Content Load handoff §2b: a variant can also override one of
      // its own abilities' numbers (Heated Mist's breath becomes an
      // AoE at 150% instead of the base single-target 1.8x) -- read in
      // resolveEnemyActiveAbility, right alongside variantStatus above.
      creature.variantAbilityOverrides = variant.abilityOverrides;
      if (variant.displayName) creature.name = variant.displayName;
      creature.dmgTags = Object.assign({}, creature.dmgTags, { [variant.damageType]: "resist" });
    }
  }
  return creature;
}

// v0.11: hand-built creatures that skip computeCreatureStats (arena
// gladiators, the Champion, quest bosses like the Salahru Revenant, the
// Kabal Enforcer patrol) were all authored against the OLD player stat
// scale — bring their Health/Attack/Defense/Magic up by the same
// PLAYER_STAT_SCALE the player got, so they stay the fight they were
// written to be. A creature built through computeCreatureStats already
// lives on the new scale and sets `statScaled: true` (generateEnemyMage).
function legacyScaledCreature(creature) {
  if (!creature || creature.statScaled) return creature;
  const out = Object.assign({}, creature, { statScaled: true });
  // Equipment bonuses (Dregnar Ashvein Stage B): ordinary creatures get
  // this through buildFightCreature's own resolveEnemyEquipment/
  // enemyEquipmentBonus call below; this path (statsAreFinal/dynamic
  // creatures) never has before, since no existing statsAreFinal creature
  // carries an `equipment` field — gated purely on its presence, so every
  // other creature through this path (Kabal Enforcer, Vaelorn, any
  // dynamic creature) is unaffected. Resolved and folded in BEFORE the
  // flat x2 scale below, same order buildFightCreature already uses, and
  // extended to magic/accuracy/agility too — buildFightCreature only ever
  // sums health/atk/def, since no ordinary creature's gear has ever
  // carried a magic/accuracy/agility bonus; Dregnar's own items are the
  // first to, so this is additive, not a behavior change for anyone else.
  const equipment = creature.equipment || null;
  if (equipment) {
    out.hp = (out.hp || 0) + enemyEquipmentBonus(equipment, "health");
    out.atk = (out.atk || 0) + enemyEquipmentBonus(equipment, "atk");
    out.def = (out.def || 0) + enemyEquipmentBonus(equipment, "def");
    out.magic = (out.magic || 0) + enemyEquipmentBonus(equipment, "magic");
    out.acc = (out.acc || 0) + enemyEquipmentBonus(equipment, "accuracy");
    out.agi = (out.agi || 0) + enemyEquipmentBonus(equipment, "agility");
  }
  for (const key of ["hp", "atk", "def", "magic"]) {
    if (typeof out[key] === "number") out[key] = Math.round(out[key] * PLAYER_STAT_SCALE);
  }
  // Phase 0 hotfix: a statsAreFinal creature's own level/Danger Class were
  // previously absent entirely, so flee chance/XP/loot/notable-kill effects
  // all silently fell back to "a Normal at the player's own level" against
  // it. encounterLevel is purely a metadata field read by those consumers —
  // this path still skips computeCreatureStats, so the flat x2 scale above
  // stays exactly as it was; dangerClass is likewise never routed into
  // stats here, only read downstream by the consumers it was missing from.
  if (typeof creature.encounterLevel === "number") out.level = creature.encounterLevel;
  return out;
}

function startCombat(holder, creatureIdOrObject, preRolledLevel) {
  const state = holder;
  // M2 close-out (30 Nov): param renamed state -> holder -- this large
  // function's `state` is the player's own combat-launching state
  // throughout (it resets ally sub-fields living ON state.party, but
  // the function's own single parameter is always the player), `const
  // state = holder` alias keeps every other reference unchanged.
  // Per-combat ally flags: allies live on state.party, persistent across
  // fights (unlike an enemy's creatureObj, rebuilt fresh every encounter
  // below) — anything meant to gate "once per fight" on an ally has to be
  // explicitly reset here, or it silently becomes "once ever" instead.
  // riposteUsedThisRound/riposteUsesThisCombat (generalized Riposte's
  // non-player trigger cap) are new; tacticalMemoryUsed (companion.js's
  // Hadrian-kit cooldown hook) already existed and had exactly this gap —
  // fixed here too, since it's the identical bug, not a separate one.
  // Phase 4 4a: fading/resolve/fadeDamageType are per-FIGHT (Fading §1:
  // "it lasts for the fight; it isn't carried over") -- reset here the
  // same as every other once-per-combat ally flag above. A living ally
  // is never still fading when a NEW fight starts (every exit point that
  // ends a fight already resolves it one way or another -- rallied,
  // carried out at fight end, or dead), so this is a defensive reset,
  // not a normal path, except for setting resolve's own starting value
  // from FADING_RESOLVE (allyType). allyType itself defaults here too,
  // for a party member recruited before this field existed.
  (state.party || []).forEach((a) => {
    a.riposteUsedThisRound = false; a.riposteUsesThisCombat = 0; a.tacticalMemoryUsed = false; a.unshakenCommandCharges = null; a.allyProtectionCooldown = 0; a.allyProtectionUsesThisCombat = 0; delete a.modifierState;
    // Bug fix (31 Dec 2026), Bug 23: feintingEdgeUsed (useHadrianActive's
    // own per-ability-key "already discounted this fight" list,
    // companion.js -- the ally-side twin of combat.player.feintingEdgeUsed)
    // is new here too, same tempHealth/queenCarapaceBonus reasoning just
    // below: `delete`, not `= []`, keeps every existing frozen-fixture
    // ally snapshot byte-identical for an ally that never triggers it.
    delete a.feintingEdgeUsed;
    // Item 5 (23 Dec): per-fight, same as combat.player's own tempHealth
    // rebuild every fight -- a leftover buffer on this persistent ally
    // record must never carry into the next fight. `delete`, not `= 0`:
    // consumeTempHealthBuffer/grantTempHealthBuffer both already treat a
    // missing tempHealth as 0, and leaving the key genuinely absent (as
    // it is for every ally today -- nothing grants one yet) keeps every
    // existing frozen-fixture ally snapshot byte-identical, instead of
    // adding a brand-new always-present key nothing asked these fixtures
    // to compare.
    delete a.tempHealth;
    // Tier 2 item 5 (23 Dec): checkAllyDeathPrevention's own shared,
    // cross-source once-per-fight floor flag -- same `delete`, not
    // `= false`, reasoning as tempHealth just above (nothing sets it
    // yet, so leaving the key genuinely absent keeps every existing
    // frozen-fixture ally snapshot byte-identical).
    delete a.cheatDeathFloorUsed;
    // Bug fix (31 Dec 2026), Bug 18: queenCarapaceGrant/wallsEndureGrant
    // (modifiers.js) write queenCarapaceBonus/wallsEndureDefStacks
    // directly onto modifierStateHost(holder, role) for an ally holder
    // -- a FLAT field on this persistent ally record, deliberately NOT
    // routed through modifierStateFor's own nested .modifierState bag
    // (so effectiveAllyDef, combat.js, can read it the same flat way
    // combat.player.queenCarapaceBonus already is) -- so `delete
    // a.modifierState` just above never touches either one. The
    // player's own copy of both fields gets a fresh 0 for free every
    // fight (combat.player is rebuilt from scratch), but nothing ever
    // reset the ally's, so a companion wearing Queen Carapace/Regalia
    // of the Eternal Bastion kept every stack earned in a PRIOR fight
    // forever, instead of resetting to 0 the way both sets' own
    // "resets each fight"/fresh-each-fight doc text promises. `delete`,
    // not `= 0`: same tempHealth/cheatDeathFloorUsed reasoning just
    // above -- both already treat a missing field as 0 (`|| 0`), and
    // leaving the key genuinely absent for an ally that never triggered
    // either grant keeps every existing frozen-fixture ally snapshot
    // byte-identical instead of adding a brand-new always-present key
    // nothing asked those fixtures to compare.
    delete a.queenCarapaceBonus;
    delete a.wallsEndureDefStacks;
    // Bug fix (1 Jan 2027), Bug 18 follow-up: actionCounter (Hunter's
    // Instinct's own actionCounter===1 gate), firstPhysicalAttackDone
    // (Opening Reach), and holdTheLineUsed (Legion 8pc) all read/write
    // through this exact same modifierStateHost(holder, "ally") -- a
    // FLAT field directly on this persistent ally record, same as
    // queenCarapaceBonus/wallsEndureDefStacks just above -- so none of
    // them were ever reset here either. combat.player's own copies get
    // a fresh 0/false for free every fight (combat.player is rebuilt
    // from scratch); an ally's copies carried every fight's ending
    // value into the next one forever, so Hunter's Instinct/Opening
    // Reach/Hold the Line could only ever fire for a companion ONCE,
    // on whichever fight first incremented/consumed them, never again.
    // `delete`, not `= 0`/`= false`: same established reasoning as
    // every other field in this loop -- huntersInstinctMultiplier's own
    // `(ally.actionCounter || 0) + 1` and openingReachRatio/
    // checkHoldTheLine's own falsy checks already treat a missing key
    // as the fresh-fight value, and leaving the key genuinely absent
    // for an ally that's never triggered any of the three keeps every
    // existing frozen-fixture ally snapshot byte-identical.
    delete a.actionCounter;
    delete a.firstPhysicalAttackDone;
    delete a.holdTheLineUsed;
    if (a.allyType !== "companion" && a.allyType !== "mercenary") a.allyType = (ALLY_DEFS[a.defId] && ALLY_DEFS[a.defId].allyType) || "mercenary";
    if (!Array.isArray(a.injuries)) a.injuries = [];
    a.fading = false;
    a.resolve = fadingResolveFor(a.allyType);
    a.fadeDamageType = null;
  });
  // R1 (27 Nov): the delete above is the fix modifiers.js's own
  // modifierStateHost comment anticipated ("an ally's modifierState
  // would need an explicit per-fight clear once R1 actually widens
  // holders to include 'ally' for a stateful entry") -- now that R1
  // does exactly that (Guardian Spirit/Guided Footsteps/Evasive Guard/
  // River Warden:6/Siege Corps:6's own state), wiping the whole
  // container fresh each fight matches combat.player's own full rebuild
  // every fight exactly, with no per-entry special-casing needed.
  state.unshakenCommandCharges = null; // Unshaken Command (DRA-E02): a future player wearer gets the same fresh-2-per-combat reset an enemy's freshly-built creatureObj gets implicitly
  state.allyProtectionCooldown = 0; // Ally Protection Reaction (Sanguivorum Gatekeeper's Stand/Protective Intercession/Officer's Intercession): same fresh-combat reset for a future player wearer
  state.allyProtectionUsesThisCombat = 0;
  state.playerDowned = false; // resolvePlayerDefeatOrDowned's own flag — every new fight starts with the player able to act, same as every other per-combat flag here
  const isDynamic = typeof creatureIdOrObject === "object";
  if (isDynamic) creatureIdOrObject = legacyScaledCreature(creatureIdOrObject);
  const template = isDynamic ? creatureIdOrObject : BESTIARY[creatureIdOrObject].statsAreFinal ? legacyScaledCreature(BESTIARY[creatureIdOrObject]) : BESTIARY[creatureIdOrObject];
  // Quest/job-tied encounters (BESTIARY's `statsAreFinal` flag — Phase 3
  // 3a: replaces `special` — e.g. Kabal Enforcer patrols) and already-
  // fully-generated dynamic creatures (enemy mages) are exempt from the
  // level roll and stat scaling below, per the design's stated
  // exception, AND from pack/squad grouping — both spawn exactly one
  // creature, same as before multi-enemy fights existed. The clone means
  // the shared BESTIARY dict entry itself is never mutated between fights.
  // Loot Reachability Fixes v2.1: a `statsAreFinal` creature (Dregnar
  // Ashvein, the Kabal Enforcer patrol, ...) skips buildFightCreature
  // entirely — the one place that normally stamps `bestiaryKey` — so it
  // never carried one at all. Stamped here instead, straight onto this
  // fresh legacyScaledCreature() instance (never the shared BESTIARY
  // entry), so the "enemy.killed" defeated-flag listener (and
  // checkJobProgressOnKill, which reads the same field for Hunt/Track
  // bounties) can actually see which species this was, same as every
  // non-statsAreFinal creature already can.
  if (!isDynamic && template.statsAreFinal) template.bestiaryKey = creatureIdOrObject;
  let roster;
  if (isDynamic || template.statsAreFinal) {
    roster = [{ id: isDynamic ? creatureIdOrObject : creatureIdOrObject, creature: template, dynamicCreature: isDynamic }];
  } else {
    // Every packmate shares the anchor's rolled level (see
    // rollEncounterGroup) — buildFightCreature still clamps each one to
    // its OWN species' Spawn Rarity band, so a Common packmate spawning
    // alongside a Rare leader doesn't scale past what Common ever allows.
    const rolled = preRolledLevel != null ? preRolledLevel : rollEncounterLevel(state.level);
    // Decisions Addendum §2 (off by default): the current location's own
    // resolved terrain tags (js/data/world.js's TERRAIN_TAGS[loc.terrain]
    // — the same expansion a location's single terrain id already goes
    // through for habitat/creature-eligibility elsewhere), passed down so
    // buildFightCreature's own elementVariants pick can bias toward
    // whichever variant actually fits this encounter.
    const loc = DAMAGE_TYPES_V2 ? state.currentLocation() : null;
    const locationTags = loc ? TERRAIN_TAGS[loc.terrain] || [] : null;
    roster = rollEncounterGroup(creatureIdOrObject, rolled, state.level).map((member) => ({ // v0.11c: group size capped by player level band
      id: member.id,
      creature: buildFightCreature(BESTIARY[member.id], rolled, member.dangerClass, member.id, locationTags, state.level),
      dynamicCreature: false,
    }));
  }
  const enemies = roster.map(({ id, creature, dynamicCreature }) => ({
    creatureId: dynamicCreature ? creature.id : id,
    creatureObj: creature,
    dynamicCreature, // the real "is this an enemy mage, not a BESTIARY species" signal — see archiveEternalOnKill, js/data/modifiers.js
    name: creature.name,
    hp: creature.hp,
    maxHp: creature.hp,
    alive: true,
    actedEarlyThisRound: false, // set by resolveSpeedInitiative; cleared (and read) by resolveRemainingInitiativeActions so this creature doesn't get a second slot this round
    counterGuardUsedThisRound: false, // H06 Countering Guard's own once-per-round gate — see checkCounteringGuard
    enemyAtkPenalty: 0, // lasting attack reduction -- Unsettling/synergy.js's own permanent writes only, since step 3 (LIVE); Disarm/Hamstring moved into the status bag
    enemyDefPenalty: 0, // lasting defense reduction -- Unsettling/synergy.js's own permanent writes only, since step 3 (LIVE); Corrode moved into the status bag
    lastDamageType: null, // "physical"/"bleed"/an element key — whatever last hit this creature, for resolveKill's damage-type-flavored death line
    reinforcedAttackCount: 0, // Reinforced's (Divine Regalia) every-3rd-enemy-attack counter
    statuses: {}, // Enemy status system, spec v0.2 — see js/engine/enemystatus.js
    // Enemy Ability Engine (data/enemyabilities.js) — every field below is
    // scoped per-enemy so a pack of several creatures each track their own
    // cooldowns/stacks/history independently, same reasoning as everything
    // above.
    abilityCooldowns: {}, // abilityId -> turns remaining before reuse
    selfBuffs: [], // [{ stat, amount, pct, turns }] — this creature's own temporary self-modifiers from its actives/passives
    passiveOnceFlags: {}, // triggerId -> true, for oncePerCombat passives (Cornered, Apex Predator, Shed Skin, ...)
    firstActiveUsed: false, // gates firstAttack-triggered passives (Ambush, Silent Hunter, Patient Hunter, ...)
    healthLostStacks: 0, // King's Fury/Sky Sovereign/Ancient Predator's every-20%/25%-health-lost stack count
    hitsTakenFromPlayer: 0, // Adaptive Fighter's after-3-hits-from-the-same-target counter
    lastAttackTargetKind: null, // Relentless Pursuit's consecutive-same-target tracking: "player" or an ally's name
    consecutiveTargetStacks: 0,
    summonSourceKey: null, // this roster came from the normal pack/leader roll, not a mid-fight summon
    position: null, // Formation spec v0.1 step 1 -- set just below by assignEnemyFormationPositions (engine/formation.js); no position-aware effect reads this yet
  }));
  assignEnemyFormationPositions(enemies);
  const creature = enemies[0].creatureObj;
  state.combat = {
    enemies,
    activeIndex: 0,
    turnTaken: false, // flips true after any action; gates Ambush
    // Formation/Ambush spec v0.2, step 6: the encounter's own surprise
    // state ("none"/"party"/"enemy" -- engine/ambush.js's
    // determineAmbushState, set just below the rest of startCombat's
    // own body). partySurpriseRoundPending gates the ONE round the
    // enemy side does nothing when the party ambushes (resolveSpeedInitiative/
    // resolveRemainingInitiativeActions, combat.js) -- an enemy-ambush
    // surprise round resolves synchronously before this object is ever
    // returned, so it needs no per-round flag of its own.
    ambushState: "none",
    partySurpriseRoundPending: false,
    enemyActedFirstThisRound: false, // set by resolveSpeedInitiative when Speed wins any enemy the first move this round; Stone's Patience's next-attack bonus
    defBuffTurns: 0, // Stoneskin duration remaining
    defBuffAmount: 0, // Stoneskin's defense bonus
    evasionTurns: 0, // Windcut duration remaining
    evasionCharges: 0, // Evasive Release's one-shot dodge charges
    // Evasive Guard's/River Warden 6pc's stacks moved to their own
    // registry entries' state (Amendment 1, Phase 2 step 2c rework) --
    // see the modifierState block below, not a flat field here.
    queenCarapaceBonus: 0, // Carapace Adaptation's stacking def, capped +9
    whiteWatchRiposteDefBonus: 0, // White Watch 6pc — stacking def per Riposte
    // siegeCorpsAtkCharge moved off this flat field under the 2e §3
    // follow-up (20 Nov) -- its state lives under "set:Siege Corps:6"'s
    // own registry entry now, initialized directly on
    // combat.player.modifierState, never flat on combat.player.
    lastElementUsed: null, // for elemental synergy — see data/synergy.js
    firstPhysicalAttackDone: false, // gates Opening Reach
    firstHitTakenUsed: false, // gates Stonewarden 6pc's first-hit reduction
    stormBarrierUsed: false, // gates Stormwatch 6pc's first-magical-hit reduction
    tacticalMemoryUsed: false, // gates Tactical Memory (once per fight)
    surgingConduitUsesLeft: surgingConduitCharges(state), // Surging Conduit's per-fight charges (1, or 2 with Conduit Master/Fragmenta)
    noviceFreeCastUsed: false, // gates Novitiate 6pc's free first elemental cast
    holdTheLineUsed: false, // gates Legion 8pc's below-30%-HP defense burst
    elderBarkSaveUsed: false, // gates Elder Bark 6pc's 1-HP cheat-death
    forestGuardianBonus: 0, // Vaeloris 6pc — consumed charge from a prior fight's Regrowth
    actionCounter: 0, // Heartwood Vitality's every-third-action counter
    lastElementSwitchRound: -1, // Player Abilities Engine Build List item 4 (23 Dec): the actionCounter value switchActiveElement reserved its switch for; -1 means "never switched this fight"
    concealed: false, // Tier 2 item 2 (23 Dec): isConcealed's own flag for the player side
    tauntTurnsLeft: 0, // Tier 2 item 4 (23 Dec): getForcedTaunt's own flag for the player side
    singleTauntCreature: null, // Bulwark's Challenge rank 1 (23 Dec): the one creature object getForcedTaunt pins the taunt to, instead of every enemy
    singleTauntTurnsLeft: 0, // ticked down alongside tauntTurnsLeft; clears singleTauntCreature at 0
    punishingBlockStacks: 0, // Bulwark's Punishing Block (23 Dec): Tier 2 item 6's per-fight counter primitive, gained while Challenge is active, consumed by the player's own next outgoing hit
    interposeUsedThisRound: false, // Bulwark's Interpose (23 Dec): once per round, reset in resolveSpeedInitiative
    lastWallUsesThisCombat: 0, // Bulwark's The Last Wall (23 Dec): once (rank 2: twice) per fight
    pressingAdvanceStacks: 0, // Onslaught's Pressing Advance (23 Dec): built/cleared in applyActionTypeTracking, capped at 5
    unendingOnslaughtTurnsLeft: 0, // Onslaught's Unending Onslaught (23 Dec): ticked alongside tauntTurnsLeft above
    pendingNextAttackBuff: null, // Kar'Mhal's Rite's Red Tithe (23 Dec): {pct, forceDamageType}, consumed by rollPlayerDamageCoreForPipeline's own next physical hit
    karMhalChosenTurnsLeft: 0, // Kar'Mhal's Rite's capstone (23 Dec): ticked alongside tauntTurnsLeft above; the 20% max-Health loss fires on the tick that reaches 0
    oathOfConvictionSworn: false, // Kar'Mhal's Rite's Oath of Conviction (23 Dec): once set, lasts the rest of THIS fight -- +15% damage (modifiers.js) and blocks attemptFlee
    bloodiedResolveUsedThisRound: false, // Kar'Mhal's Rite's Bloodied Resolve (23 Dec): once per round, reset in resolveSpeedInitiative alongside interposeUsedThisRound
    tookDamageThisRound: false, // Marksman's Patient Draw (23 Dec): set in mitigateAndApplyHitOnPlayer/applyAndReactTickOnPlayer (an actual hit, never a self-inflicted cost like applySelfHealthCost), read-then-reset in resolveSpeedInitiative
    patientDrawStacks: 0, // Marksman's Patient Draw (23 Dec): +1 (cap 3) at the start of any round where tookDamageThisRound was false, consumed by the player's own next outgoing hit
    weakPointCritPreroll: null, // Marksman's Weak Point (23 Dec): this hit's crit status, decided early (peekPlayerCritChance) so "crits ignore 25% Defense" can act on it before effDef is computed -- consumed by critMultiplier itself
    pendingCritChanceMultiplier: 1, // Marksman's Deadeye (23 Dec): a one-shot crit-chance multiplier for the very next crit roll, consumed by critMultiplier/peekPlayerCritChance -- generic slot, not Deadeye-specific
    countercutUsedThisRound: false, // Skirmisher's Countercut (23 Dec): "once per round" -- reset in resolveSpeedInitiative alongside interposeUsedThisRound/bloodiedResolveUsedThisRound; read/set by maybeRiposte's own Riposte-vs-Countercut composition
    firstEnemyAttackResolved: false, // Skirmisher's Unseen Opening (23 Dec): per-FIGHT (not per-round) -- set true the first time rollToHit resolves an enemy's attack against the player, read by tree:skirmisher:unseen_opening's own rollToHit.attacker entry
    untouchableTurnsLeft: 0, // Skirmisher's Untouchable (23 Dec): the same selfTimedField/decrement shape as karMhalChosenTurnsLeft/unendingOnslaughtTurnsLeft -- while > 0, Countercut (via maybeRiposte) fires on every dodge, uncapped, at full damage instead of its own rank% once-per-round
    deepfireVolatilityStacks: 0, // Deepfire Alchemy's Volatility (23 Dec): Tier 2 item 6's own per-fight counter primitive (gainCounter/spendAllCounter), +1 per bomb thrown (useTreeAbility), capped at 5, read by this tree's own calculateDamage.outgoing entry and by Gethak Unbound's pre-cast spend
    packedPowderFraction: 0, // Deepfire Alchemy's Packed Powder (23 Dec): stashed by useTreeAbility right before a packedPowderSplashEligible cast (Velth Charge only) -- 0 (no splash) unless Packed Powder is learned, read by resolvePlayerSplashTargets to derive that cast's own splash pct; left set between casts, harmless, same as actionIdInFlight
    pendingGethakUnboundBonusPct: 0, // Deepfire Alchemy's Gethak Unbound (23 Dec): the capstone's own one-shot "+15/20% per stack spent" bonus, computed and frozen by useTreeAbility right before the cast (spending Volatility ONCE) so every packSplash target in that same cast reads the identical value instead of each independently re-spending a live counter
    wildcastingStrain: 0, // Wildcasting's Strain (24 Dec): Tier 2 item 6's own per-fight counter primitive, gained via gainWildcastingStrain/decayed lazily via currentWildcastingStrain (both combat.js, alongside gainCounter)
    wildcastingStrainLastRound: 0, // the actionCounter value Strain was last gained, decayed, or spent at -- currentWildcastingStrain's own "how many rounds owed" comparison
    mustSkipNextAction: false, // Tier 2 item 6's own flagged future primitive ("the lose-next-action effect built for the Juggernaut's Bull Rush") -- Wildcasting's Exhaustion is its first real caller; consumed by parser.js's own check, resolved by resolveSkippedPlayerAction
    unboundTurnsLeft: 0, // Wildcasting's Unbound (24 Dec capstone): while > 0, wildcastingStrainCap returns Infinity; ticked alongside handOfTheKabalTurnsLeft above, with its own expiry side effect (forces Exhaustion, resets Strain)
    pendingOverflowMagicPctBonus: 0, // Wildcasting's Overflow (24 Dec): the one-shot "+30/40% per Strain spent" bonus, computed and frozen by useTreeAbility right before the cast (spending Strain ONCE), folded into magicPct directly by pipeline.js's own addsStashedMagicPctBonus field
    pendingSlipAccDebuffPts: 0, // Slipstream's Slip (24 Dec): -25/-35 Accuracy on the next single-target enemy attack this round; read by tree:slipstream:slip_acc_debuff's own rollToHit.attacker entry (modifiers.js, same "ctx.state read directly" shape as Unseen Opening), cleared at that same roll's call site (pipeline.js) regardless of hit or miss
    goneInTheMistTurnsLeft: 0, // Slipstream's Gone in the Mist (24 Dec capstone): while > 0, sets/holds combat.player.concealed true (cleared on expiry, beginTurn) and gates the free "shift" verb (parser.js) that lets performPlayerRowChange run without costing the turn or a cooldown
    rage: 0, // Berserker's Rage (24 Dec): the engine's first class resource, 0-100 per fight -- Tier 2 item 6's own gainCounter/spendCounter/spendAllCounter primitives, unchanged; gained via tree:warrior:berserker_rage_on_hit_dealt/_on_hit_taken (modifiers.js), spent by useTreeAbility's own pre-cast block (combat.js)
    frenzyTurnsLeft: 0, // Berserker's Frenzy (24 Dec): while > 0, the +25%-damage/+10%-damage-taken window is open AND the "no items, no other trees' abilities, 30% random-attack redirect" restriction (parser.js's own early intercept) is live; ticked in beginTurn alongside unboundTurnsLeft/handOfTheKabalTurnsLeft, resetting rage to 0 the instant it expires (the doc's own "Rage empties when it ends")
    frenzyAutoAttackInFlight: false, // Berserker's Unbowed (24 Dec): a one-shot transient flag, true only for the duration of a single playerAttack call forced by Frenzy's own 30% redirect (parser.js), read by tree:warrior:berserker_unbowed_auto_attack (modifiers.js) so the +25% bonus never applies to a normally-chosen attack
    pendingBerserkerRageBonusPct: 0, // Berserker's Worldbreaker (24 Dec capstone): the one-shot "+2%/2.5% per Rage spent" bonus, computed and frozen by useTreeAbility right before the cast (spending Rage ONCE), same shape as pendingOverflowMagicPctBonus/pendingGethakUnboundBonusPct
    pendingBerserkerGambleHits: 0, // Berserker's Butcher's Gamble (24 Dec capstone): the one-shot "floor(Rage spent / 10)" hit count, frozen by useTreeAbility right before the cast the same way pendingBerserkerRageBonusPct is, read by pipeline.js's own randomBolts dispatch in place of a rank-indexed hitCountByRank (this ability's hit count isn't rank-indexed -- it depends on how much Rage was actually in the bank at cast time)
    perHitCritChanceBonusInFlight: 0, // Berserker's Butcher's Gamble (24 Dec capstone): "+25% critical chance" on each of this cast's own hits only -- stashed by useTreeAbility right before the cast (same one-shot-stash shape as packedPowderFraction), read by tree:warrior:berserker_gamble_crit_bonus (modifiers.js, stat.critChance), cleared after
    bracedForImpactTurns: 0, // Juggernaut's Brace for Impact (24 Dec): while > 0, this round's (i.e. the NEXT beginTurn's) Iron Hide Plating gain is doubled -- same off-by-one-round framing every other 1-round buff in this engine uses (cast during the player's action, read/decremented at the START of the following beginTurn); +15/25% Defense rides the same window via playerBuffs.defPctBuff (tree:tonics:def_pct_buff's own shared reader)
    ironMountainUsedThisFight: 0, // Juggernaut's Iron Mountain (24 Dec capstone): once/twice per fight by rank, Tier 2 item 7's own canUseFreeAction/markFreeActionUsed shape would also fit, but this needs a 0/1/2 counter rather than a boolean (rank 2 can trigger TWICE) -- incremented directly by triggerIronMountainIfPlatingBroke (combat.js)
    ironMountainTurns: 0, // Juggernaut's Iron Mountain (24 Dec): the 2-round 20% damage reduction window the break-trigger above opens -- read generically by tree:warrior:iron_mountain_reduction (modifiers.js), decremented alongside bracedForImpactTurns/titansStrideTurns below
    titansStrideTurns: 0, // Juggernaut's Titan's Stride (24 Dec capstone): 4-round window -- doubles Iron Hide's Plating gain (read directly, same as bracedForImpactTurns) and Mountain's Weight's bonus damage (tree:warrior:mountains_weight, modifiers.js); its own +20/30% max Health is the one piece that can't ride a stat-multiplier hook (maxHealth has no modifier hook at all -- see titansStrideHealthBonusApplied)
    titansStrideHealthBonusApplied: 0, // Juggernaut's Titan's Stride (24 Dec): the exact flat Health delta granted on cast (maxHealth has no multiplier hook to read a %-buff off of, unlike atk/def/magic) -- stashed here so beginTurn's own expiry can subtract back exactly what was added, no drift from maxHealth changing (gear, injury) mid-window
    openingActUsedThisFight: false, // Nightblade's Opening Act (24 Dec): "the FIRST attack from Concealed each fight" -- a one-shot-per-fight gate, same boolean shape canUseFreeAction/markFreeActionUsed (Tier 2 item 7) already established for a once-per-fight check, checked/set by rollPlayerDamage right alongside pendingOpeningActBonusPct below
    pendingOpeningActBonusPct: 0, // Nightblade's Opening Act: the rank's own +30/45% damage bonus, stashed by rollPlayerDamage the instant the first qualifying Concealed attack is identified, consumed as a flat post-multiply in BOTH of rollPlayerDamageCoreForPipeline's branches (pipeline.js) the same way pendingNextAttackBuff.pct already is -- kept as its OWN field rather than reusing that shared slot, since a Predator's Way/Nightblade hybrid could have Aunel's own pendingNextAttackBuff grant land on the SAME hit Opening Act qualifies for, and the two bonuses should stack rather than one silently overwriting the other
    pendingTwiceTheKnifeFollowup: 0, // Nightblade's Twice the Knife (24 Dec capstone): set by rollPlayerDamage the instant Concealment actually breaks (not merely consumed) on an attack, if this node is learned -- consumed by the SAME two pipeline.js branches, approximating the doc's own "a second, smaller hit" as a flat +50% bonus on the very next attack rather than a genuinely separate hit/accuracy roll (flagged for Tyler -- see this tree's own commit message for why)
    masterOfShadowsTurnsLeft: 0, // Nightblade's Master of Shadows (24 Dec capstone): the same selfTimedField/alsoSetsTrueField shape Gone in the Mist (Slipstream) already established for holding combat.player.concealed true across a timed window -- "every attack is treated as if made from Concealment" and "Concealment itself cannot break" both fall out for free: the former because every real Concealed-gated read (Opening Act, Exploit the Gap) just sees .concealed true like any other source; the latter because rollPlayerDamage's own new break-check is exempted the same way it already exempts goneInTheMistTurnsLeft
    huntersMarkTargetIndex: null, // Hunt Master's Hunter's Mark (24 Dec): an INDEX into combat.enemies (not a creature reference), stable across the player's own target-switching -- see this tree's own commit message for why an index is the right identity to store. Set by useTreeAbility's own huntersMark branch to combat.activeIndex at cast time; never cleared on the marked enemy's death (a dead slot can never become active again, so every later `combat.activeIndex === huntersMarkTargetIndex` read just naturally stops matching)
    pendingCoordinatedStrikeBonusDmg: 0, // Hunt Master's Coordinated Strike (24 Dec): the one-shot "50/75% of an ally's own Attack" bonus, computed and frozen by useTreeAbility right before the cast (same one-shot-stash shape as pendingBerserkerRageBonusPct), read by tree:scout:coordinated_strike_bonus (modifiers.js, calculateDamage.outgoing) and cleared right after
    packInstinctBonusPct: 0, // Hunt Master's Press the Advantage (24 Dec): "+5/8% to Pack Instinct's own bonus, permanently for the fight" per already-Rooted/Staggered/Slowed enemy hit -- a permanent-for-the-fight stacking counter, same shape as temperedSteelStacks/everyChoiceAtkStacks, read directly by tree:scout:pack_instinct (modifiers.js) rather than a second competing modifier entry
    apexPredatorUsedThisFight: 0, // Hunt Master's Apex Predator (24 Dec capstone): once/twice per fight by rank, same 0/1/2-counter shape ironMountainUsedThisFight already established (not a boolean, since rank 2 can trigger twice) -- incremented directly by rollPlayerDamageCoreForPipeline's own floor-save check (pipeline.js)
    runThemDownTurns: 0, // Hunt Master's Run Them Down (24 Dec capstone): "3 rounds: attacks against the Marked target cannot miss and always crit" -- read by rollToHitPlayerActor (pipeline.js, the to-hit bypass) and critMultiplier/peekPlayerCritChance (combat.js, the guaranteed-crit bypass), both gated additionally on combat.activeIndex === huntersMarkTargetIndex so the window only ever applies against the Marked enemy, never every target
    pendingPartingShotCritPct: 0, // Riftwalker's Parting Shot (24 Dec): the +15/25% crit-chance bonus granted on a row/position change, stashed by notifyPlayerPositionChanged (this file) until the player's own next real crit roll consumes it (tree:riftwalker:parting_shot, modifiers.js, stat.critChance)
    unboundStepPendingExtraAction: false, // Riftwalker's Unbound Step (24 Dec capstone): "this round, act twice" -- set true by applyTreeUtilityAbilityEffect's own a.unboundStep branch, consumed as a one-shot short-circuit by resolveSpeedInitiative (this file, see that function's own header) and read a second time by backRowMeleeOutgoingMultiplier (formation.js) to cover the same one round's own "ignores position restrictions" half
    rendTheVeilTurns: 0, // Riftwalker's Rend the Veil (24 Dec capstone): 3-round window -- every attack ignores the back-row melee penalty (backRowMeleeOutgoingMultiplier, formation.js), decremented plainly by beginTurn the same way bracedForImpactTurns is
    pendingPurgeBonusPct: 0, // Plague Doctor's Purge (24 Dec): "50% Poison damage per status removed" -- the cleanse count is tallied and frozen ONCE by useTreeAbility right before the cast (same one-shot-stash shape as pendingGethakUnboundBonusPct), read by this node's own calculateDamage.outgoing entry (abilitytrees.js)
    pendingUtilityElementChoice: null, // Elementist's Infuse Weapon/Elemental Ward/Elemental Communion (24 Dec): the player's own "as <element>" choice for a utility (non-roll) ability, stashed by useTreeUtilityAbility's widened "on <ally> [as <element>]"/bare "as <element>" parse right before applyTreeUtilityAbilityEffect runs -- same one-shot-stash convention as pendingElementChoiceStatusId/pendingElementChoiceDamageType (action-level elementChoice, useTreeAbility), just for a utility ability's own ability-level elementChoice instead of an action's.
    lastStandUsed: false, // gates Last Stand's (Legendary) 1-HP cheat-death
    lastStandAtkBonus: 0, // Last Stand's +5 Attack, granted once triggered
    momentumStacks: 0, // Momentum's (Legendary) stacking damage bonus, capped at 5
    // Guardian Spirit's one-shot flag moved to its own registry entry's
    // state (Amendment 1, Phase 2 step 2c rework) -- modifierState below.
    adaptiveWardElement: null, // Adaptive Ward's (Mythic) locked-in resisted element, once the first elemental hit lands
    perfectTimingUsed: false, // gates Perfect Timing's (Mythic) free first tactic
    livingSteelBonus: 0, // Living Steel's (Mythic) stacking atk/def bonus, capped at 5
    weaponAttackCounter: 0, // Echoing Arsenal's (Artifact) every-5th-physical-attack counter
    mirrorSoulUsed: false, // gates Mirror Soul's (Artifact) first-hostile-spell reflection
    rootedResolveUsed: false, // gates Rooted Resolve's (Divine Regalia) below-50%-HP defense burst
    avatarOfBloomUsed: false, // gates Avatar of Bloom's (Regalia of the First Bloom 6pc) below-25%-HP full burst
    atkBuffTurns: 0, // Avatar of Bloom's temporary +Attack duration remaining
    atkBuffAmount: 0,
    magicBuffTurns: 0, // Avatar of Bloom's temporary +Magic duration remaining
    magicBuffAmount: 0,
    livingCurrentStacks: 0, // Living Current's (Divine Regalia) stacking +2 Magic per heal, capped at +10 (5 stacks)
    tempHealth: 0, // Overflowing Life's (Regalia of the First Bloom 4pc) overflow-heal buffer, capped at 30% max Health
    spellCastCounter: 0, // Seedbearer's (Divine Regalia) every-3rd-cast counter
    regen: null, // Endless Bloom's (Divine Regalia) Regeneration HoT: { turnsLeft, healPerTurn }
    betweenWorldsUsed: false, // gates Between Worlds' (Divine Regalia) 1-HP cheat-death
    avatarOfPassingUsed: false, // gates Avatar of Passing's (Regalia of the Final Veil 6pc) below-25%-HP burst
    avatarOfPassingTurns: 0, // Avatar of Passing's temporary 30%-damage-dealt-as-healing duration remaining
    // Guided Footsteps' one-shot flag moved to its own registry entry's
    // state (Amendment 1, Phase 2 step 2c rework) -- modifierState below.
    everyChoiceAtkStacks: 0, // Every Choice Matters' (Divine Regalia) stacking +2 Attack per dodge/block/negate, capped at 5 (+10)
    everyChoiceMagicStacks: 0, // Every Choice Matters' stacking +2 Magic, capped at 5 (+10)
    threadsOfConsequencePending: false, // Threads of Consequence's (Regalia of the Woven Thread 4pc) next-attack +40% bonus
    avatarOfFateUsed: false, // gates Avatar of Fate's (Regalia of the Woven Thread 6pc) below-25%-HP burst
    avatarOfFateTurns: 0, // Avatar of Fate's temporary doubled-crit-bonus duration remaining
    avatarOfFateSaveUsed: false, // gates Avatar of Fate's once-during-the-effect 1-HP cheat-death
    worthyChallengeStacks: 0, // Worthy Challenge's (Divine Regalia) stacking +5% damage per attack, capped at 10 (+50%)
    unbrokenLineHitCount: 0, // Unbroken Line's (Divine Regalia) every-3rd-hit-taken counter
    damageReductionTurns: 0, // Unbroken Line's temporary 25% incoming-damage reduction duration remaining
    battleTemperedAtkStacks: 0, // Battle Tempered's (Divine Regalia) every-round +1 Attack, capped at 10
    battleTemperedDefStacks: 0, // Battle Tempered's every-round +1 Defense, capped at 10
    rallyTheLineUsed: false, // gates Rally the Line's (Divine Regalia) below-50%-HP +10/+10 burst
    avatarOfWarUsed: false, // gates Avatar of War's (Regalia of the Crimson Vanguard 6pc) below-25%-HP burst
    avatarOfWarTurns: 0, // Avatar of War's temporary lifesteal/expanded-Riposte duration remaining
    endlessStudyKeys: [], // Endless Study's (Divine Regalia) list of distinct abilities/tactics already used this fight
    endlessStudyMagicBonus: 0, // Endless Study's stacking +2 Magic per distinct action, capped at 20
    preparedResponseWitnessed: false, // gates Prepared Response's (Divine Regalia) from-the-2nd-hit-onward reduction
    avatarOfKnowledgeUsed: false, // gates Avatar of Knowledge's (Regalia of the Endless Archive 6pc) below-25%-HP burst
    avatarOfKnowledgeTurns: 0, // Avatar of Knowledge's temporary no-cooldown-spells/matchup-override duration remaining
    knowledgeBuffAmount: 0, // Avatar of Knowledge's +25 Knowledge, scoped to feed Expanding Mind's formula only
    compassionsGraceDefStacks: 0, // Compassion's Grace's (Divine Regalia) stacking +2 Defense per heal, capped at 5 (+10)
    sharedBurdenUsed: false, // gates Shared Burden's (Divine Regalia) once-per-fight big-hit reduction
    unwaveringDevotionStacks: 0, // Unwavering Devotion's (Divine Regalia) every-round +2 Magic, capped at 10
    loveEnduresUsed: false, // gates Love Endures' (Divine Regalia) below-20%-HP emergency heal
    avatarOfDevotionUsed: false, // gates Avatar of Devotion's (Regalia of the Eternal Heart 6pc) below-25%-HP burst
    avatarOfDevotionTurns: 0, // Avatar of Devotion's temporary doubled-healing/reduced-damage-taken duration remaining
    avatarOfDevotionSaveUsed: false, // gates Avatar of Devotion's once-during-the-effect post-cheat-death follow-up heal
    blessingOfFortuneCritStacks: 0, // Blessing of Fortune's (Divine Regalia) stacking +5% Critical Chance per crit, capped at 5 (+25%)
    unlikelyOutcomeGuaranteedCrit: false, // Unlikely Outcome's (Divine Regalia) next-attack guaranteed crit, set by a miss
    windsOfChangeAtk: 0, // Winds of Change's (Divine Regalia) current round's random +6 Attack, if that's the stat rolled
    windsOfChangeDef: 0, // Winds of Change's current round's random +6 Defense, if that's the stat rolled
    windsOfChangeMagic: 0, // Winds of Change's current round's random +6 Magic, if that's the stat rolled
    windsOfChangeKnowledge: 0, // Winds of Change's current round's random +6 Knowledge, if that's the stat rolled
    avatarOfChaosUsed: false, // gates Avatar of Chaos's (Regalia of the Laughing Gale 6pc) below-25%-HP burst
    avatarOfChaosTurns: 0, // Avatar of Chaos's temporary randomized-damage/doubled-crit-chance duration remaining
    avatarOfChaosAtkBonus: 0, // Avatar of Chaos's stacking random +10 Attack per crit during its window, capped at 30
    avatarOfChaosDefBonus: 0, // Avatar of Chaos's stacking random +10 Defense per crit during its window, capped at 30
    avatarOfChaosMagicBonus: 0, // Avatar of Chaos's stacking random +10 Magic per crit during its window, capped at 30
    avatarOfChaosKnowledgeBonus: 0, // Avatar of Chaos's stacking random +10 Knowledge per crit during its window, capped at 30
    unyieldingWallCooldown: 0, // Unyielding Wall's (Divine Regalia) once-every-3-rounds recharge, in rounds remaining
    wallsEndureDefStacks: 0, // Walls Endure's (Divine Regalia) stacking +1 Defense per hit taken, capped at 20
    avatarOfEnduranceUsed: false, // gates Avatar of Endurance's (Regalia of the Eternal Bastion 6pc) below-25%-HP burst
    avatarOfEnduranceTurns: 0, // Avatar of Endurance's temporary halved-damage-taken/boosted-healing duration remaining
    avatarOfEnduranceAtkBonus: 0, // Avatar of Endurance's stacking +2 Attack per hit taken during its window, capped at 20
    avatarOfEnduranceDefBonus: 0, // Avatar of Endurance's stacking +2 Defense per hit taken during its window, capped at 20
    momentumUnboundStacks: 0, // Momentum Unbound's (Divine Regalia) stacking +5% damage per action-type switch, capped at 6 (+30%)
    lastActionType: null, // Momentum Unbound's previous-turn action type ("attack"/"tactic"/"elemental"), for detecting a switch
    actionTypeHistory: [], // Ever Forward's (Regalia of the Endless Horizon 4pc) rolling window of the last 3 action types
    recentActionKeys: [], // Wanderer's Reward's (Divine Regalia) rolling window of the last 2 specific ability/tactic keys used
    trailblazerUsed: false, // gates Trailblazer's (Divine Regalia) first-Ability-or-Tactic activation-restriction bypass
    swiftPassageReady: false, // Swift Passage's (Divine Regalia) queued free-cooldown charge from the previous fight's kill
    avatarOfFreedomUsed: false, // gates Avatar of Freedom's (Regalia of the Endless Horizon 6pc) below-25%-HP burst
    avatarOfFreedomTurns: 0, // Avatar of Freedom's temporary evasion/cooldown-speed/restriction-bypass duration remaining
    temperedSteelStacks: 0, // Tempered Steel's (Divine Regalia) stacking +2% damage per successful attack, capped at 15 (+30%)
    reinforcedDefStacks: 0, // Reinforced's stacking +2 Defense per 3rd enemy attack, capped at 20
    workRefinesAtkStacks: 0, // Work Refines' (Divine Regalia) stacking +2 Attack per 3rd action, capped at 20
    workRefinesMagicStacks: 0, // Work Refines' stacking +2 Magic per 3rd action, capped at 20
    avatarOfCreationUsed: false, // gates Avatar of Creation's (Regalia of the Eternal Forge 6pc) below-25%-HP burst
    avatarOfCreationTurns: 0, // Avatar of Creation's temporary +40% Attack/Magic and doubled-cooldown-recovery duration remaining
    avatarOfCreationAtkStacks: 0, // Avatar of Creation's stacking PERMANENT +2 Attack per successful attack during its window (does not reset when the window ends)
    avatarOfCreationMagicStacks: 0, // Avatar of Creation's stacking PERMANENT +2 Magic per spell cast during its window (does not reset when the window ends)
    adaptiveTidePhysicalStacks: 0, // Adaptive Tide's (Divine Regalia) stacking -5% physical damage taken, capped at 5 (-25%)
    adaptiveTideMagicStacks: 0, // Adaptive Tide's stacking -5% magic damage taken, capped at 5 (-25%)
    endlessCurrentStacks: 0, // Endless Current's (Regalia of the Endless Tide 4pc) stacking +2/+2/+2 Attack/Defense/Magic per heal, capped at 5 (+10/+10/+10)
    avatarOfRenewalUsed: false, // gates Avatar of Renewal's (Regalia of the Endless Tide 6pc) below-25%-HP burst
    avatarOfRenewalTurns: 0, // Avatar of Renewal's temporary per-round-heal/reduced-damage-taken duration remaining
    // Timeless Guard's cooldown moved to its own registry entry's state
    // (Amendment 1, Phase 2 step 2c rework) -- modifierState below.
    perfectMemoryKeys: [], // Perfect Memory's (Divine Regalia) list of distinct abilities/spells already used this fight
    perfectMemoryMagicBonus: 0, // Perfect Memory's stacking +1 Magic per first-use, capped at 8 (8 distinct actions) -- Items gear-fix (24 Dec): was +2 Knowledge/capped 16 before this
    hourglassReserveReady: hasModifier(holder, "player", "effect:hourglass_reserve"), // Hourglass Reserve's (Divine Regalia) once-per-combat free-cooldown charge, available from combat start
    patientAimPrimed: false, // Items gear-fix (24 Dec): Patient Aim's one-shot "next attack deals 1.10x" flag, set by a non-damaging cast, consumed and cleared by the next real outgoing hit
    feintingEdgeUsed: [], // Items gear-fix (24 Dec): Feinting Edge's per-fight list of ability keys that already got their one-time cooldown discount
    avatarOfTimeUsed: false, // gates Avatar of Time's (Regalia of the Eternal Hour 6pc) below-25%-HP burst
    avatarOfTimeTurns: 0, // Avatar of Time's temporary all-cooldowns-zeroed/frozen-buffs/+25%-damage duration remaining
    cooldowns: {},
    abilityMenuPage: 0, // Ability Tree Framework step 5 (23 Dec): the `abilities` combat command's own current page, 4 learned actives per page -- advanced by the `next` verb, reset to 0 at the start of every fight
    // Enemy Ability Engine (data/enemyabilities.js): the player's active
    // statuses (Bleed, Venom, Constrict, Pinned, ...) inflicted by enemy
    // Active abilities, keyed by status/custom-debuff id — see
    // applyPlayerStatus/tickPlayerStatuses.
    playerStatuses: {},
    // Crafted-potion buffs (data/recipes.js/schematics.js output items'
    // useEffect.type "buff") — see playerBuffStatTotal/tickPlayerBuffs
    // above. Keyed by stat, one entry per stat.
    playerBuffs: {},
    naturesPersistenceUsed: false, // gates Nature's Persistence's (Regalia) first-crowd-control-free per fight
    unbreakableUsed: false, // gates Unbreakable's (Legendary) first-Defense-reduction-ignored per fight
    mercyOfTheVeilUsed: false, // gates Mercy of the Veil's (Regalia of the Final Veil 4pc) below-40%-HP cleanse-all
    orderedMindDefStacks: 0, // Ordered Mind's (Regalia) +2 Defense per resisted/ignored status, capped at 12
    calmWatersDefBonus: 0, // Calm Waters' (Regalia) +4 Defense per Cleansing Current proc, capped at 12
    calmWatersMagicBonus: 0, // Calm Waters' +4 Magic per Cleansing Current proc, capped at 12
    calmWatersTurns: 0, // Calm Waters' 2-round window remaining
    // Injury System v0.2: every down the PLAYER survives this fight,
    // in order — one entry (a damage type string) per down, consumed by
    // applyInjuriesFromDowns at whichever "the player survived this
    // fight" exit point actually ends it (resolveKill's victory branch,
    // attemptFlee's success branch, or — O1 — a Mugamiir dungeon rescue
    // from either resolvePlayerDefeatOrDowned's or killAlly's own party-
    // wipe branch). Its own .length IS "pendingDowns" from the spec —
    // there's no separate counter to keep in sync.
    downs: [],
    // Whatever last actually dealt damage to the PLAYER this fight —
    // "physical"/"bleed"/a real ELEMENTS key — set at every call site
    // that lands a hit on the player (mirrors combat.lastDamageType just
    // above, which tracks the opposite direction). Read by
    // resolvePlayerDefeatOrDowned the moment a hit downs the player, to
    // pick the down's injury group (§5).
    playerLastHitType: null,
  };
  // Step 1h-iii: the player's own combat state, same shape as every
  // other state.combat key (enemies, activeIndex, ...) now that nothing
  // reads any of the 130 PLAYER_FIELDS entries off the flat
  // combat.<field> spelling anymore -- the backward-compatible proxy
  // that briefly made both spellings work (wirePlayerFieldsProxy,
  // deleted this commit) only existed to bridge the multi-batch call-
  // site rewrite; nothing needs it now.
  state.combat.player = makePlayerCombatStore(state.combat);
  // Formation spec v0.1 step 1: positions only, no mechanical effect
  // yet -- sets combat.player.position and each living ally's own
  // `position` field from the persisted formation preference (or the
  // §1.3 default), fresh every fight (see engine/formation.js).
  assignPlayerSideFormationPositions(state);
  // Amendment 1 (Phase 2 step 2c rework): the per-fight state for the 7
  // rollToHit.defender registry entries (Timeless Guard's cooldown,
  // Guardian Spirit's/Guided Footsteps' one-shot flags, Evasive Guard's/
  // River Warden 6pc's stacks -- Never Where Expected/Blessing of
  // Freedom need none) lives here instead of their old flat
  // combat.player.<field> spellings. modifierStateFor() lazily creates
  // any of these on first access anyway (entry.state is each one's
  // initial shape), so this block is just making that explicit/eager,
  // matching this file's own convention of declaring every fight-start
  // field rather than relying on lazy undefined-coalescing.
  state.combat.player.modifierState = {
    "effect:timeless_guard": { cooldown: 0 },
    "effect:guardian_spirit": { used: false },
    "effect:guided_footsteps": { used: false },
    "effect:evasive_guard": { stacks: 0 },
    "set:River Warden:6": { stacks: 0 },
    // 2e §3 follow-up (20 Nov): eagerly initialized for the same reason
    // as the five above -- so "charge" exists from fight start, not
    // just after Siege Corps:6's own dispatch first fires, keeping
    // MODIFIER_STATE_FIELD_MAP's mapping back to siegeCorpsAtkCharge
    // correct even in a scenario that never triggers Feint/Earth at all.
    "set:Siege Corps:6": { charge: 0 },
  };
  // Lore tab's Enemies category (parser.js's buildLoreMenu) only lists a
  // creature once actually fought — dynamic creatures (enemy mages) have
  // no fixed BESTIARY id/species to log, so they're excluded; every real
  // roster member (including a pack's) counts the moment the fight
  // starts, win, lose, or flee.
  enemies.forEach((e) => {
    if (!e.dynamicCreature) state.encounteredCreatures.add(e.creatureId);
  });
  // Enemy-inflicted ally statuses (ally.statuses — Bleed, Venom, Pinned,
  // ...; see tickAllyStatuses) are combat-scoped like the player's own
  // combat.player.playerStatuses, unlike ally.buffs (a deliberately-given potion
  // buff, which IS meant to survive into the next fight) — reset here so
  // a status that never finished ticking down before this fight started
  // doesn't silently resume dealing damage in an unrelated one.
  (state.party || []).forEach((ally) => { ally.statuses = {}; });
  // Companion Ability Engine (engine/companion.js): fresh cooldowns/taunt
  // state/once-per-combat flags for any kit-bearing ally, same "doesn't
  // carry over between fights" contract the enemy side already has.
  resetCompanionCombatState(state);
  const lines = [`${articled(creature.name)} blocks your path.`, creature.description];
  // A pack/squad roster: name every packmate up front so the player knows
  // what they're up against before the first "target" command.
  if (enemies.length > 1) {
    const others = enemies.slice(1).map((e) => e.creatureObj.name);
    lines.push(`It isn't alone — ${others.join(", ")} ${others.length === 1 ? "stands" : "stand"} with it.`);
  }
  // Enemy Ability Engine: Draconic Presence-style passives debuff the
  // player the instant combat starts, rather than reacting to a turn that
  // hasn't happened yet — so this runs once here instead of through the
  // normal per-turn passive dispatch.
  for (const e of enemies) {
    for (const pid of e.creatureObj.passives || []) {
      const p = getEnemyAbility(pid);
      if (p && p.trigger === "combatStartDebuff" && p.debuff) {
        lines.push(...runHookEntry(`passive:${pid}`, e.creatureObj, "enemy", { state, holder: e.creatureObj, role: "enemy", enemySlot: e, creature: e.creatureObj, statusId: pid }));
      }
      // Smuggler's Caution (Sanguivorum Criminal Underworld, IA-13): the
      // self-buff sibling of Draconic Presence's own self-debuff-on-player
      // shape above — "own" trigger name (combatStartSelfBuff), not the
      // existing-but-never-wired combatStartBuff (tunnel_fighter/
      // draconic_presence's unrelated pair), so no other creature's
      // behavior changes. state.combat already exists by this point in
      // startCombat (assigned above), so applyEnemySelfModifier's own
      // combat.enemies lookup resolves correctly.
      if (p && p.trigger === "combatStartSelfBuff" && p.selfBuff) {
        runHookEntry(`passive:${pid}`, e.creatureObj, "enemy", { state, holder: e.creatureObj, role: "enemy", enemySlot: e, creature: e.creatureObj, combat: state.combat });
      }
      // Prepared Warhound (Legion Houndmaster, Sanguivorum Imperial
      // Military): "start combat with 1 approved Legion Hound already
      // active; counts toward active and lifetime caps; no automatic
      // respawn" — a one-time pre-combat summon via the SAME
      // resolveEnemySummon() path Deploy Legion Hounds' own active uses
      // (shared capKey, so this starting hound occupies one of the same
      // maxActive/maxLifetime slots), resolved once here rather than
      // through tickEnemyPassives' per-round loop. state.combat already
      // exists by this point (assigned above), so resolveEnemySummon's
      // own combat.enemies bookkeeping resolves correctly.
      if (p && p.trigger === "combatStartSummon" && p.summon) {
        lines.push(...runHookEntry(`passive:${pid}`, e.creatureObj, "enemy", { state, holder: e.creatureObj, role: "enemy", enemySlot: e, creature: e.creatureObj }));
      }
    }
  }
  // "combat.started" listeners handle every combat-start reaction that
  // doesn't itself produce a printed line (Endless Bloom's regen setup,
  // Forest Guardian/Swift Passage's charge transfers) — see below.
  Events.emit("combat.started", { creature, state });
  // Blessing of the Tide (Regalia of the Endless Tide 2pc): a one-time
  // 10% max Health heal at the moment any fight begins. Renamed from the
  // source text's own "Blessing of Renewal" — that exact name (and a
  // DIFFERENT mechanic, a per-round heal) is already taken by Regalia of
  // the First Bloom's own 2pc effect (js/data/effects.js,
  // blessing_of_renewal), so this needed its own distinct effect id and
  // display name. Its "10% Mana" half is a no-op — no Mana resource
  // exists in this engine.
  // Blessing of the Tide: applyAndReact's fight.start hook -- see that
  // entry (js/data/modifiers.js) for the exact formula.
  // Bug fix (31 Dec 2026): this ctx never carried `creature` (the enemy
  // just engaged), even though several "fight.start" entries need it --
  // Weaver's Insight/Regalia of the Endless Archive's insight_reveal
  // (both read ctx.creature directly) and Unsettling (whose own `when`
  // reads ctx.creature.friendly) all crashed combat start outright the
  // instant any of them was worn, since `when`/the behavior threw on
  // undefined before ever reaching the line below. Those three used to
  // get a SEPARATE, correct, creature-carrying runHookEntry call just
  // below as a workaround for this same gap -- removed now that the
  // fan-out itself carries creature, since keeping both would fire all
  // three twice per fight instead of once.
  lines.push(...runReactionHook("fight.start", state, "player", { state, holder: state, role: "player", creature }));
  // Formation/Ambush spec v0.2, step 6: the three encounter states,
  // rolled once per encounter (engine/ambush.js). Skipped for a
  // friendly creature -- there's no fight to ambush into. A dungeon
  // room's own override (resolveCombatRoom, engine/dungeon.js) is read
  // and cleared here, right before the roll it's for.
  // 18 Dec ruling: also skipped outright for a scriptedOnly BESTIARY
  // entry (e.g. kabal_enforcer) -- "no roll unless the encounter
  // authors one." Arena bouts and other story-triggered fights (a
  // normal creature id used in a scripted/quest context, so this flag
  // can't see it) use the SAME roomAmbushOverride mechanism from their
  // own caller instead, since isArenaFight/etc. aren't set until AFTER
  // startCombat returns -- see arena.js/hadrianquest.js's own callers.
  const roomAmbushOverride = state.__roomAmbushOverride;
  state.__roomAmbushOverride = null;
  if (!creature.friendly && !template.scriptedOnly && state.combat) {
    const ambushState = determineAmbushState(state, enemies, roomAmbushOverride);
    state.combat.ambushState = ambushState;
    if (ambushState === "enemy") {
      lines.push(...resolveEnemyAmbushSurpriseRound(state));
    } else if (ambushState === "party") {
      // Live only through Scouting/gear (ambush.detectChance is
      // always 0 today -- see engine/ambush.js), so this branch is
      // unreachable except via setForcedAmbushState. The party's own
      // surprise round is just its next action with the enemy side
      // suppressed -- resolveSpeedInitiative/resolveRemainingInitiativeActions
      // check this flag directly, not resolved here.
      state.combat.partySurpriseRoundPending = true;
      lines.push("You catch them completely off guard!");
    }
  }
  // Summons and traps spec v0.2 (22 Dec), §2's Tripwire subsection:
  // "start every fight with a Bear Trap set... unless the enemy
  // ambushes the party." Checked after ambushState reaches its final
  // value above -- a scriptedOnly fight never rolls ambush at all, so
  // its ambushState stays "none" (set when state.combat was built),
  // which Tripwire reads the same as any other normal start, not as a
  // reason to skip (nothing in the spec ties Tripwire to the ambush
  // roll itself, only to whether the ENEMY actually ambushed).
  if (!creature.friendly && state.combat) {
    lines.push(...maybeSetTripwireAtFightStart(state));
    lines.push(...maybeApplyThaunsShadowAtFightStart(state));
    lines.push(...maybeApplySelfWardAtFightStart(state));
  }
  if (creature.friendly) {
    lines.push(`It does not seem hostile. (try: talk, examine, or leave)`);
  } else if (state.combat) {
    lines.push(tacticsLine(state) || "(fight / flee)");
  }
  return lines;
}

// "combat.started" listeners — every one of these is a hardwired, line-
// free reaction to a fight beginning that used to sit inline above.
Events.on("combat.started", ({ state: holder }) => {
  // Endless Bloom (Divine Regalia — Seed of First Dawn): a 5-round
  // Regeneration HoT set up at the moment any fight begins, ticked in
  // beginTurn the same way burn/bleed are. M1 close-out (30 Nov): real
  // migration -- dispatched by key (effect:endless_bloom, modifiers.js)
  // now, not an inline sourceActiveOn check. See that entry's own note.
  runHookEntry("effect:endless_bloom", holder, "player", { state: holder, holder, role: "player" });
});
Events.on("combat.started", ({ state }) => {
  // Forest Guardian (Vaeloris 6pc): a Defense charge earned when Regrowth
  // activated after the PREVIOUS fight ended (Regrowth itself only ever
  // fires once combat is already over, so this is how its +2 Defense
  // actually reaches a fight).
  if (state.flags.forestGuardianCharge) {
    state.combat.player.forestGuardianBonus = 2;
    state.flags.forestGuardianCharge = false;
  }
});
Events.on("combat.started", ({ state }) => {
  // Swift Passage (Divine Regalia — Windstep Boots): transfers the charge
  // queued in resolveKill onto this fresh combat object — consumed by the
  // next Ability/Tactic's own cooldown assignment (Feint/Decoy/Disarm/
  // useElementAbility; Ambush has no cooldown to zero).
  if (state.flags.swiftPassageCharge) {
    state.combat.player.swiftPassageReady = true;
    state.flags.swiftPassageCharge = false;
  }
});

// Hold the Line (Legion 8pc): the first time the player's Health drops
// below 30% each fight, an immediate +6 Defense for 2 turns. Checked
// anywhere player Health just changed downward, since it's a reactive
// safety net rather than tied to a specific action.
// Step 1f-iii §4: "low-health... triggers (lowHealthTriggerChecks...)
// become reactions with those triggers." Each entry below keeps its own
// function body completely unchanged (own threshold, own oncePerFight
// flag, own effect) -- only the dispatch shape changes, from a hardcoded
// spread list to a declared table tagged trigger: "lowHealth", read
// generically by the loop below rather than naming each check inline.
// This list used to be pasted verbatim into seven separate action
// handlers — a new Avatar/threshold effect added to six of them and missed
// in the seventh would silently never fire on that action. Add new
// low-Health triggers HERE, once, as a new entry in this table.
// 2e-1 close-out (20 Nov, Tyler): LOW_HEALTH_REACTIONS moved onto the
// registry's own applyAndReact.onLowHealth hook -- see js/data/modifiers.js's
// own section header for the full 16-entry mapping (14 wrapped verbatim
// via the shared lowHealthReactionWrap behavior, Love Endures/Avatar of
// Bloom migrated for real through healFighter). `order` on each entry
// reproduces this array's own original sequence exactly.
function lowHealthTriggerChecks(state) {
  return runReactionHook("applyAndReact.onLowHealth", state, "player", { state, holder: state, role: "player" });
}
// R1b (27 Nov): the ally-side sibling -- a SEPARATE function, not a
// generalized lowHealthTriggerChecks(holder, holderRole), so none of
// the player's own 11 existing call sites (each `lowHealthTriggerChecks(state)`,
// unchanged) need touching at all. Called from pipeline.js's
// resolveEnemyAttackOnAlly, the one shared choke point every enemy
// attack on an ally goes through.
function lowHealthTriggerChecksForAlly(state, ally) {
  return runReactionHook("applyAndReact.onLowHealth", ally, "ally", { state, holder: ally, role: "ally" });
}

// The incoming-damage mitigation pipeline for a hit on the PLAYER, shared
// by all three places that used to carry their own copy (enemy-mage
// counter, physical counter, failed flee). `kind` picks the Adaptive Tide
// half ("magic" | "physical"). `delivery` (Formation spec v0.1 step 3, 18
// Dec; defaults "melee" — every existing caller that doesn't resolve a
// real delivery is a melee-shaped reaction, see each call site's own
// note) gates §1.4's cover mitigation, folded into the SAME capped
// incoming-mitigation bucket via calculateIncomingDamage's existing
// extraMitigation parameter. Returns { edmg, absorbLines } — edmg after
// mitigation, absorbLines from applyPlayerDamage's Temporary Health.
// Skrel (Deepfire Alchemy, 23 Dec): a new, optional 5th param --
// calculateDamage.incoming's own ctx had no damageType at all before
// this (only the OUTGOING hook had one, added for Ash and Ember's
// "Fire damage you deal" bonus); undefined at every pre-existing call
// site below that doesn't pass one, which is byte-identical to before
// this param existed for every incoming-mitigation entry that doesn't
// check ctx.damageType (every one of them, until Skrel's own entry).
function mitigateAndApplyHitOnPlayer(state, edmg, kind, delivery, damageType) {
  const combat = state.combat;
  // Marksman's Patient Draw (23 Dec): every real call site of this
  // function is an actual attack landing on the player (not a self-
  // inflicted cost -- those route through applyPlayerDamage directly,
  // e.g. applySelfHealthCost) -- set unconditionally, before any of
  // this hit's own mitigation, so even a hit mitigated down to a small
  // final number still counts as "being hit" for Patient Draw's purposes.
  combat.player.tookDamageThisRound = true;
  const coverMitigation = coverIncomingMitigation(delivery || "melee", "player", combat.player.position, state);
  // R3 (29 Nov): consumes (and clears, so it never leaks into a LATER
  // hit that didn't set it) the bucketTotals enemyCore (actions.js) may
  // have left on state.combat right before returning its own edmg --
  // the bridge from calculateAbilityIncomingMultiplier's own earlier
  // dispatch (same hit) into calculateIncomingDamage's dispatch below,
  // since this function has no `action`/other shared object reaching
  // it from enemyCore. Undefined (the common case: R3 off, or this
  // edmg came from a path that never went through enemyCore -- e.g.
  // the flee-attempt free hit at this file's own line ~6932) is fine:
  // calculateIncomingDamage already defaults to a fresh local tracker.
  const bucketTotals = combat._bucketTotals;
  delete combat._bucketTotals;
  // 2d, increment 3 (19 Nov): the twelve-step chain below (Shield
  // Wall..Shared Burden) now comes from the registry's own
  // calculateDamage.incoming entries, via calculateIncomingDamage's
  // sequential-rounding combinator (js/data/modifiers.js's own header on
  // why this hook can't reuse the flat-product shape outgoing/
  // defenseIgnore use) -- each entry wraps an existing unchanged
  // function/value, same order, same per-step rounding, byte-identical.
  // Unyielding Wall moves to its own calculateDamage.cap hook (Rule 3:
  // a damage-value cap, outside the buckets, applied after this chain
  // and after the damage-type tag system) -- applyDamageCap is called
  // separately, right where applyUnyieldingWall used to sit.
  edmg = calculateIncomingDamage(state, "player", { state, holder: state, role: "player", kind, edmg, bucketTotals, damageType }, coverMitigation).edmg;
  // Ability-tree engine rules, item 1 (18 Dec): step 2 of the lethal-hit
  // resolution order -- a friendly intercepting this hit (the future
  // The Last Wall / Interpose), ahead of the per-hit cap and Temporary
  // Health. No entry registers to calculateDamage.intercept yet, so
  // applyDamageIntercept is a no-op pass-through today (intercept.edmg
  // === edmg, interceptLines === []) -- this is the hook point the
  // trees plug a real registry entry into later, not new behavior now.
  const intercept = applyDamageIntercept(state, "player", { state, holder: state, role: "player", edmg });
  edmg = intercept.edmg;
  const interceptLines = intercept.msg ? [intercept.msg] : [];
  edmg = applyDamageCap(state, "player", { state, holder: state, role: "player", edmg });
  const absorbLines = interceptLines.concat(applyPlayerDamage(state, edmg));
  // M2 close-out (30 Nov): dispatched by key (effect:adaptive_tide:
  // growth, modifiers.js) at this exact position -- see that entry's
  // own note.
  runHookEntry("effect:adaptive_tide:growth", state, "player", { state, holder: state, role: "player", kind, edmg });
  runReactionHook("applyAndReact.onHitTaken", state, "player", { state, holder: state, role: "player", site: "mitigateAndApplyHitOnPlayer", edmg });
  return { edmg, absorbLines };
}

// R1b (27 Nov): generic temporary-stat-buff grant, player OR ally/enemy
// -- the shared mechanism Hold the Line/Rooted Resolve/Rally the Line
// (and, in a later slice, War/Creation) all compose through. Player:
// writes the existing dedicated combat.player.<stat>BuffTurns/
// <stat>BuffAmount fields (today's exact shape, untouched -- every
// caller already used Math.max against them directly; this just moves
// that Math.max inside one shared function). Ally/enemy: writes into
// holder.buffs[statKey] -- companion.js's own EXISTING crafted-potion-
// buff system, already read by effectiveAllyAtk/effectiveAllyDef and
// already ticked down every round by tickAllyBuffs (beginTurn's own
// per-ally loop) -- reusing it here means no new ally-side storage or
// decrement code is needed at all for the atk/def half of these
// effects, only for whatever each one's own SEPARATE dedicated field
// (if any) tracks beyond the shared buff. "magic" is accepted the same
// way for parity with War/Creation's own later slice, but is currently
// a no-op for an ally -- no effectiveAllyMagic reader exists (allies
// don't cast spells in this engine), same standing limitation as
// Trailwise/job-gold for allies.
function grantTemporaryStatBuff(holder, holderRole, statKey, amount, turns) {
  if (holderRole === "player") {
    const combat = holder.combat;
    const turnsField = statKey + "BuffTurns";
    const amountField = statKey + "BuffAmount";
    combat.player[turnsField] = Math.max(combat.player[turnsField] || 0, turns);
    combat.player[amountField] = Math.max(combat.player[amountField] || 0, amount);
  } else {
    if (!holder.buffs) holder.buffs = {};
    const existing = holder.buffs[statKey] || { amount: 0, turns: 0 };
    holder.buffs[statKey] = { amount: Math.max(existing.amount, amount), turns: Math.max(existing.turns, turns) };
  }
}

// R1b (27 Nov): generalized to (holder, holderRole) -- see checkAvatarOfDevotion's
// own note (2g close-out section) for the exact reasoning.
function checkHoldTheLine(holder, holderRole) {
  if (holderRole === "player" && !holder.combat) return [];
  const host = modifierStateHost(holder, holderRole);
  // 2g: dispatched unconditionally (source:{kind:"always"}) from
  // modifiers.js's own set:Legion:8 entry -- sourceActiveOn replaces the
  // raw hasSetTier here, same primitive, no behavior change.
  if (host.holdTheLineUsed || !sourceActiveOn(holder, { kind: "set", setName: "Legion", tier: 8 })) return [];
  if (holder.health <= 0 || holder.health >= holder.maxHealth * 0.3) return [];
  host.holdTheLineUsed = true;
  const dur = applyBeneficialEffectBonuses(holder, holderRole, 2);
  grantTemporaryStatBuff(holder, holderRole, "def", applyBlessingOfCreationBonus(holder, holderRole, flatStat(6)), dur);
  return [`Hold the Line — your training snaps into place as your Health falls; +${flatStat(6)} Defense for 2 turns.`];
}

// Rooted Resolve (Divine Regalia — Verdant Aegis): the first time the
// player's Health drops below 50% each fight, an immediate +8 Defense for
// 3 turns. Same shape as Hold the Line, just a different item-level
// effect instead of a set tier, and checked at the same call sites.
// R1b (27 Nov): generalized to (holder, holderRole) -- see checkAvatarOfDevotion's
// own note (2g close-out section) for the exact reasoning.
function checkRootedResolve(holder, holderRole) {
  if (holderRole === "player" && !holder.combat) return [];
  const host = modifierStateHost(holder, holderRole);
  // 2g: see checkHoldTheLine's own note just above.
  if (host.rootedResolveUsed || !sourceActiveOn(holder, { kind: "effect", id: "rooted_resolve" })) return [];
  if (holder.health <= 0 || holder.health >= holder.maxHealth * 0.5) return [];
  host.rootedResolveUsed = true;
  const dur = applyBeneficialEffectBonuses(holder, holderRole, 3);
  grantTemporaryStatBuff(holder, holderRole, "def", applyBlessingOfCreationBonus(holder, holderRole, flatStat(8)), dur);
  return [`Rooted Resolve — you plant yourself as your Health falls; +${flatStat(8)} Defense for 3 turns.`];
}

// Love Endures (Divine Regalia — Bloom of Devotion): migrated for real
// into the registry's own loveEnduresHeal behavior (js/data/modifiers.js,
// applyAndReact.onLowHealth) -- this function is retired.

// Rally the Line (Divine Regalia — General's Standard): the same below-
// 50%-Health trigger as Rooted Resolve above, granting both a flat +10
// Attack and +10 Defense for 4 rounds — reuses the shared atkBuffTurns/
// atkBuffAmount and defBuffTurns/defBuffAmount fields via Math.max, the
// same composition Avatar of Bloom already uses.
// R1b (27 Nov): generalized to (holder, holderRole) -- see checkAvatarOfDevotion's
// own note (2g close-out section) for the exact reasoning.
function checkRallyTheLine(holder, holderRole) {
  if (holderRole === "player" && !holder.combat) return [];
  const host = modifierStateHost(holder, holderRole);
  // 2g: see checkHoldTheLine's own note above.
  if (host.rallyTheLineUsed || !sourceActiveOn(holder, { kind: "effect", id: "rally_the_line" })) return [];
  if (holder.health <= 0 || holder.health >= holder.maxHealth * 0.5) return [];
  host.rallyTheLineUsed = true;
  const dur = applyBeneficialEffectBonuses(holder, holderRole, 4);
  grantTemporaryStatBuff(holder, holderRole, "atk", applyBlessingOfCreationBonus(holder, holderRole, flatStat(10)), dur);
  grantTemporaryStatBuff(holder, holderRole, "def", applyBlessingOfCreationBonus(holder, holderRole, flatStat(10)), dur);
  return [`Rally the Line — your Health falls, and the line holds; +${flatStat(10)} Attack, +${flatStat(10)} Defense for 4 rounds.`];
}

// Avatar of Bloom (Regalia of the First Bloom 6pc): migrated for real
// into the registry's own avatarOfBloomHeal behavior (js/data/modifiers.js,
// applyAndReact.onLowHealth) -- this function is retired.

// Avatar of Passing (Regalia of the Final Veil 6pc): once per fight, the
// same below-25%-Health trigger as Avatar of Bloom above (no threshold of
// its own was specified, so this mirrors its sibling god's exact number
// for consistency), granting 4 rounds of "damage dealt heals 30%" (see the
// avatarOfPassingTurns check in rollPlayerDamage). Its other three stated
// clauses — ignoring enemy resurrection, an AoE soul-explosion on kill,
// and Fear/Death-magic immunity — are no-ops for now: this engine has no
// enemy resurrection mechanic, no multi-target combat for an AoE to hit
// (the user's own note: "future multi-target support"), and no Fear/Death
// magic that could ever target the player in the first place.
// R1b (27 Nov, slice 6): generalized to (holder, holderRole) -- see
// checkAvatarOfDevotion's own note (2g close-out section) for the exact
// reasoning. The real mechanic (30%-damage-as-healing) is entirely the
// already-migrated always:avatar_of_passing_lifesteal entry (onHitDealt,
// above) -- this trigger only sets the window; that entry's own `when`
// is widened in the same slice.
function checkAvatarOfPassing(holder, holderRole) {
  if (holderRole === "player" && !holder.combat) return [];
  const host = modifierStateHost(holder, holderRole);
  // 2g: see checkHoldTheLine's own note above.
  if (host.avatarOfPassingUsed || !sourceActiveOn(holder, { kind: "set", setName: "Regalia of the Final Veil", tier: 6 })) return [];
  if (holder.health <= 0 || holder.health >= holder.maxHealth * 0.25) return [];
  host.avatarOfPassingUsed = true;
  host.avatarOfPassingTurns = applyBeneficialEffectBonuses(holder, holderRole, 4);
  return [`Avatar of Passing awakens — for 4 rounds, the damage you deal returns to you as life.`];
}

// Avatar of Fate (Regalia of the Woven Thread 6pc): same below-25%-Health
// trigger as its sibling "Avatar of X" 6pc abilities (no threshold of its
// own was given, so this mirrors theirs for consistency). Grants 4 rounds
// of doubled crit bonus (see critMultiplier) and a once-during-the-effect
// 1-HP save (see checkDeathPrevention). Its "every attack cannot miss"
// and "enemy dodge/block/evasion ignored" clauses are trivially already
// true — no miss state exists on the player's attacks, and nothing in
// this engine ever lets an enemy dodge/block the player's attack in the
// first place.
// R1b (27 Nov, slice 6): generalized to (holder, holderRole) -- see
// checkAvatarOfDevotion's own note above. Only the trigger generalizes:
// the crit-doubling half (critMultiplier) is entirely scoped to
// `state.combat` fields with no ally analog -- critMultiplier itself
// bails via `if (!combat) return 1`, so there is no ally crit system at
// all for Avatar of Fate to double, the same kind of "clause has no
// consumer to generalize" case as Freedom's cooldown-recovery. The
// cheatDeath save (avatarOfFateSaveUsed) is the same -- cheatDeath is
// only ever dispatched for the player (checkDeathPrevention), so an
// ally has no cheat-death mechanic for this to plug into either. Both
// stay player-only and untouched.
function checkAvatarOfFate(holder, holderRole) {
  if (holderRole === "player" && !holder.combat) return [];
  const host = modifierStateHost(holder, holderRole);
  // 2g: see checkHoldTheLine's own note above.
  if (host.avatarOfFateUsed || !sourceActiveOn(holder, { kind: "set", setName: "Regalia of the Woven Thread", tier: 6 })) return [];
  if (holder.health <= 0 || holder.health >= holder.maxHealth * 0.25) return [];
  host.avatarOfFateUsed = true;
  host.avatarOfFateTurns = applyBeneficialEffectBonuses(holder, holderRole, 4);
  return [`Avatar of Fate awakens — for 4 rounds, fate bends further in your favor.`];
}

// Avatar of War (Regalia of the Crimson Vanguard 6pc): same below-25%-
// Health trigger as its sibling "Avatar of X" abilities. Grants 4 rounds
// of +50% Attack (approximated as a flat addend off base state.atk, the
// same technique Avatar of Bloom uses for its own +25%), a 10%-damage-
// dealt-as-healing lifesteal (see rollPlayerDamage), and widens Riposte's
// trigger to fire on every enemy hit rather than only a zero-damage one
// (see the resolveEnemyAttackOnPlayer call sites). Its "immune to Fear/Stun/
// Disarm" clause is trivially already true — none of those exist as
// player-targeting mechanics in this engine — and "defeating an enemy
// immediately grants another attack" is inert for the same reason Second
// Wind (Mythic) is: a kill always ends this engine's single-enemy fight,
// so there's no next enemy for the extra attack to land on.
// R1b (27 Nov): generalized to (holder, holderRole) -- same
// modifierStateHost/grantTemporaryStatBuff pattern as Hold the Line/
// Rooted Resolve/Rally the Line above. avatarOfWarTurns's OWN read
// site (maybeRiposte's Riposte-eligibility check in the player's own
// miss-handling tail) stays player-only and untouched -- it's tied
// into the player-specific Riposte-on-miss mechanic, a separate design
// question from "does the ally get the Attack buff," so avatarOfWarTurns
// is still generalized here (and decremented in beginTurn's per-ally
// loop, below) for consistency, even though nothing yet reads it for
// an ally.
function checkAvatarOfWar(holder, holderRole) {
  if (holderRole === "player" && !holder.combat) return [];
  const host = modifierStateHost(holder, holderRole);
  // 2g: see checkHoldTheLine's own note above.
  if (host.avatarOfWarUsed || !sourceActiveOn(holder, { kind: "set", setName: "Regalia of the Crimson Vanguard", tier: 6 })) return [];
  if (holder.health <= 0 || holder.health >= holder.maxHealth * 0.25) return [];
  host.avatarOfWarUsed = true;
  const dur = applyBeneficialEffectBonuses(holder, holderRole, 4);
  host.avatarOfWarTurns = dur;
  grantTemporaryStatBuff(holder, holderRole, "atk", applyBlessingOfCreationBonus(holder, holderRole, Math.round(holder.atk * 0.5)), dur);
  return [`Avatar of War awakens — for 4 rounds, you fight like the battle itself.`];
}

// Avatar of Knowledge (Regalia of the Endless Archive 6pc): same below-
// 25%-Health trigger as its sibling "Avatar of X" abilities. For 4
// rounds: every spell costs no cooldown (see useElementAbility),
// +50% Magic (approximated as a flat addend off base state.magic, the
// same technique the other Avatars use), +25 Knowledge (scoped to feed
// Expanding Mind's formula only — see effectiveMagic), elemental matchup
// penalties ignored/advantages flattened to 1.5x (see
// avatarOfKnowledgeMatchupOverride). Its "all attacks reveal hidden enemy
// statistics" clause is folded into this same activation message, once,
// rather than repeated on every subsequent attack.
// R1b (27 Nov, slice 6): generalized to (holder, holderRole, state) --
// the 3rd param is new, needed only for the flavor line's enemy-reveal
// (getCombatCreature/activeEnemySlot read the shared GameState, not the
// triggering holder -- there's one active enemy regardless of which
// combatant crossed the threshold). The Magic buff half now routes
// through grantTemporaryStatBuff, same as Creation's identical case
// (currently inert for an ally -- no effectiveAllyMagic reader exists).
// The Knowledge buff (+25, feeding Expanding Mind) is written to the
// host for parity but has no ally consumer at all -- Expanding Mind's
// formula reads combat.player.knowledgeBuffAmount directly and allies
// have no Knowledge-scaled formula of their own. The matchup-override
// clause (avatarOfKnowledgeMatchupOverride) and the free-spell-cast
// clause (useElementAbility) are both already dead/moot: the matchup
// override's only call site is gated behind `DAMAGE_TYPES_V2 ? 1 : ...`
// and DAMAGE_TYPES_V2 is permanently true, so that branch never runs
// for player or ally; free spell casts are a player-only action with no
// ally analog, the same reasoning as Freedom/Creation's cooldown halves.
function checkAvatarOfKnowledge(holder, holderRole, state) {
  if (holderRole === "player" && !holder.combat) return [];
  const host = modifierStateHost(holder, holderRole);
  // 2g: see checkHoldTheLine's own note above.
  if (host.avatarOfKnowledgeUsed || !sourceActiveOn(holder, { kind: "set", setName: "Regalia of the Endless Archive", tier: 6 })) return [];
  if (holder.health <= 0 || holder.health >= holder.maxHealth * 0.25) return [];
  host.avatarOfKnowledgeUsed = true;
  const dur = applyBeneficialEffectBonuses(holder, holderRole, 4);
  host.avatarOfKnowledgeTurns = dur;
  grantTemporaryStatBuff(holder, holderRole, "magic", applyBlessingOfCreationBonus(holder, holderRole, Math.round(holder.magic * 0.5)), dur);
  host.knowledgeBuffAmount = applyBlessingOfCreationBonus(holder, holderRole, flatStat(25));
  const combat = state.combat;
  const creature = getCombatCreature(state);
  return [`Avatar of Knowledge awakens — for 4 rounds, every secret of the fight lies open. ${withThe(creature.name, false)} has ${activeEnemySlot(combat).hp} Health remaining, ${creature.def} Defense, ${creature.atk} Attack.`];
}

// Avatar of Devotion (Regalia of the Eternal Heart 6pc): same below-25%-
// Health trigger as its sibling "Avatar of X" abilities. For 4 rounds:
// healing doubled and damage taken cut 35% (see applyHeal/
// avatarOfDevotionDamageMultiplier), every heal grants a +5/+5/+5 burst
// (also in applyHeal), and a once-during-the-effect 20% heal if any
// cheat-death save brings Health to 1 (see checkDeathPrevention). Its
// "cannot be Charmed, Feared, or emotionally manipulated" clause is
// trivially already true — no such mechanics exist on the player side.
// R1b (27 Nov): generalized to (holder, holderRole) -- `holderRole === "player"
// && !holder.combat` reproduces the old `!combat` bail-out exactly
// (nothing else changes for the player: modifierStateHost(holder,
// "player") resolves to holder.combat.player, the same object the old
// inline `combat.player.*` always meant). For an ally, holder has no
// `.combat` at all, so that bail-out doesn't apply -- the ally-side
// dispatch (pipeline.js's lowHealthTriggerChecksForAlly) only ever
// fires while ally.alive && ally.health > 0, which already implies the
// fight is ongoing.
function checkAvatarOfDevotion(holder, holderRole) {
  if (holderRole === "player" && !holder.combat) return [];
  const host = modifierStateHost(holder, holderRole);
  // 2g: see checkHoldTheLine's own note above.
  if (host.avatarOfDevotionUsed || !sourceActiveOn(holder, { kind: "set", setName: "Regalia of the Eternal Heart", tier: 6 })) return [];
  if (holder.health <= 0 || holder.health >= holder.maxHealth * 0.25) return [];
  host.avatarOfDevotionUsed = true;
  host.avatarOfDevotionTurns = applyBeneficialEffectBonuses(holder, holderRole, 4);
  return [`Avatar of Devotion awakens — for 4 rounds, your heart shields you as much as your steel does.`];
}

// Avatar of Chaos (Regalia of the Laughing Gale 6pc): the same below-25%-
// Health once-per-fight trigger as its five sibling "Avatar of X"
// abilities. For 4 rounds: every hit's damage swings 75%-175%
// (avatarOfChaosDamageMultiplier), critical chance is doubled
// (critMultiplier), and every crit grants a random +10 Attack/Defense/
// Magic/Knowledge bonus (rollPlayerDamage) that persists for the rest of
// the window rather than tracking each proc's own independent 2-round
// timer — capped at +30 per stat, the same "permanent for the bounded
// window, capped" simplification already used for Compassion's Grace/
// Battle Tempered/Living Steel, since nothing here tracks multiple
// simultaneous per-instance buff durations. Its "negative status effects
// have a 50% chance to fail" clause is inert — the same reason as
// Fortune's Favor (Divine Regalia — Coincatcher's Buckler): no negative-
// status mechanic exists on the player side yet.
// R1b (27 Nov): generalized to (holder, holderRole) -- see checkAvatarOfDevotion's
// own note above for the exact reasoning. Only the "awakens" trigger
// generalizes here; Avatar of Chaos's own +10 Attack/Defense/Magic/
// Knowledge-on-crit stacking bonus (rollPlayerDamage) stays player-only
// for now, same as every other member of the shared buff-stacking
// system this slice doesn't touch.
function checkAvatarOfChaos(holder, holderRole) {
  if (holderRole === "player" && !holder.combat) return [];
  const host = modifierStateHost(holder, holderRole);
  // 2g: see checkHoldTheLine's own note above.
  if (host.avatarOfChaosUsed || !sourceActiveOn(holder, { kind: "set", setName: "Regalia of the Laughing Gale", tier: 6 })) return [];
  if (holder.health <= 0 || holder.health >= holder.maxHealth * 0.25) return [];
  host.avatarOfChaosUsed = true;
  host.avatarOfChaosTurns = applyBeneficialEffectBonuses(holder, holderRole, 4);
  return [`Avatar of Chaos awakens — for 4 rounds, fortune bends entirely to your whims.`];
}

// Avatar of Endurance (Regalia of the Eternal Bastion 6pc): the same
// below-25%-Health once-per-fight trigger as its seven sibling "Avatar of
// X" abilities. For 4 rounds: damage taken is halved
// (avatarOfEnduranceDamageMultiplier) and healing received is +50%
// (applyHeal), and every hit taken during the window grants +2 Attack/+2
// Defense, capped at +20/+20 (applyPlayerDamage). Its "immune to Defense
// reduction" and "immune to forced movement/knockback/displacement"
// clauses are trivially already true — the same reason as Bedrock/
// Grounded below: no such mechanics exist on the player side yet.
// R1b (27 Nov): generalized to (holder, holderRole) -- see checkAvatarOfDevotion's
// own note above. Avatar of Endurance's own +2/+2 Attack/Defense-per-
// hit-taken stacking bonus (applyPlayerDamage) stays player-only for
// now, same reasoning as Avatar of Chaos's own stacking half.
function checkAvatarOfEndurance(holder, holderRole) {
  if (holderRole === "player" && !holder.combat) return [];
  const host = modifierStateHost(holder, holderRole);
  // 2g: see checkHoldTheLine's own note above.
  if (host.avatarOfEnduranceUsed || !sourceActiveOn(holder, { kind: "set", setName: "Regalia of the Eternal Bastion", tier: 6 })) return [];
  if (holder.health <= 0 || holder.health >= holder.maxHealth * 0.25) return [];
  host.avatarOfEnduranceUsed = true;
  host.avatarOfEnduranceTurns = applyBeneficialEffectBonuses(holder, holderRole, 4);
  return [`Avatar of Endurance awakens — for 4 rounds, you become an unmoving wall.`];
}

// Avatar of Freedom (Regalia of the Endless Horizon 6pc): the ninth
// "Avatar of X" once-per-fight below-25%-Health trigger. For 4 rounds:
// cooldowns recover twice as fast (beginTurn) and every Ability/Tactic's
// non-cooldown activation restrictions can be ignored (see
// activationRestrictionsBypassed), plus its own independent 50% evasion
// roll (resolveEnemyAttackOnPlayer, stacking with Blessing of Freedom's 15%
// since both are separate rolls). Its "immune to all control effects"
// clause is inert — the same reason as every other CC-immunity effect so
// far (no enemy-applied control mechanic exists yet; deferred to the
// promised enemy rework). Its "first failed attack each round is
// automatically rerolled" clause is also a no-op — the player's own
// attacks in this engine always deal at least 1 damage, with no miss/
// failure state on the player's side for a reroll to ever have anything
// to act on.
// R1b (27 Nov): generalized to (holder, holderRole) -- see checkAvatarOfDevotion's
// own note (2g close-out section) for the exact reasoning. Avatar of
// Freedom's own faster-cooldown-recovery (beginTurn's cooldownDecrement)
// and activation-restriction bypass (activationRestrictionsBypassed)
// stay player-only and untouched -- both are moot for an ally in
// practice (no ally action is cooldown-gated the way Tactics/Abilities
// are, and no ally action has a Knowledge-based unlock restriction to
// bypass), so there's no ally-side consumer to wire up for either. Only
// the trigger and the independent 50% evasion roll (rollToHit's own
// ally branch, pipeline.js) generalize this slice.
function checkAvatarOfFreedom(holder, holderRole) {
  if (holderRole === "player" && !holder.combat) return [];
  const host = modifierStateHost(holder, holderRole);
  // 2g: see checkHoldTheLine's own note above.
  if (host.avatarOfFreedomUsed || !sourceActiveOn(holder, { kind: "set", setName: "Regalia of the Endless Horizon", tier: 6 })) return [];
  if (holder.health <= 0 || holder.health >= holder.maxHealth * 0.25) return [];
  host.avatarOfFreedomUsed = true;
  host.avatarOfFreedomTurns = applyBeneficialEffectBonuses(holder, holderRole, 4);
  return [`Avatar of Freedom awakens — for 4 rounds, nothing can hold you.`];
}

// Avatar of Creation (Regalia of the Eternal Forge 6pc): the tenth
// "Avatar of X" once-per-fight below-25%-Health trigger. For 4 rounds:
// +40% Attack/+40% Magic (a temporary buff via the shared atk/
// magicBuffAmount fields, boosted by Blessing of Creation like every
// other such buff), cooldowns recover twice as fast (beginTurn), and
// every successful attack/spell cast during the window PERMANENTLY grows
// Attack/Magic by +2 (rollPlayerDamage — deliberately outlives the
// window itself, unlike the temporary +40% buff granted here). Its "all
// passive abilities activate at 150% effectiveness" clause is inert —
// the same reason as Crafted Perfection/Perfected Craft below: no
// generic "a passive just activated" event exists to hook a blanket
// effectiveness multiplier into, the identical limitation Threads
// Intertwined (Regalia of the Woven Thread) already established.
// R1b (27 Nov): generalized to (holder, holderRole) -- same pattern as
// Avatar of War above. The magic-buff half is generalized for parity
// but currently inert for an ally (no effectiveAllyMagic reader
// exists -- same standing limitation as Trailwise/job-gold). The
// PERMANENT per-hit Attack/Magic growth this effect also grants
// (rollPlayerDamage's own inline stacking, deeply player-specific) and
// avatarOfCreationTurns's own cooldown-recovery-speed read (beginTurn,
// already confirmed moot for an ally alongside Avatar of Freedom's
// identical case) stay untouched -- only the trigger and the temporary
// atk/magic buff generalize this slice.
function checkAvatarOfCreation(holder, holderRole) {
  if (holderRole === "player" && !holder.combat) return [];
  const host = modifierStateHost(holder, holderRole);
  // 2g: see checkHoldTheLine's own note above.
  if (host.avatarOfCreationUsed || !sourceActiveOn(holder, { kind: "set", setName: "Regalia of the Eternal Forge", tier: 6 })) return [];
  if (holder.health <= 0 || holder.health >= holder.maxHealth * 0.25) return [];
  host.avatarOfCreationUsed = true;
  const dur = applyBeneficialEffectBonuses(holder, holderRole, 4);
  host.avatarOfCreationTurns = dur;
  grantTemporaryStatBuff(holder, holderRole, "atk", applyBlessingOfCreationBonus(holder, holderRole, Math.round(holder.atk * 0.4)), dur);
  grantTemporaryStatBuff(holder, holderRole, "magic", applyBlessingOfCreationBonus(holder, holderRole, Math.round(holder.magic * 0.4)), dur);
  return [`Avatar of Creation awakens — for 4 rounds, every strike and every cast reforges you anew.`];
}

// Avatar of Renewal (Regalia of the Endless Tide 6pc): the eleventh
// "Avatar of X" once-per-fight below-25%-Health trigger. For 4 rounds:
// restores 10% max Health at the end of every round (beginTurn) and cuts
// incoming damage by 30% (avatarOfRenewalDamageMultiplier). Its
// "automatically cleanse one negative effect each round" clause is
// inert — no negative-status mechanic exists on the player side, the
// same standing reason as Cleansing Current/Calm Waters above. Its
// "healing cannot be reduced or prevented" clause is trivially already
// true — nothing in this engine has ever reduced or prevented the
// player's own healing, so there's nothing for this to protect against.
// Its "every healing effect also restores an equal amount of Mana"
// clause is a no-op — no Mana resource exists, the same limitation
// Flowing Waters/Blessing of the Tide/Living Forge already cite.
// R1b (27 Nov): generalized to (holder, holderRole) -- see checkAvatarOfDevotion's
// own note above. Avatar of Renewal's own per-round 10% max-Health heal
// (always:avatar_of_renewal_heal, dispatched from beginTurn) stays
// player-only for now -- only the incoming-damage-mult window
// (avatarOfRenewalDamageMultiplier, below) and this trigger generalize
// this slice.
function checkAvatarOfRenewal(holder, holderRole) {
  if (holderRole === "player" && !holder.combat) return [];
  const host = modifierStateHost(holder, holderRole);
  // 2g: see checkHoldTheLine's own note above.
  if (host.avatarOfRenewalUsed || !sourceActiveOn(holder, { kind: "set", setName: "Regalia of the Endless Tide", tier: 6 })) return [];
  if (holder.health <= 0 || holder.health >= holder.maxHealth * 0.25) return [];
  host.avatarOfRenewalUsed = true;
  host.avatarOfRenewalTurns = applyBeneficialEffectBonuses(holder, holderRole, 4);
  return [`Avatar of Renewal awakens — for 4 rounds, the tide itself mends you.`];
}

// Avatar of Time (Regalia of the Eternal Hour 6pc): the twelfth and
// final "Avatar of X" once-per-fight below-25%-Health trigger — the only
// one whose OWN source text gives an explicit duration other than 4
// rounds (3, here), so that's honored exactly rather than the 4-round
// convention used everywhere a duration wasn't specified. On activation,
// every current cooldown is zeroed immediately; for the window's 3
// rounds, every attack deals +25% damage (rollPlayerDamage), buff
// durations don't decay (beginTurn), and new Ability cooldowns cost 0
// (see the cooldown-assignment sites in useTreeUtilityAbility/
// usePlayerAction/useElementAbility). Its "debuff durations on you decrease
// twice as fast" clause is inert — no debuffs exist on the player side —
// and "you cannot be Stunned" is trivially already true — there's no
// player-stun mechanic to begin with (only enemies can be stunned, via
// Concuss). Its "cooldowns resume from whatever they'd have naturally
// reached" clause is simplified — see the avatarOfTimeTurns decrement in
// beginTurn for why.
// R1b (27 Nov, slice 6): generalized to (holder, holderRole) -- see
// checkAvatarOfDevotion's own note above. The immediate cooldown-zeroing
// stays gated to holderRole === "player": combat.cooldowns is the
// player's own Tactics/Abilities cooldown dict with no ally analog (no
// ally action is cooldown-gated), the same conclusion already reached
// for Freedom's faster-cooldown-recovery. The window's own +25% damage
// (set:Regalia of the Eternal Hour:6, calculateDamage.outgoing) is
// widened in the same slice via modifierStateHost. Two further
// clauses -- the frozen-buff-duration read (beginTurn) and the
// new-cooldowns-cost-0 read (useTreeUtilityAbility/usePlayerAction/
// useElementAbility) -- stay player-only and untouched: both are
// player-specific action/buff bookkeeping with no ally-side storage to
// extend into, so an ally's own buffs (ally.buffs, via tickAllyBuffs)
// are NOT frozen while avatarOfTimeTurns is active, a known, deliberate
// simplification rather than a new cross-mechanic interaction built out
// for this slice.
function checkAvatarOfTime(holder, holderRole) {
  if (holderRole === "player" && !holder.combat) return [];
  const host = modifierStateHost(holder, holderRole);
  // 2g: see checkHoldTheLine's own note above.
  if (host.avatarOfTimeUsed || !sourceActiveOn(holder, { kind: "set", setName: "Regalia of the Eternal Hour", tier: 6 })) return [];
  if (holder.health <= 0 || holder.health >= holder.maxHealth * 0.25) return [];
  host.avatarOfTimeUsed = true;
  host.avatarOfTimeTurns = applyBeneficialEffectBonuses(holder, holderRole, 3);
  if (holderRole === "player") {
    for (const key of Object.keys(holder.combat.cooldowns)) holder.combat.cooldowns[key] = 0;
  }
  return [`Avatar of Time awakens — for 3 rounds, every clock in the world bends to yours.`];
}

// Regrowth: a flat post-combat heal, whether combat ended by winning or by
// fleeing successfully — presence-only (hasEffect), so multiple copies
// don't stack per the effect's own description. regrowthHealPct (data/
// sets.js) resolves which sets raise it from 5% to 10%. Vaeloris's 6pc
// (Forest Guardian) queues a Defense charge for the player's NEXT fight,
// since Regrowth only ever fires after combat has already ended.
function applyRegrowth(state) {
  return runReactionHook("fight.end", state, "player", { state, holder: state, role: "player" });
}

// Vanguard Momentum (Contract Hunter 6pc): migrated (task 40, 24 Nov) --
// see modifiers.js's own set:Contract Hunter:6/vanguardMomentumGrant,
// dispatched via the same applyAndReact.onKillLate hook Passing Whisper
// already uses (resolveKill's own late dispatch, above).

// Passing Whisper (2e-2, 23 Nov): moved onto applyAndReact.onKillLate
// (js/data/modifiers.js, passingWhisperOnKill) -- see resolveKill's own
// late dispatch, above.

// Soul Ledger (Divine Regalia — Coin of the Ferryman): a permanent,
// uncapped, whole-game kill counter (not reset by rest or a new fight,
// unlike Vanguard Momentum/Passing Whisper above). Every 100th kill offers
// a one-time permanent +1 Health/Magic/Defense choice — see cmdChoose in
// engine/parser.js for the "choose health/magic/defense" resolution.
// M1 close-out (30 Nov): moved off its own direct applySoulLedger(state,
// creature) call onto the registry (effect:soul_ledger, modifiers.js),
// same position -- see that entry's own note.

// Archive Eternal (2e-2, 23 Nov): moved onto applyAndReact.onKill
// (js/data/modifiers.js, archiveEternalOnKill) -- see resolveKill's own
// early dispatch, above. BESTIARY creatures use their stable bestiary
// key (state.combat.creatureId) as the species identifier;
// dynamically-generated creatures (enemy mages, whose own id/name is
// randomized per instance) are bucketed by element instead -- the
// closest thing they have to a repeatable "type" -- so this can't be
// farmed infinitely by just fighting more enemy mages.

// Death line per damage type — keyed by state.combat.lastDamageType, set at
// every site that reduces combat.hp (burn/bleed DOTs, Mirror Soul's
// reflected spell, Riposte, the basic Attack, Decoy/Ambush/Disarm, and
// useElementAbility's casts). Falls back to the generic "falls" line for
// an untracked/missing type (e.g. resolveEnemyAttackOnPlayer's non-mage
// branch never sets it, since the ENEMY hitting itself isn't a kill path).
const DEATH_FLAVOR_BY_DAMAGE_TYPE = {
  physical: (name) => `${name} falls, its wounds finally too much to survive.`,
  bleed: (name) => `${name} finally bleeds out.`,
  fire: (name) => `${name} collapses, still smoldering.`,
  water: (name) => `${name} goes still, waterlogged and broken.`,
  earth: (name) => `${name} falls, crushed by stone.`,
  lightning: (name) => `${name} collapses, still twitching from the current.`,
  acid: (name) => `${name} dissolves where it falls.`,
  force: (name) => `${name} is thrown backward and doesn't rise again.`,
  transportation: (name) => `${name} doesn't fully reappear before it stops moving.`,
  air: (name) => `${name} crumples as the gust passes through it.`,
};

function deathFlavorLine(creature, damageType) {
  const name = withThe(creature.name, true);
  const flavor = DEATH_FLAVOR_BY_DAMAGE_TYPE[damageType];
  return flavor ? flavor(name) : `${name} falls.`;
}

// Engine Build List Tier 2 item 8 (23 Dec): "an enemy has died this
// fight" condition -- a named, reusable wrapper around the existing
// enemyDiedThisFight flag (Summons and traps spec v0.2, 22 Dec;
// already set unconditionally by resolveKill below) so a future
// registry entry's own `when` clause can call this instead of reaching
// into state.combat.enemyDiedThisFight by hand.
function enemyDiedThisFight(state) {
  return !!(state.combat && state.combat.enemyDiedThisFight);
}

// Shared victory handling — gold, loot, XP, job progress, ending combat.
function resolveKill(state, creature) {
  // Summons and traps spec v0.2 (22 Dec), §1.7/§1.4: "an enemy has died
  // this fight" (Raise Sul-Keth, Spreading Sickness) -- set here,
  // unconditionally, regardless of who or what landed the killing blow
  // (player, a real ally, or a summon), since resolveKill is the one
  // function every one of those paths already funnels through. This is
  // deliberately the ONLY new kill-attribution state added by this
  // step: "when you kill" (Predator's Way, Breaking Point) has no
  // tracking mechanism anywhere in this engine yet, for ANY actor, not
  // just summons -- "a summon's kill doesn't count toward it" is
  // already true today, vacuously, with nothing to build. Threading a
  // real killer-identity check through resolveKill's own ~20 call
  // sites belongs to whichever future step actually builds Predator's
  // Way/Breaking Point, not this one.
  if (state.combat) state.combat.enemyDiedThisFight = true;
  // Engine Build List Tier 2 item 8 (23 Dec): the "onKill" registry
  // hook, dispatched right alongside enemyDiedThisFight above, for the
  // exact same reason and from the exact same single funnel point --
  // "an enemy died," not "you specifically killed it" (see this
  // function's own comment just above for why killer-attribution stays
  // unbuilt). Was a true no-op (return value discarded) until Plague
  // Doctor's Spreading Sickness (24 Dec) became its first real
  // registrant with an actual output line -- captured into
  // onKillHookResults here (before `out` even exists, a few lines down)
  // and spliced into `out` right after it's declared, so a future
  // second registrant's own line lands in the same place.
  const onKillHookResults = runHook("onKill", state, "player", { state, holder: state, role: "player", enemy: creature });
  // The enemy that died is always whichever one is currently "active" —
  // every call site either has it as the caller's own target already, or
  // (beginTurn's DOT tick, for a non-active pack member) explicitly points
  // activeIndex at it first. Captured now, before anything below could
  // move it.
  const diedIndex = state.combat.activeIndex;
  // Summons and traps spec v0.2 (22 Dec), §1.7: "each enemy that dies
  // this fight leaves a corpse record: its id, its position at death,
  // and whether it's been used." Recorded here, right alongside
  // enemyDiedThisFight above, using the SAME diedIndex this function
  // already captures for every other purpose below.
  recordCorpse(state, creature, state.combat.enemies[diedIndex].position);
  // Hunt/Track bounties (engine/jobs.js's checkJobProgressOnKill): which
  // job (if any) this combat instance is the tracked encounter for —
  // captured now, before the end-of-fight cleanup further down can null
  // state.combat out from under it.
  const huntJobId = state.combat && state.combat.huntJobId;
  const out = [`${deathFlavorLine(creature, state.combat && activeEnemySlot(state.combat).lastDamageType)} ${creature.combatNotes || ""}`.trim()];
  for (const { result } of onKillHookResults) {
    if (typeof result === "string") out.push(result);
    else if (Array.isArray(result)) out.push(...result);
  }
  // Summoned enemies (summonSourceKey set — resolveEnemySummon) are
  // reward-ineligible: no gold, no loot. Stated as an already-agreed rule
  // in the Criminal Underworld equipment codex (Gate 5B.8) for its own
  // H22/H23 summons, but applied uniformly here since nothing previously
  // enforced it — every existing summoner ability (Burrow Call, Nest Call,
  // Brood Call, Grave Bloom/Corrupted Grove) was paying out normally.
  const isSummoned = !!state.combat.enemies[diedIndex].summonSourceKey;
  // isMercenary retired — no Origin under the Race/Class/Origin system
  // maps to the old Mercenary background's bounty bonus. Revisit if a
  // future Origin should carry it forward.
  const bounty = 1;
  let goldFound = 0;
  let loot = null;
  if (!isSummoned) {
    // Scales off the creature's own encounter level (falling back to the
    // player's level for quest/job-tied creatures that skip the level roll
    // — see startCombat) and its Danger Class multiplier, replacing the old
    // flat tier-based formula.
    const rewardLevel = creature.level || state.level;
    goldFound = Math.round(randInt(1, 4) * Math.ceil(rewardLevel / 5) * dangerClassMultiplier(creature.dangerClass) * bounty * (creature.rewardMult || 1));
    state.gold += goldFound;
    out.push(`You find ${goldFound} gold on/near the creature.`);
    loot = rollCreatureLoot(state, creature);
    if (loot) {
      // Loot Reachability Fixes v2.1: a `dropsAllWorn` creature (Dregnar
      // Ashvein) hands rollCreatureLoot back its whole worn-gear array,
      // guaranteed, instead of the usual single item name — everything
      // below (and trackDungeonKillRewards/dungeon.js's run tally) takes
      // either shape uniformly.
      const lootItems = Array.isArray(loot) ? loot : [loot];
      for (const item of lootItems) state.inventory.push(item);
      out.push(
        lootItems.length > 1
          ? `It was carrying: ${lootItems.map((i) => formatItemLine(i)).join(", ")}.`
          : `It was also carrying ${formatItemLine(lootItems[0])}.`
      );
    }
  }
  // Dungeon Delve (engine/dungeon.js): every kill's own gold/loot counts
  // toward this run's total, not just whichever kill happens to end the
  // fight — a no-op outside an active dungeon (and, now, for a
  // reward-ineligible summon, since goldFound/loot are 0/null above).
  trackDungeonKillRewards(state, goldFound, loot);
  // Blood Debt / Blessing of Valor (Crimson Vanguard 2pc) / Keeper of
  // History (Eternal Hour 4pc) / Archive Eternal / Battle Scholar /
  // Living Legacy / Victor's Momentum (2e-2, 23 Nov): dispatched via
  // applyAndReact.onKill, same order as today's own back-to-back inline
  // chain -- see those entries (js/data/modifiers.js) for the exact
  // gating/formula each one preserves. Blessing of Valor's own gate
  // reads combat.player.actionCounter, which is why this must run
  // BEFORE state.combat is nulled below, same as today.
  out.push(...runReactionHook("applyAndReact.onKill", state, "player", { state, holder: state, role: "player", creature }));
  // Bug fix (31 Dec 2026), Bug 30: Vanguard Momentum (Contract Hunter 6pc)
  // and Passing Whisper, both on applyAndReact.onKillLate, used to be
  // dispatched much further down (after the survivor check below, which
  // nulls state.combat outright on the fight's LAST kill). Vanguard
  // Momentum's own behavior (modifiers.js's vanguardMomentumGrant) writes
  // its stack through modifierStateHost(holder, "player"), which reads
  // combat.player when holder.combat exists but silently falls back to
  // the bare state object itself when it doesn't -- so a kill that ended
  // the fight wrote its stack onto state.vanguardMomentumStacks instead
  // of state.combat.player.vanguardMomentumStacks: never read by
  // computeEffectivePlayerAtk (so it never added Attack), and never
  // cleared by a fresh startCombat the way combat.player always is (so
  // the stray field just sat on state, inert, into the next fight).
  // Moved up here, same as applyAndReact.onKill just above and for the
  // same reason -- state.combat.player is always still the right object
  // this early, whether or not this kill is about to end the fight.
  out.push(...runReactionHook("applyAndReact.onKillLate", state, "player", { state, holder: state, role: "player", creature }));
  // Only end the whole encounter once no roster member is left standing —
  // a pack fight continues with whoever's left. Archive Eternal above
  // still needed activeIndex pointing at the creature that just died (it
  // reads combat.dynamicCreature), so this is deliberately the last thing
  // that happens before the roster bookkeeping.
  state.combat.enemies[diedIndex].alive = false;
  const survivorIndex = state.combat.enemies.findIndex((e) => e.alive);
  if (survivorIndex === -1) {
    // The Grand Ovum (engine/arena.js): read while state.combat still
    // exists, same reasoning as Blessing of Valor/Keeper of History above
    // — a won arena match's reputation/streak/prize payout on top of the
    // ordinary gold/XP/loot this kill already produced. A won Tournament
    // round chains straight into the next round's startArenaFight from
    // inside concludeArenaFightWon, replacing state.combat with a fresh
    // fight rather than leaving it null — only null out the ORIGINAL
    // combat object, so that replacement survives.
    const combatBeforeConclusion = state.combat;
    // Summons and traps spec v0.2 (22 Dec), §1.6: "the fight ends -- all
    // summons removed." Cleared here, before a won Tournament round (if
    // any) replaces state.combat with its next fight below, so the new
    // fight never inherits the old one's summons.
    clearAllSummons(state);
    if (state.combat.isArenaFight) out.push(...concludeArenaFightWon(state));
    // Thalvora ambush (engine/arena.js, Hadrian's alternate recruitment
    // path) — the same "last enemy of five falls" moment as any other
    // fight, just with its own recruitment-offer follow-up.
    if (state.combat.isHadrianAmbush) out.push(...concludeHadrianAmbush(state));
    // Hadrian's Personal Quest finale (engine/hadrianquest.js) — the
    // Bruised Mage and Astra Sa'Lahru's Revenant fall together as one
    // encounter's last-enemy-standing moment.
    if (state.combat.isHadrianQuestFinale) out.push(...concludeHadrianQuestFinale(state));
    if (state.combat === combatBeforeConclusion) state.combat = null;
    // Allies carrying a downed player (resolvePlayerDefeatOrDowned) to an
    // actual win: revive at a flat 25% max Health (owner's explicit
    // figure — not 1 Health, not a full heal) and clear the flag, same
    // "last thing before this fight's own bookkeeping wraps up" spot the
    // other on-kill effects above use.
    if (state.playerDowned) {
      state.playerDowned = false;
      state.health = Math.ceil(state.maxHealth * 0.25);
      out.push(`You come to as the last of them falls — your allies carried this one. Bruised and unsteady, but back on your feet at ${state.health} Health.`);
    }
    // Injury System v0.2 §4: a won fight is a survived fight (D11) —
    // every down banked this fight (combatBeforeConclusion.downs, read
    // now since state.combat is already null above) becomes a real
    // injury, win or no-revive-needed alike (this runs whether or not the
    // playerDowned branch just above fired — a player who went down and
    // got RALLIED back up earlier in this same fight still banked that
    // down, even though they're not still down at the moment of victory).
    out.push(...applyInjuriesFromDowns(state, state, combatBeforeConclusion.downs));
    // Phase 4 4a §1: "Win or successful flee: fading allies survive" —
    // the party carries them out at 1 HP with their own injuries plus
    // one more for having fallen (P4-5). Same timing as the player's own
    // applyInjuriesFromDowns call just above (state.combat already null,
    // but this only ever reads/writes state.party).
    out.push(...resolveFadingAlliesAtFightEnd(state));
    // The fight is genuinely over (last enemy down) — charge its time
    // cost once here, not per-kill within a pack.
    out.push(...advanceTime(state, randInt(10, 30), "combat"));
    // Bug fix (31 Dec 2026): Regrowth's own description is "after combat
    // ends," but this used to sit in the shared tail below, which runs
    // on EVERY kill inside resolveKill -- including the `else` branch
    // just above, taken whenever a pack still has survivors. That healed
    // the player after each individual kill in a multi-enemy fight, not
    // once when the whole fight actually ended. Moved into this branch,
    // the one genuinely reached only when the last enemy falls.
    out.push(...applyRegrowth(state));
  } else {
    state.combat.activeIndex = survivorIndex;
    const remaining = state.combat.enemies.filter((e) => e.alive).length;
    out.push(`${remaining} more ${remaining === 1 ? "enemy stands" : "enemies stand"} against you.`);
  }
  // Every pure side-effect fragment that used to be hardwired inline here
  // (Kessa's quest-ready flag, Swift Passage — neither ever produced a
  // printed line; Battle Scholar/Living Legacy/Victor's Momentum moved
  // on to applyAndReact.onKill above, 2e-2) now lives as an
  // "enemy.killed" listener instead.
  Events.emit("enemy.killed", { creature, state });
  state.recomputeStats(true);
  out.push(...runHookEntry("effect:soul_ledger", state, "player", { state, holder: state, role: "player", creature }));
  // Reward-ineligible summons (isSummoned, above) skip XP too — "no
  // rewards from the summon" means gold, loot, AND XP.
  if (!isSummoned) out.push(...state.gainXp(xpFromKill(state, creature)));
  out.push(...checkJobProgressOnKill(state, creature, huntJobId));
  // Dungeon Delve (engine/dungeon.js): only clears the room once the
  // whole encounter is over (state.combat null here means no survivors
  // left — same moment checkJobProgressOnKill above keys off), not on
  // an earlier kill within a pack fight.
  checkDungeonRoomClearOnKill(state);
  return out;
}

// "enemy.killed" listeners — every one of these used to be a hardwired,
// line-free fragment inline in resolveKill above. Split into separate
// listeners (rather than one handler doing all five) so each stays as
// easy to find/reason about as it was as its own commented block.

// Unique creatures: parser.js's travel/explore spawn pools already skip any
// unique whose "defeated_<bestiaryKey>" flag is set — but nothing ever set
// it, so every unique boss respawned forever and that filter was dead code.
// (bestiaryKey is only stamped on BESTIARY-built fights, so the arena's
// inline Champion — also spawnRarity "unique" — is correctly skipped.)
// Loot Reachability Fixes v2.1: also set for any `dropsAllWorn` creature
// (Dregnar Ashvein, special with no spawnRarity of his own) — otherwise
// his guaranteed full-kit drop would be farmable the moment something
// actually starts his fight (nothing does yet).
Events.on("enemy.killed", ({ creature, state }) => {
  if (creature && (creature.spawnRarity === "unique" || creature.dropsAllWorn) && creature.bestiaryKey) {
    state.flags["defeated_" + creature.bestiaryKey] = true;
  }
});

Events.on("enemy.killed", ({ state }) => {
  // Kessa's recruitment quest (parser.js's maybeTalkToKessa): "clear one
  // real fight" just means winning any combat encounter after she's made
  // the offer — a light, tutorial-weight bar, not a specific bounty.
  if (state.flags.kessaQuestOffered && !state.flags.kessaQuestReady) {
    state.flags.kessaQuestReady = true;
  }
});
// Battle Scholar / Living Legacy / Victor's Momentum (2e-2, 23 Nov):
// moved onto applyAndReact.onKill (js/data/modifiers.js) -- see
// resolveKill's own early dispatch, above.
Events.on("enemy.killed", ({ state: holder }) => {
  const state = holder;
  // Swift Passage (Divine Regalia — Windstep Boots): defeating an enemy
  // queues a charge that grants the next Ability or Tactic used a free
  // cooldown — since a kill always ends this engine's single-enemy fight,
  // that "next" use only ever happens in the PLAYER's next fight, the same
  // "queue a charge for the next fight" pattern Forest Guardian (Vaeloris
  // 6pc) already established (see startCombat, where the charge is
  // transferred onto the fresh combat object).
  // M2 close-out (30 Nov): param renamed state -> holder (destructured
  // as `{ state: holder }`), `const state = holder` alias.
  if (hasModifier(holder, "player", "effect:swift_passage")) {
    state.flags.swiftPassageCharge = true;
  }
});



// The player's own round when downed (resolvePlayerDefeatOrDowned) — no
// player action at all, just the same beginTurn/resolveKill bookkeeping
// every other action function runs, then the FULL initiative order for
// allies and enemies: resolveSpeedInitiative followed immediately by
// resolveRemainingInitiativeActions, with no player action resolved in
// between. resolveRemainingInitiativeActions already explicitly skips
// `entry.kind === "player"` entries, so together these two calls cover
// every ally and enemy slot exactly once — the same guarantee any other
// action function gets, just without a player turn splitting them.
// Dispatched from parser.js's handleInput in place of whatever combat
// verb was actually typed, for as long as state.playerDowned is true.
function resolveDownedRound(state) {
  if (!state.combat) return ["There's nothing here to fight."];
  let creature = getCombatCreature(state);
  const out = [`You can only watch — the fight isn't yours to finish anymore.`];
  out.push(...beginTurn(state));
  if (!state.combat) return out;
  if (activeEnemySlot(state.combat).hp <= 0) {
    out.push(...resolveKill(state, creature));
    if (!state.combat) return out;
  }
  // Bug fix (31 Dec 2026), same as playerAttack's own identical fix
  // (pipeline.js): beginTurn's own burn/bleed tick can kill the active
  // enemy and move state.combat.activeIndex on without tripping the
  // hp<=0 check above.
  creature = getCombatCreature(state);
  out.push(...resolveSpeedInitiative(state, creature));
  if (!state.combat) return out;
  // Same resync, same reason: resolveSpeedInitiative just above can
  // itself kill the active enemy and move state.combat.activeIndex on.
  creature = getCombatCreature(state);
  const retaliation = resolveRemainingInitiativeActions(state, creature, 2, 0);
  out.push(...retaliation.lines);
  return out;
}

// Wildcasting's Exhaustion (24 Dec, Tier 2 item 6's own header):
// mirrors resolveDownedRound's exact shape just above (beginTurn, a
// kill-check, resolveSpeedInitiative, the standard retaliation tail)
// for a single CONSUMED "lose your next action" effect instead of an
// ongoing state -- parser.js's own check clears mustSkipNextAction
// before calling this, the same way its playerDowned check never
// re-enters resolveDownedRound mid-resolution. flavorLine is the
// caller's own line (Exhaustion's wording differs from being downed);
// a future Juggernaut Bull Rush reuses this same function with its own.
function resolveSkippedPlayerAction(state, flavorLine) {
  if (!state.combat) return [flavorLine];
  let creature = getCombatCreature(state);
  const out = [flavorLine];
  out.push(...beginTurn(state));
  if (!state.combat) return out;
  if (activeEnemySlot(state.combat).hp <= 0) {
    out.push(...resolveKill(state, creature));
    if (!state.combat) return out;
  }
  // Bug fix (31 Dec 2026), same as resolveDownedRound's own identical
  // fix just above: beginTurn's own burn/bleed tick can kill the active
  // enemy and move state.combat.activeIndex on without tripping the
  // hp<=0 check above.
  creature = getCombatCreature(state);
  out.push(...resolveSpeedInitiative(state, creature));
  if (!state.combat) return out;
  // Same resync, same reason: resolveSpeedInitiative just above can
  // itself kill the active enemy and move state.combat.activeIndex on.
  creature = getCombatCreature(state);
  const retaliation = resolveRemainingInitiativeActions(state, creature, 2, 0);
  out.push(...retaliation.lines);
  return out;
}

// Slipstream's Fleetfoot Escape (24 Dec): "+20/35% chance to flee a
// fight" -- additive into attemptFlee's own already-clamped chance
// formula, same slot state.stealthMod already occupies there (a
// SEPARATE field, not a write into stealthMod itself, since that's a
// persistent per-class base stat set once at character creation --
// classes.js's own cls.stealthMod -- not something a tree rank should
// permanently mutate). "attemptFlee already makes escaping Bosses/
// World Bosses harder; that stays" -- this term is additive alongside
// dangerPenalty, same as stealthMod, so it doesn't touch that logic.
function fleeChanceBonus(state) {
  const rank = state.learnedNodes.fleetfoot_escape || 0;
  if (!rank) return 0;
  return [0.20, 0.35][Math.min(rank, 2) - 1];
}
function attemptFlee(state) {
  if (!state.combat) return ["There's nothing to flee from."];
  // Formation/Ambush spec v0.2, step 6: "No fleeing during a surprise
  // round." Only meaningful for the party's own surprise round (an
  // enemy-ambush surprise round resolves synchronously in startCombat,
  // before the player ever gets a turn to try fleeing from) --
  // unreachable in live play today (ambush.detectChance is always 0),
  // same as partySurpriseRoundPending's other two call sites.
  if (state.combat.partySurpriseRoundPending) return ["You're already in the middle of springing this ambush — there's no fleeing a fight you started."];
  // Kar'Mhal's Rite's Oath of Conviction (23 Dec): "fleeing becomes
  // impossible" for the rest of THIS fight, once sworn -- a per-fight
  // flag the player opts into (the doc's own note: Systems' "fleeing
  // is always possible" default still holds until the player chooses
  // this), checked ahead of every other flee gate.
  if (state.combat.player.oathOfConvictionSworn) return ["You swore the Oath of Conviction — there is no fleeing this fight now."];
  let creature = getCombatCreature(state);

  // Replaces the old flat tier-based penalty: harder to escape something
  // above your own level, and harder still against a Boss/World Boss,
  // regardless of level — clamped so neither factor alone can make
  // fleeing a certain success or a certain failure.
  const levelGap = (creature.level || state.level) - state.level;
  const dangerPenalty = (dangerClassMultiplier(creature.dangerClass) - 1) * 0.1;
  const chance = Math.max(0.05, Math.min(0.9, 0.6 - levelGap * 0.03 - dangerPenalty + (state.stealthMod || 0) + fleeChanceBonus(state)));
  if (Math.random() < chance) {
    // Thalvora ambush (engine/arena.js): fleeing this specific fight
    // costs Hadrian his life, permanently, per Section 6's failure
    // condition — checked and reported BEFORE state.combat is nulled.
    const ambushLoss = state.combat.isHadrianAmbush ? markHadrianLostInAmbush(state) : [];
    // Injury System v0.2 §4: a successful flee is a survived fight too
    // (D11, spec's own wording: "victory, or a successful flee by the
    // party") — read combat.downs before nulling state.combat below.
    const injuryLines = applyInjuriesFromDowns(state, state, state.combat.downs);
    // Phase 4 4a §1: a successful flee survives fading allies too.
    const fadingLines = resolveFadingAlliesAtFightEnd(state);
    // Summons and traps spec v0.2 (22 Dec), §1.6: "the fight ends -- all
    // summons removed."
    clearAllSummons(state);
    state.combat = null;
    return [`You break away from ${withThe(creature.name, false)} and put distance between you.`, ...ambushLoss, ...injuryLines, ...fadingLines, ...applyRegrowth(state), ...advanceTime(state, randInt(10, 30), "combat")];
  }

  const out = beginTurn(state);
  // beginTurn can itself end the fight now — a burn/bleed tick on a
  // non-active pack member can finish it off (and, if it was the last one
  // standing, the whole encounter) before the player's own action runs.
  if (!state.combat) return out;
  state.combat.turnTaken = true;
  if (activeEnemySlot(state.combat).hp <= 0) {
    out.push(...resolveKill(state, creature));
    if (!state.combat || state.health <= 0) return out;
    creature = getCombatCreature(state);
  }
  // Flee isn't part of the Speed-ordered initiative split (it's always
  // just one swing from the current active enemy, win or lose — see
  // below), but allies still act every round regardless, same as any
  // other action — just unconditionally here rather than slotted by
  // their own Speed, since there's no "the player's own action" moment
  // in a failed flee for an initiative order to be built around.
  // Bug fix (31 Dec 2026), Bug 20: standingAllies, not aliveAllies --
  // same distinction buildInitiativeOrder's own comment spells out
  // ("[a fading ally] doesn't act. It's skipped in initiative, like a
  // dead ally is today.") for the normal round loop. aliveAllies also
  // includes a fading ally (alive, just fading), so a failed flee was
  // handing a fading companion/mercenary a real action every time --
  // they can't act once down, same as the normal turn order already
  // enforces.
  for (const ally of standingAllies(state)) {
    if (!state.combat || !aliveEnemies(state).length) break;
    out.push(...resolveOneAllyAction(state, ally));
  }
  if (!state.combat || state.health <= 0) return out;
  creature = getCombatCreature(state);

  const combat = state.combat;
  // A failed flee still only ever gives the current active enemy one
  // swing (this has never looped the whole pack), but that swing can now
  // land on an ally instead of the player — the same split
  // pickEnemyAttackTarget uses everywhere else, rather than the full
  // player-mitigation pipeline below (which is all player-only gear
  // effects with no bearing on an ally).
  const fleeTarget = pickEnemyAttackTarget(state, enemyAttackDelivery(creature, null), creature);
  if (fleeTarget.kind === "ally") {
    const result = resolveEnemyAttackOnAlly(state, creature, fleeTarget.ally);
    out.push(`You fail to get clear —`, ...result.lines);
    const tl = tacticsLine(state);
    if (tl) out.push(tl);
    return out;
  }
  // v0.11: shared ratio mitigation — see mitigate().
  const fleeAtk = effectiveEnemyAtk(state, creature);
  let edmg = creature.atk === 0 ? 0 : Math.max(1, Math.round(mitigate(randInt(Math.max(1, fleeAtk - 1), fleeAtk + 1), effectivePlayerDef(state))));
  // 2g: dispatches through the registry's own always:stonewarden_first_hit
  // entry (modifiers.js, firstHitTakenRatio) instead of a raw hasSetTier
  // check -- same flag (combat.player.firstHitTakenUsed), same ratio
  // (0.75 if Stonewarden:6 worn, else a no-op 1), same single rounding
  // step. Consuming the flag here first means mitigateAndApplyHitOnPlayer's
  // own later dispatch of the SAME entry (below) sees it already used and
  // skips, exactly as today -- firstHitTakenRatio's own `ctx.edmg <= 0 ||
  // host.firstHitTakenUsed` guard already matches this outer condition.
  if (edmg > 0 && !combat.player.firstHitTakenUsed) {
    const ratio = runHookEntryValue("always:stonewarden_first_hit", state, "player", { state, holder: state, role: "player", edmg });
    if (typeof ratio === "number") edmg = Math.round(edmg * ratio);
  }
  const fleeHit = mitigateAndApplyHitOnPlayer(state, edmg, "physical", enemyAttackDelivery(creature, null), "physical"); // Skrel (23 Dec): the flee free-hit is always physical (playerLastHitType below confirms, unconditionally, same as every other flee-hit call)
  edmg = fleeHit.edmg;
  const absorbLines = fleeHit.absorbLines;
  if (edmg > 0) combat.player.playerLastHitType = "physical"; // Injury System v0.2
  out.push(`You fail to get clear. ${withThe(creature.name, true)} catches you for ${edmg} damage as you turn.`, ...absorbLines);
  if (state.health <= 0) {
    const defeatMsg = resolvePlayerDefeatOrDowned(state);
    if (defeatMsg) out.push(defeatMsg);
  } else {
    out.push(...lowHealthTriggerChecks(state));
  }
  const tl = tacticsLine(state);
  if (tl) out.push(tl);
  return out;
}

// ---- Fighter tactics (non-mage only — mages use useElementAbility) ----

// Tactical Memory: once per fight, the first tactic-cooldown assignment
// that rolls successfully (tacticalMemoryChance — 20% base, 50% with
// Examiner 6pc/First Kingdom 4pc — re-rolled on each qualifying use until
// one hits) gets cut by 1 turn (minimum 1). Shared by Feint, Decoy, and
// Disarm — Ambush has no cooldown to shorten.
// Tactical Memory: migrated (2e-3, 25 Nov) -- see modifiers.js's own
// effect:tactical_memory/tacticalMemoryFire. Same name/signature/call
// sites as before this task; only the internal presence+flag+roll moved
// into the registry (dispatched via runHookEntryValue, which returns
// `undefined` when the effect isn't active at all -- the `|| {cooldown,
// fired:false}` fallback reproduces today's own default exactly).
function applyTacticalMemory(state, cooldown) {
  const result = runHookEntryValue("effect:tactical_memory", state, "player", { state, holder: state, role: "player", cooldown });
  return result || { cooldown, fired: false };
}

// Perfect Timing: migrated (2e-3, 25 Nov) -- see modifiers.js's own
// effect:perfect_timing/perfectTimingFire. Same name/signature/call
// sites as before this task. Takes priority over First Kingdom/Master
// Strategist's flat reduction and Tactical Memory's probabilistic one
// (both moot once the cooldown is already 0) -- today's own exact
// position in each caller's if/else-if chain, unchanged.
function applyPerfectTiming(state) {
  return runHookEntryValue("effect:perfect_timing", state, "player", { state, holder: state, role: "player" }) === true;
}

// First Kingdom's 6pc set bonus and Master Strategist (Mythic) are both a
// flat, unconditional -1 to every tactic's cooldown, applied before
// Tactical Memory's probabilistic reduction (both can apply to the same
// cast) — every call site checks either source before calling this.
function applyFirstKingdomCooldown(cooldown) {
  return Math.max(1, cooldown - 1);
}

// Feinting Edge: Items gear-fix (24 Dec, Items Design & Audit Lead doc,
// approved 17 Dec). Used to be a flat Feint-only override to a 1-round
// cooldown (useFeint, combat.js, deleted under Tier 1 item 1); now a
// generic "the first time you use EACH ability in a fight, its cooldown
// starts 1 turn shorter (minimum 1)" -- one discount per distinct
// ability key per fight, tracked in feintingEdgeUsed, applied at every
// real player cooldown-setting site (resolver.js's generic kit path,
// useTreeUtilityAbility -- which Apothecary's own tree actives already
// dispatch through, same as every other class's, useElementAbility)
// via this one shared helper rather than three duplicated checks. A cooldown
// of 0 (already free from some other source) is left alone -- nothing
// to shorten, and marking the key used here would waste this fight's
// one-time discount on a cast that didn't need it.
function applyFeintingEdgeDiscount(state, abilityKey, cooldown) {
  if (cooldown <= 0 || !hasModifier(state, "player", "effect:feinting_edge")) return cooldown;
  if (!state.combat.player.feintingEdgeUsed) state.combat.player.feintingEdgeUsed = [];
  if (state.combat.player.feintingEdgeUsed.includes(abilityKey)) return cooldown;
  state.combat.player.feintingEdgeUsed.push(abilityKey);
  return Math.max(1, cooldown - 1);
}

// Patient Aim: Items gear-fix (24 Dec). Primes combat.player.
// patientAimPrimed, consumed by modifiers.js's own effect:patient_aim/
// patientAimConsumeOnOutgoing on the player's next outgoing damage
// calc. A plain field write, not a registry dispatch -- Tyler's own
// ruling (24 Dec) is that Patient Aim (like Perfect Memory) still
// counts on a free action, unlike Brace/Legion6's appliesBraceDefense
// tag dispatch, which deliberately does not fire for one (no enemy
// turn happens that round to defend against) -- see modifiers.js's own
// effect:patient_aim note for why that forces priming to live outside
// the appliesBraceDefense dispatch entirely. Called at every real
// non-damaging dispatch point, free actions and waived-cost casts
// included: useTreeUtilityAbility (all three of its branches --
// Apothecary's own tree actives already dispatch through here, same
// as every other class's), useElementAbility's Earth branch.
function applyPatientAimPriming(state) {
  if (hasModifier(state, "player", "effect:patient_aim")) state.combat.player.patientAimPrimed = true;
}

// Items gear-fix (24 Dec): dispatches exactly Brace + Legion:6 + Siege
// Corps:6 by key (runHookEntry), NOT the full applyAndReact.onActionUsed
// hook-wide fan-out (runOnActionUsed) -- that hook is shared by several
// OTHER entries that don't gate on actionTags at all (Perfect Memory,
// Wanderer's Reward, Endless Study, Ever Forward), so a bare
// {actionTags:["appliesBraceDefense"]} ctx with no real actionKey would
// double-fire them. Confirmed directly (this fix's own new test suite):
// Earth's own pre-existing dispatch (useElementAbility, pipeline.js)
// already had this exact latent bug, independent of this task --
// re-pointed at this same safe helper below, since Perfect Memory is
// one of the 5 effects this fix is about and the bug directly
// undermines its own "+1 Magic per distinct action, capped at +8"
// correctness (the cap still holds, just reached twice as fast as
// intended on every Earth cast). Flagged to Tyler in this fix's own
// report rather than silently folded in, since it's outside the gear-
// fix doc's literal 5-effect list. Stonewarden:4 needs no separate call
// here: it's a Rule 1 "upgrade" of Brace's own value, already resolved
// inside braceGrant's own behavior via resolveUpgradedValue.
function applyBraceDefenseEffects(state) {
  const ctx = { holder: state, role: "player", actionTags: ["appliesBraceDefense"] };
  return [
    ...runHookEntry("effect:brace", state, "player", ctx),
    ...runHookEntry("set:Legion:6", state, "player", ctx),
    ...runHookEntry("set:Siege Corps:6", state, "player", ctx),
  ];
}

// Bulwark's Challenge/Hold Fast (23 Dec): a generic resolver for a
// tree-granted active that has no roll and no enemy target -- a taunt
// or a self+party timed damage-reduction buff -- dispatched purely off
// the node's own declared ability.taunt/ability.partyBuff shape, never
// by node id, the same "read the declared fields" discipline every
// other player-action resolver in this file already follows. A
// roll-based tree active (Shield Slam) never reaches this function --
// it goes through usePlayerAction/getActionDef instead (js/engine/
// resolver.js, js/data/actions.js), which already handles "roll
// against an enemy" generically.
// Counterspell (23 Dec): "5-round cooldown at rank 1 / 4-round at rank
// 2" -- the ability's own BASE cooldown scales with its own rank, same
// generic cooldownByRank convention resolver.js's usePlayerAction
// already established for a roll-based action, ported here for a
// utility one. Falls back to the flat ability.cooldown for every
// pre-existing utility active (none of which declare cooldownByRank).
function resolveTreeUtilityAbilityCooldown(state, node, nodeId) {
  if (!node.ability.cooldownByRank) return node.ability.cooldown;
  const rank = (state.learnedNodes && state.learnedNodes[nodeId]) || 1;
  let cd = node.ability.cooldownByRank[Math.min(rank, node.ability.cooldownByRank.length) - 1];
  // Kabal Inquisitor's Quickened Counter (24 Dec): "Counterspell's
  // cooldown is 1 round shorter" -- a flat cross-node reduction on top
  // of Counterspell's own per-rank cooldownByRank, the one case of
  // "another node shortens THIS node's cooldown" so far; kept inline
  // rather than a new generic field since nothing else needs this shape.
  if (nodeId === "counterspell" && state.learnedNodes && state.learnedNodes.quickened_counter) cd = Math.max(1, cd - 1);
  return cd;
}
function useTreeUtilityAbility(holder, nodeId, targetArg) {
  const state = holder;
  const node = findAnyClassTreeNode(nodeId);
  if (!node || !node.ability || (!node.ability.taunt && !node.ability.partyBuff && !node.ability.selfTimedField && !node.ability.freeAction && !node.ability.oncePerFight && !node.ability.selfHealthCostThenNextAttackBuff && !node.ability.selfHarmChanceThenNextAttackBuff && !node.ability.nextAttackBuff && !node.ability.oathOfConviction && !node.ability.healFriendly && !node.ability.cleanseFriendly && !node.ability.buffFriendly && !node.ability.tempHealthFriendly && !node.ability.tempHealthParty && !node.ability.elementalWardFriendly && !node.ability.dispelEnemy && !node.ability.counterspellArm && !node.ability.changesRow && !node.ability.nextIncomingAttackAccDebuffByRank && !node.ability.purloinEnemy && !node.ability.inflictOnEnemy && !node.ability.inflictOnEnemyRow && !node.ability.raiseSkeletonFromCorpse && !node.ability.raiseSkeletonsFromAllCorpses && !node.ability.titansStride && !node.ability.entersConcealed && !node.ability.huntersMark && !node.ability.coordinatedStrike && !node.ability.runThemDown && !node.ability.recollectsLastElementalAbility && !node.ability.recollectsLastThreeElementalAbilities && !node.ability.stepBetween && !node.ability.unboundStep && !node.ability.moveStatusToEnemy && !node.ability.copyStatusesToOtherEnemies && !node.ability.selfHealthCostThenHealFriendly && !node.ability.infuseElementFriendly && !node.ability.elementalWardFriendlyChoice && !node.ability.infuseElementParty && !node.ability.triggersElementistReactionOnEveryMarked && !node.ability.raiseAllEnemyCooldownsByRank)) return ["Nothing to use."];
  if (!state.combat) return ["There's nothing here to use that on."];
  // Bug fix (2 Jan 2027), Bug 98: snapshotted BEFORE this action's own
  // effect runs (below), so tickSummonUpkeep's own call at this
  // function's tail -- far below -- can exclude a summon this SAME
  // cast just created (Summon Construct/Bind Familiars/Raise Sul-Keth/
  // Ossuary all route through this function). Without this, a
  // freshly-created timed summon would have its brand-new
  // expiresInRounds ticked down by 1 on the very action that created
  // it -- the OSSUARY-SKELETONS-EXPIRE-AFTER-3-ROUNDS-01 ledger test's
  // own "still 3 right after casting" premise.
  const summonOrderBeforeThisAction = state.combat.nextSummonOrder || 0;
  const rank = state.learnedNodes[nodeId] || 0;
  if (rank < 1) return ["You haven't learned that yet."];
  // Kar'Mhal's Rite's Oath of Conviction/Kar'Mhal's Chosen (23 Dec):
  // Tier 2 item 7's own once-per-fight gate, reused here for an
  // ability that ISN'T necessarily a free action too (Kar'Mhal's
  // Chosen still consumes its turn) -- the flag dict lives on
  // combat.player (reset fresh every fight by startCombat), never on
  // state itself, which persists across fights.
  if (node.ability.oncePerFight && !canUseFreeAction(state.combat.player, nodeId)) {
    return [`${node.name} has already been spent this fight.`];
  }
  if ((state.combat.cooldowns[nodeId] || 0) > 0 && !hasModifier(holder, "player", "effect:perfect_recall")) {
    return [`${node.name} is still recovering — ${state.combat.cooldowns[nodeId]} more turn(s).`];
  }
  // Same generic gate usePlayerAction checks for a roll-based action --
  // Hold Fast needs a shield, Challenge doesn't declare this at all.
  if (node.ability.requiresShield && !isWieldingShield(state)) {
    return [`${node.name} needs a shield in your off-hand.`];
  }
  // Bug fix (31 Dec 2026): same requiresRage gap as usePlayerAction's own
  // fix (resolver.js) -- Frenzy declares requiresRage: 100 directly on
  // ability (it has no ability.action, so it never reaches that fix),
  // but nothing here ever checked it either; treeAbilityAvailable
  // (combat.js) only gates the availableActionNames list, not this real
  // dispatch path. Same generic gate requiresShield just above uses.
  if (node.ability.requiresRage && (state.combat.player.rage || 0) < node.ability.requiresRage) {
    return [`${node.name} needs at least ${node.ability.requiresRage} Rage.`];
  }
  // Bug fix (2 Jan 2027), Bug 88: Unbound Step's own a.unboundStep
  // branch (applyTreeUtilityAbilityEffect, below) used to be the ONLY
  // place that set unboundStepPendingExtraAction -- fine for the
  // freeAction/waivesActionCostIfLearned branches just below (neither
  // ever calls resolveSpeedInitiative for THIS cast), but Unbound
  // Step itself is a real, cooldown-bearing cast that reaches the main
  // branch further down, where resolveSpeedInitiative for THIS SAME
  // cast runs BEFORE applyTreeUtilityAbilityEffect ever does -- the
  // flag was always still false at the one moment that's actually
  // supposed to read it, so the round ended normally on this cast and
  // the (wrongly delayed) flag instead hijacked the player's next,
  // genuinely separate action. Setting it here, before any of the
  // three branches run, means resolveSpeedInitiative always sees it in
  // time no matter which path this cast takes.
  if (node.ability.unboundStep) {
    state.combat.player.unboundStepPendingExtraAction = true;
  }
  // Remedies (23 Dec): a friendly-targeted ability resolves its target
  // this way -- an empty/no "on ..." arg means self, a match means that
  // ally, no match is a real error (never silently falls back to self).
  let ally = null;
  // Hedgecraft (24 Dec): selfOnly -- Hedge Mending/Jury-Rigged Ward are
  // "yourself only" by the doc's own design (SKL-007's "keep the Bruise
  // a loner, clear of Remedies and Warding"), so they skip ally
  // resolution entirely rather than letting an "on <name>" arg redirect
  // a friendly-targeted ability the way every other one here can.
  // Bug fix (2 Jan 2027), Bug 59: moveStatusToEnemy (Bitter Cure) and
  // selfHealthCostThenHealFriendly (Transfusion) added -- both branches
  // further down this function already read `ally` (the real target)
  // correctly; this gate just never let either field reach that `ally`
  // resolution at all, so it stayed null on every cast, same gap
  // matchTreeAbilityVerb's own friendlyTargeted list (parser.js) had.
  // Bug fix (2 Jan 2027), Bug 63: pendingUtilityElementChoice was only
  // ever WRITTEN below, inside the onMatch[2]/asMatch branches -- a cast
  // with no "as <element>" tail at all left whatever an EARLIER cast
  // (of this ability, or any other friendly-targeted/party one) had
  // stashed completely untouched, so resolveUtilityElementChoice kept
  // reusing that stale element instead of falling back to the ability's
  // own declared default. Reset unconditionally first, same always-
  // overwrite convention usePlayerAction's own pendingElementChoiceStatusId/
  // pendingElementChoiceDamageType already use for the identical
  // one-shot shape.
  state.combat.player.pendingUtilityElementChoice = null;
  if (!node.ability.selfOnly && (node.ability.healFriendly || node.ability.cleanseFriendly || node.ability.buffFriendly || node.ability.tempHealthFriendly || node.ability.elementalWardFriendly || node.ability.stepBetween || node.ability.infuseElementFriendly || node.ability.elementalWardFriendlyChoice || node.ability.moveStatusToEnemy || node.ability.selfHealthCostThenHealFriendly)) {
    // Elementist's Infuse Weapon/Elemental Ward (24 Dec): the ally name
    // and the element choice both live in the SAME rest tail ("on Aria
    // as frost") -- widened to optionally capture a trailing " as
    // <element>" group 2, stripped out of the ally-name capture itself
    // (group 1 is now non-greedy) so findAlly never sees it. Every
    // pre-existing friendly-targeted ability just never has group 2
    // match (no ally name legitimately contains " as "), so this stays
    // byte-identical for them.
    const onMatch = (targetArg || "").trim().match(/^on\s+(.+?)(?:\s+as\s+(\S+))?$/i);
    if (onMatch) {
      ally = findAlly(state, onMatch[1]);
      if (!ally) return [`No one in your party matches "${onMatch[1]}".`];
      if (onMatch[2]) state.combat.player.pendingUtilityElementChoice = onMatch[2].toLowerCase();
    } else {
      const asMatch = (targetArg || "").trim().match(/^as\s+(\S+)$/i);
      if (asMatch) state.combat.player.pendingUtilityElementChoice = asMatch[1].toLowerCase();
    }
  }
  // Elemental Communion (24 Dec): party-wide, no ally to resolve at all --
  // just the bare "as <element>" tail.
  if (node.ability.infuseElementParty) {
    const asMatch = (targetArg || "").trim().match(/^as\s+(\S+)$/i);
    if (asMatch) state.combat.player.pendingUtilityElementChoice = asMatch[1].toLowerCase();
  }
  // Kar'Mhal's Rite's Oath of Conviction (23 Dec): a real free action --
  // Tier 2 item 7's own header spells out the contract ("the action's
  // own resolver simply never calls beginTurn or writes turnTaken") --
  // applied and returned here, before any of the turn-consuming
  // machinery below runs, so using it doesn't cost the player their turn.
  if (node.ability.freeAction) {
    if (node.ability.oncePerFight) markFreeActionUsed(state.combat.player, nodeId);
    // Items gear-fix (24 Dec): Perfect Memory/Patient Aim still count
    // on a free action (Tyler's own ruling) -- Brace/Legion:6 deliberately
    // do NOT fire here (no runOnActionUsed/appliesBraceDefense call in
    // this branch), since no enemy turn happens this round to defend
    // against (this branch returns before beginTurn/resolveSpeedInitiative/
    // resolveRemainingInitiativeActions ever run).
    const freeOut = applyPerfectMemory(state, nodeId);
    applyPatientAimPriming(state);
    return [...freeOut, ...applyTreeUtilityAbilityEffect(state, node, rank, getCombatCreature(state), ally)];
  }
  // Remedies' Quick Hands (23 Dec): a generic cross-node waiver -- a
  // DIFFERENT, already-learned node (not this one) can make THIS cast
  // free once per fight, the limit tracked under the waiving node's own
  // id (Tier 2 item 7's canUseFreeAction/markFreeActionUsed), not this
  // node's -- Mending Draught itself has no once-per-fight limit of its
  // own, only the waiver does. Any future node can reuse this same
  // field; nothing here names Mending Draught or Quick Hands by id.
  const waiverNodeId = node.ability.waivesActionCostIfLearned;
  if (waiverNodeId && (state.learnedNodes[waiverNodeId] || 0) > 0 && canUseFreeAction(state.combat.player, waiverNodeId)) {
    markFreeActionUsed(state.combat.player, waiverNodeId);
    if (node.ability.cooldown || node.ability.cooldownByRank) state.combat.cooldowns[nodeId] = applyFeintingEdgeDiscount(state, nodeId, resolveTreeUtilityAbilityCooldown(state, node, nodeId));
    // Items gear-fix (24 Dec): same free-action-shaped exclusion as
    // above -- this branch also returns before beginTurn/
    // resolveSpeedInitiative/resolveRemainingInitiativeActions run, so
    // no appliesBraceDefense dispatch here either, but Perfect Memory/
    // Patient Aim still count.
    const waivedOut = applyPerfectMemory(state, nodeId);
    applyPatientAimPriming(state);
    return [...waivedOut, ...applyTreeUtilityAbilityEffect(state, node, rank, getCombatCreature(state), ally)];
  }

  let creature = getCombatCreature(state);
  const out = beginTurn(state);
  if (!state.combat) return out;
  state.combat.turnTaken = true;
  if (activeEnemySlot(state.combat).hp <= 0) {
    out.push(...resolveKill(state, creature));
    if (!state.combat || state.health <= 0) return out;
  }
  // Bug fix (31 Dec 2026), same as playerAttack's own identical fix
  // (pipeline.js): beginTurn's own burn/bleed tick can kill the active
  // enemy and move state.combat.activeIndex on without tripping the
  // hp<=0 check above -- a stale `creature` here would carry the dead
  // enemy's stats into applyTreeUtilityAbilityEffect/maybeRiposte below.
  creature = getCombatCreature(state);
  // Bug fix (2 Jan 2027), Bug 88: resolveSpeedInitiative's own
  // unboundStepPendingExtraAction short-circuit (see that function's
  // header) only ever skips its OWN body -- the early-strike loop and
  // this round's per-round resets -- it was never enough on its own:
  // resolveRemainingInitiativeActions below is a separate, unconditional
  // call that resolves the enemy's real retaliation for this same
  // action, with no knowledge of this flag at all. Captured here,
  // before the call consumes (clears) it, so that retaliation can be
  // skipped too when this cast is the one that just short-circuited --
  // otherwise the enemy still got a full turn in between Unbound Step's
  // two granted actions, exactly the "doesn't grant a second action"
  // symptom reported.
  const unboundStepShortCircuitedThisCast = !!state.combat.player.unboundStepPendingExtraAction;
  out.push(...resolveSpeedInitiative(state, creature));
  if (!state.combat || state.health <= 0) return out;
  // Same resync, same reason: resolveSpeedInitiative just above can
  // itself kill the active enemy and move state.combat.activeIndex on.
  creature = getCombatCreature(state);
  out.push(...applyEndlessStudy(state, nodeId), ...applyWanderersReward(state, nodeId), ...applyActionTypeTracking(state, "tactic"), ...applyPerfectMemory(state, nodeId));
  // Items gear-fix (24 Dec): a real (turn-consuming) tree utility cast
  // is non-damaging by construction (this function's own top-of-body
  // gate only ever dispatches buff/heal/taunt/utility-shaped nodes,
  // never a roll-based one -- those go through usePlayerAction/
  // getActionDef instead), so every cast reaching this point sends the
  // same appliesBraceDefense tag Earth's cast already does
  // (applyBraceDefenseEffects, not the raw hook-wide runOnActionUsed --
  // see that helper's own header for why).
  out.push(...applyBraceDefenseEffects(state));
  applyPatientAimPriming(state);
  consumeTrailblazer(state);
  // Bug fix (2 Jan 2027), Bug 100: Raise Sul-Keth/Ossuary were spent
  // (oncePerFight flag set / cooldown started) UNCONDITIONALLY, right
  // here, BEFORE applyTreeUtilityAbilityEffect even ran -- so casting
  // with no unused corpse, or no free summon position, still burned
  // Raise Sul-Keth's only use this fight or started Ossuary's 6-round
  // cooldown for nothing. raiseCorpseAsSkeleton's own header
  // (summons.js) is explicit that a failed raise must NOT spend a
  // limited resource, the same rule createSummon's own position check
  // already follows for everything else -- this cooldown/oncePerFight
  // write was the one place that contract wasn't honored. Detected by
  // snapshotting how many corpses are used before/after the effect
  // runs: raiseSkeletonFromCorpse/raiseSkeletonsFromAllCorpses are the
  // only two ability shapes that can ever ultimately do nothing here
  // (every other utility ability's effect always succeeds), so every
  // other node's cooldown/oncePerFight timing is unchanged.
  const corpsesUsedBefore = (state.combat.corpses || []).filter((c) => c.used).length;
  const effectLines = applyTreeUtilityAbilityEffect(state, node, rank, creature, ally);
  const isRaiseAbility = !!(node.ability.raiseSkeletonFromCorpse || node.ability.raiseSkeletonsFromAllCorpses);
  const corpsesUsedAfter = (state.combat.corpses || []).filter((c) => c.used).length;
  const raiseDidNothing = isRaiseAbility && corpsesUsedAfter === corpsesUsedBefore;
  if (!raiseDidNothing) {
    if (node.ability.cooldown || node.ability.cooldownByRank) state.combat.cooldowns[nodeId] = applyFeintingEdgeDiscount(state, nodeId, resolveTreeUtilityAbilityCooldown(state, node, nodeId));
    if (node.ability.oncePerFight) markFreeActionUsed(state.combat.player, nodeId);
  }
  out.push(...effectLines);

  if (!state.combat || state.health <= 0) return out;
  // Bug fix (2 Jan 2027), Bug 91: Old Magic's Recollection/Grand
  // Recollection (applyTreeUtilityAbilityEffect's own
  // recollectsLastElementalAbility/recollectsLastThreeElementalAbilities
  // branches) replay past hits through resolveOldMagicElementalProc
  // (pipeline.js), whose action carries deferKillCheck: true --
  // applyAndReactReactionOnEnemy's own header explains why: it expects
  // ONE caller, right after the real damage is dealt, to check hp<=0
  // once and resolve the kill -- useElementAbility (the main-cast-plus-
  // maybe-echo orchestrator Spell Echo was built for) is that caller for
  // every other use of deferKillCheck, but this function never was one
  // for Old Magic's reuse of the same primitive. With nothing here ever
  // calling resolveKill, an enemy an echo had already dropped to 0 HP
  // stayed alive: true and fully able to act in the retaliation just
  // below, exactly the "killed by an echo but still acts before
  // falling" symptom reported. Same resync-after-a-kill shape this
  // function's own pre-cast check (above, beginTurn's burn tick) and
  // resolveSpeedInitiative's own post-call check already use.
  if (activeEnemySlot(state.combat).hp <= 0 && activeEnemySlot(state.combat).alive) {
    out.push(...resolveKill(state, creature));
    if (!state.combat || state.health <= 0) return out;
    creature = getCombatCreature(state);
  }
  // Bug fix (2 Jan 2027), Bug 88: resolveRemainingInitiativeActions is
  // the other half of this round's enemy turn (resolveSpeedInitiative,
  // above, only covers the early-strike loop) -- skipped entirely when
  // THIS cast is the one Unbound Step just short-circuited, same "the
  // round genuinely hasn't ended" contract that function's own header
  // already establishes for its own half. Deliberately does NOT call
  // consumeRetaliationDefBonus either: a banked Brace/Guarded Strike/
  // Legion:6 bonus meant to answer a retaliation that isn't happening
  // this action should carry over to the action that actually has one,
  // not be spent for nothing.
  if (unboundStepShortCircuitedThisCast) return checkReflectDeath(state, out);
  // Items gear-fix (24 Dec): same fix as this function's own other
  // branches' identical call -- a literal 0 here meant Brace/Legion:6's
  // newly-granted braceBonusDef/legion6BonusDef never actually mitigated
  // anything.
  const retaliation = resolveRemainingInitiativeActions(state, creature, 2, consumeRetaliationDefBonus(state, "player"));
  out.push(...retaliation.lines);
  if (state.health > 0) out.push(...lowHealthTriggerChecks(state));
  if (retaliation.damage === 0 && state.combat) out.push(...applyDodgeBlockNegateBonuses(state), ...applyLaughingGaleMissBonuses(state), ...applyEndlessHorizonEvasionBonuses(state));
  if ((retaliation.damage === 0 || (state.combat && state.combat.player.avatarOfWarTurns > 0)) && state.combat) out.push(...maybeRiposte(state, creature));
  // Bug fix (2 Jan 2027), Bug 98: see tickSummonUpkeep's own header
  // (summons.js) -- playerAttack's identical call (pipeline.js) was
  // the only end-of-turn tail that ever ticked these. NOT added to
  // the unboundStepShortCircuitedThisCast branch above -- that one's
  // own header is explicit the round hasn't genuinely ended there.
  // summonOrderBeforeThisAction (snapshotted at this function's own
  // top, before the ability's own effect ran) excludes a summon this
  // SAME cast just created from being ticked on its own creation action.
  out.push(...tickSummonUpkeep(state, "player", summonOrderBeforeThisAction));
  const tl = tacticsLine(state);
  if (tl) out.push(tl);
  return checkReflectDeath(state, out);
}

// Tonics (23 Dec): the self+every-ally write partyBuff's own body used
// to do inline, factored out so a party buff with a `secondary` sibling
// key (Elixir of the Unbroken) can apply both the same way without
// duplicating the defensive-stacking ("one buffer per friendly, the
// larger applies") logic.
function applyPartyBuffKey(state, buffKey, selfPct, allyPct, turns, selfDrainMaxHpPctPerTurn, tonic) {
  const selfExisting = state.combat.player.playerBuffs[buffKey];
  state.combat.player.playerBuffs[buffKey] = { amount: Math.max(selfExisting ? selfExisting.amount : 0, selfPct), turns, tonic: !!tonic };
  if (selfDrainMaxHpPctPerTurn) state.combat.player.playerBuffs[buffKey].drainMaxHpPctPerTurn = selfDrainMaxHpPctPerTurn;
  aliveAllies(state).forEach((ally) => {
    if (!ally.buffs) ally.buffs = {};
    const existing = ally.buffs[buffKey];
    ally.buffs[buffKey] = { amount: Math.max(existing ? existing.amount : 0, allyPct), turns, tonic: !!tonic };
  });
}

// Elementist's Infuse Weapon/Elemental Ward/Elemental Communion (24
// Dec): resolves useTreeUtilityAbility's own one-shot
// pendingUtilityElementChoice stash (set by that function's widened
// "on <ally> [as <element>]"/bare "as <element>" parse) against an
// ability's own declared vocabulary -- a plain array (Elemental Ward,
// no statusId needed) or an object keyed by element (Infuse Weapon/
// Elemental Communion's own {element: statusId} shape) both just need
// "is this key present," so Object.keys() on either form (Array.isArray
// check picks the right one) is enough.
function resolveUtilityElementChoice(state, vocabulary, fallback) {
  const requested = state.combat.player.pendingUtilityElementChoice;
  const keys = Array.isArray(vocabulary) ? vocabulary : Object.keys(vocabulary);
  return requested && keys.includes(requested) ? requested : fallback;
}
// The actual mechanical effect behind useTreeUtilityAbility, factored
// out into its own function -- `rank` picks the
// right entry out of each *ByRank array (Framework convention: index 0
// is rank 1), clamped to the array's own length so a future node that
// adds ranks later never reads past the end.
function applyTreeUtilityAbilityEffect(state, node, rank, creature, ally) {
  const a = node.ability;
  const lines = [];
  // Nightblade's Shadow Step/Vanishing Act (24 Dec): a new, generic,
  // declared ability.entersConcealed field -- `true` enters Concealed
  // unconditionally (Shadow Step), or { chancePctByRank } rolls a
  // rank-indexed chance (Vanishing Act). Sets combat.player.concealed
  // directly, the real Tier 2 item 2 field every other Concealed
  // source (Aunel, Gone in the Mist) already writes -- no new state
  // shape, just a new way to flip it on outside "the normal trigger"
  // (the doc's own words) of Aunel's reactive on-kill proc, which was
  // the only existing Scout-side way in before this tree.
  if (a.entersConcealed) {
    const entered = a.entersConcealed === true
      ? true
      : Math.random() < a.entersConcealed.chancePctByRank[Math.min(rank, a.entersConcealed.chancePctByRank.length) - 1];
    if (entered) {
      state.combat.player.concealed = true;
      // Bug fix (2 Jan 2027), Bug 50, per Tyler: Shadow Step and
      // Vanishing Act both declare alsoQueuesStaggerOnNextHit --
      // queues a one-shot flag consumed by rollPlayerDamageCoreForPipeline
      // (pipeline.js) the moment the next hit from this Concealment
      // actually lands, Staggering whatever it hits. Gives Exploit the
      // Gap's own "needs a Staggered enemy" precondition a real Scout-
      // side source, where before only a Warrior ally's Shield Slam/
      // Skullsplitter ever applied Stagger.
      if (a.alsoQueuesStaggerOnNextHit) state.combat.player.pendingConcealedStagger = true;
      lines.push(`${node.name} -- you slip from sight, vanishing into Concealment.`);
    } else {
      lines.push(`${node.name} fails to find the shadows this time.`);
    }
  }
  // Old Magic's Recollection (24 Dec): reads lastElementalAbilityUsed
  // (pipeline.js's own calculateDamagePlayerActor, the same capture
  // Twin Casting/Arcane Bleed read) and replays it through
  // resolveOldMagicElementalProc (pipeline.js) at 60%/75% effect. "Reach
  // for a memory of magic, but nothing answers" when nothing's been
  // cast yet this fight -- still spends the turn/cooldown, same
  // "resolves safely, just for nothing" posture Turn the Tables' own
  // uncaptured case already established, not a crash or a refusal.
  if (a.recollectsLastElementalAbility) {
    const last = state.combat.player.lastElementalAbilityUsed;
    if (!last) {
      lines.push(`You reach for a memory of magic, but nothing answers -- you haven't cast anything elemental yet this fight.`);
    } else {
      const pct = a.recollectsLastElementalAbility.pctByRank[Math.min(rank, a.recollectsLastElementalAbility.pctByRank.length) - 1];
      lines.push(`You recall the shape of your last cast, and ${(last.name || "it").toLowerCase()} answers again.`);
      lines.push(...resolveOldMagicElementalProc(state, creature, last.damageDealt, pct, last.elementKey));
    }
  }
  // Old Magic's Grand Recollection (24 Dec capstone): "recast your last
  // THREE DISTINCT element-dealing abilities, each at 50% effect" --
  // lastElementalAbilitiesUsed is already capped at 3 and deduped by
  // name at write time (pipeline.js), so this just replays however
  // many entries are actually in it (0-2 early in a fight, same
  // "resolves safely, just for less" posture Recollection's own empty
  // case takes, not an error).
  if (a.recollectsLastThreeElementalAbilities) {
    const hist = state.combat.player.lastElementalAbilitiesUsed || [];
    if (!hist.length) {
      lines.push(`You reach back through every spell you've cast this fight, but nothing answers -- you haven't cast anything elemental yet.`);
    } else {
      lines.push(`You reach back through every spell you've cast this fight, and they answer in turn.`);
      for (const entry of hist) {
        lines.push(...resolveOldMagicElementalProc(state, creature, entry.damageDealt, a.recollectsLastThreeElementalAbilities.pct, entry.elementKey));
        if (!state.combat) break;
      }
    }
  }
  // Juggernaut's Titan's Stride (24 Dec capstone): its OWN bespoke
  // shape, not selfTimedField -- "+20/30% max Health" can't ride any
  // existing stat-multiplier hook (maxHealth has none; see
  // titansStrideHealthBonusApplied's own field comment, combat.player's
  // init literal) the way the other selfTimedField riders (atk/def/
  // dodge/incomingDmg %) do. Doubling Plating gain and Mountain's
  // Weight both just read titansStrideTurns directly elsewhere
  // (applyPlatingGain; tree:warrior:mountains_weight, modifiers.js) --
  // nothing extra to apply here for either. Re-cast while still active
  // is not reachable in practice (6-round cooldown > 4-round duration),
  // but the health delta still stacks additively rather than silently
  // dropping the earlier one, same defensive posture as every other
  // "amount: Math.max(...)" merge in this function.
  if (a.titansStride) {
    const pct = a.titansStride.maxHealthPctByRank[Math.min(rank, a.titansStride.maxHealthPctByRank.length) - 1];
    const bonus = Math.round(state.maxHealth * pct);
    grantPlayerMaxHealthBonus(state, bonus);
    state.combat.player.titansStrideHealthBonusApplied = (state.combat.player.titansStrideHealthBonusApplied || 0) + bonus;
    state.combat.player.titansStrideTurns = a.titansStride.turns;
    lines.push(`Titan's Stride surges through you -- for ${a.titansStride.turns} round(s), you grow larger, your Health swelling, Plating and Mountain's Weight redoubled.`);
  }
  // Riftwalker's Step Between (24 Dec): "swap positions with any ally
  // instantly, free action." moveOrSwapPosition (formation.js) already
  // does exactly this -- it swaps the mover with WHOEVER occupies the
  // target position, ally or not -- so the only real work here is
  // resolving which ally was named and reading their own CURRENT
  // position before calling it (ally's own position can't be assumed,
  // unlike Slip's fixed oppositeRowPosition target). No ally named, or
  // the named ally is already standing where the player is (impossible
  // in practice, kept as a defensive no-op the same way
  // moveOrSwapPosition's own same-position guard already is) --
  // returns a plain line rather than crashing. `freeAction` (declared
  // on this node) is what actually keeps it from costing the turn;
  // this branch only moves bodies.
  if (a.stepBetween) {
    if (!ally) {
      lines.push(`Step between whom? Try "step between on <ally>."`);
    } else {
      const allyUnit = { kind: "ally", ally };
      const target = getUnitPosition(allyUnit, state);
      const result = moveOrSwapPosition({ kind: "player" }, target, state);
      if (!result.ok) {
        lines.push(`There's nowhere to step -- you're already there.`);
      } else {
        lines.push(`You blink past ${ally.name}, trading places in an instant.`);
        notifyPlayerPositionChanged(state);
      }
    }
  }
  // Riftwalker's Unbound Step (24 Dec capstone): "this round, act
  // twice, in any row, ignoring position restrictions entirely." The
  // "act twice" half is unboundStepPendingExtraAction, consumed by
  // resolveSpeedInitiative's own short-circuit (combat.js, see that
  // function's header) the NEXT time it would run -- i.e. right after
  // THIS cast's own turn-ending call, so the round doesn't actually
  // end and the player is prompted for a second action normally. The
  // "ignoring position restrictions" half rides the exact same
  // rendTheVeilTurns bypass Rend the Veil uses (backRowMeleeOutgoingMultiplier,
  // formation.js) for this one round only, via the pending-extra-action
  // flag itself -- no separate timer needed since both halves share the
  // identical one-round lifetime.
  // Bug fix (2 Jan 2027), Bug 88: the flag itself is now set by
  // useTreeUtilityAbility's own top-of-function check (before any of
  // its three dispatch branches run, see that comment) -- setting it
  // again here too would re-arm it for the main branch's real cast,
  // which by this point has already had resolveSpeedInitiative consume
  // it once, hijacking a THIRD action instead of granting just one
  // extra. This branch only owns the flavor line now.
  if (a.unboundStep) {
    lines.push(`Reality shears open around you -- you can act again this round, unbound by row or position.`);
  }
  // Slipstream's Slip (24 Dec): both of its own two declared effects
  // -- a.changesRow and a.nextIncomingAttackAccDebuffByRank -- are
  // generic and independent, so a node (or a future one) can declare
  // either alone or both together, same "sequential ifs, not an
  // if/else chain" shape every other member of this function already
  // uses.
  if (a.changesRow) {
    performPlayerRowChange(state);
    lines.push(`You shift to the other row.`);
  }
  if (a.nextIncomingAttackAccDebuffByRank) {
    const pts = a.nextIncomingAttackAccDebuffByRank[Math.min(rank, a.nextIncomingAttackAccDebuffByRank.length) - 1];
    state.combat.player.pendingSlipAccDebuffPts = pts;
    lines.push(`You're harder to pin down -- the next attack against you this round is less likely to land.`);
  }
  if (a.taunt) {
    const scopeByRank = a.taunt.scopeByRank || ["all"];
    const scope = scopeByRank[Math.min(rank, scopeByRank.length) - 1];
    const turns = a.taunt.turns || 2;
    if (scope === "single") {
      state.combat.player.singleTauntCreature = creature;
      state.combat.player.singleTauntTurnsLeft = turns;
      endConcealmentOnTaunt(state.combat.player);
      lines.push(`${withThe(creature.name, true)}'s attention locks onto you -- ${node.name} forces its attack onto you for ${turns} round(s).`);
    } else {
      grantTaunt(state.combat.player, turns);
      lines.push(`Every enemy's attention locks onto you -- ${node.name} forces the whole pack to target you for ${turns} round(s).`);
    }
  }
  // Spellblade's Bastion of the Rivers (24 Dec): the recurring-barrier
  // HALF of "you regain a barrier of 10/15% each round" for 3 rounds --
  // the taunt half above (a.taunt, unchanged) already covers "enemies'
  // single-target attacks are drawn to you." Grants the first barrier
  // immediately (this round), then stashes a playerBuffs entry with a
  // NEW generic key, barrierPctPerTurn, so tickPlayerBuffs (this file)
  // re-grants it every subsequent round through grantTempHealthBuffer
  // -- the SAME one-buffer-per-friendly primitive (Item 5) Self-Ward/
  // Warded Strikes already use, so repeated grants across the window
  // never stack additively, only Math.max.
  if (a.grantsRecurringSelfBarrier) {
    const pct = a.grantsRecurringSelfBarrier.pctByRank[Math.min(rank, a.grantsRecurringSelfBarrier.pctByRank.length) - 1];
    const turns = a.grantsRecurringSelfBarrier.turns;
    grantTempHealthBuffer(state.combat.player, Math.round(state.maxHealth * pct));
    const existing = state.combat.player.playerBuffs.bastionBarrier;
    state.combat.player.playerBuffs.bastionBarrier = { barrierPctPerTurn: pct, turns: Math.max(existing ? existing.turns : 0, turns) };
    lines.push(`A barrier of river-light settles over you -- it renews itself for ${turns} more round(s).`);
  }
  // Onslaught's Unending Onslaught (23 Dec): a THIRD generic
  // ability-effect shape, alongside taunt/partyBuff above -- a flat
  // timed window on one named combat.player field, set by key rather
  // than inline per-node code. Its own two real effects (every attack
  // strikes twice; Pressing Advance can't be lost) both just READ
  // unendingOnslaughtTurnsLeft directly (usePlayerAction/playerAttack,
  // applyActionTypeTracking) rather than needing a second declared
  // field here.
  if (a.selfTimedField) {
    // Skirmisher's Untouchable (23 Dec): the first selfTimedField node
    // whose own DURATION scales by rank ("For 2/3 rounds") rather than
    // just its riding effects -- a new, optional turnsByRank, falling
    // back to the existing flat turns for every prior node (Unending
    // Onslaught/Kar'Mhal's Chosen), which never declare it.
    let turns = a.selfTimedField.turnsByRank ? a.selfTimedField.turnsByRank[Math.min(rank, a.selfTimedField.turnsByRank.length) - 1] : a.selfTimedField.turns;
    // Berserker's Unbowed (24 Dec): "Frenzy lasts a round longer" --
    // widens Frenzy's OWN duration by reading a second node's rank
    // directly (a.selfTimedField.bonusTurnsFromNode, a new, generic,
    // declared {node, amount} pair), the same "a second node's rank
    // changes a first node's own number" shape Kar'Mhal's Chosen's
    // atkBuffPctByRank already established for a DIFFERENT field.
    if (a.selfTimedField.bonusTurnsFromNode && (state.learnedNodes[a.selfTimedField.bonusTurnsFromNode.node] || 0) > 0) {
      turns += a.selfTimedField.bonusTurnsFromNode.amount;
    }
    state.combat.player[a.selfTimedField.field] = turns;
    // Kar'Mhal's Rite's Kar'Mhal's Chosen (23 Dec): a second effect
    // riding the SAME timed window -- action.atkBuffPctByRank (declared,
    // rank-indexed, optional) writes into the same atkPctBuff key
    // War-Chant's own partyBuff below uses, Math.max-merged the same way.
    if (a.atkBuffPctByRank) {
      const pct = a.atkBuffPctByRank[Math.min(rank, a.atkBuffPctByRank.length) - 1];
      const existing = state.combat.player.playerBuffs.atkPctBuff;
      state.combat.player.playerBuffs.atkPctBuff = { amount: Math.max(existing ? existing.amount : 0, pct), turns };
    }
    // Skirmisher's Untouchable (23 Dec): a second sibling to
    // atkBuffPctByRank just above -- same shape, writing into
    // playerBuffs.dodgeChanceBuff instead (read by
    // tree:skirmisher:dodge_chance_buff's own stat.dodgeChance entry,
    // the same shared reader Blade Dance's shorter-lived version of
    // this buff also uses).
    if (a.dodgeChanceBuffPctByRank) {
      const pct = a.dodgeChanceBuffPctByRank[Math.min(rank, a.dodgeChanceBuffPctByRank.length) - 1];
      const existing = state.combat.player.playerBuffs.dodgeChanceBuff;
      state.combat.player.playerBuffs.dodgeChanceBuff = { amount: Math.max(existing ? existing.amount : 0, pct), turns };
    }
    // Berserker's Frenzy (24 Dec): "+10% damage taken" -- a FOURTH
    // sibling to atkBuffPctByRank/dodgeChanceBuffPctByRank, writing
    // into playerBuffs.incomingDmgIncreasePct, the SAME key Breaker's
    // Heavy Swing already writes via its own selfDebuffOnCast shape --
    // tree:breaker:heavy_swing_penalty (modifiers.js) already reads
    // this key generically, so Frenzy needs no new registry entry at
    // all, just a second real writer of the same key.
    if (a.incomingDmgIncreasePctByRank) {
      const pct = a.incomingDmgIncreasePctByRank[Math.min(rank, a.incomingDmgIncreasePctByRank.length) - 1];
      const existing = state.combat.player.playerBuffs.incomingDmgIncreasePct;
      state.combat.player.playerBuffs.incomingDmgIncreasePct = { amount: Math.max(existing ? existing.amount : 0, pct), turns };
    }
    // Juggernaut's Brace for Impact (24 Dec): a FIFTH sibling to
    // atkBuffPctByRank/dodgeChanceBuffPctByRank/incomingDmgIncreasePctByRank,
    // writing into playerBuffs.defPctBuff -- the SAME key Tonics'
    // Fortify/Elixir of the Unbroken already write via buffFriendly/
    // partyBuff.secondary (tree:tonics:def_pct_buff's own shared
    // reader, modifiers.js), so this needs no new registry entry at
    // all either, just a third real writer of that same key.
    if (a.defBuffPctByRank) {
      const pct = a.defBuffPctByRank[Math.min(rank, a.defBuffPctByRank.length) - 1];
      const existing = state.combat.player.playerBuffs.defPctBuff;
      state.combat.player.playerBuffs.defPctBuff = { amount: Math.max(existing ? existing.amount : 0, pct), turns };
    }
    // Slipstream's Gone in the Mist (24 Dec): a THIRD sibling to
    // atkBuffPctByRank/dodgeChanceBuffPctByRank -- a generic "also hold
    // this plain boolean true for the window" field, named by the
    // field it sets rather than tied to Concealed specifically, in
    // case a future selfTimedField node wants the same shape for a
    // different flag. beginTurn's own decrement (combat.js) clears it
    // back to false on expiry.
    if (a.alsoSetsTrueField) {
      state.combat.player[a.alsoSetsTrueField] = true;
    }
    lines.push(a.selfTimedField.message ? a.selfTimedField.message(turns, rank) : `${node.name} surges through you -- for ${turns} round(s), every attack strikes twice.`);
  }
  if (a.partyBuff) {
    const idx = Math.min(rank, a.partyBuff.selfPctByRank.length) - 1;
    const selfPct = a.partyBuff.selfPctByRank[idx];
    const allyPct = a.partyBuff.allyPctByRank[idx];
    // Tonics' Elixir of the Unbroken (23 Dec): the same tonic-tag/
    // Long Brew-turn-bonus treatment buffFriendly's own tonics get,
    // gated the same way on an optional `tonic` flag (Hold Fast/
    // War-Chant never declare it, so their own turns are unchanged).
    const turns = a.partyBuff.turns + (a.partyBuff.tonic ? tonicTurnsBonus(state) : 0);
    // Kar'Mhal's Rite's War-Chant (23 Dec): action.partyBuff.buffKey
    // (declared, optional) lets a party buff target a DIFFERENT
    // playerBuffs/ally.buffs key than Hold Fast's own
    // incomingDmgReductionPct -- defaults to that key unchanged for
    // every pre-existing caller (Hold Fast never declares buffKey).
    const buffKey = a.partyBuff.buffKey || "incomingDmgReductionPct";
    applyPartyBuffKey(state, buffKey, selfPct, allyPct, turns, a.partyBuff.selfDrainMaxHpPctPerTurn, a.partyBuff.tonic);
    // Tonics' Elixir of the Unbroken (23 Dec): a SECOND, independent
    // party buff key riding the same cast ("+Attack AND +Defense" at
    // once) -- an optional sibling object, same per-rank shape as the
    // primary buffKey above, applied the same way. Every pre-existing
    // partyBuff node (Hold Fast/War-Chant/Elixir's own primary half)
    // simply never declares `secondary`, so this is purely additive.
    if (a.partyBuff.secondary) {
      const sec = a.partyBuff.secondary;
      const secIdx = Math.min(rank, sec.selfPctByRank.length) - 1;
      applyPartyBuffKey(state, sec.buffKey, sec.selfPctByRank[secIdx], sec.allyPctByRank[secIdx], turns, null, a.partyBuff.tonic);
    }
    lines.push(a.partyBuff.message ? a.partyBuff.message(selfPct, allyPct, turns) : `${node.name} braces the party -- you take ${Math.round(selfPct * 100)}% less damage, your allies ${Math.round(allyPct * 100)}% less, for ${turns} round(s).`);
  }
  // Tonics (23 Dec): "buff a chosen friendly" -- the stat-buff sibling
  // of healFriendly's "heal a chosen friendly," same self/named-ally/
  // everyFriendly targeting (resolved by useTreeUtilityAbility before
  // this ever runs) and the same tonicTurnsBonus/tonic-tag conventions
  // every Tonics active below shares.
  if (a.buffFriendly) {
    const cfg = a.buffFriendly;
    const amount = cfg.amountByRank[Math.min(rank, cfg.amountByRank.length) - 1];
    const turns = cfg.turns + (cfg.tonic ? tonicTurnsBonus(state) : 0);
    // Tonics' Double Dose (23 Dec): once a declared sibling node has
    // reached its own required rank, casting on a named ally ALSO lands
    // on the caster -- "affects two friendlies at once" read as "no
    // longer forced to choose between the two," not a second ally
    // choice (there's no multi-ally-targeting UI to pick a second one
    // from). Gated on `ally` being set: a bare self-cast has no second
    // friendly in the picture at all, so it must never auto-pick some
    // other, uninvolved ally the player never named. Generic by node
    // id/rank, not hardcoded to Double Dose/Rousing Tonic/Fortify.
    const ddCfg = cfg.secondTargetIfNodeRank;
    const doubleDoseActive = ddCfg && ally && (state.learnedNodes[ddCfg.node] || 0) >= ddCfg.minRank;
    const targets = doubleDoseActive
      ? [{ isSelf: true, holder: state }, { isSelf: false, holder: ally }]
      : [{ isSelf: !ally, holder: ally || state }];
    for (const t of targets) {
      const bag = t.isSelf ? state.combat.player.playerBuffs : (t.holder.buffs || (t.holder.buffs = {}));
      const existing = bag[cfg.buffKey];
      bag[cfg.buffKey] = { amount: Math.max(existing ? existing.amount : 0, amount), turns, tonic: !!cfg.tonic };
      lines.push(t.isSelf ? `${node.name} takes hold in you, for ${turns} round(s).` : `${node.name} takes hold in ${t.holder.name}, for ${turns} round(s).`);
    }
    // Quickening Draught's own self-only second effect ("cast on
    // yourself it also gives +Speed") -- only ever applies to the
    // self half of `targets`, never an ally, per the doc's own wording.
    if (cfg.selfOnlyExtra && targets.some((t) => t.isSelf)) {
      const extra = cfg.selfOnlyExtra;
      const extraAmount = extra.amountByRank[Math.min(rank, extra.amountByRank.length) - 1];
      const bag = state.combat.player.playerBuffs;
      const existing = bag[extra.buffKey];
      bag[extra.buffKey] = { amount: Math.max(existing ? existing.amount : 0, extraAmount), turns, tonic: !!cfg.tonic };
    }
  }
  // Kar'Mhal's Rite's Red Tithe (23 Dec): pay a % of CURRENT Health,
  // then the next attack (any action, consumed by rollPlayerDamageCoreForPipeline,
  // pipeline.js) hits harder and is forced to a declared damage type.
  if (a.selfHealthCostThenNextAttackBuff) {
    const cfg = a.selfHealthCostThenNextAttackBuff;
    const cost = Math.max(1, Math.round(state.health * cfg.costPct));
    lines.push(...applySelfHealthCost(state, cost));
    if (!state.combat || state.health <= 0) return lines;
    const pct = cfg.pctByRank[Math.min(rank, cfg.pctByRank.length) - 1];
    state.combat.player.pendingNextAttackBuff = { pct, forceDamageType: cfg.forceDamageType };
    lines.push(`${node.name} draws on your own blood for ${cost} Health -- your next attack strikes harder and burns.`);
  }
  // Offerendi's Overreach (24 Dec): Red Tithe's own shape just above,
  // but the self-harm is a CHANCE, not a guaranteed cost -- the doc's
  // "a self-harm chance." Writes the same pendingNextAttackBuff slot,
  // with no forceDamageType (pipeline.js's isSpell branch, widened by
  // this same tree, never reads that field -- the buffed spell keeps
  // its own damage type).
  if (a.selfHarmChanceThenNextAttackBuff) {
    const cfg = a.selfHarmChanceThenNextAttackBuff;
    const pct = cfg.pctByRank[Math.min(rank, cfg.pctByRank.length) - 1];
    if (Math.random() < cfg.chancePct) {
      const cost = Math.max(1, Math.round(state.health * cfg.costPct));
      lines.push(...applySelfHealthCost(state, cost));
      if (!state.combat || state.health <= 0) return lines;
      lines.push(`${node.name} overdraws your own power -- it burns for ${cost} Health.`);
    }
    state.combat.player.pendingNextAttackBuff = { pct };
    lines.push(`${node.name} charges your next spell to strike harder.`);
  }
  // Skirmisher's Feint (23 Dec): the SAME pendingNextAttackBuff slot
  // Red Tithe writes just above, minus the Health cost and the forced
  // damage type -- "give up this turn's attack" (Feint is dispatched
  // through this same turn-consuming useTreeUtilityAbility path, so the
  // enemy still gets its own counter this round exactly like any other
  // utility cast; no separate "skip my attack" flag is needed).
  if (a.nextAttackBuff) {
    const pct = a.nextAttackBuff.pctByRank[Math.min(rank, a.nextAttackBuff.pctByRank.length) - 1];
    state.combat.player.pendingNextAttackBuff = { pct, forceDamageType: null };
    lines.push(`You feint, giving up this strike to set up the next one -- your next attack will hit ${Math.round(pct * 100)}% harder.`);
  }
  // Kar'Mhal's Rite's Oath of Conviction (23 Dec): a flag that lasts the
  // rest of THIS fight -- read by attemptFlee (combat.js) and by
  // modifiers.js's own tree:karmhals_rite:oath_of_conviction_dmg entry.
  if (a.oathOfConviction) {
    state.combat.player.oathOfConvictionSworn = true;
    lines.push(`${node.name} -- you swear not to flee. There is no retreat now, only victory.`);
  }
  // Remedies' Mending Draught/Panacea (23 Dec): a generic "heal a
  // friendly -- self, a named ally, or (everyFriendly) the whole party
  // -- for a %-of-max-Health amount" shape. Raw amount is
  // scaled by rank, then by calculateHealOutgoing (modifiers.js's new
  // heal.outgoing hook, caster-side -- Steady Hands/Critical Care/
  // Attendant's Instinct/Self-Reliant all read it) BEFORE healFighter
  // ever sees it, since healFighter's own ctx gets overwritten to the
  // RECEIVER the moment it's called. Lingering Salve's regen (if
  // learned) rides every heal this shape lands, whichever node cast it.
  if (a.healFriendly) {
    const cfg = a.healFriendly;
    const pct = cfg.pctByRank[Math.min(rank, cfg.pctByRank.length) - 1];
    const targets = cfg.everyFriendly
      ? [{ isSelf: true, holder: state }, ...aliveAllies(state).map((al) => ({ isSelf: false, holder: al }))]
      : [{ isSelf: !ally, holder: ally || state }];
    const lingeringRank = state.learnedNodes.lingering_salve || 0;
    const lingeringPctByRank = [0.03, 0.04, 0.05];
    for (const t of targets) {
      const healTargetHpPct = t.holder.health / t.holder.maxHealth;
      const rawAmount = Math.max(1, Math.round(t.holder.maxHealth * pct));
      const { edmg: amount } = calculateHealOutgoing(state, "player", { healTargetIsSelf: t.isSelf, healTargetHpPct }, rawAmount);
      const role = t.isSelf ? "player" : "ally";
      const { healed, lines: hLines } = healFighter(t.holder, role, amount, `tree:${node.id}`, { state });
      lines.push(t.isSelf ? `${node.name} mends your own wounds, recovering ${healed} Health.` : `${node.name} mends ${t.holder.name}'s wounds, recovering ${healed} Health.`);
      lines.push(...hLines);
      if (cfg.cleanseEach) lines.push(...cleanseFriendlyStatuses(state, t.isSelf ? null : t.holder, node.name));
      if (lingeringRank > 0 && healed > 0) {
        const regenPct = lingeringPctByRank[Math.min(lingeringRank, lingeringPctByRank.length) - 1];
        const bag = t.isSelf ? state.combat.player.playerBuffs : (t.holder.buffs || (t.holder.buffs = {}));
        const existing = bag.lingeringSalveRegen;
        bag.lingeringSalveRegen = { turns: 2, healPctPerTurn: Math.max(existing ? existing.healPctPerTurn : 0, regenPct) };
      }
    }
  }
  // Remedies' Field Triage (23 Dec): clears every active combat status
  // off a friendly, rank 2 also healing them -- same friendly-target
  // resolution as healFriendly above (ally resolved by useTreeUtilityAbility
  // before this ever runs), sharing cleanseFriendlyStatuses with
  // healFriendly's own cleanseEach option (Panacea).
  if (a.cleanseFriendly) {
    const cfg = a.cleanseFriendly;
    lines.push(...cleanseFriendlyStatuses(state, ally, node.name));
    const healPctByRank = cfg.healPctByRank || [];
    const healPct = healPctByRank[Math.min(rank, healPctByRank.length) - 1] || 0;
    if (healPct > 0) {
      const holder = ally || state;
      const isSelf = !ally;
      const healTargetHpPct = holder.health / holder.maxHealth;
      const rawAmount = Math.max(1, Math.round(holder.maxHealth * healPct));
      const { edmg: amount } = calculateHealOutgoing(state, "player", { healTargetIsSelf: isSelf, healTargetHpPct }, rawAmount);
      const { healed, lines: hLines } = healFighter(holder, isSelf ? "player" : "ally", amount, `tree:${node.id}`, { state });
      lines.push(isSelf ? `${node.name} also mends your own wounds, recovering ${healed} Health.` : `${node.name} also mends ${holder.name}'s wounds, recovering ${healed} Health.`);
      lines.push(...hLines);
    }
  }
  // Tonics' Bracing Salve (23 Dec): grants a chosen friendly Temporary
  // Health -- the same self/named-ally targeting as healFriendly, but
  // through grantTempHealthBuffer (Tier 2 item 5) instead of a real
  // heal, since this is an absorption shield, not Health recovered.
  // Tagged as a tonic the same way buffFriendly's own entries are --
  // an inert marker buff (no stat hook reads its key) so Tempered
  // Blood's hasTonicBuff scan still finds it even though temp Health
  // itself lives on holder.tempHealth, not in the buffs bag.
  if (a.tempHealthFriendly) {
    const cfg = a.tempHealthFriendly;
    const pct = cfg.pctByRank[Math.min(rank, cfg.pctByRank.length) - 1];
    const isSelf = !ally;
    // Temp Health's own holder convention (Tier 2 item 5): the PLAYER's
    // buffer lives on combat.player.tempHealth, not a bare state.tempHealth
    // -- consumeTempHealthBuffer's real call sites already pass
    // combat.player for the self case (applyPlayerDamage) and the ally
    // record directly for an ally (pipeline.js), so grantTempHealthBuffer
    // must target the same holders. maxHealth itself lives on state/ally
    // directly either way (combat.player has no maxHealth of its own).
    const maxHealthSource = ally || state;
    const grantHolder = ally || state.combat.player;
    const amount = Math.max(1, Math.round(maxHealthSource.maxHealth * pct * barrierStrengthMultiplier(state)));
    grantTempHealthBuffer(grantHolder, amount);
    // Warding's Retaliating Ward (23 Dec): marks this barrier as
    // Mage-placed -- read by triggerRetaliatingWardIfBarrierBroke,
    // which fires ONLY for a barrier this flag is true on, never for
    // Overflowing Life's own direct tempHealth write (that path never
    // sets this) or a non-Mage source.
    grantHolder.tempHealthPlacedByMage = true;
    lines.push(isSelf ? `${node.name} wraps you in a shimmering ward of ${amount} Temporary Health.` : `${node.name} wraps ${ally.name} in a shimmering ward of ${amount} Temporary Health.`);
    const turns = 3 + tonicTurnsBonus(state);
    const bag = isSelf ? state.combat.player.playerBuffs : (ally.buffs || (ally.buffs = {}));
    bag.tonicActiveMarker = { amount: 0, turns, tonic: true };
  }
  // Warding's Sanctum (23 Dec): tempHealthFriendly's own "every friendly"
  // sibling -- same grantTempHealthBuffer/barrierStrengthMultiplier
  // treatment, looped over the player plus every living ally, mirroring
  // applyPartyBuffKey's own self+every-ally shape (just above, for a
  // flat buff-bag key) rather than a bespoke second loop.
  if (a.tempHealthParty) {
    const cfg = a.tempHealthParty;
    const pct = cfg.pctByRank[Math.min(rank, cfg.pctByRank.length) - 1];
    const selfAmount = Math.max(1, Math.round(state.maxHealth * pct * barrierStrengthMultiplier(state)));
    grantTempHealthBuffer(state.combat.player, selfAmount);
    state.combat.player.tempHealthPlacedByMage = true;
    aliveAllies(state).forEach((a2) => {
      const amount = Math.max(1, Math.round(a2.maxHealth * pct * barrierStrengthMultiplier(state)));
      grantTempHealthBuffer(a2, amount);
      a2.tempHealthPlacedByMage = true;
    });
    lines.push(`${node.name} wraps the whole party in shimmering wards of Temporary Health.`);
  }
  // Warding's Elemental Skin (23 Dec): the "-25% damage taken from your
  // element" half -- buffFriendly's own defPctBuff key (above) already
  // covers the Defense half unchanged. This half is genuinely new: the
  // damage type it wards against is the CASTER's own activeElement at
  // cast time, not a fixed string, and the holder being warded (self or
  // an ally) has no activeElement of its own -- so the resolved
  // damageType is stashed directly on the buff entry (same one-shot-
  // stash convention as pendingGethakUnboundBonusPct/packedPowderFraction
  // elsewhere in this file), read generically by
  // tree:evocation-style calculateDamage.incoming entry
  // (modifiers.js's own tree:warding:elemental_skin_ward) rather than
  // re-reading state.activeElement live from inside the modifier.
  if (a.elementalWardFriendly) {
    const cfg = a.elementalWardFriendly;
    const pct = cfg.pctByRank[Math.min(rank, cfg.pctByRank.length) - 1];
    const isSelf = !ally;
    const bag = isSelf ? state.combat.player.playerBuffs : (ally.buffs || (ally.buffs = {}));
    const existing = bag.elementalWardPct;
    bag.elementalWardPct = { amount: Math.max(existing ? existing.amount : 0, pct), turns: cfg.turns, damageType: elementKeyToDamageType(state.activeElement) };
    lines.push(isSelf ? `A ward of ${ELEMENTS[state.activeElement].name} settles over you, for ${cfg.turns} round(s).` : `A ward of ${ELEMENTS[state.activeElement].name} settles over ${ally.name}, for ${cfg.turns} round(s).`);
  }
  // Elementist's Infuse Weapon (24 Dec): "a friendly's attacks deal
  // <element> damage ... at +5%/8%" -- a new bag entry (infusedElement,
  // distinct from elementalWardPct above, which is an INCOMING
  // mitigation, not an outgoing override) read by allyInfusedDamageType/
  // maybeApplyAllyInfusedStatus (pipeline.js, the ally-attack damage-
  // type override) and tree:elementist:resonance/infused_element_bonus
  // (modifiers.js, the outgoing %). No status application for Infuse
  // Weapon itself (appliesStatusOnHit: false) -- the doc never mentions
  // one here, unlike Elemental Communion's own explicit "and their hits
  // apply that element's status," below.
  if (a.infuseElementFriendly) {
    const cfg = a.infuseElementFriendly;
    const pct = cfg.pctByRank[Math.min(rank, cfg.pctByRank.length) - 1];
    const chosen = resolveUtilityElementChoice(state, cfg.elementChoice.vocabulary, cfg.elementChoice.default);
    const isSelf = !ally;
    const bag = isSelf ? state.combat.player.playerBuffs : (ally.buffs || (ally.buffs = {}));
    bag.infusedElement = { damageType: chosen, pctBonus: pct, turns: cfg.turns, statusId: null, appliesStatusOnHit: false };
    const label = chosen.charAt(0).toUpperCase() + chosen.slice(1);
    lines.push(isSelf ? `Your weapon hums with infused ${label}, for ${cfg.turns} round(s).` : `${ally.name}'s weapon hums with infused ${label}, for ${cfg.turns} round(s).`);
  }
  // Elementist's Elemental Ward (24 Dec): the SAME elementalWardPct bag
  // entry/consumer the Mage's own Elemental Skin (Warding, just above)
  // already uses -- just keyed to a player-CHOSEN element
  // (resolveUtilityElementChoice) instead of state.activeElement, since
  // Elementist has no active-element switch of its own. "A reduction,
  // not a resistance" (the doc's own words) is exactly what
  // elementalWardPct's own consumer (tree:warding:elemental_skin_ward,
  // abilitytrees.js) already does -- a flat 1-amount multiplier, not a
  // dmgTags resist entry.
  if (a.elementalWardFriendlyChoice) {
    const cfg = a.elementalWardFriendlyChoice;
    const pct = cfg.pctByRank[Math.min(rank, cfg.pctByRank.length) - 1];
    const chosen = resolveUtilityElementChoice(state, cfg.elementChoice.vocabulary, cfg.elementChoice.default);
    const isSelf = !ally;
    const bag = isSelf ? state.combat.player.playerBuffs : (ally.buffs || (ally.buffs = {}));
    const existingChoice = bag.elementalWardPct;
    bag.elementalWardPct = { amount: Math.max(existingChoice ? existingChoice.amount : 0, pct), turns: cfg.turns, damageType: chosen };
    const label = chosen.charAt(0).toUpperCase() + chosen.slice(1);
    lines.push(isSelf ? `A ward of ${label} settles over you, for ${cfg.turns} round(s).` : `A ward of ${label} settles over ${ally.name}, for ${cfg.turns} round(s).`);
  }
  // Elementist's Elemental Communion (capstone, 24 Dec): "every friendly
  // is infused with ONE element ... and their hits apply that element's
  // status" -- one shared choice (the doc's own singular "one element"),
  // applied to the player AND every living ally in one loop, mirroring
  // tempHealthParty's own self+every-ally shape above in this same
  // function. appliesStatusOnHit: true is what distinguishes this from
  // Infuse Weapon's own infusedElement writes.
  if (a.infuseElementParty) {
    const cfg = a.infuseElementParty;
    const pct = cfg.pctByRank[Math.min(rank, cfg.pctByRank.length) - 1];
    const chosen = resolveUtilityElementChoice(state, cfg.elementChoice.vocabulary, cfg.elementChoice.default);
    const statusId = cfg.elementChoice.vocabulary[chosen];
    const communionEntry = { damageType: chosen, pctBonus: pct, turns: cfg.turns, statusId, appliesStatusOnHit: true };
    state.combat.player.playerBuffs.infusedElement = communionEntry;
    aliveAllies(state).forEach((a2) => { a2.buffs = a2.buffs || {}; a2.buffs.infusedElement = Object.assign({}, communionEntry); });
    const label = chosen.charAt(0).toUpperCase() + chosen.slice(1);
    lines.push(`${node.name} infuses the whole party with ${label}, for ${cfg.turns} round(s).`);
  }
  // Elementist's Cataclysm (capstone, 24 Dec): "Triggers a reaction on
  // every enemy carrying one of your elemental statuses, at +25%/40%."
  // Unlike the passive (Elemental Reaction), there's no second incoming
  // element to compare against here -- this reads as "detonate
  // whatever's already out there," so every qualifying enemy (any of
  // ITS OWN player-applied elemental statuses) takes pctByRank of the
  // player's own Magic directly, and that one status is consumed.
  // Conduction/Flash Freeze are deliberately NOT re-checked here
  // (flagged: Cataclysm has no incoming element of its own to pair
  // against the consumed status the way a real hit does) -- a
  // simplification, not an oversight.
  if (a.triggersElementistReactionOnEveryMarked) {
    const cfg = a.triggersElementistReactionOnEveryMarked;
    const pct = cfg.pctByRank[Math.min(rank, cfg.pctByRank.length) - 1];
    const magic = effectiveMagic(state);
    let anyTriggered = false;
    for (const markedSlot of state.combat.enemies.slice()) {
      if (!state.combat || !markedSlot.alive || !markedSlot.statuses) continue;
      const statusId = Object.keys(markedSlot.statuses).find((id) => {
        if (!enemyStatusOwnedBy(markedSlot, id, "player")) return false;
        const def = getStatusEffect(id);
        return def && def.damageType && ELEMENTIST_ELEMENTS.includes(def.damageType);
      });
      if (!statusId) continue;
      anyTriggered = true;
      const consumedLabel = (getStatusEffect(statusId) || {}).name || statusId;
      delete markedSlot.statuses[statusId];
      const amount = Math.max(1, Math.round(magic * pct));
      const idx = state.combat.enemies.indexOf(markedSlot);
      const tick = resolveEnemyDotTick(state, markedSlot, idx, "tickStatusEnemy", (c, edmg) => `${withThe(c.name, true)}'s ${consumedLabel} detonates for ${edmg} damage.`, state.combat.activeIndex, amount, "elementist_cataclysm");
      lines.push(...tick.lines);
    }
    if (!anyTriggered) lines.push("Nothing out there is primed to react.");
  }
  // Warding's Dispel (23 Dec): removes one ("which" omitted -- the most
  // recently applied, removeEnemySelfBuff's own documented default) or
  // every (rank 2) active self-buff from the active enemy -- reuses
  // removeEnemySelfBuff/removeAllEnemySelfBuffs (Tier 2 item 1,
  // combat.js, built with this exact ability in mind: "Boss flags:
  // ...Dispel on boss buffs" means an ordinary boss self-buff IS
  // removable, confirmed via isBossKitAbilityProtected's own header --
  // nothing here special-cases a boss). `creature` here is already
  // getCombatCreature(state)'s own creatureObj; selfBuffs lives on the
  // SLOT, not creatureObj, so this reads activeEnemySlot(state.combat)
  // directly rather than the passed-in `creature` param.
  if (a.dispelEnemy) {
    const enemySlot = activeEnemySlot(state.combat);
    const removeAll = rank >= 2;
    const removed = removeAll ? removeAllEnemySelfBuffs(enemySlot) : [removeEnemySelfBuff(enemySlot)].filter(Boolean);
    if (!removed.length) {
      lines.push(`${withThe(creature.name, true)} has no active self-buff to strip away.`);
    } else {
      lines.push(removeAll
        ? `${node.name} tears every active self-buff from ${withThe(creature.name, false)}.`
        : `${node.name} strips a self-buff from ${withThe(creature.name, false)}.`);
      // Kabal Inquisitor's Siphon Ward (24 Dec): "when Dispel removes a
      // buff, you gain a barrier of 10/15% of your max Health." Fires
      // ONCE per successful Dispel cast that removed at least one buff,
      // not once per buff removed -- the doc's "a buff," singular, reads
      // as "a successful Dispel," not a per-buff multiplier (removeAll
      // can strip several at once); flagged as an interpretation. Same
      // grantTempHealthBuffer/barrierStrengthMultiplier primitive every
      // other barrier in this engagement already uses.
      const siphonWardRank = state.learnedNodes && state.learnedNodes.siphon_ward;
      if (siphonWardRank) {
        const pct = [0.10, 0.15][Math.min(siphonWardRank, 2) - 1];
        const amount = Math.max(1, Math.round(state.maxHealth * pct * barrierStrengthMultiplier(state)));
        grantTempHealthBuffer(state.combat.player, amount);
        lines.push(`Siphon Ward wraps you in ${amount} Temporary Health.`);
      }
    }
  }
  // Kabal Inquisitor's Edict of Silence capstone (24 Dec): "every
  // enemy's ability cooldowns go up by 1/2 rounds." Same
  // raiseEnemyAbilityCooldown primitive Suppress's own onHitChanceEffect
  // uses (actions.js), looped over every LIVING enemy's own
  // creatureObj.actives -- a safe no-op for any enemy with none.
  if (a.raiseAllEnemyCooldownsByRank) {
    const amount = a.raiseAllEnemyCooldownsByRank[Math.min(rank, a.raiseAllEnemyCooldownsByRank.length) - 1];
    let any = false;
    for (const enemy of state.combat.enemies) {
      if (!enemy.alive) continue;
      for (const id of (enemy.creatureObj && enemy.creatureObj.actives) || []) {
        if (raiseEnemyAbilityCooldown(enemy, id, amount).applied) any = true;
      }
    }
    lines.push(any ? `${node.name} unravels every enemy's readiness at once.` : `${node.name} finds nothing left to delay.`);
  }
  // Hedgecraft's Purloin (24 Dec): "steal one/two active self-buffs
  // from an enemy onto yourself." Same removeEnemySelfBuff primitive
  // dispelEnemy just above already uses -- the doc's own verb is
  // "steal," so the enemy loses it the same way Dispel does, just
  // redirected onto the player's playerBuffs bag instead of discarded.
  // Filtered to amount > 0 since enemy.selfBuffs also carries an
  // enemy's own self-DEBUFFs (applyEnemySelfModifier's comment) through
  // the identical array; stealing one of those would hand the player a
  // debuff. "One/two" with no stated ordering preference reads as
  // "repeat the single steal, up to count times," each pass taking
  // whichever qualifying entry removeEnemySelfBuff's own default (no
  // filterFn beyond the amount check) returns.
  if (a.purloinEnemy) {
    const enemySlot = activeEnemySlot(state.combat);
    const count = a.purloinEnemy.countByRank[Math.min(rank, a.purloinEnemy.countByRank.length) - 1];
    let stolen = 0;
    for (let i = 0; i < count; i++) {
      const buff = removeEnemySelfBuff(enemySlot, (b) => b.amount > 0);
      if (!buff) break;
      const existing = state.combat.player.playerBuffs[buff.stat];
      state.combat.player.playerBuffs[buff.stat] = { amount: Math.max(existing ? existing.amount : 0, buff.amount), turns: buff.turnsLeft };
      stolen++;
    }
    lines.push(stolen > 0
      ? `${node.name} tears ${stolen > 1 ? "buffs" : "a buff"} from ${withThe(creature.name, false)} and onto yourself.`
      : `${withThe(creature.name, true)} has no active self-buff to steal.`);
  }
  // Hedgecraft's Flash (24 Dec): "a blinding flare: one enemy is
  // Disoriented for 1/2 rounds" -- a pure status-only utility active,
  // no damage roll. New generic field (inflictOnEnemy) since every
  // other member of this function is a buff/heal/cleanse/dispel, none
  // a hostile status; routes through applyEnemyStatus (enemystatus.js),
  // "the one function every enemy-side status application goes
  // through" per its own header -- immunity/boss control resistance
  // are both automatic.
  if (a.inflictOnEnemy) {
    const cfg = a.inflictOnEnemy;
    const turns = cfg.turnsByRank[Math.min(rank, cfg.turnsByRank.length) - 1];
    const enemySlot = activeEnemySlot(state.combat);
    const result = applyEnemyStatus(enemySlot, cfg.status, { turns, appliedBy: "player" });
    const def = getStatusEffect(cfg.status);
    const label = def ? def.name : cfg.status;
    lines.push(result.applied ? `${node.name} dazzles ${withThe(creature.name, false)} -- ${label}.` : `${withThe(creature.name, true)} resists the flare.`);
  }
  // Kabal Discipline's Counterspell (23 Dec): arms a plain boolean
  // reaction flag, consumed the next time resolveEnemySingleTargetAttempt
  // sees a real enemy abilityCtx (combat.js, that function's own
  // header). A dedicated field rather than selfTimedField -- this is
  // consumed on the triggering event, not decayed by round count, the
  // same "one-off boolean flag" shape pendingConduitAscendantChoice/
  // tempHealthPlacedByMage already use. Cleared unconsumed at the start
  // of the player's own next turn (beginTurn) if no qualifying enemy
  // ability came first, matching "this round" in the doc.
  if (a.counterspellArm) {
    state.combat.player.counterspellArmed = true;
    lines.push(`${node.name} wreathes your senses -- the next enemy ability aimed at your party will be unraveled before it lands.`);
  }
  // Necromancer's Rot (24 Dec): "every enemy in a row gets Blight;
  // rank 2 also Corpse Rot" -- a new generic row-scoped sibling of
  // inflictOnEnemy above (that one is single-target only), reusing the
  // SAME applyEnemyStatus entry point. "corpse_rot" is a pre-existing
  // STATUS_EFFECTS entry (enemyabilities.js, used today by Putrid Bite/
  // Putrid Burst) -- a coincidental name match with the doc's own Rot
  // rank 2, not built for this, but already a complete, independent
  // Def debuff with no DoT, so it stacks alongside Blight's own DoT+
  // debuff rather than replacing it.
  if (a.inflictOnEnemyRow) {
    const cfg = a.inflictOnEnemyRow;
    const statuses = cfg.statusesByRank[Math.min(rank, cfg.statusesByRank.length) - 1];
    const activePos = activeEnemySlot(state.combat).position;
    const row = activePos && activePos[0];
    // Bug fix (2 Jan 2027), Bug 101: "blight" carries a DoT
    // (STATUS_EFFECTS.blight's own dot.pctMaxHp), but applyEnemyStatus
    // never read that field for an enemy target (enemystatus.js's own
    // header is explicit it's party-only) -- every OTHER caller that
    // lands a DoT status on an enemy computes its own flat dotPerTurn
    // (Bug 46/56's "20% of the hit" convention), but Rot has no hit at
    // all to take a % of; it's a pure row-wide status application.
    // No doc gives Rot's own DoT a number independent of a hit, so
    // this scales off the player's Magic the same way this tree's own
    // Raise Sul-Keth/Ossuary already convert Magic into a flat combat
    // number (atkPct * magic) -- 20%/30% by rank, a judgment call
    // flagged here rather than guessed silently; a different number
    // may have been intended.
    const blightDotPctByRank = [0.20, 0.30];
    const blightDotPerTurn = Math.max(1, Math.round(stat(state, makePlayerCombatant(state), "magic") * blightDotPctByRank[Math.min(rank, blightDotPctByRank.length) - 1]));
    let anyApplied = false;
    for (const enemySlot of state.combat.enemies) {
      if (!enemySlot.alive || !enemySlot.position || enemySlot.position[0] !== row) continue;
      for (const statusId of statuses) {
        const result = applyEnemyStatus(enemySlot, statusId, { appliedBy: "player", dotPerTurn: statusId === "blight" ? blightDotPerTurn : undefined });
        if (result.applied) anyApplied = true;
      }
    }
    lines.push(anyApplied ? `${node.name} spreads grave-cold rot through the row.` : `The row resists the rot.`);
  }
  // Plague Doctor's Bitter Cure (24 Dec): "removes one status from a
  // friendly and puts it on an enemy; rank 2, two statuses" -- moves
  // the FIRST N eligible statuses off the resolved friendly (ally, or
  // self when no ally was named -- the same resolution healFriendly/
  // cleanseFriendly already use), in whatever order Object.keys
  // happens to return them (no "pick which one" sub-command exists
  // anywhere in this engine's own tree-ability parsing). generalOnly
  // filters to STATUS_EFFECTS' own new `general` flag (enemyabilities.js,
  // "Bitter Cure moves only general statuses" -- the doc's own proposed
  // rule). moveStatusOntoEnemy is Tier 2 item 1's own primitive, built
  // with this exact ability named in its header comment.
  if (a.moveStatusToEnemy) {
    const cfg = a.moveStatusToEnemy;
    const count = cfg.countByRank[Math.min(rank, cfg.countByRank.length) - 1];
    const enemySlot = activeEnemySlot(state.combat);
    const bag = ally ? (ally.statuses || {}) : (state.combat.player.playerStatuses || {});
    const eligible = Object.keys(bag).filter((id) => !cfg.generalOnly || (getStatusEffect(id) || {}).general);
    const chosen = eligible.slice(0, count);
    const movedIds = [];
    for (const statusId of chosen) {
      const result = moveStatusOntoEnemy(ally || state, ally ? "ally" : "player", statusId, enemySlot, "player", node.name);
      if (result.applied) movedIds.push(statusId);
    }
    lines.push(movedIds.length
      ? `${node.name} draws the sickness from ${ally ? ally.name : "you"} and lashes it onto ${withThe(creature.name, false)}.`
      // Bug fix (2 Jan 2027), Bug 105: withThe only ever returns the
      // article + name ("The Kessa Vire") -- this line never added a
      // verb after it for the ally case, reading "The Kessa Vire
      // nothing to cure." The self case already reads correctly
      // ("You have nothing to cure.") since "You have" bakes its own
      // verb in.
      : `${ally ? `${withThe(ally.name, true)} has` : "You have"} nothing to cure.`);
    lines.push(...maybeTriggerBloodletting(state, ally, movedIds));
  }
  // Plague Doctor's Pandemic (24 Dec capstone): "copies every status of
  // yours on one enemy onto every other enemy, at 50%/75% of the
  // remaining duration." copyStatusOntoEnemy is Pandemic's own named
  // precedent in Tier 2 item 1's header (enemystatus.js); the source
  // entry is deliberately left in place (unlike Bitter Cure's move) so
  // the marked enemy keeps every status it already had.
  if (a.copyStatusesToOtherEnemies) {
    const cfg = a.copyStatusesToOtherEnemies;
    const durationScale = cfg.durationScaleByRank[Math.min(rank, cfg.durationScaleByRank.length) - 1];
    const sourceSlot = activeEnemySlot(state.combat);
    const sourceIds = Object.keys(sourceSlot.statuses || {}).filter((id) => sourceSlot.statuses[id].appliedBy === "player");
    let anyCopied = false;
    for (const destSlot of state.combat.enemies) {
      if (!destSlot.alive || destSlot === sourceSlot) continue;
      for (const statusId of sourceIds) {
        const result = copyStatusOntoEnemy(sourceSlot, "enemy", statusId, destSlot, "player", node.name, durationScale);
        if (result.applied) anyCopied = true;
      }
    }
    lines.push(anyCopied
      ? `${node.name} unleashes every sickness clinging to ${withThe(creature.name, false)} across the whole enemy line.`
      : `${withThe(creature.name, true)} carries nothing of yours to spread.`);
  }
  // Plague Doctor's Transfusion (24 Dec): "you lose 10% of your max
  // Health; a friendly heals 20%/30% of its max Health" -- applySelfHealthCost
  // is Volatility's own established self-cost primitive (Deepfire
  // Alchemy); guarded the same way useTreeAbility's own Volatility
  // overflow branch is (if the cost itself ends the fight, state.combat
  // goes null and there's no one left to heal).
  if (a.selfHealthCostThenHealFriendly) {
    const cfg = a.selfHealthCostThenHealFriendly;
    const healPct = cfg.healPctByRank[Math.min(rank, cfg.healPctByRank.length) - 1];
    const costAmount = Math.max(1, Math.round(state.maxHealth * cfg.costPct));
    lines.push(...applySelfHealthCost(state, costAmount));
    if (state.combat && state.health > 0) {
      const healTarget = ally || state;
      const role = ally ? "ally" : "player";
      const rawAmount = Math.max(1, Math.round(healTarget.maxHealth * healPct));
      const { healed, lines: hLines } = healFighter(healTarget, role, rawAmount, `tree:${node.id}`, { state });
      lines.push(ally ? `${node.name} mends ${ally.name}'s wounds, recovering ${healed} Health.` : `${node.name} mends your own wounds, recovering ${healed} Health.`);
      lines.push(...hLines);
    }
  }
  // Necromancer's Raise Sul-Keth/Ossuary (24 Dec): both raise one or
  // more skeletons from this fight's own unused corpses (summons.js
  // §1.7, built well before Necromancer existed, explicitly for this
  // -- recordCorpse/raiseCorpseAsSkeleton/raiseCorpsesAsSkeletons).
  // Health/Attack are computed here (the ability's own formula), per
  // createSummon's own contract that it has no opinion on ability-
  // specific numbers. "Attack equal to X% of your Magic" (doc, Raise
  // Sul-Keth) -- Necromancer has no weapon-scaling kit, so this reads
  // off the player's Magic stat directly, same stat Withering Touch's
  // own magicPctByRank scales off.
  if (a.raiseSkeletonFromCorpse) {
    const cfg = a.raiseSkeletonFromCorpse;
    const healthPct = cfg.healthPctByRank[Math.min(rank, cfg.healthPctByRank.length) - 1];
    const atkPct = cfg.atkPctByRank[Math.min(rank, cfg.atkPctByRank.length) - 1];
    const maxHealth = Math.max(1, Math.round(state.maxHealth * healthPct));
    const atk = Math.max(1, Math.round(stat(state, makePlayerCombatant(state), "magic") * atkPct));
    const result = raiseCorpseAsSkeleton(state, { name: "Sul-Keth", health: maxHealth, maxHealth, atk });
    lines.push(...result.lines);
  }
  // Ossuary (24 Dec): "raise a skeleton from every enemy that has died
  // this fight (up to 3)... at 50%/70% power" -- the doc gives Ossuary
  // no separate Health/Attack base to scale a "power" multiplier
  // against (it's a standalone capstone row, not a modifier on Raise
  // Sul-Keth), so this reads "50%/70% power" as Ossuary's own complete
  // Health/Attack formula -- 50/70% of max Health and Magic directly,
  // the same shape Raise Sul-Keth's own two fields use. Flagged to
  // Tyler in this commit message in case a different composition
  // (e.g. 50/70% of Raise Sul-Keth's own rank-2 numbers) was intended.
  if (a.raiseSkeletonsFromAllCorpses) {
    const cfg = a.raiseSkeletonsFromAllCorpses;
    const healthPct = cfg.healthPctByRank[Math.min(rank, cfg.healthPctByRank.length) - 1];
    const atkPct = cfg.atkPctByRank[Math.min(rank, cfg.atkPctByRank.length) - 1];
    const maxHealth = Math.max(1, Math.round(state.maxHealth * healthPct));
    const atk = Math.max(1, Math.round(stat(state, makePlayerCombatant(state), "magic") * atkPct));
    const result = raiseCorpsesAsSkeletons(state, cfg.maxCount, { name: "Sul-Keth", health: maxHealth, maxHealth, atk, expiresInRounds: cfg.expiresInRounds });
    lines.push(...result.lines);
  }
  // Summoner's Summon Construct (Mage advanced, 24 Dec, "once per
  // fight"): Twin Sentinels (any rank, see its own bare-passive node)
  // doubles the cast's own count to 2 -- summonConstructsForPlayer's
  // own header (combat.js) explains why a resummon later never passes
  // 2 itself.
  if (a.summonConstructForPlayer) {
    const twinRank = (state.learnedNodes && state.learnedNodes.twin_sentinels) || 0;
    lines.push(...summonConstructsForPlayer(state, twinRank > 0 ? 2 : 1));
  }
  // Summoner's Bind Familiars (Mage advanced, 24 Dec, "once per
  // fight"): summonFamiliarsForPlayer (combat.js) folds in Swarm of
  // Echoes' own "+1 familiar" directly, reading rank off `rank` here
  // (Bind Familiars' own learned rank, 1 or 2 -- "1/2 familiars").
  if (a.summonFamiliarsForPlayer) {
    lines.push(...summonFamiliarsForPlayer(state, rank));
  }
  // Hunt Master's Hunter's Mark (24 Dec): stores the CURRENT active
  // enemy's own slot index (not a creature reference) as the Marked
  // target's permanent identity for the fight -- see combat.player's
  // own huntersMarkTargetIndex field comment for why an index, not an
  // object reference, is the right persistence shape here.
  if (a.huntersMark) {
    if (!state.combat.enemies[state.combat.activeIndex] || !state.combat.enemies[state.combat.activeIndex].alive) {
      lines.push(`There's nothing here to Mark.`);
    } else {
      state.combat.player.huntersMarkTargetIndex = state.combat.activeIndex;
      lines.push(`You Mark ${withThe(activeEnemySlot(state.combat).creatureObj.name, false)} -- your every strike against it will find true.`);
    }
  }
  // Hunt Master's Coordinated Strike (24 Dec): doc wording is "Call an
  // ally to strike with you this round; ally deals 50%/75% of their
  // own normal attack as bonus damage" -- read as a damage-REDIRECT
  // (a flat bonus sized off the ally's own Attack stat, added to the
  // PLAYER's own hit), not the free-action primitive (Tier 2 item 7,
  // which grants the PLAYER an extra action, never an ally's), since
  // "X% of THEIR OWN attack AS bonus damage" names a quantity derived
  // from the ally, the same phrasing shape Spiked Plating's "X% of the
  // damage your Plating absorbed" already uses for an unambiguous
  // redirect. Flagged to Tyler in this tree's own commit message in
  // case "ally strikes with you" was meant as a literal extra ally
  // turn instead. Picks the first living ally deterministically (no
  // "choose an ally" tail exists on any parser command today); a no-op
  // with its own line if the player is solo.
  if (a.coordinatedStrike) {
    const allies = aliveAllies(state);
    if (!allies.length) {
      lines.push(`You have no one to call on.`);
    } else {
      const chosenAlly = allies[0];
      const pct = a.coordinatedStrike.pctByRank[Math.min(rank, a.coordinatedStrike.pctByRank.length) - 1];
      const bonus = Math.max(1, Math.round(stat(state, makeAllyCombatant(chosenAlly), "atk") * pct));
      state.combat.player.pendingCoordinatedStrikeBonusDmg = bonus;
      lines.push(`You call out to ${chosenAlly.name} -- the two of you strike as one.`);
    }
  }
  // Hunt Master's Run Them Down (24 Dec capstone): opens the 3-round
  // guaranteed-hit/guaranteed-crit window, read by rollToHitPlayerActor
  // (pipeline.js) and critMultiplier/peekPlayerCritChance (combat.js) --
  // see those call sites' own comments. Its OWN bespoke shape, not
  // selfTimedField, since it needs the additional "only vs the Marked
  // target" gate neither of selfTimedField's existing riders carries.
  if (a.runThemDown) {
    state.combat.player.runThemDownTurns = a.runThemDown.turns;
    lines.push(`You run the Marked target down -- for ${a.runThemDown.turns} rounds, your attacks against it cannot miss, and always find the kill-spot.`);
  }
  return lines;
}
// Warding's Steady Will (23 Dec): "your barriers are 10/20/30%
// stronger" -- read by name, directly, inside the shared
// tempHealthFriendly/tempHealthParty branches above (same established
// convention as Strong Brew's own actionIdInFlight read inside a shared
// calculateDamage.outgoing dispatch, or Skrel's read inside
// mitigateAndApplyHitOnPlayer): harmless/no-op for every other class's
// own barrier-granting ability (Tonics' Bracing Salve), since no
// Apothecary player ever has a node literally named steady_will (M8's
// own naming audit guarantees node ids are globally unique).
function barrierStrengthMultiplier(state) {
  const rank = (state.learnedNodes && state.learnedNodes.steady_will) || 0;
  return 1 + [0, 0.10, 0.20, 0.30][Math.min(rank, 3)];
}
// Warding's Retaliating Ward (23 Dec): "when a barrier you placed
// breaks, the attacker takes 40/60/80% Magic damage in your element."
// Scoped to applyAndReact's own enemy-actor branch (both the player-
// target and ally-target halves) -- the main, overwhelming-majority
// path for "an enemy hits the player/an ally" -- NOT the flee-hit
// (combat.js) or riposte-counter-hit (pipeline.js) edge cases, both of
// which call mitigateAndApplyHitOnPlayer/consumeTempHealthBuffer from a
// context this function can't reach without threading an attacker
// reference through several more call sites for a genuinely rare case.
// Flagged in this tree's own commit as a deliberate, narrow scope
// decision, not a silent gap. "Broke" = tempBefore was a real,
// Mage-placed barrier (tempHealthPlacedByMage) and it's fully gone
// after this hit's own absorption.
function triggerRetaliatingWardIfBarrierBroke(state, holder, tempBefore, attackerSlot) {
  if (!(tempBefore > 0) || (holder.tempHealth || 0) > 0 || !holder.tempHealthPlacedByMage) return [];
  const rank = state.learnedNodes && state.learnedNodes.retaliating_ward;
  if (!rank) return [];
  holder.tempHealthPlacedByMage = false;
  const enemyIndex = state.combat.enemies.indexOf(attackerSlot);
  if (enemyIndex < 0) return [];
  const pct = [0.40, 0.60, 0.80][Math.min(rank, 3) - 1];
  const amount = Math.max(1, Math.round(state.magic * pct));
  const attackerName = attackerSlot.creatureObj.name;
  return reflectDamageToAttacker(state, attackerSlot, enemyIndex, amount, (creatureArg, edmg) => `Your shattered ward lashes back at ${withThe(attackerName, false)} for ${edmg} damage.`).lines;
}

// Juggernaut's Spiked Plating (24 Dec): "melee attackers take 10/20% of
// the damage your Plating absorbed." Same real-path scope as
// Retaliating Ward just above (applyAndReact's enemy-actor branch,
// pipeline.js only -- not the flee-hit/riposte-counter edge cases,
// same documented reason). `absorbed` is the CALLER's own tempBefore-
// minus-tempAfter diff -- this function has no tempHealthPlacedByMage-
// style marker to check, since Plating has no second real tempHealth
// source on a Warrior to distinguish from. melee-only (action.delivery
// === "melee"), matching the doc's own wording and the existing
// "melee-reaction family never triggers off a spell" convention
// (Barbed Hide/Quills, rollPlayerDamage's own header).
function triggerSpikedPlatingIfMelee(state, absorbed, attackerSlot, action) {
  if (!(absorbed > 0) || !action || action.delivery !== "melee") return [];
  const rank = state.learnedNodes.spiked_plating || 0;
  if (rank < 1) return [];
  const enemyIndex = state.combat.enemies.indexOf(attackerSlot);
  if (enemyIndex < 0) return [];
  const pct = [0.10, 0.20][Math.min(rank, 2) - 1];
  const amount = Math.max(1, Math.round(absorbed * pct));
  const attackerName = attackerSlot.creatureObj.name;
  return reflectDamageToAttacker(state, attackerSlot, enemyIndex, amount, (creatureArg, edmg) => `Your Plating bristles with spikes -- ${withThe(attackerName, false)} takes ${edmg} damage for the strike.`).lines;
}

// Remedies (23 Dec): clears every active combat status off a
// friendly -- self clears playerStatuses, an ally
// clears ally.statuses, the REAL in-combat ally status bag (Bleed/
// Venom/Pinned -- see combat.js's own header on applyAllyStatus).
function cleanseFriendlyStatuses(state, ally, abilityName) {
  if (!ally) {
    const cleared = Object.keys(state.combat.player.playerStatuses);
    cleared.forEach((s) => delete state.combat.player.playerStatuses[s]);
    return [...(cleared.length ? [`${abilityName} clears you: ${cleared.join(", ")}.`] : [`${abilityName}, but nothing needed clearing on you.`]), ...maybeTriggerBloodletting(state, null, cleared)];
  }
  if (!ally.statuses) ally.statuses = {};
  const cleared = Object.keys(ally.statuses);
  cleared.forEach((s) => delete ally.statuses[s]);
  return [...(cleared.length ? [`${abilityName} clears ${ally.name}: ${cleared.join(", ")}.`] : [`${abilityName}, but nothing needed clearing on ${ally.name}.`]), ...maybeTriggerBloodletting(state, ally, cleared)];
}
// Plague Doctor's Bloodletting (24 Dec): "Removing Bleeding or Venom
// from a friendly also heals it 10%" -- a passive reaction to ANY
// removal of those two specific statuses, not an active of its own, so
// it hooks the two real removal points instead (this function, for a
// blanket cleanse -- Field Triage/Panacea/Purge -- and Bitter Cure's
// own moveStatusToEnemy branch below, the only other place a status is
// ever deliberately stripped off a friendly). healFighter is called
// directly (not through healOnEvent, which only ever heals ctx.holder)
// since the healed target here is whichever friendly was just
// cleansed, which can be an ally while the caster (Bloodletting's own
// owner) is always the player.
function maybeTriggerBloodletting(state, ally, removedStatusIds) {
  if (!(state.learnedNodes && state.learnedNodes.bloodletting > 0)) return [];
  if (!removedStatusIds.includes("bleed") && !removedStatusIds.includes("venom")) return [];
  const target = ally || state;
  const role = ally ? "ally" : "player";
  const amount = Math.max(1, Math.round(target.maxHealth * 0.10));
  const { healed, lines } = healFighter(target, role, amount, "bloodletting", { state });
  if (healed <= 0) return lines;
  return [`Bloodletting mends ${ally ? ally.name : "you"} for ${healed} Health as the sickness leaves.`, ...lines];
}

// applyApothecaryAbilityEffect (the legacy Knowledge-gated kit's own
// stat-buff/cleanse resolver) was removed here along with
// useApothecaryAbility/APOTHECARY_ABILITIES (24 Dec, second Knowledge-
// gated-legacy removal pass) -- apothecaryPotencyMultiplier was that
// function's ONLY caller, and the level-15 "Attendant's Instinct vs.
// Self-Reliant" choice prompt (parser.js's cmdChoose/
// pendingApothecaryLevel15Choice, state.js's own level-15 trigger) was
// how a player set the flags apothecaryPotencyMultiplier read -- both
// removed outright, 25 Dec, Tyler's own follow-up ruling, since the
// REAL, current +20% healing-potency bonus those two names refer to
// lives entirely in the Remedies tree nodes' own independent
// heal.outgoing modifier entries (js/data/abilitytrees.js, gated on
// learnedNodes) and always did -- this flag-based mechanism was a
// pre-ability-tree duplicate of the same idea, never load-bearing once
// the real tree nodes existed.
