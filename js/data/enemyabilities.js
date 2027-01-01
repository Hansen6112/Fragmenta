/*
 * FRAGMENTA — Enemy Abilities
 * From the Fragmenta Master Enemy Codex's per-family "Appendix A – Ability
 * Specifications": named Passive/Active abilities a BESTIARY creature can
 * carry via its own `passives`/`actives` arrays (ids into ENEMY_ABILITIES
 * below). Purely data + tiny pure helpers here — resolution lives in
 * engine/combat.js (resolveEnemyActiveAbility for actives; the passive
 * hooks threaded through resolveEnemyRetaliation/beginTurn/applyPlayerDamage
 * for the rest), the same data/engine split as data/tactics.js and
 * data/elementabilities.js on the player's own side.
 *
 * This is deliberately NOT a 1:1 transcription of every nuance in the
 * codex. Some passives still have no engine code, and
 * the shared ones in engine/enemypassives.js are switched on for normal
 * enemies only (tools/audit.js lists every passive that does nothing, and
 * fails if a normal enemy has one). A few codex mechanics (mid-fight summoning more
 * packmates, an instant-execute clause, "reforms on death") are authored
 * per-ability below only where a batch actually needs them, added
 * incrementally rather than pre-built speculatively.
 */

// ---- Player-facing status effects (an enemy's ability can apply these to
// the player; ticked in engine/combat.js's beginTurn alongside the
// existing enemy-side burn/bleed, and read by effectivePlayerAgility/
// effectivePlayerAccuracy/effectivePlayerInitiative below). `stackable`
// ones (Bleed, Constrict) add another stack up to `maxStacks`, refreshing
// every stack's own duration; everything else simply refreshes duration on
// reapplication, per the codex's own repeated "does not stack; reapplication
// refreshes the duration" wording.
// Plague Doctor's Bitter Cure (24 Dec): "moves only general statuses" --
// the doc's own term for statuses usable by many sources (Bleeding,
// Pinned, Chilled, its own three examples) as opposed to ones built for
// one specific enemy ability/tree node (sang_sec_exposed_weakness,
// sunder_armor_r1/r2, creeping_dread, relentless_tracking_r1/r2, ...).
// No such distinction existed before this tree needed one -- `general:
// true` marks every entry below that fits the doc's own definition,
// classified by inspecting each entry's own surrounding comment for a
// name tying it to one specific ability; entries with no such comment
// (the originals, predating this whole engagement) are general by
// construction. Read only by Bitter Cure's own dispatch (combat.js);
// every other consumer of STATUS_EFFECTS/getStatusEffect is unaffected.
const STATUS_EFFECTS = {
  bleed: { name: "Bleeding", general: true, dot: { pctMaxHp: 0.05 }, stackable: true, maxStacks: 3, turns: 2, damageType: "slashing" },
  // Content Load handoff §3, T7 (off by default): Venom becomes stacking
  // (max 3); Poison (sang_iag_poison, below) becomes non-stacking with a
  // -10% Atk/Acc debuff. Both changes are real behavior changes for
  // abilities that already inflict these TODAY (venomous_sting, Veiled
  // Executor's Poisoned Edge, ...), unconditioned by anything else at
  // their own call sites -- so they can't just be edited in place
  // without breaking "switch off, parity" for every one of those
  // existing fights. `v2` holds the switch-on overrides; getStatusEffect
  // (below) merges them in only when DAMAGE_TYPES_V2 is on, leaving the
  // base entry (today's actual behavior) untouched for the switch-off
  // path, same convention as everywhere else in this file branches on
  // the switch at the point of USE rather than in the static table
  // (DAMAGE_TYPES_V2 isn't even defined yet when this object literal
  // itself evaluates -- js/data/damagetypes.js loads after this file).
  venom: { name: "Venomed", general: true, dot: { pctMaxHp: 0.02 }, stackable: false, turns: 3, damageType: "poison", v2: { stackable: true, maxStacks: 3 } },
  burning: { name: "Burning", general: true, dot: { pctMaxHp: 0.04 }, stackable: false, turns: 2, damageType: "fire" },
  // Old Magic's Arcane Bleed (24 Dec): "elemental hits also apply a
  // 3-round DoT worth 15%/25% of the hit" -- a fraction of THAT HIT's
  // own damage, not a flat %-of-max-Health like every entry above, so
  // dot.pctMaxHp is left at 0 here and unused for an enemy target
  // (enemystatus.js's own header: "never read for an enemy") -- the
  // inflicting hook (pipeline.js, calculateDamagePlayerActor) always
  // passes an explicit dotPerTurn computed from that hit's own edmg.
  // damageType is a fixed "force" rather than whichever element
  // actually triggered it (no per-instance damageType override exists
  // on this table -- flagged rather than built, since the doc names no
  // required flavor for this DoT's own tick line).
  arcane_bleed: { name: "Arcane Bleed", dot: { pctMaxHp: 0 }, stackable: false, turns: 3, damageType: "force" },
  // Content Load handoff §3, T8 (off by default): Chilled escalates to
  // Frozen (below) at the end of its own 2nd turn, via the same
  // escalatesAt/escalatesTo fields Drowsy/Constrict already carry --
  // dispatched in tickPlayerStatuses (js/engine/combat.js), gated by the
  // switch there, not here (same reasoning as venom/sang_iag_poison's v2
  // above: Chilled already gets inflicted today, unconditionally, by
  // frost_bite/dra_cleave/dra_frostbite_brand).
  // Elementist's Catalyst Vial/Elemental Reaction (24 Dec): damageType
  // added here -- predates the damageType-per-status convention
  // corrosion/shocked/drenched/crushed/obscured already carry (below),
  // never needed until Elemental Reaction's own "one of your elemental
  // statuses" check (modifiers.js's elementistReactiveStatusId) needed a
  // real tag to read. Frost, matching every existing inflictor's own
  // flavor (frost_bite/dra_cleave/dra_frostbite_brand) and Flash
  // Freeze's own doc text ("Drenched + Frost").
  chilled: { name: "Chilled", general: true, debuff: { agi: -10 }, stackable: false, turns: 2, escalatesAt: 2, escalatesTo: "frozen", damageType: "frost" },
  // T8: Frost Wolf's own signature status (per the Reference's roster)
  // and the Decisions Addendum's Ice Elemental variant both land here.
  // Codex values: Initiative -10, Accuracy -5 for 2 turns.
  // Damage Types Step 4, A1 (Tyler, 12 Nov, approved): Frozen must be
  // strictly worse than Chilled, not a lateral swap -- keeps Chilled's
  // own Agility -10 and adds Speed -10 / Accuracy -5 on top, so
  // escalating never takes a penalty away.
  frozen: { name: "Frozen", general: true, debuff: { agi: -10, spd: -10, acc: -5 }, stackable: false, turns: 2 },
  slowed: { name: "Slowed", general: true, debuff: { spdPct: -0.2, agiPct: -0.1 }, stackable: false, turns: 2 },
  constrict: { name: "Constricted", general: true, debuff: { agi: -5 }, stackable: true, maxStacks: 4, turns: 99, escalatesAt: 4, escalatesTo: "restrained" },
  restrained: { name: "Restrained", general: true, debuff: { agi: -20 }, stackable: false, turns: 2 },
  pinned: { name: "Pinned", general: true, debuff: { spd: -20, agi: -15, acc: -10 }, stackable: false, turns: 2 },
  buried: { name: "Buried", general: true, debuff: { acc: -20 }, stackable: false, turns: 1 },
  // Hunt Master's Relentless Tracking (24 Dec): "crits against a Marked
  // target apply a stacking -5%/-8% Defense debuff, max 3 stacks" --
  // the per-stack magnitude differs by the player's own learned rank,
  // which a single stackable entry can't express (enemyStatusPctStatTotal,
  // enemystatus.js, multiplies ONE static debuff.defPct by entry.stacks),
  // so rank 1 and rank 2 are two separate ids; the inflicting hook
  // (combat.js) picks whichever one the player's actual rank calls for.
  // turns: 99 (effectively permanent for the fight, same convention
  // Constricted/Blight Seed already use) -- the doc gives no expiry,
  // only a 3-stack ceiling.
  relentless_tracking_r1: { name: "Relentless Tracking", debuff: { defPct: -0.05 }, stackable: true, maxStacks: 3, turns: 99 },
  relentless_tracking_r2: { name: "Relentless Tracking", debuff: { defPct: -0.08 }, stackable: true, maxStacks: 3, turns: 99 },
  // Drowsy -> Asleep's own escalation (applyEnemyStatus, enemystatus.js)
  // was already wired (a SECOND Drowsy application escalates it, not
  // stackable so no count needed). Bug fix (2 Jan 2027), Bug 58: Asleep
  // itself used to carry no real effect (debuff: {} only) -- escalating
  // into it made the enemy strictly BETTER off than staying Drowsy, the
  // opposite of the doc's intent. consumedByAction (same flag Stunned
  // already carries) now wires Asleep to consumeEnemySleepCharge
  // (enemystatus.js) -- skips the enemy's entire next action -- and
  // guaranteed-crit against it (critMultiplier/peekPlayerCritChance,
  // combat.js), per Tyler's own call (no doc text in this repo gives
  // the exact numbers): no wake-on-hit: Asleep's own 1-round duration
  // already bounds it, and nothing here calls consumeEnemySleepCharge
  // except the skipped-action check itself.
  drowsy: { name: "Drowsy", general: true, debuff: { spd: -10, acc: -5 }, stackable: false, turns: 2, escalatesAt: 2, escalatesTo: "asleep" },
  asleep: { name: "Asleep", general: true, debuff: {}, stackable: false, turns: 1, consumedByAction: true },
  disoriented: { name: "Disoriented", general: true, debuff: { acc: -10, spd: -5 }, stackable: false, turns: 2 },
  intimidated: { name: "Intimidated", general: true, debuff: { atkPct: -0.1, acc: -8, spd: -5 }, stackable: false, turns: 2 },
  spatial_fracture: { name: "Spatial Fracture", general: true, debuff: { def: -6, agi: -6 }, stackable: false, turns: 2 },
  // Elementist's Catalyst Vial (24 Dec): damageType added, matching
  // chilled's own addition just above -- Air, per the doc's own
  // "Water, Earth or Air damage, applying Drenched, Crushed, or
  // Unsteady" pairing.
  unsteady: { name: "Unsteady", general: true, debuff: { spd: -5, acc: -8 }, stackable: false, turns: 2, damageType: "air" },
  off_balance: { name: "Off Balance", general: true, debuff: { def: -5, agi: -5 }, stackable: false, turns: 2 },
  corpse_rot: { name: "Corpse Rot", general: true, debuff: { def: -5 }, stackable: false, turns: 3 },
  rooted: { name: "Rooted", general: true, debuff: { agi: -20, spd: -10 }, stackable: false, turns: 2 },
  // T7 content pass: Blight is Necrotic -- NOT Poison, despite venom/
  // sang_iag_poison both being Poison; overrides damagetypes.js's own
  // LEGACY_STATUS_DAMAGE_TYPE_V2 bridge (which guessed Poison for all
  // three before this review), per resolveStatusDamageType's own
  // declared-field-first priority.
  blight: { name: "Blight", general: true, dot: { pctMaxHp: 0.02 }, debuff: { def: -5 }, stackable: false, turns: 3, damageType: "necrotic" },
  // Blight Seed's own consume-at-5-stacks-and-become-Blight conversion has
  // no engine hook — same unwired escalation as Constrict above.
  blight_seed: { name: "Blight Seed", general: true, debuff: {}, stackable: true, maxStacks: 5, turns: 99, escalatesAt: 5, escalatesTo: "blight" },
  soulbound: { name: "Soulbound", general: true, debuff: {}, stackable: false, turns: 3 },
  fear: { name: "Feared", general: true, debuff: { atkPct: -0.15, acc: -10 }, stackable: false, turns: 2 },
  // Codex gives Stagger's Defense penalty as -20% — approximated as a
  // flat -8, since effectivePlayerDef only ever reads a flat "def" delta
  // (see playerStatusStatTotal), not a percentage one.
  stagger: { name: "Stagger", general: true, debuff: { def: -8, spd: -15 }, stackable: false, turns: 2 },
  // Nightblade's Creeping Dread (24 Dec): "each round you're Concealed,
  // the active enemy's Accuracy drops 5/8%, stacking." Two separate
  // ids, not one status read at two magnitudes -- applyEnemyStatus's
  // own stacking (enemystatus.js) always multiplies a FIXED per-stack
  // debuff off this static table by entry.stacks, with no way to pass
  // a different magnitude at application time, so rank picks WHICH id
  // beginTurn applies (combat.js) rather than both ever landing on the
  // same character. maxStacks deliberately generous, not pre-capped --
  // the doc's own "Playtest watch items" names this exact snowball
  // ("can make a single enemy nearly unable to act") as something
  // Tyler wants visible in the playtest pass.
  creeping_dread: { name: "Creeping Dread", debuff: { acc: -5 }, stackable: true, maxStacks: 20, turns: 2 },
  creeping_dread_2: { name: "Creeping Dread", debuff: { acc: -8 }, stackable: true, maxStacks: 20, turns: 2 },
  // Breaker's Sunder Armor (23 Dec): a real percentage Defense debuff
  // (not Stagger's own flat approximation above) -- effectiveEnemyDefense
  // (combat.js) reads defPct generically, the same way slowed's own
  // spdPct/agiPct and intimidated's own atkPct already are. Two
  // separate ids (not one id with a rank-scaled magnitude) because
  // applyEnemyStatus always reads a FIXED STATUS_EFFECTS entry's own
  // numbers -- PIPELINE_HOOKS.inflictStatusOnHit's own statusIdByRank
  // (js/data/actions.js) picks between them by rank.
  sunder_armor_r1: { name: "Sundered Armor", debuff: { defPct: -0.15 }, stackable: false, turns: 3 },
  sunder_armor_r2: { name: "Sundered Armor", debuff: { defPct: -0.25 }, stackable: false, turns: 3 },
  // Breaker's Heavy Mastery (23 Dec): the Piercing branch's own
  // "ignores 25% Defense" -- read the same symmetrical way as the
  // Blunt branch (reuses the real stagger entry above) and the
  // Slashing branch (reuses the real bleed entry below): a timed
  // status on the enemy, not a one-off hit-only modifier, since
  // Heavy Mastery's own hook (inflictHeavyMasteryEffect,
  // js/data/actions.js) runs in step 5, after this hit's own damage
  // is already locked in -- it can only ever affect FUTURE hits.
  heavy_mastery_sunder: { name: "Defense Shredded", debuff: { defPct: -0.25 }, stackable: false, turns: 2 },
  // Lancer's Disarm (23 Dec): "the target loses 20%/30% Attack for 2
  // rounds. Refreshes, never stacks, never permanent" -- the exact
  // atkPct sibling of sunder_armor_r1/r2 just above (two ids, picked
  // by rank via statusIdByRank, since applyEnemyStatus always reads a
  // fixed entry). atkPct itself was already declared on several enemy
  // statuses (intimidated, fear, sang_iag_poison, predators_presence,
  // lingering_regret) but never actually READ by effectiveEnemyAtk --
  // see this commit's own effectiveEnemyAtk change, which wires it in
  // the same way Breaker's own fix wired defPct into
  // effectiveEnemyDefense, making all of those previously-dormant
  // atkPct fields live as a side effect, not just this new one.
  lancer_disarm_r1: { name: "Disarmed", debuff: { atkPct: -0.2 }, stackable: false, turns: 2 },
  lancer_disarm_r2: { name: "Disarmed", debuff: { atkPct: -0.3 }, stackable: false, turns: 2 },
  // Exposed Weakness (Sanguivorum Security and Enforcement, Imperial
  // Investigator's own Identify Weakness): "-10 Defense for 2 turns,
  // nonstacking." Given its own named STATUS_EFFECTS entry (rather than
  // an ability's inline `custom:...` debuff) specifically so Precision
  // Interrogation's own bonusVsStatus can reference it directly by id,
  // the same way every other bonusVsStatus entry in this file (rend vs
  // "bleed", crushing_coil vs "restrained", ...) checks a named status —
  // a `custom:<sourceName>:<stat>` key would work too (applyAbilityInflict
  // below) but isn't how any existing bonusVsStatus entry is written.
  // Keyed as its own id (not reusing the existing "exposed_weakness"
  // ENEMY_ABILITIES *ability* id, H14, a same-name-different-shape
  // collision in a different namespace) to avoid any confusion between
  // the two.
  sang_sec_exposed_weakness: { name: "Exposed Weakness", debuff: { def: -10 }, stackable: false, turns: 2 },
  // Poison (Veiled Executor's own Poisoned Edge, Sanguivorum Independent
  // Armed Groups): "3% target maximum HP at end of each affected turn for
  // 2 turns, cleanseable, nonstacking refresh." Not new engine code — the
  // exact same generic, status-id-agnostic percent-max-HP DOT system
  // Bleeding's own dot.pctMaxHp already runs on, just a different id,
  // magnitude and `stackable: false` (a reapplication simply refreshes
  // this status's own turnsLeft/stacks:1, per applyPlayerStatus's existing
  // non-stackable branch — Bleeding's own up-to-3-stacks behavior comes
  // from ITS `stackable: true` flag, not from anything this entry inherits).
  // T7 (off by default, v2 gated same as venom above): becomes Poison-
  // family damage, plus a -10% Atk/Acc debuff while active -- Accuracy
  // has no percentage-delta mechanic anywhere in this engine (see
  // Stagger's own comment above for the same situation on Defense), so
  // it's approximated as a flat -8, matching Stagger's own magnitude.
  sang_iag_poison: { name: "Poison", dot: { pctMaxHp: 0.03 }, stackable: false, turns: 2, damageType: "poison", v2: { debuff: { atkPct: -0.1, acc: -8 } } },

  // ---- Damage Types, Decisions Addendum §3: elementVariants' own
  // signature statuses not already covered by an existing entry above
  // (Rooted, for the Plant Elemental variant, already exists and needed
  // no new work). Codex values per 5_variants.csv; a magnitude the
  // table left unstated (Crushed's/Obscured's/Ashen Lungs' own
  // duration) defaults to 2 turns, matching every other short debuff in
  // this file with no stated duration of its own. Each is only ever
  // reachable through a variant's own status id (A5's variantStatus
  // override on elemental_strike/elemental_surge), itself gated by
  // DAMAGE_TYPES_V2 -- so these need no v2 wrapper of their own despite
  // carrying real numbers, the same way the rest of A5's variant data
  // (preferredTags, abilityOverrides, ...) does.
  corrosion: { name: "Corrosion", general: true, debuff: { def: -8 }, stackable: false, turns: 3, damageType: "acid" },
  shocked: { name: "Shocked", general: true, debuff: { spd: -10, acc: -10 }, stackable: false, turns: 2, damageType: "lightning" },
  drenched: { name: "Drenched", general: true, debuff: { def: -5 }, stackable: false, turns: 3, damageType: "water" },
  crushed: { name: "Crushed", general: true, debuff: { spd: -10, agi: -10 }, stackable: false, turns: 2, damageType: "earth" },
  obscured: { name: "Obscured", general: true, debuff: { acc: -15 }, stackable: false, turns: 2, damageType: "water" },
  // Ash Elemental's own signature: "-25% healing received, -5 Accuracy."
  // healingReceivedPct is a new debuff key -- applyHealing (combat.js)
  // reads it generically off whichever target it's healing, the same
  // way effectivePlayerAgility already reads every other *Pct key off
  // playerStatusStatPctTotal, so any future status can reuse it too.
  ashen_lungs: { name: "Ashen Lungs", debuff: { acc: -5, healingReceivedPct: -0.25 }, stackable: false, turns: 2, damageType: "fire" },
  // Enemy status system spec v0.2 step 2: enemyStunCharges's own
  // migration -- a lose-next-action charge, consumed one at a time by an
  // actual action attempt (resolveEnemyAttackOnPlayer/resolveBossTurn),
  // not by round-based ticking (consumedByAction, read by
  // enemyStatusTicksByAction in js/engine/enemystatus.js). stackable so
  // multiple charges (today's uncapped enemyStunCharges counter) can
  // coexist; maxStacks is a generous ceiling, not a real design cap --
  // nothing capped the old counter either.
  stunned: { name: "Stunned", general: true, debuff: {}, stackable: true, maxStacks: 99, turns: 1, consumedByAction: true },
  // Hamstring's own permanent enemyAtkPenalty (+1) becomes this 3-turn
  // status, same magnitude. ("hamstrung", not "hamstringApplied" -- that
  // name now names the one-shot has-this-ever-landed flag, gone; this is
  // the live debuff.)
  hamstrung: { name: "Hamstrung", general: true, debuff: { atk: -1 }, stackable: false, turns: 3 },
};

