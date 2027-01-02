/*
 * FRAGMENTA — Combat Rebuild Phase 1: the five-step pipeline skeleton
 * (step 1b), extended in step 1c with the enemy -> ally path.
 *
 * The five generic functions below (chooseAction/chooseTargets/rollToHit/
 * calculateDamage/applyAndReact) are the shared shape every actor/target
 * pair will eventually run through (spec section 3). Each dispatches on
 * `actor.kind`/`target.kind` to the real logic for a migrated path, or
 * throws a clear "not migrated yet" error for anything that isn't — same
 * convention js/engine/combatant.js's stat() already uses, so a bug reads
 * as a loud crash, never a silently wrong number.
 *
 * Step 1b's path: enemy attacking the player, moved here from
 * resolveEnemyRetaliation (combat.js) verbatim. Step 1c's path: enemy
 * attacking an ally, moved here from resolveEnemyAttackOnAllyLegacy
 * (combat.js, formerly just resolveEnemyAttackOnAlly — see that
 * function's own header). Same arithmetic, same effect order, same
 * early-return shape for every miss/evasion/negation in both — just
 * reorganized into the five named steps. Nothing about any mechanic's
 * numbers or triggers changes; see each step's own parity report for how
 * that's verified.
 *
 * The player-attacking and ally-attacking paths are NOT symmetric today,
 * with every COMBAT_UNIFY switch below at its default of off. Step 1c
 * preserved every asymmetry found at the time exactly, rather than
 * "completing" them — see the per-step comments below for each one (the
 * short version: Reinforced/Timeless Guard/Guardian Spirit/Guided
 * Footsteps/Never Where Expected/Blessing or Avatar of Freedom/evasion
 * charges or windows/Marked Target/Flowing Discipline/Winter's Verdict/
 * Stonewarden's physical-branch reduction/Toxic Preparation only ever
 * applied when the player was the target; Hadrian's protection, the
 * generalized Ally Protection Reaction, companion damage mitigation, Last
 * Bastion retaliation, and a miss provoking Riposte only ever applied
 * when an ally was). Full list, with each one's disposition (kept,
 * switched behind a COMBAT_UNIFY flag, or fixed outright), tracked in
 * tools/combat_asymmetry_register.md rather than only here — four of
 * these (Marked Target, Flowing Discipline, Winter's Verdict, Toxic
 * Preparation) now have a U3 switch (off by default) that unifies them;
 * the rest don't yet, per that register's own kind split.
 *
 * The stun gate was ALSO on that list through step 1c, but it was a
 * listed bug, not a balance asymmetry (Tyler, 9 Nov, decision D1): a
 * stunned enemy's whole action should be skipped regardless of what it
 * would have attacked, not just when it happened to roll the player as
 * its target. Fixed by moving the stun check out of chooseAction
 * entirely, up to resolveEnemyAction (combat.js), before any ability,
 * summon or target is chosen — see that function's own comment. The
 * ctx.target.kind === "player" guard that used to gate it here is gone;
 * chooseAction can no longer return null for an enemy actor.
 *
 * One deliberate, disclosed departure from a "pure" five-step split was
 * introduced in 1b and RESOLVED in step 1f-iii (reactions, §4):
 *
 *   1. Mirror Soul (Artifact), as of 1b, was a full short-circuit found
 *      INSIDE calculateDamage: the first hostile spell each combat was
 *      reflected onto the CASTER (not the original target), including
 *      that creature's own HP loss and kill resolution, resolved
 *      immediately and returned — an HP write inside step 4, not step 5,
 *      a real exception to the "HP changes only in applyAndReact" rule
 *      (spec section 3, hard rule), forced by Mirror Soul redirecting the
 *      hit onto a DIFFERENT combatant than the one steps 2-5 were
 *      resolving for.
 *
 *      As of 1f-iii, this exception is gone: calculateDamage still finds
 *      the trigger and computes the same reflected-damage number (same
 *      single randInt draw, same order), but now returns
 *      { shortCircuit: false, edmg, kind: "mirrorSoul" } instead of
 *      writing HP itself. applyAndReact dispatches on dmgInfo.kind to
 *      applyAndReactMirrorSoul, which performs the HP write and kill
 *      resolution in step 5, as a reaction against the attacker — see
 *      that function's own comment, below.
 */

// Combat Rebuild Phase 1 handoff §2 (Tyler, 9 Nov 2026): unification
// switches. Every switch defaults OFF — with every switch off, this file
// behaves exactly as step 1c left it (every existing parity scenario
// keeps passing unchanged; see the on/off scenarios in
// phase1_step1c_ally_pipeline_parity.js tagged COMBAT_UNIFY). Turning a
// switch on is a real, disclosed behavior change, done one at a time,
// each its own commit, measured against the boss sweep and the
// Dregnar/Arbitarius legal-party cells (stop and tell Tyler if any
// boss's win rate moves more than 10 points). See
// tools/combat_asymmetry_register.md for what each one unifies and why;
// U3 only has entries for the register's kind-A rows that are actually
// built here — a row still marked "needs Tyler" in that register
// (Stonewarden 6pc, whether it's kind A or B) gets no switch yet.
const COMBAT_UNIFY = {
  // Allies take element/magic damage the same formula the player does,
  // instead of calculateDamage's ally branch always falling through to
  // the flat physical formula. The matchup multiplier is fixed at 1.0
  // (neutral) under this switch: allies have no elemental-affinity field
  // anywhere in the data model (no ally.primaryElement, no "this ally is
  // attuned to element X" concept in allies.js/companion.js) — Tyler's
  // call (9 Nov): ship U1 with a flat matchup rather than invent one, and
  // revisit if/when allies get a real elemental identity. Mirror Soul is
  // deliberately OUT of U1's scope — it's the player's own artifact,
  // already handled as its own reaction by step 1f-iii (this file's
  // header departure note above); U1 doesn't entangle a second open
  // question with it.
  U1: true,
  // Dregnar's Unquenched Focus (dra_e07) applies on his first successful
  // elemental hit against an ally too, not just the player. Only
  // meaningful with U1 also on (there's no elemental hit on an ally for
  // it to trigger from otherwise) — gated on both flags at the call site,
  // not implied by U1 alone, so flipping U1 on by itself doesn't silently
  // also turn U2 on.
  U2: true,
  // Marked Target (sang_cu_ie002_marked_target): a successful hit marks
  // the TARGET (combat.player.exposedTarget), not just the player, and the
  // marked-target accuracy bonus is read/consumed on an ally-targeted
  // roll too.
  U3a: true,
  // Flowing Discipline (First Sword's Regalia 6pc): the banked +10%
  // physical-damage bonus fires on an ally-targeted hit too.
  U3b: true,
  // Winter's Verdict (First Sword's Regalia 8pc): fires when the ALLY
  // (not just the player) is Chilled — reads ally.statuses.chilled,
  // the same per-ally status bag Serrated Opening's bleed check already
  // reads in this file's ally branches.
  U3c: true,
  // Toxic Preparation (sang_iag_ie008): fires when the ALLY (not just
  // the player) carries the Sanguivorum poison status — reads
  // ally.statuses["sang_iag_poison"], same per-ally status bag as U3c.
  U3d: true,
  // Step 1e handoff §0 (9 Nov follow-up): three more kind-A rows added to
  // the register while reconciling Hadrian's attack against Kessa's —
  // all three are an ENEMY's own kit mitigating/countering damage, same
  // D2 principle as the rest of U3 ("an enemy's kit applies to whatever
  // it hits" extends to "and whatever hits it"), just never wired for
  // Hadrian's kit-bearing attack branch (action.kit in
  // calculateDamageAllyActor/rollToHitAllyActor/applyAndReactAllyActor).
  //
  // The enemy's banked Defense bonus (Brace/Guarded Strike/Sure
  // Foundation) protects it from a plain ally's hit but not Hadrian's.
  U3e: true,
  // Smuggler's Guard / Commander's Poise (sangCuDefenderMitigation): the
  // enemy's own flat damage-reduction item effects fire against a plain
  // ally's hit but not Hadrian's.
  U3f: true,
  // Riposte-on-miss: the enemy's own Riposte effect counters a plain
  // ally's miss (riposteCounterByEnemyOnAlly) but not Hadrian's.
  U3g: true,
  // R1 (Phase 2 spec, "Party holders"): holders widen to the player AND
  // allies for every kind B/kind D entry and every set bonus -- the
  // first of the spec's own three widening rules (R1/R2/R3), off by
  // default like every other widening this engagement has staged ahead
  // of its own switch (2e-1, 20 Nov: healingReceivedPct/Ashen Lungs on
  // an ally reads this; Riposte-for-allies, P2-5, will too once it's
  // migrated). Turning this on is Tyler's own call, measured separately
  // from any "move the number" migration, same discipline as every U-flag
  // above. Shipped (2 Dec, Tyler's own instruction, Phase 2 close-out
  // accepted at commit 2f7a1df): the closing measurement (legal
  // loadouts on allies+enemies, the standard boss_sweep/plus3_run
  // harness, DAMAGE_TYPES_V2 on -- the live configuration) showed no
  // measurable effect in any realistic scenario; the one surviving
  // flagged effect (Dregnar Ashvein with curated player gear equipped
  // onto HIM) is an artificial scenario that never happens in play,
  // ruled out of scope by Tyler directly. See
  // tools/baselines/post_phase2_baseline_feb1d0a.json for the full
  // measurement this ships against.
  R1: true,
  // R2 (Phase 2 spec, "Enemy holders"): worn-gear combat effects work on
  // the creatures wearing them -- the second of the spec's own three
  // widening rules. Not yet built (29 Nov) -- R2a's own safe slice
  // (calculateDamage.outgoing/defenseIgnore, already enemy-generic via
  // actions.js's enemy attack-roll call sites, D2's "an enemy's kit
  // applies to whatever it hits") is catalogued but holders haven't
  // been widened yet. Reserved here so R3's own switch has a stable
  // neighbor to sit next to; reading this flag anywhere is currently a
  // no-op (nothing checks it). Shipped (2 Dec) -- see R1's own note
  // just above for the closing measurement this ships against.
  R2: true,
  // R3 (Phase 2 spec section 5, "Bucketed combination"): replaces the
  // legacy uncapped PRODUCT of every active outgoing/defenseIgnore/
  // incoming multiplier with section 4's add-inside-a-bucket-then-
  // multiply-across-buckets rule, each bucket capped (MOD_BUCKET_CAPS,
  // modifiers.js). Off by default, byte-identical to today when off --
  // same discipline as every other switch here. See modifiers.js's own
  // calculateOutgoingMultiplier/calculateDefenseIgnoreMultiplier/
  // calculateIncomingDamage for exactly what changes when this is on.
  // Cross-dispatch-point coverage (29 Nov, Tyler's own instruction:
  // "R3 must cover every damage calculation point before it ships"):
  // calculateLateOutgoingMultiplier (Opening Reach/Clash of Steel/the
  // enemy's own wearer chain), calculateElementCastMultiplier
  // (Elemental Focus/Surging Conduit/Twin Rivers), and
  // calculateAbilityIncomingMultiplier (Spell Ward/Storm Barrier/
  // Stonewarden 6pc) are separate dispatch POINTS at different times in
  // the pipeline, each operating on its own entry subset -- but every
  // one of them now shares the SAME bucketTotals object as the early
  // calculateOutgoingMultiplier/calculateIncomingDamage dispatch for
  // the one hit it belongs to, so "every point applies only the
  // remaining room under each bucket's cap," not a fresh cap per point.
  // The bridge, since each dispatch point builds its own fresh ctx
  // literal rather than sharing one object naturally:
  //   - Player outgoing, one hit: calculateDamagePlayerActor already
  //     calls rollPlayerDamageCoreForPipeline (-> calculateOutgoingMultiplier)
  //     then its own calculateLateOutgoingMultiplier calls, all with
  //     `action` in scope -- every ctx literal at every one of those
  //     call sites reads `action._bucketTotals || (action._bucketTotals = {})`,
  //     so they all share one object by construction.
  //   - Element cast (useElementAbility, a separate, EARLIER function
  //     that computes action.dmgMult before the 5-step pipeline even
  //     runs): calculateElementCastMultiplier's own ctx.bucketTotals is
  //     copied onto `action._bucketTotals` right after `action` itself
  //     is built, so the later calls above pick up the same tracker
  //     instead of starting fresh.
  //   - Enemy outgoing + the ability-phase incoming variant: both live
  //     inside the ONE enemyCore function (actions.js) for a given hit,
  //     so a single local `bucketTotals` declared there, threaded into
  //     every one of its own calculateOutgoingMultiplier/
  //     calculateLateOutgoingMultiplier/calculateAbilityIncomingMultiplier
  //     calls, covers it with no cross-function bridge needed.
  //   - The ability-phase incoming variant -> calculateIncomingDamage's
  //     own LATER dispatch (mitigateAndApplyHitOnPlayer, a different
  //     function with no `action` parameter at all): bridged via a
  //     transient `state.combat._bucketTotals`, set by enemyCore right
  //     before it returns edmg and consumed (then deleted) at the top
  //     of mitigateAndApplyHitOnPlayer -- the lowest-footprint option
  //     that didn't require adding a new parameter to every caller of
  //     either function.
  // Proof: tools/sim/r3_forced_stack_measure.js forces a stack spanning
  // the early dispatch point (burst: Execution Protocol +100%, Temporal
  // Echo +100%, Threads of Consequence +40%, already +240% pre-cap,
  // over burst's own +150% cap from the early point alone) AND a late
  // point (Decisive Impact, also burst) on top, and confirms the
  // combined factor stays capped at exactly the spec's own +150%
  // (x2.5), not higher -- proving the late entry correctly got zero
  // remaining room once the early entries had already saturated it.
  // Shipped (2 Dec) -- see R1's own note above for the closing
  // measurement this ships against (R3's own bucket-math bug, found
  // during that measurement, is fixed at commit fec6d82 with
  // permanent regression tests, tools/tests/phase2_r3_incoming_
  // bucket_ratio_bug_ledger.js).
  R3: true,
};

// ---- Step 1: choose action ----
// actor: a combatant view (js/engine/combatant.js). ctx.pendingAction: the
// attack resolveEnemyAction already decided on (basic swing or a specific
// Active's abilityCtx) — 1b doesn't yet build real action DEFINITIONS
// (spec section 3.1); that catalog is step 1e's job, alongside the player
// skill resolver. Returns the chosen action, or null if the actor can't
// act this turn at all. No enemy case reaches that null today — a
// stunned enemy is stopped earlier, in resolveEnemyAction (combat.js,
// D1) — but the shape is kept for whatever later step needs it.
function chooseAction(actor, ctx) {
  if (actor.kind === "enemy") {
    // Reinforced: resolveEnemyAttackOnAllyLegacy never had this check —
    // it's specific to the player-targeted path in the original code
    // (resolveEnemyRetaliation). A pre-existing asymmetry (Reinforced's
    // counter only ever advances against the player), preserved here
    // exactly via the target-kind guard rather than corrected or extended
    // — see this file's header.
    //
    // The stun gate used to live here too (consumed via actor.store,
    // behind this same ctx.target.kind === "player" guard) — moved out,
    // listed change D1 (Tyler, 9 Nov): a stunned enemy's whole action is
    // now skipped before combat.js's resolveEnemyAction ever picks an
    // ability or a target, so by the time chooseAction runs for an
    // ordinary enemy, any stun charge has already been checked and
    // consumed (or there wasn't one). chooseAction can therefore never
    // return null for an enemy actor any more — see that function's own
    // comment, in combat.js, for where the check lives now.
    // Step 1f-iii §4: a reaction (riposteCounterOnPlayer/arenaRiposte
    // CounterOnPlayer) never advanced this counter either -- the original
    // functions never touched combat.reinforcedAttackCount at all.
    if (!ctx.pendingAction.isReaction && ctx.target && ctx.target.kind === "player") {
      runReactionHook("applyAndReact.onTargeted", ctx.state, "player", ctx);
    }
    return ctx.pendingAction;
  }
  // Step 1d: an ally's turn. Whether to attack at all, which stance/kit
  // action to use, and who to target are ALL decided outside the
  // pipeline today (resolveOneAllyAction's stance dispatch, or
  // resolveCompanionAction's own AI tree for a kit-bearing ally) — same
  // shape as resolveEnemyAction deciding the enemy's ability/target
  // before ever calling the pipeline. No ally-side mechanic stops an
  // action once chosen (no ally stun exists), so this is always a plain
  // pass-through.
  if (actor.kind === "ally") return ctx.pendingAction;
  // Step 1e-i: the player's turn. Same shape as the ally branch above —
  // which action (basic attack today; tactics/elements/apothecary in
  // 1e-ii/iii/iv) and which target were already decided by the
  // orchestrator (playerAttack, combat.js) before the pipeline ever
  // runs, mirroring resolveEnemyAction/resolveOneAllyAction's own
  // convention. No mechanic stops a chosen player action once picked
  // (unlike a stunned enemy), so this is always a plain pass-through.
  if (actor.kind === "player") return ctx.pendingAction;
  throw new Error(`chooseAction(): actor kind "${actor.kind}" is not migrated into the pipeline yet.`);
}

// ---- Step 2: choose targets ----
// 1b's only real path never had a targeting choice (an enemy's basic
// attack/active always hits the player) — this step exists as a real,
// callable function with the right signature so later steps (which DO
// have real targeting: taunts, pack AoE, Hadrian's priority target) slot
// into the same shape, but it's a documented no-op here.
function chooseTargets(actor, action, ctx) {
  if (actor.kind === "enemy" && ctx.target && (ctx.target.kind === "player" || ctx.target.kind === "ally")) {
    return [ctx.target];
  }
  // Step 1d: the ally's target was already picked outside the pipeline
  // (combat.activeIndex for a plain ally, pickHadrianTarget for a kit-
  // bearing one) — same no-op shape as the enemy branch above.
  if (actor.kind === "ally" && ctx.target && ctx.target.kind === "enemy") {
    // Step 1g-ii §2a: Groundbreaker's splash, generalized as a real
    // multi-target pick instead of useHadrianActive's own private loop.
    // The primary target is still [0]; every OTHER alive enemy in
    // ctx.allEnemies (the same already-alive-filtered list the caller
    // built) follows, in that same order — exactly who useHadrianActive's
    // old inline loop hit, just chosen here instead. Each splash target
    // still reuses the primary hit's own already-computed baseAtk (no
    // separate hit roll of its own) — see resolveHadrianActiveDamage,
    // which is the only caller that ever runs steps 4-5 against targets
    // [1..] from this list.
    if (action.targeting === "packSplash" && ctx.allEnemies) {
      const state = ctx.state;
      // Toxins (23 Dec), found while testing Tainted Cloud: `e !==
      // ctx.target.store` never actually excludes the primary for a
      // PLAYER-side packSplash action (Sweep/Volley/Pyre of Valor too,
      // pre-existing) -- ctx.target.store here is resolveHadrianActiveDamage's
      // own makeEnemyCombatant(..., targetSlot, ...) call, same shape,
      // same bug. Compared by object identity against ctx.allEnemies'
      // own real records, the two are different wrapper objects even
      // when they're the SAME enemy, so the primary slipped back into
      // its own splash set and got hit twice. e.creatureObj (every
      // per-enemy record's own field, shared by the real record AND
      // whatever shim wraps it -- getCombatCreature's exact convention)
      // is the one identity that's actually shared, so it's the correct
      // thing to compare instead.
      const splashTargets = ctx.allEnemies
        .filter((e) => e.alive && e.creatureObj !== ctx.target.store.creatureObj)
        .map((e) => makeEnemyCombatant(state, e, state.combat.enemies.indexOf(e)));
      return [ctx.target, ...splashTargets];
    }
    return [ctx.target];
  }
  // Step 1e-i: the player's target (whichever enemy is currently active,
  // state.combat.activeIndex) was already picked outside the pipeline by
  // the orchestrator — same no-op shape as the ally branch above.
  if (actor.kind === "player" && ctx.target && ctx.target.kind === "enemy") {
    // Breaker's Cleave (23 Dec): the player-side half of the SAME
    // packSplash check the ally branch above already has (Groundbreaker) --
    // identical shape, never branching on action identity.
    // Kar'Mhal's Rite's Pyre of Valor (23 Dec): "below 50% Health it
    // hits every enemy" -- action.splashConditionBelowHealthPct (a
    // brand new, declared, optional field) gates the SAME packSplash
    // targeting on the player's own current Health ratio instead of
    // being unconditional; absent (every pre-existing packSplash
    // action) means always-on, byte-identical to before this field existed.
    // Mage class trees (23 Dec), Evocation's Elemental Barrage: "three
    // bolts... against random enemies" -- no existing targeting shape
    // picks enemies at random (packSplash always means "everyone else
    // in [row/field]"), so this is a genuinely new one. action.boltCount
    // independent random picks (with replacement -- a 1-enemy fight
    // sees every bolt land on that same enemy, same as the doc's own
    // "random enemies" reads literally rather than "distinct enemies").
    // The FIRST bolt still lands on ctx.target (the already-active
    // enemy every other player action targets) -- a judgment call, not
    // an ambiguity worth escalating: every player action in this game
    // already assumes the caster picked a target before casting, and
    // "three random bolts" naturally still includes whichever enemy is
    // already selected. resolvePlayerSplashTargets (resolver.js) runs
    // each of the OTHER (boltCount - 1) bolts through its own
    // independent calculateDamage/applyAndReact pass, same as any other
    // packSplash target -- splashAtkPctByRank/splashMagicPctByRank are
    // set equal to the primary's own array (not a reduced splash
    // fraction) since every bolt hits for the same percentage.
    if (action.targeting === "randomBolts" && ctx.allEnemies) {
      const state = ctx.state;
      const alive = ctx.allEnemies.filter((e) => e.alive);
      const extraBolts = [];
      // Wildcasting's Scattershot (24 Dec): "3-5 bolts" -- a random
      // COUNT, not Elemental Barrage's own fixed boltCount: 3. A new,
      // optional, declared action.boltCountRange ([min, max]), rolled
      // ONCE here (not per bolt) so the total stays fixed for this one
      // cast; boltCount itself stays untouched and still drives every
      // existing randomBolts action that doesn't declare a range.
      // Berserker's Wild Swings/Butcher's Gamble (24 Dec): "4/5 hits"
      // and "one hit per 10 Rage" name no enemy-spread at all (unlike
      // Elemental Barrage/Scattershot's own "random enemies"), so every
      // extra hit here lands back on the SAME target instead of a
      // random one -- action.repeatSameTarget, a new, declared sibling
      // flag read right next to boltCountRange's own random-enemy
      // default, which every pre-existing randomBolts action leaves
      // false/absent (byte-identical for them). hitCountByRank is Wild
      // Swings' own rank-indexed hit count; Butcher's Gamble's count
      // isn't rank-indexed at all (it depends on Rage actually banked
      // at cast time), so it reads combat.player.pendingBerserkerGambleHits
      // instead -- useTreeAbility's own pre-cast block (combat.js)
      // freezes that number once, right before this same cast.
      const hitCountByRank = action.hitCountByRank;
      const resolvedBoltCount = hitCountByRank
        ? hitCountByRank[Math.min((state.learnedNodes && state.learnedNodes[action.id]) || 1, hitCountByRank.length) - 1]
        : action.spendsAllRageForHits
          ? (state.combat.player.pendingBerserkerGambleHits || 0)
          : action.boltCountRange
            ? action.boltCountRange[0] + Math.floor(Math.random() * (action.boltCountRange[1] - action.boltCountRange[0] + 1))
            : (action.boltCount || 1);
      // Floored at 1 -- the primary hit (ctx.target, already committed
      // to by choosing this action) always lands regardless of how the
      // count resolves; Butcher's Gamble's own requiresRage: 10 keeps
      // pendingBerserkerGambleHits >= 1 in every real cast, so this
      // floor is a defensive guard, not an expected path.
      for (let i = 0; i < Math.max(1, resolvedBoltCount) - 1 && alive.length; i++) {
        const pick = action.repeatSameTarget ? ctx.target.store : alive[Math.floor(Math.random() * alive.length)];
        extraBolts.push(makeEnemyCombatant(state, pick, state.combat.enemies.indexOf(pick)));
      }
      return [ctx.target, ...extraBolts];
    }
    const splashGate = action.splashConditionBelowHealthPct;
    // Deepfire Alchemy's Packed Powder (23 Dec): action.packedPowderSplashEligible
    // (Velth Charge only) widens this SAME check to also act as
    // packSplash once combat.player.packedPowderFraction is non-zero
    // (stashed by useTreeAbility right before this cast) -- every other
    // singleEnemy action never sets that field to anything truthy, so
    // this stays byte-identical for them.
    const actsAsPackSplash = action.targeting === "packSplash" || (action.packedPowderSplashEligible && (ctx.state.combat.player.packedPowderFraction || 0) > 0);
    if (actsAsPackSplash && ctx.allEnemies && (!splashGate || ctx.state.health / ctx.state.maxHealth < splashGate)) {
      const state = ctx.state;
      // Lancer's Sweep (23 Dec): "hits every FRONT-ROW enemy" -- a new,
      // optional action.splashFrontRowOnly field restricting the splash
      // set to F-column positions. Absent (every other packSplash
      // action, including the primary target itself) means unrestricted,
      // byte-identical to before this field existed; a positionless
      // enemy (no formation assigned) is excluded rather than guessed
      // into either row.
      // Toxins (23 Dec): same real-identity fix as the ally branch
      // above (e.creatureObj, not e !== ctx.target.store) -- see that
      // one's own note. ctx.target.store here is resolver.js's own
      // enemySlot shim, never === the real ctx.allEnemies record, so
      // the primary was silently slipping back into its own splash set
      // and getting hit a second time (Sweep/Volley/Pyre of Valor too,
      // pre-existing -- flagged to Tyler, not a Toxins-only fix).
      // Evocation's Elemental Burst (23 Dec): "every enemy in A row" --
      // the TARGET's own row, not a fixed row like Sweep's front-row-
      // only. A new, separate optional field (not reusing
      // splashFrontRowOnly, which is unconditionally "F" regardless of
      // the target's own position) since the two read different things.
      // Read off activeEnemySlot(state.combat) (the real per-enemy
      // record), not ctx.target.store -- that's usePlayerAction's own
      // enemySlot shim (resolver.js), which only proxies hp/maxHp/
      // lastDamageType/creatureObj, never position.
      const activePosition = activeEnemySlot(state.combat).position;
      const targetRow = activePosition && activePosition[0];
      const splashTargets = ctx.allEnemies
        .filter((e) => e.alive && e.creatureObj !== ctx.target.store.creatureObj)
        .filter((e) => !action.splashFrontRowOnly || (e.position && e.position[0] === "F"))
        .filter((e) => !action.splashSameRowOnly || (e.position && e.position[0] === targetRow))
        .map((e) => makeEnemyCombatant(state, e, state.combat.enemies.indexOf(e)));
      return [ctx.target, ...splashTargets];
    }
    // Lancer's Impaler (23 Dec): "pierces to the enemy behind it" --
    // singleEnemy targeting (not packSplash: exactly one possible extra
    // target, picked by position, not "every other living enemy"), so
    // it needs its own check. Reuses the SAME generic targets.length>1
    // tail resolver.js's usePlayerAction already runs unconditionally
    // on any multi-target chooseTargets result (resolvePlayerSplashTargets,
    // keyed off action.splashAtkPctByRank) -- no new resolver code, just
    // a second real target in this array when one exists directly
    // behind the primary (same column, back row, FORMATION_COLUMN).
    if (action.piercesToColumnBehind && ctx.allEnemies) {
      const state = ctx.state;
      // ctx.target.store is usePlayerAction's own local {creatureObj,
      // hp, maxHp, lastDamageType} getter/setter wrapper around the
      // REAL active-slot record (see that function's own header), not
      // the real enemy record itself -- it carries no .position, so the
      // primary's real position has to come from activeEnemySlot
      // directly, same source that wrapper's own getters read from.
      const primarySlot = activeEnemySlot(state.combat);
      const column = FORMATION_COLUMN[primarySlot.position];
      const behindSlot = column && ctx.allEnemies.find((e) => e.alive && e !== primarySlot && e.position === "B" + column);
      if (behindSlot) return [ctx.target, makeEnemyCombatant(state, behindSlot, state.combat.enemies.indexOf(behindSlot))];
    }
    return [ctx.target];
  }
  throw new Error(`chooseTargets(): actor "${actor.kind}" -> target not migrated yet.`);
}

