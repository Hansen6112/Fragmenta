/*
 * FRAGMENTA — shared enemy passive effects (Tyler, 30 Dec 2026).
 *
 * One small effect per trigger, used by any creature whose passive declares
 * it (data/enemyabilities.js). All of them treat the player, companions and
 * mercenaries alike. Called from four places:
 *   - prepareEnemyPassiveAttack: once an enemy has chosen its action
 *   - enemyPassiveDamageMult / noteEnemyPassiveHit: its hit lands
 *   - enemyPassiveEvades / applyEnemyIncomingPassives /
 *     enemyMeleeHitReaction: something attacks it
 *   - tickEnemyPassiveForms: once a round
 *
 * Switched on for every enemy on calculator stats (elites and bigger since
 * 30 Dec 2026). Scripted fights such as Dregnar Ashvein's have no `chart`
 * and keep their own hand-tuned behavior.
 */
function enemyPassivesLive(creature) {
  return (creature.dangerClass || "normal") === "normal" || !!creature.chart;
}
function liveEnemyPassives(creature, trigger) {
  if (!creature || !creature.passives || !enemyPassivesLive(creature)) return [];
  return creature.passives.map((id) => getEnemyAbility(id)).filter((p) => p && p.trigger === trigger);
}

// ---- guarding ----
// Tyler, 30 Dec 2026: a guard, brace, dodge or shift no longer costs the
// enemy its attack; it does both in one turn. That means any ability that
// deals no damage itself and only makes the user (or its pack) harder to
// hit or hurt. War cries, aiming and calls for help still take the turn.
// Every enemy on calculator stats, like the passives above.
const GUARD_STATS = ["def", "dmgReduction", "agi", "spd", "turns", "maxTargets", "groupKey"];
function enemyGuardsAndAttacks(creature, ability) {
  if (!ability || ability.dmgMult !== 0 || !enemyPassivesLive(creature)) return false;
  if (ability.aoe || ability.summon || ability.inflict || ability.healSelfPct || ability.banksNextAttackAccBonus || ability.grantsPreparedState) return false;
  const buffs = [ability.selfBuff, ability.packAuraBuff].filter(Boolean);
  return buffs.length > 0 && buffs.every((b) => Object.keys(b).every((k) => GUARD_STATS.includes(k)));
}

// ---- the enemy attacks ----
// Works out this action's Attack and Accuracy bonuses. effectiveEnemyAtk and
// effectiveEnemyAccuracy (combat.js) read them off the slot.
function prepareEnemyPassiveAttack(state, creature, abilityCtx) {
  const packBonuses = liveEnemyPassives(creature, "packCount");
  const afterAbility = liveEnemyPassives(creature, "onActiveUse");
  const slot = enemySlotForCreature(state, creature);
  if (!slot || !(packBonuses.length || afterAbility.length)) return;
  const mods = { atkPct: 0, acc: 0 };
  const add = (buff, times) => { mods.atkPct += (buff.atkPct || 0) * times; mods.acc += (buff.acc || 0) * times; };
  // Pack Hunter, Swarm, Mob Confidence: per living packmate of the same group.
  for (const p of packBonuses) {
    const packmates = state.combat.enemies.filter((e) => e.alive && e !== slot && e.creatureObj.group === creature.group).length;
    add(p.perAlly, Math.min(packmates, p.maxStacks));
  }
  // Blink Predator, Tunnel Hunter: the next attack after a certain ability.
  const attacks = !abilityCtx || abilityCtx.dmgMult > 0;
  if (attacks && slot.readiedAttackBuff) {
    add(slot.readiedAttackBuff, 1);
    slot.readiedAttackBuff = null;
  }
  for (const p of afterAbility) {
    if (!abilityCtx || abilityCtx.id !== p.watchFor || !p.selfBuff) continue;
    slot.readiedAttackBuff = p.selfBuff;
    if (p.selfBuff.spd) applyEnemySelfModifier(state.combat, creature, { spd: p.selfBuff.spd, turns: 2 });
  }
  slot.passiveAttackMods = mods;
}

function enemyPassiveTargetView(state, target) {
  const isAlly = target.kind === "ally";
  return {
    key: isAlly ? `ally:${target.ref.id || target.ref.name}` : "player",
    healthPct: isAlly ? target.ref.health / target.ref.maxHealth : state.health / state.maxHealth,
    statuses: (isAlly ? target.ref.statuses : state.combat.player.playerStatuses) || {},
  };
}

// Extra damage that depends on who is being hit.
function enemyPassiveDamageMult(state, slot, target) {
  const creature = slot.creatureObj;
  if (!creature.passives || !enemyPassivesLive(creature)) return 1;
  const view = enemyPassiveTargetView(state, target);
  let mult = 1;
  for (const p of liveEnemyPassives(creature, "bonusVsStatus")) if (view.statuses[p.status]) mult *= p.mult;
  // Every entry in a status bag was put there by an enemy, so any counts.
  for (const p of liveEnemyPassives(creature, "bonusVsAnyStatus")) if (Object.keys(view.statuses).length) mult *= p.mult;
  for (const p of liveEnemyPassives(creature, "bonusVsHealthAbovePct")) if (view.healthPct > p.pct) mult *= p.mult;
  for (const p of liveEnemyPassives(creature, "consecutiveSameTarget")) {
    const streak = slot.sameTargetStreak && slot.sameTargetStreak.key === view.key ? slot.sameTargetStreak.hits : 0;
    mult *= 1 + Math.min(p.maxPct, streak * p.perHit.atkPct);
  }
  for (const p of liveEnemyPassives(creature, "periodicFormToggle")) if (slot.inSecondForm) mult *= p.secondForm.dealtMult;
  return mult;
}