// Elemental-resistance flags a creature can carry (Winter Coat/Ash Hide-
// style) — a status in STATUS_EFFECTS this list names simply never applies
// to that creature's own immunity-holder (irrelevant to the player, since
// these are read the other direction: a passive on the CREATURE granting
// IT immunity would matter if the player could ever inflict Chilled/
// Burning on an enemy, which the player's own kit doesn't do — these exist
// on the data side for creatures that reference them in flavor/Appendix
// text; see Winter Coat/Ash Hide in enemyPassiveDefs for the honest
// "nothing yet applies these to a creature" framing, matching the
// project's existing inert-effect convention).

const ENEMY_ABILITIES = {
  // ================= ACTIVE ABILITIES =================
  // Shape: cooldown (turns before reuse), dmgMult (fraction of this
  // creature's own Attack, replacing the flat retaliation roll entirely
  // when the ability fires), optional aoe (also rolls against every alive
  // ally, not just the player), optional inflict ({status, chance} into
  // STATUS_EFFECTS, or {custom: {...debuff, turns}, chance} for a one-off
  // magnitude that doesn't match a named status), optional selfDebuff/
  // selfBuff (a temporary stat modifier on the ACTING creature itself).
  // chargeOrPounce (23 Dec, Lancer's Set the Spear): "when an enemy
  // uses a charge or pounce on you, counter-hit it first" -- the Scout
  // doc's own engine-dependency table lists this as a missing Combat
  // dependency; tagged here, by hand, on the real charge/pounce/leap
  // content that already exists (reckless_charge/dominant_charge/
  // chitin_charge/charge, pounce/shadow_pounce/diving_pounce, leap,
  // somersault_charge), read by resolveEnemyAction (combat.js) right
  // after the chosen ability is known, before its hit/miss roll.
  reckless_charge: { damageType: "blunt", name: "Reckless Charge", type: "active", cooldown: 4, dmgMult: 1.8, selfDebuff: { def: -10, turns: 2 }, chargeOrPounce: true },
  gore: { damageType: "piercing", name: "Gore", type: "active", cooldown: 3, dmgMult: 1.4, inflict: { status: "bleed", chance: 0.4 } },
  dominant_charge: { damageType: "blunt", name: "Dominant Charge", type: "active", cooldown: 5, dmgMult: 2.0, inflict: { custom: { spd: -25, turns: 2 }, chance: 1 }, chargeOrPounce: true },
  overrun: { damageType: "blunt", name: "Overrun", type: "active", cooldown: 4, dmgMult: 1.5, inflict: { custom: { spd: -20, turns: 2 }, chance: 1 }, chargeOrPounce: true },
  earthshaker: { damageType: "earth", name: "Earthshaker", type: "active", cooldown: 5, dmgMult: 1.8, aoe: true, inflict: { custom: { spd: -15, turns: 1 }, chance: 1 } },
  bite: { damageType: "piercing", name: "Bite", type: "active", cooldown: 0, dmgMult: 1.0, inflict: { status: "bleed", chance: 0.2 } },
  pounce: { damageType: "inherit", name: "Pounce", type: "active", cooldown: 3, dmgMult: 1.4, chargeOrPounce: true },
  hamstring_bite: { damageType: "slashing", name: "Hamstring", type: "active", cooldown: 4, dmgMult: 0.8, inflict: { status: "slowed", chance: 1 } },
  maul: { damageType: "blunt", name: "Maul", type: "active", cooldown: 4, dmgMult: 1.6 },
  shadow_pounce: { damageType: "inherit", name: "Shadow Pounce", type: "active", cooldown: 4, dmgMult: 1.5, chargeOrPounce: true },
  frost_bite: { damageType: "frost", name: "Frost Bite", type: "active", cooldown: 2, dmgMult: 1.1, inflict: { status: "chilled", chance: 0.3 } },
  searing_bite: { damageType: "fire", name: "Searing Bite", type: "active", cooldown: 2, dmgMult: 1.1, inflict: { status: "burning", chance: 0.3 } },
  sand_rush: { damageType: "earth", name: "Sand Rush", type: "active", cooldown: 3, dmgMult: 1.3 },
  rend: { damageType: "slashing", name: "Rend", type: "active", cooldown: 3, dmgMult: 1.4, bonusVsStatus: { status: "bleed", mult: 1.3 } },
  savage_maul: { damageType: "blunt", name: "Savage Maul", type: "active", cooldown: 5, dmgMult: 2.2 },
  execution_bite: { damageType: "piercing", name: "Execution Bite", type: "active", cooldown: 4, dmgMult: 1.8, bonusVsHealthBelowPct: { pct: 0.3, mult: 1.5 } },
  gnaw: { damageType: "piercing", name: "Gnaw", type: "active", cooldown: 0, dmgMult: 1.0, inflict: { custom: { def: -2, turns: 2 }, chance: 0.2 } },
  leap: { damageType: "inherit", name: "Leap", type: "active", cooldown: 3, dmgMult: 1.3, chargeOrPounce: true },
  crushing_bite: { damageType: "piercing", name: "Crushing Bite", type: "active", cooldown: 3, dmgMult: 1.5 },
  quill_burst: { damageType: "piercing", name: "Quill Burst", type: "active", cooldown: 5, dmgMult: 1.2, aoe: true },
  earth_tunnel: { damageType: "inherit", name: "Earth Tunnel", type: "active", cooldown: 5, dmgMult: 0, selfHealPct: 0.08, selfBuff: { agi: 10, turns: 2 } },
  stone_throw: { delivery: "ranged", damageType: "earth", name: "Stone Throw", type: "active", cooldown: 2, dmgMult: 0.9 },
  disarm_swipe: { damageType: "inherit", name: "Disarm", type: "active", cooldown: 3, dmgMult: 1.1, inflict: { custom: { atkPct: -0.1, turns: 2 }, chance: 1 } },
  ground_slam: { damageType: "blunt", name: "Ground Slam", type: "active", cooldown: 4, dmgMult: 1.4, aoe: true, inflict: { custom: { spd: -10, turns: 1 }, chance: 1 } },
  crushing_grab: { damageType: "blunt", name: "Crushing Grab", type: "active", cooldown: 4, dmgMult: 1.7, inflict: { custom: { agi: -10, turns: 2 }, chance: 1 } },
  crushing_swing: { damageType: "blunt", name: "Crushing Swing", type: "active", cooldown: 4, dmgMult: 2.2 },
  sweeping_blow: { damageType: "slashing", name: "Sweeping Blow", type: "active", cooldown: 5, dmgMult: 1.4, aoe: true },
  rending_peck: { damageType: "piercing", name: "Rending Peck", type: "active", cooldown: 3, dmgMult: 1.4, inflict: { status: "bleed", chance: 0.35 } },
  gloom_dive: { name: "Gloom Dive", type: "active", damageType: "slashing", cooldown: 4, dmgMult: 1.3, inflict: { status: "disoriented", chance: 1 } },
  talon_rush: { damageType: "slashing", name: "Talon Rush", type: "active", cooldown: 4, dmgMult: 1.7 },
  dive_strike: { damageType: "slashing", name: "Dive Strike", type: "active", cooldown: 4, dmgMult: 1.8 },
  screech: { damageType: "inherit", name: "Screech", type: "active", cooldown: 5, dmgMult: 0, aoe: true, inflict: { custom: { acc: -10, turns: 2 }, chance: 1 } },
  impale: { damageType: "piercing", name: "Impale", type: "active", cooldown: 4, dmgMult: 1.6, inflict: { status: "bleed", chance: 1 } },
  wing_buffet: { damageType: "air", name: "Wing Buffet", type: "active", cooldown: 4, dmgMult: 1.3, aoe: true, inflict: { custom: { spd: -10, turns: 1 }, chance: 1 } },
  crushing_talons: { damageType: "slashing", name: "Crushing Talons", type: "active", cooldown: 5, dmgMult: 2.0 },
  devastating_dive: { damageType: "inherit", name: "Devastating Dive", type: "active", cooldown: 5, dmgMult: 2.2 },
  tempest_wings: { damageType: "air", name: "Tempest Wings", type: "active", cooldown: 6, dmgMult: 1.5, aoe: true, inflict: { custom: { spd: -15, turns: 1 }, chance: 1 } },
  tail_whip: { damageType: "blunt", name: "Tail Whip", type: "active", cooldown: 4, dmgMult: 1.2, inflict: { custom: { spd: -10, turns: 1 }, chance: 1 } },
  death_roll: { damageType: "piercing", name: "Death Roll", type: "active", cooldown: 5, dmgMult: 1.8, inflict: { status: "bleed", chance: 1 } },
  tail_slam: { damageType: "blunt", name: "Tail Slam", type: "active", cooldown: 4, dmgMult: 1.4, aoe: true },
  savage_rush: { damageType: "inherit", name: "Savage Rush", type: "active", cooldown: 4, dmgMult: 1.7, selfBuff: { spd: 15, turns: 1 } },
  rending_bite: { damageType: "piercing", name: "Rending Bite", type: "active", cooldown: 3, dmgMult: 1.5, inflict: { status: "bleed", chance: 0.4 } },
  cataclysmic_bite: { damageType: "piercing", name: "Cataclysmic Bite", type: "active", cooldown: 5, dmgMult: 2.3 },
  venom_strike: { damageType: "poison", name: "Venom Strike", type: "active", cooldown: 3, dmgMult: 1.4, inflict: { status: "venom", chance: 1 } },
  quick_coil: { damageType: "blunt", name: "Quick Coil", type: "active", cooldown: 3, dmgMult: 1.2, inflict: { status: "constrict", chance: 1 } },
  crushing_coil: { damageType: "blunt", name: "Crushing Coil", type: "active", cooldown: 4, dmgMult: 1.7, bonusVsStatus: { status: "restrained", mult: 1.3 } },
  devour: { damageType: "piercing", name: "Devour", type: "active", cooldown: 5, dmgMult: 2.1, executeBelowPct: 0.2 },
  cataclysmic_coil: { damageType: "blunt", name: "Cataclysmic Coil", type: "active", cooldown: 6, dmgMult: 2.4, healOnHitPct: 0.1, bonusVsStatus: { status: "restrained", mult: 1.0 } },
  chitin_charge: { damageType: "blunt", name: "Chitin Charge", type: "active", cooldown: 3, dmgMult: 1.5, selfBuffOnKill: { spd: 10, turns: 1 }, chargeOrPounce: true },
  crushing_mandibles: { damageType: "blunt", name: "Crushing Mandibles", type: "active", cooldown: 4, dmgMult: 1.9, bonusVsHealthBelowPct: { pct: 0.5, mult: 1.25 } },
  bone_slash: { damageType: "slashing", name: "Bone Slash", type: "active", cooldown: 3, dmgMult: 1.45, bonusVsHealthBelowPct: { pct: 0.5, mult: 1.15 } },
  bone_volley: { damageType: "piercing", name: "Bone Volley", type: "active", cooldown: 4, dmgMult: 1.3, aoe: true },
  shield_crush: { damageType: "blunt", name: "Shield Crush", type: "active", cooldown: 4, dmgMult: 1.5, inflict: { custom: { def: -10, turns: 2 }, chance: 1 } },
  crushing_bones: { damageType: "blunt", name: "Crushing Bones", type: "active", cooldown: 4, dmgMult: 1.8, bonusVsStatus: { status: "pinned", mult: 1.4 } },
  bone_prison: { damageType: "piercing", name: "Bone Prison", type: "active", cooldown: 5, dmgMult: 1.5, inflict: { status: "pinned", chance: 1 } },
  bone_storm: { damageType: "piercing", name: "Bone Storm", type: "active", cooldown: 6, dmgMult: 1.7, aoe: true, bonusVsStatus: { status: "pinned", mult: 1.0 }, inflict: { custom: { acc: -10, turns: 2, onlyIfStatus: "pinned" }, chance: 1 } },
  grave_formation: { damageType: "inherit", name: "Grave Formation", type: "active", cooldown: 5, dmgMult: 0, packAuraBuff: { def: 15, acc: 15, turns: 3 } },

  // The Master Enemy Codex references these four by name in a creature's
  // Active Abilities list but never gives them their own Appendix A entry
  // anywhere in the document — authored here to match the surrounding
  // magnitude conventions for their tier (Razorback/Uncommon, Lion/Epic,
  // Ancient Sabertooth/Unique, Gorilla/Rare), the same "fill the gap,
  // match the established pattern" approach used for the one other
  // placeholder this session hit (a canonical temple name).
  howl: { damageType: "inherit", name: "Howl", type: "active", cooldown: 5, dmgMult: 0, packAuraBuff: { atkPct: 0.08, acc: 8, turns: 3 } },
  brush_stalk: { damageType: "inherit", name: "Brush Stalk", type: "active", cooldown: 4, dmgMult: 0, selfBuff: { agi: 20, turns: 2 } },
  rallying_howl: { damageType: "inherit", name: "Rallying Howl", type: "active", cooldown: 5, dmgMult: 0, packAuraBuff: { atkPct: 0.1, acc: 10, turns: 3 } },
  // Coordinated Strike's "marks one target; allied Lupines prioritize it"
  // and Call the Hunt's "summons additional Lupines" both need mechanics
  // this pass doesn't build (cross-creature target-forcing; mid-fight
  // summoning, same scope limit as Burrow Call) — registered so the name
  // resolves and nothing crashes, but they deal no damage and do nothing
  // else yet. Same honest "not yet wired" precedent as the rest of this
  // file's documented gaps.
  coordinated_strike: { damageType: "inherit", name: "Coordinated Strike", type: "active", cooldown: 4, dmgMult: 0 },
  call_the_hunt: { damageType: "inherit", name: "Call the Hunt", type: "active", cooldown: 8, dmgMult: 0 },
  kings_howl: { damageType: "inherit", name: "King's Howl", type: "active", cooldown: 6, dmgMult: 0, packAuraBuff: { atkPct: 0.15, acc: 15, turns: 4 } },
  charge: { damageType: "blunt", name: "Charge", type: "active", cooldown: 3, dmgMult: 1.5, chargeOrPounce: true },
  smash: { damageType: "blunt", name: "Smash", type: "active", cooldown: 4, dmgMult: 1.6 },
  kings_maul: { damageType: "blunt", name: "King's Maul", type: "active", cooldown: 5, dmgMult: 2.3 },
  rallying_roar: { damageType: "inherit", name: "Rallying Roar", type: "active", cooldown: 5, dmgMult: 0, packAuraBuff: { atkPct: 0.1, acc: 10, turns: 3 } },

  // ================= PASSIVE ABILITIES =================
  // trigger vocabulary: "healthBelowPct" (one-shot per combat once HP first
  // drops under threshold), "everyPctHealthLostStacking" (repeatable, each
  // fresh 20%-of-max-HP lost grants another stack), "onHitTaken" (fires
  // whenever the player successfully damages this creature — reflect or a
  // stacking counter), "flatDamageReduction" (a flat % off any damage this
  // creature takes), "firstAttack" (bonus applied only to this creature's
  // first active-ability use each fight), "regenPerTurn" (heals a flat %
  // max HP at the top of every round it's alive), "packCount" (scales with
  // how many OTHER alive packmates share this creature's `group`),
  // "leaderAura" (buffs every alive packmate sharing `group` while this
  // specific creature is alive — used on the leader itself), "onKill"
  // (bonus the instant this creature defeats the player or an ally — no
  // such outcome exists in this engine, so these stay flavor-only), "onAllyDeath".
  cornered: { name: "Cornered", type: "passive", trigger: "healthBelowPct", threshold: 0.5, selfBuff: { atkPct: 0.2 }, oncePerCombat: true },
  barbed_hide: { name: "Barbed Hide", type: "passive", trigger: "onHitTaken", reflectPctOfAtk: 0.1 },
  iron_tusks: { name: "Iron Tusks", type: "passive", trigger: "critAlwaysBleeds" },
  kings_fury: { name: "King's Fury", type: "passive", trigger: "everyPctHealthLostStacking", pct: 0.2, selfBuff: { atk: 5, acc: 2 } },
  thick_hide: { name: "Thick Hide", type: "passive", trigger: "flatDamageReduction", pct: 0.1 },
  thick_hide_2: { name: "Thick Hide II", type: "passive", trigger: "flatDamageReduction", pct: 0.2 },
  unyielding: { name: "Unyielding", type: "passive", trigger: "healthStagedBuff", stages: [0.75, 0.5, 0.25], selfBuff: { def: 5 } },
  predators_momentum: { name: "Predator's Momentum", type: "passive", trigger: "onKill", selfBuff: { atkPct: 0.15, turns: 3 } },
  ancient_resilience: { name: "Ancient Resilience", type: "passive", trigger: "regenPerTurn", pct: 0.03 },
  keen_senses: { name: "Keen Senses", type: "passive", trigger: "ignoresAmbush" },
  pack_hunter: { name: "Pack Hunter", type: "passive", trigger: "packCount", perAlly: { atkPct: 0.03 }, maxStacks: 4 },
  crushing_jaws: { name: "Crushing Jaws", type: "passive", trigger: "bonusVsStatus", status: "bleed", mult: 1.2 },
  ambush_bonus: { name: "Ambush", type: "passive", trigger: "firstAttack", dmgMultBonus: 1.2 },
  winter_coat: { name: "Winter Coat", type: "passive", trigger: "meleeHitTaken", inflictOnAttacker: { status: "chilled", chance: 0.2 } },
  ash_hide: { name: "Ash Hide", type: "passive", trigger: "meleeHitTaken", inflictOnAttacker: { status: "burning", chance: 0.2 } },
  forest_camouflage: { name: "Forest Camouflage", type: "passive", trigger: "firstAttackAgainst", accPenalty: 10 },
  relentless_pursuit: { name: "Relentless Pursuit", type: "passive", trigger: "consecutiveSameTarget", perHit: { atkPct: 0.03 }, maxPct: 0.15 },
  blood_frenzy: { name: "Blood Frenzy", type: "passive", trigger: "onOpponentStatusStart", status: "bleed", selfBuff: { atk: 3, turns: 3 } },
  alphas_command: { name: "Alpha's Command", type: "passive", trigger: "leaderAura", buff: { atkPct: 0.1, acc: 10, spd: 5 } },
  lord_of_the_pack: { name: "Lord of the Pack", type: "passive", trigger: "leaderAura", buff: { atkPct: 0.15, acc: 15, agi: 10 } },
  swarm: { name: "Swarm", type: "passive", trigger: "packCount", perAlly: { acc: 1 }, maxStacks: 3 },
  tunnel_fighter: { name: "Tunnel Fighter", type: "passive", trigger: "combatStartSelfBuff", selfBuff: { agi: 5, turns: 2 } },
  powerful_bite: { name: "Powerful Bite", type: "passive", trigger: "critInflictsCustom", custom: { def: -5, turns: 2 } },
  quills: { name: "Quills", type: "passive", trigger: "onHitTaken", reflectPctOfAtk: 0.15 },
  endless_swarm: { name: "Endless Swarm", type: "passive", trigger: "onAllyDeath", selfBuff: { atk: 3, acc: 3 } },
  opportunist: { name: "Opportunist", type: "passive", trigger: "bonusVsAnyStatus", mult: 1.15 },
  patient_hunter: { name: "Patient Hunter", type: "passive", trigger: "firstAttack", dmgMultBonus: 1.2, accBonus: 10 },
  killer_instinct: { name: "Killer Instinct", type: "passive", trigger: "bonusVsHealthAbovePct", pct: 0.75, mult: 1.2 },
  pride_leader: { name: "Pride Leader", type: "passive", trigger: "leaderAura", buff: { atkPct: 0.08, acc: 5, spd: 5 } },
  apex_predator: { name: "Apex Predator", type: "passive", trigger: "healthBelowPct", threshold: 0.5, selfBuff: { atkPct: 0.15, acc: 10, agi: 10 }, oncePerCombat: true },
  mob_confidence: { name: "Mob Confidence", type: "passive", trigger: "packCount", perAlly: { atkPct: 0.04 }, maxStacks: 3 },
  intimidating_presence: { name: "Intimidating Presence", type: "passive", trigger: "leaderAura", buff: { def: 5 }, opponentPenalty: { acc: -5 } },
  adaptive_fighter: { name: "Adaptive Fighter", type: "passive", trigger: "afterNHitsFromSameTarget", n: 3, selfBuff: { def: 10, acc: 10 } },
  tool_mastery: { name: "Tool Mastery", type: "passive", trigger: "flatDamageBonus", dmgMultBonus: 1.2, accBonus: 10 },
  relentless_chase: { name: "Relentless Chase", type: "passive", trigger: "onHitLanded", selfBuff: { spd: 2 }, maxStacks: 5 },
  silent_hunter: { name: "Silent Hunter", type: "passive", trigger: "firstAttack", accBonus: 15, critChanceBonus: 0.25 },
  butchers_instinct: { name: "Butcher's Instinct", type: "passive", trigger: "bonusVsStatus", status: "bleed", mult: 1.2 },
  wing_guard: { name: "Wing Guard", type: "passive", trigger: "flatDamageReduction", pct: 0.2, rangedOnly: true },
  sky_sovereign: { name: "Sky Sovereign", type: "passive", trigger: "everyPctHealthLostStacking", pct: 0.25, selfBuff: { acc: 5, agi: 5 } },
  ambush_predator: { name: "Ambush Predator", type: "passive", trigger: "firstAttack", dmgMultBonus: 1.2 },
  thick_scales: { name: "Thick Scales", type: "passive", trigger: "flatDamageReduction", pct: 0.15 },
  primal_adaptation: { name: "Primal Adaptation", type: "passive", trigger: "periodicRandomBuff", everyNTurns: 3, options: [{ atk: 5 }, { def: 5 }, { acc: 5 }] },
  ancient_apex: { name: "Ancient Apex", type: "passive", trigger: "healthBelowPct", threshold: 0.5, selfBuff: { atkPct: 0.2, def: 10 }, oncePerCombat: true },
  shed_skin: { name: "Shed Skin", type: "passive", trigger: "healthBelowPct", threshold: 0.3, cleanseSelf: true, selfBuff: { agi: 10, turns: 2 }, oncePerCombat: true },
  ancient_predator: { name: "Ancient Predator", type: "passive", trigger: "everyPctHealthLostStacking", pct: 0.25, selfBuff: { atk: 5, acc: 5 } },
  swarm_instinct: { name: "Swarm Instinct", type: "passive", trigger: "packCount", perAlly: { atk: 2 }, maxStacks: 5 },
  hardened_carapace: { name: "Hardened Carapace", type: "passive", trigger: "flatDamageReduction", pct: 0.15 },
  defensive_formation: { name: "Defensive Formation", type: "passive", trigger: "packCount", perAlly: { def: 5 }, maxStacks: 1 },
  royal_pheromones: { name: "Royal Pheromones", type: "passive", trigger: "leaderAura", buff: { atkPct: 0.1, acc: 10 } },
  hollow_frame: { name: "Hollow Frame", type: "passive", trigger: "elementalResist", immuneTo: ["bleed"], piercingDmgPct: 0.8 },
  reinforced_bones: { name: "Reinforced Bones", type: "passive", trigger: "healthAboveBuff", threshold: 0.5, selfBuff: { defPct: 0.25 } },
  reassemble: { name: "Reassemble", type: "passive", trigger: "reformOnDeath", pctMaxHp: 0.2, exceptDamageType: "blunt", oncePerCombat: true },
  runic_bones: { name: "Runic Bones", type: "passive", trigger: "defensePenetration", pct: 0.2, defenseReductionImmune: true },
  ossified_commander: { name: "Ossified Commander", type: "passive", trigger: "leaderAura", buff: { acc: 10, spd: 10 } },

  // ---- Akharu / Dhulorvae (Wild Invertebrates) ----
  // Desert Predator's codex wording ("if the Akharu acts before its
  // target") is a per-round initiative check the engine has no hook for;
  // approximated as a first-active-use bonus like Ambush/Patient Hunter.
  desert_predator: { name: "Desert Predator", type: "passive", trigger: "firstAttack", dmgMultBonus: 1.1 },
  venomous_sting: { damageType: "poison", name: "Venomous Sting", type: "active", cooldown: 3, dmgMult: 1.5, inflict: { status: "venom", chance: 1 } },
  // Dhulorvae's own Venomous Sting is a separate, slightly weaker Appendix
  // A entry (145% vs Akharu's 150%) that "applies the regional venom
  // associated with the biome" — same Venom status mechanically either way.
  venomous_sting_dhulorvae: { damageType: "poison", name: "Venomous Sting", type: "active", cooldown: 3, dmgMult: 1.45, inflict: { status: "venom", chance: 1 } },
  pincer_slam: { damageType: "blunt", name: "Pincer Slam", type: "active", cooldown: 3, dmgMult: 1.4 },
  hardened_exoskeleton: { name: "Hardened Exoskeleton", type: "passive", trigger: "flatDamageReduction", pct: 0.2 },
  pincer_crush: { damageType: "blunt", name: "Pincer Crush", type: "active", cooldown: 4, dmgMult: 1.75, inflict: { custom: { def: -5, turns: 2 }, chance: 1 } },
  pincer_crush_dhulorvae: { damageType: "blunt", name: "Pincer Crush", type: "active", cooldown: 4, dmgMult: 1.7, inflict: { custom: { def: -5, turns: 2 }, chance: 1 } },
  // Sand Burrow's full text (delayed +15 Acc/+20 Init next turn, then the
  // FOLLOWING attack at +30%) is simplified to an immediate self-buff plus
  // Buried on the target — the multi-turn delayed-attack-bonus clause has
  // no engine hook and is dropped rather than half-implemented.
  sand_burrow: { damageType: "inherit", name: "Sand Burrow", type: "active", cooldown: 5, dmgMult: 0, inflict: { status: "buried", chance: 1 }, selfBuff: { acc: 15, spd: 20, turns: 1 } },
  // Not yet wired to a resolver (matches Crushing Jaws/Butcher's Instinct
  // above) — Titanic Momentum's "Buried OR Venom" condition also can't be
  // expressed by the single-status bonusVsStatus shape even once one is.
  titanic_momentum: { name: "Titanic Momentum", type: "passive", trigger: "bonusVsStatus", status: "venom", mult: 1.15 },
  impaling_strike: { damageType: "piercing", name: "Impaling Strike", type: "active", cooldown: 5, dmgMult: 2.2, bonusVsStatus: { status: "buried", mult: 1.25 } },
  royal_instinct: { name: "Royal Instinct", type: "passive", trigger: "everyPctHealthLostStacking", pct: 0.25, selfBuff: { atk: 5, def: 5 } },
  cataclysmic_sting: { damageType: "poison", name: "Cataclysmic Sting", type: "active", cooldown: 6, dmgMult: 2.6, inflict: { status: "venom", chance: 1 } },
  // Burrow Ambush is Appendix-A-defined as a Passive (first-attack bonus)
  // even though Greater/Elder Dhulorvae's summary table lists it under
  // Active Abilities — same categorization slip as Elder Serpent's
  // Constrict in Wild Reptiles; the real spec wins, so it's wired here as
  // a passive on those two creatures rather than an active.
  burrow_ambush: { name: "Burrow Ambush", type: "passive", trigger: "firstAttack", dmgMultBonus: 1.2 },
  elder_carapace: { name: "Elder Carapace", type: "passive", trigger: "flatDamageReduction", pct: 0.2 },
  crushing_pincers: { damageType: "blunt", name: "Crushing Pincers", type: "active", cooldown: 5, dmgMult: 1.9, bonusVsStatus: { status: "venom", mult: 1.25 } },

  // ---- Draven-Drak / Skrel-Drak (Magical Creatures A) ----
  // Draconic Presence is the one genuinely new mechanic this family needs
  // (a start-of-combat debuff on the player rather than a reaction to
  // something the player did) — wired directly in startCombat, since none
  // of the existing per-turn passive hooks fire before round 1.
  draconic_presence: { name: "Draconic Presence", type: "passive", trigger: "combatStartDebuff", debuff: { acc: -5, spd: -5 }, turns: 3 },
  dominance: { name: "Dominance", type: "passive", trigger: "everyPctHealthLostStacking", pct: 0.2, selfBuff: { atk: 3, acc: 2 } },
  // Not yet wired — reacts to Dominance itself gaining a stack, which has
  // no dispatch hook of its own (matches Crushing Jaws/Titanic Momentum
  // above).
  ancient_instinct: { name: "Ancient Instinct", type: "passive", trigger: "onAllyPassiveStack", watchFor: "dominance", cleanseOne: true, cooldownReduction: 1 },
  // Shield-on-trigger and cleanse-all are dropped (no engine hook, like
  // Shed Skin's own cleanseSelf above) — the Initiative burst is the part
  // that maps onto an existing trigger shape.
  ancient_majesty: { name: "Ancient Majesty", type: "passive", trigger: "healthBelowPct", threshold: 0.25, selfBuff: { spd: 10, turns: 2 }, oncePerCombat: true },
  claw_rend: { damageType: "slashing", name: "Claw Rend", type: "active", cooldown: 2, dmgMult: 1.6, inflict: { status: "bleed", chance: 1 } },
  tail_sweep: { damageType: "slashing", name: "Tail Sweep", type: "active", cooldown: 3, dmgMult: 1.4, aoe: true, inflict: { custom: { spd: -5, turns: 1 }, chance: 1 } },
  // "Applies the dragon's elemental effect" branches five ways in the
  // codex (Red/White/Green/Black/Blue). Damage Types spec v1.0 step 2
  // follow-ups, A5: damageType: "fromCreature" means this reads whichever
  // elementType the wielding creature's own randomly-picked
  // elementVariants entry set at spawn (js/engine/combat.js's
  // buildFightCreature) — Burning is still the literal `inflict` here
  // (and the default when DAMAGE_TYPES_V2 is off, or the creature has no
  // variants), but once the switch is on, resolveEnemyActiveAbility
  // (js/engine/combat.js) overrides it with the creature's own variant
  // status, same simplification as Inherited Breath below.
  breath_weapon: { delivery: "ranged", name: "Breath Weapon", type: "active", cooldown: 5, dmgMult: 2.1, damageType: "fromCreature", inflict: { status: "burning", chance: 1 } },
  catastrophic_breath: { name: "Catastrophic Breath", type: "active", cooldown: 6, dmgMult: 2.6, aoe: true, damageType: "fromCreature", inflict: { status: "burning", chance: 1 } },
  // Not yet wired — needs per-ability damage-history tracking the engine
  // doesn't keep (matches Ancient Instinct above).
  draconic_insight: { name: "Draconic Insight", type: "passive", trigger: "adaptToRepeatedAbility", reductionPct: 0.2 },
  ancient_draconic_insight: { name: "Ancient Draconic Insight", type: "passive", trigger: "adaptToRepeatedAbility", reductionPct: 0.2, selfBuff: { atk: 3, def: 3 }, maxStacks: 5 },
  territorial_apex: { name: "Territorial Apex", type: "passive", trigger: "healthBelowPct", threshold: 0.5, selfBuff: { atk: 10, acc: 10 }, oncePerCombat: true },
  // Not yet wired — triggers off the player being inflicted with an
  // elemental status, which has no dispatch hook here.
  sovereign_territory: { name: "Sovereign Territory", type: "passive", trigger: "onPlayerElementalStatusInflicted", healPctMaxHp: 0.03 },
  inherited_breath: { delivery: "ranged", name: "Inherited Breath", type: "active", cooldown: 4, dmgMult: 1.8, damageType: "fromCreature", inflict: { status: "burning", chance: 1 } },
  dragons_challenge: { damageType: "inherit", name: "Dragon's Challenge", type: "active", cooldown: 6, dmgMult: 2.4, bonusVsStatus: { status: "burning", mult: 1.5 } },

  // ---- Valdrek-Keth / Voreth-Mauth / Voreth-Sael / Lorvaun-Nauri
  // (Magical Creatures B) ----
  adaptive_carapace: { name: "Adaptive Carapace", type: "passive", trigger: "everyPctHealthLostStacking", pct: 0.25, selfBuff: { spd: 5, acc: 5 } },
  skitter_assault: { damageType: "inherit", name: "Skitter Assault", type: "active", cooldown: 2, dmgMult: 1.1, selfBuff: { spd: 10, turns: 1 } },
  crystal_bite: { damageType: "piercing", name: "Crystal Bite", type: "active", cooldown: 3, dmgMult: 1.45, inflict: { custom: { def: -5, turns: 2 }, chance: 1 } },
  // Defense-ignore clauses (Piercing Tail/Crystal Ram/Crystal Impalement/
  // Somersault Charge below) have no engine hook — dropped, dmgMult-only.
  piercing_tail: { damageType: "blunt", name: "Piercing Tail", type: "active", cooldown: 3, dmgMult: 1.6 },
  crystal_ram: { damageType: "blunt", name: "Crystal Ram", type: "active", cooldown: 4, dmgMult: 1.8 },
  crystal_impalement: { damageType: "piercing", name: "Crystal Impalement", type: "active", cooldown: 5, dmgMult: 2.2 },
  // Not yet wired — a periodic (every-3rd-turn) temporary shield has no
  // matching trigger shape (periodicRandomBuff is permanent-stat-only).
  diamond_shell: { name: "Diamond Shell", type: "passive", trigger: "periodicTemporaryShield", everyNTurns: 3, durationTurns: 2, dmgReductionPct: 0.35 },
  // Brood Call (mid-fight summoning) and Brood Sovereign (reacts only to
  // a summoned Larva dying) are both skipped outright rather than
  // declared inert — Brood Sovereign would have literally nothing to react
  // to without Brood Call, unlike every other "not yet wired" entry above,
  // which at least describes a real single-creature mechanic.
  powdered_wings: { name: "Powdered Wings", type: "passive", trigger: "onHitTaken", inflictStatusOnAttacker: "drowsy" },
  dust_cloud: { delivery: "spell", damageType: "poison", name: "Dust Cloud", type: "active", cooldown: 3, dmgMult: 0.8, inflict: { status: "drowsy", chance: 1 } },
  // Thick Dust's whole effect ("Dust Cloud hits everyone instead") is
  // represented by giving Elder Voreth-Mauth this AoE variant directly,
  // rather than a separate passive that does nothing on its own.
  dust_cloud_aoe: { delivery: "spell", damageType: "poison", name: "Dust Cloud", type: "active", cooldown: 3, dmgMult: 0.8, aoe: true, inflict: { status: "drowsy", chance: 1 } },
  startled_flight: { damageType: "air", name: "Startled Flight", type: "active", cooldown: 4, dmgMult: 1.0, selfBuff: { agi: 20, spd: 10, turns: 1 } },
  dream_mist: { delivery: "spell", damageType: "poison", name: "Dream Mist", type: "active", cooldown: 5, dmgMult: 1.0, aoe: true, inflict: { status: "drowsy", chance: 1 } },
  // Not yet wired — an independent post-Accuracy-check miss chance has no
  // hook in the player's own attackConnects roll.
  mirror_scales: { name: "Mirror Scales", type: "passive", trigger: "independentMissChance", chance: 0.2 },
  // Reacts only to Mirror Scales actually triggering, so it's equally
  // unwired for the same reason.
  distorted_reality: { name: "Distorted Reality", type: "passive", trigger: "onMirrorScalesProc", selfBuff: { spd: 10, acc: 10, turns: 1 } },
  // Decisions Addendum (Tyler, 12 Nov 2026, approved): the mirror/illusion
  // theme lives in Disoriented and the Agility buffs, not the damage
  // type -- Elder Voreth-Sael is a fish, and it bites. Piercing.
  reflection_strike: { name: "Reflection Strike", type: "active", cooldown: 2, dmgMult: 1.45, damageType: "piercing", inflict: { status: "disoriented", chance: 1 } },
  ripple_veil: { damageType: "inherit", name: "Ripple Veil", type: "active", cooldown: 4, dmgMult: 0, selfBuff: { agi: 10, turns: 1 } },
  mirrored_assault: { name: "Mirrored Assault", type: "active", cooldown: 5, dmgMult: 1.8, damageType: "piercing", bonusVsStatus: { status: "disoriented", mult: 1.25 } },
  // Not yet wired — no hook fires when a creature uses a specific active,
  // only firstAttack-style one-shot bonuses (see Ambush/Patient Hunter
  // above).
  crystal_momentum: { name: "Crystal Momentum", type: "passive", trigger: "onActiveUse", selfBuff: { atkPct: 0.1, spd: 5, turns: 2 } },
  crystal_gore: { damageType: "piercing", name: "Crystal Gore", type: "active", cooldown: 3, dmgMult: 1.55 },
  crystal_hide: { name: "Crystal Hide", type: "passive", trigger: "flatDamageReduction", pct: 0.15 },
  crystal_hide_reflect: { name: "Crystal Hide", type: "passive", trigger: "onHitTaken", reflectPctOfAtk: 0.1 },
  // Reference doc engine gap #8 (Tyler, 12 Dec, optional fix): the codex's
  // own "Staggered" (now merged into the single Stagger status) was never
  // wired here -- added, same guaranteed-inflict shape as Rune Pulse's own.
  somersault_charge: { damageType: "blunt", name: "Somersault Charge", type: "active", cooldown: 5, dmgMult: 2.2, inflict: { status: "stagger", chance: 1 }, chargeOrPounce: true },

  // ---- Rau-Thauln — Thaun/Maur/Ravek/Vaelin/Voreth (Magical Creatures C)
  // ----
  // Apex Instinct is shared by all five sub-families — see the new
  // bonusVsHealthBelowPctAlways check in resolveEnemyActiveAbility above,
  // which (unlike the ability-specific bonusVsHealthBelowPct field) applies
  // regardless of which active the creature happens to use.
  apex_instinct: { name: "Apex Instinct", type: "passive", trigger: "bonusVsHealthBelowPctAlways", pct: 0.5, mult: 1.15 },
  // ---- Thaun ----
  predators_presence: { name: "Predator's Presence", type: "passive", trigger: "combatStartDebuff", debuff: { atkPct: -0.1, acc: -8, spd: -5 }, turns: 2 },
  // Not yet wired — reacts to the player being inflicted with Intimidated/
  // Broken Will, which (like Sovereign Predator's Draven-Drak namesake,
  // Ancient Instinct) has no on-inflict dispatch hook.
  sovereign_predator: { name: "Sovereign Predator", type: "passive", trigger: "onPlayerIntimidated", selfBuff: { atk: 3, def: 2 }, maxStacks: 5 },
  crushing_maul: { damageType: "blunt", name: "Crushing Maul", type: "active", cooldown: 3, dmgMult: 1.7, bonusVsStatus: { status: "intimidated", mult: 1.2 } },
  // Escalation to Broken Will (only applicable to already-Intimidated
  // targets) is dropped — always reapplies/refreshes Intimidated instead,
  // same simplification as Constrict's own unwired escalation above.
  dread_roar: { damageType: "inherit", name: "Dread Roar", type: "active", cooldown: 5, dmgMult: 0, aoe: true, inflict: { status: "intimidated", chance: 1 } },
  kings_hunt: { damageType: "inherit", name: "King's Hunt", type: "active", cooldown: 6, dmgMult: 2.3, bonusVsStatus: { status: "intimidated", mult: 1.4 }, healOnHitPct: 0.2 },
  // ---- Maur ----
  // Blink Predator/Master Blink Predator/Perfect Blink all react to Phase
  // Shift specifically having just been used — no dispatch hook for
  // "after using ability X" beyond the one-shot firstAttack case (see
  // Crystal Momentum above for the same gap).
  blink_predator: { name: "Blink Predator", type: "passive", trigger: "onActiveUse", watchFor: "phase_shift", selfBuff: { atkPct: 0.15, acc: 5 } },
  master_blink_predator: { name: "Master Blink Predator", type: "passive", trigger: "onActiveUse", watchFor: "phase_shift", ignoreDefensePct: 0.25 },
  perfect_blink: { name: "Perfect Blink", type: "passive", trigger: "onActiveUse", watchFor: "phase_shift", dodgeChanceBonus: 0.2, turns: 1 },
  blink_strike: { damageType: "spatial", name: "Blink Strike", type: "active", cooldown: 3, dmgMult: 1.6, inflict: { status: "spatial_fracture", chance: 1 } },
  phase_shift: { damageType: "inherit", name: "Phase Shift", type: "active", cooldown: 4, dmgMult: 0, selfBuff: { agi: 20, spd: 15, turns: 1 } },
  rift_rend: { damageType: "spatial", name: "Rift Rend", type: "active", cooldown: 5, dmgMult: 1.95, bonusVsStatus: { status: "spatial_fracture", mult: 1.3 } },
  impossible_pursuit: { damageType: "inherit", name: "Impossible Pursuit", type: "active", cooldown: 6, dmgMult: 2.2, bonusVsHealthBelowPct: { pct: 0.5, mult: 1.4 } },
  // ---- Ravek ----
  tunnel_hunter: { name: "Tunnel Hunter", type: "passive", trigger: "onActiveUse", watchFor: "tunnel_shift", selfBuff: { atkPct: 0.15, spd: 10 } },
  master_tunnel_hunter: { name: "Master Tunnel Hunter", type: "passive", trigger: "onActiveUse", watchFor: "tunnel_shift", ignoreDefensePct: 0.2 },
  living_tunnel_network: { name: "Living Tunnel Network", type: "passive", trigger: "onActiveUse", watchFor: "tunnel_shift", dmgReductionPct: 0.15, turns: 1 },
  burrow_assault: { damageType: "inherit", name: "Burrow Assault", type: "active", cooldown: 3, dmgMult: 1.55, inflict: { status: "unsteady", chance: 1 } },
  tunnel_shift: { damageType: "inherit", name: "Tunnel Shift", type: "active", cooldown: 4, dmgMult: 0, selfBuff: { agi: 20, turns: 1 } },
  cavebreaker: { damageType: "earth", name: "Cavebreaker", type: "active", cooldown: 5, dmgMult: 1.9, bonusVsStatus: { status: "unsteady", mult: 1.3 } },
  volcanic_ambush: { damageType: "fire", name: "Volcanic Ambush", type: "active", cooldown: 6, dmgMult: 2.2, aoe: true, inflict: { status: "unsteady", chance: 1 } },
  // ---- Vaelin ----
  canopy_hunter: { name: "Canopy Hunter", type: "passive", trigger: "firstAttack", dmgMultBonus: 1.15, critChanceBonus: 0.25 },
  master_canopy_hunter: { name: "Master Canopy Hunter", type: "passive", trigger: "onCrit", selfBuff: { spd: 10, acc: 10, turns: 1 } },
  diving_pounce: { damageType: "inherit", name: "Diving Pounce", type: "active", cooldown: 3, dmgMult: 1.6, inflict: { status: "off_balance", chance: 1 }, chargeOrPounce: true },
  branchbound_retreat: { damageType: "inherit", name: "Branchbound Retreat", type: "active", cooldown: 4, dmgMult: 0, selfBuff: { agi: 20, turns: 1 } },
  // Decisions Addendum (Tyler, 12 Nov 2026, approved): talons -- Slashing.
  death_from_above: { name: "Death From Above", type: "active", cooldown: 5, dmgMult: 2.0, damageType: "slashing", bonusVsStatus: { status: "off_balance", mult: 1.3 } },
  // ---- Voreth ----
  illusory_form: { name: "Illusory Form", type: "passive", trigger: "independentMissChance", chance: 0.15 },
  perfect_illusion: { name: "Perfect Illusion", type: "passive", trigger: "onMirrorScalesProc", selfBuff: { spd: 10, acc: 10, turns: 1 } },
  // Decisions Addendum (Tyler, 12 Nov 2026, approved): claws, not Spirit
  // -- same "illusion lives in the status, not the damage type" ruling
  // as Elder Voreth-Sael's own pair, above.
  phantom_strike: { name: "Phantom Strike", type: "active", cooldown: 3, dmgMult: 1.55, damageType: "slashing", inflict: { status: "disoriented", chance: 1 } },
  veilstep: { damageType: "inherit", name: "Veilstep", type: "active", cooldown: 4, dmgMult: 0, selfBuff: { agi: 20, turns: 1 } },
  mirror_hunt: { name: "Mirror Hunt", type: "active", cooldown: 5, dmgMult: 1.95, damageType: "slashing", bonusVsStatus: { status: "disoriented", mult: 1.3 } },

  // ---- Dreadroot (Magical Creatures D) ----
  // Corrupted Grove and Grave Bloom are now real (see the Summoner
  // support block further down, once a mid-fight summon mechanic
  // existed) — registered there rather than here since they're shared
  // infrastructure with Burrow Call/Nest Call/Brood Call. Blighted Soil/
  // Heart of Corruption still react to a summoned ALLY dying, which
  // nothing in this engine tracks distinctly from any other roster member
  // dying — still skipped outright, same reasoning as Brood Sovereign
  // above.
  root_harvest: { damageType: "earth", name: "Root Harvest", type: "active", cooldown: 5, dmgMult: 1.7, healOnHitPct: 0.5 },
  withering_roots: { damageType: "necrotic", name: "Withering Roots", type: "active", cooldown: 4, dmgMult: 1.5, aoe: true, inflict: { status: "blight_seed", chance: 1 } },

  // ---- Elementals (Magical Creatures D) ----
  // Elemental Form's Manifest/Ethereal toggle (different damage-dealt/
  // damage-taken multipliers every 2 turns) and Arcane Core (which reads
  // that same toggle state) have no engine hook — declared for fidelity
  // only, same as Diamond Shell's periodic shield above.
  elemental_form: { name: "Elemental Form", type: "passive", trigger: "periodicFormToggle", everyNTurns: 2, secondForm: { physicalTakenMult: 0.75, dealtMult: 0.85 } },
  arcane_core: { name: "Arcane Core", type: "passive", trigger: "onFormToggle", manifestDmgReductionPct: 0.15, etherealDmgBonusPct: 0.15 },
  primal_core: { name: "Primal Core", type: "passive", trigger: "everyPctHealthLostStacking", pct: 0.25, selfBuff: { atk: 5, def: 5 } },
  // Elemental Strike's source text gives 7 element-specific status
  // variants but no cooldown or Attack% at all — Fire/Burn is used as the
  // single representative variant (matching Breath Weapon/Inherited
  // Breath's own element simplification above), with a cooldown and
  // damage multiplier inferred to match this tier's other actives.
  elemental_strike: { name: "Elemental Strike", type: "active", cooldown: 2, dmgMult: 1.3, damageType: "fromCreature", inflict: { status: "burning", chance: 1 } },
  elemental_surge: { name: "Elemental Surge", type: "active", cooldown: 5, dmgMult: 1.8, damageType: "fromCreature", bonusVsStatus: { status: "burning", mult: 1.25 } },
  // Drops the "remove one negative status effect" clause (no cleanse
  // hook, same as several abilities above).
  elemental_shift: { damageType: "inherit", name: "Elemental Shift", type: "active", cooldown: 4, dmgMult: 0, selfBuff: { spd: 10, turns: 1 } },
  // Cataclysm is explicitly marked "(To be finalized when individual
  // elemental variants are expanded.)" in the codex itself — there is no
  // spec to implement, so it's skipped rather than approximated.

  // ---- Sul-Daun (Undead A) ----
  // Sul-Keth's own abilities (Bone Slash, Shield Crush, Bone Prison, Bone
  // Storm, Grave Formation, Hollow Frame, Reinforced Bones, Reassemble,
  // Runic Bones, Ossified Commander) were already authored during the
  // original engine build and need nothing new here. Relentless Dead
  // (Standard Sul-Daun only, which is skipped — already "Zombie") would
  // need an enemy-side cheat-death hook the engine doesn't have, so it's
  // never referenced by any tier actually added below.
  putrid_bite: { damageType: "piercing", name: "Putrid Bite", type: "active", cooldown: 3, dmgMult: 1.4, inflict: { status: "corpse_rot", chance: 1 } },
  grasping_dead: { damageType: "inherit", name: "Grasping Dead", type: "active", cooldown: 4, dmgMult: 1.2, inflict: { custom: { spd: -15, agi: -10, turns: 2 }, chance: 1 } },
  // Drops the "only while below 50% Health" gate and "immune to forced
  // movement" clause — regenPerTurn already only fires while not at full
  // Health, which is close enough to the intent.
  rootbound: { name: "Rootbound", type: "passive", trigger: "regenPerTurn", pct: 0.03 },
  root_snare: { damageType: "earth", name: "Root Snare", type: "active", cooldown: 4, dmgMult: 1.3, inflict: { status: "rooted", chance: 1 } },
  // Drops the Fire-specific extra reduction — flatDamageReduction doesn't
  // distinguish incoming damage by element.
  ancient_preservation: { name: "Ancient Preservation", type: "passive", trigger: "flatDamageReduction", pct: 0.1 },
  crushing_grip: { damageType: "blunt", name: "Crushing Grip", type: "active", cooldown: 4, dmgMult: 1.7, bonusVsStatus: { status: "rooted", mult: 1.4 } },
  // Not yet wired — "cast an active on death" has no hook (matches
  // Reassemble's reformOnDeath trigger above, also declared but unwired).
  volatile_corpse: { name: "Volatile Corpse", type: "passive", trigger: "castActiveOnDeath", castsAbility: "putrid_burst" },
  // Cooldown is inferred (the source gives none) to match this tier's
  // other AoE finishers, since Bloated Sul-Daun also uses this directly
  // as a normal active, not only via the unwired Volatile Corpse trigger.
  putrid_burst: { damageType: "necrotic", name: "Putrid Burst", type: "active", cooldown: 5, dmgMult: 1.6, aoe: true, inflict: { status: "corpse_rot", chance: 1 } },
  // Not yet wired — reacts specifically to another allied Sul-Daun dying;
  // no Sul-Daun ability actually summons Sul-Daun (see the Summoner
  // support block further down for what does exist), so this has nothing
  // to react to regardless (matches Blighted Soil/Sovereign Predator
  // above).
  unending_horde: { name: "Unending Horde", type: "passive", trigger: "onAlliedSulDaunDeath", selfBuff: { atk: 2 }, healPctMaxHpOnTrigger: 0.05 },
  // Drops the "targets already suffering Corpse Rot also lose 10 Defense"
  // conditional add-on debuff — inflict has no "only if already has
  // status X" branch, matching several dropped conditionals above.
  grave_tide: { damageType: "necrotic", name: "Grave Tide", type: "active", cooldown: 6, dmgMult: 1.8, aoe: true },

  // ---- Sul-Rau (Undead B) ----
  // Marked Quarry (a single-target lock the creature selects at combat
  // start and can't be forced off) has no dispatch hook — every ability
  // below that conditioned a bonus on "if target is the Marked Quarry"
  // drops that clause and keeps its unconditional base multiplier.
  black_ichor: { name: "Black Ichor", type: "passive", trigger: "regenPerTurn", pct: 0.05 },
  unfinished_vengeance: { name: "Unfinished Vengeance", type: "passive", trigger: "markedQuarrySelect" },
  living_memory: { name: "Living Memory", type: "passive", trigger: "accuracyReductionImmune" },
  sever_the_heart: { damageType: "slashing", name: "Sever the Heart", type: "active", cooldown: 4, dmgMult: 2.0 },
  relentless_assault: { damageType: "inherit", name: "Relentless Assault", type: "active", cooldown: 3, dmgMult: 1.7 },
  soul_rend: { damageType: "spirit", name: "Soul Rend", type: "active", cooldown: 5, dmgMult: 1.9, inflict: { custom: { def: -15, turns: 3 }, chance: 1 } },
  execute_the_guilty: { damageType: "inherit", name: "Execute the Guilty", type: "active", cooldown: 5, dmgMult: 2.2, bonusVsHealthBelowPct: { pct: 0.35, mult: 1.6 } },
  rage_unbound: { name: "Rage Unbound", type: "passive", trigger: "healthBelowPct", threshold: 0.5, selfBuff: { atk: 20, spd: 10 }, oncePerCombat: true },
  death_frenzy: { damageType: "inherit", name: "Death Frenzy", type: "active", cooldown: 5, dmgMult: 1.8, aoe: true },
  endless_pursuit: { damageType: "inherit", name: "Endless Pursuit", type: "active", cooldown: 6, dmgMult: 0, selfBuff: { spd: 25, atkPct: 0.2, turns: 3 } },

  // ---- Voran-Daun (Undead B) ----
  living_heart: { name: "Living Heart", type: "passive", trigger: "regenPerTurn", pct: 0.04 },
  // Residual Memory's chance-based counter — see the new counterChance/
  // counterPctOfAtk branch in applyEnemyOnHitTakenPassives above.
  residual_memory: { name: "Residual Memory", type: "passive", trigger: "onHitTaken", counterChance: 0.25, counterPctOfAtk: 1.0 },
  flesh_hammer: { damageType: "blunt", name: "Flesh Hammer", type: "active", cooldown: 3, dmgMult: 1.7, inflict: { custom: { spd: -10, turns: 2 }, chance: 1 } },
  rending_claw: { damageType: "slashing", name: "Rending Claw", type: "active", cooldown: 4, dmgMult: 1.8, inflict: { status: "bleed", chance: 1 } },
  // Four Living Hearts (an enemy-side cheat-death: survive at 0 Health by
  // losing a "heart" instead) has no engine hook — matches Relentless
  // Dead above, also declared but unwired for the same reason.
  four_living_hearts: { name: "Four Living Hearts", type: "passive", trigger: "heartCheatDeath", hearts: 4 },
  unstoppable_momentum: { name: "Unstoppable Momentum", type: "passive", trigger: "stunKnockbackImmune" },
  // Perfect Fleshcraft's damage cap — see the new damageCapPctMaxHp branch
  // in applyEnemyFlatDamageReduction above.
  perfect_fleshcraft: { name: "Perfect Fleshcraft", type: "passive", trigger: "damageCapPctMaxHp", pct: 0.2 },
  catastrophic_slam: { damageType: "blunt", name: "Catastrophic Slam", type: "active", cooldown: 5, dmgMult: 2.2, aoe: true },
  // Flesh Reconstruction's self-heal — see the new healSelfPct branch
  // resolveEnemyRetaliation now applies alongside healOnHitPct above.
  flesh_reconstruction: { damageType: "inherit", name: "Flesh Reconstruction", type: "active", cooldown: 6, dmgMult: 0, healSelfPct: 0.25 },
  // Drops the "heal 5% max Health per Bleeding enemy" clause — no hook
  // scans every combatant's status list from inside an active's resolver.
  harvest_of_limbs: { damageType: "slashing", name: "Harvest of Limbs", type: "active", cooldown: 6, dmgMult: 2.1 },

  // ---- Mauven-Sulei (Undead B) ----
  // Ethereal Form's Manifest/feeding-state toggle (and everything that
  // reads it — Refusal of the River, Veil of Agony, Endless Torment) has
  // no engine hook, matching Elemental Form's own toggle above. Their
  // actives below still work as ordinary attacks independent of the
  // unwired toggle state.
  ethereal_form: { name: "Ethereal Form", type: "passive", trigger: "etherealToggle" },
  refusal_of_the_river: { name: "Refusal of the River", type: "passive", trigger: "etherealCheatDeath" },
  veil_of_agony: { name: "Veil of Agony", type: "passive", trigger: "accuracyReductionImmune" },
  endless_torment: { name: "Endless Torment", type: "passive", trigger: "etherealRegen", pct: 0.05 },
  soul_drain: { damageType: "spirit", name: "Soul Drain", type: "active", cooldown: 5, dmgMult: 2.2 },
  wail_beyond_death: { damageType: "spirit", name: "Wail Beyond Death", type: "active", cooldown: 5, dmgMult: 1.7, aoe: true, inflict: { custom: { acc: -10, turns: 2 }, chance: 1 } },
  spirit_rend: { damageType: "spirit", name: "Spirit Rend", type: "active", cooldown: 4, dmgMult: 1.9 },
  ghostly_grasp: { damageType: "spirit", name: "Ghostly Grasp", type: "active", cooldown: 4, dmgMult: 1.6, inflict: { custom: { spd: -15, turns: 2 }, chance: 1 } },
  death_wail: { damageType: "spirit", name: "Death Wail", type: "active", cooldown: 6, dmgMult: 2.0, aoe: true, inflict: { status: "soulbound", chance: 1 } },
  // Drops the "refresh Soulbound" clause — heal-on-use is the only part
  // that carries over cleanly as an unconditional bonus.
  eternal_grasp: { damageType: "spirit", name: "Eternal Grasp", type: "active", cooldown: 6, dmgMult: 2.1, bonusVsStatus: { status: "soulbound", mult: 1.0 }, healOnHitPct: 0.15 },

  // ---- Orvuin (Undead B) ----
  // Reuses the combat-start-debuff hook Draconic/Predator's Presence
  // introduced — Haunting Presence is worded as a continuous while-alive
  // aura rather than a one-shot opener, but a single applied-once debuff
  // that lasts most of a normal fight is a close enough approximation.
  haunting_presence: { name: "Haunting Presence", type: "passive", trigger: "combatStartDebuff", debuff: { acc: -5 }, turns: 3 },
  spectral_touch: { damageType: "spirit", name: "Spectral Touch", type: "active", cooldown: 3, dmgMult: 1.4 },
  // Not yet wired — applies its debuff to whoever THIS creature hits on
  // ANY attack (not just its actives), which the passive-dispatch surface
  // doesn't cover.
  lingering_regret: { name: "Lingering Regret", type: "passive", trigger: "debuffOnHitDealt", debuff: { atkPct: -0.1 }, turns: 2 },
  soul_chill: { damageType: "spirit", name: "Soul Chill", type: "active", cooldown: 4, dmgMult: 1.2, inflict: { custom: { spd: -15, turns: 2 }, chance: 1 } },
  // Not yet wired — reacts to ANY combatant dying, which resolveKill
  // doesn't currently broadcast to other alive enemies (matches Blighted
  // Soil above).
  echoes_of_death: { name: "Echoes of Death", type: "passive", trigger: "onAnyDeath", selfBuff: { atk: 4, acc: 4 } },
  wail_of_the_forgotten: { damageType: "spirit", name: "Wail of the Forgotten", type: "active", cooldown: 5, dmgMult: 1.5, aoe: true, inflict: { status: "fear", chance: 1 } },
  soul_rend_orvuin: { damageType: "spirit", name: "Soul Rend", type: "active", cooldown: 4, dmgMult: 1.8 },
  deathly_lament: { damageType: "spirit", name: "Deathly Lament", type: "active", cooldown: 5, dmgMult: 1.7, inflict: { custom: { acc: -15, turns: 3 }, chance: 1 } },
  endless_mourning: { name: "Endless Mourning", type: "passive", trigger: "healthBelowPct", threshold: 0.5, selfBuff: { acc: 15, agi: 15 }, oncePerCombat: true },
  // Drops the "+10% per defeated creature" scaling clause — no
  // death-counter tracking (matches Echoes of Death's own gap above).
  death_chorus: { damageType: "spirit", name: "Death Chorus", type: "active", cooldown: 6, dmgMult: 1.8, aoe: true, inflict: { status: "fear", chance: 1 } },

  // ---- Homunculus family (Constructs) ----
  artificial_construct: { name: "Artificial Construct", type: "passive", trigger: "elementalResist", immuneTo: ["bleed", "fear", "venom"] },
  arcane_jab: { damageType: "force", name: "Arcane Jab", type: "active", cooldown: 3, dmgMult: 1.4 },
  reinforced_frame: { name: "Reinforced Frame", type: "passive", trigger: "flatDamageReduction", pct: 0.15 },
  shield_bash: { damageType: "blunt", name: "Shield Bash", type: "active", cooldown: 4, dmgMult: 1.4, inflict: { custom: { spd: -15, turns: 2 }, chance: 1 } },
  // "Lowest-health allied Construct" and the damage-redirect clause are
  // both dropped — packAuraBuff buffs every alive packmate rather than
  // computing the single lowest-health one, and there's no redirect-
  // incoming-damage-to-another-packmate hook at all.
  guard_protocol: { damageType: "inherit", name: "Guard Protocol", type: "active", cooldown: 5, dmgMult: 0, packAuraBuff: { def: 10, turns: 3 } },
  runic_core: { name: "Runic Core", type: "passive", trigger: "healthBelowPct", threshold: 0.5, selfBuff: { atkPct: 0.15, acc: 10 }, oncePerCombat: true },
  overclock: { damageType: "inherit", name: "Overclock", type: "active", cooldown: 5, dmgMult: 0, selfBuff: { spd: 20, atkPct: 0.2, turns: 2 } },
  arcane_strike: { damageType: "force", name: "Arcane Strike", type: "active", cooldown: 4, dmgMult: 1.8 },
  // Not yet wired — matches Royal Pheromones/Ossified Commander's own
  // leaderAura trigger above, also declared but never dispatched.
  guardian_directive: { name: "Guardian Directive", type: "passive", trigger: "leaderAura", buff: { def: 5, acc: 5 } },
  rune_pulse: { delivery: "spell", damageType: "force", name: "Rune Pulse", type: "active", cooldown: 5, dmgMult: 1.5, aoe: true, inflict: { status: "stagger", chance: 1 } },
  // Approximates "a barrier equal to 25% max Health for 3 turns" as an
  // equivalent instant self-heal — no temporary-damage-absorption shield
  // mechanic exists for enemies (only healSelfPct's flat heal, just
  // introduced above for Flesh Reconstruction).
  arcane_barrier: { damageType: "inherit", name: "Arcane Barrier", type: "active", cooldown: 6, dmgMult: 0, healSelfPct: 0.25 },
  perfect_construction: { name: "Perfect Construction", type: "passive", trigger: "healthBelowPct", threshold: 0.5, selfBuff: { atk: 10, def: 10 }, oncePerCombat: true },
  cataclysm_beam: { delivery: "spell", damageType: "force", name: "Cataclysm Beam", type: "active", cooldown: 6, dmgMult: 2.2, aoe: true, bonusVsStatus: { status: "stagger", mult: 1.25 } },

  // ---- Thueln-Maur (Constructs) ----
  // Stone Fist/Branch Slam/Crystal Lance/Mana Pulse/Cataclysmic Slam/
  // Elemental Convergence/Guardian's Judgment have no Appendix A entry
  // anywhere in the codex, only bare name references in their creature's
  // own Active Abilities row — authored here matching each tier's own
  // power level, same "fill the gap" approach used for Charge/Smash/
  // King's Maul/Rallying Roar in the Wild Mammals batch.
  earthen_form: { name: "Earthen Form", type: "passive", trigger: "flatDamageReduction", pct: 0.1 },
  stone_fist: { damageType: "earth", name: "Stone Fist", type: "active", cooldown: 3, dmgMult: 1.4 },
  crushing_blow: { name: "Crushing Blow", type: "active", damageType: "blunt", cooldown: 4, dmgMult: 1.5, inflict: { status: "crushed", chance: 1 } },
  living_timber: { name: "Living Timber", type: "passive", trigger: "regenPerTurn", pct: 0.03 },
  branch_slam: { damageType: "blunt", name: "Branch Slam", type: "active", cooldown: 4, dmgMult: 1.5, inflict: { custom: { spd: -10, turns: 2 }, chance: 1 } },
  // Not yet wired — no hook floors a specific stat against reduction
  // below its own base value for an enemy (Bedrock does this for the
  // player's Defense only).
  living_fortress: { name: "Living Fortress", type: "passive", trigger: "defenseFloorAtBase" },
  // Not yet wired — a per-ROUND (not per-fight) first-hit reduction has
  // no matching trigger; firstAttack above only ever fires once per fight.
  arcane_reflection: { name: "Arcane Reflection", type: "passive", trigger: "firstMagicalHitPerRoundReduction", pct: 0.5, reflectPctOfPrevented: 0.25 },
  crystal_lance: { delivery: "spell", damageType: "piercing", name: "Crystal Lance", type: "active", cooldown: 4, dmgMult: 1.8 },
  mana_pulse: { delivery: "spell", damageType: "force", name: "Mana Pulse", type: "active", cooldown: 5, dmgMult: 1.6, aoe: true },
  // Perfect Harmony ("gain the benefits of Earth, Nature, and Crystal
  // Cores simultaneously") isn't its own separate ability — Elder
  // Thueln-Maur's passives list below just includes Earthen Form and
  // Living Timber (the two of those three cores that are actually wired
  // mechanics) directly, rather than re-declaring their effects under a
  // new name.
  cataclysmic_slam: { damageType: "blunt", name: "Cataclysmic Slam", type: "active", cooldown: 6, dmgMult: 2.2, aoe: true },
  elemental_convergence: { damageType: "fire", name: "Elemental Convergence", type: "active", cooldown: 5, dmgMult: 1.9, inflict: { status: "burning", chance: 1 } },
  guardians_judgment: { damageType: "divine", name: "Guardian's Judgment", type: "active", cooldown: 6, dmgMult: 2.4 },

  // ---- Summoner support (see resolveEnemySummon/buildSummonedEnemyRecord
  // in engine/combat.js) — these were skipped outright in earlier codex
  // batches for lacking a mid-fight summon mechanic; now that one exists,
  // they're wired for real. Every `creatureId`/`pool` entry below points
  // at a real BESTIARY id — reusing "giantRat"/"stoneback_beetle"/
  // "zombie"/"skeleton" rather than inventing new ones for creatures the
  // codex names but this bestiary never gave a real entry ("Root Zombie",
  // "Rot Hound").
  burrow_call: { damageType: "inherit", name: "Burrow Call", type: "active", cooldown: 6, dmgMult: 0, summon: { creatureId: "giantRat", countMin: 2, countMax: 3, maxActive: 6 } },
  nest_call: { damageType: "inherit", name: "Nest Call", type: "active", cooldown: 5, dmgMult: 0, oncePerCombat: true, summon: { creatureId: "stoneback_beetle", count: 2, onlyIfAlliesBelow: 4 } },
  brood_call: { damageType: "inherit", name: "Brood Call", type: "active", cooldown: 6, dmgMult: 0, summon: { creatureId: "valdrekKethLarva", count: 2, maxActive: 4 } },
  // Drops the "allied undead gain +10 Accuracy/+10% Attack for 3 turns"
  // clause — packAuraBuff only reaches packmates sharing this creature's
  // own `group`, which the summoned Zombie/Skeleton don't have.
  // Grave Bloom and Corrupted Grove share one capKey — the codex caps
  // Dreadroot at "4 summons" total, not 4 from each ability separately.
  grave_bloom: { damageType: "inherit", name: "Grave Bloom", type: "active", cooldown: 6, dmgMult: 0, summon: { pool: ["zombie", "skeleton"], count: 2, maxActive: 4, capKey: "dreadroot_undead" } },
  corrupted_grove: { name: "Corrupted Grove", type: "passive", trigger: "periodicSummon", everyNTurns: 3, pool: ["zombie", "skeleton"], count: 1, maxActive: 4, healPctIfMaxed: 0.05, capKey: "dreadroot_undead" },

  // ---- Criminal Underworld (Gate 5B.8 skills codex) — Offensive actives.
  // H-codes are the codex's own cross-reference numbers, kept in trailing
  // comments so a BESTIARY entry's "Active: H0x" can be translated to the
  // real key once the nine Criminal Underworld creatures are built.
  // "Until its next turn" reads as turns: 1 — the initiative system
  // (engine/combat.js) ticks every self-buff/debuff down once per round in
  // beginTurn, so a 1-turn effect clears right before this creature's own
  // next action, same as the duration already means everywhere else in
  // this file.
  opportunistic_strike: { damageType: "inherit", name: "Opportunistic Strike", type: "active", cooldown: 3, dmgMult: 1.3, bonusVsHealthBelowPct: { pct: 0.5, mult: 1.5 / 1.3 } }, // H01
  committed_assault: { damageType: "inherit", name: "Committed Assault", type: "active", cooldown: 4, dmgMult: 1.6, selfDebuff: { def: -5, turns: 1 } }, // H02
  // accBonus (new field, engine/combat.js's resolveEnemyActiveAbility/
  // resolveEnemyRetaliation): a flat Accuracy bonus added to THIS single
  // attack roll only, unlike selfBuff/selfDebuff (which apply after the
  // roll and last into next round) — "for this attack" has no other way
  // to land before the roll it's meant to affect.
  precise_shot: { delivery: "ranged", damageType: "piercing", name: "Precise Shot", type: "active", cooldown: 3, dmgMult: 1.4, accBonus: 10 }, // H04
  suppressing_strike: { damageType: "inherit", name: "Suppressing Strike", type: "active", cooldown: 4, dmgMult: 1.1, inflict: { custom: { acc: -8, turns: 2 }, chance: 1 } }, // H05
  // bonusVsAllyAlive (engine/combat.js's resolveEnemyActiveAbility): "145%
  // when another human ally is alive" — any other alive, non-friendly
  // packmate in the fight counts (see the engine comment for why this
  // isn't gated on a literal "human" tag).
  coordinated_assault: { damageType: "inherit", name: "Coordinated Assault", type: "active", cooldown: 4, dmgMult: 1.2, bonusVsAllyAlive: { mult: 1.45 / 1.2 } }, // H11
  heavy_impact: { damageType: "inherit", name: "Heavy Impact", type: "active", cooldown: 5, dmgMult: 1.85, selfDebuff: { spd: -10, turns: 1 } }, // H12
  exposed_weakness: { damageType: "inherit", name: "Exposed Weakness", type: "active", cooldown: 4, dmgMult: 1.25, inflict: { custom: { def: -5, turns: 2 }, chance: 1 } }, // H14
  // "No more than 3 distinct targets" (Combat Test Pass 3, Section 6): the
  // generic aoe branch (engine/combat.js's resolveEnemyAction) has no cap
  // of its own — it hits the player plus every alive ally, so this relied
  // on today's 2-companion content ceiling to coincidentally never exceed
  // 3, not on an actual rule. aoeMaxTargets enforces the codex's own cap
  // directly (player counts as the first of the 3), independent of how
  // many companions ever end up existing.
  calculated_volley: { damageType: "piercing", name: "Calculated Volley", type: "active", cooldown: 5, dmgMult: 0.95, aoe: true, aoeMaxTargets: 3 }, // H16
  heavy_commitment: { damageType: "inherit", name: "Heavy Commitment", type: "active", cooldown: 6, dmgMult: 2.1, selfDebuff: { def: -8, turns: 1 } }, // H17
  breakthrough_order: { damageType: "inherit", name: "Breakthrough Order", type: "active", cooldown: 6, dmgMult: 1.5, packAuraBuff: { atkPct: 0.10, turns: 1, maxTargets: 2 } }, // H19
  scorpion_lunge: { damageType: "piercing", name: "Scorpion Lunge", type: "active", cooldown: 5, dmgMult: 1.85, inflict: { status: "venom", chance: 1 }, selfDebuff: { acc: -10, turns: 1 } }, // H21

  // ---- Criminal Underworld (Gate 5B.8 skills codex) — Defensive, passive
  // and reaction abilities. dmgReduction (engine/combat.js's
  // rollPlayerDamage/allyAggressiveAction) is a new flat-percentage field:
  // the final shave off whatever damage already made it through every
  // other multiplier and the Defense subtraction — a creature-side
  // counterpart to the player's own damageReductionTurns-style fields.
  guarded_stance: { damageType: "inherit", name: "Guarded Stance", type: "active", cooldown: 4, dmgMult: 0, selfBuff: { dmgReduction: 0.20, turns: 1 } }, // H03
  // H06 Countering Guard: "an explicit out-of-turn reaction dealing 40%
  // Attack damage. Maximum once per round; cannot trigger recursively."
  // Live — see engine/combat.js's checkCounteringGuard, which fires this
  // the instant the player's own hit against this creature lands, as a
  // genuine extra action outside the creature's normal initiative slot
  // (the one other deliberate exception to "every combatant acts exactly
  // once a round," alongside flurry's guaranteed extra swing — flurry is
  // keyed off Speed, this is keyed off being hit).
  countering_guard: { name: "Countering Guard", type: "passive", trigger: "counterOnHit", dmgMult: 0.4 }, // H06
  // survivedBelowPct (engine/combat.js's checkEnemyLowHealthTriggers): a
  // new passive trigger — fires immediately the same round the creature
  // survives a hit at or below `pct` Health, not on the next round's tick
  // like the pre-existing healthBelowPct trigger (tickEnemyPassives),
  // and grants an ordinary timed selfBuff/packAuraBuff rather than
  // applyPermanentSelfBuff's permanent one.
  veteran_discipline: { name: "Veteran Discipline", type: "passive", trigger: "survivedBelowPct", pct: 0.5, selfBuff: { def: 5, turns: 2 }, oncePerCombat: true }, // H07
  // Prepared Opening ("First damaging attack attempt gains +10 Accuracy
  // and ×1.20 damage... consumed even on a miss"): both the damage half
  // (dmgMultBonus) and the Accuracy half (accBonus, a NEW firstAttack-
  // passive field — distinct from an ability's own flat accBonus field,
  // added for Precise Shot/H04 — the two now add together if a creature
  // ever carried both) reuse the existing firstAttack trigger gate
  // (resolveEnemyActiveAbility, engine/combat.js), which already marks
  // itself consumed (enemy.firstActiveUsed = true) before any hit/miss
  // roll happens, so "even on a miss" falls out for free. Still not
  // modeled: a creature's very first ATTACK being a plain basic attack
  // (no eligible Active at all) never touches firstActiveUsed, so
  // Prepared Opening stays live for whenever this creature's first Active
  // actually comes — the codex's "first damaging attack attempt" (any
  // attack, not just an Active) is broader than that, but nothing in this
  // engine lets a passive attach itself to a plain basic attack at all.
  prepared_opening: { name: "Prepared Opening", type: "passive", trigger: "firstAttack", dmgMultBonus: 1.20, accBonus: 10 }, // H08
  protective_cover: { damageType: "inherit", name: "Protective Cover", type: "active", cooldown: 4, dmgMult: 0, packAuraBuff: { dmgReduction: 0.20, turns: 1, maxTargets: 1 } }, // H10
  last_stand: { name: "Last Stand", type: "passive", trigger: "survivedBelowPct", pct: 0.25, selfBuff: { dmgReduction: 0.15, turns: 2 }, oncePerCombat: true }, // H20

  // ---- Criminal Underworld (Gate 5B.8 skills codex) — Leadership,
  // support, and summoning.
  // packAuraBuff's maxTargets (applyPackAuraBuff, engine/combat.js) now
  // actually caps recipients to the codex's own "up to N other allies"
  // instead of the old uncapped-group approximation (see H10/H19 below).
  focused_rally: { damageType: "inherit", name: "Focused Rally", type: "active", cooldown: 5, dmgMult: 0, packAuraBuff: { acc: 5, turns: 2, maxTargets: 2 } }, // H09
  defensive_command: { damageType: "inherit", name: "Defensive Command", type: "active", cooldown: 5, dmgMult: 0, packAuraBuff: { def: 5, turns: 2, maxTargets: 3 } }, // H13
  resolute_command: { name: "Resolute Command", type: "passive", trigger: "survivedBelowPct", pct: 0.5, packAuraBuff: { acc: 5, turns: 2, maxTargets: 3 }, oncePerCombat: true }, // H15
  // conditionalPackAuraBuff (engine/combat.js's resolveEnemyActiveAbility):
  // picks between two packAuraBuff shapes using the commander's OWN
  // current Health fraction at cast time. The codex doesn't say which
  // side of the 50% threshold maps to which bonus — inferred default:
  // healthy presses the advantage (Accuracy), hurt calls for a
  // defensive order instead (Defense). Flip abovePct/atOrBelowPct here
  // if that reads backwards.
  adaptive_orders: { damageType: "inherit", name: "Adaptive Orders", type: "active", cooldown: 5, dmgMult: 0, conditionalPackAuraBuff: { pct: 0.5, abovePct: { acc: 5, turns: 2, maxTargets: 3 }, atOrBelowPct: { def: 5, turns: 2, maxTargets: 3 } } }, // H18

  // H22/H23: Call the Crew (Bandit Captain -> Bandit Cutthroat) and Guard
  // Reinforcements (Merchant Lord Guard Captain -> Veteran Merchant
  // Guard) — "maximum four living hostiles, 60% arrival HP, no
  // arrival-round attack, no rewards from the summon" (Gate 5B.8). The
  // level passed to resolveEnemySummon is always the summoner's own
  // (rollEncounterGroup's existing convention), so the summoned Veteran
  // Merchant Guard resolves whichever of its V1/V2/V3 equipment bands
  // matches that level, same as if it had spawned normally.
  call_the_crew: { damageType: "inherit", name: "Call the Crew", type: "active", cooldown: 6, dmgMult: 0, oncePerCombat: true, summon: { creatureId: "bandit_cutthroat", count: 1, maxActive: 4, arrivalHpPct: 0.6, noArrivalAttack: true } }, // H22
  guard_reinforcements: { damageType: "inherit", name: "Guard Reinforcements", type: "active", cooldown: 6, dmgMult: 0, oncePerCombat: true, summon: { creatureId: "veteran_merchant_guard", count: 1, maxActive: 4, arrivalHpPct: 0.6, noArrivalAttack: true } }, // H23

  // ---- Dregnar Ashvein (World Boss, Step 4 Stage A) ----
  // Data records only — WHICH of these fires each turn is a bespoke,
  // priority-ordered/stateful selection (engine/combat.js's
  // resolveDregnarAction), not the shared random-eligible-pick every
  // other creature's `actives` array goes through, so Dregnar carries no
  // `actives: [...]` array referencing these ids. Kept here anyway as the
  // single source of truth for cooldown/dmgMult/inflict, exactly like
  // every other creature's entries, rather than hardcoding the numbers a
  // second time in the resolver.
  // `tags: ["banksGuardedAccuracy"]` (Phase 3 3c): matched by
  // modifiers.js's own "passive:dra_p01_guarded_concentration" entry via
  // applyAndReact.onActionUsed -- casting Barrier banks the pending +5
  // Accuracy bonus, dispatched generically off this tag (not Barrier's
  // id), same convention Seedbearer/Siege Corps:6 already established.
  dra_barrier: { damageType: "inherit", name: "Shifting Water Barrier", type: "active", cooldown: 5, dmgMult: 0, selfBuff: { dmgReduction: 0.25, turns: 1 }, tags: ["banksGuardedAccuracy"] }, // DRA-A01
  dra_hammerfall: { damageType: "blunt", name: "Vosgard Hammerfall", type: "active", cooldown: 2, dmgMult: 1.15 }, // DRA-A02
  dra_cleave: { damageType: "frost", name: "Black-Ice Cleave", type: "active", cooldown: 3, dmgMult: 1.35, inflict: { status: "chilled", chance: 0.25 } }, // DRA-A03
  dra_judgment: { damageType: "frost", name: "Ashquench Judgment", type: "active", cooldown: 5, dmgMult: 1.75 }, // DRA-A04 — telegraphed two-phase ability, bespoke handling
  // Numerically identical to the existing frost_bite (1.10x, cooldown 2,
  // 30% Chilled) — the design doc's own "existing Frost Bite pattern
  // adapted presentation" note — kept as its own entry rather than
  // aliasing frost_bite so a later balance change to one never silently
  // moves the other.
  dra_frostbite_brand: { damageType: "frost", name: "Frostbite Brand", type: "active", cooldown: 2, dmgMult: 1.10, inflict: { status: "chilled", chance: 0.3 } }, // DRA-A05
  // Phase 3 3c: Dregnar's three built-in passives, now real registry
  // entries (modifiers.js's own "passive:dra_p0{1,2,3}_..." keys) picked
  // up via BESTIARY.dregnar_ashvein.passives (the existing passive
  // source, 2f) -- no `trigger` field, since dispatch is entirely by
  // hook (turn.start/applyAndReact.onActionUsed/applyAndReact.onHitDealt),
  // not by the older trigger-string convention every other passive
  // above still uses.
  dra_p01_guarded_concentration: { name: "Guarded Concentration", type: "passive" },
  dra_p02_martial_precision: { name: "Martial Precision", type: "passive" },
  dra_p03_first_swords_resolve: { name: "First Sword's Resolve", type: "passive" },

  // ---- test_enrage_boss (Phase 3 3e) ----
  // TEST-ONLY abilities for the proof-of-genericity second boss kit
  // (js/data/bosskits.js's own BOSS_KITS.test_enrage_boss) -- never
  // referenced by any real BESTIARY entry, only attached to a runtime
  // clone of an existing creature by tools/tests/
  // phase3_3e_test_boss_kit_proof.js. test_enrage_slam is the kit's own
  // telegraphed wind-up (see BOSS_KITS.test_enrage_boss.windups); the
  // other four are ordinary single-target actives, same shape as any
  // other enemy active. test_enrage_atk_bonus has no `trigger` field,
  // same reason Dregnar's own dra_p0x passives above don't -- dispatch
  // is entirely by hook (turn.start/stat.atk), not the older
  // trigger-string convention.
  test_calm_bite: { damageType: "slashing", name: "Test Bite", type: "active", cooldown: 2, dmgMult: 1.0 },
  test_calm_claw: { damageType: "slashing", name: "Test Claw", type: "active", cooldown: 2, dmgMult: 1.0 },
  test_enrage_slam: { damageType: "blunt", name: "Test Enraged Slam", type: "active", cooldown: 4, dmgMult: 1.5 },
  test_enrage_normal_claw: { damageType: "slashing", name: "Test Enraged Claw", type: "active", cooldown: 2, dmgMult: 1.1 },
  test_enrage_bonus_strike: { damageType: "slashing", name: "Test Bonus Strike", type: "active", cooldown: 2, dmgMult: 1.1 },
  test_enrage_atk_bonus: { name: "Test Enrage Fury", type: "passive" },

  // ---- Sanguivorum Criminal Underworld Division (Codex v0.3, Step 4.A
  // owner-approved) — 11 identities, IA-01..IA-34 register. Distinct from
  // the unrelated "Criminal Underworld (Gate 5B.8 skills codex)" Sahrimor
  // leadership block above (focused_rally/call_the_crew/...) — same label
  // used for two different, unrelated codices; kept apart here by key name
  // and this comment rather than relabeling the older section, which is
  // out of this division's scope. Six of the 34 are reused verbatim at
  // their existing ids rather than duplicated: ambush_bonus, patient_hunter,
  // rend, disarm_swipe, shield_bash, reckless_charge (each individual
  // record's own "(existing)" label matches those six only — the codex's
  // Appendix A catalog mislabels four of those same six as "New approved
  // design" against its own Section 08 "(existing)" tags; existing engine
  // ids are reused regardless of that label mismatch, per Appendix A's own
  // "no change to approved effect" dependency note on each one).
  club_smash: { damageType: "blunt", name: "Club Smash", type: "active", cooldown: 3, dmgMult: 1.5 }, // SANG-A001 / IA-01
  quick_stab: { damageType: "piercing", name: "Quick Stab", type: "active", cooldown: 3, dmgMult: 1.25, accBonus: 3 }, // IA-03
  committed_slash: { damageType: "slashing", name: "Committed Slash", type: "active", cooldown: 4, dmgMult: 1.6, selfDebuff: { def: -5, turns: 1 } }, // IA-04
  spotters_signal: { damageType: "inherit", name: "Spotter's Signal", type: "active", cooldown: 5, dmgMult: 0, packAuraBuff: { acc: 8, turns: 2 } }, // IA-06
  crossbow_volley: { damageType: "piercing", name: "Crossbow Volley", type: "active", cooldown: 3, dmgMult: 1.3 }, // IA-07
  dirty_cut: { damageType: "slashing", name: "Dirty Cut", type: "active", cooldown: 3, dmgMult: 1.1, inflict: { status: "bleed", chance: 0.5 } }, // IA-09
  ambush_blow: { damageType: "inherit", name: "Ambush Blow", type: "active", cooldown: 4, dmgMult: 1.65 }, // IA-11
  // Smuggler's Caution (IA-13): own trigger name, deliberately NOT the
  // existing-but-unwired combatStartBuff (tunnel_fighter/draconic_presence
  // use that one) — wiring that shared trigger would change those other,
  // already-shipped creatures' behavior from inert to live, outside this
  // division's scope. combatStartSelfBuff is new and only ever read for
  // this ability.
  smugglers_caution: { name: "Smuggler's Caution", type: "passive", trigger: "combatStartSelfBuff", selfBuff: { def: 5, turns: 2 } }, // IA-13
  guarded_exchange: { damageType: "inherit", name: "Guarded Exchange", type: "active", cooldown: 4, dmgMult: 0, selfBuff: { def: 8, turns: 2 } }, // IA-15
  precision_riposte: { damageType: "inherit", name: "Precision Riposte", type: "active", cooldown: 4, dmgMult: 1.45, accBonus: 10 }, // IA-16
  // Arena Ferocity / Veteran's Guard (IA-17/IA-25): same healthBelowPct
  // trigger Cornered/Apex Predator use, generalized below to call
  // applyEnemySelfModifier (reversible) instead of applyPermanentSelfBuff
  // whenever selfBuff carries its own `turns` — those other, pre-existing
  // healthBelowPct entries have no `turns` field, so they still resolve
  // through applyPermanentSelfBuff exactly as before; unaffected.
  arena_ferocity: { name: "Arena Ferocity", type: "passive", trigger: "healthBelowPct", threshold: 0.5, selfBuff: { atkPct: 0.1, turns: 2 }, oncePerCombat: true }, // IA-17
  twin_blade_rush: { damageType: "slashing", name: "Twin-Blade Rush", type: "active", cooldown: 4, dmgMult: 1.65, selfDebuff: { def: -5, turns: 1 } }, // IA-18
  feinting_slash: { damageType: "slashing", name: "Feinting Slash", type: "active", cooldown: 4, dmgMult: 1.2, inflict: { custom: { acc: -8, turns: 2 }, chance: 1 } }, // IA-19
  // Pack Discipline (IA-20): scope "summon" checks against a living
  // creature whose summonSourceKey matches summonKey (default: this
  // passive's own carrier's summon ability id) rather than any ally —
  // Criminal Command/Ruthless Authority below use the default "any other
  // living non-friendly enemy" scope instead, same precedent H11's own
  // bonusVsAllyAlive already set (no species/group tag check either).
  pack_discipline: { name: "Pack Discipline", type: "passive", trigger: "whileAllyAlive", scope: "summon", summonKey: "call_outlaw_hounds", selfBuff: { def: 5 } }, // IA-20
  // Call Outlaw Hounds (IA-21/SANG-A015): maxLifetime is new (resolveEnemySummon)
  // — every prior summon spec in this file only ever capped currently-ACTIVE
  // summons (maxActive); this is the first one the codex also caps
  // lifetime-total ("max 3 active and 6 lifetime summons per combat"), so
  // resolveEnemySummon gained a second, independent room check for it
  // rather than overloading maxActive to mean two different things.
  call_outlaw_hounds: { damageType: "inherit", name: "Call Outlaw Hounds", type: "active", cooldown: 6, dmgMult: 0, summon: { pool: ["timberWolf", "duskWolf"], countMin: 1, countMax: 3, maxActive: 3, maxLifetime: 6, noArrivalAttack: true, groupOverride: "sang_cu_outlaw_pack" } }, // SANG-A015 / IA-21
  handlers_strike: { damageType: "inherit", name: "Handler's Strike", type: "active", cooldown: 3, dmgMult: 1.2 }, // IA-22
  // Pack Signal (IA-23): "all living summons owned by handler" — reuses
  // applyPackAuraBuff's existing group-match (not species/ally-presence),
  // which is why call_outlaw_hounds above retags its summons' own `group`
  // to sang_cu_outlaw_pack via groupOverride, and Outlaw Packmaster itself
  // carries that same group tag in its BESTIARY entry.
  pack_signal: { damageType: "inherit", name: "Pack Signal", type: "active", cooldown: 5, dmgMult: 0, packAuraBuff: { acc: 8, turns: 2 } }, // IA-23
  criminal_command: { name: "Criminal Command", type: "passive", trigger: "whileAllyAlive", selfBuff: { acc: 5 } }, // IA-24
  veterans_guard: { name: "Veteran's Guard", type: "passive", trigger: "healthBelowPct", threshold: 0.5, selfBuff: { def: 8, turns: 2 }, oncePerCombat: true }, // IA-25
  raid_order: { damageType: "inherit", name: "Raid Order", type: "active", cooldown: 5, dmgMult: 0, packAuraBuff: { acc: 10, turns: 2 } }, // IA-26
  officers_cut: { damageType: "slashing", name: "Officer's Cut", type: "active", cooldown: 3, dmgMult: 1.5 }, // IA-27
  // Press the Advantage (IA-28): new bonusVsAccOrSpdDebuff field, checked
  // alongside bonusVsHealthBelowPct/AbovePct in resolveEnemyActiveAbility —
  // "increases to 1.85x if target has an Accuracy or Speed debuff" reads
  // the player's own combat.player.playerStatuses (custom inflicts included),
  // same table bonusVsStatus already reads.
  press_the_advantage: { damageType: "inherit", name: "Press the Advantage", type: "active", cooldown: 5, dmgMult: 1.6, bonusVsAccOrSpdDebuff: { mult: 1.85 / 1.6 } }, // IA-28
  ruthless_authority: { name: "Ruthless Authority", type: "passive", trigger: "whileAllyAlive", selfBuff: { def: 5 } }, // IA-29
  // Roadlord's Momentum (IA-30): existing onKill trigger (Predator's
  // Momentum's own), generalized to respect oncePerCombat — every other
  // onKill entry in this file has no oncePerCombat flag and keeps
  // retriggering on every kill exactly as before; unaffected.
  roadlords_momentum: { name: "Roadlord's Momentum", type: "passive", trigger: "onKill", oncePerCombat: true, selfBuff: { atkPct: 0.15, turns: 2 } }, // IA-30
  roadlords_assault: { damageType: "inherit", name: "Roadlord's Assault", type: "active", cooldown: 5, dmgMult: 1.9, selfDebuff: { def: -8, turns: 3 } }, // SANG-A025 / IA-31
  blood_price: { damageType: "slashing", name: "Blood Price", type: "active", cooldown: 5, dmgMult: 1.5, inflict: { status: "bleed", chance: 1 } }, // IA-32
  warband_fury: { damageType: "inherit", name: "Warband Fury", type: "active", cooldown: 6, dmgMult: 0, packAuraBuff: { atkPct: 0.12, turns: 2 } }, // IA-33
  ruthless_execution: { damageType: "inherit", name: "Ruthless Execution", type: "active", cooldown: 5, dmgMult: 1.7, bonusVsHealthBelowPct: { pct: 0.35, mult: 2.1 / 1.7 } }, // IA-34

  // ---- Sanguivorum Imperial Military Division (Codex v0.3, Step 4.A
  // owner-approved) — 14 identities, Appendix A register. Several ids
  // collide by NAME ONLY with existing, mechanically different entries
  // elsewhere in this file (Gate 5B.8's own "veteran_discipline"/H07,
  // "veterans_guard"/IA-25 Criminal Underworld, and a placeholder
  // "coordinated_strike") — kept as distinct `mil_`-prefixed ids below so
  // neither this division nor the ones it collides with ever shares a key,
  // while still showing the identical display `name` the codex specifies.
  // Three mechanics needed small, additive engine support beyond anything
  // Criminal Underworld needed (all in engine/combat.js): a `flatStatBonus`
  // trigger for Veteran Discipline's untriggered "constant +N stat while
  // alive" (applied once at buildFightCreature time, no existing
  // trigger-less-passive convention existed to reuse); a `requiresPrepared
  // State`/`consumesPreparedState`/`grantsPreparedState` pair for Prepare
  // Ballista -> Ballista Discharge/Scattershot's two-step channel, the
  // same banked-charge shape as Brace/Guarded Strike/Sure Foundation
  // generalized to a SEPARATE ability consuming a DIFFERENT ability's
  // charge; and a `banksNextAttackAccBonus` field for Calculated
  // Preparation's "+10 ACC on next damaging attack within 2 turns,"
  // mirroring Marked Target/Duelist's Measure's own "banked, consumed on
  // the next attempt" shape but granted by the wearer's own active instead
  // of another attacker's item.
  measured_strike: { damageType: "inherit", name: "Measured Strike", type: "active", cooldown: 3, dmgMult: 1.2 },
  readied_guard: { damageType: "inherit", name: "Readied Guard", type: "active", cooldown: 4, dmgMult: 0, selfBuff: { def: 5, turns: 1 } },
  ferratum_brace: { damageType: "inherit", name: "Ferratum Brace", type: "active", cooldown: 5, dmgMult: 0, selfBuff: { def: 8, turns: 2 } },
  // Shielded Thrust: "+5 ACC for this attack while Ferratum Brace is
  // active" reads the SAME hasActiveDefBuff(combat, creature) check
  // (an active, timed selfBuffs entry with stat "def") Disciplined
  // Riposte/Measured Counteroffensive below use — Ferratum Brace's own
  // selfBuff is a `def`+`turns` entry, so it shows up there directly, no
  // name-specific check needed.
  shielded_thrust: { damageType: "piercing", name: "Shielded Thrust", type: "active", cooldown: 3, dmgMult: 1.3, accBonusIfOwnDefBuffActive: 5 },
  mil_veteran_discipline: { name: "Veteran Discipline", type: "passive", trigger: "flatStatBonus", stat: "def", amount: 5 },
  mil_veterans_guard: { damageType: "inherit", name: "Veteran's Guard", type: "active", cooldown: 5, dmgMult: 0, selfBuff: { def: 10, turns: 2 } },
  disciplined_riposte: { damageType: "inherit", name: "Disciplined Riposte", type: "active", cooldown: 4, dmgMult: 1.4, accBonusIfOwnDefBuffActive: 5 },
  calculated_preparation: { damageType: "inherit", name: "Calculated Preparation", type: "active", cooldown: 4, dmgMult: 0, banksNextAttackAccBonus: { amount: 10, turns: 2 } },
  sabotaging_bolt: { damageType: "piercing", name: "Sabotaging Bolt", type: "active", cooldown: 4, dmgMult: 1.15, inflict: { custom: { atk: -8, turns: 2 }, chance: 1 } },
  // Range Calculation: the existing `firstAttack` trigger (Ambush/Patient
  // Hunter/...) already supports a bare accBonus with no dmgMultBonus.
  range_calculation: { name: "Range Calculation", type: "passive", trigger: "firstAttack", accBonus: 10 },
  prepare_ballista: { damageType: "inherit", name: "Prepare Ballista", type: "active", cooldown: 1, dmgMult: 0, grantsPreparedState: { turns: 2 } },
  ballista_discharge: { damageType: "piercing", name: "Ballista Discharge", type: "active", cooldown: 5, dmgMult: 2.0, requiresPreparedState: true, consumesPreparedState: true },
  // Ballista Scattershot: "shared CD5 with Discharge" — no shared-cooldown
  // mechanism exists in this file (no two-actives-one-clock precedent was
  // found); given the identical literal cooldown value instead and left
  // independently tracked, per this division's own implementation notes.
  ballista_scattershot: { damageType: "piercing", name: "Ballista Scattershot", type: "active", cooldown: 5, dmgMult: 0.85, aoe: true, aoeMaxTargets: 3, requiresPreparedState: true, consumesPreparedState: true },
  // Rapid Reconnaissance: "+8 Speed during opening turn" reuses Smuggler's
  // Caution's own combatStartSelfBuff trigger (Criminal Underworld) — a
  // 1-turn window, not permanent.
  rapid_reconnaissance: { name: "Rapid Reconnaissance", type: "passive", trigger: "combatStartSelfBuff", selfBuff: { spd: 8, turns: 1 } },
  disrupting_javelin: { delivery: "ranged", damageType: "piercing", name: "Disrupting Javelin", type: "active", cooldown: 3, dmgMult: 1.2, inflict: { custom: { acc: -8, turns: 2 }, chance: 1 } },
  scouts_strike: { damageType: "inherit", name: "Scout's Strike", type: "active", cooldown: 3, dmgMult: 1.5 },
  impact_discipline: { name: "Impact Discipline", type: "passive", trigger: "firstAttack", dmgMultBonus: 1.15 },
  impetum_lance_strike: { damageType: "piercing", name: "Impetum Lance Strike", type: "active", cooldown: 3, dmgMult: 1.8 },
  recovery_guard: { damageType: "inherit", name: "Recovery Guard", type: "active", cooldown: 2, dmgMult: 0, selfBuff: { def: 8, turns: 1 } },
  boarding_slash: { damageType: "slashing", name: "Boarding Slash", type: "active", cooldown: 3, dmgMult: 1.45 },
  weapon_hook: { damageType: "piercing", name: "Weapon Hook", type: "active", cooldown: 4, dmgMult: 1.1, inflict: { custom: { atk: -8, turns: 2 }, chance: 1 } },
  // Marine Discipline: whileAllyAlive's new "family" scope (engine/
  // combat.js) — matches iff another alive enemy shares this creature's
  // own `family` BESTIARY tag ("aqualis"), not just any non-friendly enemy.
  marine_discipline: { name: "Marine Discipline", type: "passive", trigger: "whileAllyAlive", scope: "family", selfBuff: { acc: 5 } },
  boarding_assault: { damageType: "inherit", name: "Boarding Assault", type: "active", cooldown: 4, dmgMult: 1.6 },
  // Coordinated Strike: scoped to `family: "aqualis"` specifically (a new
  // bonusVsFamilyAllyAlive field, engine/combat.js) rather than H11's
  // unscoped "any other enemy alive" precedent — an easy, small addition
  // that matches the codex's own "another allied Aqualis unit" wording
  // exactly, so taken over the looser approximation.
  mil_coordinated_strike: { damageType: "inherit", name: "Coordinated Strike", type: "active", cooldown: 4, dmgMult: 1.4, bonusVsFamilyAllyAlive: { family: "aqualis", mult: 1.65 / 1.4 } },
  naval_guard: { damageType: "inherit", name: "Naval Guard", type: "active", cooldown: 5, dmgMult: 0, selfBuff: { def: 8, turns: 2 } },
  call_boarding_party: { damageType: "inherit", name: "Call Boarding Party", type: "active", cooldown: 6, dmgMult: 0, summon: { pool: ["aqualis_sailor"], countMin: 1, countMax: 2, maxActive: 2, maxLifetime: 4, noArrivalAttack: true } },
  field_experience: { name: "Field Experience", type: "passive", trigger: "firstAttack", accBonus: 5 },
  veterans_cut: { damageType: "slashing", name: "Veteran's Cut", type: "active", cooldown: 3, dmgMult: 1.45 },
  // Steady the Line: "wearer AND one other living ally +5 DEF for 2 turns"
  // needs both fields at once — selfBuff for the caster itself,
  // packAuraBuff (maxTargets 1) for the one ally — resolveEnemyAction
  // already applies both unconditionally from the same abilityCtx.
  steady_the_line: { damageType: "inherit", name: "Steady the Line", type: "active", cooldown: 4, dmgMult: 0, selfBuff: { def: 5, turns: 2 }, packAuraBuff: { def: 5, turns: 2, maxTargets: 1 } },
  // Section Discipline: whileAllyAlive's new "division" scope (engine/
  // combat.js) — matches iff another alive enemy shares this creature's
  // own `division` BESTIARY tag ("imperial_military").
  section_discipline: { name: "Section Discipline", type: "passive", trigger: "whileAllyAlive", scope: "division", selfBuff: { acc: 5 } },
  coordinated_order: { damageType: "inherit", name: "Coordinated Order", type: "active", cooldown: 4, dmgMult: 0, packAuraBuff: { acc: 8, turns: 2, maxTargets: 2 } },
  officers_strike: { damageType: "inherit", name: "Officer's Strike", type: "active", cooldown: 3, dmgMult: 1.45 },
  defensive_instruction: { damageType: "inherit", name: "Defensive Instruction", type: "active", cooldown: 4, dmgMult: 0, packAuraBuff: { def: 8, turns: 2, maxTargets: 1 } },
  command_discipline: { name: "Command Discipline", type: "passive", trigger: "whileAllyAlive", scope: "division", selfBuff: { def: 5 } },
  battle_hardened: { name: "Battle-Hardened", type: "passive", trigger: "healthBelowPct", threshold: 0.5, selfBuff: { def: 8, turns: 2 }, oncePerCombat: true },
  hold_the_line: { damageType: "inherit", name: "Hold the Line", type: "active", cooldown: 6, dmgMult: 0, packAuraBuff: { def: 8, turns: 2, maxTargets: 3 } },
  commanders_sword: { damageType: "slashing", name: "Commander's Sword", type: "active", cooldown: 3, dmgMult: 1.55 },
  // Measured Counteroffensive: "has an active defensive effect" reads the
  // same hasActiveDefBuff(combat, creature) check Disciplined Riposte uses
  // above (this creature's own enemy record's selfBuffs for a live
  // stat:"def" entry, turnsLeft > 0) — a new conditional dmgMult field,
  // checked alongside bonusVsHealthBelowPct/bonusVsAllyAlive in
  // resolveEnemyActiveAbility.
  measured_counteroffensive: { damageType: "inherit", name: "Measured Counteroffensive", type: "active", cooldown: 5, dmgMult: 1.65, bonusIfOwnDefBuffActive: { mult: 1.85 / 1.65 } },
  // Combined-Arms Authority: a genuinely new passive trigger
  // (whileAlliesDiverse, engine/combat.js) — matches iff at least
  // `minDistinct` DISTINCT `family` values are alive among this
  // creature's own `division`, counting its own family as one of them.
  combined_arms_authority: { name: "Combined-Arms Authority", type: "passive", trigger: "whileAlliesDiverse", minDistinct: 2, selfBuff: { acc: 5 } },
  // Commander's Resolve: no `turns` field -> permanent-for-the-fight
  // (applyPermanentSelfBuff), same as Cornered/Apex Predator's own
  // healthBelowPct precedent.
  commanders_resolve: { name: "Commander's Resolve", type: "passive", trigger: "healthBelowPct", threshold: 0.4, selfBuff: { atkPct: 0.10 }, oncePerCombat: true },
  // Combined-Arms Order: the codex's "+5 ATK also, if >=2 eligible
  // specializations among recipients" conditional-on-POST-HOC-recipient-
  // diversity isn't a shape applyPackAuraBuff (or anything else in this
  // engine) supports today, and isn't one of this division's budgeted new
  // mechanisms — implemented here as an unconditional +10 ACC/+5 ATK for
  // 3 turns to up to 3 recipients instead (a documented simplification,
  // not a silently-dropped clause).
  combined_arms_order: { damageType: "inherit", name: "Combined-Arms Order", type: "active", cooldown: 6, dmgMult: 0, packAuraBuff: { acc: 10, atk: 5, turns: 3, maxTargets: 3 } },
  arbitarius_assault: { damageType: "inherit", name: "Arbitarius Assault", type: "active", cooldown: 4, dmgMult: 1.7 },
  tactical_suppression: { damageType: "inherit", name: "Tactical Suppression", type: "active", cooldown: 5, dmgMult: 1.3, inflict: { custom: { acc: -10, turns: 3 }, chance: 1 } },
  // Final Directive: a new `selfHealthBelowPct` eligibility gate, checked
  // in resolveEnemyActiveAbility's existing `eligible` filter (the same
  // place `a.summon.onlyIfAlliesBelow` is already checked) against the
  // enemy record's own e.hp/e.maxHp — the creature simply never picks this
  // active above the threshold.
  final_directive: { damageType: "inherit", name: "Final Directive", type: "active", cooldown: 3, dmgMult: 1.9, selfHealthBelowPct: 0.4 },
  // Prepared Warhound: a new `combatStartSummon` passive trigger, resolved
  // once in startCombat (not tickEnemyPassives — this is a one-time
  // pre-combat summon, not a recurring check) via the same
  // resolveEnemySummon() path Deploy Legion Hounds' own active uses,
  // sharing its capKey so the starting hound occupies one of the same 3
  // active / 5 lifetime slots. groupOverride tags the summoned hound with
  // its own narrower group (see Pack Coordination below), distinct from
  // the shared "sang_mil_imperial_military" group every other identity in
  // this division carries.
  prepared_warhound: { name: "Prepared Warhound", type: "passive", trigger: "combatStartSummon", summon: { pool: ["legion_hound"], count: 1, capKey: "deploy_legion_hounds", maxActive: 3, maxLifetime: 5, noArrivalAttack: true, groupOverride: "sang_mil_legion_hounds" } },
  // Handler's Discipline: whileAllyAlive's existing "summon" scope (Pack
  // Discipline's own precedent, Criminal Underworld) — summonKey matches
  // BOTH Prepared Warhound's starting hound and Deploy Legion Hounds'
  // own summons, since both share the same capKey/summonSourceKey below.
  handlers_discipline: { name: "Handler's Discipline", type: "passive", trigger: "whileAllyAlive", scope: "summon", summonKey: "deploy_legion_hounds", selfBuff: { def: 5 } },
  deploy_legion_hounds: { damageType: "inherit", name: "Deploy Legion Hounds", type: "active", cooldown: 5, dmgMult: 0, summon: { pool: ["legion_hound"], count: 2, maxActive: 3, maxLifetime: 5, noArrivalAttack: true, groupOverride: "sang_mil_legion_hounds" } },
  handlers_spear: { damageType: "piercing", name: "Handler's Spear", type: "active", cooldown: 3, dmgMult: 1.2 },
  // Pack Coordination: "living hounds controlled by this handler" —
  // applyPackAuraBuff's new `groupKey` override (engine/combat.js) targets
  // the hounds' own narrower "sang_mil_legion_hounds" group instead of
  // this creature's own (shared, division-wide) `group`.
  pack_coordination: { damageType: "inherit", name: "Pack Coordination", type: "active", cooldown: 5, dmgMult: 0, packAuraBuff: { acc: 8, turns: 2, groupKey: "sang_mil_legion_hounds" } },
  // Legion Hound (summon-only creature, not one of the 14 approved
  // identities — the codex specifies hounds as Prepared Warhound/Deploy
  // Legion Hounds' summon target but gives no separate stat block of its
  // own, the same way Call Outlaw Hounds reuses existing timberWolf/
  // duskWolf rather than inventing a new species; no existing "hound"
  // creature exists in BESTIARY to reuse instead, so this adds one
  // minimal low-tier entry sized similarly to the existing wolves).
  hound_bite: { damageType: "piercing", name: "Hound Bite", type: "active", cooldown: 2, dmgMult: 1.2 },

  // ---- Sanguivorum Security and Enforcement Division (Codex v0.1
  // Step4AB, owner-approved in full) — 9 identities' intrinsic kits.
  // Every ability below maps onto an already-supported field shape
  // (dmgMult/selfBuff/selfDebuff/inflict/packAuraBuff/flatStatBonus/
  // whileAllyAlive/healthBelowPct/accBonusIfOwnDefBuffActive/
  // bonusVsStatus) except Arena Riposte, which needs one genuinely new
  // trigger ("counterOnSuccessfulHit" — see checkArenaRiposte/
  // hasArenaRiposteAbility in engine/combat.js, modeled on Countering
  // Guard's own "counterOnHit" passive lookup just above/H06, but firing
  // on the OPPOSITE condition — a hit the wearer survives, not a hit the
  // wearer lands).
  // Watchman's Strike / Readied Watch (Junior City Watchman):
  sang_sec_watchmans_strike: { damageType: "inherit", name: "Watchman's Strike", type: "active", cooldown: 3, dmgMult: 1.25 },
  sang_sec_readied_watch: { damageType: "inherit", name: "Readied Watch", type: "active", cooldown: 4, dmgMult: 0, selfBuff: { def: 6, turns: 2 } },
  // Enforcement Baton / Crowd Control (Market Watchman):
  sang_sec_enforcement_baton: { damageType: "blunt", name: "Enforcement Baton", type: "active", cooldown: 3, dmgMult: 1.2, inflict: { custom: { acc: -8, turns: 2 }, chance: 1 } },
  sang_sec_crowd_control: { damageType: "inherit", name: "Crowd Control", type: "active", cooldown: 4, dmgMult: 0, inflict: { custom: { atk: -8, turns: 2 }, chance: 1 } },
  // Warden's Thrust / Roadside Brace (Road Warden):
  sang_sec_wardens_thrust: { damageType: "piercing", name: "Warden's Thrust", type: "active", cooldown: 3, dmgMult: 1.4 },
  sang_sec_roadside_brace: { damageType: "inherit", name: "Roadside Brace", type: "active", cooldown: 4, dmgMult: 0, selfBuff: { def: 8, turns: 2 } },
  // Boarding Hook / Harbor Cut (Harbor Watchman):
  sang_sec_boarding_hook: { damageType: "piercing", name: "Boarding Hook", type: "active", cooldown: 4, dmgMult: 1.25, inflict: { custom: { atk: -10, turns: 2 }, chance: 1 } },
  sang_sec_harbor_cut: { damageType: "slashing", name: "Harbor Cut", type: "active", cooldown: 3, dmgMult: 1.5 },
  // Veteran Watch Discipline (passive) / Veteran Guard / Disciplined
  // Counterstrike (Veteran City Guard V1/V2/V3, one shared kit):
  sang_sec_veteran_watch_discipline: { name: "Veteran Watch Discipline", type: "passive", trigger: "flatStatBonus", stat: "def", amount: 5 },
  sang_sec_veteran_guard: { damageType: "inherit", name: "Veteran Guard", type: "active", cooldown: 5, dmgMult: 0, selfBuff: { def: 10, turns: 2 } },
  // accBonusIfOwnDefBuffActive: the exact field Imperial Military's
  // Disciplined Riposte/Measured Counteroffensive already use
  // (resolveEnemyActiveAbility's own hasActiveDefBuff check) — reused
  // verbatim here, zero new engine code.
  sang_sec_disciplined_counterstrike: { damageType: "inherit", name: "Disciplined Counterstrike", type: "active", cooldown: 4, dmgMult: 1.45, accBonusIfOwnDefBuffActive: 8 },
  // Gatekeeper's Discipline (passive) / Fortified Guard / Gatekeeper's
  // Spear / Checkpoint Suppression (Frontier Gatekeeper):
  sang_sec_gatekeepers_discipline: { name: "Gatekeeper's Discipline", type: "passive", trigger: "flatStatBonus", stat: "def", amount: 5 },
  sang_sec_fortified_guard: { damageType: "inherit", name: "Fortified Guard", type: "active", cooldown: 5, dmgMult: 0, selfBuff: { def: 12, turns: 2 } },
  sang_sec_gatekeepers_spear: { damageType: "piercing", name: "Gatekeeper's Spear", type: "active", cooldown: 3, dmgMult: 1.55 },
  // Checkpoint Suppression's dual debuff (-10 ATK AND -5 ACC) is the same
  // multi-key `custom` debuff object applyAbilityInflict's own
  // `const { turns, ...debuff } = inflict.custom` already supports —
  // Grasping Dead (above, `{ spd: -15, agi: -10, turns: 2 }`) is the
  // existing two-stat precedent; no new engine code. The ATK half is
  // a flat Attack penalty, read by effectivePlayerAtk and
  // effectiveAllyAtk like Sabotaging Bolt's and Weapon Hook's.
  sang_sec_checkpoint_suppression: { damageType: "inherit", name: "Checkpoint Suppression", type: "active", cooldown: 5, dmgMult: 1.1, inflict: { custom: { atk: -10, acc: -5, turns: 2 }, chance: 1 } },
  // Analytical Discipline (passive) / Identify Weakness / Precision
  // Interrogation / Restraining Strike (Imperial Investigator):
  sang_sec_analytical_discipline: { name: "Analytical Discipline", type: "passive", trigger: "flatStatBonus", stat: "acc", amount: 5 },
  // Identify Weakness: a plain accuracy-checked, damage-free (dmgMult 0)
  // inflict — same shape as Screech/H-series dmgMult:0 debuff actives
  // above — applying the new named "sang_sec_exposed_weakness" status
  // (STATUS_EFFECTS above) rather than an inline `custom` debuff,
  // specifically so Precision Interrogation's own bonusVsStatus below can
  // reference it by id the same way every other bonusVsStatus entry in
  // this file checks a named status.
  sang_sec_identify_weakness: { damageType: "inherit", name: "Identify Weakness", type: "active", cooldown: 5, dmgMult: 0, inflict: { status: "sang_sec_exposed_weakness", chance: 1 } },
  // bonusVsStatus.mult is a multiplier of the ability's OWN dmgMult (the
  // same convention every existing bonusVsStatus entry above uses, e.g.
  // rend's 1.4 base x1.3 vs Bleed) — 1.4 (base) x (1.65/1.4) = 1.65
  // exactly, matching the codex's "1.4x, or 1.65x against Exposed
  // Weakness" wording without introducing a flat-override convention this
  // file doesn't otherwise use.
  sang_sec_precision_interrogation: { damageType: "inherit", name: "Precision Interrogation", type: "active", cooldown: 4, dmgMult: 1.4, bonusVsStatus: { status: "sang_sec_exposed_weakness", mult: 1.65 / 1.4 } },
  sang_sec_restraining_strike: { damageType: "inherit", name: "Restraining Strike", type: "active", cooldown: 4, dmgMult: 1.15, inflict: { custom: { acc: -8, turns: 2 }, chance: 1 } },
  // Captain's Authority (passive) / Veteran Enforcement (passive) /
  // Protective Orders / Captain's Sword / Coordinated Detainment / Stand
  // Firm (Watch Captain):
  // whileAllyAlive scope "division": the exact scope Imperial Military's
  // Section/Command Discipline already added to tickEnemyPassives — reads
  // this creature's own `division: "security_enforcement"` BESTIARY tag
  // (set on all 9 identities) against every other alive enemy's division
  // tag. Zero new engine code.
  sang_sec_captains_authority: { name: "Captain's Authority", type: "passive", trigger: "whileAllyAlive", scope: "division", selfBuff: { def: 5 } },
  sang_sec_veteran_enforcement: { name: "Veteran Enforcement", type: "passive", trigger: "healthBelowPct", threshold: 0.5, selfBuff: { def: 8, turns: 2 }, oncePerCombat: true },
  // Protective Orders: groupKey explicitly set to this division's own
  // shared group (every one of the 9 identities already carries
  // `group: "sang_sec_security_enforcement"` on its BESTIARY entry, so
  // this groupKey is the same value applyPackAuraBuff would default to
  // anyway — set explicitly here for clarity/parity with Pack
  // Coordination's own narrower override elsewhere in this file).
  sang_sec_protective_orders: { damageType: "inherit", name: "Protective Orders", type: "active", cooldown: 5, dmgMult: 0, packAuraBuff: { def: 8, turns: 2, maxTargets: 3, groupKey: "sang_sec_security_enforcement" } },
  sang_sec_captains_sword: { damageType: "slashing", name: "Captain's Sword", type: "active", cooldown: 3, dmgMult: 1.55 },
  sang_sec_coordinated_detainment: { damageType: "inherit", name: "Coordinated Detainment", type: "active", cooldown: 4, dmgMult: 1.25, inflict: { custom: { acc: -10, turns: 2 }, chance: 1 } },
  sang_sec_stand_firm: { damageType: "inherit", name: "Stand Firm", type: "active", cooldown: 5, dmgMult: 0, selfBuff: { def: 10, turns: 2 } },
  // Arena Veteran's Discipline (passive, BOTH +5 ACC and +5 DEF) / Ovum
  // Shield Guard / Veteran Duelist's Strike / Arena Riposte (reaction)
  // (Ovum Veteran Guard):
  // Simpler option taken (see combat.js/report): two separate single-stat
  // flatStatBonus passives rather than extending flatStatBonus to accept
  // a multi-stat `stats: {...}` object — buildFightCreature's existing
  // flatStatBonus loop already iterates every passive in `creature.passives`,
  // so two ids with the same display name apply both bonuses for free,
  // with zero changes to the existing single-stat flatStatBonus handler.
  sang_sec_arena_veterans_discipline_acc: { name: "Arena Veteran's Discipline", type: "passive", trigger: "flatStatBonus", stat: "acc", amount: 5 },
  sang_sec_arena_veterans_discipline_def: { name: "Arena Veteran's Discipline", type: "passive", trigger: "flatStatBonus", stat: "def", amount: 5 },
  sang_sec_ovum_shield_guard: { damageType: "inherit", name: "Ovum Shield Guard", type: "active", cooldown: 4, dmgMult: 0, selfBuff: { def: 10, turns: 2 } },
  sang_sec_veteran_duelists_strike: { damageType: "inherit", name: "Veteran Duelist's Strike", type: "active", cooldown: 3, dmgMult: 1.6, accBonusIfOwnDefBuffActive: 8 },
  // Arena Riposte: a genuinely new trigger — see checkArenaRiposte/
  // hasArenaRiposteAbility in engine/combat.js. `mult` is read there
  // (0.8x the wearer's own Attack); the CD4/max-2-per-combat cap and the
  // "no recursive reactions" guarantee are enforced entirely in that
  // function via its own arenaRiposteCooldown/arenaRiposteUsesThisCombat
  // fields, not here.
  sang_sec_arena_riposte: { name: "Arena Riposte", type: "passive", trigger: "counterOnSuccessfulHit", mult: 0.8 },

  // ---- Sanguivorum Independent Armed Groups Division (Codex, Step
  // 4.A/4.B owner-approved in full) — 12 identities' intrinsic kits, the
  // fourth and final Sanguivorum division. Two existing-pattern ids are
  // reused VERBATIM rather than near-duplicated, per the mandatory
  // case-insensitive check against this whole table: ambush_bonus
  // (Contract Blade's own "Ambush" — byte-for-byte identical to the
  // codex's own "existing pattern" description) and handlers_spear
  // (Legion Houndmaster's own "Handler's Spear," Sanguivorum Imperial
  // Military — identical name AND identical numbers, 1.2x ATK/CD3, reused
  // on Arena Beastmaster below). Two more collide by NAME ONLY with
  // existing, mechanically different entries elsewhere in this file
  // (opportunistic_strike/H01, sang_sec_captains_sword) and are kept as
  // distinct `sang_iag_`-prefixed ids showing the identical display name,
  // the same mil_/sang_sec_ precedent every prior division used for its
  // own name-only collisions.
  //
  // New, additive engine support in engine/combat.js beyond what the
  // other three divisions needed (all genuinely new mechanics this
  // division's own brief called out; everything else below is pure data
  // reuse of an already-supported shape):
  // - REPEATABLE_MITIGATION_EFFECT_IDS generalizes Duelist's Bulwark's own
  //   single-id mechanism (Sanguivorum Security and Enforcement) into a
  //   shared list so Champion's Poise (SANG-IAG-IE006) resolves through
  //   the exact same CD4/max-2 reaction, renaming the shared per-wearer
  //   fields from duelistBulwark* to repeatableMitigation* for clarity.
  // - banksNextAttackAccBonus gained an optional `dmgMultBonus` sibling to
  //   its existing `amount`/`turns` (Silent Preparation) — carried on and
  //   consumed with the SAME banked charge, in the SAME place, as the ACC
  //   bonus; `bonusIfPreparedState` (Contract Bolt) and
  //   `inflictRequiresPreparedState` (Veiled Precision) are two small,
  //   read-only conditional checks against that same banked state, in
  //   resolveEnemyActiveAbility, that never themselves touch or clear it.
  // - `priorAbilityUseFlags`, a small generic per-ability-id bookkeeping
  //   object on the enemy record, plus `requiresPriorAbilityUse`/
  //   `consumesPriorAbilityUse` ability-data fields (Final Exchange's own
  //   "requires Champion's Guard used since previous Final Exchange"
  //   gate) — the third sibling of selfHealthBelowPct/requiresPreparedState
  //   in resolveEnemyActiveAbility's own eligible filter.
  // - playerHasAccOrAtkDebuff/playerHasAnyNegativeStatus (Trident
  //   Combination/Opportunistic Strike), modeled exactly on
  //   playerHasAccOrSpdDebuff (Sanguivorum Criminal Underworld), plus the
  //   `bonusVsAccOrAtkDebuff`/`bonusVsAnyNegativeStatus` ability-data
  //   fields that read them.
  // - Company Standard/Rallying Standard (SANG-IAG-IE004/IE010): two new,
  //   independent if-blocks in applyPackAuraBuff, reusing Imperial
  //   Authority's own once-per-combat shape but picking the buffed
  //   recipient at lowest current HP%/ATK (pickLowestHpRecipient/
  //   pickLowestAtkRecipient) instead of Imperial Authority's own
  //   recipients[0].
  // - Toxic Preparation (SANG-IAG-IE008): checked and applied in
  //   resolveEnemyRetaliation, directly against the PLAYER's own poison
  //   status — the one mechanic in this division that checks the
  //   opposite side's status from everything else here (Poisoned Edge
  //   inflicts Poison ON the player; Toxic Preparation triggers off
  //   hitting an ALREADY-poisoned player).
  // Arena Counter (Ovum Champion) and the shared militia reinforcement
  // pool (Militia Volunteer/Rural Militia Fighter/Militia Warleader) are
  // explicitly ZERO new engine code — see each ability's own comment
  // below for the exact existing mechanism each reuses.
  //
  // Militia Volunteer (Generalist -> skirmisher, family "militia", group
  // "sang_iag_militia"):
  sang_iag_militia_thrust: { damageType: "piercing", name: "Militia Thrust", type: "active", cooldown: 3, dmgMult: 1.2 },
  sang_iag_desperate_guard: { damageType: "inherit", name: "Desperate Guard", type: "active", cooldown: 4, dmgMult: 0, selfBuff: { def: 5, turns: 2 } },
  // Call for Help / Rally the Locals / Raise the Militia (below): the
  // codex's own explicit division-wide shared reinforcement pool
  // ("Militia active cap 6 and lifetime cap 10 encounter-wide"), NOT the
  // usual per-handler cap — all three summon specs share the exact same
  // literal capKey, read by resolveEnemySummon's existing
  // `const key = spec.capKey || sourceKey;` line (the exact mechanism
  // that already supports several different abilities on different
  // creatures sharing one pool — precedent: Criminal Underworld's
  // Dreadroot note in that same function). Zero new engine code.
  // 30 Dec 2026 (militia fix, approved by Tyler; the cap of one is this
  // build's choice): calls can't take a fight past the group limit or the
  // points for the player's level, and bring one at most. Before, volunteers called
  // volunteers and a new player almost always lost.
  sang_iag_call_for_help: { damageType: "inherit", name: "Call for Help", type: "active", cooldown: 5, dmgMult: 0, summon: { creatureId: "militia_volunteer", count: 1, capKey: "sang_iag_militia_reinforcements", maxLifetime: 1, obeysGroupLimit: true, noArrivalAttack: true } },
  // Rural Militia Fighter (Bruiser -> bruiser, family "militia", group
  // "sang_iag_militia"):
  sang_iag_rough_fighter: { name: "Rough Fighter", type: "passive", trigger: "flatStatBonus", stat: "atk", amount: 5 },
  sang_iag_heavy_axe_swing: { damageType: "slashing", name: "Heavy Axe Swing", type: "active", cooldown: 3, dmgMult: 1.55 },
  sang_iag_reckless_blow: { damageType: "inherit", name: "Reckless Blow", type: "active", cooldown: 4, dmgMult: 1.75, selfDebuff: { def: -8, turns: 2 } },
  sang_iag_rally_the_locals: { damageType: "inherit", name: "Rally the Locals", type: "active", cooldown: 5, dmgMult: 0, summon: { creatureId: "militia_volunteer", countMin: 1, countMax: 2, capKey: "sang_iag_militia_reinforcements", maxLifetime: 1, obeysGroupLimit: true, noArrivalAttack: true } },
  // Independent Scout (Skirmisher -> skirmisher; no family tag — the
  // codex's own family groupings don't include this identity):
  // Watchful Approach: the exact existing combatStartSelfBuff trigger
  // (Smuggler's Caution/Rapid Reconnaissance precedent).
  sang_iag_watchful_approach: { name: "Watchful Approach", type: "passive", trigger: "combatStartSelfBuff", selfBuff: { spd: 8, turns: 1 } },
  sang_iag_disrupting_arrow: { damageType: "piercing", name: "Disrupting Arrow", type: "active", cooldown: 3, dmgMult: 1.2, inflict: { custom: { acc: -8, turns: 2 }, chance: 1 } },
  sang_iag_hunters_shot: { damageType: "piercing", name: "Hunter's Shot", type: "active", cooldown: 3, dmgMult: 1.5 },
  // Road Convoy Guard (Defensive generalist -> tank, family "mercenary",
  // group "sang_iag_mercenary"):
  sang_iag_professional_guard: { name: "Professional Guard", type: "passive", trigger: "flatStatBonus", stat: "def", amount: 5 },
  sang_iag_measured_sword_strike: { damageType: "slashing", name: "Measured Sword Strike", type: "active", cooldown: 3, dmgMult: 1.4 },
  sang_iag_contractors_guard: { damageType: "inherit", name: "Contractor's Guard", type: "active", cooldown: 4, dmgMult: 0, selfBuff: { def: 8, turns: 2 } },
  // Contract Marksman (Precision attacker -> artillery, family
  // "mercenary", group "sang_iag_mercenary"):
  // Take Aim / Contract Bolt: Take Aim banks the existing
  // banksNextAttackAccBonus shape (Calculated Preparation precedent, no
  // damage component); Contract Bolt's own +10% is the new
  // bonusIfPreparedState conditional (resolveEnemyActiveAbility), gated on
  // that same banked state WITHOUT consuming it itself — this attack's
  // own normal attempt-consumption (resolveEnemyRetaliation) does that
  // regardless, whether or not bonusIfPreparedState happened to fire.
  sang_iag_take_aim: { damageType: "inherit", name: "Take Aim", type: "active", cooldown: 4, dmgMult: 0, banksNextAttackAccBonus: { amount: 12, turns: 2 } },
  sang_iag_contract_bolt: { damageType: "piercing", name: "Contract Bolt", type: "active", cooldown: 4, dmgMult: 1.7, bonusIfPreparedState: { mult: 1.10 } },
  // Free Company Captain (Tactical leader -> leader, family "mercenary",
  // group "sang_iag_mercenary"):
  // Mercenary Authority: whileAllyAlive's existing "family" scope
  // (Marine Discipline precedent, Sanguivorum Imperial Military) — zero
  // new engine code.
  sang_iag_mercenary_authority: { name: "Mercenary Authority", type: "passive", trigger: "whileAllyAlive", scope: "family", selfBuff: { acc: 5 } },
  // Battle-Tested: the exact existing healthBelowPct trigger shape as
  // Imperial Military's own Battle-Hardened.
  sang_iag_battle_tested: { name: "Battle-Tested", type: "passive", trigger: "healthBelowPct", threshold: 0.5, selfBuff: { def: 8, turns: 2 }, oncePerCombat: true },
  sang_iag_company_assault_order: { damageType: "inherit", name: "Company Assault Order", type: "active", cooldown: 5, dmgMult: 0, packAuraBuff: { atk: 10, turns: 2, maxTargets: 3, groupKey: "sang_iag_mercenary" } },
  // Captain's Sword: collides by NAME ONLY with sang_sec_captains_sword
  // (Watch Captain's own, 1.55x) — kept distinct, same display name.
  sang_iag_captains_sword: { damageType: "slashing", name: "Captain's Sword", type: "active", cooldown: 3, dmgMult: 1.6 },
  // Defensive Contract: "Captain AND up to 2 other mercenary allies +8 DEF
  // for 2 turns" needs BOTH selfBuff (the caster itself) AND packAuraBuff
  // (the up-to-2 other allies) on the SAME entry — resolveEnemyAction
  // already applies both unconditionally from one abilityCtx (Steady the
  // Line precedent, Sanguivorum Imperial Military); zero new engine code.
  sang_iag_defensive_contract: { damageType: "inherit", name: "Defensive Contract", type: "active", cooldown: 5, dmgMult: 0, selfBuff: { def: 8, turns: 2 }, packAuraBuff: { def: 8, turns: 2, maxTargets: 2, groupKey: "sang_iag_mercenary" } },
  // Call Company Reinforcements: scoped PER-HANDLER as usual (no capKey
  // override) — explicitly NOT part of the shared militia pool above.
  sang_iag_call_company_reinforcements: { damageType: "inherit", name: "Call Company Reinforcements", type: "active", cooldown: 6, dmgMult: 0, summon: { pool: ["road_convoy_guard", "contract_marksman"], countMin: 1, countMax: 3, maxActive: 3, maxLifetime: 6, noArrivalAttack: true } },
  // Ovum Prizefighter (Technical duelist -> assassin, family "arena"):
  sang_iag_arena_training: { name: "Arena Training", type: "passive", trigger: "flatStatBonus", stat: "acc", amount: 5 },
  // Trident Combination: "1.5x, or 1.7x if target has reduced ACC OR ATK"
  // — the new, narrower bonusVsAccOrAtkDebuff field (playerHasAccOrAtkDebuff).
  sang_iag_trident_combination: { damageType: "piercing", name: "Trident Combination", type: "active", cooldown: 3, dmgMult: 1.5, bonusVsAccOrAtkDebuff: { mult: 1.7 / 1.5 } },
  // Entangling Net's dual -10 ACC/-5 ATK debuff from one hit: the same
  // multi-key `custom` debuff object applyAbilityInflict already supports
  // (Grasping Dead/Checkpoint Suppression precedent) — zero new engine
  // code.
  sang_iag_entangling_net: { delivery: "ranged", damageType: "blunt", name: "Entangling Net", type: "active", cooldown: 4, dmgMult: 0.8, inflict: { custom: { acc: -10, atk: -5, turns: 2 }, chance: 1 } },
  sang_iag_duelists_guard: { damageType: "inherit", name: "Duelist's Guard", type: "active", cooldown: 4, dmgMult: 0, selfBuff: { def: 10, turns: 2 } },
  // Ovum Champion (Master duelist -> bruiser, family "arena"):
  sang_iag_champions_discipline: { name: "Champion's Discipline", type: "passive", trigger: "flatStatBonus", stat: "acc", amount: 8 },
  // Arena Resolve: the exact existing healthBelowPct trigger with no
  // `turns` field -> permanent-for-the-fight (Commander's Resolve
  // precedent, Sanguivorum Imperial Military).
  sang_iag_arena_resolve: { name: "Arena Resolve", type: "passive", trigger: "healthBelowPct", threshold: 0.4, selfBuff: { atkPct: 0.10 }, oncePerCombat: true },
  sang_iag_champions_guard: { damageType: "inherit", name: "Champion's Guard", type: "active", cooldown: 5, dmgMult: 0, selfBuff: { def: 12, turns: 2 } },
  sang_iag_masterful_cut: { damageType: "slashing", name: "Masterful Cut", type: "active", cooldown: 3, dmgMult: 1.65 },
  // Final Exchange: the new requiresPriorAbilityUse/consumesPriorAbilityUse
  // gate, referencing Champion's Guard's own ability id directly — see
  // priorAbilityUseFlags in engine/combat.js.
  sang_iag_final_exchange: { damageType: "inherit", name: "Final Exchange", type: "active", cooldown: 5, dmgMult: 2.0, requiresPriorAbilityUse: "sang_iag_champions_guard", consumesPriorAbilityUse: "sang_iag_champions_guard" },
  // Arena Counter: the EXACT existing counterOnSuccessfulHit trigger built
  // for Security and Enforcement's own Arena Riposte — arenaRiposte
  // CounterOnPlayer already reads `passive.mult || 0.8` generically, so
  // this is zero new engine code, just a new ability entry with its own
  // mult. Shares the mechanism's own arenaRiposteCooldown/
  // arenaRiposteUsesThisCombat fields, which live on this creature's own
  // object instance — never cross-contaminating Ovum Veteran Guard's
  // unrelated Arena Riposte on a different creature.
  sang_iag_arena_counter: { name: "Arena Counter", type: "passive", trigger: "counterOnSuccessfulHit", mult: 0.7 },
  // Contract Blade (Assassin -> assassin, family "assassin"):
  // Ambush: reuses ambush_bonus VERBATIM (see the division header comment
  // above) rather than a near-duplicate — the codex's own source material
  // describes this as "existing pattern," and it matches byte-for-byte.
  sang_iag_assassins_cut: { damageType: "slashing", name: "Assassin's Cut", type: "active", cooldown: 3, dmgMult: 1.4, accBonus: 10 },
  // Opportunistic Strike: collides by NAME ONLY with opportunistic_strike
  // (H01, Gate 5B.8 skills codex, a 1.3x-base/HP-threshold ability) — kept
  // distinct. "1.6x, or 1.8x vs target with negative combat status" is the
  // new, broadest bonusVsAnyNegativeStatus field (playerHasAnyNegativeStatus).
  sang_iag_opportunistic_strike: { damageType: "inherit", name: "Opportunistic Strike", type: "active", cooldown: 4, dmgMult: 1.6, bonusVsAnyNegativeStatus: { mult: 1.8 / 1.6 } },
  // Bleeding Cut: reuses the ALREADY-EXISTING "bleed" status directly, not
  // the new Poison status below (Veiled Executor's own Poisoned Edge).
  sang_iag_bleeding_cut: { damageType: "slashing", name: "Bleeding Cut", type: "active", cooldown: 4, dmgMult: 1.15, inflict: { status: "bleed", chance: 1 } },
  // Veiled Executor (Assassin/controller -> assassin, family "assassin"):
  // Executioner's Patience: the existing `firstAttack` trigger family,
  // bare accBonus field (Silent Hunter/Range Calculation precedent).
  sang_iag_executioners_patience: { name: "Executioner's Patience", type: "passive", trigger: "firstAttack", accBonus: 10 },
  // Silent Preparation: banksNextAttackAccBonus's new optional
  // dmgMultBonus field — the ACC bump and the damage bump are carried on
  // and expire with the SAME banked charge (see engine/combat.js).
  sang_iag_silent_preparation: { damageType: "inherit", name: "Silent Preparation", type: "active", cooldown: 5, dmgMult: 0, banksNextAttackAccBonus: { amount: 15, turns: 2, dmgMultBonus: 1.10 } },
  // Veiled Precision: "if prepared, on hit -10 target ACC" — a plain
  // existing-pattern conditional inflict, gated by the new
  // inflictRequiresPreparedState flag (reads, but does not itself clear,
  // the same banked state Silent Preparation set).
  sang_iag_veiled_precision: { damageType: "inherit", name: "Veiled Precision", type: "active", cooldown: 4, dmgMult: 1.65, inflict: { custom: { acc: -10, turns: 2 }, chance: 1 }, inflictRequiresPreparedState: true },
  sang_iag_disabling_slice: { damageType: "slashing", name: "Disabling Slice", type: "active", cooldown: 4, dmgMult: 1.2, inflict: { custom: { atk: -8, turns: 2 }, chance: 1 } },
  // Poisoned Edge: inflicts the new sang_iag_poison status (above) exactly
  // the way any existing ability inflicts bleed.
  sang_iag_poisoned_edge: { damageType: "poison", name: "Poisoned Edge", type: "active", cooldown: 4, dmgMult: 1.1, inflict: { status: "sang_iag_poison", chance: 1 } },
  // Arena Beastmaster (Summoner/support -> summoner, family "beastmaster"):
  // Arena Handler: the EXACT existing whileAllyAlive "summon" scope
  // (Handler's Discipline precedent, Legion Houndmaster, Sanguivorum
  // Imperial Military) — summonKey matches Release the Beasts' own
  // ability id below (no capKey override on that spec, so
  // summonSourceKey defaults to the ability id itself).
  sang_iag_arena_handler: { name: "Arena Handler", type: "passive", trigger: "whileAllyAlive", scope: "summon", summonKey: "sang_iag_release_the_beasts", selfBuff: { def: 5 } },
  // Release the Beasts: draws from the same wolf pool Criminal
  // Underworld's own Call Outlaw Hounds already uses, with its own
  // groupOverride retagging summoned instances for Arena Pack Command's
  // own packAuraBuff groupKey match below, without mutating the wolf
  // templates themselves.
  sang_iag_release_the_beasts: { damageType: "inherit", name: "Release the Beasts", type: "active", cooldown: 5, dmgMult: 0, summon: { pool: ["timberWolf", "duskWolf"], countMin: 1, countMax: 3, maxActive: 3, maxLifetime: 6, noArrivalAttack: true, groupOverride: "sang_iag_arena_pack" } },
  // Handler's Spear: reuses the existing handlers_spear id VERBATIM (see
  // the division header comment above) — identical name AND identical
  // numbers (1.2x ATK, CD3) to Legion Houndmaster's own active.
  sang_iag_arena_pack_command: { damageType: "inherit", name: "Arena Pack Command", type: "active", cooldown: 5, dmgMult: 0, packAuraBuff: { acc: 8, turns: 2, groupKey: "sang_iag_arena_pack" } },
  // Militia Warleader (Aggressive leader -> berserker, family "militia",
  // group "sang_iag_militia"):
  // Militia Authority: whileAllyAlive's existing "family" scope, zero new
  // engine code.
  sang_iag_militia_authority: { name: "Militia Authority", type: "passive", trigger: "whileAllyAlive", scope: "family", selfBuff: { atk: 5 } },
  sang_iag_warleaders_resolve: { name: "Warleader's Resolve", type: "passive", trigger: "healthBelowPct", threshold: 0.4, selfBuff: { atkPct: 0.10 }, oncePerCombat: true },
  sang_iag_rally_the_fighters: { damageType: "inherit", name: "Rally the Fighters", type: "active", cooldown: 6, dmgMult: 0, packAuraBuff: { atk: 10, turns: 3, maxTargets: 3, groupKey: "sang_iag_militia" } },
  sang_iag_warleaders_cleave: { damageType: "slashing", name: "Warleader's Cleave", type: "active", cooldown: 4, dmgMult: 1.75 },
  sang_iag_all_out_assault: { damageType: "inherit", name: "All-Out Assault", type: "active", cooldown: 5, dmgMult: 1.9, selfDebuff: { def: -8, turns: 2 } },
  // Raise the Militia: the shared militia reinforcement pool's third and
  // final member — see Call for Help's own comment above.
  sang_iag_raise_the_militia: { damageType: "inherit", name: "Raise the Militia", type: "active", cooldown: 6, dmgMult: 0, summon: { creatureId: "rural_militia_fighter", countMin: 1, countMax: 3, capKey: "sang_iag_militia_reinforcements", maxActive: 6, maxLifetime: 10, noArrivalAttack: true } },
};

