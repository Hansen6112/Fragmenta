/*
 * FRAGMENTA — Enemy status system, spec v0.2 (approved by Tyler, 22 Dec)
 * The real status bag for enemies — PER_ENEMY_FIELDS.statuses (combat.js)
 * — replacing the scattered one-off fields (burn, bleed, chill,
 * enemyStunCharges, disarmed/enemyAtkPenalty, corroded/enemyDefPenalty,
 * hamstringApplied) with one table-driven mechanism shared with the
 * party/ally side's own STATUS_EFFECTS (js/data/enemyabilities.js).
 *
 * Step 1 (this file's first commit): the bag, applyEnemyStatus, ticking,
 * queries and display. Nothing populates the bag yet, so every existing
 * fight is unaffected — the old fields above still do all the real work
 * until step 2 (byte-identical migration of the first four) and step 3
 * (the live Disarm/Corrode/Hamstring conversion to timed statuses).
 *
 * Entry shape, per enemy, per status id: { turnsLeft, stacks, appliedBy,
 * source, dotPerTurn, appliedThisTurn }. appliedBy is "player", an ally's
 * own id, or a summon's id -- the "your statuses" rules contract. source
 * is a human-readable string for display/logging (e.g. "Rooted by your
 * traps"). dotPerTurn is a DoT's flat per-stack damage, set by whichever
 * ability/rider/item applied it -- table's own dot.pctMaxHp is party-only
 * (see tickEnemyStatusBag below), never read for an enemy.
 */

function enemyStatusBag(slot) {
  if (!slot.statuses) slot.statuses = {};
  return slot.statuses;
}

function enemyHasStatus(slot, statusId) {
  const bag = slot && slot.statuses;
  return !!(bag && bag[statusId]);
}

function enemyStatusOwnedBy(slot, statusId, who) {
  const bag = slot && slot.statuses;
  const entry = bag && bag[statusId];
  return !!entry && entry.appliedBy === who;
}

// Same shape as playerStatusStatTotal/playerStatusStatPctTotal (combat.js)
// -- every effectiveEnemy* function below sums this in alongside whatever
// raw per-slot penalty field it already read (enemyAtkPenalty/
// enemyDefPenalty stay alive for Unsettling/synergy.js's own unrelated,
// still-permanent writes; this is the NEW table-driven half of the total).
// Bug fix (2 Jan 2027), Bug 47: this used to take a `pct` flag and skip
// the `* entry.stacks` multiply for a percentage debuff -- byte-identical
// for every OTHER pct debuff in STATUS_EFFECTS (every one of them is
// stackable: false, so entry.stacks is always 1 anyway), but Relentless
// Tracking (relentless_tracking_r1/_r2, enemyabilities.js) is stackable
// up to 3 with a real defPct per stack -- the modifier entry's own
// comment (modifiers.js, "tree:scout:hunt_master:relentless_tracking")
// already assumed this multiplied by stacks; it never did, so only the
// FIRST of up to 3 stacks ever lowered Defense. Both branches now do the
// identical multiply, so the flag -- and the distinction it drew -- is
// gone; enemyStatusFlatStatTotal/enemyStatusPctStatTotal stay as two
// named callers (statKey's own "agi" vs "agiPct" convention already
// tells them apart) rather than being collapsed into one.
function enemyStatusStatTotalImpl(slot, statKey) {
  const bag = slot && slot.statuses;
  let total = 0;
  if (!bag) return total;
  for (const [id, entry] of Object.entries(bag)) {
    const def = getStatusEffect(id);
    if (!def || !def.debuff) continue;
    const val = def.debuff[statKey];
    if (typeof val !== "number") continue;
    total += val * (entry.stacks || 1);
  }
  return total;
}
function enemyStatusFlatStatTotal(slot, statKey) {
  return enemyStatusStatTotalImpl(slot, statKey);
}
function enemyStatusPctStatTotal(slot, statKey) {
  return enemyStatusStatTotalImpl(slot, statKey);
}