// After a hit lands: the same-target streak, and Lingering Regret.
function noteEnemyPassiveHit(state, slot, target, damage) {
  const creature = slot.creatureObj;
  if (!creature.passives || !enemyPassivesLive(creature)) return [];
  if (liveEnemyPassives(creature, "consecutiveSameTarget").length) {
    const { key } = enemyPassiveTargetView(state, target);
    const streak = slot.sameTargetStreak;
    slot.sameTargetStreak = { key, hits: (streak && streak.key === key ? streak.hits : 0) + 1 };
  }
  const lines = [];
  if (damage > 0) for (const p of liveEnemyPassives(creature, "debuffOnHitDealt")) lines.push(...inflictOnAttackerOrTarget(state, target, p.name, { name: p.name, debuff: p.debuff, turns: p.turns }));
  return lines;
}

function inflictOnAttackerOrTarget(state, combatant, key, spec) {
  if (combatant.kind === "ally") return combatant.ref.alive ? applyAllyStatus(combatant.ref, key, spec) : [];
  return state.health > 0 && state.combat ? applyPlayerStatus(state, key, spec) : [];
}

// ---- the enemy is attacked ----
// Forest Camouflage: read as extra Agility until the first attack against it.
function enemyPassiveAgility(slot) {
  if (slot.creatureObj.attackedOnce) return 0;
  return liveEnemyPassives(slot.creatureObj, "firstAttackAgainst").reduce((sum, p) => sum + p.accPenalty, 0);
}
// Kept on the creature: a player attack's slot can be a stand-in.
function noteEnemyAttacked(slot) {
  if (liveEnemyPassives(slot.creatureObj, "firstAttackAgainst").length) slot.creatureObj.attackedOnce = true;
}
// Illusory Form: a flat chance that a hit misses after all.
function enemyPassiveEvades(slot) {
  return liveEnemyPassives(slot.creatureObj, "independentMissChance").some((p) => Math.random() < p.chance);
}
// Reinforced Bones.
function enemyPassiveDefenseMult(slot) {
  return liveEnemyPassives(slot.creatureObj, "healthAboveBuff").reduce((m, p) => (slot.hp > slot.maxHp * p.threshold ? m * (1 + p.selfBuff.defPct) : m), 1);
}

// Everything that shrinks a hit on an enemy, whoever threw it: armor-type
// damage reduction (every danger class), Elemental Form and Draconic
// Insight. abilityKey is null for a basic attack.
function applyEnemyIncomingPassives(state, creature, dmg, { physical, abilityKey }) {
  if (!creature.passives || !creature.passives.length) return dmg;
  let result = applyEnemyFlatDamageReduction(dmg, creature);
  const slot = enemySlotForCreature(state, creature);
  if (!slot) return result;
  let mult = 1;
  for (const p of liveEnemyPassives(creature, "periodicFormToggle")) if (slot.inSecondForm && physical) mult *= p.secondForm.physicalTakenMult;
  const insight = liveEnemyPassives(creature, "adaptToRepeatedAbility")[0];
  if (insight && abilityKey) {
    const seen = slot.abilitiesFelt || (slot.abilitiesFelt = {});
    if ((seen[abilityKey] || 0) >= 2) mult *= 1 - insight.reductionPct;
    seen[abilityKey] = (seen[abilityKey] || 0) + 1;
  }
  return mult === 1 ? result : Math.max(1, Math.round(result * mult));
}

// Winter Coat, Ash Hide: a chance to affect whoever hits it in melee.
function enemyMeleeHitReaction(state, slot, attacker, delivery) {
  if (delivery !== "melee" || !state.combat) return [];
  const lines = [];
  for (const p of liveEnemyPassives(slot.creatureObj, "meleeHitTaken")) {
    if (Math.random() >= p.inflictOnAttacker.chance) continue;
    const key = p.inflictOnAttacker.status;
    lines.push(...inflictOnAttackerOrTarget(state, attacker, key, getStatusEffect(key)));
  }
  return lines;
}

// ---- once a round ----
// Elemental Form: starts in the first form and switches every N rounds.
function tickEnemyPassiveForms(slot) {
  const [p] = liveEnemyPassives(slot.creatureObj, "periodicFormToggle");
  if (!p) return [];
  slot.formRounds = (slot.formRounds || 0) + 1;
  if (slot.formRounds % p.everyNTurns !== 0) return [];
  slot.inSecondForm = !slot.inSecondForm;
  return [`${withThe(slot.creatureObj.name, true)} ${slot.inSecondForm ? "thins into something half-there" : "takes solid shape again"}.`];
}