// Step 1f-ii: every ACTIVE ability shares the exact same declared action
// shape -- targeting decided outside the pipeline (pickEnemyAttackTarget,
// or every alive target for an aoe one -- resolveEnemyAction, js/engine/
// combat.js), a to-hit roll (even a dmgMult:0 support cast still rolls --
// rollToHit's enemy branch, js/engine/pipeline.js, never short-circuits
// on dmgMult alone), and the one shared damage formula (enemyCore, js/
// data/actions.js's PIPELINE_FORMULAS) every active AND the basic attack
// read through -- never a per-ability formula, the same "one shared
// formula, read generically, never by ability identity" shape as the
// player's own playerCore. None of the ~150 entries above differ on any
// of this, so it's declared ONCE here and merged onto every active by
// getEnemyAbility below (same flattening merge shape as getActionDef's
// own `Object.assign({...}, outer, outer.action || {})`, js/data/
// actions.js) rather than repeated as an `action: ENEMY_ACTIVE_ACTION_
// SHAPE` line on each entry the way APOTHECARY_ACTION_SHAPE is on the 6
// apothecary abilities (js/data/tactics.js) -- there, each entry still
// visibly opts in; here, with zero exceptions across ~150 entries, a
// per-entry opt-in line would be pure repetition with nothing left to
// vary. Passives are untouched -- they never go through the attack
// pipeline (resolved by trigger, not by toHit/formula), so this shape
// doesn't apply to them.
const ENEMY_ACTIVE_ACTION_SHAPE = { targeting: "dynamic", toHit: "roll", actionType: "attack", formula: "enemyCore" };