// §1.3: the one function every enemy-side status application goes
// through, in order -- immunity, boss control resistance, refresh-vs-
// stack-vs-escalate, then the write. No new one-off fields: moving/
// copying a status onto an enemy (Bitter Cure, Pandemic, ...) calls this
// same function with the mover as appliedBy.
function applyEnemyStatus(slot, statusId, opts) {
  opts = opts || {};
  const creature = slot.creatureObj;
  // 1. Immunity -- same holder.statusImmune array frostOnHit already
  // checks for Chilled; an immune creature never gets an entry at all.
  if (isStatusImmune(creature, statusId)) return { applied: false, reason: "immune" };
  const requestedDef = getStatusEffect(statusId);
  if (!requestedDef) return { applied: false, reason: "unknownStatus" };
  const bag = enemyStatusBag(slot);
  const existing = bag[statusId];
  // 3/4. Already present? Refresh (stat debuffs/control) or stack (DoTs
  // flagged stackable) up to maxStacks -- never both. Escalation (Chilled
  // -> Frozen, Drowsy -> Asleep, Blight Seed -> Blight) takes priority
  // over a plain refresh/stack, same precedence the party side's own
  // escalatedStatusOnReapply already uses.
  let landingId = statusId;
  let landingDef = requestedDef;
  let escalated = false;
  if (existing && requestedDef.escalatesTo) {
    if (!requestedDef.stackable) {
      escalated = true;
    } else if (requestedDef.escalatesAt && (existing.stacks || 0) + 1 >= requestedDef.escalatesAt) {
      escalated = true;
    }
    if (escalated) {
      landingId = requestedDef.escalatesTo;
      landingDef = getStatusEffect(landingId) || requestedDef;
    }
  }
  // 2. Boss control resistance -- caps duration and substitutes the id
  // (Asleep -> Drowsy) for whichever id is actually about to be WRITTEN,
  // i.e. the escalation target above if there is one, not necessarily
  // what the caller named -- a boss reapplying Drowsy into Asleep must
  // still land as (capped) Drowsy, not slip past the cap via escalation.
  const finalId = controlResistStatusId(creature, landingId);
  const finalDef = finalId === landingId ? landingDef : (getStatusEffect(finalId) || landingDef);
  const requestedTurns = opts.turns != null ? opts.turns : (finalDef.turns != null ? finalDef.turns : 2);
  const turns = controlResistStatusTurns(creature, requestedTurns, finalId);
  if (escalated && finalId !== statusId) delete bag[statusId];
  const finalExisting = bag[finalId];
  let stacks = 1;
  if (finalDef.stackable) {
    const nextStacks = (finalExisting ? finalExisting.stacks : 0) + (escalated ? 0 : 1);
    // Plague Doctor's Festering (24 Dec): "Venom stacks to 4/5 instead
    // of 3" -- a per-CASTER cap raise, not a change to Venom's own
    // static table entry (which every other source of Venom still
    // reads unmodified). opts.maxStacksOverride, when the caller
    // passes one, replaces the table's own finalDef.maxStacks just for
    // this application.
    const cap = opts.maxStacksOverride != null ? opts.maxStacksOverride : (finalDef.maxStacks || 1);
    stacks = Math.min(cap, opts.stacks != null ? opts.stacks : Math.max(1, nextStacks));
  }
  const turnsLeft = finalExisting && !escalated ? Math.max(finalExisting.turnsLeft, turns) : turns;
  bag[finalId] = {
    turnsLeft,
    stacks,
    appliedBy: opts.appliedBy,
    source: opts.source,
    dotPerTurn: opts.dotPerTurn,
    // §1.4 first-turn rule: a status applied during this enemy's own turn
    // isn't counted down at the end of that same turn -- consumed (and
    // cleared) by the next tickEnemyStatusBag call for this slot.
    appliedThisTurn: true,
  };
  return { applied: true, statusId: finalId, escalated, stacks };
}

