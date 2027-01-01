/*
 * FRAGMENTA — Companion Ability Engine
 * Extends Ally System Core v1 (engine/combat.js's resolveOneAllyAction,
 * still exactly as it was for any ally with no abilityKit — Kessa is
 * entirely unaffected by this file) with individual per-ability
 * cooldowns, taunt/damage-reduction windows, and a stance-conditioned AI,
 * for allies whose ALLY_DEFS entry (data/allies.js) carries an
 * `abilityKit`. Hadrian Voric (data/hadrian.js) is the first and only
 * real user of it.
 *
 * Design honesty, matching this codebase's own convention (see
 * data/enemyabilities.js's header on inert-but-declared fields): a few
 * pieces of Hadrian's kit have no real mechanical hook to attach to yet
 * and are left as flavor/declared-but-inert rather than faked:
 *   - His Poison/Toxic/Decay vulnerability (data/hadrian.js's
 *     HADRIAN.vulnerability) maps onto the `venom` status effect, and IS
 *     now live — an enemy ability's `inflict` can land a status on an
 *     ally (ally.statuses; see engine/combat.js's applyAllyStatus/
 *     tickAllyStatuses), and tickAllyStatuses reads this exact
 *     vulnerability field to scale Venom's DOT tick on him specifically.
 *     ("Iron Faith," once mentioned here as an offsetting multiplier,
 *     turned out to name no ability anywhere in data/hadrian.js — nothing
 *     was ever built under that name, so there's no offset to wire.)
 *   - Steadfast Gaze (Accuracy-reduction immunity) and Grounded Resolve
 *     (Initiative-reduction resistance), both from the Legendary
 *     ascension below — an ally's Accuracy/Speed CAN be reduced now (the
 *     same ally.statuses a status's `debuff.acc`/`debuff.spd`/`spdPct`
 *     applies through, read by allyAggressiveAction/effectiveAllySpeed),
 *     but the ascension itself still doesn't exist (hasAscendedRegalia is
 *     permanently false until Hadrian's Personal Quest is built), so
 *     there's no immunity to check for yet either — still declared and
 *     otherwise inert, for a different reason than before.
 *   - Groundbreaker's -10 Accuracy debuff on enemies IS wired (see
 *     applyGroundbreakerAccuracyDebuff/tickGroundbreakerDebuffs below).
 *
 * "Ally danger threshold" (used by both Target Switching and Ally
 * Protection in the source record, but never given an exact number
 * there) is this implementation's own choice: 40% of max Health.
 *
 * ---- Legendary ascension ("The Bloodbound Champion's Regalia") ----
 * Hadrian's Personal Quest reward (data/hadrianquest.js). Since the
 * ascension happens atomically — all six pieces swapped in at once on
 * quest completion, never gradually — there's no partial 2pc/4pc set
 * state to model; hasAscendedRegalia below is a single boolean standing
 * in for the whole ladder (2pc/4pc/6pc effects all apply together, or
 * none do). Legion's Memory's "+15% damage reduction for 2 turns" for
 * the OTHER (non-Hadrian, possibly non-kit-bearing) ally it protects has
 * no generic buff-duration hook to attach to for an ally like Kessa, who
 * carries no companion fields at all — so that half is applied as an
 * immediate flat discount on the single hit being redirected, rather
 * than a genuine 2-turn window. Hadrian's own share of that same buff
 * IS a real 2-turn window, since he already has the fields for it.
 */

// ---- Per-ally per-fight state ----
// Lazily attached the first time a kit-bearing ally acts in a fight, and
// reset at the start of every new fight (resetCompanionCombatState) —
// mirrors the enemy side's PER_ENEMY_FIELDS convention (combat.js), just
// living directly on the ally object since allies have no single-active-
// target proxy to piggyback on.
function ensureCompanionFields(ally) {
  if (ally._companionFieldsReady) return;
  ally._companionFieldsReady = true;
  ally.abilityCooldowns = {};
  ally.passiveOnceFlags = {};
  ally.tauntTurnsLeft = 0;
  ally.dmgReductionPct = 0;
  ally.dmgReductionTurnsLeft = 0;
  ally.bonusDefAmount = 0;
  ally.bonusDefTurnsLeft = 0;
  ally.empoweredStrikePct = 0;
  ally.empoweredStrikeTurnsLeft = 0;
  ally.retaliatePct = 0;
  ally.retaliateTurnsLeft = 0;
  ally.ultimateTurnsLeft = 0;
  ally.ultimateAtkPct = 0;
  ally.ultimateDefPct = 0;
  ally.combatStartHealth = ally.health;
  ally.healthLostPctThisCombat = 0;
  ally.roundsInCombat = 0;
  // Legendary ascension (see file header) — permanent-for-this-fight
  // bonuses set once at combat start, plus the reactive/consumable
  // fields its Trinkets and set bonus use.
  ally.ascendedSetDefBonus = 0; // "2pc" flat +3 Def, always on while ascended
  ally.noNameForgottenDefBonus = 0; // Trinket I, set at combat start
  ally.paidInBloodStacks = 0; // Sash passive, +1 Atk per kill this combat
  ally.finalRespectPct = 0; // Trinket II, consumed by the next successful hit
  ally.reactiveDefBonus = 0; // Brothers in Arms / Honor Beyond Death
  ally.reactiveAtkBonus = 0;
  ally.reactiveBuffTurnsLeft = 0;
}

// combat.js's startCombat calls this once per alive kit-bearing ally
// when a new fight begins — cooldowns/once-per-combat flags/taunts don't
// carry over between fights, same as an enemy's own fresh record does.
function resetCompanionCombatState(state) {
  for (const ally of aliveAllies(state)) {
    if (!ALLY_DEFS[ally.defId] || !ALLY_DEFS[ally.defId].abilityKit) continue;
    ally._companionFieldsReady = false;
    ensureCompanionFields(ally);
    if (hasAscendedRegalia(ally)) {
      ally.ascendedSetDefBonus = 3; // "2pc" of "The Unbroken Champion"
      if (ally.equipment.trinkets.includes("The Roll of the Ferratum")) {
        // No Name Forgotten: Defense equal to the number of OTHER living
        // allies, capped at +4.
        const others = aliveAllies(state).filter((a) => a !== ally).length;
        ally.noNameForgottenDefBonus = Math.min(4, others);
      }
    }
  }
}

