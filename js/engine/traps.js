/*
 * FRAGMENTA — Traps
 * Summons and traps spec v0.2 (22 Dec, Tyler-approved), Part 3 step 4:
 * the row marker, trigger, resolution, per-row limit (§2.1), and the
 * Tripwire start-of-fight rule (§2's own Tripwire subsection).
 *
 * Nothing here is live: no ability sets a trap yet (the Scout's Hunt
 * Master tree, Trapper fork, isn't built). Every function below is
 * exercised by tools/tests/summons_item4_traps_ledger.js with stub
 * trap opts, same "test everything with stub abilities" instruction
 * step 1-3 already followed.
 */

// §2.1: a trap is a marker on ONE ROW ("front"/"back") of the party's
// side, not a position -- state.combat.traps is a flat array (not one
// slot per row) so Killing Ground's "two traps per row" needs no
// separate shape, just a higher maxPerRow at set time.
function trapsInRow(state, row) {
  return (state.combat.traps || []).filter((t) => t.row === row);
}

// §2.1: "setting a trap on a full row fails without spending the
// cooldown" -- same created:false-on-failure shape as createSummon's
// own position check (step 1) and raiseCorpseAsSkeleton's own corpse
// check (step 3): no real ability exists yet to own the cooldown a
// failed set must not spend, so this only reports the failure.
// `opts.maxPerRow` defaults to 1 (Bear Trap); Killing Ground passes 2.
function setTrap(state, opts) {
  const row = opts.row;
  const maxPerRow = opts.maxPerRow || 1;
  if (trapsInRow(state, row).length >= maxPerRow) {
    return { created: false, lines: [`There's no room for another trap in your ${row} row.`] };
  }
  state.combat.traps = state.combat.traps || [];
  const trap = {
    owner: opts.ownerRole || "player",
    row,
    dmgPct: opts.dmgPct,
    damageType: opts.damageType || "piercing",
    status: opts.status || null,
    statusTurns: opts.statusTurns || 0,
  };
  state.combat.traps.push(trap);
  return { created: true, trap, lines: [`A trap is set in your ${row} row.`] };
}

// The row ("front"/"back") a position belongs to -- a position-less
// target (shouldn't happen once formation is assigned, but written
// defensively) never has a trap to trigger.
function rowOfPosition(position) {
  if (!position) return null;
  return position[0] === "F" ? "front" : "back";
}

// §2.1: a minimal enemy-status write -- "Rooted for 1 round," capped by
// the existing boss control-resistance filters (Ability-tree engine
// rules item 5, 18 Dec: controlResistStatusId/controlResistStatusTurns,
// built as "the hook point a future one checks before applying to any
// target," never called by anything until now since no enemy-status
// mechanism existed at all). Deliberately NOT wired into any per-round
// tick loop -- nothing reads an enemy status for ANY mechanical effect
// yet either (confirmed: no creature.statuses reference anywhere in
// js/ before this file), so a decay mechanism would be pure guesswork.
// Whichever future step gives an enemy status a real consumer should
// add the tick-down then, not here.
function applyStatusToEnemyCreature(creature, statusId, turns) {
  if (!statusId || !(turns > 0)) return;
  const resistedId = controlResistStatusId(creature, statusId);
  const resistedTurns = controlResistStatusTurns(creature, turns, resistedId);
  creature.statuses = creature.statuses || {};
  creature.statuses[resistedId] = { turnsLeft: resistedTurns };
}

// §2.1: "when it resolves... the trap deals its damage and applies its
// status to the attacker. The attack then continues as normal, unless
// the trap killed the attacker." "Damage: from the owner's Attack at
// the moment the trap triggers... Not a 'hit': it doesn't trigger the
// owner's on-hit effects (rules contract: like reflection)" -- so this
// deals damage DIRECTLY (mitigate + subtract hp), the same shape
// reflection-style effects elsewhere use, rather than going through
// calculateDamage/applyAndReact (which would dispatch onHitDealt hooks
// this trap must never fire). Returns { lines, killed } -- `killed`
// lets the two call sites (resolveEnemyAttackOnPlayer/OnAlly) know to
// stop before rolling a hit for an attacker that's already dead.
function triggerRowTrap(state, row, enemySlot) {
  if (!row) return { lines: [], killed: false };
  const trap = trapsInRow(state, row)[0];
  if (!trap) return { lines: [], killed: false };
  // Consumed on trigger regardless of outcome -- "lasts until
  // triggered" (§2.1's own lifetime row), not until it successfully
  // damages something.
  state.combat.traps.splice(state.combat.traps.indexOf(trap), 1);
  const ownerCombatant = trap.owner === "player" ? makePlayerCombatant(state) : null;
  const ownerAtk = stat(state, ownerCombatant, "atk");
  const creature = enemySlot.creatureObj;
  const rawDmg = Math.round(ownerAtk * (trap.dmgPct || 0));
  const dmg = Math.round(mitigate(rawDmg, creature.def || 0));
  enemySlot.hp -= dmg;
  const lines = [`A hidden trap springs on ${withThe(creature.name, false)} for ${dmg} damage!`];
  applyStatusToEnemyCreature(creature, trap.status, trap.statusTurns);
  let killed = false;
  if (enemySlot.hp <= 0 && enemySlot.alive) {
    lines.push(...resolveKill(state, creature));
    killed = true;
  }
  return { lines, killed };
}

// §2's own Tripwire subsection: "start every fight with a Bear Trap
// set... on your front row... unless the enemy ambushes the party."
// Gated on state.flags.hasTripwire -- a placeholder name for whatever
// field the real Trapper tree sets once built; always false/unset
// today, so this is a no-op in every live fight, same as every other
// not-yet-earned ability this engagement has stubbed (dodgeChance,
// noCorpse, the ambusher tag before its own confirmation). Called from
// startCombat right after state.combat.ambushState reaches its final
// value for this fight (combat.js), so "unless the enemy ambushes" can
// read it directly rather than guessing at timing.
const TRIPWIRE_BEAR_TRAP_OPTS = { row: "front", dmgPct: 1.2, damageType: "piercing", status: "rooted", statusTurns: 1 };
function maybeSetTripwireAtFightStart(state) {
  if (!state.flags.hasTripwire) return [];
  if (state.combat.ambushState === "enemy") return [];
  const result = setTrap(state, TRIPWIRE_BEAR_TRAP_OPTS);
  return result.created ? [`Tripwire snaps a trap into place before the fight even starts.`] : [];
}