// Tier 2 item 1 (23 Dec): shared status/enemy-state primitives -- move a
// status between combatants and copy a status, both landing via
// applyEnemyStatus with the mover as appliedBy (Bitter Cure moves a
// friendly's own status onto an enemy; Pandemic copies one enemy's own
// statuses onto every other enemy) -- exactly what this file's own
// header comment above already anticipated ("moving/copying a status
// onto an enemy... calls this same function with the mover as
// appliedBy"). Generic across player/ally/enemy sources: reads whichever
// bag the source actually keeps its statuses in (combat.player.
// playerStatuses for the player, ally.statuses/slot.statuses for an ally
// or enemy -- the same {turnsLeft, stacks} shape all three already
// share), normalizing a %maxHp dot (the player/ally side's own shape)
// into the flat dotPerTurn the enemy side's bag requires (this file's
// own header comment: "flat amount set by whichever ability/rider/item
// applied it" -- never %maxHp for an enemy), computed off the SOURCE's
// own maxHealth at the moment of the transfer (how much damage this
// status was actually dealing where it came from, not the mover's own
// Health).
function readTransferableStatus(holder, role, statusId) {
  const bag = role === "player" ? (holder.combat && holder.combat.player.playerStatuses) : holder.statuses;
  const entry = bag && bag[statusId];
  if (!entry) return null;
  const stacks = entry.stacks || 1;
  const dotPerTurn = entry.dot && entry.dot.pctMaxHp
    ? Math.max(1, Math.round(holder.maxHealth * entry.dot.pctMaxHp * stacks))
    : entry.dotPerTurn;
  return { turnsLeft: entry.turnsLeft, stacks, dotPerTurn };
}
function deleteTransferableStatus(holder, role, statusId) {
  const bag = role === "player" ? (holder.combat && holder.combat.player.playerStatuses) : holder.statuses;
  if (bag) delete bag[statusId];
}
// Bitter Cure's own shape: takes statusId off a friendly (or another
// enemy) and lands it on destSlot via applyEnemyStatus, appliedBy the
// mover. A no-op (applied: false) if the source doesn't actually carry
// that status.
function moveStatusOntoEnemy(source, sourceRole, statusId, destSlot, appliedBy, sourceLabel) {
  const info = readTransferableStatus(source, sourceRole, statusId);
  if (!info) return { applied: false, reason: "noStatus" };
  deleteTransferableStatus(source, sourceRole, statusId);
  return applyEnemyStatus(destSlot, statusId, { turns: info.turnsLeft, stacks: info.stacks, dotPerTurn: info.dotPerTurn, appliedBy, source: sourceLabel });
}
// Pandemic's own shape: same landing, the source entry is left in place.
// durationScale (its own 50%/75%-of-remaining-duration clause) scales
// turnsLeft, floored at 1 round -- omit it to copy the full remaining
// duration unchanged.
function copyStatusOntoEnemy(source, sourceRole, statusId, destSlot, appliedBy, sourceLabel, durationScale) {
  const info = readTransferableStatus(source, sourceRole, statusId);
  if (!info) return { applied: false, reason: "noStatus" };
  const turns = durationScale != null ? Math.max(1, Math.round(info.turnsLeft * durationScale)) : info.turnsLeft;
  return applyEnemyStatus(destSlot, statusId, { turns, stacks: info.stacks, dotPerTurn: info.dotPerTurn, appliedBy, source: sourceLabel });
}
// Harvest/Red River (consume Bleed stacks for a heal/nuke) and Death's
// Kiss (consume Venom for "all its remaining damage at once") all clear
// a stacking status off an enemy entirely and need a number out of it --
// stacks for the first two, stacks*dotPerTurn*turnsLeft (every remaining
// tick's worth of damage) for Death's Kiss -- so this returns all three
// raw numbers rather than guessing which one a given ability wants.
function consumeEnemyStatusStacks(slot, statusId) {
  const bag = slot && slot.statuses;
  const entry = bag && bag[statusId];
  if (!entry) return { consumed: 0, dotPerTurn: 0, turnsLeft: 0 };
  const consumed = entry.stacks || 1;
  const dotPerTurn = entry.dotPerTurn || 0;
  const turnsLeft = entry.turnsLeft || 0;
  delete bag[statusId];
  return { consumed, dotPerTurn, turnsLeft };
}

// Statuses whose "duration" is really a lose-next-action charge count,
// consumed one at a time by an actual action attempt (today's
// enemyStunCharges, migrating in step 2) rather than by round-based
// ticking -- turnsLeft is a safety-net expiry only, never decremented
// here. Flagged on the table entry itself (consumedByAction: true) so a
// future status can opt into the same semantics with no engine change.
function enemyStatusTicksByAction(def) {
  return !!(def && def.consumedByAction);
}