// Whether every one of Hadrian's six starting pieces has been swapped
// for its ascended replacement (data/hadrianquest.js's
// HADRIAN_ASCENSION_MAP) — see file header on why this is a single
// boolean, not a partial-tier count.
function hasAscendedRegalia(ally) {
  return Object.entries(HADRIAN_ASCENSION_MAP).every(([slot, name]) => ally.equipment[slot] === name);
}

// combat.js's beginTurn calls this every round for every alive
// kit-bearing ally — decrements cooldowns and every buff-turn counter,
// clearing the buff's own numeric fields the instant its counter hits 0
// (same "field says 0 when inactive" contract the enemy side already
// uses for its own buff-turn fields).
function tickCompanionCombatTimers(state) {
  for (const ally of aliveAllies(state)) {
    if (!ALLY_DEFS[ally.defId] || !ALLY_DEFS[ally.defId].abilityKit) continue;
    ensureCompanionFields(ally);
    for (const id of Object.keys(ally.abilityCooldowns)) {
      if (ally.abilityCooldowns[id] > 0) ally.abilityCooldowns[id] -= 1;
    }
    if (ally.tauntTurnsLeft > 0) ally.tauntTurnsLeft -= 1;
    if (ally.dmgReductionTurnsLeft > 0) {
      ally.dmgReductionTurnsLeft -= 1;
      if (ally.dmgReductionTurnsLeft === 0) ally.dmgReductionPct = 0;
    }
    if (ally.bonusDefTurnsLeft > 0) {
      ally.bonusDefTurnsLeft -= 1;
      if (ally.bonusDefTurnsLeft === 0) ally.bonusDefAmount = 0;
    }
    if (ally.empoweredStrikeTurnsLeft > 0) {
      ally.empoweredStrikeTurnsLeft -= 1;
      if (ally.empoweredStrikeTurnsLeft === 0) ally.empoweredStrikePct = 0;
    }
    if (ally.retaliateTurnsLeft > 0) {
      ally.retaliateTurnsLeft -= 1;
      if (ally.retaliateTurnsLeft === 0) ally.retaliatePct = 0;
    }
    if (ally.ultimateTurnsLeft > 0) {
      ally.ultimateTurnsLeft -= 1;
      if (ally.ultimateTurnsLeft === 0) {
        ally.ultimateAtkPct = 0;
        ally.ultimateDefPct = 0;
      }
    }
    // Brothers in Arms / Honor Beyond Death (Legendary ascension) share
    // this one reactive-buff timer — see maybeHadrianAllyProtection and
    // applyCompanionDamageTaken for why additive stacking (rather than
    // one clobbering the other) is the right call here.
    if (ally.reactiveBuffTurnsLeft > 0) {
      ally.reactiveBuffTurnsLeft -= 1;
      if (ally.reactiveBuffTurnsLeft === 0) {
        ally.reactiveDefBonus = 0;
        ally.reactiveAtkBonus = 0;
      }
    }
  }
  tickGroundbreakerDebuffs(state);
}

// Groundbreaker's -10 Accuracy debuff lives on state.combat rather than
// on the shared enemy-record schema (touched by every creature in the
// game) — a small transient list of { enemy, amount, turnsLeft } that
// restores the Accuracy it took once its duration ends.
function applyGroundbreakerAccuracyDebuff(state, enemyRecord, amount, turns) {
  if (!state.combat.player.groundbreakerDebuffs) state.combat.player.groundbreakerDebuffs = [];
  // Appendix A fix: the debuff clamps at 0 (an enemy with less Accuracy
  // than `amount` can't go negative), so the amount actually REMOVED can
  // be less than `amount` itself. Record that real `applied` delta, not
  // the full `amount`, so the restore below adds back exactly what was
  // taken instead of occasionally creating Accuracy out of nowhere (an
  // enemy with 6 base Accuracy hit by this -10 debuff only ever loses 6;
  // restoring the full 10 would leave it permanently 4 Accuracy ABOVE its
  // own starting value).
  const before = enemyRecord.creatureObj.acc || 0;
  const after = Math.max(0, before - amount);
  enemyRecord.creatureObj.acc = after;
  state.combat.player.groundbreakerDebuffs.push({ enemy: enemyRecord, applied: before - after, turnsLeft: turns });
}
function tickGroundbreakerDebuffs(state) {
  if (!state.combat || !state.combat.player.groundbreakerDebuffs) return;
  state.combat.player.groundbreakerDebuffs = state.combat.player.groundbreakerDebuffs.filter((d) => {
    d.turnsLeft -= 1;
    if (d.turnsLeft > 0) return true;
    if (d.enemy.alive) d.enemy.creatureObj.acc = (d.enemy.creatureObj.acc || 0) + d.applied;
    return false;
  });
}

