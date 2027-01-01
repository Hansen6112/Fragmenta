/*
 * FRAGMENTA — the generic player skill resolver (Combat Rebuild Phase 1,
 * step 1e completion handoff, 9 Nov 2026 follow-up).
 *
 * usePlayerAction(state, actionId) runs any "standard-shaped" player
 * action definition (js/data/actions.js's getActionDef) through the same
 * sequence every existing orchestrator (playerAttack/useElementAbility)
 * already follows by hand: gate checks, beginTurn/kill-check/
 * resolveSpeedInitiative, the tracking trio(+quad), the shared cooldown
 * chain, the five-step pipeline, then the standard tail (retaliation,
 * low-health checks, the follow-up block, the tactics line, Reflect
 * Death).
 *
 * This does NOT replace those orchestrator functions -- each still has
 * its own small, already-verified body, including shape quirks this
 * generic version deliberately doesn't attempt to cover: Earth's no-
 * pipeline self-buff, the elements' own kill-after-synergy-and-Spell-
 * Echo ordering. It exists so a BRAND NEW action with the standard shape
 * (no quirks) can be driven end to end without writing a new
 * orchestrator function at all -- which is what the step 1e completion
 * handoff's own test-strike proof (§4) needs to demonstrate: registering
 * a definition is enough, on its own, to make a new skill playable.
 * (The old Decoy/Ambush/Disarm tactics also used excludeIndex exclusion
 * and this same resolver path, before their removal, Tier 1 item 1, 24
 * Dec -- Skirmisher's own Decoy tree node still uses excludeIndex,
 * dispatched the same way.)
 */