// Per-status DoT tick formula/flavor, for the two migrating in step 2 --
// kept under their OWN existing formula names (tickBurnEnemy/
// tickBleedEnemy) so every registry hook keyed on those names (Ashward's
// own 0.75x) keeps working unchanged. Anything else (a future tree DoT)
// falls through to the generic tickStatusEnemy formula below, the same
// one-formula-per-side convention resolvePlayerDotTick/resolveAllyDotTick
// already use.
const ENEMY_DOT_TICK_SPEC = {
  burning: { formula: "tickBurnEnemy", flavorLine: (creature, edmg) => `The flames still burn ${withThe(creature.name, false)} for ${edmg} damage.` },
  bleed: { formula: "tickBleedEnemy", flavorLine: (creature, edmg) => `${withThe(creature.name, true)} is still bleeding for ${edmg} damage.` },
};
function enemyDotTickSpec(statusId, label) {
  return ENEMY_DOT_TICK_SPEC[statusId] || {
    formula: "tickStatusEnemy",
    flavorLine: (creature, edmg) => `${label} saps ${withThe(creature.name, false)} for ${edmg} damage.`,
  };
}

// Step 2 migration: the two legacy ticks (burn/bleed) never pushed a line
// of their own on natural expiry (today's code just nulls the field,
// silently); Chilled/Frozen's own thaw lines are specific wording
// (frostOnHit's own sibling, same file) this must keep verbatim. Anything
// NOT in this map (no real content yet) falls through to a generic line
// below -- a null entry here means "stay silent," not "no override."
const ENEMY_STATUS_EXPIRY_LINE = {
  burning: () => null,
  bleed: () => null,
  chilled: (name) => `${withThe(name, true)} shakes off the cold.`,
  frozen: (name) => `${withThe(name, true)} thaws out.`,
};

// §1.4: ticks every bag entry for one enemy by one (round-based) turn --
// called from the same per-round point combat.js's own burn/bleed/chill
// loop already ran at, so existing fights don't move.
//
// The old inline code's two DoT blocks were NOT symmetric: a Burning kill
// had its own `if (burnResult.killed) continue;` that skipped bleed,
// chill AND the caller's own tickEnemyPassives/hp<=0 dispatch for that
// enemy entirely; a Bleed kill had no such continue -- it only left the
// chill block's own `e.alive &&` guard to skip chill, while
// tickEnemyPassives and the harmless-by-then `if (e.hp<=0 && e.alive)`
// dispatch still ran normally. This function originally preserved that
// exact asymmetry via the `killed` flag below (true only when "burning"
// finished the enemy off, the caller's old cue to `continue` past
// tickEnemyPassives). Bug fix (31 Dec 2026), Bug 27: the caller
// (combat.js) no longer treats `killed` specially -- tickEnemyPassives
// now runs for a burn kill the same way it always did for a bleed kill
// (resolveKill, pipeline.js's applyAndReactTickOnEnemy, already finishes
// the kill identically for either DOT the instant it happens, so the
// enemy is equally dead either way by the time this returns; the only
// thing that asymmetry ever changed was whether an ability-cooldown/
// self-buff tick ran on an enemy that will never act again). `killed`
// still distinguishes "burning specifically" from any other kill, kept
// here as plain information in case a future caller needs it, but
// nothing reads it today.
function tickEnemyStatusBag(state, enemySlot, index, playerTargetIndex) {
  const lines = [];
  const bag = enemySlot.statuses;
  if (!bag) return { lines, comboEnded: false, killed: false };
  // Fixed order for the legacy ids (burning, then bleed, then chilled/
  // frozen) so step 2's migration ticks them in EXACTLY today's hardcoded
  // sequence regardless of which was applied first -- everything else
  // (no real content yet) follows in whatever order Object.entries gives.
  const ids = Object.keys(bag);
  const legacyOrder = ["burning", "bleed", "chilled", "frozen", "stunned"];
  ids.sort((a, b) => {
    const ia = legacyOrder.indexOf(a), ib = legacyOrder.indexOf(b);
    if (ia === -1 && ib === -1) return 0;
    if (ia === -1) return 1;
    if (ib === -1) return -1;
    return ia - ib;
  });
  let burnKilled = false;
  for (const id of ids) {
    if (!enemySlot.alive) break;
    const entry = bag[id];
    if (!entry) continue;
    const def = getStatusEffect(id);
    if (entry.dotPerTurn > 0) {
      const spec = enemyDotTickSpec(id, (def && def.name) || id);
      const result = resolveEnemyDotTick(state, enemySlot, index, spec.formula, spec.flavorLine, playerTargetIndex, entry.dotPerTurn, id);
      lines.push(...result.lines);
      if (result.comboEnded) return { lines, comboEnded: true, killed: id === "burning" && !!result.killed };
      if (result.killed) {
        delete bag[id];
        if (id === "burning") burnKilled = true;
        break;
      }
    }
    if (enemyStatusTicksByAction(def)) continue; // charge-consumed, not round-ticked
    if (entry.appliedThisTurn) {
      entry.appliedThisTurn = false;
      continue;
    }
    entry.turnsLeft -= 1;
    if (entry.turnsLeft <= 0) {
      const override = Object.prototype.hasOwnProperty.call(ENEMY_STATUS_EXPIRY_LINE, id) ? ENEMY_STATUS_EXPIRY_LINE[id] : null;
      if (override) {
        const line = override(enemySlot.creatureObj.name);
        if (line) lines.push(line);
      } else if (def && def.name) {
        lines.push(`${withThe(enemySlot.creatureObj.name, true)}'s ${def.name} fades.`);
      }
      delete bag[id];
    }
  }
  return { lines, comboEnded: false, killed: burnKilled };
}