// pickEnemyAttackTarget (combat.js) calls this FIRST — a taunt in effect
// (Shielding Presence/Champion's Challenge/Last Bastion, all sharing this
// one slot per the source record's own "shares a single taunt status"
// notes) forces every enemy target roll onto the tauntING ally instead of
// the usual random player/ally split, for as long as tauntTurnsLeft > 0.
function getForcedAllyTarget(state) {
  for (const ally of aliveAllies(state)) {
    if (ally.tauntTurnsLeft > 0) return ally;
  }
  return null;
}
// Engine Build List Tier 2 item 4 (23 Dec): "today only allies can do
// this (getForcedAllyTarget); generalise it to the player and
// summons." Summons needed no change -- a living summon already sits
// in aliveAllies(state) with its own tauntTurnsLeft, so
// getForcedAllyTarget above already covers one. Only the player was
// missing a slot to hold a taunt at all (combat.player.tauntTurnsLeft,
// tier 2 item 4's own new PLAYER_FIELDS entry). Checked first, same
// "every taunt source shares a single taunt status" precedence this
// file's own getForcedAllyTarget comment already documents -- in
// practice at most one of player/ally/summon ever actually holds one.
// pickEnemyAttackTarget (combat.js) calls this instead of
// getForcedAllyTarget directly.
// Bulwark's Challenge (23 Dec): rank 1 Challenges a single enemy, not
// every enemy -- combat.player.singleTauntCreature (set by
// useTreeUtilityAbility) pins the taunt to the exact creature object
// that was the active target when Challenge was cast (object identity,
// not an index -- the same creature reference resolveEnemySingleTargetAttempt
// already threads through as `attackerCreature`). Checked alongside
// the existing blanket tauntTurnsLeft (rank 2, or any future ally
// taunt) via the same "exactly one taunt source is ever live" rule
// this file's own header already documents -- a single-target taunt
// and a blanket one both being set at once isn't a real reachable
// state (Challenge is one ability on one cooldown), so there's no
// precedence question to resolve here.
function getForcedTaunt(state, attackerCreature) {
  if (state.combat && state.combat.player.tauntTurnsLeft > 0) return { kind: "player" };
  if (state.combat && state.combat.player.singleTauntCreature && state.combat.player.singleTauntCreature === attackerCreature) {
    return { kind: "player" };
  }
  const forcedAlly = getForcedAllyTarget(state);
  return forcedAlly ? { kind: "ally", ally: forcedAlly } : null;
}

// "Highest Danger Class tier present" — Target Switching's own source of
// truth, reused here for both target selection and the opener rule.
const DANGER_TIER_RANK = { normal: 0, elite: 1, boss: 2, world_boss: 3 };
function highestDangerTierRank(enemies) {
  return enemies.reduce((best, e) => Math.max(best, DANGER_TIER_RANK[e.creatureObj.dangerClass] ?? 0), 0);
}

// Target Switching (Section 8.6): always the highest-tier enemy present,
// ties broken toward whoever's closest to death.
function pickHadrianTarget(enemies) {
  let best = null;
  for (const e of enemies) {
    if (!best) { best = e; continue; }
    const tier = DANGER_TIER_RANK[e.creatureObj.dangerClass] ?? 0;
    const bestTier = DANGER_TIER_RANK[best.creatureObj.dangerClass] ?? 0;
    if (tier > bestTier || (tier === bestTier && e.hp < best.hp)) best = e;
  }
  return best;
}

const ALLY_DANGER_THRESHOLD = 0.4; // see file header — not a source-specified number
function isAnyoneInDanger(state, protectingAlly) {
  if (state.health / state.maxHealth < ALLY_DANGER_THRESHOLD) return true;
  return aliveAllies(state).some((a) => a !== protectingAlly && a.health / a.maxHealth < ALLY_DANGER_THRESHOLD);
}
function isAnyoneInRealDanger(state, protectingAlly) {
  const t = 0.25;
  if (state.health / state.maxHealth < t) return true;
  return aliveAllies(state).some((a) => a !== protectingAlly && a.health / a.maxHealth < t);
}

// Flat Attack bonus from Brothers in Arms/Honor Beyond Death's reactive
// buff plus Paid in Blood's per-kill stacking (Legendary ascension,
// Sash passive) — added to ally.atk before any ability's own multiplier.
function hadrianFlatAtkBonus(ally) {
  return flatStat((ally.reactiveAtkBonus || 0) + (hasAscendedRegalia(ally) ? ally.paidInBloodStacks || 0 : 0)); // v0.11 PLAYER_STAT_SCALE
}

// Total Defense an ascended-or-not Hadrian brings to a hit taken:
// his own stat, Champion's Challenge's timed bonus, the reactive buff
// (Brothers in Arms/Honor Beyond Death), the "2pc" ascension flat bonus,
// and No Name Forgotten's per-fight bonus. combat.js's
// resolveEnemyAttackOnAlly calls this instead of reading ally.def
// directly for ANY ally (not just Hadrian) — it's all zeroes for a
// non-kit-bearing ally like Kessa, so this is a safe drop-in there too.
// R1b (28 Nov): queenCarapaceBonus/wallsEndureDefStacks added into the
// same flatStat-wrapped sum -- Queen Carapace/Walls Endure's own
// permanent (not duration-limited) Defense growth, generalized to ally
// via modifierStateHost (modifiers.js). Stored RAW (same shared-code
// write-side reasoning as Work Refines' own workRefinesAtkStacks,
// effectiveAllyAtk above), so flatStat() wraps them here, not at grant
// time.
function effectiveAllyDef(ally) {
  const additiveBase = (ally.def || 0) +
    // v0.11: flat companion bonuses scale with PLAYER_STAT_SCALE, like ally.def itself
    flatStat((ally.bonusDefAmount || 0) + (ally.reactiveDefBonus || 0) + (ally.ascendedSetDefBonus || 0) + (ally.noNameForgottenDefBonus || 0) + (ally.queenCarapaceBonus || 0) + (ally.wallsEndureDefStacks || 0)) +
    allyBuffStatTotal(ally, "def");
  // Bug fix (2 Jan 2027), Bug 61: tree:tonics:def_pct_buff (Fortify/
  // Elixir of the Unbroken, modifiers.js) has carried holders: ["player",
  // "ally"] and its own ctx.role === "ally" branch since 23 Dec, but
  // nothing here ever actually dispatched the "stat.def" statMultiplier
  // hook for an ally -- effectivePlayerDef's own identical
  // calculateStatMultiplier(state, "player", "def", ..., additiveBase)
  // call (combat.js) is mirrored here for the first time, same position
  // in the order (multiply BEFORE the status penalty below, not after).
  const base = calculateStatMultiplier(ally, "ally", "def", { holder: ally, role: "ally" }, additiveBase);
  // allyStatusStatTotal (engine/combat.js): a Defense-reducing status an
  // enemy ability just inflicted on this ally (Shield Crush-style
  // inflict.custom, or a named STATUS_EFFECTS entry like Off Balance) —
  // same already-signed-delta convention playerStatusStatTotal uses.
  const penalty = allyStatusStatTotal(ally, "def");
  if (penalty >= 0) return base;
  const reduced = base + penalty;
  return applyStatDefFloor(ally, "ally", base, reduced);
}

