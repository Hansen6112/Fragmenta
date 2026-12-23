/*
 * FRAGMENTA — the generic player skill resolver (Combat Rebuild Phase 1,
 * step 1e completion handoff, 9 Nov 2026 follow-up).
 *
 * usePlayerAction(state, actionId) runs any "standard-shaped" player
 * action definition (js/data/actions.js's getActionDef) through the same
 * sequence every existing orchestrator (playerAttack/useDecoy/useAmbush/
 * useDisarm/useElementAbility) already follows by hand: gate checks,
 * beginTurn/kill-check/resolveSpeedInitiative, the tracking trio(+quad),
 * the shared cooldown chain, the five-step pipeline, then the standard
 * tail (retaliation, low-health checks, the follow-up block, the tactics
 * line, Reflect Death).
 *
 * This does NOT replace those five functions -- each still has its own
 * small, already-verified body, including shape quirks this generic
 * version deliberately doesn't attempt to cover: excludeIndex exclusion
 * (Decoy/Ambush), Earth's no-pipeline self-buff, the elements' own kill-
 * after-synergy-and-Spell-Echo ordering. It exists so a BRAND NEW action
 * with the standard shape (no quirks) can be driven end to end without
 * writing a new orchestrator function at all -- which is what the step
 * 1e completion handoff's own test-strike proof (§4) needs to
 * demonstrate: registering a definition is enough, on its own, to make
 * a new skill playable.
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
    creature = getCombatCreature(state);
  }
  out.push(...resolveSpeedInitiative(state, creature));
  if (!state.combat || state.health <= 0) return out;

  const trackingKey = def.trackingKey || actionId;
  out.push(...applyEndlessStudy(state, trackingKey), ...applyWanderersReward(state, trackingKey), ...applyActionTypeTracking(state, def.actionType));
  if (def.usesPerfectMemory) out.push(...applyPerfectMemory(state, trackingKey));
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
      let baseCooldown = def.cooldown;
      if (hasModifier(holder, "player", "set:First Kingdom:6") || hasModifier(holder, "player", "effect:master_strategist")) baseCooldown = applyFirstKingdomCooldown(baseCooldown);
      const memory = applyTacticalMemory(state, baseCooldown);
      cooldown = memory.cooldown;
      if (memory.fired) out.push(`Old instincts kick in — ${def.name} recovers faster this time.`);
    }
    if (borrowedSecondsActive(state) && cooldown > 0) cooldown = Math.round(cooldown / 2);
    state.combat.cooldowns[def.cooldownKey] = cooldown;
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

  const enemySlot = {
    creatureObj: creature,
    get hp() { return activeEnemySlot(state.combat).hp; },
    set hp(v) { activeEnemySlot(state.combat).hp = v; },
    get maxHp() { return activeEnemySlot(state.combat).maxHp; },
    get lastDamageType() { return activeEnemySlot(state.combat).lastDamageType; },
    set lastDamageType(v) { activeEnemySlot(state.combat).lastDamageType = v; },
  };
  const actor = makePlayerCombatant(state);
  const target = makeEnemyCombatant(state, enemySlot, state.combat.activeIndex);
  // Breaker's Cleave (23 Dec): allEnemies is only ever READ by
  // chooseTargets' own packSplash branch (action.targeting === "packSplash"),
  // so populating it unconditionally here is harmless for every other
  // action -- same as resolveHadrianActiveDamage's own identical field.
  const ctx = { state, pendingAction: def, target, allEnemies: state.combat.enemies };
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
    // Breaker's Cleave (23 Dec): the player-side splash tail --
    // mirrors resolveHadrianActiveDamage's own loop (pipeline.js) over
    // targets[1..], each hit unconditional (no separate accuracy roll,
    // "the blow's shockwave") once the primary connects. Only ever
    // non-empty for a packSplash-targeting action.
    if (state.combat && targets.length > 1) {
      out.push(...resolvePlayerSplashTargets(state, actor, chosen, ctx, targets.slice(1)));
    }
    if (result.killed) {
      if (!state.combat || state.health <= 0) return out;
      creature = getCombatCreature(state);
    }
  }

  const guardBonus = isPhysicalHit ? sumNumeric(runHook("applyAndReact.onPhysicalHitLanded", state, "player", { state, holder: state, role: "player" })) : 0;
  const retaliation = resolveRemainingInitiativeActions(state, creature, 2, guardBonus);
  out.push(...retaliation.lines);
  if (def.runsLowHealthChecks && state.health > 0) out.push(...lowHealthTriggerChecks(state));
  if (def.followupForm === "gated") {
    if (retaliation.damage === 0 && state.combat) out.push(...applyDodgeBlockNegateBonuses(state), ...applyLaughingGaleMissBonuses(state), ...applyEndlessHorizonEvasionBonuses(state));
    if ((retaliation.damage === 0 || (state.combat && state.combat.player.avatarOfWarTurns > 0)) && state.combat) out.push(...maybeRiposte(state, creature));
  } else if (def.followupForm === "unconditional") {
    out.push(...maybeRiposte(state, creature), ...applyDodgeBlockNegateBonuses(state), ...applyLaughingGaleMissBonuses(state), ...applyEndlessHorizonEvasionBonuses(state));
  }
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
  const splashAction = Object.assign({}, action, {
    atkPctByRank: action.splashAtkPctByRank,
    flavorLine: (s, creature, edmg) => [`The blow's force catches ${withThe(creature.name, false)} for ${edmg} damage.`],
  });
  for (const splashTarget of splashTargets) {
    if (!state.combat || splashTarget.store.hp <= 0) continue;
    const dmgInfo = calculateDamage(actor, splashTarget, splashAction, ctx, null);
    const result = applyAndReact(actor, splashTarget, dmgInfo, ctx, splashAction);
    lines.push(...result.lines);
    if (!state.combat || state.health <= 0) break;
  }
  return lines;
}