// Enemy status system spec v0.2 step 2: enemyStunCharges's own
// consumption side -- resolveEnemyAttackOnPlayer/resolveBossTurn each
// used to check `(stunSlot.enemyStunCharges||0) > 0` then decrement by
// one; this is the same "one charge, one skipped action" shape, reading
// the stunned status's own stacks count as the charge counter instead.
function consumeEnemyStunCharge(slot) {
  const entry = slot && slot.statuses && slot.statuses.stunned;
  if (!entry || (entry.stacks || 0) <= 0) return false;
  entry.stacks -= 1;
  if (entry.stacks <= 0) delete slot.statuses.stunned;
  return true;
}
// Bug fix (2 Jan 2027), Bug 58: Toxins' own Drowsy -> Asleep escalation
// (applyEnemyStatus, above) already landed correctly, but nothing ever
// read the "asleep" status once it did -- its own debuff:{} is empty,
// so the enemy actually came out AHEAD (Drowsy's spd/acc penalty simply
// vanished) the moment a second Sleeping Draught escalated it. Per
// Tyler's own call (no doc text in this repo giving the exact numbers):
// Asleep now skips the enemy's entire next action, same one-charge
// shape consumeEnemyStunCharge already uses for Stunned -- not stacked
// (asleep.stackable is false, always exactly 1 stack), so this is the
// simpler non-decrementing half of that same contract. Getting hit
// does NOT wake it early (no call to this from anywhere a hit lands) --
// Asleep's own 1-round duration is what already bounds it; a second
// call after the first skip finds nothing left to consume (consumedByAction
// skips the normal turn-based decay entirely, enemyStatusTicksByAction,
// so this is the ONLY thing that ever removes it).
function consumeEnemySleepCharge(slot) {
  const entry = slot && slot.statuses && slot.statuses.asleep;
  if (!entry) return false;
  delete slot.statuses.asleep;
  // Bug fix (2 Jan 2027), Bug 106: this enemy's turn is always resolved
  // before the player's next attack, so by the time that attack can
  // land, the "asleep" status this same line just deleted is already
  // gone and critMultiplier/peekPlayerCritChance's own asleep check
  // (combat.js) never sees it -- the guaranteed crit never actually
  // has a turn where it's both still asleep AND being hit. A separate
  // one-shot marker survives the turn-skip and is read by those same
  // two functions; critMultiplier clears it once it's actually used.
  slot.sureCritPending = true;
  return true;
}

// §1.6/1.7: effective-stat routing and display -- every combat read of an
// enemy's own Attack/Agility/Speed/Accuracy/Defense should go through the
// effectiveEnemy* functions (combat.js), which sum this bag's own debuff
// contribution alongside whatever raw penalty field each already reads.
function enemyStatusDisplayLine(slot) {
  const bag = slot && slot.statuses;
  if (!bag) return "";
  const parts = [];
  for (const [id, entry] of Object.entries(bag)) {
    const def = getStatusEffect(id);
    const label = (def && def.name) || id;
    const stackSuffix = entry.stacks > 1 ? ` \u00d7${entry.stacks}` : "";
    parts.push(`${label}${stackSuffix} ${entry.turnsLeft}`);
  }
  return parts.length ? ` [${parts.join(", ")}]` : "";
}