// Extracted from resolveEnemyAttackOnAlly's own inline calc (Combat
// Rebuild Phase 1, step 1c) — zero behavior change, just centralized so
// stat()'s ally "agi" case (js/engine/combatant.js) has a real function
// to call instead of the bare ally.agility it returned before this step
// reached this call site. allyStatusStatPctTotal (engine/combat.js): a
// percentage Agility debuff (Pinned, Restrained, ...), same flat-then-pct
// combination effectivePlayerAgility uses for the player.
function effectiveAllyAgility(ally) {
  const base = ally.agility + allyBuffStatTotal(ally, "agi") + allyStatusStatTotal(ally, "agi");
  const pct = allyStatusStatPctTotal(ally, "agiPct");
  return Math.max(0, Math.round(base * (1 + pct)));
}

// Extracted from allyAggressiveAction's own inline calc (Combat
// Rebuild Phase 1, step 1d) — zero behavior change, same shape as
// effectiveAllyAgility above. This is the PLAIN-ally (no abilityKit —
// Kessa today) formula only. A kit-bearing ally's own attack/accuracy
// (basicCompanionAttack/useHadrianActive) use a DIFFERENT, kit-specific
// formula today (ally.atk + hadrianFlatAtkBonus(ally), and a three-
// argument attackConnects call with veteranBonusPct) that never included
// allyBuffStatTotal/allyStatusStatTotal/atkPct at all — folding those in
// for a kit-bearing ally would be an undisclosed balance change, not a
// Phase 1 reshuffle, so stat()'s ally "atk"/"acc" cases (combatant.js)
// call THIS function unconditionally; the pipeline's ally-actor branches
// (pipeline.js) only reach it via stat() on the no-kit path and keep the
// kit path's own formula fully separate and inline, same as before.
// R1b (28 Nov): workRefinesAtkStacks/everyChoiceAtkStacks added in --
// Work Refines' and Every Choice Matters' own permanent (not duration-
// limited, unlike ally.buffs) Attack growth, both generalized to ally
// via modifierStateHost (modifiers.js). Both stored RAW (same raw-
// per-trigger delta the player's own combat.player.* fields accumulate,
// since both grant behaviors are shared code -- changing their write-
// side scaling would double-scale the player), so flatStat() wraps each
// here at read time, the same place effectivePlayerDef wraps its OWN
// raw flatStacks sum (queenCarapaceBonus/wallsEndureDefStacks/etc.,
// below) -- not wrapped a second time.
// Bug fix (31 Dec 2026), Bug 22: peekSiegeCorpsAtkCharge(ally, "ally")
// (combat.js) -- a PEEK, not the consume, same stat()-purity rule this
// function's own callers already rely on (combatant.js's stat()
// dispatch). The actual consume is applyAndReactAllyActor's own call
// (pipeline.js), once per landed hit.
function effectiveAllyAtk(ally) {
  const base = ally.atk + allyBuffStatTotal(ally, "atk") + allyStatusStatTotal(ally, "atk") + flatStat((ally.workRefinesAtkStacks || 0) + (ally.everyChoiceAtkStacks || 0) * 2) + peekSiegeCorpsAtkCharge(ally, "ally");
  // Bug fix (1 Jan 2027), Bug 39: "stat.atk" statMultiplier entries --
  // tree:karmhals_rite:atk_pct_buff (War-Chant/Kar'Mhal's Chosen), the
  // only one with "ally" in its holders -- were never actually read for
  // an ally. computeEffectivePlayerAtk (combat.js) wires the identical
  // entry in via calculateStatMultiplier for the player (Bug 3's own
  // fix), but nothing called the ally-role equivalent here, so
  // allyBuffStatTotal(ally, "atkPctBuff") -- the key War-Chant's own
  // applyPartyBuffKey correctly writes onto every ally -- was simply
  // never read anywhere, even though the registry entry's own `value`
  // function already branches on ctx.role === "ally" to read it.
  const multiplied = calculateStatMultiplier(ally, "ally", "atk", { holder: ally, role: "ally" }, base);
  return Math.max(0, Math.round(multiplied * (1 + allyStatusStatPctTotal(ally, "atkPct"))));
}
function effectiveAllyAcc(ally) {
  return ally.accuracy + allyBuffStatTotal(ally, "acc") + allyStatusStatTotal(ally, "acc");
}

// Buffs given to an ally — either a crafted potion out of combat
// (engine/combat.js's applyConsumableEffectToAlly) or an Apothecary
// tree active cast on them mid-fight (useTreeUtilityAbility). ally.buffs lives
// on the ally itself (state.js's recruitAlly), not per-fight companion
// state, since the out-of-combat path needs it to survive until the next
// fight's own beginTurn starts ticking it down (see tickAllyBuffs below).
// `def` (effectiveAllyDef above), `acc`/`atk` (combat.js's
// allyAggressiveAction), `agi` (resolveEnemyAttackOnAlly's hit check), and
// `spd` (combat.js's effectiveAllySpeed, feeding the round's initiative
// order) all read this — nothing currently grants a `spd` buff, but the
// storage/read path is the same one every other stat already uses.
// Fleet Step targets an ally's Agility instead — see data/tactics.js's
// allyStat.
function allyBuffStatTotal(ally, statKey) {
  const buffs = ally.buffs || {};
  const entry = buffs[statKey];
  return entry ? entry.amount : 0;
}