function usePlayerAction(holder, actionId) {
  const state = holder;
  // M2 close-out (30 Nov): param renamed state -> holder -- genuinely
  // player-only, `const state = holder` alias.
  const def = getActionDef(actionId);
  if (!state.combat) return ["There's nothing here to do that."];
  let creature = getCombatCreature(state);
  if (creature.friendly) return [`${withThe(creature.name, true)} has done you no harm.`];
  if (def.cooldownKey && (state.combat.cooldowns[def.cooldownKey] || 0) > 0 && !hasModifier(holder, "player", "effect:perfect_recall")) {
    return [`${def.name} is still recovering — ${state.combat.cooldowns[def.cooldownKey]} more turn(s).`];
  }
  // Bulwark's Shield Slam (23 Dec): a new generic, declared gate -- any
  // roll-based action can mark itself requiresShield, read by NAME
  // here, never by action identity. Checked before beginTurn so a
  // failed gate costs no turn, same as the cooldown check just above.
  if (def.requiresShield && !isWieldingShield(state)) {
    return [`${def.name} needs a shield in your off-hand.`];
  }
  // Breaker's Breaking Point (23 Dec): a transient marker of which
  // action is currently resolving, read by the onKill hook registry
  // (resolveKill, Tier 2 item 8) to tell "this specific action killed
  // the enemy" from "any kill while the node happens to be learned" --
  // resolveKill's own runHook("onKill", ...) call carries no action
  // info at all. Left set between turns (harmless -- nothing reads it
  // except right after a kill this same action caused).
  state.combat.player.actionIdInFlight = actionId;

  const out = beginTurn(state);
  if (!state.combat) return out;
  state.combat.turnTaken = true;
  if (activeEnemySlot(state.combat).hp <= 0) {
    out.push(...resolveKill(state, creature));
    if (!state.combat || state.health <= 0) return out;
  }
  // Bug fix (31 Dec 2026), same as playerAttack's own identical fix
  // (pipeline.js): beginTurn's own per-round burn/bleed tick can kill
  // the active enemy and advance state.combat.activeIndex to its
  // replacement entirely on its own, without ever tripping the hp<=0
  // check just above (that only catches a kill nobody has resolved
  // yet, not one beginTurn already finished and moved past). Re-sync
  // unconditionally so a target that bled to death at round start
  // doesn't leave every stat read below (and the enemySlot shim built
  // further down) keyed off the dead enemy instead of the live one.
  creature = getCombatCreature(state);
  out.push(...resolveSpeedInitiative(state, creature));
  if (!state.combat || state.health <= 0) return out;
  // Same resync, same reason: resolveSpeedInitiative just above can
  // itself kill the active enemy (a pre-emptive strike provoking a
  // companion's own retaliation, say) and move state.combat.activeIndex
  // on again.
  creature = getCombatCreature(state);

  const trackingKey = def.trackingKey || actionId;
  out.push(...applyEndlessStudy(state, trackingKey), ...applyWanderersReward(state, trackingKey), ...applyActionTypeTracking(state, def.actionType));
  // Items gear-fix (24 Dec): Perfect Memory used to fire here only when
  // def.usesPerfectMemory was set (ELEMENT_ABILITIES' own flag); now
  // called unconditionally, same as every other real player dispatch
  // point (useTreeUtilityAbility/useElementAbility) -- the basic attack
  // never reaches this generic kit path at all, so it still never
  // counts, with no extra gate needed here.
  out.push(...applyPerfectMemory(state, trackingKey));
  if (def.consumesTrailblazer) consumeTrailblazer(state);

  if (def.cooldownKey) {
    let cooldown;
    if (state.combat.player.avatarOfTimeTurns > 0) {
      cooldown = 0;
    } else if (applyPerfectTiming(state)) {
      cooldown = 0;
    } else if (state.combat.player.swiftPassageReady) {
      state.combat.player.swiftPassageReady = false;
      cooldown = 0;
    } else if (state.combat.player.hourglassReserveReady) {
      state.combat.player.hourglassReserveReady = false;
      cooldown = 0;
    } else {
      // Skirmisher's Decoy (23 Dec): the first node whose own
      // cooldown changes BY RANK rather than just its percentages/
      // counts -- "Rank 2: 2-round cooldown" vs rank 1's 3. A new,
      // generic, declared field (def.cooldownByRank), read by name
      // exactly like atkPctByRank/amountByRank elsewhere; def.cooldown
      // itself stays untouched and still drives every other action.
      let baseCooldown = def.cooldownByRank
        ? def.cooldownByRank[Math.min((state.learnedNodes && state.learnedNodes[actionId]) || 1, def.cooldownByRank.length) - 1]
        : def.cooldown;
      if (hasModifier(holder, "player", "set:First Kingdom:6") || hasModifier(holder, "player", "effect:master_strategist")) baseCooldown = applyFirstKingdomCooldown(baseCooldown);
      const memory = applyTacticalMemory(state, baseCooldown);
      cooldown = memory.cooldown;
      if (memory.fired) out.push(`Old instincts kick in — ${def.name} recovers faster this time.`);
    }
    if (borrowedSecondsActive(state) && cooldown > 0) cooldown = Math.round(cooldown / 2);
    // Old Magic's Battle Scholar (24 Dec): "Elemental ability cooldowns
    // reduced 15%/25%" -- scoped to def.damageType === "fromActiveElement"
    // (every real "elemental ability" a Bruise can cast), same %-of-cooldown
    // shape as Borrowed Seconds' own halving just above, layered after it
    // rather than instead of it.
    if (def.damageType === "fromActiveElement" && cooldown > 0) {
      const battleScholarRank = (state.learnedNodes && state.learnedNodes.battle_scholar) || 0;
      if (battleScholarRank > 0) cooldown = Math.round(cooldown * (1 - [0.15, 0.25][Math.min(battleScholarRank, 2) - 1]));
    }
    // Items gear-fix (24 Dec): Feinting Edge's generic "first use of
    // each ability this fight, cooldown 1 shorter (min 1)" -- a no-op
    // when cooldown is already 0, so it never fights the "cost nothing"
    // message just below.
    state.combat.cooldowns[def.cooldownKey] = applyFeintingEdgeDiscount(state, def.cooldownKey, cooldown);
    if (cooldown === 0) out.push(`Perfect Timing — this move cost nothing.`);
  }
  // Breaker's Heavy Swing (23 Dec): a generic, declared self-debuff
  // paid up front for USING the action, regardless of hit/miss -- a
  // brand-new field, read by name, modeled on Hold Fast's own
  // incomingDmgReductionPct buff write but in the opposite direction
  // (see modifiers.js's tree:breaker:heavy_swing_penalty entry). Any
  // future action that costs a timed self-penalty reuses this same
  // field rather than its own bespoke write.
  if (def.selfDebuffOnCast) {
    const { key, amount, amountByRank, turns } = def.selfDebuffOnCast;
    const rank = (state.learnedNodes && state.learnedNodes[actionId]) || 1;
    const resolvedAmount = amountByRank ? amountByRank[Math.min(rank, amountByRank.length) - 1] : amount;
    const existing = state.combat.player.playerBuffs[key];
    state.combat.player.playerBuffs[key] = { amount: Math.max(existing ? existing.amount : 0, resolvedAmount), turns };
  }

  // position added here (bug fix, 30 Dec 2026) -- same missing-forward
  // gap as playerAttack's own enemySlot shim (pipeline.js): without it,
  // rollPlayerDamageCoreForPipeline's coverMit computation always read
  // "not covered," so every melee tree active cast through this
  // resolver ignored back-row cover entirely.
  const enemySlot = {
    // Bug fix (31 Dec 2026), Bug 11: creatureObj used to be a frozen
    // plain property, snapshotted once at construction, unlike every
    // other field here -- once an EARLIER hit in the same multi-hit
    // cast (Wild Swings/Twin Fury's repeatSameTarget bolts; Twin
    // Strike/Unending Onslaught's own follow-ups, both of which reuse
    // this exact shim across every hit) kills this target and
    // resolveKill moves activeIndex to a survivor, .hp above already
    // started tracking that survivor live -- but effectiveEnemyDefense
    // (combat.js) looks a creature's slot up BY creatureObj identity,
    // so a LATER hit in the same cast kept computing mitigation off
    // the dead enemy's own Defense/status/dangerClass while the damage
    // itself landed on the (correct) live survivor. Made a live getter,
    // same convention as hp/maxHp/lastDamageType/position just below,
    // so every reader of enemySlot.creatureObj -- not just this one
    // call site -- sees whoever is actually being hit right now.
    get creatureObj() { return activeEnemySlot(state.combat).creatureObj; },
    get hp() { return activeEnemySlot(state.combat).hp; },
    set hp(v) { activeEnemySlot(state.combat).hp = v; },
    get maxHp() { return activeEnemySlot(state.combat).maxHp; },
    get lastDamageType() { return activeEnemySlot(state.combat).lastDamageType; },
    set lastDamageType(v) { activeEnemySlot(state.combat).lastDamageType = v; },
    get position() { return activeEnemySlot(state.combat).position; },
    // Bug fix (31 Dec 2026), Bug 25: same missing-forward gap as
    // playerAttack's own enemySlot shim (pipeline.js) -- without this,
    // effectiveEnemyAgility/Speed/Accuracy's own status-bag read
    // (enemystatus.js) always saw an undefined bag here, so a tree
    // ability cast's own hit roll never benefited from Chilled/Frozen
    // already sitting on the real per-fight record.
    get statuses() { return activeEnemySlot(state.combat).statuses; },
    // Bug fix (2 Jan 2027), Bug 70: same missing-forward gap as every
    // other field above -- Suppress/Unmaking (Kabal Inquisitor tree,
    // raiseTargetCooldownsOnHit/actions.js) reach the target only
    // through this very shim (tree abilities are cast through this
    // resolver, never playerAttack), and raiseEnemyAbilityCooldown
    // (combat.js) both reads and writes slot.abilityCooldowns --
    // without this, that write landed on a plain property of this
    // throwaway shim object instead of the real per-enemy record, so
    // the raised cooldown vanished the instant this object was
    // discarded and never actually delayed anything. bossState
    // likewise forwarded so raiseEnemyAbilityCooldown's own boss-kit
    // windup protection (isControlResistant + pendingWindup) sees the
    // real state instead of always-undefined.
    get abilityCooldowns() { return activeEnemySlot(state.combat).abilityCooldowns; },
    set abilityCooldowns(v) { activeEnemySlot(state.combat).abilityCooldowns = v; },
    get bossState() { return activeEnemySlot(state.combat).bossState; },
  };
  const actor = makePlayerCombatant(state);
  // Skirmisher's Decoy (23 Dec): captured here, before anything below
  // could move activeIndex, for excludesTargetFromRetaliation's own
  // read at the bottom of this function.
  const targetIndexForRetaliationExclusion = state.combat.activeIndex;
  const target = makeEnemyCombatant(state, enemySlot, state.combat.activeIndex);
  // Breaker's Cleave (23 Dec): allEnemies is only ever READ by
  // chooseTargets' own packSplash branch (action.targeting === "packSplash"),
  // so populating it unconditionally here is harmless for every other
  // action -- same as resolveHadrianActiveDamage's own identical field.
  const ctx = { state, pendingAction: def, target, allEnemies: state.combat.enemies };
  const chosen = chooseAction(actor, ctx);

  let isPhysicalHit = false;
  // Onslaught's Storm of Steel (23 Dec): a genuinely different shape
  // from everything else here (see resolveRandomSpreadAttack's own
  // header) -- replaces the whole single-primary-target flow below,
  // never combined with it.
  if (def.randomSpreadHits) {
    const rank = (state.learnedNodes && state.learnedNodes[actionId]) || 1;
    const hitCount = def.randomSpreadHits.countByRank[Math.min(rank, def.randomSpreadHits.countByRank.length) - 1];
    const spread = resolveRandomSpreadAttack(state, actor, chosen, ctx, hitCount, def.randomSpreadHits.atkPct);
    out.push(...spread.lines);
    isPhysicalHit = spread.isPhysicalHit;
    if (spread.killedAny) {
      if (!state.combat || state.health <= 0) return out;
      creature = getCombatCreature(state);
    }
  } else if (def.twinElementAttack) {
    // Kabal Discipline's Twinned Cast (23 Dec): "two hits... one in
    // each element, each with its own rider" -- another genuinely
    // different shape from the single-primary-target flow below, same
    // reasoning as randomSpreadHits just above. Needs Twin Attunement
    // (state.secondaryElement set), enforced by canLearnNode's own
    // prereq chain, not re-checked here.
    const rank = (state.learnedNodes && state.learnedNodes[actionId]) || 1;
    const magicPct = def.twinElementAttack.magicPctByRank[Math.min(rank, def.twinElementAttack.magicPctByRank.length) - 1];
    const twin = resolveTwinElementAttack(state, actor, chosen, ctx, magicPct);
    out.push(...twin.lines);
    if (twin.killedAny) {
      if (!state.combat || state.health <= 0) return out;
      creature = getCombatCreature(state);
    }
  } else {
    const targets = chooseTargets(actor, chosen, ctx);
    const hitInfo = rollToHit(actor, targets[0], chosen, ctx);
    if (!hitInfo.hit) {
      out.push(...hitInfo.result.lines);
    } else {
      const dmgInfo = calculateDamage(actor, targets[0], chosen, ctx, hitInfo);
      const result = applyAndReact(actor, targets[0], dmgInfo, ctx, chosen);
      out.push(...result.lines);
      isPhysicalHit = result.isPhysicalHit;
      // Any hit in this chain (the primary above, or whichever
      // follow-up branch below fires) can be the one that kills the
      // last enemy and nulls state.combat -- killedAnywhere tracks
      // ALL of them, not just the primary's own result.killed, so the
      // guard just below (mirroring the original single-hit-only
      // version's own "state.combat went null, stop here" contract)
      // can't miss a kill that happened on a splash/extra/bonus hit
      // instead of the primary.
      let killedAnywhere = result.killed;
      // Breaker's Cleave (23 Dec): the player-side splash tail --
      // mirrors resolveHadrianActiveDamage's own loop (pipeline.js) over
      // targets[1..], each hit unconditional (no separate accuracy roll,
      // "the blow's shockwave") once the primary connects. Only ever
      // non-empty for a packSplash-targeting action.
      if (state.combat && targets.length > 1) {
        const splash = resolvePlayerSplashTargets(state, actor, chosen, ctx, targets.slice(1));
        out.push(...splash.lines);
        if (splash.killed) killedAnywhere = true;
      } else if (state.combat && def.extraHits) {
        // Onslaught's Twin Strike (23 Dec): the same-target sibling --
        // mutually exclusive with packSplash on any one action.
        const extra = resolvePlayerExtraHits(state, actor, chosen, ctx, targets[0], def.extraHits);
        out.push(...extra.lines);
        if (extra.isPhysicalHit) isPhysicalHit = true;
        if (extra.killed) killedAnywhere = true;
      } else if (state.combat && state.combat.player.unendingOnslaughtTurnsLeft > 0) {
        // Onslaught's Unending Onslaught (23 Dec): "every attack
        // strikes twice" for its own 3-round window -- confirmed with
        // Tyler this does NOT stack with an action that already
        // declares its own extra hits (Twin Strike above) or splash
        // (Cleave above, already excluded by the else-if chain) or
        // Storm of Steel's own random spread (excluded by this whole
        // branch living in the non-randomSpreadHits half of the
        // function). The bonus strike's own 50%/70% is read off
        // unending_onslaught's OWN rank, same reasoning Heavy
        // Mastery's chance is read off its own node rather than the
        // triggering action's.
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
  }

  const guardBonus = isPhysicalHit ? sumNumeric(runHook("applyAndReact.onPhysicalHitLanded", state, "player", { state, holder: state, role: "player" })) : 0;
  // Skirmisher's Decoy (23 Dec): a new, generic, declared field --
  // "your target wastes its attack on a decoy while you attack
  // normally" -- read by name exactly like requiresShield/
  // selfDebuffOnCast above, not by action identity. Passes the
  // targeted enemy's own index as excludeIndex -- that enemy simply
  // skips its turn this round, same as resolveRemainingInitiativeActions'
  // own excludeIndex contract. undefined for every other action (the
  // 5th arg is already optional and unused everywhere else), so this is
  // byte-identical elsewhere. (The old universal Decoy tactic used this
  // same mechanism before its removal, Tier 1 item 1, 24 Dec.)
  const retaliation = resolveRemainingInitiativeActions(state, creature, 2, guardBonus, def.excludesTargetFromRetaliation ? targetIndexForRetaliationExclusion : undefined);
  if (def.excludesTargetFromRetaliation && state.combat) {
    const decoyed = state.combat.enemies[targetIndexForRetaliationExclusion];
    if (decoyed && decoyed.alive) out.push(`${withThe(decoyed.creatureObj.name, true)} wastes its attack on the decoy -- you take no damage from it this turn.`);
  }
  out.push(...retaliation.lines);
  if (def.runsLowHealthChecks && state.health > 0) out.push(...lowHealthTriggerChecks(state));
  if (def.followupForm === "gated") {
    if (retaliation.damage === 0 && state.combat) out.push(...applyDodgeBlockNegateBonuses(state), ...applyLaughingGaleMissBonuses(state), ...applyEndlessHorizonEvasionBonuses(state));
    if ((retaliation.damage === 0 || (state.combat && state.combat.player.avatarOfWarTurns > 0)) && state.combat) out.push(...maybeRiposte(state, creature));
  } else if (def.followupForm === "unconditional") {
    out.push(...maybeRiposte(state, creature), ...applyDodgeBlockNegateBonuses(state), ...applyLaughingGaleMissBonuses(state), ...applyEndlessHorizonEvasionBonuses(state));
  }
  // Bug fix (2 Jan 2027), Bug 98: see tickSummonUpkeep's own header
  // (summons.js) -- playerAttack's identical call (pipeline.js) was
  // the only end-of-turn tail that ever ticked these.
  out.push(...tickSummonUpkeep(state, "player"));
  const tl = tacticsLine(state);
  if (tl) out.push(tl);
  return checkReflectDeath(state, out);
}

// Breaker's Cleave (23 Dec): the player-side half of
// resolveHadrianActiveDamage's own splash tail (pipeline.js) -- each
// splash target gets its own calculateDamage/applyAndReact pass
// (step 4-5 only; no separate hit roll, matching that precedent
// exactly), using action.splashAtkPctByRank in place of the primary's
// own atkPctByRank. applyAndReact already handles a non-active
// enemy's own kill/fight-end bookkeeping correctly (the same function
// the ally path already trusts for this), so this loop doesn't
// duplicate any of that -- it just keeps going to the next target
// unless the fight itself ends or the player goes down.
function resolvePlayerSplashTargets(state, actor, action, ctx, splashTargets) {
  const lines = [];
  let killed = false;
  // Deepfire Alchemy's Packed Powder (23 Dec): action.packedPowderSplashEligible
  // actions (Velth Charge only) have no AUTHORED splashAtkPctByRank/
  // splashMagicPctByRank of their own (they're normally single-target)
  // -- when Packed Powder is actually learned, combat.player.packedPowderFraction
  // (stashed by useTreeAbility, 0 otherwise) derives one on the fly
  // from the primary's own base pct array times that fraction, instead
  // of a statically-authored splash array, since the fraction depends
  // on a rank the player chooses at build time. A no-op (undefined,
  // same as before this existed) for every action that already
  // declares its own splash array, or that doesn't declare
  // packedPowderSplashEligible at all.
  const packedPowderFrac = (state.combat && state.combat.player.packedPowderFraction) || 0;
  const derivedSplashAtk = !action.splashAtkPctByRank && action.packedPowderSplashEligible && packedPowderFrac > 0 && action.atkPctByRank
    ? action.atkPctByRank.map((p) => p * packedPowderFrac) : action.splashAtkPctByRank;
  const derivedSplashMagic = !action.splashMagicPctByRank && action.packedPowderSplashEligible && packedPowderFrac > 0 && action.magicPctByRank
    ? action.magicPctByRank.map((p) => p * packedPowderFrac) : action.splashMagicPctByRank;
  const splashAction = Object.assign({}, action, {
    atkPctByRank: derivedSplashAtk,
    // Plague Draught (23 Dec): magicPctByRank's own splash sibling --
    // same reasoning as atkPctByRank just above. undefined on every
    // pre-existing packSplash action (Sweep/Volley/Pyre of Valor, none
    // of which declare forcesSpellBranch), so magicPctByRank falls back
    // to its own default (1) there, and isSpell is false for them
    // anyway -- byte-identical.
    magicPctByRank: derivedSplashMagic,
    flavorLine: (s, creature, edmg) => [`The blow's force catches ${withThe(creature.name, false)} for ${edmg} damage.`],
  });
  for (const splashTarget of splashTargets) {
    if (!state.combat || splashTarget.store.hp <= 0) continue;
    // Bug fix (31 Dec 2026), Bug 13: splashAction is ONE object shared
    // across every splash target's own hit (its other fields, like
    // atkPctByRank, are meant to be identical for all of them) -- but
    // calculateOutgoingMultiplier's own `action._bucketTotals ||
    // (action._bucketTotals = {})` lazy-create (modifiers.js) means
    // once the FIRST target's hit populates it, every later target's
    // hit on this same splashAction object inherited and kept adding
    // to that SAME bucket tracker instead of getting its own -- so a
    // capped damage bonus (a "stacking"/"conditional" bucket with a
    // cap) that should apply fresh to every hit instead had its cap's
    // room eaten away by every earlier splash target this same cast
    // already hit. Reset to a fresh object before each target's own
    // hit so the cap only ever tracks usage within that ONE hit, the
    // scope §4's own bucketTotals comment (modifiers.js) documents.
    splashAction._bucketTotals = {};
    const dmgInfo = calculateDamage(actor, splashTarget, splashAction, ctx, null);
    const result = applyAndReact(actor, splashTarget, dmgInfo, ctx, splashAction);
    lines.push(...result.lines);
    if (result.killed) killed = true;
    if (!state.combat || state.health <= 0) break;
  }
  return { lines, killed };
}

// Onslaught's Twin Strike/Dual-Wield Training/Unending Onslaught (23
// Dec): the SAME-target sibling of resolvePlayerSplashTargets above --
// one or more extra hits on the already-connected primary target,
// each its own calculateDamage/applyAndReact pass, unconditional (no
// separate accuracy roll -- same "once you're already swinging"
// precedent Cleave's splash established). `extra.useOffhandType`
// (Twin Strike/Dual-Wield Training's own follow-up, dual-wielding
// only) swaps in the offhand weapon's damage type for just this hit;
// omitted, it falls back to the primary's own weapon exactly like any
// other playerCore hit. Returns killed/isPhysicalHit too, since
// usePlayerAction's own caller needs both the same way it does for
// the primary hit.
function resolvePlayerExtraHits(state, actor, action, ctx, target, extraHits) {
  const lines = [];
  let isPhysicalHit = false;
  let killed = false;
  for (const extra of extraHits) {
    if (!state.combat || target.store.hp <= 0) break;
    const extraAction = Object.assign({}, action, {
      atkPctByRank: extra.atkPctByRank,
      damageType: extra.useOffhandType ? (equipmentOffhandWeaponDamageType(state) || undefined) : action.damageType,
      flavorLine: extra.flavorLine || ((s, creature, edmg) => [`A follow-up blow catches ${withThe(creature.name, false)} for ${edmg} damage.`]),
    });
    // Bug fix (31 Dec 2026), Bug 13: Object.assign copies action's own
    // _bucketTotals BY REFERENCE if the primary hit (resolved before
    // this function ever runs, directly against `action`) already
    // populated it -- same cross-hit bucket-cap leak as
    // resolvePlayerSplashTargets' own identical fix just above, see
    // that comment for the full mechanism. Reset fresh per extra hit.
    extraAction._bucketTotals = {};
    const dmgInfo = calculateDamage(actor, target, extraAction, ctx, null);
    const result = applyAndReact(actor, target, dmgInfo, ctx, extraAction);
    lines.push(...result.lines);
    if (result.isPhysicalHit) isPhysicalHit = true;
    if (result.killed) { killed = true; break; }
    if (!state.combat || state.health <= 0) break;
  }
  return { lines, isPhysicalHit, killed };
}

// Onslaught's Storm of Steel (23 Dec): count/2 hits, each independently
// rolled (a genuinely different shape from the two helpers above --
// "4/5 hits... spread randomly across enemies" reads as discrete
// strikes that can each miss, not one swing's unconditional follow-
// through) against an independently-random LIVING enemy every time
// (repeats allowed -- confirmed with Tyler; in a 1-enemy fight every
// hit lands on that same enemy). Each hit runs the real step1-5
// pipeline (chooseAction/rollToHit/calculateDamage/applyAndReact), not
// the splash/extra-hit shortcut, since each one needs its own
// accuracy roll and its own miss line.
function resolveRandomSpreadAttack(state, actor, action, ctx, hitCount, atkPct) {
  const lines = [];
  let isPhysicalHit = false;
  let killedAny = false;
  const spreadAction = Object.assign({}, action, { atkPctByRank: [atkPct, atkPct] });
  for (let i = 0; i < hitCount; i++) {
    if (!state.combat || state.health <= 0) break;
    const living = state.combat.enemies.filter((e) => e.alive);
    if (!living.length) break;
    const slot = living[Math.floor(Math.random() * living.length)];
    const target = makeEnemyCombatant(state, slot, state.combat.enemies.indexOf(slot));
    // Bug fix (31 Dec 2026), Bug 13: spreadAction is ONE object shared
    // across all hitCount hits (built once, before this loop) -- same
    // cross-hit bucket-cap leak as resolvePlayerSplashTargets' own
    // identical fix (this file), see that comment for the mechanism.
    // Reset fresh per hit so Storm of Steel's later hits don't inherit
    // an earlier hit's already-spent bucket room.
    spreadAction._bucketTotals = {};
    const hitInfo = rollToHit(actor, target, spreadAction, ctx);
    if (!hitInfo.hit) { lines.push(...hitInfo.result.lines); continue; }
    const dmgInfo = calculateDamage(actor, target, spreadAction, ctx, hitInfo);
    const result = applyAndReact(actor, target, dmgInfo, ctx, spreadAction);
    lines.push(...result.lines);
    if (result.isPhysicalHit) isPhysicalHit = true;
    if (result.killed) killedAny = true;
  }
  return { lines, isPhysicalHit, killedAny };
}

// Kabal Discipline's Twinned Cast (23 Dec): "two hits at 90%/110%
// Magic, one in each element, each with its own rider." Both hits
// land on the SAME target (ctx.target, already resolved before this
// is called) -- unlike Storm of Steel's independently-random retarget
// each hit above, this is one spell striking twice, not two separate
// strikes "spread across enemies." Each hit temporarily swaps
// state.activeElement so the existing damageType: "fromActiveElement"
// sentinel and appliesRiderChance machinery (pipeline.js/combat.js)
// resolve that hit's own element and rider completely unchanged -- no
// new damage-type plumbing needed. canLearnNode's own prereq chain
// requires Twin Attunement (state.secondaryElement set) before this
// node is ever learnable; the secondaryElement fallback below only
// guards a stale cast surviving a respec.
function resolveTwinElementAttack(state, actor, action, ctx, magicPct) {
  const lines = [];
  let killedAny = false;
  const savedElement = state.activeElement;
  const elements = [state.primaryElement, state.secondaryElement || state.primaryElement];
  const twinAction = Object.assign({}, action, { magicPctByRank: [magicPct, magicPct] });
  for (const element of elements) {
    if (!state.combat || state.health <= 0 || ctx.target.store.hp <= 0) break;
    state.activeElement = element;
    // Bug fix (31 Dec 2026), Bug 13: twinAction is ONE object shared
    // across both of Twinned Cast's own hits (built once, before this
    // loop) -- same cross-hit bucket-cap leak as
    // resolvePlayerSplashTargets' own identical fix (this file), see
    // that comment for the mechanism. Reset fresh per hit.
    twinAction._bucketTotals = {};
    const hitInfo = rollToHit(actor, ctx.target, twinAction, ctx);
    if (!hitInfo.hit) { lines.push(...hitInfo.result.lines); continue; }
    const dmgInfo = calculateDamage(actor, ctx.target, twinAction, ctx, hitInfo);
    const result = applyAndReact(actor, ctx.target, dmgInfo, ctx, twinAction);
    lines.push(...result.lines);
    if (result.killed) killedAny = true;
  }
  state.activeElement = savedElement;
  return { lines, killedAny };
}