// ---- Step 3: roll to hit ----
// Returns { hit: true, accBonus } to continue the pipeline, or
// { hit: false, result: {lines, damage} } to short-circuit with a final
// result (a miss, or one of the several named full-negation effects).
function rollToHit(actor, target, action, ctx) {
  // Step 1f-iii §4 (Spell Echo, found while scoping audit rule P1):
  // a reaction against an ENEMY with toHit: "none" must stay
  // unconditional -- the top-level dispatch below sends every OTHER
  // player-actor-vs-enemy-target case to rollToHitPlayerActor
  // UNCONDITIONALLY (it never reads action.toHit at all, since a normal
  // player attack always rolls), which would impose a real accuracy
  // check Spell Echo's own original code never had (it's just half of
  // damage ALREADY dealt by the first casting, never its own roll).
  if (action.isReaction && action.toHit === "none" && actor.kind === "player" && target.kind === "enemy") return { hit: true };
  if (target.kind === "enemy" && (actor.kind === "ally" || actor.kind === "player")) {
    const slot = target.store;
    const hitInfo = actor.kind === "ally" ? rollToHitAllyActor(actor, target, action, ctx) : rollToHitPlayerActor(actor, target, action, ctx);
    noteEnemyAttacked(slot);
    if (hitInfo.hit && action.toHit !== "none" && enemyPassiveEvades(slot)) {
      const name = withThe(slot.creatureObj.name, false);
      return { hit: false, result: { lines: [`${actor.kind === "ally" ? `${actor.ref.name}'s blow passes` : "Your blow passes"} through ${name}. It was never quite there.`], damage: null } };
    }
    return hitInfo;
  }
  if (!(actor.kind === "enemy" && (target.kind === "player" || target.kind === "ally"))) {
    throw new Error(`rollToHit(): "${actor.kind}" -> "${target.kind}" not migrated yet.`);
  }
  const state = ctx.state;
  const combat = state.combat;
  const creature = actor.ref.creatureObj;
  const { abilityCtx, basicFirstBonus } = action;
  // 2e-2 bug fix (20 Nov): accepts either a single line or an array --
  // Blessing of Freedom's own entry (rollToHit.defender, "miss" phase)
  // now returns an array (its own miss line plus whatever
  // applyAndReact.onEvade's heal entry produced), the other 4 "miss"
  // phase members still return a bare string, unchanged.
  const miss = (line) => ({ hit: false, result: { lines: Array.isArray(line) ? line : [line], damage: 0 } });
  const baseAccBonus = (abilityCtx && abilityCtx.accBonus) || (basicFirstBonus && basicFirstBonus.accBonus) || 0;

  // Step 1f-iii §4: a reaction declares its own, much simpler to-hit
  // shape -- "none" always lands (e.g. arenaRiposteCounterOnPlayer,
  // which never rolled a to-hit check); "simple" rolls a bare
  // acc-vs-agility check with none of the accuracy bonuses, evasion
  // consumption, or named-miss effects (Timeless Guard, Guardian
  // Spirit, ...) the normal enemy-vs-player roll below has -- riposte
  // CounterOnPlayerLegacy's own check never had any of those either.
  // `action.missLine` is a function (same declared-field convention as
  // flavorLine) for the distinct miss text. No existing caller declares
  // either toHit value, so both are pure additions -- zero effect on
  // any normal enemy attack.
  if (action.toHit === "none") return { hit: true };
  if (action.toHit === "simple") {
    return attackConnects(effectiveEnemyAccuracy(actor.ref), effectivePlayerAgility(state)) ? { hit: true } : miss(action.missLine(creature));
  }

  if (target.kind === "ally") {
    const ally = target.ref;
    // U3a (off by default): Marked Target's bonus reads/clears the same
    // fight-wide combat.player.exposedTarget the player branch below uses — it
    // was set by whichever enemy last landed a marking hit on EITHER
    // target kind (see the grant side in applyAndReact's ally branch),
    // so no ally-specific storage is needed here, same as the player
    // branch's own read.
    const markedTargetBonusAlly = COMBAT_UNIFY.U3a && combat.player.exposedTarget && combat.player.exposedTarget.by !== creature ? 8 : 0;
    if (markedTargetBonusAlly) combat.player.exposedTarget = null;
    // Amendment 1 (Phase 2 step 2c follow-up): Duelist's Measure/
    // Calculated Aim/Concealed Edge/Measured Aim dispatched via the
    // registry (rollToHit.attacker, holders: ["enemy"]) instead of
    // inline presence checks -- the unconditional resets below (the
    // pending-target clear, the banked-prep zeroing) stay inline exactly
    // where they were, since today's code runs them regardless of
    // whether the creature has any of these effects at all.
    const bankedPrepBonusAlly = (creature.bankedAttackAccBonusTurnsLeft || 0) > 0 ? (creature.bankedAttackAccBonus || 0) : 0;
    const bankedPrepDmgMultBonusAlly = (creature.bankedAttackAccBonusTurnsLeft || 0) > 0 ? (creature.bankedAttackDmgMultBonus || 0) : 0;
    const attackerBonusAlly = sumNumeric(runHook("rollToHit.attacker", creature, "enemy", { creature, targetName: ally.name }));
    creature.bankedAttackAccBonus = 0;
    creature.bankedAttackAccBonusTurnsLeft = 0;
    creature.bankedAttackDmgMultBonus = 0;
    creature.duelistMeasurePendingTarget = null;
    // Formation spec v0.1 step 3 (18 Dec), §1.4: a covered enemy's own
    // attacks get +10 Accuracy too, same rule, same formula, every role.
    const enemyCoverAcc = coverAccuracyBonus("enemy", actor.ref.position, state);
    // Bug fix (2 Jan 2027), Bug 44: action.concealedAccuracyPenalty
    // (threaded through from pickEnemyAttackTarget's own result,
    // combat.js) used to be computed and dropped -- subtracted here,
    // same additive-bonus shape as every other term in this sum.
    const accBonus = baseAccBonus + markedTargetBonusAlly + attackerBonusAlly + bankedPrepBonusAlly + enemyCoverAcc - (action.concealedAccuracyPenalty || 0);
    // Ability-tree engine rules, item 3 (18 Dec): dodgeChance applies
    // to the ally (and, once one exists, a summon -- item 2 -- since
    // both are just holder.kind "ally" with/without summon:true, so
    // this one call site already covers both). No source registers it
    // yet, so effectiveDodgeChance is 0 and this is byte-identical to
    // before this item.
    if (!attackConnects(effectiveEnemyAccuracy(actor.ref) + accBonus, stat(state, target, "agi"), 0, effectiveDodgeChance(ally, "ally"))) {
      // Riposte, generalized: a miss on an ally provokes a counter FROM
      // the ally onto the attacker — the player-targeted path has no
      // equivalent (a miss there is just a miss). See this file's header.
      const enemySlot = actor.store;
      return { hit: false, result: { lines: [`${withThe(creature.name, true)} lunges at ${ally.name} and misses.`, ...riposteCounterByAllyOnEnemy(state, ally, enemySlot)], damage: null } };
    }
    // Amendment 1: the same "miss chain" rollToHit's player branch below
    // dispatches, now dispatched here too so an ally-held entry (none
    // today -- holders stays ["player"]) would actually be reachable
    // once R1 widens it. Byte-identical today: no entry's holders
    // include "ally", so this always falls through.
    const allyMissChain = firstStop(runHook("rollToHit.defender", ally, "ally", { phase: "miss", creature }));
    if (allyMissChain) {
      return { hit: false, result: { lines: [allyMissChain.miss], damage: 0 } };
    }
    // R1b (27 Nov): Avatar of Freedom's own independent 50% evasion roll
    // -- the ally-side twin of the player branch's own inline check,
    // below. Not part of the registry's rollToHit.defender fan-out
    // above (same reasoning as the player's own copy: it's a SEPARATE
    // roll layered on top of an already-successful hit, not a "miss
    // chain" member), so it's gated directly on COMBAT_UNIFY.R1 here --
    // ally.avatarOfFreedomTurns is only ever set by checkAvatarOfFreedom,
    // itself already gated the same way, but the explicit check keeps
    // this site correct even if that ever changes.
    if (COMBAT_UNIFY.R1 && ally.avatarOfFreedomTurns > 0 && Math.random() < 0.5) {
      const evadeLinesAlly = runReactionHook("applyAndReact.onEvade", ally, "ally", { state, holder: ally, role: "ally" });
      return { hit: false, result: { lines: [`Avatar of Freedom carries ${ally.name} beyond its reach entirely.`, ...evadeLinesAlly], damage: 0 } };
    }
    return { hit: true, accBonus, bankedPrepDmgMultBonus: bankedPrepDmgMultBonusAlly };
  }

  let markedTargetBonus = 0;
  if (combat.player.exposedTarget && combat.player.exposedTarget.by !== creature) {
    markedTargetBonus = 8;
    combat.player.exposedTarget = null;
  }
  // Amendment 1 (Phase 2 step 2c follow-up): Duelist's Measure/
  // Calculated Aim/Concealed Edge/Measured Aim dispatched via the
  // registry (rollToHit.attacker, holders: ["enemy"]) instead of inline
  // presence checks -- the unconditional resets below stay inline
  // exactly where they were (see the ally branch's own comment above).
  const bankedPrepBonus = (creature.bankedAttackAccBonusTurnsLeft || 0) > 0 ? (creature.bankedAttackAccBonus || 0) : 0;
  const bankedPrepDmgMultBonus = (creature.bankedAttackAccBonusTurnsLeft || 0) > 0 ? (creature.bankedAttackDmgMultBonus || 0) : 0;
  // Skirmisher's Unseen Opening (23 Dec): state/holder/role added to
  // this ctx (additive, same precedent the player-as-attacker branch's
  // own header already documents for Aimed Shot) so a PLAYER passive
  // can register on this "enemy"-holder hook and read the player's own
  // learnedNodes/combat state -- inert for every other entry here
  // (Duelist's Measure etc.), which only ever read creature/targetName.
  // Lancer's Keep Away (23 Dec): action.delivery added (additive, same
  // precedent as the state/holder/role widening just above for Unseen
  // Opening) so a melee-only player passive can tell this attack's own
  // delivery apart from a ranged/spell one -- inert for every other
  // entry here, which never read it.
  const attackerBonus = sumNumeric(runHook("rollToHit.attacker", creature, "enemy", { creature, targetName: "player", state, holder: state, role: "player", delivery: action.delivery }));
  // Read ABOVE (so this specific attack still sees "not yet resolved"
  // if it's the first), set immediately after -- every subsequent
  // enemy attack this fight sees it as already resolved.
  combat.player.firstEnemyAttackResolved = true;
  creature.bankedAttackAccBonus = 0;
  creature.bankedAttackAccBonusTurnsLeft = 0;
  creature.bankedAttackDmgMultBonus = 0;
  creature.duelistMeasurePendingTarget = null;
  // Slipstream's Slip (24 Dec): consumed the moment the next single-
  // target enemy attack against the player rolls -- this function is
  // reached only from resolveEnemySingleTargetAttempt's own single-
  // target callers (resolveEnemySingleTargetAttempt itself, the
  // counterOnHit reaction above), matching the doc's "next single-
  // target attack" wording. Cleared regardless of hit or miss, same
  // as every other one-shot "consumed by the next roll" field on this
  // object (pendingNextAttackBuff's own outgoing-side equivalent).
  combat.player.pendingSlipAccDebuffPts = 0;
  // Formation spec v0.1 step 3 (18 Dec), §1.4: see the ally-target
  // branch's own identical line, above.
  const enemyCoverAcc = coverAccuracyBonus("enemy", actor.ref.position, state);
  // Bug fix (2 Jan 2027), Bug 44: same concealedAccuracyPenalty subtraction
  // as the ally-target branch above.
  const accBonus = baseAccBonus + markedTargetBonus + attackerBonus + bankedPrepBonus + enemyCoverAcc - (action.concealedAccuracyPenalty || 0);

  // Ability-tree engine rules, item 3 (18 Dec): dodgeChance applies to
  // the player. No source registers it yet, so effectiveDodgeChance is
  // 0 and this is byte-identical to before this item.
  if (!attackConnects(effectiveEnemyAccuracy(actor.ref) + accBonus, effectivePlayerAgility(state) + scoutStealthOpeningBonus(state, combat), 0, effectiveDodgeChance(state, "player"))) {
    return miss(`${withThe(creature.name, true)} attacks, but you're not where it expected you to be.`);
  }
  // Amendment 1 (Phase 2 step 2c rework): Timeless Guard/Guardian
  // Spirit/Guided Footsteps/Never Where Expected/Blessing of Freedom
  // are now ONE dispatch through the registry (behaviors, not 5
  // separate presence checks) -- in `order`, so the
  // Math.random() call sequence matches exactly, and the first one that
  // fires stops the rest from even being evaluated, same as today's
  // sequential if/return chain.
  // `state`/`holder`/`role` added to this ctx (2e-2 bug fix, 20 Nov) so
  // Blessing of Freedom's own behavior (blessingOfFreedomEvade) can
  // dispatch applyAndReact.onEvade on success -- inert for the other 4
  // "miss" phase members, which never read these fields.
  const missChain = firstStop(runHook("rollToHit.defender", state, "player", { phase: "miss", creature, state, holder: state, role: "player" }));
  if (missChain) return miss(missChain.miss);
  if (combat.player.avatarOfFreedomTurns > 0 && Math.random() < 0.5) {
    // Avatar of Freedom's own Evasion roll (2e-2 bug fix, 20 Nov): one
    // of the 3 mechanics the game's own item text calls "Evasion" --
    // dispatches applyAndReact.onEvade for Blessing of Freedom's heal.
    const evadeLines = runReactionHook("applyAndReact.onEvade", state, "player", { state, holder: state, role: "player" });
    return miss([`Avatar of Freedom carries you beyond its reach entirely.`, ...evadeLines]);
  }
  let evasionRolled = false;
  if (combat.player.evasionCharges > 0) {
    combat.player.evasionCharges -= 1;
    evasionRolled = Math.random() < 0.5;
  } else if (combat.player.evasionTurns > 0) {
    evasionRolled = Math.random() < 0.5;
  }
  if (evasionRolled) {
    // Evasive Guard's/River Warden 6pc's stat-stack grants, same
    // registry dispatch, now reacting to an evasion that already
    // succeeded rather than deciding it themselves.
    runHook("rollToHit.defender", state, "player", { phase: "evasion", creature });
    // 2e-2 bug fix (20 Nov): the dedicated evasionCharges/evasionTurns
    // roll is one of the 3 mechanics the game's own item text calls
    // "Evasion" -- dispatches applyAndReact.onEvade for Blessing of
    // Freedom's heal.
    const evadeLines = runReactionHook("applyAndReact.onEvade", state, "player", { state, holder: state, role: "player" });
    return miss([`You slip past ${withThe(creature.name, false)}'s counter entirely.`, ...evadeLines]);
  }
  return { hit: true, accBonus, bankedPrepDmgMultBonus };
}

// ---- Step 4: calculate damage ----
// Returns { shortCircuit: true, result } in cases this file's header
// documents as departures, or { edmg, kind } to continue into
// applyAndReact — edmg is the fully-computed pre-mitigation damage.
// Mirror Soul's reflection no longer shortCircuits: it returns
// { shortCircuit: false, edmg, kind: "mirrorSoul" } so applyAndReact
// performs the HP write in step 5, as a reaction against the attacker.
function calculateDamage(actor, target, action, ctx, hitInfo) {
  // Step 1f-iv §5: a DOT tick (action.isTick) is self-contained -- actor
  // and target are the SAME combatant (whoever's carrying the status),
  // so it never fits the actor-kind-vs-target-kind dispatch below. Its
  // damage number is still resolved by formula name exactly like every
  // other action's (js/data/actions.js's PIPELINE_FORMULAS), just called
  // directly here instead of falling through to a kind-specific branch.
  if (action.isTick) return PIPELINE_FORMULAS[action.formula](actor, target, action, ctx, hitInfo);
  // Step 1f-iii §4: the PLAYER's own Riposte (maybeRiposte) landing on an
  // ENEMY is a reaction, not a normal player attack -- calculateDamagePlayerActor's
  // own body carries real basic-attack-only baggage a riposte never had
  // (Siege Corps atk-charge peek, openingReach, Lightning's second roll,
  // elementOnHit hooks, feint consumption), so it gets the formula table
  // directly instead, same reasoning as every other reaction in this step.
  if (action.isReaction && actor.kind === "player" && target.kind === "enemy") return PIPELINE_FORMULAS[action.formula](actor, target, action, ctx, hitInfo);
  if (actor.kind === "ally" && target.kind === "enemy") return calculateDamageAllyActor(actor, target, action, ctx, hitInfo);
  if (actor.kind === "player" && target.kind === "enemy") return calculateDamagePlayerActor(actor, target, action, ctx, hitInfo);
  if (!(actor.kind === "enemy" && (target.kind === "player" || target.kind === "ally"))) {
    throw new Error(`calculateDamage(): "${actor.kind}" -> "${target.kind}" not migrated yet.`);
  }
  const state = ctx.state;
  const combat = state.combat;
  const creature = actor.ref.creatureObj;

  // Mirror Soul (Artifact): a magical hit on the PLAYER can be reflected
  // back at the caster. Step 1f-iii §4: "the reflected damage becomes a
  // reaction against the attacker that goes through step 5. This
  // removes the step-4 HP-write exception from 1b." So the TRIGGER
  // check and the damage NUMBER (base/matchup/reflected -- the one
  // randInt draw) stay here, in step 4, exactly where they've always
  // been computed ("same number, same order of dice rolls" -- the
  // handoff's own words) -- but the HP write and kill resolution move
  // to applyAndReact (step 5), tagged via dmgInfo.kind === "mirrorSoul"
  // rather than this function doing them itself and shortCircuiting.
  // target.kind === "ally" never reaches this check (Mirror Soul only
  // ever answers a hit on the PLAYER), matching the original's own
  // structure exactly. action.isReaction never reaches it either --
  // every riposte formula is a flat physical counter (hardcoded
  // "physical" in its own formula), and Mirror Soul's reflection has
  // never triggered off one.
  if (!action.isReaction && target.kind === "player" && creature.element && hasEffect(state, "mirror_soul") && !combat.player.mirrorSoulUsed) {
    combat.player.mirrorSoulUsed = true;
    // Damage Types spec v1.0 step 2 follow-ups, A2 (off by default):
    // the reflected hit uses the CREATURE's own tag against the
    // reflected damage type (its own element, translated onto the new
    // roster) -- it's the creature taking its own spell back, so it's
    // the creature's tags that apply, same as any other hit under T2.
    // elementKeyToDamageType (js/data/damagetypes.js, Step 4 A4):
    // "transportation" is the old ELEMENTS key for the type the new
    // roster calls Spatial (T1) -- translated here since creature.element
    // is never itself migrated to new-roster spelling.
    const matchup = DAMAGE_TYPES_V2
      ? dmgTagMultiplier(creature, elementKeyToDamageType(creature.element))
      : elementMultiplier(null, creature.element, state.flags.isMage ? state.primaryElement : null);
    const base = randInt(creature.magic - 2, creature.magic + 2);
    const reflected = Math.max(0, Math.round(base * matchup));
    return { shortCircuit: false, edmg: reflected, kind: "mirrorSoul" };
  }
  // Bug fix (31 Dec 2026), Bug 21: an active ability's own bonusVsStatus
  // (e.g. Rend's "1.3x vs a bleeding target," enemyabilities.js) is
  // baked into abilityCtx.dmgMult inside resolveEnemyActiveAbility
  // (combat.js) BEFORE the real target is known there -- the earliest
  // it can check is the PLAYER's own playerStatuses, which is right
  // when the target really is the player but wrong whenever
  // pickEnemyAttackTarget (run after that baking) rolled an ally
  // instead: Rend was scaling off the PLAYER's own Bleed rather than
  // the companion actually being hit. Corrected here, on abilityCtx.dmgMult
  // itself, BEFORE the formula below ever reads it -- not by re-scaling
  // the formula's own already-rounded result afterward, which would
  // compound a second rounding step onto the formula's internal
  // mitigate()/Math.max(1, ...) clamps and drift away from what a
  // clean, un-rebased calculation gives (confirmed by a failing early
  // draft of this fix's own test). lastEnemyAbilityUsed (Hedgecraft's
  // Turn the Tables) and the Counterspell-cancelled Reflective Counter
  // calc (both combat.js) already captured/read abilityCtx.dmgMult
  // before this point, so correcting it in place here doesn't touch
  // either of them -- both already read dmgMult before any real target
  // exists at all, an existing, flagged approximation this fix doesn't
  // touch.
  if (action.abilityCtx && action.abilityCtx.dmgMult > 0) {
    const bvs = getEnemyAbility(action.abilityCtx.id) && getEnemyAbility(action.abilityCtx.id).bonusVsStatus;
    if (bvs && target.kind === "ally") {
      const statusKey = DAMAGE_TYPES_V2 && action.abilityCtx.damageType === "fromCreature" && creature.variantStatus ? creature.variantStatus : bvs.status;
      const playerHadIt = !!(combat.player.playerStatuses && combat.player.playerStatuses[statusKey]);
      const allyHasIt = !!(target.ref.statuses && target.ref.statuses[statusKey]);
      if (playerHadIt !== allyHasIt) action.abilityCtx.dmgMult = playerHadIt ? action.abilityCtx.dmgMult / bvs.mult : action.abilityCtx.dmgMult * bvs.mult;
    }
  }
  // Step 1f-ii: everything else (both target kinds, the physical and
  // magic branches) now lives in the named formula table (js/data/
  // actions.js's PIPELINE_FORMULAS), resolved by NAME (action.formula) —
  // today's math only, moved verbatim, no new math.
  const dmgInfo = PIPELINE_FORMULAS[action.formula](actor, target, action, ctx, hitInfo);
  if (!action.isReaction && dmgInfo.edmg > 0) {
    dmgInfo.edmg = Math.max(1, Math.round(dmgInfo.edmg * enemyPassiveDamageMult(state, actor.ref, target)));
    dmgInfo.passiveHit = true;
  }
  return dmgInfo;
}

// Bugfix (12 Dec, Tyler): dmgInfo.kind is a per-branch DISPATCH tag
// ("ally", "enemy", "physical", "magic", "mirrorSoul", ...) picked by
// whichever calculateDamage/PIPELINE_FORMULAS branch produced it -- it
// is NOT reliably the real V2 leaf damage type (fire/frost/slashing/
// ...), and "physical" itself is a FAMILY name under the new roster
// (DAMAGE_TYPE_FAMILIES), not a leaf type, so group-table lookups keyed
// on either one silently fall back to "trauma" regardless of what
// actually hit. Same gap combat.player.playerLastHitType's own
// Damage-Types-v2 branch already works around (see its "record the real
// resolved damage type ... instead of the raw element key" comment) --
// this is that same re-derivation, shared by every ally-Fading call
// site that needs the REAL type for the 36-injury-table roll
// (resolveFadingHit/resolveFadingAlliesAtFightEnd, combat.js).
function resolveAllyHitDamageType(action, creature) {
  return DAMAGE_TYPES_V2
    ? resolveDamageType(action, equipmentWeaponDamageType(creature), creature.attackType, creature.elementType)
    : "physical";
}

// ---- Step 5: apply and react ----
// dmgInfo: calculateDamage's { edmg, kind, elName? } for the non-short-
// circuit case. Everything here ran AFTER mitigateAndApplyHitOnPlayer in
// the original (so every mutation below reads the POST-mitigation edmg) —
// this is the only place state.health changes for this path.
function applyAndReact(actor, target, dmgInfo, ctx, action) {
  // Step 1f-iv §5: a DOT tick (action.isTick), same self-contained
  // actor-equals-target shape as calculateDamage's own guard above --
  // dispatched by TARGET kind (applyAndReactTick, below) to one of three
  // dedicated tails, each exactly what beginTurn/tickPlayerStatuses/
  // tickAllyStatuses's own inline "write the damage, maybe resolve a
  // kill/defeat" block already did for that kind.
  if (action.isTick) return applyAndReactTick(actor, target, dmgInfo, ctx, action);
  // Step 1f-iii §4: the PLAYER's own Riposte (maybeRiposte) landing on an
  // ENEMY -- its own dedicated tail (applyAndReactReactionOnEnemy, below),
  // NOT applyAndReactPlayerActor's body, which carries an UNCONDITIONAL
  // Siege Corps atk-charge consumption (gated on dmgInfo.isPhysical, not
  // on any action field a reaction could opt out of) plus Sure
  // Foundation re-granting and element-on-hit hooks -- none of which
  // maybeRiposte ever had.
  if (action.isReaction && actor.kind === "player" && target.kind === "enemy") return applyAndReactReactionOnEnemy(actor, target, dmgInfo, ctx, action);
  if (target.kind === "enemy" && (actor.kind === "ally" || actor.kind === "player")) {
    const slot = target.store;
    const result = actor.kind === "ally" ? applyAndReactAllyActor(actor, target, dmgInfo, ctx, action) : applyAndReactPlayerActor(actor, target, dmgInfo, ctx, action);
    if (ctx.state.combat && slot.hp > 0) result.lines.push(...enemyMeleeHitReaction(ctx.state, slot, actor, action.delivery));
    return result;
  }
  if (!(actor.kind === "enemy" && (target.kind === "player" || target.kind === "ally"))) {
    throw new Error(`applyAndReact(): "${actor.kind}" -> "${target.kind}" not migrated yet.`);
  }
  // Step 1f-iii §4: a reaction against the player (Riposte/Arena Riposte
  // for an enemy wearer) gets its OWN dedicated tail -- NOT the body
  // below, which carries real basic-attack-only side effects a reaction
  // never had (a Guarded Strike grant, Serrated Opening/Marked Target/
  // Duelist's Measure procs, Mercy of the Veil, the abilityCtx-driven
  // verb/inflict/healOnHitPct branches). See applyAndReactReactionOnPlayer's
  // own header for the full comparison against the original riposte
  // functions this replaces.
  if (action.isReaction && target.kind === "player") return applyAndReactReactionOnPlayer(actor, target, dmgInfo, ctx, action);
  // Same reasoning, for an enemy wearer's counter landing on an ALLY
  // (riposteCounterByEnemyOnAllyLegacy's own tail is just a flat 0 floor
  // + killAlly -- no ally protection interceptions, no Companion Ability
  // Engine mitigation, no Last Bastion retaliation chaining off of it,
  // none of which the ordinary ally-target body below skips).
  if (action.isReaction && target.kind === "ally") return applyAndReactReactionOnAlly(actor, target, dmgInfo, ctx, action);
  // Mirror Soul (step 1f-iii §4): calculateDamage tags its own reflected-
  // damage result this way instead of shortCircuiting -- the HP write
  // and kill resolution happen HERE (step 5), not in step 4, per the
  // handoff's own "removes the step-4 HP-write exception from 1b."
  if (dmgInfo.kind === "mirrorSoul") return applyAndReactMirrorSoul(actor, dmgInfo.edmg, ctx);
  const state = ctx.state;
  const combat = state.combat;
  const creature = actor.ref.creatureObj;
  const { abilityCtx } = action;
  let edmg = dmgInfo.edmg;

  if (target.kind === "ally") {
    const ally = target.ref;
    if (!abilityCtx && edmg > 0) runReactionHook("applyAndReact.onHitDealt", creature, "enemy", { state, holder: creature, role: "enemy" });
    // M1/M3 close-out (1 Dec): dispatched via the registry now -- see
    // modifiers.js's own effect:sang_cu_ie003_serrated_opening/
    // serratedOpeningGrant.
    const sangAllyLines = runHookEntry("effect:sang_cu_ie003_serrated_opening", creature, "enemy", { state, holder: creature, role: "enemy", edmg, targetKind: "ally", ally });
    // Marked Target: migrated (task 40, 24 Nov) -- see modifiers.js's own
    // effect:sang_cu_ie002_marked_target/markedTargetGrant. U3a (off by
    // default) gates this ally-target site specifically -- see this
    // function's own read/consume in rollToHit's ally branch.
    runHookEntry("effect:sang_cu_ie002_marked_target", creature, "enemy", { state, holder: creature, role: "enemy", targetKind: "ally", edmg });
    // 2g: swapped the raw hasEffect for sourceActiveOn -- this grant site
    // is distinct from effect:sang_cu_ie007_duelists_measure's own
    // registry entry (rollToHit.attacker, the ACC-consumption side).
    if (edmg > 0 && sourceActiveOn(creature, { kind: "effect", id: "sang_cu_ie007_duelists_measure" }) && (creature.duelistMeasureUsesThisCombat || 0) < 2) {
      creature.duelistMeasureUsesThisCombat = (creature.duelistMeasureUsesThisCombat || 0) + 1;
      creature.duelistMeasurePendingTarget = ally.name;
    }
    // Step 1f-iii §4: the generalized Ally Protection interceptions
    // (Legion's Memory/Brothers in Arms, then the plain Ally Protection
    // Reaction — order matters, see js/data/actions.js's own comment on
    // ON_INCOMING_DAMAGE_ALLY_HOOKS) now run by NAME, through that
    // declared list, instead of two calls hardcoded here. Companion
    // Ability Engine mitigation right after is its own separate, always-
    // on mechanic (not a reaction with a trigger/cap of its own), so it
    // stays a direct call — this path's equivalent of "shields and
    // temporary HP" (spec step 5), all ally-only mechanics with no
    // player-path counterpart.
    const protectionLines = [];
    for (const hookName of ON_INCOMING_DAMAGE_ALLY_HOOKS) {
      const result = PIPELINE_HOOKS[hookName]({ state, ally, edmg });
      edmg = result.dmg;
      protectionLines.push(...result.lines);
    }
    // Bug fix (1 Jan 2027), Bug 40: bulwarkInterpose/bulwarkLastWall
    // (actions.js, just dispatched above) redirect part or all of THIS
    // hit onto the player via applyPlayerDamage directly -- but unlike
    // every other source that can drop the player's Health to 0
    // (applySelfHealthCost, combat.js; every player-hit site in this
    // file), neither call ever followed up with
    // resolvePlayerDefeatOrDowned. Without it, a redirect that took the
    // player's last Health left them fully standing and able to act --
    // not downed "right then," the same instant every other lethal hit
    // on the player already is -- until some unrelated later event
    // happened to notice state.health <= 0. `!state.combat` bail-out
    // matches this same function's own outcome.died guard just below,
    // for the edge case where this redirect is also the final down with
    // no ally left standing to carry the fight (a true party wipe).
    if (state.health <= 0) {
      const downMsg = resolvePlayerDefeatOrDowned(state);
      if (downMsg) protectionLines.push(downMsg);
      if (!state.combat) return { lines: protectionLines, damage: null };
    }
    const mitigation = applyCompanionDamageTaken(ally, edmg);
    edmg = mitigation.dmg;
    // Item 5 (23 Dec): the ally's own Temporary Health buffer (same
    // consumeTempHealthBuffer applyPlayerDamage uses for the player),
    // absorbing right after Companion Ability Engine mitigation, before
    // the Health write below -- lethal-hit resolution order step 4. A
    // no-op today (ally.tempHealth is always 0; nothing grants one yet).
    const tempBeforeAlly = ally.tempHealth || 0;
    const tempResult = consumeTempHealthBuffer(ally, edmg, `${ally.name}'s`);
    edmg = tempResult.remaining;
    // Warding's Retaliating Ward (23 Dec): see that function's own
    // header (combat.js) for scope -- actor.ref is this hit's own
    // attacking enemy slot, already in scope here.
    tempResult.lines.push(...triggerRetaliatingWardIfBarrierBroke(state, ally, tempBeforeAlly, actor.ref));
    const arenaFloor = combat && combat.isArenaFight && !combat.arenaLethal ? 1 : 0;
    ally.health = Math.max(arenaFloor, ally.health - edmg);
    // R1b (28 Nov): the ally-side onHitTaken dispatch -- combat.js's
    // applyPlayerDamage/mitigateAndApplyHitOnPlayer's own two-site split
    // (site: "applyPlayerDamage"/"mitigateAndApplyHitOnPlayer") has no
    // analog here: the ally pipeline is this single unified path, so one
    // dispatch, right after the HP write (matching applyPlayerDamage's
    // own timing), covers what both player sites cover together. Return
    // discarded, same as the player's own call (both real members today,
    // Queen Carapace/Walls Endure, are silent).
    runReactionHook("applyAndReact.onHitTaken", ally, "ally", { state, holder: ally, role: "ally", site: "applyAllyDamage", edmg });
    const verb = abilityCtx ? `uses ${abilityCtx.name} on` : "strikes";
    const lines = [`${withThe(creature.name, true)} ${verb} ${ally.name} for ${edmg} damage.`, ...protectionLines, ...mitigation.lines, ...tempResult.lines, ...sangAllyLines];
    // R1b (28 Nov, slice 10): the landed-but-zeroed half of the ally-side
    // "retaliation dealt 0 damage" signal -- see resolveEnemyAttackOnAlly's
    // own note (pipeline.js) on the miss half of this same signal.
    if (COMBAT_UNIFY.R1 && edmg === 0) {
      lines.push(...runReactionHook("applyAndReact.onZeroDamage", ally, "ally", { state, holder: ally, role: "ally" }));
    }
    if (abilityCtx && abilityCtx.inflict) {
      const inflictLinesAlly = applyAbilityInflictOnAlly(ally, abilityCtx.inflict, creature.name);
      lines.push(...inflictLinesAlly);
      // 2g: swapped the raw hasEffect for sourceActiveOn -- this grant
      // site is distinct from effect:dra_e09_black_ice_reserve's own
      // registry entry (calculateDamage.outgoing, the consumption side).
      // Phase 3 3c: writes through blackIceReserveGrant (modifiers.js)
      // now, onto that entry's own holderState, not the flat fields.
      if (inflictLinesAlly.length && abilityCtx.inflict.status === "chilled" && sourceActiveOn(creature, { kind: "effect", id: "dra_e09_black_ice_reserve" })) {
        blackIceReserveGrant(creature);
      }
    }
    if (abilityCtx && abilityCtx.healOnHitPct && edmg > 0) {
      const heal = Math.round(edmg * abilityCtx.healOnHitPct);
      if (heal > 0) actor.store.hp = Math.min(actor.store.maxHp, actor.store.hp + heal);
    }
    lines.push(...maybeCompanionRetaliate(state, ally, creature));
    // Phase 4 4a: resolveAllyHitOutcome replaces the bare "ally.health <=
    // 0 -> killAlly" check -- a STANDING ally dropping to 0 now starts
    // Fading instead of dying outright; an already-fading ally being hit
    // again spends Resolve (or dies for real at 0). `died` gates the
    // onKill-passive loop below so it only fires on a REAL kill, not
    // every time a hit merely starts or continues Fading. Bugfix (12
    // Dec): resolveAllyHitDamageType, not dmgInfo.kind -- see that
    // helper's own header for why dmgInfo.kind isn't the real type here.
    const outcome = resolveAllyHitOutcome(state, ally, resolveAllyHitDamageType(action, creature));
    lines.push(...outcome.lines);
    if (outcome.died) {
      // killAlly's own party-wipe branch (the player already downed, and
      // this the last ally STANDING) can null state.combat — see
      // combat.js's own comment on this same guard in the pre-pipeline
      // function.
      if (!state.combat) return { lines, damage: null };
      for (const pid of creature.passives || []) {
        const p = getEnemyAbility(pid);
        if (!p || p.trigger !== "onKill") continue;
        if (p.oncePerCombat) {
          creature.onKillUsed = creature.onKillUsed || {};
          if (creature.onKillUsed[pid]) continue;
          creature.onKillUsed[pid] = true;
        }
        runHookEntry(`passive:${pid}`, creature, "enemy", { combat: state.combat, creature, holder: creature, role: "enemy" });
      }
    }
    return { lines, damage: null };
  }

  // Skrel (Deepfire Alchemy, 23 Dec): the real resolved damage type for
  // this hit, re-derived the SAME way playerLastHitType's own
  // DAMAGE_TYPES_V2 branch already computes it a few lines below
  // (resolveDamageType is pure, so re-deriving from the same inputs
  // before mitigation is safe) -- "magic" kind hits resolve to
  // creature.element when V2 is off (the only elemental type this
  // engine tracks pre-V2), "physical" kind hits have no elemental type
  // under V1 and stay the literal string "physical", same as every
  // other V1 fallback in this file.
  // Bug fix (2 Jan 2027), Bug 60 follow-up: resolveDamageType's own
  // signature never takes creature.element at all (only the separate,
  // almost-always-unset creature.elementType), so a "magic" kind hit --
  // a bare elemental enemy attack on the player, creature.element set --
  // fell through to "blunt" under DAMAGE_TYPES_V2 (the live, committed
  // value), same root cause as the ally-target branch Bug 60 fixed.
  // Resolved directly off creature.element for a magic hit, same as
  // that fix's own allyIncomingDamageType, ungated like it; a non-magic
  // hit is unaffected (no creature.element to lose, resolveDamageType's
  // real job) and keeps its own V1/V2 behavior untouched.
  const incomingDamageType = dmgInfo.kind === "magic"
    ? elementKeyToDamageType(creature.element)
    : (DAMAGE_TYPES_V2 ? resolveDamageType(action, equipmentWeaponDamageType(creature), creature.attackType, creature.elementType) : "physical");
  const tempBeforePlayer = combat.player.tempHealth || 0;
  const hitResult = mitigateAndApplyHitOnPlayer(state, edmg, dmgInfo.kind, action.delivery, incomingDamageType);
  edmg = hitResult.edmg;
  const absorbLines = hitResult.absorbLines;
  // Juggernaut's Spiked Plating (24 Dec): captured right after the
  // absorb, before Iron Mountain's own break-trigger below can refill
  // tempHealth back up -- see that function's own header (combat.js)
  // for why this diff, not a marker flag, is how it knows how much its
  // own Plating just absorbed.
  const tempAfterPlayerAbsorb = combat.player.tempHealth || 0;
  // Warding's Retaliating Ward (23 Dec): see that function's own header
  // (combat.js) for scope -- actor.ref is this hit's own attacking
  // enemy slot, already in scope here.
  absorbLines.push(...triggerRetaliatingWardIfBarrierBroke(state, combat.player, tempBeforePlayer, actor.ref));
  absorbLines.push(...triggerSpikedPlatingIfMelee(state, tempBeforePlayer - tempAfterPlayerAbsorb, actor.ref, action));
  absorbLines.push(...triggerIronMountainIfPlatingBroke(state, combat.player, tempBeforePlayer));

  if (dmgInfo.kind === "magic") {
    // Damage Types v2: record the real resolved damage type for the
    // injury roll instead of the raw element key -- re-derived the same
    // way enemyCore's own player-target magic branch resolved it in
    // step 4. Bug fix (2 Jan 2027), Bug 60 follow-up: same
    // resolveDamageType-falls-through-to-blunt gap as incomingDamageType
    // above, same fix -- ungated, always elementKeyToDamageType(creature.element)
    // for a magic hit.
    if (edmg > 0) {
      combat.player.playerLastHitType = elementKeyToDamageType(creature.element);
    }
    const lines = [edmg > 0 ? `${withThe(creature.name, true)} answers with ${dmgInfo.elName} of its own, for ${edmg} damage.` : `Its ${dmgInfo.elName} washes over you harmlessly.`, ...absorbLines];
    if (state.health <= 0) {
      const defeatMsg = resolvePlayerDefeatOrDowned(state);
      if (defeatMsg) lines.push(defeatMsg);
    }
    return { lines, damage: edmg };
  }

  if (edmg > 0) {
    combat.player.playerLastHitType = DAMAGE_TYPES_V2
      ? resolveDamageType(action, equipmentWeaponDamageType(creature), creature.attackType, creature.elementType)
      : "physical";
  }
  if (!abilityCtx && edmg > 0) runReactionHook("applyAndReact.onHitDealt", creature, "enemy", { state, holder: creature, role: "enemy" });
  // M1/M3 close-out (1 Dec): dispatched via the registry now -- see
  // the ally-target sibling's own note above.
  const sangLines = runHookEntry("effect:sang_cu_ie003_serrated_opening", creature, "enemy", { state, holder: creature, role: "enemy", edmg, targetKind: "player" });
  // Marked Target: migrated (task 40, 24 Nov) -- see modifiers.js's own
  // effect:sang_cu_ie002_marked_target/markedTargetGrant. Unconditional
  // here (no U3a gate) -- see this function's own read/consume in
  // rollToHit's player branch.
  runHookEntry("effect:sang_cu_ie002_marked_target", creature, "enemy", { state, holder: creature, role: "enemy", targetKind: "player", edmg });
  // 2g: see the ally-target sibling's own note above (distinct grant site).
  if (edmg > 0 && sourceActiveOn(creature, { kind: "effect", id: "sang_cu_ie007_duelists_measure" }) && (creature.duelistMeasureUsesThisCombat || 0) < 2) {
    creature.duelistMeasureUsesThisCombat = (creature.duelistMeasureUsesThisCombat || 0) + 1;
    creature.duelistMeasurePendingTarget = "player";
  }
  const verb = abilityCtx ? `uses ${abilityCtx.name} on you` : "hits back";
  const lines = [edmg > 0 ? `${withThe(creature.name, true)} ${verb} for ${edmg} damage.` : `You take no damage from its counter.`, ...absorbLines, ...sangLines];
  if (abilityCtx) {
    if (abilityCtx.inflict) {
      const inflictLines = applyAbilityInflict(state, abilityCtx.inflict, creature.name);
      // 2g: see the ally-target sibling's own note above (distinct grant
      // site). Phase 3 3c: writes through blackIceReserveGrant now.
      if (inflictLines.length && abilityCtx.inflict.status === "chilled" && sourceActiveOn(creature, { kind: "effect", id: "dra_e09_black_ice_reserve" })) {
        blackIceReserveGrant(creature);
      }
      lines.push(...inflictLines);
    }
    if (abilityCtx.healOnHitPct && edmg > 0) {
      const heal = Math.round(edmg * abilityCtx.healOnHitPct);
      if (heal > 0) actor.store.hp = Math.min(actor.store.maxHp, actor.store.hp + heal);
    }
  }
  if (edmg > 0) lines.push(...checkMercyOfTheVeil(state));
  if (state.health <= 0) {
    const defeatMsg = resolvePlayerDefeatOrDowned(state);
    if (defeatMsg) lines.push(defeatMsg);
  }
  return { lines, damage: edmg };
}

// ---- Orchestrator: same signature/return shape as the old
// resolveEnemyRetaliation, so every existing call site redirects here
// unchanged. Kept as its own small function (not inlined into
// resolveEnemyRetaliation's old body) so the parity harness can call the
// pipeline and the pre-migration snapshot side by side under forced RNG.
function resolveEnemyAttackOnPlayer(state, creature, atkSpread, extraDef, abilityCtx, basicFirstBonus, concealedAccuracyPenalty) {
  const actor = findEnemyCombatant(state, creature);
  const target = makePlayerCombatant(state);
  // Formation spec v0.1 step 3 (18 Dec), §1.4-1.6: this attack's own
  // resolved delivery -- read by enemyCore's own cover-mitigation/back-
  // row-penalty math (actions.js) and by pickEnemyAttackTarget's own
  // position-factor weighting (combat.js), both via this one field.
  // Bug fix (2 Jan 2027), Bug 44: concealedAccuracyPenalty (pickEnemyAttackTarget's
  // own result, combat.js -- "25 while the player is Concealed and has
  // no living ally to split the enemy's attention with") used to be
  // computed and then simply dropped on the floor at this function's own
  // call site; threaded through as a real action field so rollToHit's
  // accBonus below can actually subtract it.
  const action = { atkSpread, extraDef, abilityCtx, basicFirstBonus, concealedAccuracyPenalty: concealedAccuracyPenalty || 0, formula: (abilityCtx && abilityCtx.formula) || ENEMY_BASIC_ATTACK_DEF.formula, damageType: abilityCtx && abilityCtx.damageType, delivery: enemyAttackDelivery(creature, abilityCtx) };
  const ctx = { state, pendingAction: action, target };

  // Summons and traps spec v0.2 (22 Dec), §2.1: a melee attack (basic or
  // ability) against a trapped row triggers that row's trap, before the
  // hit roll below -- ranged/spell deliveries never trigger one. "The
  // attack then continues as normal, unless the trap killed the
  // attacker," so a kill here short-circuits the rest of this function.
  let trapLines = [];
  if (action.delivery === "melee") {
    const trapResult = triggerRowTrap(state, rowOfPosition(state.combat.player.position), actor.ref);
    trapLines = trapResult.lines;
    if (trapResult.killed) return { lines: trapLines, damage: 0 };
  }

  // Lancer's Set the Spear (23 Dec): "when an enemy uses a charge or
  // pounce on you, counter-hit it first" -- resolved here, same
  // "before the hit roll, short-circuits on a kill" shape as the trap
  // check just above, since abilityCtx.chargeOrPounce (combat.js's
  // resolveEnemyActiveAbility) and the player's own learnedNodes are
  // both already known at this point, before this attack's own roll.
  const setTheSpearRank = state.learnedNodes && state.learnedNodes.set_the_spear;
  if (abilityCtx && abilityCtx.chargeOrPounce && setTheSpearRank) {
    const pct = SET_THE_SPEAR_PCT_BY_RANK[Math.min(setTheSpearRank, SET_THE_SPEAR_PCT_BY_RANK.length) - 1];
    const counter = resolveSetTheSpearCounter(state, creature, pct);
    trapLines = [...trapLines, ...counter.lines];
    if (counter.killed) return { lines: trapLines, damage: 0 };
  }

  // chooseAction never actually returns null for an enemy actor any more
  // (the stun check that used to live there moved out to
  // resolveEnemyAction, combat.js, per D1 — see chooseAction's own
  // comment) — this guard is kept as defensive dead code, in case a later
  // step gives chooseAction a real reason to decline an action again.
  const chosen = chooseAction(actor, ctx);
  if (!chosen) return { lines: [...trapLines, `${withThe(creature.name, true)} is still reeling and doesn't attack.`], damage: 0 };

  const targets = chooseTargets(actor, chosen, ctx);
  const hitInfo = rollToHit(actor, targets[0], chosen, ctx);
  if (!hitInfo.hit) {
    // Riftwalker's Echo of Elsewhere (24 Dec): "when you dodge, a
    // phantom copy retaliates for 30% of your Attack." First real
    // dispatch of applyAndReact.onMiss (declared in MOD_HOOKS,
    // modifiers.js, never fired anywhere before this tree) -- this is
    // the plain "a regular enemy attack against the player missed"
    // case, deliberately NOT the same hook surface as
    // applyAndReact.onZeroDamage/onEvade (both scoped only to the
    // player's own retaliation-after-attacking chain, 5 call sites
    // unrelated to this one) so existing gear (Every Choice Matters,
    // Threads of Consequence, ...) can't silently widen its own
    // trigger surface onto every regular enemy miss by reusing this
    // branch.
    const onMissLines = runReactionHook("applyAndReact.onMiss", state, "player", { state, holder: state, role: "player", creature });
    return { lines: [...trapLines, ...hitInfo.result.lines, ...onMissLines], damage: hitInfo.result.damage };
  }

  const dmgInfo = calculateDamage(actor, targets[0], chosen, ctx, hitInfo);
  if (dmgInfo.shortCircuit) return { lines: [...trapLines, ...dmgInfo.result.lines], damage: dmgInfo.result.damage };

  const result = applyAndReact(actor, targets[0], dmgInfo, ctx, chosen);
  if (dmgInfo.passiveHit && state.combat) result.lines.push(...noteEnemyPassiveHit(state, actor.ref, targets[0], dmgInfo.edmg));
  return trapLines.length ? { lines: [...trapLines, ...result.lines], damage: result.damage } : result;
}

// ---- Orchestrator: same signature/return shape as the old
// resolveEnemyAttackOnAlly (now resolveEnemyAttackOnAllyLegacy in
// combat.js), so every existing call site keeps working unchanged —
// nothing needed to change there, since this function keeps the name
// every call site already uses; only the OLD definition had to be
// renamed so both can exist side by side for the parity harness.
function resolveEnemyAttackOnAlly(state, creature, ally, abilityCtx, basicFirstBonus, concealedAccuracyPenalty) {
  const actor = findEnemyCombatant(state, creature);
  const target = makeAllyCombatant(ally);
  // Bug fix (2 Jan 2027), Bug 44: same concealedAccuracyPenalty thread as
  // resolveEnemyAttackOnPlayer's own copy just above.
  const action = { abilityCtx, basicFirstBonus, concealedAccuracyPenalty: concealedAccuracyPenalty || 0, formula: (abilityCtx && abilityCtx.formula) || ENEMY_BASIC_ATTACK_DEF.formula, damageType: abilityCtx && abilityCtx.damageType, delivery: enemyAttackDelivery(creature, abilityCtx) };
  const ctx = { state, pendingAction: action, target };

  // Summons and traps spec v0.2 (22 Dec), §2.1: same row-trap trigger as
  // resolveEnemyAttackOnPlayer's own copy just above -- see its comment.
  // A summon's own row counts here too (rowOfPosition only looks at the
  // position letter, which every ally/summon combatant carries the same
  // way).
  let trapLines = [];
  if (action.delivery === "melee") {
    const trapResult = triggerRowTrap(state, rowOfPosition(ally.position), actor.ref);
    trapLines = trapResult.lines;
    if (trapResult.killed) return { lines: trapLines, damage: 0 };
  }

  // Same dead-code note as resolveEnemyAttackOnPlayer above: chooseAction
  // can't return null for an enemy actor since the stun gate moved out.
  const chosen = chooseAction(actor, ctx);
  if (!chosen) return { lines: [...trapLines, `${withThe(creature.name, true)} is still reeling and doesn't attack.`], damage: 0 };

  const targets = chooseTargets(actor, chosen, ctx);
  const hitInfo = rollToHit(actor, targets[0], chosen, ctx);
  if (!hitInfo.hit) {
    if (trapLines.length) hitInfo.result.lines.unshift(...trapLines);
    // R1b (28 Nov, slice 10): a miss is the ally-side "retaliation dealt
    // 0 damage" case -- the player's own equivalent check
    // (retaliation.damage === 0, combat.js's 5 call sites) fires
    // regardless of WHY it was 0 (miss, dodge, block, Defense
    // negation); this is that same signal for an ally, covering a miss
    // here and a landed-but-zeroed hit at applyAndReact's own ally-
    // target branch (pipeline.js), right alongside the onHitTaken
    // dispatch R1b slice 9 added there. Every rollToHit internal branch
    // that can produce a miss (plain miss, evasion roll, Avatar of
    // Freedom's own independent roll) funnels through this one
    // `hitInfo.hit === false` check, so no per-branch edit is needed.
    if (COMBAT_UNIFY.R1 && ally.alive && ally.health > 0) {
      hitInfo.result.lines.push(...runReactionHook("applyAndReact.onZeroDamage", ally, "ally", { state, holder: ally, role: "ally" }));
    }
    return hitInfo.result;
  }

  const dmgInfo = calculateDamage(actor, targets[0], chosen, ctx, hitInfo);
  if (dmgInfo.shortCircuit) {
    if (trapLines.length) dmgInfo.result.lines.unshift(...trapLines);
    return dmgInfo.result;
  }

  const result = applyAndReact(actor, targets[0], dmgInfo, ctx, chosen);
  if (dmgInfo.passiveHit && state.combat) result.lines.push(...noteEnemyPassiveHit(state, actor.ref, targets[0], dmgInfo.edmg));
  // R1b (27 Nov): the applyAndReact.onLowHealth hook (Avatar of X and
  // siblings) was only ever dispatched for the player, at combat.js's
  // own lowHealthTriggerChecks(state) -- 11 scattered call sites, one
  // per player ACTION that can provoke a retaliation. An enemy's attack
  // on an ally is far more centralized: every single-target attempt
  // goes through resolveEnemySingleTargetAttempt -> here, and the only
  // other two call sites (the AOE loop, the flee-attempt retaliation)
  // both call this same function too -- so one check here covers all
  // three, the ally-side equivalent of the player's own
  // `if (state.health > 0) out.push(...lowHealthTriggerChecks(state))`.
  // `ally.alive` guards the already-dead case the same way `killAlly`
  // just above already left it (dead allies don't get a second kick).
  if (ally.alive && ally.health > 0) result.lines.push(...lowHealthTriggerChecksForAlly(state, ally));
  if (trapLines.length) result.lines.unshift(...trapLines);
  return result;
}

/*
 * ---- Step 1d: ally attacking an enemy ----
 *
 * Two structurally DIFFERENT shapes share the actor.kind === "ally"
 * dispatch below, distinguished by action.kit (null for a plain ally —
 * Kessa today — or the kit object for a kit-bearing one — Hadrian):
 *
 *   - Plain ally: allyAggressiveActionLegacy's (combat.js) own formula,
 *     moved here verbatim — banked enemy-Defense consumption (Brace/
 *     Guarded Strike/Sure Foundation), Opening Reach/Executioner
 *     multipliers, sangCuDefenderMitigation, and a miss provoking the
 *     enemy's own Riposte (riposteCounterByEnemyOnAlly).
 *   - Kit-bearing ally: basicCompanionAttackLegacy's fallback swing
 *     (action.ability === null) and useHadrianActive's Crushing Blow/
 *     Groundbreaker direct-damage branch (action.ability set), both
 *     moved here from companion.js. By default this path still has NONE
 *     of the five things the plain-ally path has above — not Opening
 *     Reach, not banked-Defense, not sangCuDefenderMitigation, not
 *     Riposte-on-miss. A real, pre-existing asymmetry between the two
 *     ally-attack shapes, preserved exactly by default rather than
 *     unified — see tools/combat_asymmetry_register.md.
 *
 *     Step 1e handoff §0 (9 Nov follow-up): three of those five are an
 *     ENEMY's own kit (banked Defense, Smuggler's Guard/Commander's
 *     Poise, Riposte), so each now has a U3 switch (U3e/U3f/U3g, off by
 *     default) that extends it to Hadrian's kit path too, same as the
 *     rest of U3. The other two — Opening Reach and the Executioner
 *     multiplier — are the ATTACKING ally's OWN gear bonus, not an enemy
 *     rule, so they don't fit U3's "enemy kind A" shape; the register
 *     tracks them as a new kind instead (kind D, "ally kit difference"),
 *     deferred to Phase 2 alongside kind B.
 *
 * Enemy Defense, stat()-purity (combatant.js's hard rule): stat(state,
 * target, "def") returns the PURE creature.def only. The plain-ally
 * path's banked bonus (Brace/Guarded Strike/Sure Foundation) is summed
 * in separately in calculateDamageAllyActor by PEEKING the three fields
 * (reading, not zeroing) — allyAggressiveActionLegacy used to zero them
 * (and immediately re-grant Sure Foundation if the enemy still wears it)
 * BEFORE computing damage; that one-shot consumption now happens once,
 * in applyAndReactAllyActor (step 5), after the damage number that used
 * the peeked value has already been computed. Nothing re-reads the
 * fields in between, so the computed number is identical either way —
 * only WHEN the mutation happens moved, not what it produces.
 *
 * Ally atk/acc, same purity rule: the plain-ally path's stat(state,
 * actor, "atk"/"acc") calls effectiveAllyAtk/effectiveAllyAcc
 * (companion.js) — pure extracts of allyAggressiveActionLegacy's own
 * inline calc, zero behavior change. The kit-bearing path's atk/acc
 * (ally.atk + hadrianFlatAtkBonus(ally); ally.accuracy, raw) is a
 * SEPARATE, kit-specific formula that never went through
 * allyBuffStatTotal/allyStatusStatTotal/atkPct at all — kept fully
 * inline here rather than routed through stat(), same reasoning as
 * effectiveAllyAtk's own header comment.
 */
// Step 1f-i: dispatches on action.formula (a declared string -- which
// damage formula this action uses), never on action.kit's own truthiness
// or any ally's identity. "allyPlain" is Kessa's shape today; any other
// formula name means a kit-bearing ally (Hadrian's basic swing or a
// named active) -- a FUTURE kit with its own different formula still
// reads this condition correctly without this function knowing which
// ally it is.
function rollToHitAllyActor(actor, target, action, ctx) {
  const state = ctx.state;
  const ally = actor.ref;
  const enemySlot = target.store;
  const creature = enemySlot.creatureObj;

  // Step 1f-iii §4: a reaction declaring toHit:"none" always lands --
  // e.g. Last Bastion's retaliation (resolveCompanionRetaliation), which
  // never rolled a to-hit check in maybeCompanionRetaliateLegacy either.
  // No existing caller declares this field, so it's a pure addition —
  // zero effect on any normal ally attack.
  if (action.toHit === "none") return { hit: true };

  // Amendment 1: dispatches rollToHit.attacker for the ally-as-attacker
  // side too -- no registry entry's holders include "ally" today, so
  // this is always 0, byte-identical. Same readiness wiring as
  // rollToHitPlayerActor's own copy, just below.
  const allyAttackerBonus = sumNumeric(runHook("rollToHit.attacker", ally, "ally", { creature, targetName: "enemy" }));
  // Formation spec v0.1 step 3 (18 Dec), §1.4: a covered ally's own
  // attacks get +10 Accuracy, same as the player's/an enemy's own copy.
  const coverAcc = coverAccuracyBonus("player", ally.position, state);
  if (action.formula !== "allyPlain") {
    // 18 Dec (Tyler approved): a kit-bearing ally's own to-hit roll
    // used raw ally.accuracy, bypassing allyBuffStatTotal/
    // allyStatusStatTotal entirely -- so Shocked/Chilled/Frozen/
    // Pinned/Drowsy/Disoriented/... (every acc-debuffing status in
    // js/data/enemyabilities.js) silently did nothing to a kit-bearing
    // ally's own attack roll, while the SAME debuff already worked
    // correctly for a plain ally (stat(state, actor, "acc") a few
    // lines below) and for initiative (buildInitiativeOrder already
    // calls effectiveAllySpeed for every ally, kit-bearing or not --
    // confirmed by reading it directly, nothing to fix there). Routed
    // through the SAME stat() dispatch the plain-ally branch already
    // uses (combatant.js's ally "acc" case always calls
    // effectiveAllyAcc regardless of kit status) rather than calling
    // effectiveAllyAcc directly, so both branches read this stat
    // through one call shape. Deliberately NOT touching ally.atk here
    // (companion.js's effectiveAllyAtk/effectiveAllyAcc's own header
    // comment: unifying the kit-bearing ally's ATTACK formula would be
    // an undisclosed balance change) -- Tyler's own fix request was
    // scoped to to-hit/initiative (Accuracy/Speed/Agility), not Attack.
    const kitAllyAcc = stat(state, actor, "acc");
    if (!attackConnects(kitAllyAcc + allyAttackerBonus + coverAcc, effectiveEnemyAgility(enemySlot), action.veteranPct)) {
      // basicCompanionAttackLegacy's miss line (no ability) vs
      // useHadrianActive's (a named active) — genuinely different text.
      // U3g (off by default, handoff §0): with it on, a miss here also
      // provokes the enemy's own Riposte effect, same as the plain-ally
      // miss below.
      const missLine = action.ability
        ? `${ally.name} swings ${action.ability.name} and misses.`
        : `${ally.name} lunges at ${withThe(creature.name, false)} and misses.`;
      const riposteLines = COMBAT_UNIFY.U3g ? riposteCounterByEnemyOnAlly(state, enemySlot, ally) : [];
      return { hit: false, result: { lines: [missLine, ...riposteLines], damage: null } };
    }
    // R2b (30 Nov): the enemy-as-defender miss chain -- see
    // rollToHitPlayerActor's own copy of this same dispatch for why.
    const kitDefenderMissChain = firstStop(runHook("rollToHit.defender", creature, "enemy", { phase: "miss", creature, state, holder: creature, role: "enemy" }));
    if (kitDefenderMissChain) return { hit: false, result: { lines: [kitDefenderMissChain.miss], damage: 0 } };
    return { hit: true };
  }

  const allyAcc = stat(state, actor, "acc");
  if (!attackConnects(allyAcc + allyAttackerBonus + coverAcc, effectiveEnemyAgility(enemySlot))) {
    return { hit: false, result: { lines: [`${ally.name} lunges at ${withThe(creature.name, false)} and misses.`, ...riposteCounterByEnemyOnAlly(state, enemySlot, ally)], damage: null } };
  }
  // R2b (30 Nov): same enemy-as-defender miss chain, plain-ally branch.
  const defenderMissChain = firstStop(runHook("rollToHit.defender", creature, "enemy", { phase: "miss", creature, state, holder: creature, role: "enemy" }));
  if (defenderMissChain) return { hit: false, result: { lines: [defenderMissChain.miss], damage: 0 } };
  return { hit: true };
}

// Step 1f-i: reads only action.formula (dispatched by NAME through
// PIPELINE_FORMULAS, js/data/actions.js) and action.hooks.onDamage
// (dispatched by NAME through PIPELINE_HOOKS) -- never action.kit's own
// truthiness, never a named-ally helper called directly. U3e/U3f's own
// peek-banked-Defense/Smuggler's-Guard-mitigation logic stays inline
// here since it's generic across EVERY kit-bearing ally (not Hadrian-
// specific), read by both kitAllyBasic/kitAllyAbility formulas via their
// own copy -- see js/data/actions.js's own header on why it's duplicated
// there rather than factored out further.
function calculateDamageAllyActor(actor, target, action, ctx, hitInfo) {
  const core = PIPELINE_FORMULAS[action.formula](actor, target, action, ctx, hitInfo);
  let edmg = core.edmg;
  for (const hookName of (action.hooks && action.hooks.onDamage) || []) {
    edmg = PIPELINE_HOOKS[hookName]({ state: ctx.state, actor, target, ally: actor.ref, creature: target.store.creatureObj, edmg, action, ctx });
  }
  // Damage reduction and the like count against allies too (30 Dec 2026).
  const abilityKey = action.ability ? `${actor.ref.name}:${action.ability.id || action.ability.name}` : null;
  edmg = applyEnemyIncomingPassives(ctx.state, target.store.creatureObj, edmg, { physical: true, abilityKey });
  return Object.assign({ shortCircuit: false, edmg, kind: "ally" }, core.extra);
}

// Step 1f-i: dispatches on action.formula, never action.kit's own
// truthiness. onHadrianKill is reached only through action.hooks.onKill
// (declared on the kit's own data) -- not called by name here.
// Elementist's Infuse Weapon/Elemental Communion (24 Dec): "a
// friendly's attacks deal <element> damage" -- genuinely new (distinct
// from state.activeElement, which only ever overrides the CASTER's own
// attacks, never an ally's). ally.buffs.infusedElement (written by
// applyTreeUtilityAbilityEffect's own infuseElementFriendly/
// infuseElementParty branches, combat.js) is read here, at the one
// place every ally hit (kit or plain) already hardcodes
// enemySlot.lastDamageType = "physical" -- every ally without the buff
// gets the literal same "physical" string back, byte-identical.
function allyInfusedDamageType(ally) {
  const entry = ally.buffs && ally.buffs.infusedElement;
  return entry ? entry.damageType : "physical";
}
// Elemental Communion's own "and their hits apply that element's
// status for 1 round" half -- Infuse Weapon never sets
// appliesStatusOnHit, so this is a no-op for it. Dispatched directly
// here (not through applyAndReact.onHitDealt's generic registry) since
// neither of this function's own onHitDealt ctx literals, below, carry
// a damageType/creature pair for an ally dispatch today -- widening
// that shape for one new effect wasn't worth it when the enemySlot/edmg
// this needs are already locals right here.
function maybeApplyAllyInfusedStatus(ally, enemySlot, edmg) {
  const entry = ally.buffs && ally.buffs.infusedElement;
  if (!entry || !entry.appliesStatusOnHit || !entry.statusId || edmg <= 0 || !enemySlot.alive) return [];
  const result = applyEnemyStatus(enemySlot, entry.statusId, { turns: 1, appliedBy: "player" });
  if (!result.applied) return [];
  const label = (getStatusEffect(entry.statusId) || {}).name || entry.statusId;
  return [`${ally.name}'s infused strike leaves ${withThe(enemySlot.creatureObj.name, false)} ${label}.`];
}
// Bug fix (2 Jan 2027), Bug 62: the player's OWN hits had no equivalent
// of maybeApplyAllyInfusedStatus above, so Elemental Communion's "and
// their hits apply that element's status" only ever happened for a
// companion, never the caster -- despite Communion infusing the player
// too (state.combat.player.playerBuffs.infusedElement, combat.js).
// enemySlot here is applyAndReactPlayerActor's own stale-creature shim
// (no .alive of its own, per that function's header) -- hp > 0 post-
// decrement is its equivalent liveness check.
function maybeApplyPlayerInfusedStatus(state, enemySlot, edmg) {
  const entry = state.combat.player.playerBuffs.infusedElement;
  if (!entry || !entry.appliesStatusOnHit || !entry.statusId || edmg <= 0 || enemySlot.hp <= 0) return [];
  const result = applyEnemyStatus(enemySlot, entry.statusId, { turns: 1, appliedBy: "player" });
  if (!result.applied) return [];
  const label = (getStatusEffect(entry.statusId) || {}).name || entry.statusId;
  return [`Your infused strike leaves ${withThe(enemySlot.creatureObj.name, false)} ${label}.`];
}
function applyAndReactAllyActor(actor, target, dmgInfo, ctx, action) {
  const state = ctx.state;
  const ally = actor.ref;
  const enemySlot = target.store;
  const creature = enemySlot.creatureObj;
  let edmg = dmgInfo.edmg;
  // Bug fix (31 Dec 2026), Bug 22: every real ally hit (kit or plain) is
  // physical, so this is the ally-side twin of applyAndReactPlayerActor's
  // own `if (isPhysical) consumeSiegeCorpsAtkCharge(state);` -- once per
  // landed hit, after the formula above already PEEKED the same charge
  // (effectiveAllyAtk/kitAllyBasic/kitAllyAbility, companion.js/actions.js)
  // to compute this hit's own atk. Siege Corps 6pc's charge is granted via
  // the ally's own Defensive/Support stance (combat.js's allyDefensiveAction/
  // allySupportAction, already dispatching the shared appliesBraceDefense
  // tag with role "ally") -- this was the missing other half: the charge
  // could be banked for an ally, but nothing on the ally side ever read or
  // cleared it (consumeSiegeCorpsAtkCharge/peekSiegeCorpsAtkCharge,
  // combat.js, were hardcoded to the player's own modifier state).
  consumeSiegeCorpsAtkCharge(ally, "ally");

  if (action.formula !== "allyPlain") {
    // U3e (off by default, handoff §0): consume the peeked banked
    // Defense bonus the same way the plain-ally path below does, only
    // once a hit actually lands — same stat()-purity timing. Guarded on
    // the switch itself (not just on bankedDefKit being nonzero), so
    // with U3e off this block never runs at all — no zero, no Sure
    // Foundation re-grant — matching today's untouched behavior exactly.
    if (COMBAT_UNIFY.U3e) {
      consumeRetaliationDefBonus(creature, "enemy");
      grantSureFoundationCharge(creature, "enemy", { state, holder: creature, role: "enemy" });
    }
    enemySlot.hp -= edmg;
    enemySlot.lastDamageType = allyInfusedDamageType(ally);
    const infusedLinesKit = maybeApplyAllyInfusedStatus(ally, enemySlot, edmg);
    // Onslaught's Press the Gap (23 Dec): any real ally hit (kit or
    // plain -- the other branch below does the same) marks this slot
    // for the rest of the round, read generically by that node's own
    // registered modifier.
    if (edmg > 0) enemySlot.alliesHitCountThisRound = (enemySlot.alliesHitCountThisRound || 0) + 1;
    // Bug fix (31 Dec 2026), Bug 22: Guarded Strike (effect:guarded_strike,
    // modifiers.js) registers on this same hook with holders including
    // "ally" -- unconditional, matching the plain-ally branch's own copy of
    // this exact call below -- but a kit-bearing ally (Hadrian) returns out
    // of this branch before ever reaching that copy, so Guarded Strike (and
    // anything else registered on this hook for "ally") never fired for
    // him. Dispatched here too, same as the plain branch.
    runReactionHook("applyAndReact.onHitDealt", ally, "ally", { state, holder: ally, role: "ally" });
    // R2b (30 Nov, item 1): the enemy-as-defender onZeroDamage dispatch
    // -- mirrors applyAndReact's own ally-target branch (R1b, 28 Nov,
    // "the landed-but-zeroed half"), just for the enemy taking the hit
    // instead. No registry entry's holders include "enemy" for this
    // hook without also requiring COMBAT_UNIFY.R2, so this is a no-op
    // today, byte-identical. (onHitTaken itself is NOT added here --
    // grantSureFoundationCharge, just above when COMBAT_UNIFY.U3e is on,
    // already dispatches it generically for "enemy"; a second call here
    // would double-fire Sure Foundation.)
    const zeroDamageLinesKit = COMBAT_UNIFY.R2 && edmg === 0 ? runReactionHook("applyAndReact.onZeroDamage", creature, "enemy", { state, holder: creature, role: "enemy" }) : [];
    // Step 1f-iii §4: a reaction declares its own flavorLine (a function,
    // same declared-field convention as Hadrian's own actives already
    // use) when neither of the two existing lines fits -- e.g. Last
    // Bastion's retaliation ("answers the blow..."), distinct from both
    // "lands <ability> on" and "strikes". No existing caller declares
    // this field, so it's a pure addition.
    const lines = action.flavorLine
      ? [action.flavorLine(ally, creature, edmg)]
      : action.ability
        ? [`${ally.name} lands ${action.ability.name} on ${withThe(creature.name, false)} for ${edmg} damage.`]
        : [`${ally.name} strikes ${withThe(creature.name, false)} for ${edmg} damage.`];
    lines.push(...zeroDamageLinesKit, ...infusedLinesKit);
    let killed = false;
    if (enemySlot.hp <= 0 && enemySlot.alive) {
      lines.push(...killEnemyAsAlly(state, enemySlot));
      killed = true;
    }
    const runOnKillHooks = () => {
      for (const hookName of (action.hooks && action.hooks.onKill) || []) {
        PIPELINE_HOOKS[hookName]({ state, actor, target, ally, creature, action });
      }
    };
    if (!action.ability) {
      // basicCompanionAttackLegacy: the on-kill hook fires right away,
      // no splash to wait on.
      if (killed) runOnKillHooks();
      return { lines, damage: null };
    }
    // Crushing Blow/Groundbreaker: the on-kill hook fires once, AFTER
    // splash — resolveHadrianActiveDamage's caller (useHadrianActive)
    // collects "killed" across primary + splash and fires it there, not
    // here, same as the original's single killedAny flag. (useHadrianActive
    // itself still calls onHadrianKill directly today — see that
    // function's own comment on why splash isn't a second pipeline step.)
    return { lines, damage: null, killedPrimary: killed, baseAtk: dmgInfo.baseAtk, splashAtkMult: dmgInfo.splashAtkMult };
  }

  // Plain ally (no kit) — allyAggressiveActionLegacy.
  // Brace/Guarded Strike/Sure Foundation ON THE ENEMY: the one-shot
  // zero + Sure Foundation's immediate re-grant — see this file's header.
  consumeRetaliationDefBonus(creature, "enemy");
  grantSureFoundationCharge(creature, "enemy", { state, holder: creature, role: "enemy" });
  enemySlot.hp -= edmg;
  enemySlot.lastDamageType = allyInfusedDamageType(ally);
  const infusedLinesPlain = maybeApplyAllyInfusedStatus(ally, enemySlot, edmg);
  if (edmg > 0) enemySlot.alliesHitCountThisRound = (enemySlot.alliesHitCountThisRound || 0) + 1;
  // R2b (30 Nov, item 1): same enemy-as-defender onZeroDamage dispatch
  // as the kit branch above -- see that branch's own comment. (Here
  // grantSureFoundationCharge just above runs unconditionally, so
  // onHitTaken is already dispatched for "enemy" every time.)
  const zeroDamageLinesPlain = COMBAT_UNIFY.R2 && edmg === 0 ? runReactionHook("applyAndReact.onZeroDamage", creature, "enemy", { state, holder: creature, role: "enemy" }) : [];
  const lines = [`${ally.name} strikes ${withThe(creature.name, false)} for ${edmg} damage.`, ...zeroDamageLinesPlain, ...infusedLinesPlain];
  // Guarded Strike ON THE ALLY ITSELF: banks +2 Defense against whatever
  // hits this ally next — unconditional (no edmg > 0 guard in the
  // original, unlike the enemy/ally-as-target versions elsewhere in
  // this file).
  runReactionHook("applyAndReact.onHitDealt", ally, "ally", { state, holder: ally, role: "ally" });
  // Bug fix (2 Jan 2027), Bug 102: resolveKill (combat.js) reads
  // state.combat.activeIndex to know which enemy record died -- true
  // for every plain ally target today EXCEPT a familiar's own attack
  // (pickSummonAttackTarget, summons.js, sends it at a uniformly
  // random ALIVE enemy, not necessarily the active one). Calling
  // resolveKill directly here killed whichever enemy happened to be
  // active instead of the one that actually dropped to 0 -- the real
  // target stayed alive:true at 0 Health, a zombie slot, while a
  // still-living enemy got marked dead and paid out its reward/loot.
  // killEnemyAsAlly (companion.js) is this exact same "point
  // activeIndex at the real target first" dance, already built and
  // already used by the kit-bearing ally branch just above in this
  // same function -- the plain-ally branch (this one, shared by both
  // ordinary plain allies and every summon) was the one path that
  // never got it.
  if (enemySlot.hp <= 0 && enemySlot.alive) lines.push(...killEnemyAsAlly(state, enemySlot));
  return { lines, damage: null };
}

// ---- Orchestrator: a plain ally (no abilityKit — Kessa today)
// attacking the active enemy. Same signature/return shape as the old
// allyAggressiveAction (now allyAggressiveActionLegacy in combat.js), so
// the one real call site (resolveOneAllyAction, combat.js) keeps calling
// allyAggressiveAction(state, ally) by name, unchanged.
function allyAggressiveAction(state, ally) {
  const combat = state.combat;
  const enemySlot = combat.enemies[combat.activeIndex];
  if (!enemySlot || !enemySlot.alive) return [];
  const actor = makeAllyCombatant(ally);
  const target = makeEnemyCombatant(state, enemySlot, combat.activeIndex);
  const action = { kit: null, ability: null, formula: "allyPlain", delivery: allyBasicAttackDelivery(ally) };
  const ctx = { state, pendingAction: action, target };

  const chosen = chooseAction(actor, ctx);
  const targets = chooseTargets(actor, chosen, ctx);
  const hitInfo = rollToHit(actor, targets[0], chosen, ctx);
  if (!hitInfo.hit) return hitInfo.result.lines;

  const dmgInfo = calculateDamage(actor, targets[0], chosen, ctx, hitInfo);
  const result = applyAndReact(actor, targets[0], dmgInfo, ctx, chosen);
  return result.lines;
}

// ---- Orchestrator: a kit-bearing ally's (Hadrian's) fallback basic
// attack, when nothing in the kit is off cooldown. Same signature/return
// shape as the old basicCompanionAttack (now basicCompanionAttackLegacy
// in companion.js), so the one real call site (resolveCompanionAction)
// keeps calling basicCompanionAttack(state, ally, enemies) unchanged.
function basicCompanionAttack(state, ally, enemies) {
  const kit = ALLY_DEFS[ally.defId].abilityKit;
  const targetSlot = pickHadrianTarget(enemies);
  const actor = makeAllyCombatant(ally);
  const target = makeEnemyCombatant(state, targetSlot, state.combat.enemies.indexOf(targetSlot));
  const action = { kit, ability: null, veteranPct: veteranBonusPct(ally, kit), formula: kit.action.formula, hooks: kit.action.hooks, delivery: allyBasicAttackDelivery(ally) };
  const ctx = { state, pendingAction: action, target };

  const chosen = chooseAction(actor, ctx);
  const targets = chooseTargets(actor, chosen, ctx);
  const hitInfo = rollToHit(actor, targets[0], chosen, ctx);
  if (!hitInfo.hit) return hitInfo.result.lines;

  const dmgInfo = calculateDamage(actor, targets[0], chosen, ctx, hitInfo);
  const result = applyAndReact(actor, targets[0], dmgInfo, ctx, chosen);
  return result.lines;
}

// ---- Orchestrator: one of Hadrian's direct-damage Actives (Crushing
// Blow/Groundbreaker). Called from useHadrianActive (companion.js) after
// its own hit-roll-independent setup (cooldowns, taunts, self-buffs —
// none of which reach here). `enemies` is the same already-alive-
// filtered list useHadrianActive's own caller built (resolveCompanionAction) —
// threaded through as ctx.allEnemies so chooseTargets (step 2) can pick
// Groundbreaker's splash targets from it.
//
// Step 1g-ii §2a: splash used to be useHadrianActive's own private loop,
// writing enemy HP directly outside applyAndReact entirely. Now
// chooseTargets returns [primary, ...splash] for a packSplash action
// (ability.targeting === "packSplash", Groundbreaker only today), the
// PRIMARY alone gets a real hit roll (step 3) exactly as before, and
// every splash target reuses that hit's own baseAtk/splashAtkMult with
// NO hit roll of its own — same as always — but now runs through steps
// 4-5 (calculateDamage/applyAndReact) like any other hit, instead of a
// direct `e.hp -=`. Same damage number, same dice-roll order (none extra
// for splash, matching before), same kill order (loop order unchanged).
function resolveHadrianActiveDamage(state, ally, kit, ability, targetSlot, veteranPct, ascended, enemies) {
  const actor = makeAllyCombatant(ally);
  const target = makeEnemyCombatant(state, targetSlot, state.combat.enemies.indexOf(targetSlot));
  const action = { kit, ability, veteranPct, ascended, formula: "kitAllyAbility", hooks: kit.action.hooks, targeting: ability.targeting, delivery: allyBasicAttackDelivery(ally) };
  const ctx = { state, pendingAction: action, target, allEnemies: enemies };

  const chosen = chooseAction(actor, ctx);
  const targets = chooseTargets(actor, chosen, ctx);
  const hitInfo = rollToHit(actor, targets[0], chosen, ctx);
  if (!hitInfo.hit) return { lines: hitInfo.result.lines, hit: false };

  const dmgInfo = calculateDamage(actor, targets[0], chosen, ctx, hitInfo);
  const result = applyAndReact(actor, targets[0], dmgInfo, ctx, chosen);
  const lines = [...result.lines];
  let killedAny = !!result.killedPrimary;
  for (const splashTarget of targets.slice(1)) {
    const splashAction = {
      kit, ability, baseAtk: result.baseAtk, splashAtkMult: result.splashAtkMult,
      formula: "kitAllyAbilitySplash", hooks: kit.action.hooks,
      // Tyler, 18 Dec: the splash inherits the triggering (primary)
      // hit's own delivery, not a separate decision -- it's the same
      // blow's shockwave, not an independent attack.
      delivery: action.delivery,
      flavorLine: (a, creature, edmg) => `The blow's shockwave catches ${withThe(creature.name, false)} for ${edmg} damage.`,
    };
    const splashDmgInfo = calculateDamage(actor, splashTarget, splashAction, ctx, null);
    // useHadrianActiveLegacy's own order, preserved exactly: the accuracy
    // debuff on a splash target is unconditional, applied BEFORE this
    // target's own hp<=0 kill check -- never gated on whether this hit is
    // about to kill it (unlike the PRIMARY's debuff, still gated on
    // survival below, in useHadrianActive itself). Doing it here, between
    // steps 4 and 5, keeps that ordering: applyAndReact (step 5) is what
    // may resolve the kill and, if this is the last enemy standing, end
    // the fight (state.combat -> null) -- which must happen AFTER, not
    // before, this debuff write.
    if (ability.accuracyDebuff) applyGroundbreakerAccuracyDebuff(state, splashTarget.store, ability.accuracyDebuff, ability.accuracyDebuffTurns);
    const splashResult = applyAndReact(actor, splashTarget, splashDmgInfo, ctx, splashAction);
    lines.push(...splashResult.lines);
    if (splashResult.killedPrimary) killedAny = true;
  }
  return { lines, hit: true, killedAny, baseAtk: result.baseAtk, splashAtkMult: result.splashAtkMult };
}

// ---- Orchestrator: Last Bastion's automatic retaliation (step 1f-iii
// §4) -- a kit-bearing ally striking back at whichever enemy just hit
// it, every time (no to-hit roll, action.toHit: "none", matching
// maybeCompanionRetaliateLegacy's own unconditional math exactly),
// through steps 2-5 with the target fixed to the attacker. Called from
// companion.js's own maybeCompanionRetaliate, which keeps "is this ally
// even eligible" and the attacker-to-enemy-slot lookup outside the
// pipeline -- the same shape every other ally orchestrator's own
// target/eligibility resolution already has (resolveCompanionAction's
// own AI tree, pickHadrianTarget, ...). `kit` is passed through on the
// action object as plain data (read by hadrianOnKill's own hook, never
// branched on) -- the same already-disclosed exception 1f-i's own
// applyAndReactAllyActor comment covers.
function resolveCompanionRetaliation(state, ally, kit, enemyIdx) {
  const record = state.combat.enemies[enemyIdx];
  const actor = makeAllyCombatant(ally);
  const target = makeEnemyCombatant(state, record, enemyIdx);
  const action = {
    kit, formula: "allyRetaliate", hooks: kit.action.hooks, veteranPct: veteranBonusPct(ally, kit),
    toHit: "none", isReaction: true,
    delivery: "melee", // Tyler, 18 Dec: a retaliation strike is always melee
    flavorLine: (a, c, edmg) => `${a.name} answers the blow, retaliating against ${withThe(c.name, false)} for ${edmg} damage.`,
  };
  const ctx = { state, pendingAction: action, target };

  const chosen = chooseAction(actor, ctx);
  const targets = chooseTargets(actor, chosen, ctx);
  const hitInfo = rollToHit(actor, targets[0], chosen, ctx);
  if (!hitInfo.hit) return hitInfo.result.lines; // dead code today (toHit: "none" always hits) -- kept for the same defensive-shape reason chooseAction's own null-return is.

  const dmgInfo = calculateDamage(actor, targets[0], chosen, ctx, hitInfo);
  const result = applyAndReact(actor, targets[0], dmgInfo, ctx, chosen);
  return result.lines;
}

// ---- Orchestrator: Riposte, generalized for an ally wearer (step 1f-iii
// §4) -- a free 0.5x follow-up when the enemy that just attacked this
// ally missed, through steps 2-5 with the target fixed to the attacker.
// No to-hit roll (action.toHit: "none", matching riposteCounterByAlly
// OnEnemyLegacy's own unconditional math exactly). Called from combat.js's
// own riposteCounterByAllyOnEnemy, which keeps "does this ally even
// have Riposte, is it capped" eligibility outside the pipeline.
function resolveRiposteCounterByAllyOnEnemy(state, ally, enemySlot) {
  const idx = state.combat.enemies.indexOf(enemySlot);
  const actor = makeAllyCombatant(ally);
  const target = makeEnemyCombatant(state, enemySlot, idx);
  const action = {
    formula: "riposteCounterAlly",
    toHit: "none", isReaction: true,
    delivery: "melee", // Tyler, 18 Dec: a riposte counter is always melee
    flavorLine: (a, c, edmg) => `${a.name} seizes the opening — a free riposte on ${withThe(c.name, false)} for ${edmg} damage.`,
  };
  const ctx = { state, pendingAction: action, target };

  const chosen = chooseAction(actor, ctx);
  const targets = chooseTargets(actor, chosen, ctx);
  const hitInfo = rollToHit(actor, targets[0], chosen, ctx);
  if (!hitInfo.hit) return hitInfo.result.lines; // dead code today (toHit: "none" always hits).

  const dmgInfo = calculateDamage(actor, targets[0], chosen, ctx, hitInfo);
  const result = applyAndReact(actor, targets[0], dmgInfo, ctx, chosen);
  return result.lines;
}

// ---- Step 5, reaction tail: an enemy wearer's counter-attack landing
// on the PLAYER (Riposte/Arena Riposte, step 1f-iii §4). A dedicated
// function, not a few extra gates threaded into the body above, because
// that body carries real basic-attack-only side effects neither
// riposteCounterOnPlayerLegacy nor the original arenaRiposteCounterOnPlayer
// ever had: a Guarded Strike grant, Serrated Opening/Marked Target/
// Duelist's Measure procs, Mercy of the Veil, and the abilityCtx-driven
// verb/inflict/healOnHitPct branches. This tail is exactly those two
// originals' own shared remainder: mitigate, set playerLastHitType,
// build the one flavor line, check for defeat/downed -- nothing else.
function applyAndReactReactionOnPlayer(actor, target, dmgInfo, ctx, action) {
  const state = ctx.state;
  const creature = actor.ref.creatureObj;
  // Formation spec v0.1 step 3 (18 Dec): Riposte/Arena Riposte are melee
  // counters by definition (step 2 already gated them to never fire off
  // a spell-delivery hit) -- "melee" here isn't a guess, it's the one
  // delivery this reaction can ever carry.
  const hitResult = mitigateAndApplyHitOnPlayer(state, dmgInfo.edmg, dmgInfo.kind, "melee", "physical"); // Skrel (23 Dec): every riposte/arena-riposte formula is a flat physical counter by definition (this function's own header), never Fire
  const edmg = hitResult.edmg;
  // Damage Types v2 (off by default): record the real resolved damage
  // type for the injury roll instead of the hardcoded "physical" every
  // riposte/arena-riposte formula's own `kind` already reported --
  // re-derived here the same way calculateDamage's own riposte formulas
  // resolved it in step 4 (resolveDamageType is pure, so re-deriving
  // from the same inputs is safe).
  if (edmg > 0) {
    state.combat.player.playerLastHitType = DAMAGE_TYPES_V2
      ? resolveDamageType(action, equipmentWeaponDamageType(creature), creature.attackType, creature.elementType)
      : "physical"; // Injury System v0.2
  }
  const lines = [action.flavorLine(creature, edmg), ...hitResult.absorbLines];
  if (state.health <= 0) {
    const defeatMsg = resolvePlayerDefeatOrDowned(state);
    if (defeatMsg) lines.push(defeatMsg);
  }
  return { lines, damage: edmg };
}

// ---- Step 5, reaction tail: an enemy wearer's counter-attack landing
// on an ALLY (riposteCounterByEnemyOnAlly, step 1f-iii §4). Dedicated,
// same reasoning as applyAndReactReactionOnPlayer just above --
// riposteCounterByEnemyOnAllyLegacy's own tail is a flat 0-floor
// subtraction + killAlly, nothing else: no ally protection
// interceptions, no Companion Ability Engine mitigation, no Last
// Bastion retaliation chaining off of it, all of which the ordinary
// ally-target body below has.
function applyAndReactReactionOnAlly(actor, target, dmgInfo, ctx, action) {
  const state = ctx.state;
  const creature = actor.ref.creatureObj;
  const ally = target.ref;
  const edmg = dmgInfo.edmg;
  ally.health = Math.max(0, ally.health - edmg);
  const lines = [action.flavorLine(creature, ally, edmg)];
  // Bugfix (12 Dec): a riposte's own dmgInfo.kind is the literal string
  // "physical" (actions.js's riposteCounterEnemyOnAlly, hardcoded) --
  // under DAMAGE_TYPES_V2 that's a FAMILY name, not a leaf type, so it
  // isn't a key resolveFadingHit's own group table recognizes either;
  // resolveAllyHitDamageType re-derives the real leaf type (one of
  // blunt/slashing/piercing, same as any other physical-family hit)
  // instead.
  lines.push(...resolveAllyHitOutcome(state, ally, resolveAllyHitDamageType(action, creature)).lines);
  return { lines, damage: null };
}

// ---- Step 5, reaction tail: the PLAYER's own Riposte (maybeRiposte)
// landing on an ENEMY (step 1f-iii §4). The original's own tail, moved
// verbatim: write the damage, plain resolveKill if it's lethal -- no
// activeIndex dance (unlike a DOT tick, maybeRiposte's own `creature`
// argument is always whichever enemy is currently active, by
// construction of every one of its call sites, so there's never a
// "redirect back" to do).
// action.deferKillCheck (Spell Echo, found while scoping audit rule
// P1): useElementAbility is "the one player action shape where
// applyAndReact does not resolve the kill itself" (applyAndReactPlayerActor's
// own header) -- its own unconditional `if (state.combat.hp <= 0)`
// check, AFTER both the main cast and a possible echo, is the single
// place that covers either hit killing the creature. A reaction that
// resolved its own kill here too would call resolveKill a second time
// for the same death.
function applyAndReactReactionOnEnemy(actor, target, dmgInfo, ctx, action) {
  const state = ctx.state;
  const enemySlot = target.store;
  const creature = target.ref.creatureObj;
  const edmg = dmgInfo.edmg;
  enemySlot.hp -= edmg;
  enemySlot.lastDamageType = dmgInfo.kind;
  const lines = [action.flavorLine(creature, edmg)];
  if (action.deferKillCheck) return { lines };
  if (enemySlot.hp <= 0 && enemySlot.alive) lines.push(...resolveKill(state, creature));
  return { lines };
}

// ---- Step 5, reaction tail: Mirror Soul's own reflection (step 1f-iii
// §4). calculateDamage already computed `reflected` (the one randInt
// draw, same order as before); this is exactly what used to run inline
// there under `shortCircuit: true`, just moved to step 5 so the HP
// write/kill resolution happens in the one place this pipeline makes
// that change, same as every other reaction.
function applyAndReactMirrorSoul(actor, reflected, ctx) {
  const state = ctx.state;
  const creature = actor.ref.creatureObj;
  if (reflected > 0) {
    // Mirror Soul's own HP write and kill resolution target the
    // ATTACKER (actor), not the player this pipeline call is otherwise
    // resolving for -- actor.store is this creature's own slot, so
    // writing through it is correct regardless of which enemy is
    // "active" right now.
    actor.store.hp -= reflected;
    actor.store.lastDamageType = creature.element;
    const lines = [`Mirror Soul turns ${withThe(creature.name, false)}'s spell back on it, for ${reflected} damage.`];
    if (actor.store.hp <= 0) lines.push(...resolveKill(state, creature));
    return { lines, damage: 0 };
  }
  return { lines: [`Mirror Soul readies itself, but there's nothing in the spell worth turning aside.`], damage: 0 };
}

// ---- Step 5, DOT tick dispatcher (step 1f-iv §5) -- a tick's actor and
// target are the same combatant (see calculateDamage's own isTick guard
// above), so the only real choice left is which kind of combatant is
// taking it; each tail below is exactly what that kind's own inline
// "write the damage, maybe resolve a kill/defeat" block already did.
function applyAndReactTick(actor, target, dmgInfo, ctx, action) {
  if (target.kind === "enemy") return applyAndReactTickOnEnemy(actor, target, dmgInfo, ctx, action);
  if (target.kind === "player") return applyAndReactTickOnPlayer(actor, target, dmgInfo, ctx, action);
  if (target.kind === "ally") return applyAndReactTickOnAlly(actor, target, dmgInfo, ctx, action);
  throw new Error(`applyAndReactTick(): target kind "${target.kind}" not supported.`);
}

// Moved verbatim out of beginTurn's own enemy burn/bleed blocks: write
// the damage, and if it drops this enemy's HP to 0 or below, resolve
// the kill with the exact same combat.activeIndex redirect those blocks
// already did (become the dying enemy so resolveKill's own flavor/loot
// resolves for the right creature, then redirect back to whichever
// enemy the player is actually fighting if a DIFFERENT one just died).
// `killed`/`comboEnded` let the caller replicate its own `continue` (burn
// only) and early `return lines` (both) exactly, since those live in
// beginTurn's loop, not here.
function applyAndReactTickOnEnemy(actor, target, dmgInfo, ctx, action) {
  const state = ctx.state;
  const combat = state.combat;
  const enemySlot = target.store;
  const creature = target.ref.creatureObj;
  const i = target.index;
  const edmg = dmgInfo.edmg;
  enemySlot.hp -= edmg;
  enemySlot.lastDamageType = dmgInfo.kind;
  const lines = [action.flavorLine(creature, edmg)];
  let killed = false, comboEnded = false;
  if (enemySlot.hp <= 0 && enemySlot.alive) {
    combat.activeIndex = i;
    lines.push(...resolveKill(state, creature));
    killed = true;
    if (!state.combat) return { lines, killed, comboEnded: true };
    if (i !== action.playerTargetIndex && combat.enemies[action.playerTargetIndex] && combat.enemies[action.playerTargetIndex].alive) {
      combat.activeIndex = action.playerTargetIndex;
    }
  }
  return { lines, killed, comboEnded };
}

// Moved verbatim out of tickPlayerStatuses's own "if (dmg > 0)" block --
// applyPlayerDamage (not the full mitigateAndApplyHitOnPlayer pipeline a
// reaction uses: a status tick was never mitigated by Shield Wall/etc.,
// and never showed Temporary Health absorb lines either, both preserved
// here exactly), then the same resolvePlayerDefeatOrDowned call and
// dungeon-rescue-ends-combat check the original made.
function applyAndReactTickOnPlayer(actor, target, dmgInfo, ctx, action) {
  const state = ctx.state;
  const combat = state.combat;
  const edmg = dmgInfo.edmg;
  // Marksman's Patient Draw (23 Dec): a status tick (Burning/Poison/...)
  // counts as "being hit" too, same as mitigateAndApplyHitOnPlayer's own
  // identical write -- this function only ever runs from tickPlayerStatuses'
  // own "if (dmg > 0)" block (see this function's own header comment), so
  // no extra edmg>0 guard is needed here.
  combat.player.tookDamageThisRound = true;
  // Bug fix (31 Dec 2026), Bug 16, Endure the Storm: isTick marks
  // this as the one real DoT-on-player call site, the only caller
  // allowed to hit applyPlayerDamage's own double-Plating-efficiency
  // branch.
  applyPlayerDamage(state, edmg, { isTick: true });
  // Damage Types v2 (off by default): the status's own resolved damage
  // type (new roster), not dmgInfo.kind's old-roster statusDamageType
  // value -- see resolveStatusDamageType's own comment.
  combat.player.playerLastHitType = DAMAGE_TYPES_V2 ? resolveStatusDamageType(action.key, STATUS_EFFECTS[action.key]) : dmgInfo.kind;
  const lines = [action.flavorLine(edmg)];
  let comboEnded = false;
  if (state.health <= 0) {
    const dotDefeatMsg = resolvePlayerDefeatOrDowned(state);
    if (dotDefeatMsg) lines.push(dotDefeatMsg);
    if (!state.combat) comboEnded = true;
  }
  return { lines, comboEnded };
}

// Moved verbatim out of tickAllyStatuses's own "if (dmg > 0)" block --
// the same arena non-lethal floor a direct hit on an ally already
// respects, then killAlly if this tick was the kill.
function applyAndReactTickOnAlly(actor, target, dmgInfo, ctx, action) {
  const state = ctx.state;
  const ally = target.ref;
  // Item 5 (23 Dec): same consumeTempHealthBuffer the direct-hit ally path
  // and applyPlayerDamage's own tick handling (applyAndReactTickOnPlayer)
  // both use -- a no-op today, same reasoning as the direct-hit site.
  const tempResult = consumeTempHealthBuffer(ally, dmgInfo.edmg, `${ally.name}'s`);
  const edmg = tempResult.remaining;
  const arenaFloor = state.combat && state.combat.isArenaFight && !state.combat.arenaLethal ? 1 : 0;
  ally.health = Math.max(arenaFloor, ally.health - edmg);
  const lines = [action.flavorLine(ally.name, edmg), ...tempResult.lines];
  // Phase 4 4a: same V2-aware damage-type resolution as
  // applyAndReactTickOnPlayer's own identical line above -- a tick's
  // real damage type (for the injury roll, DAMAGE_TYPE_TO_INJURY_GROUP)
  // comes from resolveStatusDamageType under the switch, not dmgInfo.kind.
  const tickDamageType = DAMAGE_TYPES_V2 ? resolveStatusDamageType(action.key, STATUS_EFFECTS[action.key]) : dmgInfo.kind;
  lines.push(...resolveAllyHitOutcome(state, ally, tickDamageType).lines);
  return { lines };
}

// ---- Orchestrators: DOT ticks (step 1f-iv §5) -- "through steps 4-5"
// only, per the handoff's own wording: no chooseAction/chooseTargets/
// rollToHit call, since a tick is never chosen and never rolls to hit
// (toHit: "none" is this action's declared shape, for the same reason
// every other reaction declares one, even though nothing here actually
// calls rollToHit to read it). Each orchestrator's own caller
// (beginTurn/tickPlayerStatuses/tickAllyStatuses) keeps owning whether
// the tick runs at all, decrementing turnsLeft, and deleting an expired
// status -- exactly where those already lived.
function resolveEnemyDotTick(state, enemySlot, index, formula, flavorLine, playerTargetIndex, rawDmg, key) {
  const combatant = makeEnemyCombatant(state, enemySlot, index);
  const action = { isTick: true, toHit: "none", formula, flavorLine, playerTargetIndex, rawDmg, key };
  const ctx = { state };
  const dmgInfo = calculateDamage(combatant, combatant, action, ctx, null);
  return applyAndReact(combatant, combatant, dmgInfo, ctx, action);
}

function resolvePlayerDotTick(state, key, rawDmg, entryName) {
  const combatant = makePlayerCombatant(state);
  const action = { isTick: true, toHit: "none", formula: "tickStatusPlayer", key, rawDmg, flavorLine: (edmg) => `${entryName} saps ${edmg} health.` };
  const ctx = { state };
  const dmgInfo = calculateDamage(combatant, combatant, action, ctx, null);
  if (dmgInfo.edmg <= 0) return { lines: [], comboEnded: false };
  return applyAndReact(combatant, combatant, dmgInfo, ctx, action);
}

function resolveAllyDotTick(state, ally, key, rawDmg, entryName) {
  const combatant = makeAllyCombatant(ally);
  const action = { isTick: true, toHit: "none", formula: "tickStatusAlly", key, rawDmg, flavorLine: (allyName, edmg) => `${entryName} saps ${allyName}'s health for ${edmg}.` };
  const ctx = { state };
  const dmgInfo = calculateDamage(combatant, combatant, action, ctx, null);
  if (dmgInfo.edmg <= 0) return { lines: [] };
  return applyAndReact(combatant, combatant, dmgInfo, ctx, action);
}

// ---- Orchestrator: the PLAYER's own Riposte, landing on an ENEMY (step
// 1f-iii §4, completed after 1f-iv) -- a free riposteMultiplier-scaled
// (0.5x base, 0.75x White Watch 4pc, x1.5 Clash of Steel) follow-up
// whenever the ENEMY's own retaliation this round dealt zero damage.
// rollToHitPlayerActor is reused AS-IS here, through the top-level
// rollToHit dispatch -- its entire body is the one accuracy-vs-agility
// check maybeRiposteLegacy (the original, before this migration) always
// made, with no extra baggage to leak, unlike calculateDamagePlayerActor/
// applyAndReactPlayerActor (see calculateDamage/applyAndReact's own
// isReaction guards for actor.kind === "player" for why those two get
// a dedicated formula/tail instead). Called from combat.js's own
// maybeRiposte, which keeps "does the player even have Riposte, is the
// target already dead" eligibility outside the pipeline.
function resolveRiposteCounterPlayer(state, creature) {
  // Bug fix (2 Jan 2027), Bug 52: same stale-actionIdInFlight gap as
  // playerAttack/useElementAbility's own Bug 12 fix above -- this free
  // strike runs its own real toHit:"roll" check (rollToHit ->
  // rollToHitPlayerActor's own rollToHit.attacker hook, just above)
  // without ever touching actionIdInFlight itself, so a leftover
  // "aimed_shot" stamp from an earlier Aimed Shot cast stayed set
  // (nothing overwrites it between that cast and this reaction) and
  // silently handed Aimed Shot's own +15/+18 Accuracy (modifiers.js's
  // tree:marksman:aimed_shot_accuracy) to this unrelated free strike's
  // own hit roll too. Stamped with this reaction's own identity here,
  // same convention as every other real action.
  state.combat.player.actionIdInFlight = "riposte";
  // Bug fix (2 Jan 2027), Bug 64: same stale-flag shape as the
  // actionIdInFlight leak just above, but for Grim Harvest's own
  // wasConcealedThisAttack -- that flag is only ever CLEARED by
  // grimHarvestOnKill itself (modifiers.js), which only runs on an
  // actual kill, so a Concealed attack that didn't kill left it true
  // indefinitely, and this free strike's own later kill (applyAndReact
  // below) wrongly inherited the stale "it was a Concealed hit"
  // reward. A free strike never breaks or interacts with Concealment
  // (see Shrouded Execution/Grim Harvest's own doc) -- cleared here,
  // before this reaction's own kill can dispatch, same as every real
  // action already does at rollPlayerDamageCoreForPipeline.
  state.combat.player.wasConcealedThisAttack = false;
  const actor = makePlayerCombatant(state);
  const target = findEnemyCombatant(state, creature);
  const action = {
    formula: "riposteCounterPlayer",
    toHit: "roll", isReaction: true,
    missLine: (state, creature) => [`You seize the opening, but the riposte doesn't land.`],
    flavorLine: (creature, edmg) => `You seize the opening — a free riposte for ${edmg} damage.`,
  };
  const ctx = { state, pendingAction: action, target };

  const chosen = chooseAction(actor, ctx);
  const targets = chooseTargets(actor, chosen, ctx);
  const hitInfo = rollToHit(actor, targets[0], chosen, ctx);
  if (!hitInfo.hit) return hitInfo.result.lines;

  const dmgInfo = calculateDamage(actor, targets[0], chosen, ctx, hitInfo);
  const result = applyAndReact(actor, targets[0], dmgInfo, ctx, chosen);
  return result.lines;
}

// Skirmisher's Countercut (23 Dec): the tree-passive sibling of
// resolveRiposteCounterPlayer just above -- same shape (steps 2-5
// only, toHit:"roll" so it's still a real accuracy check, matching
// riposteCounterPlayerLegacy's own precedent exactly), but at
// Countercut's own rank% (or 100% under Untouchable) instead of
// riposteMultiplier(state), and deliberately NOT running through
// calculateLateOutgoingMultiplier's "clashOfSteel" group or White
// Watch's own stacking Defense grant -- those are Riposte-gear-
// specific synergies, not something a tree passive should also
// trigger. Called from maybeRiposte once it's decided Countercut, not
// Riposte, is the stronger of the two this instance.
function resolveCountercutCounterPlayer(state, creature, pct) {
  // Bug fix (2 Jan 2027), Bug 52: same actionIdInFlight leak as
  // resolveRiposteCounterPlayer just above -- see that function's own
  // comment.
  state.combat.player.actionIdInFlight = "countercut";
  // Bug fix (2 Jan 2027), Bug 64: same wasConcealedThisAttack leak as
  // resolveRiposteCounterPlayer above -- see that function's own
  // comment.
  state.combat.player.wasConcealedThisAttack = false;
  const actor = makePlayerCombatant(state);
  const target = findEnemyCombatant(state, creature);
  const action = {
    formula: "countercutCounterPlayer",
    toHit: "roll", isReaction: true, countercutPct: pct,
    missLine: (state, creature) => [`You try to strike back, but the opening closes too fast.`],
    flavorLine: (creature, edmg) => `You strike back on the opening -- Countercut lands for ${edmg} damage.`,
  };
  const ctx = { state, pendingAction: action, target };

  const chosen = chooseAction(actor, ctx);
  const targets = chooseTargets(actor, chosen, ctx);
  const hitInfo = rollToHit(actor, targets[0], chosen, ctx);
  if (!hitInfo.hit) return hitInfo.result.lines;

  const dmgInfo = calculateDamage(actor, targets[0], chosen, ctx, hitInfo);
  const result = applyAndReact(actor, targets[0], dmgInfo, ctx, chosen);
  return result.lines;
}

// Lancer's Set the Spear (23 Dec): "when an enemy uses a charge or
// pounce on you, counter-hit it first" -- the same shape as
// resolveCountercutCounterPlayer just above, called from rollToHit's
// own enemy-vs-player branch (combat.js dispatches through here) right
// after the enemy's chosen ability is known (abilityCtx.chargeOrPounce)
// and BEFORE that attack's own to-hit roll, so the counter genuinely
// lands first. Not gated by nonPlayerRiposteCapAllows/once-per-round --
// the doc gives Set the Spear no such cap, and each chargeOrPounce
// ability already carries its own cooldown, which is the only real
// throttle on how often this can fire.
// Returns {lines, killed} -- killed is true the moment this counter
// itself ends the fight (last enemy down) or drops THIS specific
// attacker, same "killedAnywhere" shape the crash-bug fix's own
// resolvePlayerSplashTargets established, so the caller
// (resolveEnemyAttackOnPlayer) can skip the now-moot attack roll and
// guard state.combat the same way triggerRowTrap's own killed flag
// already lets it.
function resolveSetTheSpearCounter(state, creature, pct) {
  // Bug fix (2 Jan 2027), Bug 52: same actionIdInFlight leak as
  // resolveRiposteCounterPlayer above -- see that function's own
  // comment.
  state.combat.player.actionIdInFlight = "set_the_spear";
  // Bug fix (2 Jan 2027), Bug 64: same wasConcealedThisAttack leak as
  // resolveRiposteCounterPlayer above -- see that function's own
  // comment.
  state.combat.player.wasConcealedThisAttack = false;
  const actor = makePlayerCombatant(state);
  const target = findEnemyCombatant(state, creature);
  const action = {
    formula: "setTheSpearCounter",
    toHit: "roll", isReaction: true, setTheSpearPct: pct,
    missLine: (state, creature) => [`You set your spear, but ${withThe(creature.name, false)} is too quick.`],
    flavorLine: (creature, edmg) => `You set your spear and strike first -- Set the Spear lands for ${edmg} damage.`,
  };
  const ctx = { state, pendingAction: action, target };

  const chosen = chooseAction(actor, ctx);
  const targets = chooseTargets(actor, chosen, ctx);
  const hitInfo = rollToHit(actor, targets[0], chosen, ctx);
  if (!hitInfo.hit) return { lines: hitInfo.result.lines, killed: false };

  const dmgInfo = calculateDamage(actor, targets[0], chosen, ctx, hitInfo);
  const result = applyAndReact(actor, targets[0], dmgInfo, ctx, chosen);
  const slot = state.combat && state.combat.enemies.find((e) => e.creatureObj === creature);
  const killed = !state.combat || !slot || !slot.alive || slot.hp <= 0;
  return { lines: result.lines, killed };
}

// ---- Orchestrator: Spell Echo, landing on an ENEMY (found while
// scoping audit rule P1) -- a 0.2x/0.4x chance for a second casting at
// half the first casting's own already-mitigated damage, through steps
// 4-5 only (toHit: "none", via rollToHit's own isReaction/toHit==="none"
// guard, so no real accuracy check -- the original never had one).
// deferKillCheck: true, since useElementAbility's own unconditional
// "if (state.combat.hp <= 0)" check (right after this call, same as
// before) is still the one place that resolves either hit's kill --
// see applyAndReactReactionOnEnemy's own header for why. Called from
// useElementAbility, which keeps its own gate (hasEffect/chance roll)
// outside the pipeline.
// ---- Orchestrator: Kabal Inquisitor's Reflective Counter (24 Dec, Mage
// advanced) -- "when Counterspell cancels an ability, its user takes
// 50/80% of that ability's damage." Same shape as resolveSpellEchoOnEnemy
// just below (flat fraction of a pre-computed damage number, through
// steps 4-5 only, no accuracy roll) -- `power` is computed by the
// caller (resolveEnemySingleTargetAttempt, combat.js) at the point
// Counterspell cancels the ability, since no real target/hit exists yet
// to mitigate against.
function resolveReflectiveCounter(state, creature, power, pct) {
  const actor = makePlayerCombatant(state);
  const target = findEnemyCombatant(state, creature);
  const action = {
    formula: "reflectiveCounterReaction",
    toHit: "none", isReaction: true,
    castDamageDealt: power, echoMultiplier: pct, elementKey: "physical",
    flavorLine: (creature, edmg) => `Reflective Counter turns the cancelled casting back on ${withThe(creature.name, false)} for ${edmg} damage.`,
  };
  const ctx = { state, pendingAction: action, target };

  const chosen = chooseAction(actor, ctx);
  const targets = chooseTargets(actor, chosen, ctx);
  const hitInfo = rollToHit(actor, targets[0], chosen, ctx);
  if (!hitInfo.hit) return hitInfo.result.lines; // dead code: toHit "none" always hits

  const dmgInfo = calculateDamage(actor, targets[0], chosen, ctx, hitInfo);
  const result = applyAndReact(actor, targets[0], dmgInfo, ctx, chosen);
  return result.lines;
}

function resolveSpellEchoOnEnemy(state, creature, castDamageDealt, elementKey) {
  const actor = makePlayerCombatant(state);
  const target = findEnemyCombatant(state, creature);
  const action = {
    formula: "spellEchoReaction",
    toHit: "none", isReaction: true, deferKillCheck: true,
    castDamageDealt, elementKey,
    flavorLine: (creature, edmg) => `The spell echoes — a second casting lands for ${edmg} damage.`,
  };
  const ctx = { state, pendingAction: action, target };

  const chosen = chooseAction(actor, ctx);
  const targets = chooseTargets(actor, chosen, ctx);
  const hitInfo = rollToHit(actor, targets[0], chosen, ctx);
  if (!hitInfo.hit) return hitInfo.result.lines; // dead code: toHit "none" always hits

  const dmgInfo = calculateDamage(actor, targets[0], chosen, ctx, hitInfo);
  const result = applyAndReact(actor, targets[0], dmgInfo, ctx, chosen);
  return result.lines;
}

// ---- Orchestrator: Old Magic (24 Dec, Bruise advanced) -- every one of
// its own "also deal a fraction of some other damage number, through
// steps 4-5 only, no accuracy roll" effects (Twin Casting's automatic
// elemental-cast repeat, Recollection/Grand Recollection's manual
// recast of a past elemental hit, Flicker of the Old Ways/Improvised
// Rune's elemental proc riding a MELEE hit) share this one orchestrator,
// a thin generalization of resolveSpellEchoOnEnemy just above --
// action.echoMultiplier (actions.js's own spellEchoReaction, generalized
// the same call) picks the fraction instead of a hardcoded 0.5.
// deferKillCheck: true for the same reason resolveSpellEchoOnEnemy's own
// header gives -- the CALLER still owns the one real kill check for its
// own main hit, immediately after calling this.
function resolveOldMagicElementalProc(state, creature, baseDamage, pct, elementKey, flavorLine) {
  if (!(baseDamage > 0) || !state.combat) return [];
  const actor = makePlayerCombatant(state);
  const target = findEnemyCombatant(state, creature);
  const action = {
    formula: "spellEchoReaction",
    toHit: "none", isReaction: true, deferKillCheck: true,
    castDamageDealt: baseDamage, elementKey, echoMultiplier: pct, isOldMagicEcho: true,
    flavorLine: flavorLine || ((c, edmg) => `A trace of ${ELEMENTS[elementKey].name.toLowerCase()} lashes out for ${edmg} more damage.`),
  };
  const ctx = { state, pendingAction: action, target };
  const chosen = chooseAction(actor, ctx);
  const targets = chooseTargets(actor, chosen, ctx);
  const hitInfo = rollToHit(actor, targets[0], chosen, ctx);
  if (!hitInfo.hit) return hitInfo.result.lines; // dead code: toHit "none" always hits
  const dmgInfo = calculateDamage(actor, targets[0], chosen, ctx, hitInfo);
  const result = applyAndReact(actor, targets[0], dmgInfo, ctx, chosen);
  return result.lines;
}

// ---- Orchestrator: Riposte, generalized for an enemy wearer (step
// 1f-iii §4) -- a free 0.5x follow-up when the PLAYER's own attack
// misses, through steps 2-5 with the target fixed to the player. A
// bare acc-vs-agility roll (action.toHit: "simple", added to rollToHit
// specifically for this -- no extra accuracy bonuses, no evasion/
// Guardian Spirit/Timeless Guard, matching riposteCounterOnPlayerLegacy's
// own check exactly). Called from combat.js's own riposteCounterOnPlayer,
// which keeps "does this creature even have Riposte, is it capped"
// eligibility outside the pipeline.
function resolveRiposteCounterOnPlayer(state, creature) {
  const actor = findEnemyCombatant(state, creature);
  const target = makePlayerCombatant(state);
  const action = {
    formula: "riposteCounterEnemy",
    toHit: "simple", isReaction: true,
    missLine: (c) => `${withThe(c.name, true)} seizes the opening, but the riposte doesn't land.`,
    flavorLine: (c, edmg) => `${withThe(c.name, true)} seizes the opening — a free riposte for ${edmg} damage.`,
  };
  const ctx = { state, pendingAction: action, target };

  const chosen = chooseAction(actor, ctx);
  const targets = chooseTargets(actor, chosen, ctx);
  const hitInfo = rollToHit(actor, targets[0], chosen, ctx);
  if (!hitInfo.hit) return hitInfo.result.lines;

  const dmgInfo = calculateDamage(actor, targets[0], chosen, ctx, hitInfo);
  const result = applyAndReact(actor, targets[0], dmgInfo, ctx, chosen);
  return result.lines;
}

// ---- Orchestrator: Arena Riposte, for an enemy wearer with the
// counterOnSuccessfulHit passive (step 1f-iii §4) -- a counter-strike at
// the ability's own declared multiplier (default 0.8x) when the PLAYER's
// attack LANDS, through steps 2-5, target fixed to the player. No to-hit
// roll (action.toHit: "none", matching arenaRiposteCounterOnPlayerLegacy's
// own unconditional math). Called from combat.js's own
// arenaRiposteCounterOnPlayer, which keeps the passive lookup and its own
// cooldown/cap bookkeeping outside the pipeline.
function resolveArenaRiposteCounterOnPlayer(state, creature, mult) {
  const actor = findEnemyCombatant(state, creature);
  const target = makePlayerCombatant(state);
  const action = {
    formula: "arenaRiposteEnemy", mult,
    toHit: "none", isReaction: true,
    flavorLine: (c, edmg) => `${withThe(c.name, true)} turns the blow aside and answers with a counter for ${edmg} damage.`,
  };
  const ctx = { state, pendingAction: action, target };

  const chosen = chooseAction(actor, ctx);
  const targets = chooseTargets(actor, chosen, ctx);
  const hitInfo = rollToHit(actor, targets[0], chosen, ctx);
  if (!hitInfo.hit) return hitInfo.result.lines; // dead code today (toHit: "none" always hits).

  const dmgInfo = calculateDamage(actor, targets[0], chosen, ctx, hitInfo);
  const result = applyAndReact(actor, targets[0], dmgInfo, ctx, chosen);
  return result.lines;
}

// ---- Orchestrator: Riposte, generalized for an enemy wearer whose own
// retaliation the ALLY'S attack just missed (step 1f-iii §4) -- a free
// 0.5x follow-up against that ally, through steps 2-5, target fixed to
// the ally. No to-hit roll (action.toHit: "none", matching
// riposteCounterByEnemyOnAllyLegacy's own unconditional math). Called
// from combat.js's own riposteCounterByEnemyOnAlly, which keeps "does
// this enemy even have Riposte, is it capped" eligibility outside the
// pipeline.
function resolveRiposteCounterByEnemyOnAlly(state, enemySlot, ally) {
  const idx = state.combat.enemies.indexOf(enemySlot);
  const actor = makeEnemyCombatant(state, enemySlot, idx);
  const target = makeAllyCombatant(ally);
  const action = {
    formula: "riposteCounterEnemyOnAlly",
    toHit: "none", isReaction: true,
    flavorLine: (creature, a, edmg) => `${withThe(creature.name, true)} seizes the opening — a free riposte on ${a.name} for ${edmg} damage.`,
  };
  const ctx = { state, pendingAction: action, target };

  const chosen = chooseAction(actor, ctx);
  const targets = chooseTargets(actor, chosen, ctx);
  const hitInfo = rollToHit(actor, targets[0], chosen, ctx);
  if (!hitInfo.hit) return hitInfo.result.lines; // dead code today (toHit: "none" always hits).

  const dmgInfo = calculateDamage(actor, targets[0], chosen, ctx, hitInfo);
  const result = applyAndReact(actor, targets[0], dmgInfo, ctx, chosen);
  return result.lines;
}

/*
 * ---- Step 1e-i: player attacking an enemy (the basic attack) ----
 *
 * The first of four sub-steps moving the player's own actions onto the
 * pipeline (spec §4's ordering: basic attack first, since every other
 * player action's damage math builds on rollPlayerDamage's own formula).
 * Only playerAttack (combat.js) is migrated here — Decoy/Ambush/Disarm/
 * element abilities/apothecary abilities (1e-ii/iii/iv) all still call
 * the ORIGINAL, untouched rollPlayerDamage/attackFlavorLine/
 * critMultiplier directly; this section does not touch any of those
 * three shared functions, and does not rename or alter them. playerAttack
 * itself is kept as playerAttackLegacy (combat.js, byte-identical, the
 * Layer 1 parity oracle) — the live call site (parser.js's "fight" verb)
 * now resolves to the pipeline-backed definition below.
 *
 * calculateDamagePlayerActor is its OWN copy of rollPlayerDamage's full
 * formula (both branches, every multiplier, in the same order, calling
 * the same helper functions) — NOT a call to the shared rollPlayerDamage,
 * because that function eagerly consumes two things this pipeline must
 * instead PEEK in step 4 and consume in step 5 (stat()-purity,
 * combatant.js's hard rule):
 *
 *   - The enemy's banked Brace/Guarded Strike/Sure Foundation Defense
 *     bonus — same split 1d already made for the ally-attack path on
 *     this exact creature object (see pipeline.js's step-1d header).
 *     Brace/Guarded Strike are peeked and added to the pure
 *     stat(state, target, "def") in step 4; zeroed in step 5,
 *     unconditionally (spell or physical), matching rollPlayerDamage's
 *     own original timing exactly. Sure Foundation is peeked the same
 *     way, added to effDef ONLY in the physical branch (it's physical-
 *     only, "magic bypasses it" — rollPlayerDamage's own comment), and
 *     its zero + immediate re-grant (if the enemy still wears
 *     dra_e05_sure_foundation) also moves to step 5, gated on the SAME
 *     physical-branch flag — a magic hit still never touches it, exactly
 *     as before.
 *   - The player's own Attack stat (step 1e handoff §3.2): rollPlayerDamage's
 *     physical branch reads it via effectivePlayerAtk(state), which
 *     consumes a Siege Corps one-shot +2 charge as a side effect of the
 *     read. combatant.js's stat() dispatcher for player "atk" already
 *     called effectivePlayerAtk directly (since step 1a) — an unnoticed
 *     stat()-purity violation, since nothing had yet called stat(player,
 *     "atk") more than once, or for anything but resolving one hit, until
 *     this step's own test (phase1_step1a_combatant_ledger.js's
 *     PARITY-PLAYER-07) went looking. Fixed at the root: stat()'s "atk"
 *     case now calls peekPlayerAtk (combat.js), a pure twin that PEEKS
 *     the charge via peekSiegeCorpsAtkCharge instead of consuming it.
 *     effectivePlayerAtk ITSELF is untouched — still consumes on every
 *     call, exactly as before — because every not-yet-migrated player
 *     action still calls it directly and must keep doing so unchanged.
 *     This pipeline's own calculateDamagePlayerActor reads
 *     stat(state, actor, "atk") (now pure); applyAndReactPlayerActor
 *     (step 5) calls consumeSiegeCorpsAtkCharge(state) directly, once,
 *     only when the physical branch actually ran — the SAME one-shot
 *     spend rollPlayerDamage's single effectivePlayerAtk call always
 *     produced, just moved one pipeline step later. Nothing re-reads the
 *     charge in between, so the roll's own number is provably identical
 *     either way — PARITY-PLAYER-07 checks exactly that.
 *
 * Every OTHER mutation inside rollPlayerDamage's body (Tempered Steel's
 * stack growth, Momentum/Worthy Challenge stacks, Blessing of Fortune's
 * crit-chance stacks, Avatar of Chaos's random stat bump, Avatar of
 * War/Passing's silent heals, Soul Leech's heal, the Enemy Ability
 * Engine's flat reduction + onHitTaken reflect/status/counter passives,
 * sangCuDefenderMitigation's own cooldown/used-flag consumption, the
 * per-enemy hitsTakenFromPlayer counter, Avatar of Creation's permanent
 * stat stacks) is copied into calculateDamagePlayerActor UNCHANGED, at
 * the exact same point, mutating the exact same fields — none of these
 * are read through stat() or have an existing peek/defer precedent (the
 * closest analog, sangCuDefenderMitigation, is ALREADY called eagerly
 * inline in calculateDamageAllyActor's own plain-ally branch, step 1d —
 * so leaving these inline here is consistent, not a shortcut). Moving
 * WHEN only the two items above happen is the full, deliberate scope of
 * this step's purity fix; nothing else about rollPlayerDamage's timing
 * changes.
 *
 * applyOpeningReach/borrowedSecondsActive/the Feint nextAttackBonus
 * check (playerAttack's own post-rollPlayerDamage modifiers, applied to
 * the returned dmg before the HP write) move into calculateDamagePlayerActor
 * too, in their original order, immediately after the rollPlayerDamage-
 * equivalent block — they're part of computing the FINAL damage number,
 * which step 4 owns. The Feint flag's own zeroing stays inline (not
 * deferred): it isn't Defense-shaped, and nothing establishes a
 * precedent for splitting it. Its "Your feint pays off —" line is
 * threaded through dmgInfo.feintBonusApplied for applyAndReactPlayerActor
 * to prepend, since calculateDamage doesn't build lines directly anywhere
 * in this file.
 */
// Step 1e-ii (handoff §2's tactics row, historical): the old Decoy/
// Ambush/Disarm tactics (removed, Tier 1 item 1, 24 Dec) shared the
// SAME accuracy formula as the basic attack (attackConnects against
// effectivePlayerAccuracy/creature.agi, no action-specific modifier) --
// only the miss LINE differed per action, and only the basic attack's
// own miss provoked riposteCounterOnPlayer; the others never did.
// Step 1e completion handoff (9 Nov 2026 follow-up): reads only the
// action definition's own declared `missLine` function -- never
// action.id. Every attack-shaped player action (basic_attack, every
// roll-based tree active, the seven pipelined elements) declares its
// own missLine in js/data/actions.js, js/data/abilitytrees.js's own
// `ability.action` block, or elementabilities.js's own `action` block.
// missProvokesRiposte is true for basic_attack only (the only action
// whose miss line includes riposteCounterOnPlayer).
function rollToHitPlayerActor(actor, target, action, ctx) {
  const state = ctx.state;
  const enemySlot = target.store;
  const creature = enemySlot.creatureObj;
  // Marksman's Deadeye (23 Dec): "Cannot miss" -- the generic
  // toHit: "none" convention the enemy-as-attacker half of rollToHit
  // already has (that branch's own identical check, above in this
  // file), ported here since no player OFFENSIVE action had ever
  // needed it before Deadeye (the isReaction-gated toHit:"none" check
  // at the top of rollToHit only covers a reaction, not a normal
  // action). No existing player action declares toHit: "none", so this
  // is a pure no-op for everything but Deadeye.
  if (action.toHit === "none") return { hit: true };
  // Hunt Master's Run Them Down (24 Dec capstone): "3 rounds: attacks
  // against the Marked target cannot miss" -- hitChance itself is
  // hard-clamped to [0.10, 0.90] (its own header: "neither side can
  // ever guarantee a hit or a miss purely by stacking one stat"), so a
  // big Accuracy bonus can never actually guarantee anything; this is
  // a real bypass, checked dynamically (not a static action.toHit
  // field, since it only applies conditionally, against one specific
  // target, for a timed window) right alongside Deadeye's own static
  // bypass just above.
  // Bug fix (2 Jan 2027), Run Them Down follow-up to Bug 51: this used
  // to gate on state.combat.activeIndex (the enemy the player is
  // currently FACING) rather than target.index (this roll's own real
  // target, the same combatant-view field Apex Predator's own Bug 51
  // fix already reads, pipeline.js). Identical symptom to Apex
  // Predator's: Riposte/Countercut/Set the Spear (pipeline.js) roll
  // toHit against whichever creature actually attacked, not whatever
  // is merely faced, so a free strike against a Marked enemy the
  // player wasn't currently facing wrongly rolled normally instead of
  // an automatic hit.
  if (state.combat.player.runThemDownTurns > 0 && target.index === state.combat.player.huntersMarkTargetIndex) return { hit: true };
  // Amendment 1: dispatches rollToHit.attacker for the player-as-attacker
  // side too -- no registry entry's holders include "player" today, so
  // this is always 0, byte-identical. Wired so a future entry (or a
  // test widening an existing one's holders, e.g. Calculated Aim) is
  // actually reachable here, the same "a rule works for whoever holds
  // it" promise the enemy-as-attacker branches (rollToHit) already keep.
  // Marksman's Aimed Shot (23 Dec): state/holder/role added to this ctx
  // (previously just {creature, targetName}) so a registry entry can
  // read ctx.holder.combat.player.actionIdInFlight -- purely additive,
  // no existing registry entry's holders include "player" for this hook
  // yet (per this call site's own original comment), so nothing else
  // changes behavior.
  const attackerBonus = sumNumeric(runHook("rollToHit.attacker", state, "player", { state, holder: state, role: "player", creature, targetName: "enemy" }));
  // Formation spec v0.1 step 3 (18 Dec), §1.4: a covered unit's own
  // attacks get +10 Accuracy -- no delivery gate (unlike the cover
  // mitigation/back-row penalty above, this one only cares whether the
  // ATTACKER itself is covered, not what delivery it's using).
  const coverAcc = coverAccuracyBonus("player", state.combat.player.position, state);
  if (!attackConnects(effectivePlayerAccuracy(state) + attackerBonus + coverAcc, effectiveEnemyAgility(enemySlot))) {
    const lines = action.missLine(state, creature);
    return { hit: false, result: { lines, damage: null } };
  }
  // R2b (30 Nov, Tyler's own "build the remaining enemy-side dispatch
  // sites" item 1): the enemy-as-defender half of the same miss chain
  // rollToHit's own player/ally branches already dispatch (Timeless
  // Guard/Guardian Spirit/Guided Footsteps/Never Where Expected/Blessing
  // of Freedom today) -- no registry entry's holders include "enemy" for
  // this hook yet, so this is always null, byte-identical. Wired so a
  // future enemy-held entry is actually reachable, same "move first"
  // promise as rollToHit.attacker's own copy just above.
  const defenderMissChain = firstStop(runHook("rollToHit.defender", creature, "enemy", { phase: "miss", creature, state, holder: creature, role: "enemy" }));
  if (defenderMissChain) return { hit: false, result: { lines: [defenderMissChain.miss], damage: 0 } };
  return { hit: true };
}

// Step 1e-ii (historical): the old Decoy/Ambush/Disarm tactics (removed,
// Tier 1 item 1, 24 Dec) shared this EXACT core formula with the basic
// attack (rollPlayerDamage's own body, unchanged in substance, with the
// same two stat()-purity peek/defer splits from 1e-i) -- only each
// action's own POST-processing (below the core) and how it was reported
// externally differed:
//   - None of the three ever picked a specific element the way the
//     basic attack does (pickElement, in playerAttack's own
//     orchestrator) -- they called rollPlayerDamage(state, creature)
//     with no third argument, so activeElement was always undefined for
//     them, even for a mage. (The internal isSpell branch still ran for
//     a mage regardless -- that's state.flags.isMage/state.primaryElement,
//     not activeElement -- just with an undefined element fed into
//     elementMultiplier.)
//   - All three always reported "physical" for lastDamageType/the
//     on-hit-effects gate, regardless of whether that hit's own
//     internal formula took the physical or the spell branch -- a real
//     asymmetry for a mage using a tactic, unlike the basic attack's
//     own isPhysical-gated versions of both.
//   - Only the basic attack's own post-processing (applyOpeningReach,
//     Borrowed Seconds) applies today; each tactic had its own: Decoy
//     wrapped the core result in applyOpeningReach unconditionally (no
//     isPhysical gate); Ambush multiplied by its own damage multiplier
//     then Borrowed Seconds's flat +15% (no cooldown to refund); Disarm
//     multiplied by a flat 0.7 then applied Opening Reach, same
//     unconditional gate as Decoy.
// Siege Corps purity (isPhysical, internal) and the Sure Foundation
// peek/defer gate below are UNAFFECTED by any of this — they track the
// core formula's own true internal branch for all four actions, exactly
// as rollPlayerDamage's single shared implementation always has.
// The shared core formula (rollPlayerDamage's own body, combat.js),
// factored out so step 1e-iii's Lightning branch can run it TWICE,
// independently -- the original calls rollPlayerDamage(state, creature,
// "lightning") twice in a row (its own crit roll, its own
// Avatar-of-Creation stack bump, everything), not once with the result
// doubled. Every other action calls this exactly once. See
// calculateDamagePlayerActor's own header for the two stat()-purity
// peek/defer splits (banked Defense, the player's own Attack via
// stat()) that make this differ from rollPlayerDamage itself.
// `action` (added for Damage Types v2, step 2b): the ORIGINAL action
// object, used only to resolve a damageType when DAMAGE_TYPES_V2 is on —
// every existing caller either already had it (calculateDamagePlayerActor)
// or is updated to pass it through (lightningOnHit's second roll).
// Optional and unused when the switch is off, so a caller that still
// omits it (PIPELINE_FORMULAS.playerCore's own wrapper, never actually
// invoked for a real player attack — see calculateDamage's own dispatch
// order, which always routes actor.kind==="player" to
// calculateDamagePlayerActor directly) changes nothing.
// Nightblade's Opening Act/Twice the Knife/Concealment-breaks-on-
// attack (24 Dec): three small helpers shared by both branches below
// (spell and physical both reach this same core, see this function's
// own call sites) so a concealed cast of ANY kind -- basic attack or
// tree active -- sees identical behavior. Nothing in this engine
// enforced "attacking breaks Concealment" before Nightblade existed:
// every prior Concealed source either self-cleared (Aunel's own
// pendingNextAttackBuff consumption, right below) or was deliberately
// exempt (Gone in the Mist/Master of Shadows, both of which hold
// .concealed true straight through an attack on purpose) -- so this
// generic rule is new, and is itself exempted the same way for both.
function maybeStashNightbladeOpeningActBonus(state) {
  if (!state.combat.player.concealed || state.combat.player.openingActUsedThisFight) return;
  const rank = state.learnedNodes.opening_act;
  if (!rank) return;
  state.combat.player.pendingOpeningActBonusPct = [0.3, 0.45][Math.min(rank, 2) - 1];
  state.combat.player.openingActUsedThisFight = true;
}
function applyNightbladeConcealedAttackBonuses(state, dmg) {
  if (state.combat.player.pendingOpeningActBonusPct) {
    dmg = Math.max(1, Math.round(dmg * (1 + state.combat.player.pendingOpeningActBonusPct)));
    state.combat.player.pendingOpeningActBonusPct = 0;
  }
  // Twice the Knife (24 Dec capstone): the doc's own "a second, smaller
  // hit (50% damage)" is approximated as a flat +50% multiplier on this
  // one hit, not a genuinely separate hit/accuracy roll -- numerically
  // identical total damage (100% + 50% == 150%), but it can't miss
  // independently, trigger its own on-hit effects, or show as a
  // distinct line. Flagged for Tyler in this tree's own commit message
  // rather than building a bespoke second-roll primitive for ANY
  // player action (not just a declared multi-bolt ability) under this
  // tree's own time budget.
  if (state.combat.player.pendingTwiceTheKnifeFollowup) {
    dmg = Math.max(1, Math.round(dmg * 1.5));
    state.combat.player.pendingTwiceTheKnifeFollowup = 0;
  }
  return dmg;
}
function maybeBreakNightbladeConcealmentOnAttack(state) {
  if (!state.combat.player.concealed) return;
  if (state.combat.player.goneInTheMistTurnsLeft || state.combat.player.masterOfShadowsTurnsLeft) return;
  state.combat.player.concealed = false;
  if (state.learnedNodes.twice_the_knife) state.combat.player.pendingTwiceTheKnifeFollowup = 1;
}
function rollPlayerDamageCoreForPipeline(actor, target, ctx, activeElement, action) {
  const state = ctx.state;
  maybeStashNightbladeOpeningActBonus(state);
  // Bug fix (2 Jan 2027), Bug 48: snapshotted BEFORE either branch below
  // calls maybeBreakNightbladeConcealmentOnAttack (or consumes a
  // pendingNextAttackBuff that clears .concealed directly, Aunel/Feint's
  // own grant) -- Shrouded Execution's own threshold check, later in
  // this same function, used to read the LIVE .concealed flag AFTER
  // this attack had already broken it, so outside Master of Shadows
  // (which exempts the break) it could never see Concealed true at all.
  // Stashed onto combat.player (not just a local) so Grim Harvest's own
  // onKill hook (modifiers.js, dispatched by this function's caller
  // AFTER it returns) can read the same "was Concealed when this attack
  // was thrown" answer -- grimHarvestOnKill clears it the instant it
  // reads it, so a kill that never goes through this function at all
  // (Riposte/Countercut/Set the Spear, combat.js's own rollPlayerDamage,
  // which never breaks Concealment itself) can never see a stale value
  // left over from an earlier, unrelated attack.
  const wasConcealedForThisAttack = state.combat.player.concealed;
  state.combat.player.wasConcealedThisAttack = wasConcealedForThisAttack;
  const enemySlot = target.store;
  const creature = enemySlot.creatureObj;
  // Bug fix (2 Jan 2027), Bug 50, per Tyler: Shadow Step/Vanishing
  // Act's own alsoQueuesStaggerOnNextHit (combat.js) stashes
  // pendingConcealedStagger the moment Concealment is entered --
  // consumed right here, on the first hit actually landed while still
  // Concealed (this function only ever runs on a confirmed hit), the
  // same "next hit from Concealment" moment Twice the Knife's own
  // follow-up is keyed off. Cleared unconditionally so a later,
  // unrelated hit after Concealment breaks can never pick up a stale
  // queued Stagger.
  if (wasConcealedForThisAttack && state.combat.player.pendingConcealedStagger) {
    state.combat.player.pendingConcealedStagger = false;
    applyEnemyStatus(enemySlot, "stagger", { turns: 2, appliedBy: "player" });
  }
  // Formation spec v0.1 step 3 (18 Dec), §1.4: folded into the SAME
  // inline `1 - dmgReduction` ratio below (both branches) via
  // enemyCombinedDmgReductionRatio -- this function's own dmg math has
  // never routed through calculateIncomingDamage (a pre-existing gap,
  // see enemyIncomingDamage's own header), so cover shares its shape
  // here rather than inventing a second mechanism just for this call.
  // Lancer's Lunge (23 Dec): "ignores back-row cover" -- a new,
  // optional action field forcing this hit's own cover mitigation to 0
  // regardless of the target's real position, additive (every other
  // action simply never declares it, so this is byte-identical
  // everywhere else).
  // Mage class trees (23 Dec), Evocation: "Spatial | Ignores back-row
  // cover" -- Spatial's rider (engine id "transportation") needs no new
  // status of its own; it just needs THIS hit to ignore cover too, same
  // as Lunge's static ignoresCover just above, but resolved dynamically
  // off the caster's current active element rather than declared on the
  // action -- gated on action.appliesRiderChance != null so this only
  // ever fires for a rider-applying cast, never a plain physical attack
  // that happens to be thrown while Spatial is active.
  const ignoresCoverViaSpatialRider = action && action.appliesRiderChance != null && state.activeElement === "transportation";
  // Riftwalker's Grounding Rift (24 Dec): "enemies you've hit this
  // fight have their own position-based bonuses reduced 20%/35%."
  // Confirmed NOT a no-op -- coverIncomingMitigation (just above) is
  // the one real position-based bonus an enemy gets against the
  // player's own attacks today. A PARTIAL multiplicative reduction,
  // not a full bypass like Lunge/Spatial's ignoresCover just above, so
  // it rides the SAME coverMit variable rather than a second ignores-
  // style flag. enemySlot.groundingRiftMarked is set a few lines down,
  // once this hit actually lands, by the FIRST hit against this
  // specific enemy each fight -- a round-tripped read against the
  // enemy this very hit is landing on works because the marker only
  // ever needs to persist to every hit AFTER the first, never this one.
  const groundingRiftRank = state.learnedNodes && state.learnedNodes.grounding_rift;
  const groundingRiftPct = (enemySlot.groundingRiftMarked && groundingRiftRank) ? [0.20, 0.35][Math.min(groundingRiftRank, 2) - 1] : 0;
  const coverMit = ((action && action.ignoresCover) || ignoresCoverViaSpatialRider ? 0 : coverIncomingMitigation(action && action.delivery, "enemy", enemySlot.position, state)) * (1 - groundingRiftPct);
  if (groundingRiftRank) enemySlot.groundingRiftMarked = true;

  // 2d, increment 3b (19 Nov): dispatched via the registry's own
  // calculateDamage.incoming entries for the enemy holder, instead of
  // the four hand-written calls -- see calculateEnemyIncomingMultiplier's
  // own header (js/data/modifiers.js) for why this hook needs a flat,
  // unrounded product here, unlike the player's own sequential chain.
  const sangMit = calculateEnemyIncomingMultiplier(creature, "enemy", { state, holder: creature, role: "enemy" });
  // Brace/Guarded Strike/Sure Foundation: PEEKED, not consumed -- see
  // this section's header. Consumption moves to applyAndReactPlayerActor
  // (step 5).
  const bankedDefBonus = peekRetaliationDefBonus(creature, "enemy");
  const sureFoundationDef = creature.sureFoundationBonusDef || 0;
  // Toxins (23 Dec), flagged to Tyler and decided explicitly: the doc's
  // own design has Apothecary's vials scale off Magic (the 17 Dec
  // engine decision already bumped Apothecary's magic growthMult
  // specifically for this), but every tree active until now reaches
  // this branch via a non-Mage class, where isSpell was ALWAYS false --
  // there was no existing way for a declared action to take the
  // Magic-scaling branch below without the CASTER being flagged
  // isMage. action.forcesSpellBranch is a new, generic, declared action
  // field (read by name, never by action id, same convention as
  // atkPctByRank/defIgnorePctByRank above) that takes this branch
  // regardless of class. Everything inside the branch below already
  // handles a missing/undefined activeElement/state.primaryElement
  // gracefully (elementMultiplier returns 1 for either falsy argument;
  // DAMAGE_TYPES_V2 is off by default, so spellDType/spellMitigateDef
  // fall to the same effDef every other branch already computes) --
  // this is the SAME already-live, already-tested spell-formula code
  // path every Mage/Bruise basic attack already runs through today,
  // just reachable now for a declared non-Mage action too. Registry
  // entries gated on ctx.isSpell (gear-set/effect bonuses like Arcane
  // Overflow/Echoing Arsenal/Regalia of the Endless Archive's crit
  // bonus) were checked and are class-agnostic by design -- they key
  // off "did this hit use the magic formula," not "is this a Mage,"
  // so they correctly apply to a Toxins vial cast too if the player
  // happens to be wearing that gear, same as they would for any spell.
  const isSpell = !!(action && action.forcesSpellBranch) || !!(state.flags.isMage && state.primaryElement);
  // Marksman's Deadeye (23 Dec): action.critChanceMultiplierByRank (the
  // same declared-field, rank-indexed convention as atkPctByRank) sets
  // the one-shot crit-chance multiplier critMultiplier/peekPlayerCritChance
  // both read -- before defIgnore below, so Weak Point's own preroll
  // (immediately after) sees it already in place for the same hit.
  const critChanceMultiplierByRank = action && action.critChanceMultiplierByRank;
  if (critChanceMultiplierByRank) {
    state.combat.player.pendingCritChanceMultiplier = critChanceMultiplierByRank[Math.min((state.learnedNodes && state.learnedNodes[action.id]) || 1, critChanceMultiplierByRank.length) - 1];
  }
  // Marksman's Weak Point (23 Dec): "critical hits ignore 25% Defense"
  // needs this hit's crit status known BEFORE defIgnore/effDef are
  // computed (both read before critMultiplier would normally run) --
  // peeked here, exactly once, only when Weak Point is learned and a
  // bow is equipped; a complete no-op (zero extra Math.random() calls)
  // for every other hit, same "dormant until the gate is met" shape as
  // every other Weak-Point-free fight today.
  if (!isSpell && state.learnedNodes && state.learnedNodes.weak_point && isWieldingWeaponCategory(state, "bow")) {
    // Run Them Down follow-up to Bug 51: target.index (this hit's own
    // real target), not the faced enemy -- see critMultiplier's own
    // comment for the full reasoning.
    state.combat.player.weakPointCritPreroll = Math.random() < peekPlayerCritChance(state, false, target.index);
  }
  // 2d, increment 2: calculateDamage.defenseIgnore -- see modifiers.js's
  // own header on calculateDefenseIgnoreMultiplier for why multiplying
  // (1 - value) back together reproduces today's exact
  // foreseenDefMult * commandingDefMult * precisionFormulaMultiplier(state)
  // product. Armor Crack stays a separate flat subtraction, unchanged
  // (it was never part of this product).
  // Bug fix (31 Dec 2026), Bug 33: `action` was missing from this ctx,
  // so Bonebreaker's own entry (modifiers.js, gated on
  // `ctx.action.spendsRage`) always read `ctx.action` as undefined and
  // returned 0 no matter what was cast -- `action` was already this
  // function's own 5th parameter, just never threaded through here.
  const defIgnore = calculateDefenseIgnoreMultiplier(state, "player", { state, holder: state, role: "player", creature, isSpell, action });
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
  // Kar'Mhal's Rite's Red Tithe (23 Dec): a generic one-shot "pending
  // next attack" buff, consumed by whichever hit reaches this shared
  // core first (basic attack or any tree active) -- NOT a round-ticked
  // playerBuffs entry (those decay by round; this decays by use).
  // resolvedDamageType is read by applyAndReact.onHitDealt below (Ash
  // and Ember's own new chance-to-Burn entry) -- declared here, not
  // inside either branch, since spellDType/weaponDType are each
  // block-scoped to their own branch.
  const pendingNextAttackBuff = state.combat.player.pendingNextAttackBuff;
  let resolvedDamageType;
  if (isSpell) {
    // Toxins (23 Dec): the spell branch's own sibling of atkPctByRank
    // above -- no existing Mage/Bruise spell ever declared it (a basic
    // elemental cast is always "100% Magic"), so magicPct defaults to 1
    // and every pre-existing isSpell caller is byte-identical. Venom
    // Vial/Reagent Flask/Plague Draught scale the EFFECTIVE Magic stat
    // itself down by rank, before the ±2 variance roll, same point in
    // the formula atkPctByRank scales atk at in the physical branch.
    const magicPctByRank = action && action.magicPctByRank;
    let magicPct = magicPctByRank ? magicPctByRank[Math.min((state.learnedNodes && state.learnedNodes[action.id]) || 1, magicPctByRank.length) - 1] : 1;
    // Offerendi's Judgment (24 Dec): a generic action-level field --
    // "+X% Magic per 10% of max Health missing," rank-indexed the same
    // way magicPctByRank itself is. Folded into magicPct directly
    // (Judgment's whole damage number scales, not a bonus layered on
    // top via a separate outgoing modifier) -- same missing-health-
    // tenths shape The Blooding (modifiers.js) already established.
    const missingHealthPctByRank = action && action.missingHealthMagicPctPerTenth;
    if (missingHealthPctByRank) {
      const perTenth = missingHealthPctByRank[Math.min((state.learnedNodes && state.learnedNodes[action.id]) || 1, missingHealthPctByRank.length) - 1];
      const missingPct = Math.max(0, 1 - state.health / state.maxHealth);
      magicPct += Math.floor(missingPct * 10) * perTenth;
    }
    // Offerendi's Answered Prayer (24 Dec): "doubled below 25% Health"
    // -- a discrete doubling at a fixed threshold, action.doublesBelowCasterHpPct,
    // unlike Judgment's smooth per-tenth scaling just above. Generic by
    // name/shape in case a future heal-side primitive wants the same
    // threshold -- nothing else reads it today (see this tree's own
    // commit message for why Answered Prayer's own "party heal" half
    // isn't built).
    if (action && action.doublesBelowCasterHpPct != null && state.health / state.maxHealth < action.doublesBelowCasterHpPct) {
      magicPct *= 2;
    }
    // Wildcasting's Overflow (24 Dec): action.addsStashedMagicPctBonus
    // names a one-shot combat.player field (useTreeAbility stashes it
    // right before this cast, same "spend once, freeze the bonus"
    // shape pendingGethakUnboundBonusPct already established) to fold
    // directly into magicPct -- same "whole damage number scales, not
    // a bonus layered on via a separate outgoing modifier" shape
    // Judgment's own missingHealthMagicPctPerTenth uses just above.
    // Not a calculateDamage.outgoing modifier: Overflow's own intended
    // range (up to ~280% at 7 Strain with Ragged Conduit) is well
    // beyond every modifier bucket's own cap (burst's 1.50 included).
    if (action && action.addsStashedMagicPctBonus) {
      magicPct += state.combat.player[action.addsStashedMagicPctBonus] || 0;
    }
    // Spell multiplier (Tyler, 25 Dec live change): rawMagic is the
    // caster's own unscaled Magic (effectiveMagic(state), SPELL_POWER_
    // DIVISOR declared next to that function in combat.js) -- captured
    // BEFORE `magic` below gets scaled by magicPct/Spellstrike/Blade
    // Channel, so the multiplier a few lines down depends only on the
    // caster's raw Magic, never on this specific ability's own %. Old
    // bug: multiplier used to read the ALREADY-scaled `magic`, so a
    // 300%-power spell's multiplier was itself inflated by that same
    // 300%, compounding the ability's own % twice over.
    const rawMagic = effectiveMagic(state);
    let magic = Math.round(rawMagic * magicPct);
    // Spellblade's Spellstrike (24 Dec): "your Magic basic attack also
    // adds 75% of your weapon's Attack". Declared generically on
    // basic_attack's own action def (action.secondaryAtkPctByRankOfNode,
    // js/data/actions.js) rather than branched on action.id here (P4 --
    // no action-identity checks in this file) -- the same "byRankOfNode"
    // shape as Blade Channel's own selfBarrierPctOfDamageDealtByRankOfNode
    // just below: a field naming the OTHER node whose own learned rank
    // gates and scales it, read generically, so this is a no-op for
    // every action that doesn't declare it. stat(state, actor, "atk") is
    // the same pure accessor the physical branch's own atkPctByRank term
    // reads below in this file.
    const spellstrikeCfg = action && action.secondaryAtkPctByRankOfNode;
    if (spellstrikeCfg) {
      const otherRank = (state.learnedNodes && state.learnedNodes[spellstrikeCfg.node]) || 0;
      if (otherRank > 0) {
        const pct = spellstrikeCfg.pctByRank[Math.min(otherRank, spellstrikeCfg.pctByRank.length) - 1];
        magic += Math.round(stat(state, actor, "atk") * pct);
      }
    }
    // Spellblade's Blade Channel/Storm of Blades (24 Dec): "100% Attack
    // plus N% Magic in your active element" -- the first Mage action to
    // blend two scaling stats in one hit (every prior hybrid action
    // picked ONE). action.secondaryAtkPctByRank is a new, generic,
    // rank-indexed field, same declared-field convention as
    // magicPctByRank/atkPctByRank -- adds a weapon-Attack term directly
    // into this spell's own "magic" total before the +-2 variance roll,
    // so it rides the SAME multiplier/mitigation/outgoing pipeline as
    // the rest of the hit (not a separate outgoing modifier --
    // "the weapon adds to Magic rather than replacing it," the doc's
    // own framing, describes one blended stat total, not two
    // independent damage instances). `magic` widened from const to let
    // to allow both this and Spellstrike's own addition above; every
    // existing caller (no Spellstrike, no secondaryAtkPctByRank) is
    // byte-identical since neither branch above ever fires for them.
    const secondaryAtkPctByRank = action && action.secondaryAtkPctByRank;
    if (secondaryAtkPctByRank) {
      const secondaryAtkPct = secondaryAtkPctByRank[Math.min((state.learnedNodes && state.learnedNodes[action.id]) || 1, secondaryAtkPctByRank.length) - 1];
      magic += Math.round(stat(state, actor, "atk") * secondaryAtkPct);
    }
    let base = randInt(magic - 2, magic + 2);
    base = calculateBaseRollAdvantage(state, "player", { holder: state, role: "player", base, magic });
    const multiplier = 1 + rawMagic / SPELL_POWER_DIVISOR;
    // Damage Types v2 (step 2d, off by default): tags replace the old
    // element-vs-element matchup cycle -- see enemyCore's own identical
    // comment (js/data/actions.js) for the full reasoning. Avatar of
    // Knowledge's own old override is bypassed under the switch
    // (matchup forced to 1) -- it's re-targeted at the tag system
    // instead, below, per the Decisions Addendum's A3.
    const matchup = DAMAGE_TYPES_V2 ? 1 : avatarOfKnowledgeMatchupOverride(state, elementMultiplier(state, activeElement, creature.element));
    const effDef = Math.max(0, effectiveEnemyDefense(state, creature) + bankedDefBonus) * defIgnore.total;
    // Damage Types v2 (spec §3 steps 2-3): resist-by-family defense value
    // in place of the flat effDef above, then the enemy's own tag
    // multiplier on the final number below. A spell's own damage type
    // comes from the CASTER's element, never their weapon -- a basic
    // attack's own weapon fallback (the else branch below) doesn't apply
    // here at all. Found and fixed (Step 4 follow-up, Tyler 13 Nov): this
    // used to fall through resolveDamageType's weapon-fallback branch
    // exactly like a physical attack, which is wrong for every basic
    // "spell-shaped" attack (an ability with its own explicit damageType,
    // e.g. the elemental actives, already worked correctly -- those hit
    // the `action.damageType` branch first and never reached the bug).
    // Reagent Flask (23 Dec): "fromElementChoice" is a sentinel action.
    // damageType value (declared data, same convention as "inherit")
    // that reads the player's own per-cast element pick instead of a
    // fixed string -- V2-only, like everything else on this line, so
    // dormant until DAMAGE_TYPES_V2 turns on.
    // Mage class trees (23 Dec), Evocation: "fromActiveElement" is a
    // second sentinel action.damageType value, the same declared-data
    // convention as "fromElementChoice"/"inherit" just above -- every
    // Evocation spell is cast in whichever element the Mage currently
    // has active (state.activeElement), not a fixed string baked into
    // the node (that's Deepfire Alchemy's own fixed-poison shape) nor a
    // per-cast player CHOICE (Reagent Flask's "fromElementChoice").
    // `activeElement` (this function's own param) is undefined for a
    // plain roll-based tree action (neither isElement nor picksElement),
    // so falling through to elementKeyToDamageType(activeElement) would
    // silently resolve to undefined -- this sentinel reads the real
    // live value directly instead.
    const spellDType = DAMAGE_TYPES_V2
      ? (action && action.damageType === "fromElementChoice" ? state.combat.player.pendingElementChoiceDamageType
        : action && action.damageType === "fromActiveElement" ? elementKeyToDamageType(state.activeElement)
        // Hedgecraft's Turn the Tables (24 Dec): a fourth sentinel,
        // same shape as fromElementChoice just above -- the captured
        // enemy ability's own damageType, stashed at cast time
        // (useTreeAbility, combat.js) since it varies per fight rather
        // than being a fixed string baked into the node.
        : action && action.damageType === "fromLastTurnedAbility" ? state.combat.player.pendingTurnTheTablesDamageType
        : action && action.damageType && action.damageType !== "inherit" ? action.damageType : elementKeyToDamageType(activeElement))
      : null;
    const spellMitigateDef = DAMAGE_TYPES_V2 ? resistingDefenseValue(spellDType, effDef, creature.magic) : effDef;
    const spellPower = base * multiplier;
    // Run Them Down follow-up to Bug 51: targetIndex (this hit's own
    // real target) added so the "always:crit" behavior (modifiers.js)
    // can read it instead of combat.activeIndex -- see critMultiplier's
    // own comment for the full reasoning.
    // Bug fix (2 Jan 2027), Bug 71: `action` was missing from this ctx --
    // same gap Bug 33's own fix closed for calculateDefenseIgnoreMultiplier,
    // never closed here. Unmaking (Kabal Inquisitor capstone, a spell:
    // formula "playerCore", damageType "fromActiveElement") reads
    // ctx.action.unmakingConditionalBonus to gate its own +50% bucket
    // entry (abilitytrees.js) -- with ctx.action undefined, that check
    // always short-circuited false and the bonus could never fire for
    // ANY spell-branch cast, only a physical one (which already threads
    // `action` through at this same call a few lines below).
    outgoing = calculateOutgoingMultiplier(state, "player", { state, holder: state, role: "player", creature, isSpell: true, damageType: spellDType, action, defenderHp: activeEnemySlot(state.combat).hp, defenderMaxHp: activeEnemySlot(state.combat).maxHp, bucketTotals: action._bucketTotals || (action._bucketTotals = {}), targetIndex: target.index });
    const preMitigation = Math.round(mitigate(spellPower, spellMitigateDef) * matchup * outgoing.total);
    dmg = Math.max(1, Math.round(preMitigation * enemyCombinedDmgReductionRatio(creature.dmgReduction, coverMit) * sangMit));
    // Bug fix (2 Jan 2027), Bug 104 (fix for Bug 54 was incomplete):
    // Weakened Host (tree:apothecary:weakened_host, modifiers.js) is a
    // directApply calculateDamage.incoming entry, which
    // calculateEnemyIncomingMultiplier (sangMit, just above) explicitly
    // skips (see that function's own header) -- and this function's own
    // dmg math never calls calculateIncomingDamage at all (the
    // enemyCombinedDmgReductionRatio call just above is its non-bucketed,
    // pre-existing-gap stand-in, per that function's own header), unlike
    // enemyIncomingDamage (combat.js's rollPlayerDamage, used only by
    // Riposte/Countercut/Set the Spear's free strikes), which does. So an
    // ordinary player attack or spell never dispatched Weakened Host at
    // all -- only a free strike did. Applied here at the exact same point
    // enemyIncomingDamage applies it (right after dmgReduction/cover/sang,
    // before the dmgTagMultiplier step just below), by calling its own
    // registered behavior directly rather than the full combinator (which
    // would also re-run sang/cover and double-mitigate).
    dmg = MODIFIER_BEHAVIORS.weakenedHostDirectApply({ state, edmg: dmg, enemySlot });
    // A3 (off by default): Avatar of Knowledge shifts the TARGET's own
    // tag one step better for the attacker, read here instead of the
    // plain dmgTagMultiplier every other caller uses.
    if (DAMAGE_TYPES_V2) {
      dmg = Math.round(dmg * dmgTagMultiplierForAttacker(state, "player", creature, spellDType));
    }
    if (state.combat.player.avatarOfCreationTurns > 0) {
      state.combat.player.avatarOfCreationMagicStacks = (state.combat.player.avatarOfCreationMagicStacks || 0) + 2;
    }
    // Offerendi's Overreach (24 Dec): pendingNextAttackBuff's own
    // "pct" half, now consumed here too -- previously only the
    // physical branch below read it (Red Tithe, a Warrior ability,
    // never reaches this isSpell branch at all), so widening this was
    // a safe no-op for every existing caster until Overreach became
    // the first SPELL-side writer of the same slot. forceDamageType
    // deliberately NOT read here -- a spell's own damageType (fromActiveElement/
    // divine/fixed) always wins; Overreach itself never sets that field.
    if (pendingNextAttackBuff) {
      dmg = Math.max(1, Math.round(dmg * (1 + pendingNextAttackBuff.pct)));
      state.combat.player.pendingNextAttackBuff = null;
    }
    // Spellblade's Elemental Avatar (24 Dec capstone): "for 3 rounds,
    // your basic attacks... deal +20/30%" -- applied here directly
    // (not via a calculateDamage.outgoing modifier bucket entry, the
    // usual convention for a timed window's damage bonus, e.g. Hand of
    // the Kabal) because that bucket's own ctx never carries the
    // action object, only isSpell/damageType -- it has no way to tell
    // "this hit is specifically the basic attack" apart from any other
    // spell, which this bonus needs (the doc names only basic attacks,
    // not every spell, unlike Hand of the Kabal's own +15/25%). Declared
    // generically on basic_attack's own action def
    // (action.damageBonusPctByRankOfNodeWhileField, js/data/actions.js)
    // rather than branched on action.id here (P4) -- a no-op for any
    // action that doesn't declare it.
    const avatarDmgCfg = action.damageBonusPctByRankOfNodeWhileField;
    if (avatarDmgCfg && state.combat.player[avatarDmgCfg.field] > 0) {
      const rank = (state.learnedNodes && state.learnedNodes[avatarDmgCfg.node]) || 0;
      if (rank > 0) dmg = Math.max(1, Math.round(dmg * (1 + avatarDmgCfg.pctByRank[Math.min(rank, avatarDmgCfg.pctByRank.length) - 1])));
    }
    dmg = applyNightbladeConcealedAttackBonuses(state, dmg);
    maybeBreakNightbladeConcealmentOnAttack(state);
    resolvedDamageType = spellDType;
  } else {
    const armorCrack = armorCrackAmount(state);
    // Breaker's Breaking Point (23 Dec): the same generic, declared-
    // field pattern as atkPctByRank just below -- action.defIgnorePctByRank
    // (rank-indexed, defaults to 0) scales the enemy's own effective
    // Defense down BEFORE the existing passive defIgnore.total multiplier,
    // for an action whose own defense-ignore is tied to ITSELF, not to a
    // standing passive the calculateDamage.defenseIgnore registry hook
    // would apply to every hit the player ever lands.
    const defIgnorePctByRank = action && action.defIgnorePctByRank;
    const ownDefIgnorePct = defIgnorePctByRank ? defIgnorePctByRank[Math.min((state.learnedNodes && state.learnedNodes[action.id]) || 1, defIgnorePctByRank.length) - 1] : 0;
    const effDef = Math.max(0, effectiveEnemyDefense(state, creature) + bankedDefBonus + sureFoundationDef - armorCrack) * (1 - ownDefIgnorePct) * defIgnore.total;
    // Damage Types v2 (off by default) — see the spell branch's own
    // comment, above, for the full reasoning. A basic/weapon attack's
    // damageType falls back to the player's own mainhand weapon (resolved
    // before any action-declared type, per resolveDamageType's priority).
    // Red Tithe (23 Dec): "becomes Fire damage" overrides the weapon's
    // own resolved type unconditionally, not just as a fallback -- an
    // action that already declares its own damageType (none in
    // Warrior's kit today) would still be forced to Fire while the
    // pending buff is live.
    // Bug fix (2 Jan 2027), Bug 62: Elementist's infusedElement (Infuse
    // Weapon/Elemental Communion, combat.js) was never read on the
    // player's own weapon-type resolution either -- infusedWeaponDamageType
    // (actions.js) below Red Tithe's own unconditional override (weaker,
    // standing) but above the raw equipment fallback, same priority
    // allyPlain's own identical fix uses.
    const weaponDType = DAMAGE_TYPES_V2 ? (pendingNextAttackBuff && pendingNextAttackBuff.forceDamageType ? pendingNextAttackBuff.forceDamageType : resolveDamageType(action, infusedWeaponDamageType(state, "player", equipmentWeaponDamageType(state)), null)) : null;
    const weaponMitigateDef = DAMAGE_TYPES_V2 ? resistingDefenseValue(weaponDType, effDef, creature.magic) : effDef;
    // atk: peeked via stat() (pure) -- see this section's header on the
    // Siege Corps purity fix. Produces the identical number as
    // effectivePlayerAtk would have on this same single read.
    // Bulwark's Shield Slam (23 Dec): the first playerCore-formula
    // action that isn't 100% Attack -- action.atkPctByRank (a brand new
    // generic, declared field, read by name the same way
    // onHitChanceEffect's own turnsByRank already is, never by action
    // identity) scales atk down before the existing ±2 variance/
    // mitigate call, unchanged for every action that doesn't declare
    // it (atkPct defaults to 1, so basic_attack's own output is byte-
    // identical to before this field existed).
    const atkPctByRank = action && action.atkPctByRank;
    // Berserker's Wild Swings/Butcher's Gamble (24 Dec): "each a random
    // 30-90% of Attack" -- action.perHitAtkPctRange ([min, max]), a new,
    // optional, declared sibling to atkPctByRank, read right here so
    // EVERY pass through this function (this runs once per hit, including
    // every extra bolt chooseTargets' own randomBolts dispatch adds)
    // rolls its own independent value, matching "each" read literally.
    // Checked first so a Wild Swings cast never also reads atkPctByRank
    // (it doesn't declare one); every other action leaves this field
    // absent, byte-identical to before it existed.
    let atkPct = (action && action.perHitAtkPctRange)
      ? action.perHitAtkPctRange[0] + Math.random() * (action.perHitAtkPctRange[1] - action.perHitAtkPctRange[0])
      : atkPctByRank ? atkPctByRank[Math.min((state.learnedNodes && state.learnedNodes[action.id]) || 1, atkPctByRank.length) - 1] : 1;
    // Berserker's Worldbreaker (24 Dec capstone): "100% Attack plus
    // 2%/2.5% per Rage spent (300%/350% at full Rage)" -- the same
    // shape Wildcasting's Overflow already established for magicPct
    // (action.addsStashedMagicPctBonus, just below in this same file)
    // but for atkPct: the bonus is frozen once per cast into
    // pendingBerserkerRageBonusPct (useTreeAbility's own pre-cast
    // block, combat.js) and added directly here, rather than through a
    // calculateDamage.outgoing modifier bucket -- every one of those
    // buckets caps well under the 250% this bonus alone can reach at
    // full Rage, same reasoning Overflow's own comment gives for
    // Strain's high range.
    if (action && action.addsStashedAtkPctBonus) {
      atkPct += state.combat.player[action.addsStashedAtkPctBonus] || 0;
    }
    const atk = Math.round(stat(state, actor, "atk") * atkPct);
    const base = mitigate(randInt(Math.max(1, atk - 2), atk + 2), weaponMitigateDef);
    state.combat.player.weaponAttackCounter = (state.combat.player.weaponAttackCounter || 0) + 1;
    // Hedgecraft's Scrapper (24 Dec): `action` threaded into this ctx
    // for the first time -- a plain object-literal addition, not a new
    // dispatch path -- so a modifier can read ctx.action.id directly
    // (getActionDef("basic_attack")'s own registry id, playerAttack's
    // own construction) rather than guessing "basic attack" from
    // isSpell: false alone, which a future physical (non-spell,
    // non-basic) player active would also satisfy.
    // Run Them Down follow-up to Bug 51: targetIndex (this hit's own
    // real target) added so the "always:crit" behavior (modifiers.js)
    // can read it instead of combat.activeIndex -- see critMultiplier's
    // own comment for the full reasoning.
    outgoing = calculateOutgoingMultiplier(state, "player", { state, holder: state, role: "player", creature, isSpell: false, action, atk, effDef, damageType: weaponDType, defenderHp: activeEnemySlot(state.combat).hp, defenderMaxHp: activeEnemySlot(state.combat).maxHp, bucketTotals: action._bucketTotals || (action._bucketTotals = {}), targetIndex: target.index });
    dmg = Math.max(1, Math.round(base * outgoing.total * enemyCombinedDmgReductionRatio(creature.dmgReduction, coverMit) * sangMit));
    // Bug fix (2 Jan 2027), Bug 104: see the spell branch's own identical
    // comment just above -- this physical branch has the exact same gap
    // (an ordinary basic attack/physical tree active never dispatched
    // Weakened Host), fixed the same way at the same relative point.
    dmg = MODIFIER_BEHAVIORS.weakenedHostDirectApply({ state, edmg: dmg, enemySlot });
    if (DAMAGE_TYPES_V2) dmg = Math.round(dmg * dmgTagMultiplier(creature, weaponDType));
    if (state.combat.player.avatarOfCreationTurns > 0) {
      state.combat.player.avatarOfCreationAtkStacks = (state.combat.player.avatarOfCreationAtkStacks || 0) + 2;
    }
    // Red Tithe: the "+50%/70%" half of the pending buff, applied as a
    // flat post-multiply (it's a one-shot consumed buff, not a standing
    // passive, so it doesn't need its own outgoing bucket) and consumed
    // here -- whichever hit reaches this branch first, basic attack or
    // any tree active.
    if (pendingNextAttackBuff) {
      dmg = Math.max(1, Math.round(dmg * (1 + pendingNextAttackBuff.pct)));
      state.combat.player.pendingNextAttackBuff = null;
      // Predator's Way's Aunel (23 Dec): "strikes from Concealment" --
      // the real Concealed state (combat.player.concealed, Tier 2 item
      // 2) is set alongside the buff when Aunel grants it. Its own "ends
      // when you attack" USED to be hard-coded right here (an
      // unconditional state.combat.player.concealed = false), from
      // before Nightblade existed and maybeBreakNightbladeConcealmentOnAttack
      // (below) was the only thing that ever broke Concealment.
      //
      // Bug fix (2 Jan 2027), Bug 49: that unconditional clear ran
      // BEFORE maybeBreakNightbladeConcealmentOnAttack got a chance to,
      // a few lines down -- so by the time that generic rule checked
      // .concealed, it was already false, and its own early return
      // (`if (!state.combat.player.concealed) return;`) fired instead
      // of doing its real job: arming Twice the Knife's follow-up, AND
      // (the other half of this bug) respecting the Master of
      // Shadows/Gone in the Mist "cannot break" exemption it already
      // knows how to check. A Feint/Red Tithe-granted buff never sets
      // .concealed at all, so removing this line is a no-op for those;
      // only Aunel's own grant (the one buff source that DOES set it)
      // was ever affected. maybeBreakNightbladeConcealmentOnAttack is
      // now the sole place Concealment breaks on any attack, Aunel's
      // buffed one included.
    }
    dmg = applyNightbladeConcealedAttackBonuses(state, dmg);
    maybeBreakNightbladeConcealmentOnAttack(state);
    resolvedDamageType = weaponDType;
  }
  // Formation spec v0.1 step 3 (18 Dec), §1.5: the attacker's OWN back-
  // row melee penalty -- independent of (and multiplied in after) the
  // cover mitigation above, which is about the DEFENDER. A spell-
  // delivery attack never reaches this (backRowMeleeOutgoingMultiplier
  // returns 1 unless action.delivery === "melee").
  // Bug fix (2 Jan 2027), Bug 89: Bruise's own tree-ability actions
  // (Raw Bolt, etc.) now declare delivery: "melee" (abilitytrees.js,
  // see raw_bolt's own comment) -- Tyler's own ruling that Bruise is a
  // melee-channeled hybrid caster, unlike Mage's true ranged spells
  // (delivery: "spell", still exempt here) -- so this line, and
  // coverIncomingMitigation's identical gate a few lines above, both
  // start doing real work for Bruise's own spells too, which is what
  // lets Rend the Veil's bypass and Grounding Rift's reduction
  // actually affect them.
  dmg = Math.max(1, Math.round(dmg * backRowMeleeOutgoingMultiplier(action && action.delivery, "player", state.combat.player.position, state)));
  // M2 close-out (30 Nov): same by-key dispatch as combat.js's own
  // identical block (rollPlayerDamage) -- see that block's own comment.
  runHookEntry("effect:tempered_steel:growth", state, "player", { state, holder: state, role: "player" });
  state.combat.player.threadsOfConsequencePending = false;
  state.combat.enemyActedFirstThisRound = false;
  runHookEntry("effect:momentum:growth", state, "player", { state, holder: state, role: "player" });
  runHookEntry("effect:worthy_challenge:growth", state, "player", { state, holder: state, role: "player" });
  if ((outgoing.byKey[CRIT_MODIFIER_KEY] || 1) > 1) {
    // M2 close-out (30 Nov): same by-key dispatch as combat.js's own
    // identical block -- see set:Regalia of the Laughing Gale:2:growth's
    // own note.
    runHookEntry("set:Regalia of the Laughing Gale:2:growth", state, "player", { state, holder: state, role: "player" });
    if (state.combat.player.avatarOfChaosTurns > 0) {
      const statName = ["Atk", "Def", "Magic", "Knowledge"][Math.floor(Math.random() * 4)];
      const field = "avatarOfChaos" + statName + "Bonus";
      state.combat.player[field] = Math.min(30, (state.combat.player[field] || 0) + 10);
    }
  }
  // Avatar of War / Soul Leech / Avatar of Passing: applyAndReact.onHitDealt
  // -- see combat.js's own rollPlayerDamage (the byte-identical sibling
  // call site) for the full comment; both replaced the same way.
  // Ash and Ember (23 Dec): creature/damageType added to this ctx so a
  // passive onHitDealt entry can key off "was this hit Fire" (and find
  // the target to apply a status to) -- every pre-existing entry on
  // this hook (healOnEvent, etc.) just ignores the two new fields.
  // Berserker's Bloodlust (24 Dec): isCrit added the same way, reusing
  // the SAME outgoing.byKey[CRIT_MODIFIER_KEY] check this function's
  // own avatarOfChaos block just above already computed -- every
  // pre-existing entry on this hook ignores it too.
  // Bug fix (2 Jan 2027), Bug 57: this call's own return used to be
  // discarded outright ("this function's return is never destructured
  // at either call site", this function's own prior comment, no longer
  // true) -- Elemental Reaction/Chain Reaction (elementalReactionConsume),
  // Leech Draught (leechDraughtHeal) and Black Remedy
  // (blackRemedyHealSplit) all register on this exact hook and all
  // return real flavor lines (a reaction arcing to a second enemy, a
  // heal, a kill's own gold line via a killed enemy further down this
  // function) -- silently dropping them meant the state changes (the
  // heal, the splash damage, the kill) happened for real but nothing
  // ever printed. Captured here and threaded out through this
  // function's own return (onHitDealtLines, below) -- combat.js's
  // byte-identical sibling (rollPlayerDamage) is NOT touched: its own
  // 3 call sites (Riposte/Countercut/Set the Spear, js/data/actions.js)
  // all consume a bare number, not a {dmg, lines} shape, and the bug
  // report names only this function.
  const onHitDealtLines = runReactionHook("applyAndReact.onHitDealt", state, "player", { state, holder: state, role: "player", edmg: dmg, creature, damageType: resolvedDamageType, isCrit: (outgoing.byKey[CRIT_MODIFIER_KEY] || 1) > 1 });
  if (state.combat && creature.passives && creature.passives.length) {
    // applyEnemyFlatDamageReduction is passive armor (Crystal Hide's
    // own -15%, etc.) -- applies regardless of delivery, same as any
    // other incoming-mitigation. applyEnemyOnHitTakenPassives is the
    // REACTION family (Barbed Hide/Quills/Crystal Hide's reflect/
    // Powdered Wings/Residual Memory): Formation spec v0.1 step 2's own
    // "never for ranged/spell" rule -- a Mage/Bruise's own attack (or
    // Riposte, see combat.js's own sibling) is a spell by definition.
    const isAbility = action && (action.elementOnHit || (state.learnedNodes && state.learnedNodes[action.id]));
    const usedAbility = isAbility ? `player:${action.id}` : null;
    dmg = applyEnemyIncomingPassives(state, creature, dmg, { physical: !isSpell, abilityKey: usedAbility });
    if (!isSpell) applyEnemyOnHitTakenPassives(state, creature, dmg);
  }
  if (state.combat) activeEnemySlot(state.combat).hitsTakenFromPlayer = (activeEnemySlot(state.combat).hitsTakenFromPlayer || 0) + 1;
  // Bug fix (31 Dec 2026), Bug 9: Juggernaut's Mountain's Weight (and
  // any other calculateDamage.outgoingFlatBonus entry) was only ever
  // dispatched from rollPlayerDamage's own body (combat.js) -- the
  // formula riposteCounterPlayer/countercutCounterPlayer alone still
  // calls, since nothing else in the live dispatch calls that function
  // at all. playerCore (every basic attack and tree active) instead
  // runs through this function, rollPlayerDamageCoreForPipeline, its
  // "byte-identical copy" forked out for the pipeline rewrite -- which
  // never picked up this dispatch, so the flat bonus only ever applied
  // to a riposte/countercut, never a real attack. Same placement as
  // combat.js's own sibling: after enemy flat reduction/on-hit-taken
  // passives, so the bonus isn't itself shaved down by the target's
  // own flat armor reduction, and before Rau-Mael/Apex Predator below
  // so a Mountain's-Weight-boosted hit can still trigger an execute.
  // Bug fix (2 Jan 2027), Bug 82: `action` added -- Unified Theory
  // (tree:bruise:unified_theory) reads ctx.action.magicPctByRank to
  // tell a real elemental cast apart from a weapon swing; this ctx
  // never carried `action` at all, so that read always failed and the
  // bonus applied to every hit unconditionally, spell or not.
  dmg += sumNumeric(runHook("calculateDamage.outgoingFlatBonus", state, "player", { state, holder: state, role: "player", creature, dmg, action }));

  // Predator's Way's Rau-Mael (23 Dec): "a Normal or Elite enemy below
  // 25%/30% Health dies outright; a Boss or World Boss takes 250%
  // Attack instead." action.executeFallback.thresholdPctByRank (rank-
  // scaled 25%/30%) is the only thing that scales by rank -- the 250%
  // fallback itself is flat, carried entirely by this action's own
  // atkPctByRank, above. Checked LAST, after every reduction this
  // function applies to dmg (flat armor included, just above), not
  // right after the base roll -- a real execute must survive every
  // later multiplier, not just the ones that happened to run first. On
  // a real execute, dmg is forced up to at least the target's current
  // hp so the EXISTING hp-subtraction/resolveKill path in this
  // function's own caller (calculateDamagePlayerActor, unchanged)
  // performs the actual kill -- no separate kill call here, so item 8's
  // onKill hook still fires exactly once, same as any other kill. A
  // boss/world_boss (resolveExecute's own exempt case) just keeps
  // whatever the normal 250% Attack roll already computed.
  let realExecuteFiredThisHit = false;
  if (!isSpell && action && action.executeFallback) {
    const execRank = Math.min((state.learnedNodes && state.learnedNodes[action.id]) || 1, action.executeFallback.thresholdPctByRank.length);
    // Nightblade's Shrouded Execution (24 Dec): "+5/10 percentage
    // points while Concealed" on any execute threshold, Rau-Mael's own
    // (the only executeFallback action that exists today) included. No
    // modifier-bucket hook wraps thresholdPct (it's a local read here,
    // not dispatched through calculateDamage.*), so this reads the
    // learned node directly, the same way a handful of other single-
    // purpose numeric reads elsewhere in this engine do (Twin
    // Attunement's secondaryElement, Butcher's Gamble's hit count) when
    // no existing bucket fits.
    const shroudedExecutionBonus = wasConcealedForThisAttack && state.learnedNodes.shrouded_execution
      ? [0.05, 0.10][Math.min(state.learnedNodes.shrouded_execution, 2) - 1] : 0;
    const thresholdPct = action.executeFallback.thresholdPctByRank[execRank - 1] + shroudedExecutionBonus;
    const execResult = resolveExecute(activeEnemySlot(state.combat), thresholdPct);
    if (execResult.executed) { dmg = Math.max(dmg, activeEnemySlot(state.combat).hp); realExecuteFiredThisHit = true; }
  }
  // Hunt Master's Apex Predator (24 Dec capstone): "your Marked target,
  // if it would drop below 20% Health from your hit, instead drops to
  // exactly 20%, once per fight (twice at rank 2 -- Iron Mountain's own
  // once/twice-by-rank precedent, Juggernaut, since the doc's own
  // effect column gives this capstone no second number to read
  // instead); thereafter normal." Checked LAST, after every reduction
  // AND Rau-Mael's own execute fallback just above (an execute forcing
  // dmg up to a kill is a deliberate, separate mechanic this floor-save
  // must never undo -- realExecuteFiredThisHit guards against it) -- a
  // floor on the RESULTING health value, not a damage-value ceiling the
  // way Immovable/Unyielding Wall/Perfect Fleshcraft's calculateDamage.cap
  // members are, since it needs the target's CURRENT hp (not just
  // maxHp) to know how far this hit would actually push it. No existing
  // cap primitive reads current hp, so this is new, narrowly scoped to
  // the one capstone that needs it.
  // Bug fix (2 Jan 2027), Bug 51: this used to gate on
  // state.combat.activeIndex (the enemy the player is currently
  // FACING) and then read activeEnemySlot(state.combat) for the floor
  // -- correct for a single-target action, but Volley/Sweep/Impaler
  // (packSplash/multi-target actions) call this same function once
  // per enemy actually hit, each against a different real target.
  // Against a splash, every one of those calls still shared the SAME
  // activeIndex/activeEnemySlot, so the floor-save fired on every
  // splash hit whenever the faced enemy happened to be Marked (even
  // hits landing on other, unmarked enemies), and never fired for the
  // Marked enemy if it wasn't the one currently faced.
  //
  // target.index (the combatant view's own field, makeEnemyCombatant,
  // combatant.js) is this hit's real target identity -- NOT
  // state.combat.enemies.indexOf(enemySlot): a basic attack's own
  // target is a getter-based shim object (built once, just above this
  // function's own call chain, to always read live off
  // activeEnemySlot(state.combat)) that is never itself an element of
  // combat.enemies, so indexOf(enemySlot) always returned -1 for the
  // single-target case this capstone already had working. target.index
  // is set correctly either way: state.combat.activeIndex for that
  // shim, or the splash target's own real index for Volley/Sweep/
  // Impaler's per-enemy combatants -- the same index
  // huntersMarkTargetIndex itself is stored as (combat.js's own field
  // comment).
  if (!realExecuteFiredThisHit && state.learnedNodes.apex_predator && target.index === state.combat.player.huntersMarkTargetIndex) {
    const uses = state.combat.player.apexPredatorUsedThisFight || 0;
    const maxUses = state.learnedNodes.apex_predator >= 2 ? 2 : 1;
    if (uses < maxUses) {
      const floorHp = Math.round(enemySlot.maxHp * 0.20);
      if (enemySlot.hp - dmg < floorHp) {
        dmg = Math.max(0, enemySlot.hp - floorHp);
        state.combat.player.apexPredatorUsedThisFight = uses + 1;
      }
    }
  }
  return { dmg, physicalBranch: !isSpell, onHitDealtLines };
}

// Step 1e completion handoff: reads only the action definition's own
// declared fields (openingReach/extraDamageMultiplierFn/
// usesOrchestratorDmgMult/extraElementMultiplier/borrowedSecondsBonusInDamage/
// reportPhysical) -- never action.id. Each field's
// value, per action, is set in js/data/actions.js or
// elementabilities.js's own `action` block; see js/data/actions.js's own
// header for what each one means and which action used to need which
// `action.id === ...` branch for it (Flurry's own second-roll note
// below still applies unchanged -- it's about STEP ORDERING, not
// per-action identity).
function calculateDamagePlayerActor(actor, target, action, ctx, hitInfo) {
  const state = ctx.state;
  const enemySlot = target.store;
  const creature = enemySlot.creatureObj;
  const isElement = !!action.elementOnHit;
  // Mage class trees (23 Dec): "fromActiveElement" (see spellDType's own
  // note below) also needs to flow into THIS function's own returned
  // activeElement -- not just the DAMAGE_TYPES_V2 mitigation branch --
  // since dmgInfo.activeElement is what applyAndReactPlayerActor writes
  // to enemySlot.lastDamageType (death-line flavor) and passes to
  // flavor-line callbacks. Reading state.activeElement directly here
  // (rather than threading it through yet another param) matches this
  // function's own existing pattern of reading state fields by name.
  const activeElement = isElement ? action.id : action.damageType === "fromActiveElement" ? state.activeElement : (action.picksElement ? action.activeElement : undefined);

  const core = rollPlayerDamageCoreForPipeline(actor, target, ctx, activeElement, action);
  let dmg = core.dmg;
  const physicalBranch = core.physicalBranch;
  // Bug fix (2 Jan 2027), Bug 57: threaded out to this function's own
  // return (onHitDealtLines), then on to applyAndReactPlayerActor --
  // see rollPlayerDamageCoreForPipeline's own comment on this field.
  const onHitDealtLines = core.onHitDealtLines;

  // Disarm's own original order is multiply-by-0.7 THEN openingReach
  // (not the other way around) -- since Math.round happens at each step,
  // this order is NOT interchangeable with openingReach-then-multiply in
  // general (only basic_attack's own default multiplier of 1 makes the
  // two orders equivalent for it specifically), so extraDamageMultiplierFn
  // runs first, matching Disarm's original, for every action.
  dmg = Math.round(dmg * (action.extraDamageMultiplierFn ? action.extraDamageMultiplierFn(state) : 1));

  // Ambush (2d close-out): same slot extraDamageMultiplierFn used to
  // occupy for this action -- ambushMultiplier(state) is now dispatched
  // through the registry's own "effect:ambush_mastery" entry (lateOutgoingPhase
  // "ambush") instead of being called directly from tactics.js, so it's
  // in a bucket like every other damage multiplier (R3). Single
  // Math.round, same as the inline call it replaces; action.lateOutgoingGroup
  // is unset (and this a no-op) for every action except ambush.
  // Bug fix (2 Jan 2027), Bug 41: see applyOpeningReach's own comment
  // (combat.js) -- every player-role call of calculateLateOutgoingMultiplier
  // needs a real ctx.state, not just `holder`, or Pack Instinct/Kill
  // Zone's own `when` crashes the instant either is learned.
  if (action.lateOutgoingGroup) dmg = calculateLateOutgoingMultiplier(state, "player", { holder: state, role: "player", state, edmg: dmg, bucketTotals: action._bucketTotals || (action._bucketTotals = {}) }, action.lateOutgoingGroup).edmg;

  const openingReach = action.openingReach || "none";
  if (openingReach === "physicalGated" ? physicalBranch : openingReach === "unconditional") {
    dmg = applyOpeningReach(state, dmg);
  }

  // Lightning's second roll: only computed AT ALL if the first hit didn't
  // already kill -- see applyAndReactPlayerActor's lightningOnHit hook for
  // why this can't be precomputed here, before step 5 has even applied
  // the first hit (it would increment state.combat.hitsTakenFromPlayer an
  // extra, unused time whenever the first hit is lethal). Caught by this
  // step's own Layer 2 check originally, not Layer 1 -- see
  // lightningOnHit's own comment in js/data/actions.js.
  if (action.usesOrchestratorDmgMult) dmg = Math.round(dmg * (action.extraElementMultiplier || 1) * action.dmgMult);

  // Borrowed Seconds (2d close-out): dispatched through the registry's
  // "effect:borrowed_seconds" entry (lateOutgoingPhase "borrowedSeconds")
  // instead of the inline hasEffect+modulus check -- the entry's own
  // value function still reads borrowedSecondsActive(ctx.holder)
  // unchanged, so it's a no-op (factor 1, edmg unchanged) exactly when
  // the old inline condition was false, same single Math.round either way.
  // Bug fix (2 Jan 2027), Bug 41: same ctx.state gap as just above.
  if (action.borrowedSecondsBonusInDamage) dmg = calculateLateOutgoingMultiplier(state, "player", { holder: state, role: "player", state, edmg: dmg, bucketTotals: action._bucketTotals || (action._bucketTotals = {}) }, "borrowedSeconds").edmg;

  const reportPhysical = action.reportPhysical === "coreBranch" ? physicalBranch : true;

  return { shortCircuit: false, edmg: dmg, kind: "enemy", isPhysical: physicalBranch, reportPhysical, activeElement, onHitDealtLines };
}

function applyAndReactPlayerActor(actor, target, dmgInfo, ctx, action) {
  const state = ctx.state;
  const enemySlot = target.store;
  const creature = enemySlot.creatureObj;
  const edmg = dmgInfo.edmg;
  const isPhysical = dmgInfo.isPhysical;

  // Siege Corps atk charge (step 1e handoff §3.2 purity fix): peeked in
  // step 4 via stat(state, actor, "atk") -- consumed here, once, only
  // when the physical branch actually read it (effectivePlayerAtk, which
  // this charge used to ride through, is only ever called from the
  // physical branch — see this section's own header).
  if (isPhysical) consumeSiegeCorpsAtkCharge(state);

  // Brace/Guarded Strike/Sure Foundation: consumed here -- see this
  // section's own header for why (stat()-purity, same split 1d made for
  // the ally-attack path on this exact creature object).
  consumeRetaliationDefBonus(creature, "enemy");
  if (isPhysical) {
    grantSureFoundationCharge(creature, "enemy", { state, holder: creature, role: "enemy" });
  }

  // Step 1e completion handoff: dispatch reads only action.elementOnHit
  // (a hook NAME, declared per-element in js/data/elementabilities.js)
  // -- never action.id. An element's on-hit effect sets lastDamageType to
  // the ELEMENT ITSELF (never "physical", unlike every other player
  // action) and never calls applyPhysicalOnHitEffects. Kill resolution is
  // NOT done here: useElementAbilityLegacy's own kill check happens AFTER
  // synergy and Spell Echo, both OUTSIDE this function's shape -- the
  // orchestrator (useElementAbility) does it instead, once, after calling
  // this, using castDamageDealt below. This is the one player action
  // shape where applyAndReact does not resolve the kill itself.
  if (action.elementOnHit) {
    enemySlot.lastDamageType = action.id;
    enemySlot.hp -= edmg;
    const hookResult = PIPELINE_HOOKS[action.elementOnHit]({ state, actor, target, enemySlot, creature, edmg, action, dmgInfo, pipelineCtx: ctx });
    // Bug fix (2 Jan 2027), Bug 57: onHitDealtLines (dmgInfo, from
    // rollPlayerDamageCoreForPipeline) applies here too -- the hook
    // that computed them doesn't care whether this action turns out to
    // be an elementOnHit one.
    return { lines: [...hookResult.lines, ...(dmgInfo.onHitDealtLines || [])], damage: edmg, killed: false, isPhysicalHit: isPhysical, castDamageDealt: hookResult.castDamageDealt };
  }

  // reportPhysical: what gets REPORTED (lastDamageType, whether
  // on-hit-effects run) -- basic_attack reports the true internal
  // branch (action.reportPhysical === "coreBranch"); Decoy/Ambush/Disarm
  // always report "physical" regardless (action.reportPhysical ===
  // "always") -- see calculateDamagePlayerActor's own header on this
  // asymmetry.
  const reportPhysical = dmgInfo.reportPhysical;

  enemySlot.hp -= edmg;
  enemySlot.lastDamageType = reportPhysical ? "physical" : dmgInfo.activeElement;
  // R2b (30 Nov, item 1): the enemy-as-defender onZeroDamage dispatch --
  // mirrors applyAndReact's own ally-target branch (R1b, 28 Nov). No
  // registry entry's holders include "enemy" for this hook without also
  // requiring COMBAT_UNIFY.R2, so this is a no-op today, byte-identical.
  // (onHitTaken itself is NOT added here: Sure Foundation's own registry
  // entry -- effect:dra_e05_sure_foundation -- is deliberately dispatched
  // ONLY from grantSureFoundationCharge's 4 exact call sites, `when:
  // null` by design per that entry's own notes; a generic dispatch here
  // would fire it a second time.)
  const zeroDamageLinesPlayer = COMBAT_UNIFY.R2 && edmg === 0 ? runReactionHook("applyAndReact.onZeroDamage", creature, "enemy", { state, holder: creature, role: "enemy" }) : [];
  // Bug fix (2 Jan 2027), Bug 62: see maybeApplyPlayerInfusedStatus's own
  // header -- the ally-side twin of this call already sits in the
  // equivalent spot in applyAndReactAllyActor, right after that hit's own
  // lastDamageType write.
  const infusedLinesPlayer = maybeApplyPlayerInfusedStatus(state, enemySlot, edmg);
  const lines = action.flavorLine(state, creature, edmg, dmgInfo);
  // Bug fix (2 Jan 2027), Bug 57: onHitDealtLines (dmgInfo, threaded
  // from rollPlayerDamageCoreForPipeline's own applyAndReact.onHitDealt
  // dispatch) -- see that function's own comment for what this
  // recovers (Elemental Reaction/Chain Reaction, Leech Draught, Black
  // Remedy). After the attack's own flavor line, before onZeroDamage
  // (onHitDealt already fired, and only makes sense, well before a
  // zero-damage hit would be known).
  lines.push(...(dmgInfo.onHitDealtLines || []));
  lines.push(...zeroDamageLinesPlayer);
  lines.push(...infusedLinesPlayer);

  // No "&& enemySlot.alive" guard here, unlike the ally-actor branches
  // above -- playerAttackLegacy's own kill check is the bare
  // `state.combat.hp <= 0`, and enemySlot here is the stale-creature
  // shim built in the orchestrator (see playerAttack's own comment),
  // which has no independent .alive tracking of its own to check.
  if (enemySlot.hp <= 0) {
    // Bug fix (31 Dec 2026): resolveKill (combat.js) assumes the enemy
    // that died is whichever one combat.activeIndex currently points at
    // -- true for the primary target (already the active enemy, so
    // this is a no-op there), but false for a packSplash/multi-target
    // kill (Cleave, Sweep, Elemental Barrage, Scattershot, ...), where
    // THIS hit can land on a different enemy entirely. Without pointing
    // activeIndex at this specific target first, a splash kill marked
    // the ACTIVE enemy dead instead of the one that actually died,
    // leaving the real corpse's slot alive at <=0 Health to pay out
    // gold/loot/XP again whenever something next resolved it. Same
    // save/restore shape killEnemyAsAlly (companion.js) already uses
    // for the identical ally-side case, except the restore is
    // conditional here: resolveKill's own survivor pick must stand
    // when this WAS the active enemy (the ordinary single-target kill
    // path, unchanged), and only gets overridden back to the player's
    // real target when a splash kill elsewhere left it still alive.
    //
    // Bug fix (31 Dec 2026, follow-up): target.index can't be trusted
    // as "this target's real slot" the way the paragraph above assumed.
    // usePlayerAction's own primary target (resolver.js) is a
    // stale-creature SHIM whose .hp getter/setter always routes through
    // activeEnemySlot(state.combat) -- "whichever enemy is active right
    // now" -- while its .index and .creatureObj are frozen at
    // construction. Wild Swings/Twin Fury's repeatSameTarget bolts
    // (chooseTargets' randomBolts branch) reuse this SAME shim as
    // `pick`, so state.combat.enemies.indexOf(pick) there is ALWAYS -1
    // (the shim is never actually an element of state.combat.enemies) --
    // a later bolt that kills would hand resolveKill activeIndex = -1
    // and crash. And once an EARLIER hit in the same multi-hit/
    // follow-up sequence (Twin Strike, Unending Onslaught, an earlier
    // bolt) kills the shim's original enemy and moves activeIndex to a
    // survivor, the shim's .hp now silently tracks that NEW survivor --
    // so a later hit's damage actually lands on the survivor, but
    // target.index/creature (frozen at the original enemy) would tell
    // resolveKill to re-process the ALREADY-dead original, paying it out
    // a second time while the real kill goes unresolved. The fix:
    // enemySlot (target.store) is a real element of state.combat.enemies
    // for every genuinely-independent target (Cleave/Sweep splash,
    // Scattershot/Elemental Barrage's random bolts) -- looking it up by
    // identity gives the correct real slot there. For the shim case,
    // it's never in the array (indexOf is always -1), so falling back
    // to activeIndex is exactly right: the shim's own .hp getter/setter
    // already made activeIndex the one true pointer to whichever enemy
    // is actually being hurt, no matter how many earlier hits in this
    // same action already moved it.
    const realIndex = state.combat.enemies.indexOf(enemySlot);
    const diedAtIndex = realIndex !== -1 ? realIndex : state.combat.activeIndex;
    const prevActiveIndex = state.combat.activeIndex;
    state.combat.activeIndex = diedAtIndex;
    // `creature` (captured above as enemySlot.creatureObj) is frozen at
    // the shim's construction, same staleness as .index -- when the
    // shim-fallback case above just re-pointed diedAtIndex at a
    // survivor the shim's own .hp tracked into, resolveKill still needs
    // THAT survivor's real creature (level/dangerClass/loot table/
    // flavor all read off it), not the already-dead original.
    const dyingCreature = (state.combat.enemies[diedAtIndex] && state.combat.enemies[diedAtIndex].creatureObj) || creature;
    lines.push(...resolveKill(state, dyingCreature));
    if (state.combat && diedAtIndex !== prevActiveIndex && state.combat.enemies[prevActiveIndex] && state.combat.enemies[prevActiveIndex].alive) {
      state.combat.activeIndex = prevActiveIndex;
    }
    return { lines, damage: edmg, killed: true, isPhysicalHit: isPhysical };
  }
  if (action.onHitEffectsForm === "gated") {
    // basic_attack only: isPhysical-gated, plus Arena Riposte.
    if (isPhysical) lines.push(...applyPhysicalOnHitEffects(state, creature));
    // Formation spec v0.1 step 2: a melee reaction (Arena Riposte/Arena
    // Counter included) never triggers off a ranged/spell hit -- missing
    // here even though applyPhysicalOnHitEffects right above already
    // has the same isPhysical gate (a Mage/Bruise's own basic attack is
    // itself a spell, so this let Arena Riposte/Counter fire off a
    // spellcaster's basic attack until now).
    if (isPhysical && edmg > 0 && action.arenaRiposte) lines.push(...arenaRiposteCounterOnPlayer(state, creature));
  } else {
    // onHitEffectsForm: "unconditional" -- no isPhysical gate, and no
    // Arena Riposte at all. No current action declares this (every
    // roll-based action today uses "gated"); the old Decoy/Ambush/
    // Disarm tactics did, before their removal (Tier 1 item 1, 24 Dec)
    // -- none of them ever called arenaRiposteCounterOnPlayer, only
    // playerAttack does. Left in place for a future action that might
    // need the unconditional form again.
    lines.push(...applyPhysicalOnHitEffects(state, creature));
    // M1 close-out (30 Nov): dispatched by key (effect:evasive_release,
    // modifiers.js) at this exact position -- see that entry's own note.
    lines.push(...runHookEntry("effect:evasive_release", state, "player", { state, holder: state, role: "player", evasiveReleaseCheck: action.evasiveReleaseCheck }));
  }
  // Generic, chance-gated on-hit effect: declared as { chance, hookName }
  // on the definition (named hook resolved by NAME, never by action
  // identity), so a new skill with a genuinely new on-hit mechanic adds
  // one hook and this one field, nothing else. None of today's 11
  // real actions use this -- introduced for the step 1e completion
  // handoff's own test-strike proof.
  if (action.onHitChanceEffect && edmg > 0 && Math.random() < action.onHitChanceEffect.chance) {
    lines.push(...PIPELINE_HOOKS[action.onHitChanceEffect.hookName]({ state, actor, target, enemySlot, creature, edmg, action, dmgInfo, pipelineCtx: ctx }));
  }
  // Spellblade's Warded Strikes (24 Dec): "Blade Channel gives you a
  // barrier equal to 20/30% of the damage it deals" -- a new, generic,
  // declared field (action.selfBarrierPctOfDamageDealtByRankOfNode: the
  // OTHER node (Warded Strikes) whose OWN rank indexes the pctByRank
  // array declared alongside it, since the % scales with Warded
  // Strikes being learned, not with Blade Channel's own rank; same
  // cross-node-field convention as appliesRiderChanceOverrideIfNodeRank
  // just below). Read right here where edmg (the real, post-mitigation
  // damage this hit just dealt) is already known. grantTempHealthBuffer
  // is the one-buffer-per-friendly primitive (Item 5) -- Math.max-
  // merges against whatever Self-Ward/a prior cast already left,
  // rather than stacking additively.
  if (action.selfBarrierPctOfDamageDealtByRankOfNode && edmg > 0 && actor.kind === "player") {
    const cfg = action.selfBarrierPctOfDamageDealtByRankOfNode;
    const otherRank = state.learnedNodes[cfg.node] || 0;
    if (otherRank > 0) {
      const pct = cfg.pctByRank[Math.min(otherRank, cfg.pctByRank.length) - 1];
      grantTempHealthBuffer(state.combat.player, Math.round(edmg * pct));
    }
  }
  // Mage class trees (23 Dec), Evocation: applyActiveElementRider
  // (combat.js) existed since Item 4 but nothing ever called it -- this
  // is its first real caller. Same { chance, ... } shape as
  // onHitChanceEffect just above, deliberately a SEPARATE declared
  // field (not reusing onHitChanceEffect's own hookName slot) since a
  // rider dispatches dynamically off state.activeElement, never a
  // fixed hook name an action could declare up front. Deepened Element
  // rank 2's "makes Burst's rider always apply" is a DIFFERENT node's
  // rank overriding THIS action's own chance -- appliesRiderChanceOverrideIfNodeRank
  // (optional: {node, minRank, chance}) reads that other node's learned
  // rank generically, the same cross-node-field convention as
  // waivesActionCostIfLearned/secondTargetIfNodeRank elsewhere in this
  // series, rather than hardcoding "elemental_burst checks deepened_element".
  // Spellblade's Arc Edge/Elemental Avatar (24 Dec): "your basic
  // attacks have a 15/25% chance to apply your rider" / "always apply
  // your rider" for 3 rounds. basic_attack never declares its own
  // appliesRiderChance (a plain weapon swing carries no rider by
  // default, by design, for every class) -- declared generically on
  // basic_attack's own action def instead (action.appliesRiderChanceByRankOfNode
  // / action.appliesRiderChanceGuaranteedWhileField, js/data/actions.js)
  // rather than branched on action.id here (P4 -- no action-identity
  // checks in this file), the same "byRankOfNode"/"WhileField" shape as
  // this file's own selfBarrierPctOfDamageDealtByRankOfNode and
  // elementalAvatarDamageBonus just below -- a no-op for any action
  // that doesn't declare these fields. Not folded into
  // appliesRiderChanceOverrideIfNodeRank, which only widens an action
  // that ALREADY declares a base chance.
  const arcEdgeCfg = action.appliesRiderChanceByRankOfNode;
  const arcEdgeRank = arcEdgeCfg && state.learnedNodes && (state.learnedNodes[arcEdgeCfg.node] || 0);
  const avatarField = action.appliesRiderChanceGuaranteedWhileField;
  const elementalAvatarActive = avatarField && state.combat.player[avatarField] > 0;
  if ((action.appliesRiderChance != null || arcEdgeRank || elementalAvatarActive) && edmg > 0) {
    const override = action.appliesRiderChanceOverrideIfNodeRank;
    const overrideActive = override && (state.learnedNodes[override.node] || 0) >= override.minRank;
    const chance = elementalAvatarActive ? 1
      : overrideActive ? override.chance
      : arcEdgeRank ? arcEdgeCfg.chanceByRank[Math.min(arcEdgeRank, arcEdgeCfg.chanceByRank.length) - 1]
      : action.appliesRiderChance;
    if (Math.random() < chance) {
      lines.push(...applyActiveElementRider({ state, actor, target, enemySlot, creature, edmg, action, dmgInfo, pipelineCtx: ctx }).lines);
    }
    // Kabal Discipline's Hand of the Kabal (23 Dec): "for 3 rounds your
    // spells apply both elements' riders" -- the OTHER element's rider
    // (whichever of primary/secondary isn't currently active) applies
    // too, guaranteed, reusing applyActiveElementRider with a
    // temporary state.activeElement swap rather than a second rider
    // mechanic. No-op without a secondaryElement (every non-Mage, and
    // a Mage without Twin Attunement).
    if (state.combat.player.handOfTheKabalTurnsLeft > 0 && state.secondaryElement) {
      const savedElement = state.activeElement;
      state.activeElement = savedElement === state.primaryElement ? state.secondaryElement : state.primaryElement;
      lines.push(...applyActiveElementRider({ state, actor, target, enemySlot, creature, edmg, action, dmgInfo, pipelineCtx: ctx }).lines);
      state.activeElement = savedElement;
    }
  }
  // Old Magic (24 Dec, Bruise advanced), Echoes fork: every ability
  // tagged damageType: "fromActiveElement" (every real "elemental cast"
  // a Bruise has -- Wildcasting's own Raw Bolt/Wild Surge/Scattershot,
  // plus any other tree's fromActiveElement actives) writes its own
  // resolved hit here, read back by Recollection/Grand Recollection
  // below as "the last element-dealing ability used." A capped (3),
  // most-recent-first, deduped-by-name history list, not just a single
  // field, for Grand Recollection's own "last THREE DISTINCT" -- a
  // single field would only ever answer Recollection's own question.
  // lastOldMagicEcho guards against Twin Casting firing off its OWN
  // echo (resolveOldMagicElementalProc's synthetic action is marked
  // isOldMagicEcho below) -- the doc's own playtest-watch items don't
  // ask for a runaway chain, and the conservative reading (no chain)
  // is the one taken here, flagged rather than silently assumed.
  if (action.damageType === "fromActiveElement" && edmg > 0 && !action.isOldMagicEcho) {
    const entry = { name: action.name, damageDealt: edmg, elementKey: state.activeElement };
    state.combat.player.lastElementalAbilityUsed = entry;
    const hist = state.combat.player.lastElementalAbilitiesUsed || [];
    state.combat.player.lastElementalAbilitiesUsed = [entry, ...hist.filter((h) => h.name !== entry.name)].slice(0, 3);
    // Twin Casting (24 Dec): "10%/18% chance any elemental cast repeats
    // at 40% effect" -- an AUTOMATIC trigger, independent of
    // Recollection's own manual recast; both read/write the history
    // above but never call each other.
    const twinRank = (state.learnedNodes && state.learnedNodes.twin_casting) || 0;
    if (twinRank > 0 && Math.random() < [0.10, 0.18][Math.min(twinRank, 2) - 1]) {
      lines.push(...resolveOldMagicElementalProc(state, creature, edmg, 0.40, entry.elementKey,
        (c, e) => `The cast echoes of its own accord for ${e} more damage.`));
    }
    // Arcane Bleed (24 Dec): "elemental hits also apply a 3-round DoT
    // worth 15%/25% of the hit" -- dotPerTurn (enemystatus.js's own
    // per-application override field, "set by whichever ability/rider/
    // item applied it") carries the fraction-of-THIS-hit magnitude a
    // static STATUS_EFFECTS entry can't express on its own, same
    // pattern Hunt Master's Relentless Tracking/Nightblade's Creeping
    // Dread both already needed for a per-rank (not per-hit) magnitude.
    const bleedRank = (state.learnedNodes && state.learnedNodes.arcane_bleed) || 0;
    if (bleedRank > 0) {
      const pct = [0.15, 0.25][Math.min(bleedRank, 2) - 1];
      // Bug fix (2 Jan 2027), Bug 108: activeEnemySlot(state.combat) is
      // whichever enemy is merely FACED (combat.activeIndex) -- wrong
      // the instant this hit's real target (enemySlot, this function's
      // own target.store, already used above for the elementOnHit
      // branch's own hp/lastDamageType writes) is a different enemy.
      // Same bug, same fix, as every xOnHit hook already got for Bug
      // 68 -- the comment this replaced had the reasoning backwards:
      // enemySlot/target.store is this exact function's own proven-live
      // reference for the real hit target, not a stale snapshot.
      applyEnemyStatus(enemySlot, "arcane_bleed", { turns: 3, appliedBy: "player", dotPerTurn: Math.max(1, Math.round(edmg * pct)) });
    }
  }
  // Old Magic, Root: Flicker of the Old Ways ("melee attacks have a 15%
  // chance to also deal half damage of your primary element") -- gated
  // on the COMPLEMENT of the branch just above (damageType !==
  // "fromActiveElement"), so it never fires on the player's own actual
  // elemental casts, only basic attacks and other physical tree actives.
  // Improvised Rune (Scholar's Grip) is its OWN active with a GUARANTEED
  // proc instead of a 15% roll -- action.oldMagicRunePctByRank, read by
  // rank the same "declared field on the casting action" way every
  // other by-rank active field in this series is, rather than gated on
  // a learned-node chance at all.
  if (action.damageType !== "fromActiveElement" && edmg > 0) {
    const flickerRank = (state.learnedNodes && state.learnedNodes.flicker_of_the_old_ways) || 0;
    if (flickerRank > 0 && Math.random() < 0.15) {
      lines.push(...resolveOldMagicElementalProc(state, creature, edmg, 0.50, state.primaryElement,
        (c, e) => `A flicker of the old ways answers, for ${e} more damage.`));
    }
    if (action.oldMagicRunePctByRank) {
      const rank = (state.learnedNodes && state.learnedNodes.improvised_rune) || 1;
      const pct = action.oldMagicRunePctByRank[Math.min(rank, action.oldMagicRunePctByRank.length) - 1];
      lines.push(...resolveOldMagicElementalProc(state, creature, edmg, pct, state.primaryElement,
        (c, e) => `The rune you scrawled flares, for ${e} more damage.`));
    }
  }
  return { lines, damage: edmg, killed: false, isPhysicalHit: isPhysical };
}

// ---- Orchestrator: the player's basic attack (combat.js's "fight" verb,
// step 1e-i). Everything NOT part of the five-step pipeline itself (turn
// bookkeeping, speed initiative, action-type tracking, the rest of the
// round's initiative order, low-health/evasion/Riposte checks, the
// tactics line, Reflect Death) stays exactly where playerAttackLegacy had
// it — only the attack roll/damage/application in the middle is now
// pipeline-driven. See this file's own step 1e-i header, above, for what
// moved into calculateDamagePlayerActor and why.
function playerAttack(state) {
  if (!state.combat) return ["There's nothing here to fight."];
  let creature = getCombatCreature(state);
  if (creature.friendly) {
    return [`${withThe(creature.name, true)} has done you no harm. Attacking it seems both unwise and unkind.`];
  }
  // Bug fix (31 Dec 2026), Bug 12: usePlayerAction (resolver.js) is the
  // ONLY place that ever wrote combat.player.actionIdInFlight -- so once
  // a standard-shaped tree action like Press the Gap or Breaking Point
  // had been cast, this field stayed stamped with THAT action's id for
  // every turn afterward, since a basic attack never goes through
  // usePlayerAction at all and never overwrote it. Press the Gap's own
  // calculateDamage.outgoing (+30/50% "an ally hit this target" bonus)
  // and Breaking Point's own onKill (cooldown reset) both gate on
  // actionIdInFlight === their own id specifically, meant to scope each
  // to its OWN cast -- so a later basic attack (or any other action that
  // doesn't flow through usePlayerAction) kept silently qualifying for
  // Press the Gap's damage bonus, or wrongly resetting Breaking Point's
  // cooldown, as long as the stale id from several turns ago was still
  // sitting there. Stamped with this action's own identity here, same
  // as usePlayerAction's own convention, so the field only ever reflects
  // whichever action is CURRENTLY resolving.
  state.combat.player.actionIdInFlight = "basic_attack";

  const out = beginTurn(state);
  if (!state.combat) return out;
  state.combat.turnTaken = true;
  if (activeEnemySlot(state.combat).hp <= 0) {
    out.push(...resolveKill(state, creature));
    if (!state.combat || state.health <= 0) return out;
  }
  // Bug fix (31 Dec 2026): `creature` used to stay pinned to whoever was
  // active when this function STARTED, even though beginTurn's own
  // per-round burn/bleed tick can kill the active enemy and advance
  // state.combat.activeIndex to its replacement all on its own
  // (resolveKill, inside that per-enemy loop) without ever tripping the
  // hp<=0 check just above (that check only catches a kill nobody
  // resolved yet, not one beginTurn already finished and moved past).
  // A target that bled to death as the round started would leave every
  // stat read below keyed off the dead enemy while the hit itself
  // landed on its replacement via state.combat's own live proxy -- the
  // right enemy took the damage, with the wrong enemy's Defense, resist
  // tags, and kill rewards. Re-sync unconditionally so `creature` always
  // matches whichever enemy combat.activeIndex now actually points to.
  creature = getCombatCreature(state);
  out.push(...resolveSpeedInitiative(state, creature));
  if (!state.combat || state.health <= 0) return out;
  // Same resync, same reason: resolveSpeedInitiative just above is the
  // per-round ally/faster-enemy turn loop and can itself kill the active
  // enemy (a pre-emptive strike provoking a companion's own retaliation,
  // say) and move state.combat.activeIndex on. This used to be a
  // documented, deliberately-unfixed sibling of the bleed-at-round-start
  // gap just above (a prior restructuring pass flagged it rather than
  // widen its own scope) -- fixed together here, same root cause.
  creature = getCombatCreature(state);
  out.push(...applyEndlessStudy(state, "attack"), ...applyWanderersReward(state, "attack"), ...applyActionTypeTracking(state, "attack"));

  const isPhysical = !(state.flags.isMage && state.primaryElement);
  const activeElement = isPhysical ? null : pickElement(state);

  // enemySlot below is a thin shim, NOT a real per-fight record: its
  // creatureObj is fixed to this same stale `creature`, while its
  // mutable fields (hp/maxHp/lastDamageType/position) forward to
  // state.combat's own proxy, reproducing exactly which parts of the
  // original read stale and which stay live. `position` added here
  // (bug fix, 30 Dec 2026) -- rollPlayerDamageCoreForPipeline's own
  // coverMit computation reads enemySlot.position to find out if this
  // target is covered, and a basic attack's enemySlot never carried one
  // (it predates the Formation spec's cover mechanic), so
  // isBackRowCovered's own `if (!position) return false` guard always
  // took the no-cover branch for a plain basic attack, letting it hit a
  // covered back-row enemy at full damage.
  const enemySlot = {
    // Bug fix (31 Dec 2026), Bug 11 follow-up: this shim had the exact
    // same frozen-creatureObj gap usePlayerAction's own identical shim
    // (resolver.js) was fixed for -- a basic attack's own follow-up
    // hits (Dual-Wield Training, Unending Onslaught, both below, which
    // reuse this one shim via resolvePlayerExtraHits) can run after the
    // primary hit already killed this target and resolveKill moved
    // activeIndex to a survivor; .hp/.maxHp/etc already tracked that
    // survivor live, but creatureObj stayed pinned to the dead enemy,
    // so a follow-up hit's mitigation (effectiveEnemyDefense, combat.js,
    // which looks a slot up by creatureObj identity) kept reading the
    // dead enemy's own Defense/status/dangerClass. Live getter, same
    // convention as every other field here.
    get creatureObj() { return activeEnemySlot(state.combat).creatureObj; },
    get hp() { return activeEnemySlot(state.combat).hp; },
    set hp(v) { activeEnemySlot(state.combat).hp = v; },
    get maxHp() { return activeEnemySlot(state.combat).maxHp; },
    get lastDamageType() { return activeEnemySlot(state.combat).lastDamageType; },
    set lastDamageType(v) { activeEnemySlot(state.combat).lastDamageType = v; },
    get position() { return activeEnemySlot(state.combat).position; },
    // Bug fix (31 Dec 2026), Bug 25: this shim never forwarded .statuses,
    // so effectiveEnemyAgility/Speed/Accuracy's own enemyStatusFlatStatTotal
    // read (enemystatus.js) always saw `bag` as undefined here and
    // returned 0 -- Chilled/Frozen's Agility/Speed/Accuracy debuff never
    // factored into a basic attack's own hit-chance roll (rollToHit ->
    // rollToHitPlayerActor -> effectiveEnemyAgility(enemySlot)), even
    // though the status really was sitting on the real per-fight record
    // the whole time. Same convention as hp/maxHp/position above: a live
    // getter, no setter (nothing writes statuses through this shim --
    // applyEnemyStatus and frostOnHit's own direct bag writes both go
    // through activeEnemySlot(state.combat) directly, never this local).
    get statuses() { return activeEnemySlot(state.combat).statuses; },
    // Bug fix (2 Jan 2027), Bug 70: same missing-forward gap as every
    // other field above -- see resolver.js's own identical shim/comment
    // for the full explanation (raiseEnemyAbilityCooldown, combat.js).
    get abilityCooldowns() { return activeEnemySlot(state.combat).abilityCooldowns; },
    set abilityCooldowns(v) { activeEnemySlot(state.combat).abilityCooldowns = v; },
    get bossState() { return activeEnemySlot(state.combat).bossState; },
  };
  const actor = makePlayerCombatant(state);
  const target = makeEnemyCombatant(state, enemySlot, state.combat.activeIndex);
  const action = Object.assign({}, getActionDef("basic_attack"), { isPhysical, activeElement, delivery: playerBasicAttackDelivery(state) });
  const ctx = { state, pendingAction: action, target };
  const chosen = chooseAction(actor, ctx);
  const targets = chooseTargets(actor, chosen, ctx);
  const hitInfo = rollToHit(actor, targets[0], chosen, ctx);

  let isPhysicalHit = false;
  if (!hitInfo.hit) {
    out.push(...hitInfo.result.lines);
  } else {
    const dmgInfo = calculateDamage(actor, targets[0], chosen, ctx, hitInfo);
    const result = applyAndReact(actor, targets[0], dmgInfo, ctx, chosen);
    out.push(...result.lines);
    isPhysicalHit = result.isPhysicalHit;
    // Either the primary hit above or one of the follow-up hits below
    // can be the one that actually kills -- same killedAnywhere
    // reasoning as usePlayerAction's own identical fix (resolver.js),
    // so the reassignment just below can't miss a kill that happened
    // on a follow-up hit instead of the primary.
    let killedAnywhere = result.killed;
    // Onslaught's Dual-Wield Training (23 Dec): basic_attack has its
    // own dedicated orchestrator (this function), never routed through
    // usePlayerAction, so its follow-up hit is read here directly off
    // the learned node rather than a declared action field the way
    // Twin Strike's own extraHits is -- same reasoning Heavy Mastery's
    // chance is read off its own node inside its hook rather than
    // declared per-action. isPhysical-gated: a spellcaster's basic
    // attack has no weapon follow-up to speak of.
    let dualWieldFired = false;
    if (state.combat && isPhysical && isWieldingOffhandWeapon(state)) {
      const dwRank = (state.learnedNodes && state.learnedNodes.dual_wield_training) || 0;
      if (dwRank > 0) {
        dualWieldFired = true;
        const pct = [0.15, 0.25, 0.35][Math.min(dwRank, 3) - 1];
        const extra = resolvePlayerExtraHits(state, actor, chosen, ctx, targets[0], [{ atkPctByRank: [pct, pct], useOffhandType: true }]);
        out.push(...extra.lines);
        if (extra.isPhysicalHit) isPhysicalHit = true;
        if (extra.killed) killedAnywhere = true;
      }
    }
    // Onslaught's Unending Onslaught (23 Dec): same bonus-strike rule
    // as usePlayerAction's own copy (resolver.js) -- see that one's
    // header for the full reasoning, including why it's skipped here
    // when Dual-Wield Training's own follow-up already fired this turn
    // (confirmed with Tyler: doesn't stack with an attack that already
    // strikes more than once).
    if (state.combat && !dualWieldFired && state.combat.player.unendingOnslaughtTurnsLeft > 0) {
      const uoRank = (state.learnedNodes && state.learnedNodes.unending_onslaught) || 1;
      const pct = [0.5, 0.7][Math.min(uoRank, 2) - 1];
      const extra = resolvePlayerExtraHits(state, actor, chosen, ctx, targets[0], [{ atkPctByRank: [pct, pct] }]);
      out.push(...extra.lines);
      if (extra.isPhysicalHit) isPhysicalHit = true;
      if (extra.killed) killedAnywhere = true;
    }
    if (killedAnywhere) {
      if (!state.combat || state.health <= 0) return out;
      creature = getCombatCreature(state);
    }
  }

  // Summons and traps spec v0.2 (22 Dec), §1.4: "summons act
  // automatically, right after their owner's turn" -- the player's own
  // attack (hit or miss) has just resolved above, so this is that exact
  // moment, ahead of resolveRemainingInitiativeActions (which still
  // handles the SLOWER-than-player enemies and any real ally's own
  // speed-ordered turn -- a summon's timing is NOT speed-based, see
  // engine/summons.js's own header). Guarded the same way every other
  // mid-round loop in this engine is: a summon's own kill can end the
  // fight, same as the player's attack just above.
  if (state.combat && combatOngoing(state)) out.push(...resolveSummonActions(state, "player"));

  const guardBonus = isPhysicalHit ? sumNumeric(runHook("applyAndReact.onPhysicalHitLanded", state, "player", { state, holder: state, role: "player" })) : 0;
  const retaliation = state.combat ? resolveRemainingInitiativeActions(state, creature, 2, guardBonus) : { lines: [], damage: 0 };
  out.push(...retaliation.lines);
  if (state.health > 0) out.push(...lowHealthTriggerChecks(state));
  if (retaliation.damage === 0 && state.combat) out.push(...applyDodgeBlockNegateBonuses(state), ...applyLaughingGaleMissBonuses(state), ...applyEndlessHorizonEvasionBonuses(state));
  if ((retaliation.damage === 0 || (state.combat && state.combat.player.avatarOfWarTurns > 0)) && state.combat) out.push(...maybeRiposte(state, creature));
  // Tier 1 item 1 (24 Dec): tacticsLine(state) can now genuinely return
  // null here (a plain-build warrior/scout, a single enemy, and no
  // consumable has nothing left to list) -- previously impossible, since
  // Warrior/Scout always had at least one legacy Tactic listed. Falls
  // back to the bare prompt, same as startCombat's own identical
  // `tacticsLine(state) || "(fight / flee)"` fallback, so this specific
  // end-of-turn prompt line is never silently dropped. NOT applied to
  // this file's useElementAbility or to any other tacticsLine call site
  // (combat.js, resolver.js): those are reachable by a mage mid-fight
  // with every element on cooldown, which could already make
  // tacticsLine return null before Tier 1 item 1 existed (mages never
  // had Tactics in the first place) -- adding the fallback there would
  // change already-correct, pre-existing behavior for an unrelated
  // class, not fix anything this item broke (confirmed: doing so once
  // broke phase1_step1e_iii's frozen-fixture parity on exactly that
  // scenario; reverted).
  out.push(tacticsLine(state) || "(fight / flee)");
  // §1.6 row 3: a timed summon (Ossuary skeletons) expires at the END
  // of the owner's turn -- after its own final action above, not
  // before. No-ops for a summon with no expiresInRounds set.
  // Summoner's Construct path (Mage advanced, 24 Dec): the resummon-
  // after-5-rounds timer ticks alongside the expiry check, same
  // end-of-turn timing -- see tickConstructResummonTimers' own header
  // (summons.js). Bug fix (2 Jan 2027), Bug 98: tickSummonUpkeep
  // (summons.js) -- same 3 ticks, now a shared helper so the other
  // player-action end-of-turn tails (useElementAbility/this file,
  // usePlayerAction/resolver.js, useTreeUtilityAbility/combat.js) get
  // them too, not just a basic attack.
  out.push(...tickSummonUpkeep(state, "player"));
  return checkReflectDeath(state, out);
}

// ---- Orchestrator: element abilities (combat.js's "ignite"/"drench"/
// "stoneskin"/"shock"/"corrode"/"force"/"blink"/"windcut" verbs --
// elementKey "fire"/"water"/"earth"/"lightning"/"acid"/"force"/
// "transportation"/"air" -- step 1e-iii). Stoneskin (earth) is a no-
// target, no-damage self-buff, so it never reaches the pipeline,
// handled inline below exactly as useElementAbilityLegacy's own
// switch branch. The other seven go
// through chooseAction -> chooseTargets -> rollToHit -> calculateDamage
// -> applyAndReact (rollToHitPlayerActor/calculateDamagePlayerActor/
// applyAndReactPlayerActor, above), dispatching on action.id === the
// elementKey.
//
// One real shape difference from every other migrated player action:
// useElementAbilityLegacy's own kill check happens AFTER its synergy
// bonus and Spell Echo, both of which sit OUTSIDE the switch — so
// applyAndReactPlayerActor's element branch does NOT resolve the kill
// itself (see that function's own comment); this orchestrator does,
// once, after synergy and Spell Echo have both run, exactly matching
// the original's own sequencing. A miss ALSO still runs synergy/Spell
// Echo/the kill check here (castDamageDealt stays 0, so Spell Echo and
// the post-kill-check checkCounteringGuard/checkEnemyLowHealthTriggers
// branch are no-ops on a miss) -- useElementAbilityLegacy's own
// `break` out of the switch on a miss falls through to that same
// unconditional tail, it doesn't return early the way every other
// action's own miss branch does.
function useElementAbility(holder, elementKey) {
  const state = holder;
  // M2 close-out (30 Nov): param renamed state -> holder -- genuinely
  // player-only, `const state = holder` alias.
  const a = ELEMENT_ABILITIES[elementKey];
  if (!state.combat) return [`Nothing to ${a.name.toLowerCase()} outside a fight.`];
  let creature = getCombatCreature(state);
  if (creature.friendly) return [`${withThe(creature.name, true)} isn't fighting you. Save it.`];
  // 2g: no registry entry wraps this -- swapped the raw hasEffect for
  // sourceActiveOn, same primitive.
  const worldWalkerBypass = elementKey === "transportation" && sourceActiveOn(holder, { kind: "effect", id: "world_walker" });
  const elementalBypass = activationRestrictionsBypassed(state);
  // Bug fix (2 Jan 2027), Bug 69: tree.attunementAtTier (Offerendi, then
  // Necromancer) overwrites state.primaryElement with a non-castable
  // attunement key (divine/necrotic) once its own tier gate is crossed,
  // stashing the real original element at state.flags.attunementOverride.
  // originalElement -- pickElement's own comment (combat.js) documents
  // this as "the active element is unchanged," i.e. the player never
  // actually loses their starting element. This gate never knew about
  // that stash, so casting the real starting element's own signature
  // ability (e.g. "fire") after the swap hit the same refusal as an
  // element never opened at all.
  const originalElement = state.flags.attunementOverride && state.flags.attunementOverride.originalElement;
  if (!worldWalkerBypass && !elementalBypass && elementKey !== state.primaryElement && elementKey !== state.secondaryElement && elementKey !== state.tertiaryElement && elementKey !== originalElement) {
    return [`You haven't opened yourself to ${ELEMENTS[elementKey].name}.`];
  }
  if (state.knowledge < a.knowledgeReq && !elementalBypass) return [`You don't have the Knowledge for that yet. (needs Knowledge ${a.knowledgeReq}+)`];
  // Bug fix (1 Jan 2027), Bug 28 follow-up: this used to block Corrode
  // outright while "corrosion" was already active -- same gate, same
  // fix, as combat.js's elementAbilityAvailable just above. Removed so
  // reapplying Corrode actually reaches applyEnemyStatus (acidOnHit,
  // actions.js), which already refreshes the status's turnsLeft to the
  // max of the existing and new values on a reapply, matching Corrode's
  // own current description ("reapplying refreshes the duration").
  if ((state.combat.cooldowns[elementKey] || 0) > 0) return [`${a.name} is still recovering — ${state.combat.cooldowns[elementKey]} more turn(s).`];
  // Bug fix (31 Dec 2026), Bug 12: same stale-actionIdInFlight gap as
  // playerAttack's own identical fix just above -- an element ability
  // can also land a calculateDamage.outgoing hit or score an onKill, so
  // without this it could just as easily inherit a leftover Press the
  // Gap/Breaking Point id from several turns back.
  state.combat.player.actionIdInFlight = elementKey;

  const out = beginTurn(state);
  if (!state.combat) return out;
  state.combat.turnTaken = true;
  if (activeEnemySlot(state.combat).hp <= 0) {
    out.push(...resolveKill(state, creature));
    if (!state.combat || state.health <= 0) return out;
  }
  // Bug fix (31 Dec 2026), same as playerAttack's/usePlayerAction's own
  // identical fix: beginTurn's own per-round burn/bleed tick can kill
  // the active enemy and advance state.combat.activeIndex to its
  // replacement on its own, without tripping the hp<=0 check above.
  // Re-sync unconditionally so a bleed death at round start doesn't
  // leave `creature` (and the enemySlot shim built off it further down)
  // keyed off the dead enemy instead of the live one.
  creature = getCombatCreature(state);
  out.push(...resolveSpeedInitiative(state, creature));
  if (!state.combat || state.health <= 0) return out;
  // Same resync, same reason: resolveSpeedInitiative just above can
  // itself kill the active enemy and move state.combat.activeIndex on.
  creature = getCombatCreature(state);
  state.combat.player.spellCastCounter = (state.combat.player.spellCastCounter || 0) + 1;
  // Seedbearer (2e §3 follow-up, 20 Nov): dispatched via the registry
  // (applyAndReact.onActionUsed, "elementAbility" tag -- every element
  // shares it, via pipelinedElementAction). spellCastCounter itself
  // stays this exact shared, unconditional, flat field -- read into
  // ctx, not owned by Seedbearer's own entry state (Eureka, below,
  // reads the same counter and isn't migrated yet). Passes only
  // ["elementAbility"] here, NOT a.action.tags in full -- earth's own
  // tags array also carries "appliesBraceDefense", which must only
  // match at ITS OWN later dispatch call (after Stoneskin's defBuff is
  // set), not here, or Siege Corps:6 would double-fire for an Earth cast.
  out.push(...runOnActionUsed(state, "player", { holder: state, role: "player", actionTags: ["elementAbility"], spellCastCounter: state.combat.player.spellCastCounter }));
  out.push(...applyEndlessStudy(state, elementKey), ...applyWanderersReward(state, elementKey), ...applyActionTypeTracking(state, "elemental"), ...applyPerfectMemory(state, elementKey));
  consumeTrailblazer(state);
  let cooldown = a.cooldown;
  if (hasModifier(holder, "player", "effect:conduit_mastery")) cooldown = Math.max(1, cooldown - 1);
  const noviceFreeCastKey = hasModifier(holder, "player", "effect:rivers_favor") ? "effect:rivers_favor"
    : hasModifier(holder, "player", "set:Novitiate:6") ? "set:Novitiate:6" : null;
  if (noviceFreeCastKey && runHookEntryValue(noviceFreeCastKey, state, "player", { state, holder: state, role: "player" })) {
    cooldown = 0;
    out.push(`First casting's free — the conduit hasn't tired yet.`);
  } else if (hasModifier(holder, "player", "effect:conduit_ease") && Math.random() < conduitEaseChance(state)) {
    cooldown = Math.max(1, cooldown - 1);
    out.push(`The conduit answers easier than expected — ${a.name} will recover faster this time.`);
  }
  if (hasModifier(holder, "player", "effect:eureka") && state.combat.player.spellCastCounter % 4 === 0) {
    cooldown = 0;
    out.push(`Eureka — the insight arrives before the cost does.`);
  }
  if (state.combat.player.avatarOfKnowledgeTurns > 0) cooldown = 0;
  if (state.combat.player.avatarOfTimeTurns > 0) cooldown = 0;
  if (state.combat.player.swiftPassageReady) {
    state.combat.player.swiftPassageReady = false;
    cooldown = 0;
  }
  if (state.combat.player.hourglassReserveReady) {
    state.combat.player.hourglassReserveReady = false;
    cooldown = 0;
  }
  if (borrowedSecondsActive(state) && cooldown > 0) {
    cooldown = Math.round(cooldown / 2);
  }
  // Items gear-fix (24 Dec): Feinting Edge's generic "first use of each
  // ability this fight, cooldown 1 shorter (min 1)" -- same shared
  // helper every other real player cooldown-setting site uses now.
  state.combat.cooldowns[elementKey] = applyFeintingEdgeDiscount(state, elementKey, cooldown);
  out.push(...runHookEntry("set:Regalia of the Endless Archive:4", state, "player", { state, holder: state, role: "player", elementKey }));

  const synergy = getSynergy(state, elementKey);
  let dmgMult = synergy ? synergy.dmgMultiplier : 1;
  // 2d close-out (19 Nov): Elemental Focus/Surging Conduit/Twin Rivers,
  // dispatched via the registry (calculateElementCastMultiplier) --
  // MUST stay dispatched exactly here: Twin Rivers reads
  // lastElementUsed before it's overwritten below for the current cast
  // (see that function's own header), and Surging Conduit's charge
  // consumption is a real one-shot-per-attempt side effect that must
  // happen exactly once, at this exact point, every time. Read back by
  // key (not just .total) and applied in today's own exact left-to-right
  // order (synergy*twin_rivers, then *focus, then *surge) rather than
  // the registry's own internal order, so this stays floating-point
  // identical, not just mathematically equal.
  // Each of the three entries is `source: {kind:"effect"}` -- filtered
  // out of `byKey` entirely (not just given a value of 1) when the
  // wearer doesn't have that effect, same as any other effect-sourced
  // entry's result only existing when sourceActiveOn is true. `|| 1`
  // recovers today's exact "not equipped -> no-op factor" default.
  // R3 (29 Nov): elementCastCtx's own `.bucketTotals` (set lazily, only
  // when COMBAT_UNIFY.R3 is on -- see calculateElementCastMultiplier's
  // own header) is bridged onto the `action` object below, right after
  // it's built, so the LATER calculateOutgoingMultiplier/
  // calculateLateOutgoingMultiplier calls for this same cast (inside
  // calculateDamagePlayerActor/rollPlayerDamageCoreForPipeline, which
  // already receive `action` as a parameter) see the SAME shared
  // tracker -- a fresh ctx literal per call site otherwise has no way
  // to share state across these three separate functions.
  const elementCastCtx = { state, holder: state, role: "player" };
  const elementCast = calculateElementCastMultiplier(state, "player", elementCastCtx);
  const twinRiversFactor = elementCast.byKey["effect:twin_rivers"] || 1;
  const focusFactor = elementCast.byKey["effect:elemental_focus"] || 1;
  const surgeFactor = elementCast.byKey["effect:surging_conduit"] || 1;
  dmgMult *= twinRiversFactor;
  state.combat.player.lastElementUsed = elementKey;

  // focusActive/surgeActive: the Earth (Stoneskin) branch below still
  // needs these as plain booleans for its own flat Defense-bonus
  // addition, a different use from the damage multiplier above -- the
  // registry's own factor is exactly 1 when inactive and always >1
  // when active (elementalFocusMultiplier never returns <=1; Surging
  // Conduit's own factor is exactly 1.2), so recovering the boolean
  // from the already-dispatched factor is exact, not an approximation.
  const focusActive = focusFactor !== 1;
  const surgeActive = surgeFactor !== 1;
  let elementalDmgMult = dmgMult * focusFactor * surgeFactor;

  // useElementAbilityLegacy's own `state.combat.lastDamageType =
  // elementKey;` -- set UNCONDITIONALLY here, before spellHits is even
  // checked, for every element including Earth and a miss (Spell Echo
  // reduces combat.hp too, but never attributes a kill to it either
  // way, so setting this even for Earth/a miss is harmless -- same
  // comment the original carries). applyAndReactPlayerActor's own
  // element branch also sets it on a confirmed hit, to the same value,
  // so this line is the one that actually covers Earth and a miss.
  activeEnemySlot(state.combat).lastDamageType = elementKey;

  let castDamageDealt = 0;

  if (elementKey === "earth") {
    // Stoneskin: a pure self-buff, no target roll at all -- see this
    // function's own header.
    let defBonus = Math.max(flatStat(3), Math.round((state.magic / 3) * dmgMult));
    if (focusActive) defBonus += flatStat(1);
    if (surgeActive) defBonus += flatStat(3);
    state.combat.player.defBuffTurns = 3;
    state.combat.player.defBuffAmount = defBonus;
    out.push(`Your skin hardens to something between flesh and stone — your defenses surge for the next few turns.`);
    // 2e §3 follow-up (20 Nov): Siege Corps:6, dispatched via the
    // registry (applyAndReact.onActionUsed, "appliesBraceDefense" tag) --
    // same shape as the enemy/ally Brace dispatch sites (combat.js), the
    // entry's own behavior still checking Brace's own presence on the holder.
    // Items gear-fix (24 Dec): used to call the raw hook-wide
    // runOnActionUsed (passing only ["appliesBraceDefense"], not the
    // full earth tags array, specifically to avoid re-matching
    // Seedbearer's own dispatch -- already ran once, earlier, right
    // after resolveSpeedInitiative). That avoided Seedbearer but missed
    // a wider latent bug: this same hook is ALSO shared by several
    // entries that don't gate on actionTags at all (Perfect Memory,
    // Wanderer's Reward, Endless Study, Ever Forward) -- a bare
    // appliesBraceDefense-only ctx with no real actionKey would
    // spuriously re-fire THOSE too on every single Earth cast whenever
    // the player had one of them equipped (confirmed directly: Perfect
    // Memory's own +1-per-distinct-action grant fired TWICE per Earth
    // cast, once correctly keyed "earth" via the explicit
    // applyPerfectMemory call just above, once more with actionKey
    // undefined via this bare dispatch). Re-pointed at
    // applyBraceDefenseEffects (combat.js), which dispatches exactly
    // Brace + Legion:6 + Siege Corps:6 by key instead of hook-wide, so
    // this is now the correct, narrow fix rather than a workaround.
    out.push(...applyBraceDefenseEffects(state));
    // Items gear-fix (24 Dec): Patient Aim primes off the same real
    // non-damaging cast as Brace/Legion:6 here (Earth is a real,
    // turn-consuming action, never a free one, so there's no exclusion
    // to apply -- unlike useTreeUtilityAbility's free-action/waiver
    // branches). See applyPatientAimPriming's own header (combat.js)
    // for why priming is a plain call, not routed through the tag above.
    applyPatientAimPriming(state);
  } else {
    // position added here (bug fix, 30 Dec 2026) -- same missing-forward
    // gap as playerAttack's own enemySlot shim just above in this file;
    // see that shim's own comment. A plain element cast is "spell"
    // delivery (cover only mitigates "melee"), so this one was latent
    // rather than visibly wrong, but it's the same shape and the same
    // fix.
    const enemySlot = {
      creatureObj: creature,
      get hp() { return activeEnemySlot(state.combat).hp; },
      set hp(v) { activeEnemySlot(state.combat).hp = v; },
      get maxHp() { return activeEnemySlot(state.combat).maxHp; },
      get lastDamageType() { return activeEnemySlot(state.combat).lastDamageType; },
      set lastDamageType(v) { activeEnemySlot(state.combat).lastDamageType = v; },
      get position() { return activeEnemySlot(state.combat).position; },
      // Bug fix (31 Dec 2026), Bug 25: same missing-forward gap as
      // playerAttack's own enemySlot shim above in this file -- an
      // element cast's own hit roll (against an enemy already Chilled/
      // Frozen from an earlier hit) never saw that debuff either.
      get statuses() { return activeEnemySlot(state.combat).statuses; },
      // Bug fix (2 Jan 2027), Bug 70: same missing-forward gap as every
      // other field above -- see resolver.js's own identical shim/
      // comment for the full explanation (raiseEnemyAbilityCooldown,
      // combat.js).
      get abilityCooldowns() { return activeEnemySlot(state.combat).abilityCooldowns; },
      set abilityCooldowns(v) { activeEnemySlot(state.combat).abilityCooldowns = v; },
      get bossState() { return activeEnemySlot(state.combat).bossState; },
    };
    const actor = makePlayerCombatant(state);
    const target = makeEnemyCombatant(state, enemySlot, state.combat.activeIndex);
    const action = Object.assign({}, getActionDef(elementKey), { dmgMult: elementalDmgMult });
    if (elementCastCtx.bucketTotals) action._bucketTotals = elementCastCtx.bucketTotals;
    const ctx = { state, pendingAction: action, target };
    const chosen = chooseAction(actor, ctx);
    const targets = chooseTargets(actor, chosen, ctx);
    const hitInfo = rollToHit(actor, targets[0], chosen, ctx);
    if (!hitInfo.hit) {
      out.push(...hitInfo.result.lines);
    } else {
      const dmgInfo = calculateDamage(actor, targets[0], chosen, ctx, hitInfo);
      const result = applyAndReact(actor, targets[0], dmgInfo, ctx, chosen);
      out.push(...result.lines);
      castDamageDealt = result.castDamageDealt || 0;
    }
  }

  if (synergy) {
    // Bug fix (2 Jan 2027), Bug 77: surface any lines extraEffect
    // returns -- needed for the stun combos (Electrocute/Displacement
    // Slam/Thunderclap), whose tryApplyEnemyStun can return a
    // boss-immunity line instead of silently stunning. Every other
    // combo's extraEffect still returns undefined, same no-op as before.
    if (synergy.extraEffect) out.push(...(synergy.extraEffect(state, creature) || []));
    out.push(synergy.message(withThe(creature.name, false)));
  }

  // M1 close-out (30 Nov): dispatched by key (effect:spell_echo,
  // modifiers.js) at this exact position -- see that entry's own note.
  out.push(...runHookEntry("effect:spell_echo", holder, "player", { state, holder, role: "player", creature, castDamageDealt, elementKey }));

  if (activeEnemySlot(state.combat).hp <= 0) {
    out.push(...resolveKill(state, creature));
    if (!state.combat || state.health <= 0) return out;
    creature = getCombatCreature(state);
  } else if (castDamageDealt > 0) {
    // Formation spec v0.1 step 2: a melee reaction never triggers off a
    // spell -- every element-ability cast is a spell by definition, so
    // Countering Guard is skipped here unconditionally (unlike
    // basic_attack, which only sometimes is one). checkEnemyLowHealthTriggers
    // isn't a melee reaction, just a threshold check, so it's unaffected.
    out.push(...checkEnemyLowHealthTriggers(state, creature));
  }

  let braceBonus = elementKey === "earth" ? consumeRetaliationDefBonus(state, "player") : 0;
  const retaliation = resolveRemainingInitiativeActions(state, creature, 2, braceBonus);
  out.push(...retaliation.lines);
  if (state.health > 0) out.push(...lowHealthTriggerChecks(state));
  if (retaliation.damage === 0 && state.combat) out.push(...applyDodgeBlockNegateBonuses(state), ...applyLaughingGaleMissBonuses(state), ...applyEndlessHorizonEvasionBonuses(state));
  if ((retaliation.damage === 0 || (state.combat && state.combat.player.avatarOfWarTurns > 0)) && state.combat) out.push(...maybeRiposte(state, creature));
  // Bug fix (2 Jan 2027), Bug 98: see tickSummonUpkeep's own header
  // (summons.js) -- playerAttack's identical call (this file, above)
  // was the only end-of-turn tail that ever ticked these.
  out.push(...tickSummonUpkeep(state, "player"));
  const tl = tacticsLine(state);
  if (tl) out.push(tl);
  return checkReflectDeath(state, out);
}