// Ages every active crafted-potion buff on one ally down by a round,
// deleting it once its turns run out — mirrors combat.js's
// tickPlayerBuffs, called from the same beginTurn hook for every living
// ally each round.
// Remedies' Lingering Salve (23 Dec): a generic "heal X% of max Health
// per round" tick, the ally-side sibling of tickPlayerBuffs' own
// drainMaxHpPctPerTurn -- any future ally-targeted regen reuses this
// same key, no new engine code needed. Read BEFORE the turns-- below,
// same reasoning as drainMaxHpPctPerTurn: the buff's own last round
// still heals. `state` is only needed to build healFighter's ctx (ctx.
// state) -- optional so a caller with no live fight (none exist today)
// doesn't need to fake one; healPctPerTurn entries are additive, so
// this function stays a no-op for every ally without one.
function tickAllyBuffs(ally, state) {
  const buffs = ally.buffs;
  if (!buffs) return [];
  const lines = [];
  for (const key of Object.keys(buffs)) {
    if (buffs[key].healPctPerTurn) {
      const amount = Math.max(1, Math.round(ally.maxHealth * buffs[key].healPctPerTurn));
      const { healed, lines: hLines } = healFighter(ally, "ally", amount, "lingering_salve", { state });
      if (healed > 0) lines.push(`${ally.name} eases from the lingering salve, recovering ${healed} Health.`);
      lines.push(...hLines);
    }
    buffs[key].turns -= 1;
    if (buffs[key].turns <= 0) delete buffs[key];
  }
  return lines;
}

// Worthy Foe (Trinket II — bonus vs Elite/Boss/World Boss) and Final
// Respect (Trinket II — +50% on the next successful hit after Honor
// Beyond Death triggers, then consumed) — applied to a FINAL damage
// number right before it's subtracted from an enemy's hp, at every one
// of Hadrian's damage-dealing call sites (active abilities, his basic
// fallback attack, and Last Bastion's retaliation).
const WORTHY_FOE_BONUS_BY_TIER = { elite: 0.1, boss: 0.15, world_boss: 0.2 };
function applyHadrianOutgoingDamageBonuses(ally, dmg, targetCreature) {
  let d = dmg;
  if (ally.equipment.trinkets.includes("Astra Sa'Lahru's Broken Crest")) {
    const tierBonus = WORTHY_FOE_BONUS_BY_TIER[targetCreature.dangerClass] || 0;
    if (tierBonus) d = Math.round(d * (1 + tierBonus));
  }
  if (ally.finalRespectPct > 0) {
    d = Math.round(d * (1 + ally.finalRespectPct));
    ally.finalRespectPct = 0;
  }
  return d;
}

function abilityReady(ally, ability) {
  return ally.level >= ability.level && !(ally.abilityCooldowns[ability.id] > 0);
}
function findReadyActive(ally, kit, id) {
  const a = kit.actives.find((x) => x.id === id);
  return a && abilityReady(ally, a) ? a : null;
}
function findReadyTaunt(ally, kit) {
  // Prefer Champion's Challenge (shorter cooldown, more reliable) once
  // unlocked, per Section 8.6's "the more reliable purpose-built taunt".
  return findReadyActive(ally, kit, "champions_challenge") || findReadyActive(ally, kit, "shielding_presence") || findReadyActive(ally, kit, "last_bastion");
}

// Veteran of a Hundred Battles (Section 8.4): +2% Accuracy/+2%
// retaliation damage per 10% max Health lost so far this combat, capped
// +20%/+20% — recalculated from ally.healthLostPctThisCombat, which
// applyCompanionDamageTaken keeps current.
function veteranBonusPct(ally, kit) {
  const passive = kit.passives.find((p) => p.id === "veteran_of_a_hundred_battles" && ally.level >= p.level);
  if (!passive) return 0;
  return Math.min(passive.capPct, Math.floor(ally.healthLostPctThisCombat / 0.1) * passive.pctPer10);
}

// The single entry point combat.js's resolveOneAllyAction calls for any
// ally whose ALLY_DEFS entry carries an abilityKit — one action per
// round, exactly like the generic 3-stance dispatch it replaces.
function resolveCompanionAction(state, ally) {
  ensureCompanionFields(ally);
  const kit = ALLY_DEFS[ally.defId].abilityKit;
  ally.roundsInCombat += 1;
  const enemies = state.combat.enemies.filter((e) => e.alive);
  if (!enemies.length) return [];

  const isOpener = ally.roundsInCombat === 1;
  const openerIsToughFight = highestDangerTierRank(enemies) > DANGER_TIER_RANK.normal;
  const readyTaunt = findReadyTaunt(ally, kit);

  // Ally Protection (proactive) / opener-vs-elite: fire the best taunt
  // available rather than waiting for a hit to land.
  if (readyTaunt && ally.tauntTurnsLeft <= 0 && ((isOpener && openerIsToughFight) || isAnyoneInDanger(state, ally))) {
    return useHadrianActive(state, ally, kit, readyTaunt, enemies);
  }

  if (isOpener) {
    const cb = findReadyActive(ally, kit, "crushing_blow");
    if (cb) return useHadrianActive(state, ally, kit, cb, enemies);
  }

  // Reserved for fights going long, or real danger to someone.
  const goingLong = ally.roundsInCombat >= 4;
  const realDanger = isAnyoneInRealDanger(state, ally);
  const lastBastion = findReadyActive(ally, kit, "last_bastion");
  if (lastBastion && (goingLong || realDanger)) return useHadrianActive(state, ally, kit, lastBastion, enemies);
  const arenaIncarnate = findReadyActive(ally, kit, "arena_incarnate");
  if (arenaIncarnate && (ally.roundsInCombat >= 5 || realDanger)) return useHadrianActive(state, ally, kit, arenaIncarnate, enemies);

  // Proactive self-sustain — used the moment Health drops meaningfully,
  // not held for a crisis (allies have no status-effect system to
  // cleanse yet, so the "a status effect lands" half of this trigger
  // never fires today — see file header).
  const unyieldingAdvance = findReadyActive(ally, kit, "unyielding_advance");
  if (unyieldingAdvance && ally.health / ally.maxHealth < 0.7) return useHadrianActive(state, ally, kit, unyieldingAdvance, enemies);

  // Arena Incarnate window: lean hard into Crushing Blow to chain its
  // cooldown-refresh-on-hit, overriding the stance default.
  if (ally.ultimateTurnsLeft > 0) {
    const cb = findReadyActive(ally, kit, "crushing_blow");
    if (cb) return useHadrianActive(state, ally, kit, cb, enemies);
  }

  if (ally.stance === "aggressive") {
    const groundbreaker = findReadyActive(ally, kit, "groundbreaker");
    if (groundbreaker && enemies.length > 1) return useHadrianActive(state, ally, kit, groundbreaker, enemies);
    const cb = findReadyActive(ally, kit, "crushing_blow");
    if (cb) return useHadrianActive(state, ally, kit, cb, enemies);
  } else {
    // Defensive (default) / Support: fill an otherwise-idle turn with
    // whatever's off cooldown rather than doing nothing.
    if (readyTaunt && ally.tauntTurnsLeft <= 0) return useHadrianActive(state, ally, kit, readyTaunt, enemies);
    const cb = findReadyActive(ally, kit, "crushing_blow");
    if (cb) return useHadrianActive(state, ally, kit, cb, enemies);
  }

  return basicCompanionAttack(state, ally, enemies);
}


