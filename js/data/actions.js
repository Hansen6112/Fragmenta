/*
 * FRAGMENTA — Action definitions (Combat Rebuild Phase 1, step 1e
 * completion handoff, 9 Nov 2026).
 *
 * Every player action's actual BEHAVIOR (not its menu text/Knowledge
 * gate, which already lived in ELEMENT_ABILITIES -- APOTHECARY_ABILITIES
 * no longer exists, removed 24 Dec along with the rest of Apothecary's
 * own Knowledge-gated legacy kit)
 * is declared here as data, under each entry's own
 * `action` block, plus PLAYER_ACTION_DEFS for the handful of actions
 * with no existing table (basic_attack, and test-only actions). The
 * five-step pipeline (js/engine/pipeline.js) and the generic resolver
 * (js/engine/resolver.js) read ONLY these declared fields and the named
 * hooks in PIPELINE_HOOKS below — never an action's own id. That's the
 * rule the new audit check P4 enforces: no `action.id ===`/`!==`/
 * `.includes(action.id)` anywhere in pipeline.js or PIPELINE_HOOKS.
 *
 * Field reference (a field absent from a definition uses the default
 * noted here):
 *   actorKinds            [] -- who may use this (only "player" exists
 *                             on this side of the resolver today)
 *   actionType             null -- "attack"|"tactic"|"elemental"|
 *                             "apothecary", fed to applyActionTypeTracking
 *                             (Momentum Unbound/Ever Forward)
 *   trackingKey            defaults to the action's own id -- the
 *                             granular key applyEndlessStudy/
 *                             applyWanderersReward/applyPerfectMemory key
 *                             off (Endless Study/Wanderer's Reward/Perfect
 *                             Memory)
 *   usesPerfectMemory      false -- Perfect Memory is scoped to Elemental
 *                             Abilities only, never Attack or Apothecary
 *                             (its own header, combat.js)
 *   consumesTrailblazer    false -- true for every Elemental Ability
 *                             (not the plain Attack)
 *   toHit                  "none" -- "roll" (goes through the five-step
 *                             pipeline) | "none" (a pure self/ally effect,
 *                             runs `effects` directly, no pipeline call)
 *   missLine(state,creature) -> string[]   -- only read when toHit:"roll"
 *   missProvokesRiposte    false -- only basic_attack is true
 *   excludesTargetFromRound false -- excludes the targeted enemy from
 *                             this round's remaining initiative
 *                             (resolveRemainingInitiativeActions'
 *                             excludeIndex). No current action sets this
 *                             (the old Decoy/Ambush tactics did, before
 *                             their removal, Tier 1 item 1, 24 Dec).
 *   formula                null -- name of a PIPELINE_FORMULAS entry
 *   picksElement            false -- only basic_attack calls pickElement()
 *                             itself (a mage's basic attack can land on
 *                             any of up to 3 known elements; every other
 *                             action never sets activeElement at all)
 *   openingReach            "none" -- "physicalGated" (basic_attack) |
 *                             "unconditional" | "none"
 *   extraDamageMultiplierFn (state) => number, default () => 1. No
 *                             current action sets this (the old Disarm
 *                             tactic did, before its removal).
 *   lateOutgoingGroup       undefined -- dispatches
 *                             calculateLateOutgoingMultiplier for the named
 *                             group at this same slot, in place of
 *                             extraDamageMultiplierFn, so the multiplier is
 *                             registry-driven. No current action sets this
 *                             (the old Ambush tactic did, via "ambush" --
 *                             "effect:ambush_mastery" -- before its removal).
 *   usesOrchestratorDmgMult false -- true for every pipelined element
 *                             (dmgMult is computed once by the orchestrator
 *                             from synergy/Focus/Surge and carried on the
 *                             runtime action object, not from this static
 *                             definition)
 *   extraElementMultiplier  1 -- Transportation's own extra ×1.3, on top
 *                             of the orchestrator dmgMult
 *   borrowedSecondsBonusInDamage false -- true only for basic_attack (no
 *                             cooldown to refund, so Borrowed Seconds
 *                             grants +15% damage to the hit instead --
 *                             every cooldown-bearing action gets the
 *                             refund in the generic resolver's shared
 *                             cooldown chain instead)
 *   reportPhysical          "always" -- "coreBranch" (basic_attack: report
 *                             whichever branch the core formula actually
 *                             took) | "always"
 *   elementOnHit            null -- name of a PIPELINE_HOOKS entry for an
 *                             element's own on-hit effect (burn/heal/
 *                             corrode/stagger/Agility buff/Flurry's shock).
 *                             When set, applyAndReactPlayerActor takes the
 *                             element shape entirely (lastDamageType =
 *                             this action's own id, no kill resolution --
 *                             the orchestrator resolves the kill itself,
 *                             after synergy/Spell Echo)
 *   flavorLine(state,creature,edmg,dmgInfo) -> string[] -- only read for
 *                             non-element actions
 *   onHitEffectsForm        "unconditional" -- "gated" (basic_attack:
 *                             isPhysical-gated) | "unconditional"
 *   arenaRiposte            false -- basic_attack only
 *   evasiveReleaseCheck     false -- no current action sets this (the old
 *                             Decoy/Ambush/Disarm tactics did, before
 *                             their removal)
 *   runsLowHealthChecks     false
 *   followupForm            "none" -- "gated" (playerAttack/elements'
 *                             retaliation.damage===0 form) | "unconditional"
 *                             | "none"
 *
 * Buff/heal/cleanse-shaped actions (toHit:"none" -- every Apothecary
 * ability, test-only analogues) use a different, smaller set of fields:
 * see useAction's own "toHit === 'none'" branch in js/engine/resolver.js.
 */