// Step 1f-ii: the "no active ability chosen" case (abilityCtx null in
// resolveEnemyAttackOnPlayer/OnAlly, js/engine/pipeline.js) is itself a
// real action -- a basic attack -- and gets its own definition here, the
// same "every action has a definition" rule PLAYER_ACTION_DEFS.
// basic_attack (js/data/actions.js) already follows on the player's own
// side. It shares the exact same shape every active does (same to-hit
// roll, same enemyCore formula -- the formula branches on abilityCtx's
// presence internally, not on which definition is in play).
// D1 hardening (Step 4 follow-up, Tyler 13 Nov): "inherit" explicitly
// marks that this falls through to the attacking creature's own
// attackType/elementType (resolveDamageType, js/data/damagetypes.js) --
// same reasoning as PLAYER_ACTION_DEFS.basic_attack's own field.
const ENEMY_BASIC_ATTACK_DEF = Object.assign({ name: "Basic Attack", damageType: "inherit" }, ENEMY_ACTIVE_ACTION_SHAPE);

function getEnemyAbility(id) {
  const entry = ENEMY_ABILITIES[id];
  if (!entry) return null;
  return entry.type === "active" ? Object.assign({}, ENEMY_ACTIVE_ACTION_SHAPE, entry) : entry;
}

// Kabal Inquisitor's Mage Hunter (24 Dec, Mage advanced): "+10/20%
// damage against enemies whose abilities deal elemental or metaphysical
// damage." Checks the creature's OWN declared actives (never its
// current cooldown state, unlike Kabal Writ's own "has used" check) for
// any ability whose damageType falls in either family -- damageFamily
// (damagetypes.js) reuses the doc's own "metaphysical" word verbatim,
// no new classification. False for a beast with no actives at all,
// matching the doc's own "most situational... against beasts" callout
// for this whole tree.
function creatureHasElementalOrMetaphysicalAbility(creature) {
  if (!creature || !creature.actives || !creature.actives.length) return false;
  return creature.actives.some((id) => {
    const a = getEnemyAbility(id);
    if (!a || !a.damageType || a.damageType === "inherit") return false;
    const family = damageFamily(a.damageType);
    return family === "elemental" || family === "metaphysical";
  });
}

// Content Load handoff §3 (off by default): a status entry carrying its
// own `v2` sub-object (venom, sang_iag_poison) gets it merged in only
// when the switch is on -- DAMAGE_TYPES_V2 isn't defined yet when
// STATUS_EFFECTS itself was declared (js/data/damagetypes.js loads
// after this file), but it's long since defined by the time this
// FUNCTION actually runs, same as every other `DAMAGE_TYPES_V2 ?`
// check elsewhere in files that load before damagetypes.js (e.g.
// js/data/actions.js's equipmentWeaponDamageType).
function getStatusEffect(id) {
  const base = STATUS_EFFECTS[id];
  if (!base) return null;
  if (DAMAGE_TYPES_V2 && base.v2) return Object.assign({}, base, base.v2);
  return base;
}