// Kills an enemy record on an ally's behalf — resolveKill (combat.js)
// reads state.combat.activeIndex to know which record died, so this
// briefly points it at the target (same dance resolveRemainingInitiativeActions
// already does for a non-active pack member), rather than requiring the
// ally to be attacking whichever enemy the PLAYER currently has active.
function killEnemyAsAlly(state, target) {
  const idx = state.combat.enemies.indexOf(target);
  const prevActive = state.combat.activeIndex;
  state.combat.activeIndex = idx;
  const lines = resolveKill(state, target.creatureObj);
  // Bug fix (31 Dec 2026): when Hadrian's kill target WAS the enemy the
  // player is already facing (idx === prevActive), blindly restoring
  // activeIndex to prevActive re-pointed it at that now-dead slot --
  // overriding resolveKill's own correct "move to the next survivor"
  // pick. With activeIndex left on a dead creature whose hp was already
  // <=0, the player's own next action (whose kill check has no
  // independent .alive guard -- see applyAndReactPlayerActor's own
  // comment) read that same creature as still "active," saw hp <= 0
  // again, and resolved the kill a second time -- paying gold/loot/XP
  // twice for the one death. Only restore when the player's real target
  // is a DIFFERENT enemy that's still alive; otherwise let resolveKill's
  // own survivor pick stand, same condition beginTurn's DOT tick already
  // uses for the identical class of problem.
  if (state.combat && idx !== prevActive && state.combat.enemies[prevActive] && state.combat.enemies[prevActive].alive) {
    state.combat.activeIndex = prevActive;
  }
  return lines;
}


// Executes one of Hadrian's Active abilities — damage math, cooldowns,
// and the handful of stateful side effects (taunt windows, Empowered
// Strike, self-heal/cleanse) his kit actually needs.
function useHadrianActive(state, ally, kit, ability, enemies) {
  // "The Unbroken Champion" 4pc: abilities used while Defensive or
  // Support have their cooldown reduced by 1 turn.
  const cdrActive = hasAscendedRegalia(ally) && (ally.stance === "defensive" || ally.stance === "support");
  // Feinting Edge/Tactical Memory, generalized (see resolveEnemyActiveAbility
  // in engine/combat.js for the fuller comment): the same proportional -1
  // equivalent, for a companion's own kit cooldowns.
  let hadrianCooldown = Math.max(0, ability.cooldown - (cdrActive ? 1 : 0));
  // Bug fix (31 Dec 2026), Bug 23: Feinting Edge is "the first time you
  // use each ability in a fight" (effects.js's own description,
  // applyFeintingEdgeDiscount's identical player-side gate, combat.js) --
  // this had no per-ability-key guard at all, so it shaved 1 off EVERY
  // cooldown Hadrian ever set, not just each ability's first use.
  // feintingEdgeUsed mirrors combat.player.feintingEdgeUsed's own list
  // (one entry per distinct ability.id, not a single boolean like
  // tacticalMemoryUsed below -- Hadrian has more than one cooldown-
  // bearing active).
  if (hadrianCooldown && hasModifier(ally, "ally", "effect:feinting_edge")) {
    if (!ally.feintingEdgeUsed) ally.feintingEdgeUsed = [];
    if (!ally.feintingEdgeUsed.includes(ability.id)) {
      ally.feintingEdgeUsed.push(ability.id);
      hadrianCooldown = Math.max(0, hadrianCooldown - 1);
    }
  }
  if (hadrianCooldown && !ally.tacticalMemoryUsed && hasModifier(ally, "ally", "effect:tactical_memory") && Math.random() < 0.2) {
    ally.tacticalMemoryUsed = true;
    hadrianCooldown = Math.max(0, hadrianCooldown - 1);
  }
  ally.abilityCooldowns[ability.id] = hadrianCooldown;
  const lines = [];
  const veteranPct = veteranBonusPct(ally, kit);

  // Step 1e completion handoff (9 Nov 2026 follow-up): each non-damage
  // active applies whichever of these fields its OWN data (data/hadrian.js)
  // actually declares -- never an `ability.id === ...` check. The three
  // field groups below are mutually exclusive by construction (no active
  // declares fields from more than one group), so dispatch order doesn't
  // matter; this replaces what used to be three separate
  // `ability.id === "..."` blocks, one per group.
  if (ability.tauntTurns) {
    grantTaunt(ally, ability.tauntTurns);
    if (ability.dmgReductionPct) { ally.dmgReductionPct = ability.dmgReductionPct; ally.dmgReductionTurnsLeft = ability.dmgReductionTurns; }
    if (ability.bonusDef) { ally.bonusDefAmount = ability.bonusDef; ally.bonusDefTurnsLeft = ability.bonusDefTurns; }
    if (ability.retaliatePct) { ally.retaliatePct = ability.retaliatePct; ally.retaliateTurnsLeft = ability.retaliateTurns; }
    lines.push(ability.flavorLine(ally));
    return lines;
  }

  if (ability.healPct) {
    const healAmount = Math.round(ally.maxHealth * ability.healPct);
    // Step 1g-ii §2b: routed through applyHealing (combat.js) -- the
    // flavor line below still reports healAmount itself (the pre-clamp
    // number), matching ability.flavorLine's own existing text exactly;
    // only the actual HP write moves.
    applyHealing(makeAllyCombatant(ally), healAmount, "hadrian_heal", { state });
    // "Removes all negative status effects" is a no-op here — no ally
    // status system exists yet (see file header) — deliberately NOT
    // clearing ally.passiveOnceFlags, which gates once-per-combat safety
    // nets (Champion's Resolve, Honor Beyond Death, ...) rather than
    // anything resembling a negative status; clearing it would let
    // those re-trigger mid-fight, which isn't the intent.
    // Champion's Grip (ascended Gauntlets): Empowered Strike's bonus
    // rises from +30% to +45% -- read off ability.ascendedEmpoweredStrikeBonus's
    // own presence (data/hadrian.js declares it only on this active).
    ally.empoweredStrikePct = hasAscendedRegalia(ally) ? ability.empoweredStrikePct + (ability.ascendedEmpoweredStrikeBonus || 0) : ability.empoweredStrikePct;
    ally.empoweredStrikeTurnsLeft = ability.empoweredStrikeTurns;
    lines.push(ability.flavorLine(ally, { healAmount }));
    return lines;
  }

  if (ability.ultimateTurns) {
    ally.ultimateTurnsLeft = ability.ultimateTurns;
    ally.ultimateAtkPct = ability.ultimateAtkPct;
    ally.ultimateDefPct = ability.ultimateDefPct;
    lines.push(ability.flavorLine(ally));
    return lines;
  }

  // Crushing Blow / Groundbreaker — direct damage. Moved onto the
  // pipeline (Combat Rebuild Phase 1, step 1d): resolveHadrianActiveDamage
  // (pipeline.js) runs the PRIMARY target through chooseAction->
  // applyAndReact. Step 1g-ii §2a: Groundbreaker's splash now ALSO runs
  // through resolveHadrianActiveDamage (steps 2-5, via its own
  // packSplash targeting) instead of this function's own private
  // `e.hp -=` loop, including each splash target's own accuracy-debuff
  // application (never an HP write, so never P1's concern, but its
  // ORDER relative to that target's own kill resolution still matters —
  // see that function's own comment). Only the PRIMARY's debuff — still
  // gated on survival, exactly as useHadrianActive gates it —
  // stays here.
  const ascended = hasAscendedRegalia(ally);
  const target = pickHadrianTarget(enemies);
  const primary = resolveHadrianActiveDamage(state, ally, kit, ability, target, veteranPct, ascended, enemies);
  lines.push(...primary.lines);
  if (!primary.hit) return lines;

  let killedAny = primary.killedAny;
  if (ability.splashAll && ability.accuracyDebuff && target.alive) {
    applyGroundbreakerAccuracyDebuff(state, target, ability.accuracyDebuff, ability.accuracyDebuffTurns);
  }

  if (killedAny) onHadrianKill(state, ally, kit);
  return lines;
}