// ---- basic_attack: the one player action with no existing data table ----
const PLAYER_ACTION_DEFS = {
  basic_attack: {
    name: "Attack",
    actorKinds: ["player"],
    actionType: "attack",
    targeting: "singleEnemy",
    toHit: "roll",
    // D1 hardening (Step 4 follow-up, Tyler 13 Nov): "inherit" is an
    // explicit value, not an absence -- it means resolveDamageType
    // (js/data/damagetypes.js) is meant to fall through to the wielder's
    // own weapon type, which is exactly what a basic attack's damage type
    // IS. Before this, a missing damageType field read as "nobody has
    // checked this" to the audit (D1) with no way to tell it apart from
    // "deliberately inherits" -- which is exactly how both the A5 old-
    // matchup-path bug and the Enemy Mage attackType bug stayed hidden.
    damageType: "inherit",
    missLine: (state, creature) => [`Your attack goes wide — ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
    missProvokesRiposte: true,
    formula: "playerCore",
    picksElement: true,
    openingReach: "physicalGated",
    borrowedSecondsBonusInDamage: true,
    reportPhysical: "coreBranch",
    flavorLine: (state, creature, edmg, dmgInfo) => [attackFlavorLine(state, creature, edmg, dmgInfo.activeElement)],
    onHitEffectsForm: "gated",
    arenaRiposte: true,
    runsLowHealthChecks: true,
    followupForm: "gated",
    // Spellblade (24 Dec): three fields declared here, generically, so
    // pipeline.js's own step functions never need to branch on
    // action.id to single out the basic attack (P4 -- no action-identity
    // checks there). Each names the OTHER node whose own learned rank
    // (or, for the third, a live combat.player field) gates and scales
    // it; all three are a complete no-op for every class/build that
    // doesn't have the matching node learned, since basic_attack is the
    // one action every class shares.
    //  - Spellstrike: "your Magic basic attack also adds 75% of your
    //    weapon's Attack" -- read by rollPlayerDamageCoreForPipeline's
    //    isSpell branch the same way Blade Channel's own
    //    secondaryAtkPctByRank is, but keyed off a DIFFERENT node's rank
    //    (spellstrike, not basic_attack's own learnedNodes entry, which
    //    doesn't exist) since this is a class-tree bonus layered onto an
    //    action that isn't itself a tree node.
    secondaryAtkPctByRankOfNode: { node: "spellstrike", pctByRank: [0.75] },
    //  - Arc Edge: "basic attacks have a 15/25% chance to apply your
    //    rider" -- read by the appliesRiderChance dispatch alongside
    //    action.appliesRiderChance (which basic_attack itself never
    //    otherwise declares, by design, for any class).
    appliesRiderChanceByRankOfNode: { node: "arc_edge", chanceByRank: [0.15, 0.25] },
    //  - Elemental Avatar: "for 3 rounds, basic attacks always apply
    //    your rider and deal +20/30% more" -- the guaranteed-rider half
    //    reads the SAME field the appliesRiderChance dispatch already
    //    checks for Arc Edge; the damage-bonus half is read directly in
    //    applyAndReactPlayerActor's isSpell branch (that dispatch has no
    //    equivalent "guaranteed chance" concept to piggyback on).
    appliesRiderChanceGuaranteedWhileField: "elementalAvatarTurnsLeft",
    damageBonusPctByRankOfNodeWhileField: { node: "elemental_avatar", field: "elementalAvatarTurnsLeft", pctByRank: [0.20, 0.30] },
  },
};

// Bulwark (23 Dec): a class-tree node with an `ability.action` block
// (js/data/abilitytrees.js's makeNode) is a source here, looked up by
// id exactly like PLAYER_ACTION_DEFS/ELEMENT_ABILITIES already are --
// findAnyClassTreeNode (engine-independent of which class the player
// actually is, same as this whole function already is) returns null
// for every id that isn't a tree node at all, so this never shadows a
// real ELEMENT_ABILITIES/PLAYER_ACTION_DEFS id (no two of those
// tables, nor any class tree's own node ids, ever collide -- the
// naming audit, tools/audit_ability_trees.js, enforces it). Only
// a node whose `ability` carries its own `action` sub-block resolves
// here -- Challenge/Hold Fast (taunt/party-buff shaped, no roll) are
// dispatched by useTreeUtilityAbility (engine/combat.js) instead,
// never through here.
function treeAbilityOuter(id) {
  const node = findAnyClassTreeNode(id);
  if (!node || !node.ability || !node.ability.action) return null;
  // Skirmisher's Decoy (23 Dec): cooldownByRank carried over the same
  // way cooldown already is -- undefined for every other node, so
  // getActionDef's own cooldownKey check (below) is unaffected for them.
  return { name: node.name, cooldown: node.ability.cooldown, cooldownByRank: node.ability.cooldownByRank, action: node.ability.action };
}
function getActionDef(id) {
  const outer = treeAbilityOuter(id) || PLAYER_ACTION_DEFS[id] || ELEMENT_ABILITIES[id];
  if (!outer) return null;
  // Skirmisher's Decoy (23 Dec): a node whose cooldown varies by rank
  // (cooldownByRank, no flat cooldown at all) still needs a real
  // cooldownKey -- widened from "outer.cooldown != null" alone. Every
  // existing action declares cooldown, not cooldownByRank, so this is
  // byte-identical for all of them.
  return Object.assign({ id, cooldownKey: (outer.cooldown != null || outer.cooldownByRank != null) ? id : null }, outer, outer.action || {});
}

// ---- named hooks: behavior too bespoke to flatten into a flag, never
// keyed off action.id (keyed off the HOOK's own name, declared per-action
// via a field like `elementOnHit`) ----
const PIPELINE_HOOKS = {
  fireOnHit(h) {
    // Enemy status system spec v0.2 step 2: burning now lives in the
    // status bag (enemystatus.js), same shape (turnsLeft/dotPerTurn) as
    // the old e.burn field, written directly -- NOT through
    // applyEnemyStatus, which would newly enforce statusImmune (Ash Wolf
    // carries statusImmune:["burning"] today, never actually checked for
    // Ignite; wiring that up now would be an undisclosed behavior change,
    // out of step 2's own "no behaviour change" scope).
    // appliedThisTurn deliberately omitted -- the old e.burn field had no
    // "skip the first tick's countdown" grace period at all (it decremented
    // on the very next round-loop tick regardless of when this turn set
    // it), so this must not trigger tickEnemyStatusBag's first-turn rule.
    // Mage class trees (23 Dec): turnsLeft now threads resolveRiderDuration
    // (combat.js) for Deepened Element's +1 round / Elemental Apex's
    // double duration -- 3 (this hook's own original flat value) for
    // every caster without either, byte-identical to before.
    // Bug fix (2 Jan 2027), Bug 68: activeEnemySlot(h.state.combat) is
    // whichever enemy is merely FACED (combat.activeIndex) -- wrong the
    // instant this hit's real target (h.enemySlot, already threaded
    // through by every call site: pipeline.js x2, summons.js) is a
    // different enemy, e.g. a splash hit or an action that can target
    // someone other than the active enemy. Every other xOnHit hook below
    // (lightning/acid/force/earth/frost) had the exact same bug, fixed
    // the same way.
    h.enemySlot.statuses.burning = { turnsLeft: resolveRiderDuration(h.state, h.action, 3), stacks: 1, dotPerTurn: Math.max(1, Math.round(h.state.magic / 4)), appliedBy: "player" };
    return { lines: [`${ELEMENTS.fire.verb(withThe(h.creature.name, false))} for ${h.edmg} damage, and the flame catches.`], castDamageDealt: h.edmg };
  },
  waterOnHit(h) {
    // 2e-2 (22 Nov): waterHealPct now reads its own percentage via the
    // registry's Rule 1 upgrade mechanism (Leviathan:6) -- h.actor.kind
    // is "player" today, the same role this function has always read for.
    const heal = Math.round(h.edmg * waterHealPct(h.state, h.actor.kind));
    const { healed, lines: healLines } = applyHeal(h.state, heal);
    if (hasSetTier(h.state, "First Sword's Regalia", 10)) h.state.combat.player.sovereigntyTurnsLeft = 2;
    return { lines: [`${ELEMENTS.water.verb(withThe(h.creature.name, false))} for ${h.edmg} damage, and the backwash mends you for ${healed}.`, ...healLines], castDamageDealt: h.edmg };
  },
  // Mage Ability Trees doc, Element riders table (approved 17 Dec):
  // "Lightning | Shocked | Replaces Flurry's double hit." The OLD
  // Flurry-style guaranteed second roll is gone -- this is the rider
  // completing, not a new mechanic, same migration fire/water/acid/frost
  // already got. Shocked (enemyabilities.js STATUS_EFFECTS) is a real,
  // already-balanced entry (also inflicted by real enemy abilities, e.g.
  // Blue/Storm-blooded Draven-Drak's own "blue"/"lightning" damageType),
  // applied here the same way acidOnHit already applies corrosion.
  // resolveRiderDuration (combat.js) folds in Deepened Element's +1
  // round and Elemental Apex's double-duration multiplier generically.
  lightningOnHit(h) {
    // Bug fix (2 Jan 2027), Bug 68: see fireOnHit's own comment above.
    applyEnemyStatus(h.enemySlot, "shocked", { turns: resolveRiderDuration(h.state, h.action, 2), appliedBy: "player" });
    return { lines: [`${ELEMENTS.lightning.verb(withThe(h.creature.name, false))} for ${h.edmg} damage — the air crackles, and it reels, shocked.`], castDamageDealt: h.edmg };
  },
  acidOnHit(h) {
    // Enemy status system spec v0.2 step 3 (LIVE, Tyler 22 Dec): Corrode
    // is no longer permanent -- it applies the shared "corrosion" status
    // (same table entry the Acid rider already uses on the player side,
    // -8 Defense, 3 turns), reapplying refreshes the timer.
    // Bug fix (2 Jan 2027), Bug 68: see fireOnHit's own comment above.
    applyEnemyStatus(h.enemySlot, "corrosion", { turns: resolveRiderDuration(h.state, h.action, 3), appliedBy: "player" });
    return { lines: [`${ELEMENTS.acid.verb(withThe(h.creature.name, false))} for ${h.edmg} damage — its defenses will be weaker against you for a while.`], castDamageDealt: h.edmg };
  },
  // Mage Ability Trees doc: "Force | Stagger | No longer 'loses its next
  // action' (Concuss)." The old tryApplyEnemyStun call (a real action
  // loss) is gone, replaced by the SAME real "stagger" status real enemy
  // abilities already inflict on the player (Rune Pulse/Cataclysm Beam,
  // damageType "force", enemyabilities.js) -- not a new status, not a
  // guess at a magnitude: Tyler's own prior approval already fixed
  // Stagger's numbers (-8 Defense / -15 Speed, 2 turns) when the Codex's
  // raw -20% Defense was approximated as a flat value.
  forceOnHit(h) {
    // Bug fix (2 Jan 2027), Bug 68: see fireOnHit's own comment above.
    applyEnemyStatus(h.enemySlot, "stagger", { turns: resolveRiderDuration(h.state, h.action, 2), appliedBy: "player" });
    return { lines: [`${ELEMENTS.force.verb(withThe(h.creature.name, false))} for ${h.edmg} damage — it staggers, reeling off-balance.`], castDamageDealt: h.edmg };
  },
  // Mage Ability Trees doc: "Spatial | Ignores back-row cover | Replaces
  // Blink's free strike." Not a status at all -- pipeline.js's own cover-
  // mitigation check (built for Lancer's Lunge, action.ignoresCover)
  // already zeroes a hit's cover reduction; widened there to ALSO zero
  // it whenever this hit is a rider-applying cast under the Spatial
  // (engine id "transportation") active element, so Spatial's rider
  // needs no on-hit status of its own -- this hook is flavor-only, same
  // shape every other xOnHit hook returns.
  transportationOnHit(h) {
    return { lines: [`${ELEMENTS.transportation.verb(withThe(h.creature.name, false))} for ${h.edmg} damage before it can track where you went.`], castDamageDealt: h.edmg };
  },
  // Mage Ability Trees doc: "Air | +10 Agility for you for 1 round |
  // None (was Windcut)." The old evasionTurns=2 grant (Windcut's own
  // dodge-chance mechanic) is gone -- this now grants a flat Agility
  // buff through the SAME playerBuffs bag Tonics' Quickening Draught
  // already writes (buffKey "agi"), a plain overwrite (not a stacking
  // max) matching this file's own other direct playerBuffs writes
  // (e.g. the level-15 Apothecary branch's own stat-buff grant above).
  airOnHit(h) {
    h.state.combat.player.playerBuffs.agi = { amount: 10, turns: resolveRiderDuration(h.state, h.action, 1) };
    return { lines: [`${ELEMENTS.air.verb(withThe(h.creature.name, false))} for ${h.edmg} damage, leaving you lighter on your feet.`], castDamageDealt: h.edmg };
  },
  // Mage Ability Trees doc: "Earth | Crushed | Stoneskin's self-buff
  // moves to Warding." Earth never had an on-hit rider at all before
  // Evocation (the doc's OLD Stoneskin was a self-buff, not a rider on
  // the TARGET) -- "crushed" is a real, already-balanced STATUS_EFFECTS
  // entry (-10 Speed/-10 Agility, 2 turns, also a real elemental-variant
  // signature elsewhere in enemyabilities.js), applied the same way
  // acidOnHit/forceOnHit apply their own enemy status.
  earthOnHit(h) {
    // Bug fix (2 Jan 2027), Bug 68: see fireOnHit's own comment above.
    applyEnemyStatus(h.enemySlot, "crushed", { turns: resolveRiderDuration(h.state, h.action, 2), appliedBy: "player" });
    return { lines: [`${ELEMENTS.earth.verb(withThe(h.creature.name, false))} for ${h.edmg} damage — it staggers under the sudden weight, crushed.`], castDamageDealt: h.edmg };
  },
  // Rime (ELEMENT_ABILITIES.frost), A3 (Tyler 13 Nov, approved): the same
  // build-up rule enemies already use on the player -- Chilled on the
  // first hit, Frozen (A1's own values) if the target is already
  // Chilled. Respects statusImmune for the whole family (Winter Coat) --
  // an immune creature still takes the damage, just never gets `chill`
  // set, so effectiveEnemyAgility/Speed/Accuracy (js/engine/combat.js)
  // never see a penalty for it.
  frostOnHit(h) {
    const lines = [`${ELEMENTS.frost.verb(withThe(h.creature.name, false))} for ${h.edmg} damage`];
    if (isStatusImmune(h.creature, "chilled")) {
      return { lines: [lines[0] + " -- the cold slides off its hide."], castDamageDealt: h.edmg };
    }
    // Bug fix (2 Jan 2027), Bug 68: see fireOnHit's own comment above.
    const slot = h.enemySlot;
    // Enemy status system spec v0.2 step 2: chilled/frozen now live in the
    // status bag -- direct writes (not applyEnemyStatus), to preserve this
    // exact tier-swap quirk byte-for-byte: hitting an ALREADY-Frozen enemy
    // with frost again falls to the "else" branch below exactly like the
    // old single e.chill field did (there's no third tier to escalate to,
    // so a second hit while Frozen resets it back down to Chilled rather
    // than refreshing Frozen) -- applyEnemyStatus's own generic escalation
    // only checks for a "chilled" entry, which wouldn't be there once
    // already escalated to "frozen", and would incorrectly leave a stale
    // frozen entry alongside a fresh chilled one.
    const bag = slot.statuses;
    // Mage class trees (23 Dec): turnsLeft now threads resolveRiderDuration
    // the same way fireOnHit's burning does -- 2 (this hook's own
    // original flat value) for every caster without Deepened Element/
    // Elemental Apex, byte-identical to before.
    if (bag.chilled) {
      delete bag.chilled;
      bag.frozen = { turnsLeft: resolveRiderDuration(h.state, h.action, 2), stacks: 1, appliedBy: "player" };
      lines.push("-- already numbed through, it locks up completely, frozen solid.");
    } else {
      delete bag.frozen;
      bag.chilled = { turnsLeft: resolveRiderDuration(h.state, h.action, 2), stacks: 1, appliedBy: "player" };
      lines.push("-- and the cold sinks in, chilling it.");
    }
    return { lines, castDamageDealt: h.edmg };
  },
  // "Stagger": this engine has no generic "named status, arbitrary
  // chance" system for a player-on-enemy effect -- Force/Acid/Fire's own
  // on-hit effects are each a dedicated per-enemy field/function, not a
  // shared status bag the way combat.player.playerStatuses is for the player
  // (confirmed by reading PER_ENEMY_FIELDS, combat.js). Building a real
  // new status from scratch is out of scope for a test-only action, so
  // this reuses the existing stun mechanism (tryApplyEnemyStun) under
  // the test's own name -- disclosed here rather than silently treated
  // as a genuinely new mechanic.
  staggerOnHit(h) {
    return tryApplyEnemyStun(h.state, h.creature);
  },
  // Bulwark's Shield Slam (23 Dec): the real generic version the
  // comment above this hook was waiting on -- the enemy status system
  // (js/engine/enemystatus.js's applyEnemyStatus, spec v0.2, 22 Dec)
  // now gives a player-on-enemy hit a real named status bag, the same
  // one Force/Acid/Fire's own on-hit effects could migrate onto later
  // (out of scope here -- their own byte-identical-behavior comments
  // stay put). Reads the status id/turns off the action's own
  // onHitChanceEffect (declared data, never per-ability code), so any
  // future active that "applies <a real status>, chance <X>" reuses
  // this one hook by name -- Shield Slam is just its first caller, with
  // chance: 1 (always).
  inflictStatusOnHit(h) {
    // onHitChanceEffect hooks (dispatched from applyAndReact, pipeline.js)
    // return a plain array of lines, spread directly onto the hit's own
    // `lines` -- the {lines, castDamageDealt} shape is elementOnHit's own
    // convention (a different dispatch point), not this one's.
    // `turnsByRank` (optional, index 0 = rank 1) lets a multi-rank tree
    // active's own longer duration at a higher rank stay declared data --
    // getActionDef has no `state` to read the learned rank itself (it's a
    // pure id lookup), so this hook reads it here instead, off
    // h.action.id, the action's own node id. Falls back to the flat
    // `turns` (or STATUS_EFFECTS' own default) for a single-rank action.
    const { statusId, turns, turnsByRank, statusIdByRank, statusIdFromPendingElementChoice } = h.action.onHitChanceEffect;
    const rank = (h.state.learnedNodes && h.state.learnedNodes[h.action.id]) || 1;
    let resolvedTurns = turns;
    if (turnsByRank) resolvedTurns = turnsByRank[Math.min(rank, turnsByRank.length) - 1];
    // Breaker's Sunder Armor (23 Dec): `statusIdByRank` (optional,
    // index 0 = rank 1) picks a DIFFERENT status id per rank, for a
    // debuff whose MAGNITUDE (not just duration) scales by rank --
    // applyEnemyStatus always reads a fixed STATUS_EFFECTS entry's own
    // debuff numbers, so a rank-scaled magnitude needs one entry per
    // rank, same reasoning turnsByRank already established for
    // duration. Falls back to the flat `statusId` for a single-
    // magnitude status (Shield Slam's Stagger: same -8/-15 at both
    // ranks, only its own duration scales).
    // Reagent Flask (23 Dec): statusIdFromPendingElementChoice reads the
    // transient choice useTreeAbility (combat.js) just stashed on
    // combat.player for THIS cast -- the same "declared field, read by
    // name" convention as statusId/statusIdByRank, just sourced from a
    // player choice instead of a fixed table/rank.
    const resolvedStatusId = statusIdFromPendingElementChoice
      ? h.state.combat.player.pendingElementChoiceStatusId
      : statusIdByRank ? statusIdByRank[Math.min(rank, statusIdByRank.length) - 1] : statusId;
    // Predator's Way's Thoren (23 Dec): "a Bleed that also Slows" --
    // the first ability that needs TWO statuses from one hit. Optional
    // `extraStatusId` (no ByRank/turns variant needed yet -- Thoren's
    // own Slow doesn't scale by rank) applies a second status through
    // the same applyEnemyStatus call, independent of (and never
    // gating) the primary's own result -- a no-op for every action
    // that doesn't declare it.
    // Breaker's Cleave (23 Dec): h.enemySlot is NOT safe here -- for a
    // singleEnemy action it's the stale-creature SHIM resolver.js builds
    // (hp/maxHp/lastDamageType only, no real .statuses bag at all), and
    // for a splash target it's the real slot but not necessarily the
    // ACTIVE one. enemySlotForCreature(state, h.creature) (combat.js,
    // the same creature->slot lookup effectiveEnemyDefense already
    // factored out) finds the real slot by identity either way.
    const slot = enemySlotForCreature(h.state, h.creature);
    // Plague Doctor's Festering (24 Dec): "Your Venom and Corrosion
    // last 1 round longer; Venom stacks to 4/5 instead of 3" -- the
    // ONE call site every on-hit status application already goes
    // through, so gating here (rather than per-tree) covers Venom Vial,
    // Tainted Cloud and Plague Draught's own Venom, and Reagent Flask's
    // own Corrosion, with no change to any of their own node data.
    // maxStacksOverride only matters for Venom (Corrosion isn't
    // stackable at all -- applyEnemyStatus's own cap read is a no-op
    // for a non-stackable def regardless of what's passed).
    const festeringRank = (h.state.learnedNodes && h.state.learnedNodes.festering) || 0;
    const festeringExtends = festeringRank > 0 && (resolvedStatusId === "venom" || resolvedStatusId === "corrosion");
    const festeringMaxStacks = festeringRank > 0 && resolvedStatusId === "venom" ? [4, 5][Math.min(festeringRank, 2) - 1] : undefined;
    // resolvedTurns is often undefined (Venom Vial/Reagent Flask declare
    // no turns/turnsByRank of their own, relying on applyEnemyStatus's
    // own STATUS_EFFECTS-default fallback) -- "+1 round" needs a real
    // base number to add to, so Festering resolves that same default
    // itself (getStatusEffect(id).turns) before extending it.
    const festeringBaseTurns = resolvedTurns != null ? resolvedTurns : (getStatusEffect(resolvedStatusId) || {}).turns || 2;
    // Bug fix (2 Jan 2027), Bug 46: same gap heavyMasteryOnHit's own Bug
    // 14 fix (just above in this file's history) found for the Slashing
    // branch's Bleed -- STATUS_EFFECTS.bleed's dot.pctMaxHp is party-only
    // (enemystatus.js's header), so an enemy-side Bleed needs its own
    // flat dotPerTurn or tickEnemyStatusBag's `if (entry.dotPerTurn > 0)`
    // gate silently skips its tick every round. Predator's Way's Thoren
    // is this hook's own first (and, today, only) "bleed" caller --
    // inflictStatusOnHit never passed dotPerTurn at all, so Thoren's
    // Bleed landed but dealt no damage. Same "worth 20% of the hit"
    // convention heavyMasteryOnHit already established.
    // Bug fix (2 Jan 2027), Bug 56: the identical gap, for the same
    // reason, hits every "venom" and "burning" caller of this hook too
    // (Venom Vial/Tainted Cloud/Plague Draught, Velth Charge/Valdrek
    // Charge) -- STATUS_EFFECTS.venom/burning's own dot.pctMaxHp is
    // equally party-only, so they need the identical flat dotPerTurn
    // Bug 46 already gave "bleed", at the same 20%-of-the-hit rate.
    // Bug fix (2 Jan 2027), Bug 101: same gap, same reason, for
    // Withering Touch's own "blight" (Necromancer) -- STATUS_EFFECTS.
    // blight's dot.pctMaxHp is equally party-only/never-read-for-an-
    // enemy (enemystatus.js's own header), so it needed the identical
    // flat dotPerTurn too. Rot's OWN separate "blight" application
    // (inflictOnEnemyRow, combat.js) has no hit to take a % of, so it's
    // fixed separately there.
    const dotPerTurn = resolvedStatusId === "bleed" || resolvedStatusId === "venom" || resolvedStatusId === "burning" || resolvedStatusId === "blight"
      ? Math.max(1, Math.round((h.edmg || 0) * 0.2)) : undefined;
    const result = applyEnemyStatus(slot, resolvedStatusId, {
      turns: festeringExtends ? festeringBaseTurns + 1 : resolvedTurns,
      appliedBy: "player",
      maxStacksOverride: festeringMaxStacks,
      dotPerTurn,
    });
    const { extraStatusId, extraStatusIdMinRank, extraStatusTurnsByRank } = h.action.onHitChanceEffect;
    // Toxins' Tainted Cloud (23 Dec): extraStatusIdMinRank (optional) --
    // "rank 2 ALSO applies Disoriented" needs the extra status gated to
    // a rank Thoren's own ungated extraStatusId never needed. Falls
    // back to "always" (no gate) when omitted, byte-identical for
    // every pre-existing extraStatusId caller.
    // Toxins' Binding Resin (23 Dec): extraStatusTurnsByRank (optional)
    // -- "Rooted+Slowed 1/2 rounds" needs BOTH statuses' duration to
    // scale together, unlike Thoren's own flat-duration Slow. Falls
    // back to the status's own table default when omitted.
    if (extraStatusId && (!extraStatusIdMinRank || rank >= extraStatusIdMinRank)) {
      const extraTurns = extraStatusTurnsByRank ? extraStatusTurnsByRank[Math.min(rank, extraStatusTurnsByRank.length) - 1] : undefined;
      applyEnemyStatus(slot, extraStatusId, { appliedBy: "player", turns: extraTurns });
    }
    if (!result.applied) return [];
    const label = (getStatusEffect(resolvedStatusId) || {}).name || resolvedStatusId;
    return [`${withThe(h.creature.name, true)} reels under the blow -- ${label} takes hold.`];
  },
  // Juggernaut's Bull Rush (24 Dec): "a Staggered target also loses
  // its next action" -- checks, never inflicts, Stagger itself (pairs
  // with Bulwark's Shield Slam, same enemySlotForCreature/enemyHasStatus
  // check Breaker's Weight of Iron already established for this exact
  // status, modifiers.js's own tree:... damage-bonus entry just reused
  // here for a status-conditional SIDE EFFECT instead). "Loses its next
  // action" reuses tryApplyEnemyStun (combat.js) directly -- already the
  // engine's one real "stun = skip the current action slot" primitive,
  // already boss-control-resistant and Unshaken-Command-aware, built
  // (Tier 2 item 5/11) explicitly anticipating this exact later caller
  // ("every Stun-inflicting source should route through this").
  juggernautBullRush(h) {
    const slot = enemySlotForCreature(h.state, h.creature);
    if (!slot || !enemyHasStatus(slot, "stagger")) return [];
    return tryApplyEnemyStun(h.state, h.creature);
  },
  // Riftwalker's Severing Cut (24 Dec): "deals Hedgecraft-type damage
  // and strips one buff from the target." Mage's Dispel node already
  // established removeEnemySelfBuff (combat.js) as the real "strip one
  // self-buff" primitive, but Dispel is a pure utility ability (no
  // action field, so it can't deal damage in the same dispatch) --
  // Bull Rush's exact onHitChanceEffect/PIPELINE_HOOKS shape just above
  // is the generic way to bolt an unconditional on-hit effect onto a
  // damage-dealing action instead.
  riftwalkerSeveringCut(h) {
    const slot = enemySlotForCreature(h.state, h.creature);
    if (!slot) return [];
    const removed = removeEnemySelfBuff(slot);
    if (!removed) return [];
    return [`The cut unravels something -- a buff tears away from ${withThe(h.creature.name, false)}.`];
  },
  // Breaker's Heavy Mastery (23 Dec): "Heavy hits carry an extra
  // effect by damage type." Confirmed with Tyler: only Heavy Swing,
  // Cleave and Breaking Point count as "heavy" (not Sunder Armor,
  // which already has its own guaranteed effect, and not basic
  // attacks) -- those 3 actions declare onHitChanceEffect: { chance: 1,
  // hookName: "heavyMasteryOnHit" } (always invoke this hook), and
  // the 15/25/35% roll happens INSIDE the hook instead of in the
  // generic chance field, because that chance scales with HEAVY
  // MASTERY's own rank, a different node than whichever of the 3
  // actions is actually firing -- the generic { chance, hookName }
  // field has no way to read a second node's rank, so the hook reads
  // it directly. The weapon's own CURRENT damage type (not the
  // action's, which is "inherit" for all 3) decides which of 3
  // existing statuses lands: Blunt -> the real Stagger, Slashing ->
  // the real Bleed, Piercing -> a new Defense-shred status (see
  // enemyabilities.js's heavy_mastery_sunder).
  heavyMasteryOnHit(h) {
    const rank = (h.state.learnedNodes && h.state.learnedNodes.heavy_mastery) || 0;
    if (rank < 1) return [];
    const chance = [0.15, 0.25, 0.35][Math.min(rank, 3) - 1];
    if (Math.random() >= chance) return [];
    const weaponType = resolveDamageType(h.action, equipmentWeaponDamageType(h.state), null);
    const byType = { blunt: "stagger", slashing: "bleed", piercing: "heavy_mastery_sunder" };
    const statusId = byType[weaponType];
    if (!statusId) return [];
    // enemySlotForCreature, not h.enemySlot/activeEnemySlot -- see
    // inflictStatusOnHit's own note just above.
    const slot = enemySlotForCreature(h.state, h.creature);
    // Bug fix (31 Dec 2026), Bug 14: the Slashing branch's "bleed" has
    // a real dot (STATUS_EFFECTS.bleed), but applyEnemyStatus never got
    // a dotPerTurn here, so it always wrote dotPerTurn: undefined --
    // tickEnemyStatusBag's own `if (entry.dotPerTurn > 0)` gate
    // (enemystatus.js) then silently skips the tick every round, so
    // Heavy Mastery's Bleed landed but never actually dealt damage.
    // STATUS_EFFECTS.bleed's own dot.pctMaxHp is party-only
    // (enemystatus.js's header comment), so this needs its own flat
    // per-application value like every other enemy-side DoT source --
    // Stagger and the Defense-shred (heavy_mastery_sunder) are pure
    // debuffs with no dot field, so only the Bleed branch needs one.
    // No magnitude was ever specified in the tree's own doc text (only
    // the 15/25/35% proc chance was) -- modeled on Arcane Bleed's own
    // established "worth X% of the hit" convention (pipeline.js)
    // pending Tyler's confirmation of the exact rate.
    const dotPerTurn = statusId === "bleed" ? Math.max(1, Math.round((h.edmg || 0) * 0.2)) : undefined;
    const result = applyEnemyStatus(slot, statusId, { appliedBy: "player", dotPerTurn });
    if (!result.applied) return [];
    const label = (getStatusEffect(statusId) || {}).name || statusId;
    return [`A heavy blow leaves its mark -- ${withThe(h.creature.name, true)} suffers ${label}.`];
  },
  // Step 1f-i: named-ally helpers, reached ONLY through this table --
  // never called directly from a step function (pipeline.js). The
  // helpers themselves (companion.js) are unchanged; only how they're
  // reached moved.
  hadrianFlatAtkBonus(h) {
    return hadrianFlatAtkBonus(h.ally);
  },
  hadrianOutgoingBonuses(h) {
    return applyHadrianOutgoingDamageBonuses(h.ally, h.edmg, h.creature);
  },
  hadrianOnKill(h) {
    onHadrianKill(h.state, h.ally, h.action.kit);
  },
  // Step 1f-iii §4: "Interceptions ... become onIncomingDamage hooks on
  // the defender or protector, running inside step 5 before HP changes."
  // maybeHadrianAllyProtection/applyAllyProtectionReaction (companion.js/
  // combat.js) are UNCHANGED -- including maybeHadrianAllyProtection's
  // own "is Hadrian in the party" check, which is Hadrian's own
  // legitimately-unique mechanic, not the kind of step-function ally-
  // identity dispatch P4 forbids (that rule is about pipeline.js/
  // PIPELINE_HOOKS never branching on identity, not about every helper
  // anywhere in the engine). Only HOW they're reached from step 5
  // changes: by NAME, through ON_INCOMING_DAMAGE_ALLY_HOOKS below,
  // instead of two calls hardcoded directly into applyAndReact's own
  // source. "Only their shape changes" (handoff's own words) -- behavior
  // is identical either way.
  hadrianAllyProtection(h) {
    return maybeHadrianAllyProtection(h.state, h.ally, h.edmg);
  },
  allyProtectionReaction(h) {
    return applyAllyProtectionReaction(h.state, h.ally, h.edmg);
  },
  // Bulwark's Interpose (23 Dec): a chance-based, once-per-round
  // single-target intercept -- this is the first player-side (not
  // companion-kit-side) consumer of this hook list, so it reads node
  // state (learnedNodes/combat.player) directly rather than through a
  // named-ally helper. "Using your Defense": interposeRedirectedDamage
  // (combat.js) re-derives an approximate pre-mitigation power from the
  // ally's own already-mitigated edmg and re-mitigates it against the
  // player's Defense instead -- see that function's own header for why
  // this is a disclosed approximation, not a second roll.
  bulwarkInterpose(h) {
    const { state, ally, edmg } = h;
    if (!(edmg > 0) || !state.combat) return { dmg: edmg, lines: [] };
    const rank = (state.learnedNodes && state.learnedNodes.interpose) || 0;
    if (rank < 1 || state.health <= 0) return { dmg: edmg, lines: [] };
    if (!isWieldingShield(state)) return { dmg: edmg, lines: [] };
    if (state.combat.player.interposeUsedThisRound) return { dmg: edmg, lines: [] };
    const chance = [0.10, 0.20, 0.30][Math.min(rank, 3) - 1];
    if (Math.random() >= chance) return { dmg: edmg, lines: [] };
    state.combat.player.interposeUsedThisRound = true;
    // Tyler, 26 Dec (Player Abilities memo): measured, a full-damage
    // redirect made Bulwark WORSE than not taking Interpose at all --
    // the player falling loses the fight, an ally falling doesn't, so
    // eating the whole hit cost far more (boss 64.9% -> without
    // Interpose 75.1%) than it saved (~0.01 fewer ally deaths/fight).
    // Halved to match The Last Wall's own 0.5 multiplier, same
    // "a redirected hit costs half" rule the capstone already uses --
    // on top of (not instead of) "using your Defense" below.
    const interposedDamage = Math.max(1, Math.round(interposeRedirectedDamage(state, ally, edmg) * 0.5));
    // Same memo, coder note: this used to go straight to
    // applyPlayerDamage, skipping every calculateDamage.incoming
    // "incomingMitigation" bucket entry -- Hold Fast's own -20/30% self
    // damage reduction included -- the one step every OTHER hit on the
    // player runs through (mitigateAndApplyHitOnPlayer's own chain).
    // No cover/extraMitigation term: Interpose isn't a melee hit on the
    // player's own formation position, it's a redirect, so only the
    // generic bucket (Hold Fast etc.) applies here, not cover.
    const redirected = calculateIncomingDamage(state, "player", { state, holder: state, role: "player", edmg: interposedDamage }, 0).edmg;
    const lines = [`You interpose -- the blow meant for ${ally.name} lands on you instead.`, ...applyPlayerDamage(state, redirected)];
    return { dmg: 0, lines };
  },
  // Bulwark's The Last Wall (23 Dec): the capstone -- a guaranteed,
  // once-per-fight (rank 2: twice) full redirect, but ONLY when this
  // hit (after every earlier hook in this list has already reduced
  // edmg) would actually drop the ally to <= 0 Health, i.e. "when a
  // friendly entity would fall." Runs last in the list for exactly that
  // reason -- it needs the final edmg, not the hit's original size.
  // "Every enemy is Challenged for 1 round": the same blanket taunt
  // primitive Challenge rank 2 uses (grantTaunt), not a new mechanic.
  bulwarkLastWall(h) {
    const { state, ally, edmg } = h;
    if (!(edmg > 0) || !state.combat) return { dmg: edmg, lines: [] };
    const rank = (state.learnedNodes && state.learnedNodes.the_last_wall) || 0;
    if (rank < 1 || state.health <= 0) return { dmg: edmg, lines: [] };
    if (!isWieldingShield(state)) return { dmg: edmg, lines: [] };
    const maxUses = rank >= 2 ? 2 : 1;
    if ((state.combat.player.lastWallUsesThisCombat || 0) >= maxUses) return { dmg: edmg, lines: [] };
    if (ally.health - edmg > 0) return { dmg: edmg, lines: [] };
    state.combat.player.lastWallUsesThisCombat += 1;
    const halved = Math.round(edmg * 0.5);
    // Same coder note as bulwarkInterpose just above (Tyler, 26 Dec
    // Player Abilities memo): route the redirected half-hit through the
    // player's own incomingMitigation bucket (Hold Fast etc.) before
    // applyPlayerDamage, instead of skipping it.
    const redirected = calculateIncomingDamage(state, "player", { state, holder: state, role: "player", edmg: halved }, 0).edmg;
    const lines = [`The Last Wall -- you take the blow meant to fell ${ally.name} instead.`, ...applyPlayerDamage(state, redirected)];
    grantTaunt(state.combat.player, 1);
    lines.push("Every enemy's fury turns on you.");
    return { dmg: 0, lines };
  },

  // Kabal Inquisitor's Suppress (24 Dec, Mage advanced): "the target's
  // ability cooldowns go up by 1/2 rounds." onHitChanceEffect dispatch
  // (same family inflictStatusOnHit above already uses), reading
  // h.action.onHitChanceEffect.raiseByRank (index 0 = rank 1, same
  // byRank-inside-the-config convention turnsByRank established) and
  // raising EVERY ability in h.creature.actives via
  // raiseEnemyAbilityCooldown (combat.js) -- a safe no-op for a beast
  // with no actives at all (the doc's own "most situational... against
  // beasts" callout), and for an active already past its own
  // isControlResistant/pendingWindup protection (that check lives
  // inside raiseEnemyAbilityCooldown itself, same as every other caller).
  raiseTargetCooldownsOnHit(h) {
    const cfg = h.action.onHitChanceEffect;
    const rank = (h.state.learnedNodes && h.state.learnedNodes[h.action.id]) || 1;
    const amount = cfg.raiseByRank[Math.min(rank, cfg.raiseByRank.length) - 1];
    const slot = h.enemySlot;
    if (!slot || !h.creature.actives || !h.creature.actives.length) return [];
    let any = false;
    for (const id of h.creature.actives) {
      if (raiseEnemyAbilityCooldown(slot, id, amount).applied) any = true;
    }
    return any ? [`${withThe(h.creature.name, false)}'s readiness falters under the suppression.`] : [];
  },

  // Kabal Inquisitor's Unmaking capstone (24 Dec): "if the target has an
  // ability on cooldown, ... that cooldown goes up by 2." The doc names
  // only "an ability" (singular, unspecified which one), so this picks
  // the one with the LEAST remaining cooldown among h.creature.actives
  // -- the ability closest to being available again, and therefore the
  // one most worth delaying further -- flagged as an interpretation,
  // not stated explicitly by the doc. The companion +50% damage check
  // (same predicate, read independently at damage-calc time since this
  // hook only fires AFTER damage is already resolved) lives on the
  // node's own calculateDamage.outgoing modifier, abilitytrees.js.
  raiseTargetCooldownIfAny(h) {
    const slot = h.enemySlot;
    if (!slot || !h.creature.actives || !h.creature.actives.length) return [];
    let bestId = null, bestCd = Infinity;
    for (const id of h.creature.actives) {
      const cd = (slot.abilityCooldowns && slot.abilityCooldowns[id]) || 0;
      if (cd > 0 && cd < bestCd) { bestCd = cd; bestId = id; }
    }
    if (!bestId) return [];
    if (!raiseEnemyAbilityCooldown(slot, bestId, 2).applied) return [];
    return [`${withThe(h.creature.name, false)}'s unravelling readiness slips further away.`];
  },
};

// Step 1f-iii §4: the declared, ordered list of onIncomingDamage hooks
// step 5 (applyAndReact's ally-target branch, pipeline.js) runs before
// writing ally.health -- same order as today's two hardcoded calls
// (Legion's Memory/Brothers in Arms first, then the generalized Ally
// Protection Reaction, matching this file's own companion.js comment on
// why that order matters: Legion's Memory REDIRECTS part of the hit
// before the generic 0.9x reduction would otherwise apply to the full
// amount). A future protector reaction is added here, by name, with no
// pipeline.js change. Bulwark's Interpose/The Last Wall (23 Dec) are
// appended after the two companion-kit reactions -- Interpose next
// (chance-based, fires on any qualifying hit), The Last Wall last of
// all (needs the FINAL edmg to know whether the ally would actually
// fall).
const ON_INCOMING_DAMAGE_ALLY_HOOKS = ["hadrianAllyProtection", "allyProtectionReaction", "bulwarkInterpose", "bulwarkLastWall"];

// Damage Types spec v1.0, step 2b: a combatant's own mainhand weapon's
// damageType (§2's "weapon" field priority, between an action's own
// declared type and an attackType fallback). Generic over any holder
// with an `equipment.mainhand` slot — an enemy creature or an ally both
// use this exact shape (js/engine/combat.js's ally equipment handling
// reads `ally.equipment[slot]` the same way BESTIARY creatures do). Only
// meaningful once DAMAGE_TYPES_V2 is on and content (§5) has actually put
// a damageType on mainhand items — until then this just reads undefined,
// same as any other not-yet-authored field.
function equipmentWeaponDamageType(holder) {
  const weaponName = holder.equipment && holder.equipment.mainhand;
  const weaponDef = weaponName && ITEM_DEFS[weaponName];
  return (weaponDef && weaponDef.damageType) || null;
}

// Bug fix (2 Jan 2027), Bug 62: Infuse Weapon/Elemental Communion's
// infusedElement bag entry (combat.js) was written correctly but never
// read on the OUTGOING side -- every weapon-damage-type resolution
// below went straight to equipmentWeaponDamageType's own raw type, so
// an infused weapon never actually changed what kind of damage landed
// (weaknesses, Resonance, dmgTagMultiplier were all blind to it).
// Slotted in as resolveDamageType's own "weaponDamageType" argument --
// an action's own explicit (non-"inherit") damageType still wins,
// unaffected, same priority Infuse Weapon's own doc never claims to
// beat.
function infusedWeaponDamageType(holder, holderRole, weaponDamageType) {
  const bag = holderRole === "ally" ? (holder.buffs || {}) : ((holder.combat && holder.combat.player.playerBuffs) || {});
  const entry = bag.infusedElement;
  return entry ? entry.damageType : weaponDamageType;
}

// ---- formula table: today's formulas only, no new math. Resolved by
// NAME (a string on the definition), never by action identity. ----
const PIPELINE_FORMULAS = {
  // Every player action shares this one core (rollPlayerDamageCoreForPipeline,
  // pipeline.js) -- isSpell is decided internally by the formula itself
  // (state.flags.isMage && state.primaryElement), not per-action, so
  // there's only one real player-side formula today, not a physical/spell
  // pair at the action level.
  playerCore: (actor, target, ctx, activeElement) => rollPlayerDamageCoreForPipeline(actor, target, ctx, activeElement),

  // Step 1f-i: the three ally-side damage formulas, factored out of
  // calculateDamageAllyActor's own former `if (action.kit)` branch so
  // that function can dispatch on action.formula (a declared string)
  // instead of action.kit's own truthiness. Signature matches
  // calculateDamageAllyActor's own call: (actor, target, action, ctx,
  // hitInfo) -> { edmg, extra } -- extra is merged onto calculateDamage's
  // returned dmgInfo (baseAtk/splashAtkMult/bankedDefKit, used by
  // Groundbreaker's splash loop and applyAndReactAllyActor's own banked-
  // Defense consumption).

  // Kessa today -- allyAggressiveActionLegacy's own formula.
  allyPlain(actor, target, action, ctx, hitInfo) {
    const state = ctx.state;
    const ally = actor.ref;
    const enemySlot = target.store;
    const creature = enemySlot.creatureObj;
    const allyAtk = stat(state, actor, "atk");
    // Brace/Guarded Strike/Sure Foundation: PEEKED, not consumed -- see
    // pipeline.js's own step 1d header. The actual zero + Sure Foundation
    // re-grant happens in applyAndReactAllyActor (step 5).
    const bankedDef = (creature.braceBonusDef || 0) + (creature.guardedStrikeBonusDef || 0) + (creature.sureFoundationBonusDef || 0);
    // Amendment 1 gap close (19 Nov): dispatched for the ally the same
    // way the player's own effDef computation is -- no entry's holders
    // include "ally" today, so .total is always 1, a no-op multiply.
    const allyDefIgnore = calculateDefenseIgnoreMultiplier(ally, "ally", { holder: ally, role: "ally", creature, isSpell: false }).total;
    const effectiveDef = (stat(state, target, "def") + bankedDef) * allyDefIgnore;
    // 2d, increment 3b (19 Nov): dispatched via the registry's full
    // calculateDamage.incoming (enemy-holder) entries, not just
    // sangCuDefenderMitigation alone -- Tyler's own instruction widens
    // Sanguivorum's other three mechanisms (one-hit/repeatable/ally-
    // protection mitigation) to an ally's own hit too, matching the
    // player's own rollPlayerDamage*/rollPlayerDamageCoreForPipeline
    // coverage exactly (previously only Smuggler's Guard/Commander's
    // Poise applied here) -- a real, intentional behavior change for an
    // ally attacking a Sanguivorum-geared enemy that also carries one of
    // the other three; see calculateEnemyIncomingMultiplier's own header.
    const sangMit = calculateEnemyIncomingMultiplier(creature, "enemy", { state, holder: creature, role: "enemy" });
    // Damage Types v2 (off by default) — same mechanism as enemyCore's
    // own branches: resist-by-family defense value, then the enemy
    // target's own tag multiplier.
    const dType = DAMAGE_TYPES_V2 ? resolveDamageType(action, infusedWeaponDamageType(ally, "ally", equipmentWeaponDamageType(ally)), ally.attackType) : null;
    const mitigateDef = DAMAGE_TYPES_V2 ? resistingDefenseValue(dType, effectiveDef, creature.magic) : effectiveDef;
    // Formation spec v0.1 step 3 (18 Dec), §1.4: see enemyCombinedDmgReductionRatio's own header (combat.js).
    const coverMit = coverIncomingMitigation(action.delivery, "enemy", enemySlot.position, state);
    const reduction = enemyCombinedDmgReductionRatio(creature.dmgReduction, coverMit);
    let edmg = Math.max(1, Math.round(mitigate(randInt(Math.round(allyAtk * 0.85), Math.round(allyAtk * 1.15)), mitigateDef) * reduction * sangMit));
    edmg = applyOpeningReachForActor(ally, edmg, "ally");
    // Amendment 1 gap close (19 Nov): the ally's own outgoing bucket,
    // dispatched exactly like the player's (calculateOutgoingMultiplier,
    // js/data/modifiers.js) -- today only effect:executioner's own
    // holders include "ally", so .total is 1 or 1.2 here, byte-identical
    // to the old executionerMultiplierFor(ally, ...) call it replaces.
    // R1b: `state` added to this ctx -- needed by Bonecaller:6's own
    // bleedExploitationMultiplier(state), which reads the shared
    // activeEnemySlot(state.combat).bleed (the target's bleed status is
    // global, not tied to who inflicted it, so an ally benefits from the
    // SAME bleed the player's own Deep Cut already applied).
    const allyOutgoing = calculateOutgoingMultiplier(ally, "ally", { holder: ally, role: "ally", state, creature, defenderHp: enemySlot.hp, defenderMaxHp: enemySlot.maxHp, isSpell: false, damageType: dType });
    edmg = Math.round(edmg * allyOutgoing.total);
    if (DAMAGE_TYPES_V2) edmg = Math.round(edmg * dmgTagMultiplier(creature, dType));
    // R1b (28 Nov, slice 10): Threads of Consequence's own reset-after-
    // consumption -- the ally-side equivalent of rollPlayerDamage's own
    // unconditional `combat.player.threadsOfConsequencePending = false`
    // tail (reset on every attack roll regardless of whether the set
    // tier was even active, matching the player's exact behavior).
    if (COMBAT_UNIFY.R1) ally.threadsOfConsequencePending = false;
    // Formation spec v0.1 step 3 (18 Dec), §1.5: the ally's own back-row
    // melee penalty -- see rollPlayerDamageCoreForPipeline's identical
    // line (pipeline.js) for the full reasoning.
    edmg = Math.max(1, Math.round(edmg * backRowMeleeOutgoingMultiplier(action.delivery, "player", ally.position, state)));
    return { edmg, extra: {} };
  },

  // A kit-bearing ally's fallback basic swing (Hadrian's today) --
  // basicCompanionAttackLegacy's own formula. The attack-bonus hook
  // (action.hooks.atkBonus) and the outgoing-damage hook
  // (action.hooks.onDamage) are both declared on the kit's own data
  // (js/data/hadrian.js today), read here generically -- this formula
  // itself names no ally.
  kitAllyBasic(actor, target, action, ctx, hitInfo) {
    const state = ctx.state;
    const ally = actor.ref;
    const enemySlot = target.store;
    const creature = enemySlot.creatureObj;
    const bankedDefKit = COMBAT_UNIFY.U3e
      ? (creature.braceBonusDef || 0) + (creature.guardedStrikeBonusDef || 0) + (creature.sureFoundationBonusDef || 0)
      : 0;
    const sangMitKit = COMBAT_UNIFY.U3f ? calculateEnemyIncomingMultiplier(creature, "enemy", { state, holder: creature, role: "enemy" }) : 1;
    const atkBonusHook = action.hooks && action.hooks.atkBonus;
    const atkBonus = atkBonusHook ? PIPELINE_HOOKS[atkBonusHook]({ state, actor, target, ally, creature, action }) : 0;
    // Bug fix (31 Dec 2026), Bug 22: peekSiegeCorpsAtkCharge, not a flat
    // ally.atk read -- same PEEK/consume split effectivePlayerAtk/
    // peekPlayerAtk (combat.js) use, since this formula (unlike allyPlain)
    // reads ally.atk directly rather than through effectiveAllyAtk
    // (companion.js, which carries the identical peek for the plain path).
    // The actual consume is applyAndReactAllyActor's own call (pipeline.js).
    // Bug fix (2 Jan 2027), Bug 39 follow-up: calculateStatMultiplier
    // wraps the assembled total, the same "stat.atk" statMultiplier pass
    // effectiveAllyAtk's own fix already applies for a plain ally
    // (companion.js) -- War-Chant/Kar'Mhal's Chosen's atkPctBuff entry
    // (tree:karmhals_rite:atk_pct_buff, modifiers.js) is registered for
    // holders ["player","ally"] generically, but a kit-bearing ally's
    // own attack formula never ran ANY assembled atk back through it,
    // so the buff silently never reached Hadrian.
    const atk = calculateStatMultiplier(ally, "ally", "atk", { holder: ally, role: "ally" }, ally.atk + atkBonus + peekSiegeCorpsAtkCharge(ally, "ally"));
    const basicDef = stat(state, target, "def") + bankedDefKit;
    const basicDType = DAMAGE_TYPES_V2 ? resolveDamageType(action, infusedWeaponDamageType(ally, "ally", equipmentWeaponDamageType(ally)), ally.attackType) : null;
    const basicMitigateDef = DAMAGE_TYPES_V2 ? resistingDefenseValue(basicDType, basicDef, creature.magic) : basicDef;
    // Formation spec v0.1 step 3, queued fix (Tyler, after step 6): this
    // formula used to ignore the enemy's own creature.dmgReduction and
    // cover entirely -- allyPlain (above) already applies both via
    // enemyCombinedDmgReductionRatio/coverIncomingMitigation, so Hadrian's
    // basic swing now routes through the exact same incoming-damage path.
    const basicCoverMit = coverIncomingMitigation(action.delivery, "enemy", enemySlot.position, state);
    const basicReduction = enemyCombinedDmgReductionRatio(creature.dmgReduction, basicCoverMit);
    let edmg = Math.max(1, Math.round(mitigate(randInt(Math.round(atk * 0.85), Math.round(atk * 1.15)), basicMitigateDef) * basicReduction * sangMitKit));
    // Bug fix (31 Dec 2026), Bug 22: the generic ally outgoing-damage
    // bucket (allyPlain's own identical call, above) -- missing here meant
    // any gear effect registered on calculateOutgoingMultiplier for
    // holders including "ally" (executioner today) never applied to a
    // kit-bearing ally's basic swing.
    const basicOutgoing = calculateOutgoingMultiplier(ally, "ally", { holder: ally, role: "ally", state, creature, defenderHp: enemySlot.hp, defenderMaxHp: enemySlot.maxHp, isSpell: false, damageType: basicDType });
    edmg = Math.round(edmg * basicOutgoing.total);
    if (DAMAGE_TYPES_V2) edmg = Math.round(edmg * dmgTagMultiplier(creature, basicDType));
    return { edmg, extra: { bankedDefKit } };
  },

  // A kit-bearing ally's named active, direct-damage branch (Crushing
  // Blow/Groundbreaker today) -- useHadrianActive's own direct-damage
  // formula, moved via resolveHadrianActiveDamage (pipeline.js). Every
  // per-ability number (atkMult/defIgnorePct/consumesEmpoweredStrike/
  // splashAtkMult/ascended bonuses) already lives on the ability's own
  // data (js/data/hadrian.js), so this ONE formula is already generic
  // across any kit-bearing ally's named actives, not just Hadrian's.
  kitAllyAbility(actor, target, action, ctx, hitInfo) {
    const state = ctx.state;
    const ally = actor.ref;
    const enemySlot = target.store;
    const creature = enemySlot.creatureObj;
    const bankedDefKit = COMBAT_UNIFY.U3e
      ? (creature.braceBonusDef || 0) + (creature.guardedStrikeBonusDef || 0) + (creature.sureFoundationBonusDef || 0)
      : 0;
    const sangMitKit = COMBAT_UNIFY.U3f ? calculateEnemyIncomingMultiplier(creature, "enemy", { state, holder: creature, role: "enemy" }) : 1;
    const ability = action.ability;
    const atkBonusHook = action.hooks && action.hooks.atkBonus;
    const atkBonus = atkBonusHook ? PIPELINE_HOOKS[atkBonusHook]({ state, actor, target, ally, creature, action }) : 0;
    const atkBonusPct = 1 + (ally.ultimateTurnsLeft > 0 ? ally.ultimateAtkPct : 0);
    const empowered = ability.consumesEmpoweredStrike && ally.empoweredStrikeTurnsLeft > 0;
    const empoweredMult = empowered ? 1 + ally.empoweredStrikePct : 1;
    if (empowered) { ally.empoweredStrikePct = 0; ally.empoweredStrikeTurnsLeft = 0; }
    // Bug fix (31 Dec 2026), Bug 22: same peekSiegeCorpsAtkCharge gap as
    // kitAllyBasic above.
    // Bug fix (2 Jan 2027), Bug 39 follow-up: same calculateStatMultiplier
    // wrap as kitAllyBasic above -- War-Chant/Kar'Mhal's Chosen's
    // atkPctBuff never reached Hadrian's own named actives either.
    const baseAtk = calculateStatMultiplier(ally, "ally", "atk", { holder: ally, role: "ally" }, ally.atk + atkBonus + peekSiegeCorpsAtkCharge(ally, "ally")) * atkBonusPct * empoweredMult;
    const defIgnore = (ability.defIgnorePct || 0) + (action.ascended ? (ability.ascendedDefIgnoreBonus || 0) : 0);
    const splashAtkMult = ability.splashAtkMult != null ? ability.splashAtkMult + (action.ascended ? 0.15 : 0) : 0;
    const abilityDef = (stat(state, target, "def") + bankedDefKit) * (1 - defIgnore);
    const abilityDType = DAMAGE_TYPES_V2 ? resolveDamageType(action, infusedWeaponDamageType(ally, "ally", equipmentWeaponDamageType(ally)), ally.attackType) : null;
    const abilityMitigateDef = DAMAGE_TYPES_V2 ? resistingDefenseValue(abilityDType, abilityDef, creature.magic) : abilityDef;
    // Formation spec v0.1 step 3, queued fix (Tyler, after step 6): same
    // gap as kitAllyBasic above -- Crushing Blow/Groundbreaker's primary
    // hit ignored the enemy's own dmgReduction and cover entirely. Now
    // routed through the same incoming-damage path allyPlain uses.
    const abilityCoverMit = coverIncomingMitigation(action.delivery, "enemy", enemySlot.position, state);
    const abilityReduction = enemyCombinedDmgReductionRatio(creature.dmgReduction, abilityCoverMit);
    let edmg = Math.max(1, Math.round(mitigate(baseAtk * ability.atkMult, abilityMitigateDef) * abilityReduction * sangMitKit));
    // Bug fix (31 Dec 2026), Bug 22: same calculateOutgoingMultiplier gap
    // as kitAllyBasic above.
    const abilityOutgoing = calculateOutgoingMultiplier(ally, "ally", { holder: ally, role: "ally", state, creature, defenderHp: enemySlot.hp, defenderMaxHp: enemySlot.maxHp, isSpell: false, damageType: abilityDType });
    edmg = Math.round(edmg * abilityOutgoing.total);
    if (DAMAGE_TYPES_V2) edmg = Math.round(edmg * dmgTagMultiplier(creature, abilityDType));
    return { edmg, extra: { baseAtk, splashAtkMult, bankedDefKit } };
  },

  // Step 1g-ii §2a: Groundbreaker's splash hit on one OTHER enemy --
  // useHadrianActive's own former inline math (mitigate(baseAtk *
  // splashAtkMult, raw creature.def), via stat() here for the same
  // number since neither bankedDefKit nor sangMitKit ever applied to a
  // splash target -- only the primary). action.baseAtk/action.splashAtkMult
  // are the PRIMARY hit's own already-computed values (kitAllyAbility's
  // `extra`, carried onto this splash action by resolveHadrianActiveDamage)
  // -- no second hit roll, no second atk-bonus/empowered-strike
  // computation, exactly as before.
  kitAllyAbilitySplash(actor, target, action, ctx, hitInfo) {
    const state = ctx.state;
    const ally = actor.ref;
    const enemySlot = target.store;
    const creature = enemySlot.creatureObj;
    const splashDef = stat(state, target, "def");
    const splashDType = DAMAGE_TYPES_V2 ? resolveDamageType(action, infusedWeaponDamageType(ally, "ally", equipmentWeaponDamageType(ally)), ally.attackType) : null;
    const splashMitigateDef = DAMAGE_TYPES_V2 ? resistingDefenseValue(splashDType, splashDef, creature.magic) : splashDef;
    // Tyler, 18 Dec: same gap as kitAllyBasic/kitAllyAbility -- routed
    // through the same incoming-damage path allyPlain uses. delivery
    // here is the triggering (primary) hit's own delivery, carried onto
    // this action by resolveHadrianActiveDamage (pipeline.js).
    const splashCoverMit = coverIncomingMitigation(action.delivery, "enemy", enemySlot.position, state);
    const splashReduction = enemyCombinedDmgReductionRatio(creature.dmgReduction, splashCoverMit);
    let edmg = Math.max(1, Math.round(mitigate(action.baseAtk * action.splashAtkMult, splashMitigateDef) * splashReduction));
    if (DAMAGE_TYPES_V2) edmg = Math.round(edmg * dmgTagMultiplier(creature, splashDType));
    return { edmg, extra: {} };
  },

  // Step 1f-iii §4: Last Bastion's own automatic-retaliation formula --
  // today's exact math (atk * (retaliatePct + veteranPct), mitigate, no
  // crit/random band unlike kitAllyBasic/kitAllyAbility's own rolls),
  // moved verbatim out of companion.js's maybeCompanionRetaliate. The
  // atkBonus hook (action.hooks.atkBonus) is the same hadrianFlatAtkBonus
  // hook kitAllyBasic/kitAllyAbility already read, declared on the same
  // kit.action.hooks data -- a retaliation reuses it, not a second copy.
  allyRetaliate(actor, target, action, ctx, hitInfo) {
    const state = ctx.state;
    const ally = actor.ref;
    const enemySlot = target.store;
    const creature = enemySlot.creatureObj;
    const atkBonusHook = action.hooks && action.hooks.atkBonus;
    const atkBonus = atkBonusHook ? PIPELINE_HOOKS[atkBonusHook]({ state, actor, target, ally, creature, action }) : 0;
    // Bug fix (2 Jan 2027), Bug 39 follow-up: same calculateStatMultiplier
    // wrap as kitAllyBasic/kitAllyAbility above -- War-Chant/Kar'Mhal's
    // Chosen's atkPctBuff never reached an ally's automatic retaliation
    // either.
    const atk = calculateStatMultiplier(ally, "ally", "atk", { holder: ally, role: "ally" }, ally.atk + atkBonus);
    // Tyler, 18 Dec: same gap as kitAllyBasic/kitAllyAbility -- routed
    // through the same incoming-damage path allyPlain uses. delivery is
    // always "melee" here (set by resolveCompanionRetaliation, pipeline.js) --
    // a retaliation strike, never a ranged/spell counter.
    const retaliateCoverMit = coverIncomingMitigation(action.delivery, "enemy", enemySlot.position, state);
    const retaliateReduction = enemyCombinedDmgReductionRatio(creature.dmgReduction, retaliateCoverMit);
    const edmg = Math.max(1, Math.round(mitigate(atk * (ally.retaliatePct + action.veteranPct), creature.def) * retaliateReduction));
    return { edmg, extra: {} };
  },

  // Step 1f-iii §4: Riposte, generalized for an ally wearer -- a free
  // 0.5x follow-up on a miss. Today's exact math (the same randInt band
  // around 85%-115% of atk as allyPlain's own basic swing, times 0.5),
  // moved verbatim out of combat.js's riposteCounterByAllyOnEnemy.
  riposteCounterAlly(actor, target, action, ctx, hitInfo) {
    const state = ctx.state;
    const ally = actor.ref;
    const enemySlot = target.store;
    const creature = enemySlot.creatureObj;
    // Tyler, 18 Dec: same gap as kitAllyBasic/kitAllyAbility -- routed
    // through the same incoming-damage path allyPlain uses. delivery is
    // always "melee" here (set by resolveRiposteCounterByAllyOnEnemy,
    // pipeline.js) -- a riposte counter, never a ranged/spell one.
    const riposteCoverMit = coverIncomingMitigation(action.delivery, "enemy", enemySlot.position, state);
    const riposteReduction = enemyCombinedDmgReductionRatio(creature.dmgReduction, riposteCoverMit);
    // Bug fix (2 Jan 2027), Bug 39 follow-up: same calculateStatMultiplier
    // wrap as kitAllyBasic/kitAllyAbility/allyRetaliate above -- War-Chant/
    // Kar'Mhal's Chosen's atkPctBuff never reached a companion's riposte
    // counter either.
    const riposteAtk = calculateStatMultiplier(ally, "ally", "atk", { holder: ally, role: "ally" }, ally.atk);
    const edmg = Math.max(1, Math.round(mitigate(randInt(Math.max(1, Math.round(riposteAtk * 0.85)), Math.round(riposteAtk * 1.15)), creature.def) * 0.5 * riposteReduction));
    return { edmg, extra: {} };
  },

  // Step 1f-ii: the enemy-actor damage formula -- shared by EVERY enemy
  // active ability AND the basic attack (abilityCtx null), the same "one
  // formula, read generically off declared fields, never by ability
  // identity" shape as playerCore above. Moved verbatim out of
  // calculateDamage's own enemy branch (js/engine/pipeline.js) -- today's
  // math only, no new math, same order of every Math.round call. Returns
  // the full { shortCircuit: false, edmg, kind, elName? } shape directly
  // (unlike allyPlain/kitAllyBasic/kitAllyAbility's own {edmg, extra}),
  // since calculateDamage's enemy branch now just returns this call's
  // result as-is, with nothing left to wrap.
  //
  // Mirror Soul's own shortCircuit reflection check stays in
  // calculateDamage, immediately BEFORE this formula is ever called (see
  // that function's own comment) -- step 1f-iii (handoff §4) turns it
  // into a real reaction through step 5; step 1f-ii does not touch it.
  // By the time this formula runs, it's already been ruled out for this
  // hit (not equipped, already used this fight, or the target isn't the
  // player), so the magic branch below never needs to re-check it.
  enemyCore(actor, target, action, ctx, hitInfo) {
    const state = ctx.state;
    const combat = state.combat;
    const creature = actor.ref.creatureObj;
    const { atkSpread, extraDef, abilityCtx, basicFirstBonus } = action;
    const bonusDef = extraDef || 0;
    // R3 (29 Nov, "every point applies only the remaining room"): one
    // shared tracker for this ENTIRE hit's outgoing + ability-phase-
    // incoming dispatch -- every calculateOutgoingMultiplier/
    // calculateLateOutgoingMultiplier/calculateAbilityIncomingMultiplier/
    // calculateDefenseIgnoreMultiplier call below threads this same
    // object in. Only one of the ally-target/player-target branches
    // below ever runs per call, so there's no cross-branch leak risk in
    // declaring it once, unconditionally, here. Bridged onward to
    // calculateIncomingDamage's own LATER dispatch (mitigateAndApplyHitOnPlayer,
    // a different function with no `action` parameter) via a transient
    // `state.combat._bucketTotals`, set right before this function
    // returns its final edmg -- see that function's own comment.
    const bucketTotals = {};
    // Formation spec v0.1 step 3 (18 Dec), §1.4/§1.5: this attack's own
    // resolved delivery and the ATTACKING enemy's own position -- shared
    // by both branches below (cover mitigation on the DEFENDER keys off
    // `delivery`; the back-row melee penalty keys off the enemy's own
    // `enemyPosition`, same condition either way, see
    // backRowMeleeOutgoingMultiplier's own header, engine/formation.js).
    const delivery = action.delivery || "melee";
    const enemyPosition = actor.store.position;
    const enemyBackRowMult = backRowMeleeOutgoingMultiplier(delivery, "enemy", enemyPosition, state);

    if (target.kind === "ally") {
      const ally = target.ref;
      // Brace/Guarded Strike, generalized: the ally's own banked bonus
      // against its next incoming hit, consumed here (read then zeroed)
      // -- same side-effecting-at-the-usage-site shape as the enemy-def
      // banked bonuses elsewhere in this formula, never folded into
      // stat() itself (the stat()-purity rule, js/engine/combatant.js's
      // header).
      // Bug fix (31 Dec 2026), Bug 22: legion6BonusDef joins the sum --
      // set:Legion:6's own grant (modifiers.js) already writes this same
      // flat field on an ally holder (R1, 27 Nov widened its `holders` to
      // include "ally"), but this read -- the ONLY place an ally's banked
      // retaliation-Defense is ever consumed -- never included it, so
      // Legion 6pc's Disciplined Formation bonus was banked for a
      // companion and then silently discarded every time.
      const bankedDef = (ally.braceBonusDef || 0) + (ally.guardedStrikeBonusDef || 0) + (ally.legion6BonusDef || 0);
      ally.braceBonusDef = 0;
      ally.guardedStrikeBonusDef = 0;
      ally.legion6BonusDef = 0;
      // Amendment 1 gap close (19 Nov): the attacking enemy's own
      // defenseIgnore bucket, dispatched the same way the player's own
      // effDef computation is. No entry's holders include "enemy" today,
      // so .total is always 1, a no-op multiply.
      const enemyDefIgnore = calculateDefenseIgnoreMultiplier(creature, "enemy", { holder: creature, role: "enemy", creature: ally, isSpell: false, bucketTotals }).total;
      const effectiveDef = (stat(state, target, "def") + bankedDef) * enemyDefIgnore;

      // U1 (off by default): an enemy mage's hit on an ally uses the
      // same element/magic formula the player branch below does,
      // instead of always falling through to the flat physical formula
      // -- see COMBAT_UNIFY's own header comment for the matchup-
      // multiplier caveat and why Mirror Soul is deliberately excluded.
      if (COMBAT_UNIFY.U1 && creature.element) {
        const matchup = 1.0;
        const base = randInt(creature.magic - 2, creature.magic + 2);
        const coldBonus = creature.element === "water" && hasColdproof(ally) ? 2 : 0;
        const def = effectiveDef + coldBonus;
        // Bug 60: resolveDamageType fell through to "blunt" for this bare
        // hit; resolved directly off this branch's own gated element
        // instead. Ward check below is ungated like Elemental Ward's own
        // entry (flagged to Tyler: same gap on the player branch, OOS here).
        const dType = DAMAGE_TYPES_V2 ? elementKeyToDamageType(creature.element) : null;
        const mitigateDef = DAMAGE_TYPES_V2 ? resistingDefenseValue(dType, def, ally.magic) : def;
        const allyIncomingDamageType = elementKeyToDamageType(creature.element);
        const enemyOutgoingMagic = calculateOutgoingMultiplier(creature, "enemy", { holder: creature, role: "enemy", creature: ally, defenderHp: ally.health, defenderMaxHp: ally.maxHealth, isSpell: true, bucketTotals });
        let edmg = Math.max(1, Math.round(mitigate(Math.max(1, base), mitigateDef) * matchup * enemyOutgoingMagic.total));
        if (DAMAGE_TYPES_V2) edmg = Math.round(edmg * dmgTagMultiplier(ally, dType));
        // 2d close-out (19 Nov): dispatched via the registry's own
        // effect:dra_e07_unquenched_focus entry, which reproduces
        // today's exact COMBAT_UNIFY.U2 asymmetry (unconditional for the
        // player-target branch, U2-gated here) inside its own `when`.
        edmg = calculateLateOutgoingMultiplier(creature, "enemy", { holder: creature, role: "enemy", targetRole: "ally", kind: "magic", edmg, bucketTotals }, "enemyWearerMagic").edmg;
        // 2d, increment 3c (19 Nov): Spell Ward/Storm Barrier/Stonewarden
        // 6pc, dispatched via the registry's ability-phase entries
        // (calculateAbilityIncomingMultiplier, js/data/modifiers.js) --
        // same three effects, same order, byte-identical (this whole
        // branch is COMBAT_UNIFY.U1-gated, off by default, so unexercised
        // by the baseline either way). Adaptive Ward (2e §3 follow-up,
        // 20 Nov) shares this same dispatch now too (order 1, before
        // Spell Ward's 5) -- `creature` is passed so its own behavior
        // can read the attacking enemy's element.
        edmg = calculateAbilityIncomingMultiplier(ally, "ally", { state, holder: ally, role: "ally", kind: "magic", edmg, creature, bucketTotals }).edmg;
        // Formation spec v0.1 step 3 (18 Dec), §1.4/§1.5: the attacking
        // enemy's own back-row melee penalty (a no-op here in practice --
        // this whole branch is magic/spell delivery by construction,
        // COMBAT_UNIFY.U1-gated off by default -- kept for correctness,
        // not because it's reachable today), then the ally defender's own
        // cover mitigation, routed through the SAME calculateIncomingDamage
        // combinator the player/enemy defender already share (this ally-
        // target path never dispatched calculateDamage.incoming at all
        // before this — see enemyCombinedDmgReductionRatio's own header,
        // combat.js, for the player-target sibling's own different,
        // inline shape).
        edmg = Math.round(edmg * enemyBackRowMult);
        // No Math.max(1, ...) floor here -- this branch never had one
        // (edmg can be legitimately 0, e.g. creature.atk === 0's
        // intentionally-harmless case elsewhere in this formula); cover's
        // own reduction only ever shrinks edmg toward 0, never past it.
        edmg = calculateIncomingDamage(ally, "ally", { state, holder: ally, role: "ally", kind: "magic", edmg, bucketTotals, damageType: allyIncomingDamageType }, coverIncomingMitigation(delivery, "player", ally.position, state)).edmg;
        return { shortCircuit: false, edmg, kind: "magic", elName: ELEMENTS[creature.element].name.toLowerCase() };
      }

      const rawAtk = effectiveEnemyAtk(state, creature);
      // Damage Types v2 (off by default): same mechanism as the magic
      // branch above, applied to the flat/ability-driven path too — an
      // enemy active with no `.element` at all can still deal a non-
      // Physical damageType once content (§5) declares one, so this
      // isn't conditioned on creature.element.
      const flatDType = DAMAGE_TYPES_V2 ? resolveDamageType(action, equipmentWeaponDamageType(creature), creature.attackType, creature.elementType) : null;
      const flatMitigateDef = DAMAGE_TYPES_V2 ? resistingDefenseValue(flatDType, effectiveDef, ally.magic) : effectiveDef;
      // Bug fix (2 Jan 2027), Bug 60: same damageType thread as the magic
      // sub-branch's own allyIncomingDamageType just above -- "physical"
      // is this branch's own V1 fallback, mirroring incomingDamageType's
      // identical non-magic-kind fallback on the player-target side
      // (pipeline.js).
      const flatAllyIncomingDamageType = DAMAGE_TYPES_V2 ? flatDType : "physical";
      let edmg = abilityCtx
        ? (abilityCtx.dmgMult > 0 ? Math.max(1, Math.round(mitigate(abilityPower(rawAtk, abilityCtx.dmgMult), flatMitigateDef))) : 0)
        : (creature.atk !== 0 ? Math.max(1, Math.round(mitigate(randInt(Math.max(1, rawAtk - 1), rawAtk + 1), flatMitigateDef) * (basicFirstBonus ? basicFirstBonus.dmgMultBonus : 1))) : 0);
      if (!abilityCtx) edmg = applyOpeningReachForActor(creature, edmg, "enemy");
      const enemyOutgoingFlat = calculateOutgoingMultiplier(creature, "enemy", { holder: creature, role: "enemy", creature: ally, defenderHp: ally.health, defenderMaxHp: ally.maxHealth, isSpell: false, bucketTotals });
      edmg = Math.round(edmg * enemyOutgoingFlat.total);
      if (DAMAGE_TYPES_V2) edmg = Math.round(edmg * dmgTagMultiplier(ally, flatDType));
      if (hitInfo.bankedPrepDmgMultBonus > 0) edmg = Math.round(edmg * hitInfo.bankedPrepDmgMultBonus);
      // 2d close-out (19 Nov): dra_e01/dra_e04, dispatched via the
      // registry (group "enemyWearer1") -- see calculateLateOutgoingMultiplier's
      // own header on why the chain splits into two groups.
      edmg = calculateLateOutgoingMultiplier(creature, "enemy", { holder: creature, role: "enemy", kind: "flat", edmg, bucketTotals }, "enemyWearer1").edmg;
      // Executioner's Seal/Tyrant's Edge: checked against the ALLY's own
      // HP% here (the actual target of this hit), not the player's.
      // dra_e06/dra_e09/Tyrant's Edge, dispatched via the registry
      // (group "enemyWearer2") -- defenderHp/defenderMaxHp carry the
      // ally's own HP%, matching the comment above exactly.
      edmg = calculateLateOutgoingMultiplier(creature, "enemy", { holder: creature, role: "enemy", kind: "flat", edmg, defenderHp: ally.health, defenderMaxHp: ally.maxHealth, bucketTotals }, "enemyWearer2").edmg;
      // U3b (off by default): Flowing Discipline's banked +10% on an
      // ally target too, same bank/consume shape as the player branch's
      // own. Phase 3 3c: reads/clears via flowingDisciplineConsume
      // (modifiers.js), which now owns the state (was the flat
      // creature.flowingDisciplinePending/flowingDisciplineTurnsLeft).
      if (COMBAT_UNIFY.U3b && edmg > 0 && hasSetTier(creature, "First Sword's Regalia", 6) && flowingDisciplineConsume(creature)) {
        edmg = Math.round(edmg * 1.10);
      }
      // M1/M3 close-out (1 Dec): Winter's Verdict, dispatched via the
      // registry now (group "wintersVerdict") -- see modifiers.js's own
      // set:First Sword's Regalia:8/wintersVerdictRatio. Reads the
      // ALLY's own Chilled status (ally.statuses) rather than the
      // player's combat.player.playerStatuses, via ctx.chillStatuses;
      // targetKind: "ally" carries the COMBAT_UNIFY.U3c gate (off by
      // default), matching this branch's own pre-existing asymmetry.
      edmg = calculateLateOutgoingMultiplier(creature, "enemy", { holder: creature, role: "enemy", edmg, chillStatuses: ally.statuses, targetKind: "ally", bucketTotals }, "wintersVerdict").edmg;
      // 2e §3 follow-up (20 Nov): Decisive Impact, dispatched via the
      // registry (group "decisiveImpact") -- AFTER enemyWearer1/
      // enemyWearer2/Flowing Discipline/Winter's Verdict in this branch,
      // not interleaved with enemyWearer1/enemyWearer2 the way it is in
      // the player-target branch below. targetRole: "ally" since this
      // IS the ally-target branch.
      edmg = calculateLateOutgoingMultiplier(creature, "enemy", { holder: creature, role: "enemy", targetRole: "ally", edmg, bucketTotals }, "decisiveImpact").edmg;
      // Toxic Preparation, dispatched via the registry (group
      // "toxicPreparation") -- U3d's own gate (off by default) now
      // lives in the entry's own `when`, reading `ctx.targetRole`.
      // U3d (off by default): Toxic Preparation reads the ALLY's own
      // Sanguivorum-poison status (ally.statuses["sang_iag_poison"])
      // rather than the player's combat.player.playerStatuses["sang_iag_poison"].
      edmg = calculateLateOutgoingMultiplier(creature, "enemy", { holder: creature, role: "enemy", targetRole: "ally", edmg, targetPoisoned: !!(ally.statuses && ally.statuses["sang_iag_poison"]), bucketTotals }, "toxicPreparation").edmg;
      // Stonewarden 6pc's first-hit-taken reduction has no switch yet --
      // tools/combat_asymmetry_register.md flags it needs-Tyler (is it
      // kind A or kind B?) rather than guessing a U3 slot for it here.
      // Formation spec v0.1 step 3 (18 Dec), §1.4/§1.5: see the magic
      // sub-branch's own identical pair of lines, just above, for the
      // full reasoning -- this is the branch that's actually reachable
      // today (every enemy's delivery defaults to melee).
      edmg = Math.round(edmg * enemyBackRowMult);
      // No Math.max(1, ...) floor here either -- see the magic sub-
      // branch's own identical note, just above.
      edmg = calculateIncomingDamage(ally, "ally", { state, holder: ally, role: "ally", kind: "flat", edmg, bucketTotals, damageType: flatAllyIncomingDamageType }, coverIncomingMitigation(delivery, "player", ally.position, state)).edmg;
      return { shortCircuit: false, edmg, kind: "ally" };
    }

    if (creature.element) {
      // Damage Types v2 (step 2d, off by default): tags replace the old
      // element-vs-element matchup cycle (T2/T4's own wording) -- the
      // player's own resist/weak tag (from attunement, once V2 is on)
      // and the enemy's own dmgTags (once content tags one) now do this
      // job via dmgTagMultiplier below, so the cycle's multiplier is
      // forced neutral here instead of double-counting the interaction.
      const matchup = DAMAGE_TYPES_V2 ? 1 : elementMultiplier(null, creature.element, state.flags.isMage ? state.primaryElement : null);
      const base = randInt(creature.magic - 2, creature.magic + 2);
      const coldBonus = creature.element === "water" && hasColdproof(state) ? 2 : 0;
      // Amendment 1 gap close (19 Nov): the attacking enemy's own
      // defenseIgnore bucket (no-op today, same reasoning as the
      // ally-target branch above).
      const enemyDefIgnoreMagic = calculateDefenseIgnoreMultiplier(creature, "enemy", { holder: creature, role: "enemy", creature: state, isSpell: true, bucketTotals }).total;
      const def = (effectivePlayerDef(state) + bonusDef + coldBonus) * enemyDefIgnoreMagic;
      // Bug fix (2 Jan 2027), Bug 60 follow-up: same resolveDamageType-
      // falls-through-to-"blunt" gap the ally-target magic branch's own
      // dType had (above) -- resolved directly off this branch's own
      // gated element instead, same fix.
      const dType = DAMAGE_TYPES_V2 ? elementKeyToDamageType(creature.element) : null;
      const mitigateDef = DAMAGE_TYPES_V2 ? resistingDefenseValue(dType, def, state.magic) : def;
      const enemyOutgoingMagicVsPlayer = calculateOutgoingMultiplier(creature, "enemy", { holder: creature, role: "enemy", creature: state, defenderHp: state.health, defenderMaxHp: state.maxHealth, isSpell: true, bucketTotals });
      let edmg = Math.max(1, Math.round(mitigate(Math.max(1, base), mitigateDef) * matchup * enemyOutgoingMagicVsPlayer.total));
      if (DAMAGE_TYPES_V2) edmg = Math.round(edmg * dmgTagMultiplier(state, dType));
      // 2d close-out (19 Nov): dispatched via the registry's own
      // effect:dra_e07_unquenched_focus entry (group "enemyWearerMagic")
      // -- unconditional for this player-target branch, matching its
      // own `when` exactly (role === "player").
      edmg = calculateLateOutgoingMultiplier(creature, "enemy", { holder: creature, role: "enemy", targetRole: "player", kind: "magic", edmg, bucketTotals }, "enemyWearerMagic").edmg;
      // 2d, increment 3c (19 Nov): Spell Ward/Storm Barrier/Stonewarden
      // 6pc, dispatched via the registry's ability-phase entries
      // (calculateAbilityIncomingMultiplier, js/data/modifiers.js) --
      // same three effects, same order, byte-identical. Adaptive Ward
      // (2e §3 follow-up, 20 Nov) shares this same dispatch now too
      // (order 1, before Spell Ward's 5) -- `creature` is passed so its
      // own behavior can read the attacking enemy's element.
      const swMult = spellWardMultiplier(state, "player");
      edmg = calculateAbilityIncomingMultiplier(state, "player", { state, holder: state, role: "player", kind: "magic", edmg, creature, bucketTotals }).edmg;
      // Phase 2 Amendment 1 regression fix (18 Nov, caught by widening
      // the parity-fixture comparison instead of omitting these fields):
      // this write used to target the old flat combat.player.
      // riverWardenMagicBonus field. Amendment 1 moved that field's
      // READ site (combat.js's magic-total calc) onto the registry's
      // modifierStateFor('set:River Warden:6').stacks, but missed this
      // SECOND grant site -- River Warden 6pc stacks on EITHER an
      // elemental evasion (rollToHit's own dispatch) OR a Spell-Ward-
      // mitigated elemental hit landing (here), two independent
      // triggers for the same stack, confirmed present in the pre-
      // Amendment-1 code. Kept as its own inline check (not folded into
      // spellWardRatio's own behavior, 2d increment 3c) since it's a
      // side effect the ratio-returning registry entry doesn't carry --
      // same condition and clamp as always, swMult read BEFORE the
      // dispatch above so it reflects whether Spell Ward was actually
      // active on this hit, not anything the dispatch itself changed.
      if (swMult < 1 && hasSetTier(state, "River Warden", 6)) {
        const st = modifierStateFor(state, "player", "set:River Warden:6", MODIFIERS["set:River Warden:6"]);
        st.stacks = Math.min(8, st.stacks + 2);
      }
      // Formation spec v0.1 step 3 (18 Dec), §1.5: the attacking enemy's
      // own back-row melee penalty (a no-op in practice — this is the
      // element/magic branch, never melee delivery — kept for
      // correctness). The player-defender's own cover mitigation is
      // dispatched later, in mitigateAndApplyHitOnPlayer (combat.js),
      // via this action's own `delivery` field -- not here.
      edmg = Math.round(edmg * enemyBackRowMult);
      return { shortCircuit: false, edmg, kind: "magic", elName: ELEMENTS[creature.element].name.toLowerCase() };
    }

    const atk = effectiveEnemyAtk(state, creature);
    // Amendment 1 gap close (19 Nov): the attacking enemy's own
    // defenseIgnore bucket (no-op today, same reasoning as the
    // ally-target branch above).
    const enemyDefIgnoreFlat = calculateDefenseIgnoreMultiplier(creature, "enemy", { holder: creature, role: "enemy", creature: state, isSpell: false, bucketTotals }).total;
    const playerDef = (effectivePlayerDef(state) + bonusDef) * enemyDefIgnoreFlat;
    // Damage Types v2 (off by default) — see the ally-target flat
    // branch's own comment, above, for the full reasoning.
    const flatDType = DAMAGE_TYPES_V2 ? resolveDamageType(action, equipmentWeaponDamageType(creature), creature.attackType, creature.elementType) : null;
    const flatMitigateDef = DAMAGE_TYPES_V2 ? resistingDefenseValue(flatDType, playerDef, state.magic) : playerDef;
    let edmg = abilityCtx
      ? (abilityCtx.dmgMult > 0 ? Math.max(1, Math.round(mitigate(abilityPower(atk, abilityCtx.dmgMult), flatMitigateDef))) : 0)
      : (creature.atk !== 0 ? Math.max(1, Math.round(mitigate(randInt(Math.max(1, atk - 1), atk + (atkSpread || 2)), flatMitigateDef) * (basicFirstBonus ? basicFirstBonus.dmgMultBonus : 1))) : 0);
    if (!abilityCtx) edmg = applyOpeningReachForActor(creature, edmg, "enemy");
    const enemyOutgoingFlatVsPlayer = calculateOutgoingMultiplier(creature, "enemy", { holder: creature, role: "enemy", creature: state, defenderHp: state.health, defenderMaxHp: state.maxHealth, isSpell: false, bucketTotals });
    edmg = Math.round(edmg * enemyOutgoingFlatVsPlayer.total);
    if (DAMAGE_TYPES_V2) edmg = Math.round(edmg * dmgTagMultiplier(state, flatDType));
    if (hitInfo.bankedPrepDmgMultBonus > 0) edmg = Math.round(edmg * hitInfo.bankedPrepDmgMultBonus);
    // 2d close-out (19 Nov): dra_e01/dra_e04 (group "enemyWearer1"),
    // dispatched via the registry BEFORE Decisive Impact (still inline,
    // untouched, unrelated to this migration) -- see
    // calculateLateOutgoingMultiplier's own header on why the chain
    // splits into two groups around it.
    edmg = calculateLateOutgoingMultiplier(creature, "enemy", { holder: creature, role: "enemy", kind: "flat", edmg, bucketTotals }, "enemyWearer1").edmg;
    // 2e §3 follow-up (20 Nov): Decisive Impact, dispatched via the
    // registry (group "decisiveImpact") -- interleaved here, between
    // enemyWearer1 and enemyWearer2, exactly where the inline check
    // used to sit. targetRole: "player" since this IS the player-
    // target branch.
    edmg = calculateLateOutgoingMultiplier(creature, "enemy", { holder: creature, role: "enemy", targetRole: "player", edmg, bucketTotals }, "decisiveImpact").edmg;
    // dra_e06/dra_e09/Tyrant's Edge (group "enemyWearer2"), dispatched
    // via the registry AFTER Decisive Impact, same reasoning.
    edmg = calculateLateOutgoingMultiplier(creature, "enemy", { holder: creature, role: "enemy", kind: "flat", edmg, defenderHp: state.health, defenderMaxHp: state.maxHealth, bucketTotals }, "enemyWearer2").edmg;
    // Phase 3 3c: reads/clears via flowingDisciplineConsume (modifiers.js)
    // -- see the ally-target sibling's own note above.
    if (edmg > 0 && hasSetTier(creature, "First Sword's Regalia", 6) && flowingDisciplineConsume(creature)) {
      edmg = Math.round(edmg * 1.10);
    }
    // M1/M3 close-out (1 Dec): Winter's Verdict, dispatched via the
    // registry now (group "wintersVerdict") -- see the ally-target
    // branch's own note above. targetKind: "player" -- unconditional
    // here, matching today's own pre-existing asymmetry.
    edmg = calculateLateOutgoingMultiplier(creature, "enemy", { holder: creature, role: "enemy", edmg, chillStatuses: combat.player.playerStatuses, targetKind: "player", bucketTotals }, "wintersVerdict").edmg;
    // 2d, increment 3c (19 Nov): Stonewarden 6pc only -- Spell Ward/Storm
    // Barrier's own `when: ctx.kind === "magic"` gate means they never
    // fire here (kind: "physical"), matching today's exact scope (this
    // branch never had them).
    edmg = calculateAbilityIncomingMultiplier(state, "player", { state, holder: state, role: "player", kind: "physical", edmg, bucketTotals }).edmg;
    // Toxic Preparation, dispatched via the registry (group
    // "toxicPreparation") -- unconditional here (ctx.targetRole ===
    // "player"), matching today's exact lack of a COMBAT_UNIFY gate in
    // this branch.
    edmg = calculateLateOutgoingMultiplier(creature, "enemy", { holder: creature, role: "enemy", targetRole: "player", edmg, targetPoisoned: !!(combat.player.playerStatuses && combat.player.playerStatuses["sang_iag_poison"]), bucketTotals }, "toxicPreparation").edmg;
    // R3 (29 Nov): bridges this hit's own bucketTotals to
    // calculateIncomingDamage's own LATER dispatch, inside
    // mitigateAndApplyHitOnPlayer (combat.js) -- a different function
    // with no `action`/other shared object reaching it, hence the
    // transient `state.combat` field rather than a new parameter
    // threaded through every caller of either function. Consumed (and
    // deleted) at that function's own top -- see its own comment.
    if (COMBAT_UNIFY.R3) state.combat._bucketTotals = bucketTotals;
    // Formation spec v0.1 step 3 (18 Dec), §1.5: the attacking enemy's
    // own back-row melee penalty -- see the magic sub-branch's own
    // identical line, above, for why the player-defender's own cover
    // mitigation isn't dispatched here (mitigateAndApplyHitOnPlayer owns
    // that, via this action's `delivery`).
    edmg = Math.round(edmg * enemyBackRowMult);
    return { shortCircuit: false, edmg, kind: "physical" };
  },

  // Step 1f-iii §4: Riposte, generalized for an enemy wearer -- a free
  // 0.5x follow-up on a miss by the player. Deliberately NOT enemyCore:
  // riposteCounterOnPlayerLegacy's own math never applied Opening Reach
  // or any of enemyCore's wearer-effect chain (ice_forged_edge,
  // unbroken_grip, executioners_seal, ...) -- today's exact math, moved
  // verbatim, nothing added.
  riposteCounterEnemy(actor, target, action, ctx, hitInfo) {
    const state = ctx.state;
    const creature = actor.ref.creatureObj;
    const atk = effectiveEnemyAtk(state, creature);
    const playerDef = effectivePlayerDef(state);
    // Damage Types v2 (off by default): a riposte is always a flat
    // physical counter (no spell branch), so only the target's tag
    // multiplier applies here -- the resisting-stat step is a no-op for
    // Physical-family damage regardless.
    const dType = DAMAGE_TYPES_V2 ? resolveDamageType(action, equipmentWeaponDamageType(creature), creature.attackType, creature.elementType) : null;
    let edmg = Math.max(1, Math.round(mitigate(randInt(Math.max(1, atk - 1), atk + 2), playerDef) * 0.5));
    if (DAMAGE_TYPES_V2) edmg = Math.round(edmg * dmgTagMultiplier(state, dType));
    return { shortCircuit: false, edmg, kind: "physical" };
  },

  // Arena Riposte (step 1f-iii §4): the same shape as riposteCounterEnemy
  // just above, but with the ability's OWN declared multiplier
  // (ability.mult, default 0.8) in place of the flat 0.5x -- moved
  // verbatim out of combat.js's arenaRiposteCounterOnPlayer.
  arenaRiposteEnemy(actor, target, action, ctx, hitInfo) {
    const state = ctx.state;
    const creature = actor.ref.creatureObj;
    const atk = effectiveEnemyAtk(state, creature);
    const playerDef = effectivePlayerDef(state);
    const dType = DAMAGE_TYPES_V2 ? resolveDamageType(action, equipmentWeaponDamageType(creature), creature.attackType, creature.elementType) : null;
    let edmg = Math.max(1, Math.round(mitigate(randInt(Math.max(1, atk - 1), atk + 2), playerDef) * (action.mult || 0.8)));
    if (DAMAGE_TYPES_V2) edmg = Math.round(edmg * dmgTagMultiplier(state, dType));
    return { shortCircuit: false, edmg, kind: "physical" };
  },

  // Step 1f-iii §4: Riposte, generalized for an enemy wearer whose own
  // retaliation an ALLY's attack just missed -- the ally-target twin of
  // riposteCounterEnemy above (same flat 0.5x, no Opening Reach, no
  // wearer-effect chain), moved verbatim out of combat.js's
  // riposteCounterByEnemyOnAlly. effectiveAllyDef, not effectivePlayerDef
  // -- this hits an ally, not the player.
  riposteCounterEnemyOnAlly(actor, target, action, ctx, hitInfo) {
    const state = ctx.state;
    const creature = actor.ref.creatureObj;
    const ally = target.ref;
    const atk = effectiveEnemyAtk(state, creature);
    const effectiveDef = effectiveAllyDef(ally);
    const dType = DAMAGE_TYPES_V2 ? resolveDamageType(action, equipmentWeaponDamageType(creature), creature.attackType, creature.elementType) : null;
    let edmg = Math.max(1, Math.round(mitigate(randInt(Math.max(1, atk - 1), atk + 2), effectiveDef) * 0.5));
    if (DAMAGE_TYPES_V2) edmg = Math.round(edmg * dmgTagMultiplier(ally, dType));
    return { shortCircuit: false, edmg, kind: "physical" };
  },

  // Step 1f-iv §5: every DOT tick's own "final number" adjustment, moved
  // verbatim out of beginTurn/tickAllyStatuses/tickPlayerStatuses. Each
  // formula reads action.rawDmg -- the amount the caller already computed
  // from the tick's own fields (burn/bleed's dmgPerTurn, a status's
  // maxHealth * pctMaxHp * stacks) -- and applies exactly the one
  // reduction/multiplier the original inline code applied at this same
  // point, nothing more. The caller still owns everything else: whether
  // this tick even runs (turnsLeft > 0), decrementing turnsLeft/deleting
  // an expired status, and the per-kind "skip entirely if the final
  // number is <= 0" gate (enemy ticks never had that gate; player/ally
  // ticks did, checked AFTER their own reduction below -- so the gate
  // moved to read dmgInfo.edmg, post-formula, not the pre-formula raw
  // value, to match exactly).
  tickBurnEnemy(actor, target, action, ctx, hitInfo) {
    const creature = target.ref.creatureObj;
    // 2d, increment 3d (19 Nov): dispatched via the registry's new
    // statusTick.incoming hook (calculateStatusTickMultiplier,
    // js/data/modifiers.js) -- same single enemy-holder entry, same
    // conditional rounding (only rounds when the multiplier actually
    // reduced something, matching today's exact ternary).
    const ashMult = calculateStatusTickMultiplier(creature, "enemy", { holder: creature, role: "enemy" });
    let edmg = ashMult < 1 ? Math.round(action.rawDmg * ashMult) : action.rawDmg;
    // Damage Types v2 (off by default): a DOT tick's own damage type
    // (here, always Fire) against the target's own tag — no resisting-
    // stat step, same as every other tick (ticks were never mitigated by
    // Defense/Magic to begin with, see this table's own header).
    if (DAMAGE_TYPES_V2) edmg = Math.round(edmg * dmgTagMultiplier(creature, "fire"));
    return { shortCircuit: false, edmg, kind: "fire" };
  },
  tickBleedEnemy(actor, target, action, ctx, hitInfo) {
    const creature = target.ref.creatureObj;
    let edmg = action.rawDmg;
    if (DAMAGE_TYPES_V2) edmg = Math.round(edmg * dmgTagMultiplier(creature, "slashing"));
    return { shortCircuit: false, edmg, kind: "bleed" };
  },
  // Enemy status system, spec v0.2, step 1: the generic enemy-side DoT
  // tick for anything beyond burning/bleed above (which keep their own
  // named formulas so Ashward's own hook stays keyed correctly) -- same
  // one-formula-per-side shape as tickStatusPlayer/tickStatusAlly. Not
  // reachable yet: no ability applies a bag DoT other than burning/bleed
  // until a future tree status does.
  tickStatusEnemy(actor, target, action, ctx, hitInfo) {
    const creature = target.ref.creatureObj;
    let edmg = action.rawDmg;
    if (DAMAGE_TYPES_V2) {
      const dType = resolveStatusDamageType(action.key, STATUS_EFFECTS[action.key]);
      edmg = Math.round(edmg * dmgTagMultiplier(creature, dType));
    }
    return { shortCircuit: false, edmg, kind: "physical" };
  },
  // Heatproof (halves Burning specifically) is the player-side status
  // tick's only final-number adjustment, moved verbatim out of
  // tickPlayerStatuses. `kind` is a flat placeholder, not a damage type
  // (same convention tickStatusAlly's own sibling below already uses) --
  // playerLastHitType is re-derived independently, from resolveStatusDamageType,
  // at the call site (pipeline.js), not read off this return value.
  // Engine gap #3 cleanup (Tyler, 12 Dec): this used to return the
  // old-roster statusDamageType(action.key) here instead, which nothing
  // has read since that re-derivation shipped; that function is deleted
  // along with its last call site.
  tickStatusPlayer(actor, target, action, ctx, hitInfo) {
    const state = ctx.state;
    let edmg = action.rawDmg;
    if (action.key === "burning" && hasEffect(state, "heatproof")) edmg = Math.floor(edmg / 2);
    if (DAMAGE_TYPES_V2) {
      const dType = resolveStatusDamageType(action.key, STATUS_EFFECTS[action.key]);
      edmg = Math.round(edmg * dmgTagMultiplier(state, dType));
    }
    return { shortCircuit: false, edmg, kind: "physical" };
  },
  // The ally-kit vulnerability multiplier (e.g. a kit whose own weakness
  // table marks a status as extra-dangerous) is the ally-side status
  // tick's only final-number adjustment, moved verbatim out of
  // tickAllyStatuses.
  tickStatusAlly(actor, target, action, ctx, hitInfo) {
    const ally = target.ref;
    const def = ALLY_DEFS[ally.defId];
    const vulnerability = def && def.abilityKit && def.abilityKit.vulnerability;
    let edmg = action.rawDmg;
    if (vulnerability && vulnerability.statuses.includes(action.key)) edmg = Math.round(edmg * vulnerability.multiplier);
    if (DAMAGE_TYPES_V2) {
      const dType = resolveStatusDamageType(action.key, STATUS_EFFECTS[action.key]);
      edmg = Math.round(edmg * dmgTagMultiplier(ally, dType));
    }
    return { shortCircuit: false, edmg, kind: "physical" };
  },

  // The PLAYER's own Riposte, countering an ENEMY (step 1f-iii §4,
  // completed after 1f-iv) -- moved verbatim out of combat.js's own
  // maybeRiposte. Deliberately calls rollPlayerDamage (the ORIGINAL
  // function maybeRiposte has always called), not
  // rollPlayerDamageCoreForPipeline (calculateDamagePlayerActor's own
  // core): the two are verified equivalent only for what 1e-i's own
  // parity gate covers (today's basic-attack-shaped actions), and
  // rollPlayerDamageCoreForPipeline additionally defers Brace/Guarded
  // Strike/Sure Foundation consumption to applyAndReactPlayerActor's own
  // body (stat()-purity split) -- reusing it here with no matching
  // consumption step would leave those bonuses un-zeroed, a real
  // behavior change. Calling the same function maybeRiposte always has
  // sidesteps that question entirely: it still consumes those bonuses
  // itself, inline, exactly as before.
  // White Watch 6pc's stacking Defense bonus fires whenever the riposte
  // LANDS -- moved here rather than left in the tail (applyAndReactReactionOnEnemy)
  // precisely because it doesn't depend on anything the tail computes
  // (the write, the kill check), so running it here, in step 4, instead
  // of after step 5's write, is unobservable: it only ever ran once
  // per successful riposte either way, and a miss never reached it then
  // or now (rollToHit already short-circuited).
  riposteCounterPlayer(actor, target, action, ctx, hitInfo) {
    const state = ctx.state;
    const creature = target.ref.creatureObj;
    // 2d close-out (19 Nov): dispatched via the registry's own
    // effect:clash_of_steel entry, seeded with the UNROUNDED
    // rollPlayerDamage*riposteMultiplier product so the single combined
    // Math.round below stays exactly where it is -- see
    // calculateLateOutgoingMultiplier's own header.
    // Bug fix (2 Jan 2027), Bug 41: added `state` -- see applyOpeningReach's
    // own comment (combat.js) for why this ctx needs it now.
    // Bug fix (2 Jan 2027), Bug 65: pass this riposte's own real
    // target.index through to rollPlayerDamage -- see that function's
    // own comment (combat.js) for why Run Them Down's guaranteed-crit
    // window needs it, not combat.activeIndex.
    let edmg = calculateLateOutgoingMultiplier(state, "player", { holder: state, role: "player", state, edmg: rollPlayerDamage(state, creature, undefined, target.index) * riposteMultiplier(state) }, "clashOfSteel").edmg;
    // Damage Types v2 (off by default): rollPlayerDamage's own internal
    // mitigation is untouched (it's always a flat physical counter, out
    // of this migration's scope per this formula's own header) -- only
    // the resolved weapon type's tag multiplier applies here.
    if (DAMAGE_TYPES_V2) {
      const dType = resolveDamageType(action, equipmentWeaponDamageType(state), null);
      edmg = Math.round(edmg * dmgTagMultiplier(creature, dType));
    }
    if (hasSetTier(state, "White Watch", 6)) {
      state.combat.player.whiteWatchRiposteDefBonus = (state.combat.player.whiteWatchRiposteDefBonus || 0) + 2;
    }
    return { shortCircuit: false, edmg, kind: "physical" };
  },

  // Skirmisher's Countercut (23 Dec): the tree-passive sibling of
  // riposteCounterPlayer just above -- action.countercutPct instead of
  // riposteMultiplier(state), and no Clash of Steel/White Watch gear
  // synergy (see resolveCountercutCounterPlayer's own header,
  // pipeline.js, for why those stay Riposte-gear-only). "countercut" is
  // its own calculateLateOutgoingMultiplier group name -- nothing
  // registers to it today, so this is a no-op pass-through, same as
  // riposteCounterPlayer's own call before Clash of Steel existed.
  countercutCounterPlayer(actor, target, action, ctx, hitInfo) {
    const state = ctx.state;
    const creature = target.ref.creatureObj;
    // Bug fix (2 Jan 2027), Bug 65: same targetIndex fix as
    // riposteCounterPlayer above.
    let edmg = calculateLateOutgoingMultiplier(state, "player", { holder: state, role: "player", state, edmg: rollPlayerDamage(state, creature, undefined, target.index) * action.countercutPct }, "countercut").edmg;
    if (DAMAGE_TYPES_V2) {
      const dType = resolveDamageType(action, equipmentWeaponDamageType(state), null);
      edmg = Math.round(edmg * dmgTagMultiplier(creature, dType));
    }
    return { shortCircuit: false, edmg, kind: "physical" };
  },

  // Lancer's Set the Spear (23 Dec): the same shape as countercutCounterPlayer
  // just above -- action.setTheSpearPct instead of action.countercutPct,
  // its own calculateLateOutgoingMultiplier group name (no-op today, same
  // as countercut's own before anything registered to it).
  setTheSpearCounter(actor, target, action, ctx, hitInfo) {
    const state = ctx.state;
    const creature = target.ref.creatureObj;
    // Bug fix (2 Jan 2027), Bug 65: same targetIndex fix as
    // riposteCounterPlayer above.
    let edmg = calculateLateOutgoingMultiplier(state, "player", { holder: state, role: "player", state, edmg: rollPlayerDamage(state, creature, undefined, target.index) * action.setTheSpearPct }, "setTheSpear").edmg;
    if (DAMAGE_TYPES_V2) {
      const dType = resolveDamageType(action, equipmentWeaponDamageType(state), null);
      edmg = Math.round(edmg * dmgTagMultiplier(creature, dType));
    }
    return { shortCircuit: false, edmg, kind: "physical" };
  },

  // Spell Echo (found while scoping audit rule P1): a 0.2x/0.4x chance
  // for a second casting, at half the FIRST casting's own already-
  // mitigated damage -- not a fresh roll of anything, so the only
  // "formula" is this one multiply, moved verbatim out of
  // useElementAbility. action.elementKey is the SAME value
  // useElementAbility's own `state.combat.lastDamageType = elementKey`
  // already set unconditionally before this ever runs -- re-setting it
  // to the identical value here is a no-op, not a second, different
  // assignment.
  // Old Magic (24 Dec, Bruise advanced): action.echoMultiplier
  // generalizes the 0.5 that used to be hardcoded here -- Twin
  // Casting (0.4), Recollection (0.60/0.75), Grand Recollection (0.50)
  // and Flicker of the Old Ways/Improvised Rune (0.5/0.7, triggered
  // off a MELEE hit's own base damage rather than a prior elemental
  // cast's) all reuse this exact formula rather than a bespoke one,
  // the doc's own explicit instruction. Every existing caller (Mage's
  // own Spell Echo) omits the field and keeps getting 0.5, unchanged.
  spellEchoReaction(actor, target, action, ctx, hitInfo) {
    const edmg = Math.max(1, Math.round(action.castDamageDealt * (action.echoMultiplier != null ? action.echoMultiplier : 0.5)));
    return { shortCircuit: false, edmg, kind: action.elementKey };
  },
};

// Kabal Inquisitor's Reflective Counter (24 Dec, Mage advanced): "when
// Counterspell cancels an ability, its user takes 50/80% of that
// ability's damage." Dispatched via resolveReflectiveCounter
// (pipeline.js), reusing spellEchoReaction's own formula directly
// (action.castDamageDealt/echoMultiplier/elementKey) rather than a
// near-duplicate -- the math is identical ("a flat fraction of an
// already-known damage number, through steps 4-5 only, no accuracy
// roll"), just computed from the cancelled ability's own estimated raw
// power (effectiveEnemyAtk + abilityPower, combat.js -- the cancellation
// fires before any real target/hit roll exists for the cancelled
// ability, so there's no mitigated number to reuse) instead of a prior
// cast's.
PIPELINE_FORMULAS.reflectiveCounterReaction = PIPELINE_FORMULAS.spellEchoReaction;