// On any kill Hadrian lands, by any means (an Active, his basic fallback
// attack, or Last Bastion's retaliation): Bloodbound Paragon (Section
// 8.4) as before, plus Paid in Blood (ascended Sash passive) — +1 Attack
// for the rest of THIS combat, stacking indefinitely, reset at the next
// combat's start (resetCompanionCombatState).
function onHadrianKill(state, ally, kit) {
  maybeTriggerBloodboundParagon(state, ally, kit);
  if (hasAscendedRegalia(ally)) ally.paidInBloodStacks = (ally.paidInBloodStacks || 0) + 1;
}

// Bloodbound Paragon (Section 8.4, level 25): on a killing blow, cleanse
// self + the lowest-Health living ally and grant that ally +10% damage
// reduction — reuses the same "no ally status system yet" caveat as
// Unyielding Advance's cleanse.
function maybeTriggerBloodboundParagon(state, ally, kit) {
  const passive = kit.passives.find((p) => p.id === "bloodbound_paragon" && ally.level >= p.level);
  if (!passive) return;
  const others = aliveAllies(state).filter((a) => a !== ally);
  if (!others.length) return;
  const lowest = others.reduce((a, b) => (a.health / a.maxHealth <= b.health / b.maxHealth ? a : b));
  lowest.dmgReductionPct = Math.max(lowest.dmgReductionPct || 0, passive.allyDmgReductionPct);
  lowest.dmgReductionTurnsLeft = passive.allyBuffTurns;
  ensureCompanionFields(lowest);
}

// combat.js's resolveEnemyAttackOnAlly calls this right after computing
// raw damage and before applying it to ally.health — folds in every
// kit-bearing ally's damage mitigation (taunt/Unbroken Will/Arena
// Incarnate reductions, Champion's Resolve's non-fatal floor) and keeps
// Veteran of a Hundred Battles' running "% Health lost this combat"
// tally current. No-ops entirely for an ally with no abilityKit.
function applyCompanionDamageTaken(ally, rawDmg) {
  const def = ALLY_DEFS[ally.defId];
  if (!def || !def.abilityKit) return { dmg: rawDmg, lines: [] };
  ensureCompanionFields(ally);
  const kit = def.abilityKit;
  const lines = [];
  let dmg = rawDmg;

  let reductionPct = ally.dmgReductionTurnsLeft > 0 ? ally.dmgReductionPct : 0;
  const unbrokenWill = kit.passives.find((p) => p.id === "unbroken_will" && ally.level >= p.level);
  if (unbrokenWill && ally.health / ally.maxHealth < unbrokenWill.threshold) reductionPct += unbrokenWill.dmgReductionPct;
  dmg = Math.max(0, Math.round(dmg * (1 - Math.min(0.9, reductionPct))));

  // Honor Beyond Death (Trinket II, Legendary ascension): takes priority
  // over Champion's Resolve on any hit that would be FATAL — checked
  // first, and explicitly, per the source record's own dev note that
  // this overkill interaction needed a real priority check rather than
  // whichever effect happened to run first in code. Champion's Resolve
  // below only ever considers non-fatal hits (projected > 0), so the two
  // are naturally mutually exclusive by hit severity, not by ordering
  // alone — but Honor Beyond Death is still checked first to make that
  // priority explicit rather than incidental.
  const projectedFatal = ally.health - dmg;
  if (
    ally.equipment.trinkets.includes("Astra Sa'Lahru's Broken Crest") &&
    !ally.passiveOnceFlags.honor_beyond_death &&
    projectedFatal <= 0
  ) {
    ally.passiveOnceFlags.honor_beyond_death = true;
    dmg = Math.max(0, ally.health - 1);
    ally.reactiveDefBonus = (ally.reactiveDefBonus || 0) + 5;
    ally.reactiveAtkBonus = (ally.reactiveAtkBonus || 0) + 5;
    ally.reactiveBuffTurnsLeft = Math.max(ally.reactiveBuffTurnsLeft || 0, 3);
    ally.finalRespectPct = 0.5;
    lines.push(`${ally.name} refuses the killing blow outright — Honor Beyond Death holds him at the very edge, and he comes back swinging harder for it.`);
    ally.healthLostPctThisCombat = Math.min(1, Math.max(ally.healthLostPctThisCombat, (ally.combatStartHealth - (ally.health - dmg)) / ally.maxHealth));
    return { dmg, lines };
  }

  const resolve = kit.passives.find((p) => p.id === "champions_resolve" && ally.level >= p.level);
  const projected = ally.health - dmg;
  if (resolve && !ally.passiveOnceFlags.champions_resolve && projected > 0 && projected < ally.maxHealth * resolve.floorPct) {
    ally.passiveOnceFlags.champions_resolve = true;
    dmg = Math.max(0, ally.health - Math.ceil(ally.maxHealth * resolve.floorPct));
    lines.push(`${ally.name} refuses to go down that easily — Champion's Resolve holds the line.`);
  }

  ally.healthLostPctThisCombat = Math.min(1, Math.max(ally.healthLostPctThisCombat, (ally.combatStartHealth - (ally.health - dmg)) / ally.maxHealth));
  return { dmg, lines };
}

// Legion's Memory (6pc ascended set bonus) and Brothers in Arms (Trinket
// I) both react to a DIFFERENT ally crossing the 30% Health threshold —
// checked from combat.js's resolveEnemyAttackOnAlly BEFORE the target's
// own mitigation (applyCompanionDamageTaken above), since Legion's
// Memory redirects part of the incoming hit rather than just buffing
// Hadrian afterward. Both can fire independently on the same hit — the
// source record never states they're exclusive. No-ops if Hadrian isn't
// in the party, isn't the one being hit, or the target isn't actually
// about to cross that threshold.
function maybeHadrianAllyProtection(state, targetAlly, dmg) {
  const hadrian = aliveAllies(state).find((a) => a.defId === "hadrian" && a !== targetAlly);
  if (!hadrian) return { dmg, lines: [] };
  ensureCompanionFields(hadrian);
  if ((targetAlly.health - dmg) / targetAlly.maxHealth >= 0.3) return { dmg, lines: [] };
  const lines = [];
  let remaining = dmg;

  if (hasAscendedRegalia(hadrian) && !hadrian.passiveOnceFlags.legions_memory) {
    hadrian.passiveOnceFlags.legions_memory = true;
    // "+15% damage reduction for 2 turns" for the protected ally has no
    // generic buff-duration hook for a non-kit-bearing ally (Kessa) —
    // applied here as a flat 15% discount on this one hit instead (see
    // file header). Hadrian's own share is a real 2-turn window, since
    // he already has the fields for it.
    remaining = Math.round(remaining * 0.85);
    const redirected = Math.round(remaining * 0.5);
    remaining -= redirected;
    hadrian.health = Math.max(0, hadrian.health - redirected);
    hadrian.dmgReductionPct = Math.max(hadrian.dmgReductionPct || 0, 0.15);
    hadrian.dmgReductionTurnsLeft = Math.max(hadrian.dmgReductionTurnsLeft || 0, 2);
    lines.push(`${hadrian.name} steps into it before it fully lands — "Not her. Me." — taking ${redirected} of the blow himself.`);
  }

  if (hadrian.equipment.trinkets.includes("The Roll of the Ferratum") && !hadrian.passiveOnceFlags.brothers_in_arms) {
    hadrian.passiveOnceFlags.brothers_in_arms = true;
    hadrian.reactiveDefBonus = (hadrian.reactiveDefBonus || 0) + 4;
    hadrian.reactiveAtkBonus = (hadrian.reactiveAtkBonus || 0) + 2;
    hadrian.reactiveBuffTurnsLeft = Math.max(hadrian.reactiveBuffTurnsLeft || 0, 2);
    lines.push(`${hadrian.name}'s grip tightens on his maul. "Not while I'm standing."`);
  }

  return { dmg: remaining, lines };
}


// combat.js's resolveEnemyAttackOnAlly calls this right after applying
// damage — Last Bastion's automatic retaliation against whichever enemy
// just struck him, boosted by Veteran of a Hundred Battles' scaling
// retaliation-damage bonus. Step 1f-iii §4: eligibility (is this ally
// even kit-bearing, with Last Bastion's own buff still active) and
// target resolution (which enemy slot actually attacked it) stay here,
// outside the pipeline — the same shape every other ally orchestrator's
// own target/eligibility resolution already has (resolveCompanionAction's
// AI tree, pickHadrianTarget, ...) — then resolveCompanionRetaliation
// (pipeline.js) runs the actual counter-strike through steps 2-5, target
// fixed to the attacker.
function maybeCompanionRetaliate(state, ally, creatureThatAttacked) {
  const def = ALLY_DEFS[ally.defId];
  if (!def || !def.abilityKit || ally.retaliateTurnsLeft <= 0) return [];
  // Warding's Retaliating Ward (23 Dec) can end the fight via reflected
  // damage (reflectDamageToAttacker -> resolveEnemyDotTick -> a real
  // applyAndReact kill) BEFORE this runs, inside the SAME enemy-attacks-
  // ally resolution this is called from (pipeline.js) -- the same
  // "state.combat can go null mid-resolution" case that function's own
  // later outcome.died guard already documents, just reachable earlier
  // now. Mirror that guard here rather than at every call site.
  if (!state.combat) return [];
  const idx = state.combat.enemies.findIndex((e) => e.creatureObj === creatureThatAttacked);
  if (idx === -1 || !state.combat.enemies[idx].alive) return [];
  return resolveCompanionRetaliation(state, ally, def.abilityKit, idx);
}
