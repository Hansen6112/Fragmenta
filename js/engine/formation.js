/*
 * FRAGMENTA — Formation
 * Formation/Ambush spec v0.1 (18 Dec, Tyler-approved), Part 4 step 1:
 * the position data model and starting placement only. No combatant
 * reads a position for any mechanical effect yet (cover, the back-row
 * melee penalty, and the targeting factors all arrive in step 3) — this
 * step just gives every combatant a `position` and a way to see/set it.
 *
 * Six positions per side, a front row and a back row of three columns
 * each (F1–F3, B1–B2–B3 — a column pairs Fn with Bn).
 */

const FORMATION_POSITIONS = ["F1", "F2", "F3", "B1", "B2", "B3"];
// Column lookup (Fn pairs with Bn) — not read by step 1 itself, but
// laid down now since step 3 (cover: "a living unit in front, same
// column") and step 6's `column` target shape both need it.
const FORMATION_COLUMN = { F1: 1, F2: 2, F3: 3, B1: 1, B2: 2, B3: 3 };

// Step 2: the real `delivery` concept (melee/ranged/spell) the game's
// own outgoing-reaction rules key on ("ranged and spell attacks never
// trigger melee reactions" -- Riposte/Spiked Plating/Crystal Hide-
// style effects, §1.2, engine/combat.js's/pipeline.js's own melee-
// reaction dispatch sites). Supersedes step 1's own placement-only
// stand-in -- placementGroupForPlayer/placementGroupForAlly below now
// just map a real delivery onto "front"/"back."
const DELIVERIES = ["melee", "ranged", "spell"];

// The player's own basic attack ("fight"). A bow mainhand would answer
// "ranged" -- no item in ITEM_DEFS carries a real weaponCategory yet
// (js/data/equipment.js's own TWO_HANDED_WEAPON_CATEGORIES comment, the
// Codex's reviewed data isn't loaded), so that branch can't fire for
// anyone today; left in as the actual rule, not a guess at one, same
// as step 1's own equivalent reasoning.
function playerBasicAttackDelivery(state) {
  if (state.flags.isMage && state.primaryElement) return "spell";
  const mainhandDef = getItemDef(state.equipment.mainhand);
  if (mainhandDef && mainhandDef.weaponCategory === "bow") return "ranged";
  return "melee";
}
// An ally's own basic attack. Neither current ally (Kessa, Hadrian) has
// a ranged or spell kit -- always melee today.
function allyBasicAttackDelivery(ally) {
  return "melee";
}
// An enemy's own basic attack. Reads an optional `creature.delivery`
// (the Codex-confirmed candidate CSV, tools/generate_enemy_delivery_candidates.js
// -- generated, not loaded yet), falling back to melee for every
// creature that doesn't have one, which today is every creature.
function enemyBasicAttackDelivery(creature) {
  return creature.delivery || "melee";
}

// Step 1 placement-only classification: "front" (melee) or "back"
// (ranged/spell), used ONLY to pick a sensible default position.
function placementGroupForPlayer(state) {
  return playerBasicAttackDelivery(state) === "melee" ? "front" : "back";
}
function placementGroupForAlly(ally) {
  return allyBasicAttackDelivery(ally) === "melee" ? "front" : "back";
}

// Builds the default/auto-fill positions for the player + living allies
// — pure function of state, safe to call outside combat too (for the
// `formation` command's out-of-combat preview). Explicit preferences
// set by the `formation` command (state.formation: key -> position,
// key is "player" or an ally's defId) are honored first; whoever has no
// (valid, still-free) preference is auto-placed by §1.3's rule: melee to
// the front, ranged/spell to the back, player at column 2 of their row,
// overflow to the other row once a row is full.
//
// A duplicate or stale preference (two units wanting the same freed-up
// slot) isn't an error — first claim wins, in the fixed unit order
// below (player, then party order), and whoever loses just falls
// through to auto-fill like they'd set no preference at all.
function defaultPlayerSideFormation(state) {
  const livingAllies = (state.party || []).filter((a) => a.alive);
  const units = [
    { key: "player", group: placementGroupForPlayer(state) },
    ...livingAllies.map((a) => ({ key: a.defId, group: placementGroupForAlly(a) })),
  ];
  const pref = state.formation || {};
  const taken = new Set();
  const result = {};
  units.forEach((u) => {
    const want = pref[u.key];
    if (want && FORMATION_POSITIONS.includes(want) && !taken.has(want)) {
      result[u.key] = want;
      taken.add(want);
    }
  });
  // Column 2 first in both rows: that's what gives the player (always
  // processed first, and almost always with no explicit preference set)
  // column 2 of their own row by construction, with no special-casing
  // needed — and it's just as reasonable a fill order for companions,
  // which the spec never rules out.
  const FILL_ORDER = { front: ["F2", "F1", "F3", "B2", "B1", "B3"], back: ["B2", "B1", "B3", "F2", "F1", "F3"] };
  units.forEach((u) => {
    if (result[u.key]) return;
    const slot = FILL_ORDER[u.group].find((p) => !taken.has(p));
    if (slot) {
      result[u.key] = slot;
      taken.add(slot);
    }
    // Unplaced only if all 6 slots are already spoken for, which can't
    // happen today (player + MAX_PARTY_ALLIES=3 is at most 4 bodies).
  });
  return result;
}

// Applies defaultPlayerSideFormation's result onto the real per-fight
// objects: combat.player.position and each living ally's own
// `position` field. Called once, from startCombat, right after
// combat.player exists.
function assignPlayerSideFormationPositions(state) {
  const positions = defaultPlayerSideFormation(state);
  state.combat.player.position = positions.player || null;
  (state.party || []).forEach((a) => {
    a.position = a.alive ? positions[a.defId] || null : null;
  });
}

// Enemy-side default placement (§1.3, automatic): melee fills front
// first then back; ranged/spell fills back first then front. Step 1 has
// no real per-creature `delivery` yet (step 2 adds it, plus the Codex-
// confirmed candidate CSV), so every enemy is placed as melee for
// now — a provisional call, not a design decision, and one step 2
// supersedes outright rather than building on. Boss/tank/juggernaut
// tie-break (§1.3) is already answerable today from dangerClass/
// archetype, so it's applied even at this provisional stage.
function enemyPlacementPriority(enemySlot) {
  const c = enemySlot.creatureObj;
  if (c.dangerClass === "boss" || c.dangerClass === "world_boss") return 0;
  if (c.archetype === "tank" || c.archetype === "juggernaut") return 1;
  return 2;
}
function assignEnemyFormationPositions(enemies) {
  const order = ["F2", "F1", "F3", "B2", "B1", "B3"];
  const taken = new Set();
  const sorted = enemies
    .map((e, i) => ({ e, i }))
    .sort((a, b) => enemyPlacementPriority(a.e) - enemyPlacementPriority(b.e) || a.i - b.i);
  sorted.forEach(({ e }) => {
    const slot = order.find((p) => !taken.has(p));
    e.position = slot || null;
    if (slot) taken.add(slot);
  });
}

// Step 3 (18 Dec), §1.4/§1.5: cover and the back-row melee penalty share
// ONE underlying condition -- "a living, non-Fading unit of the SAME
// side stands in front of this position, same column" -- whether that
// position is a DEFENDER (cover applies) or an ATTACKER (the back-row
// melee penalty applies). `side` is "player" (the player's own side —
// player + allies) or "enemy".
const COVER_INCOMING_MITIGATION = 0.30;
const COVER_ACCURACY_BONUS = 10;
const BACK_ROW_MELEE_PENALTY = 0.30;
function frontPositionForColumn(col) {
  return "F" + col;
}
// Every position currently held by a LIVING, non-Fading unit on the
// player's own side (player + allies) -- a Fading ally never provides
// cover (§1.4's own words), so it's excluded here, not at each call
// site.
function playerSideLivingPositions(state) {
  const positions = new Set();
  if (state.combat.player.position) positions.add(state.combat.player.position);
  (state.party || []).forEach((a) => {
    if (a.alive && !a.fading && a.position) positions.add(a.position);
  });
  return positions;
}
function enemySideLivingPositions(state) {
  const positions = new Set();
  state.combat.enemies.forEach((e) => {
    if (e.alive && e.position) positions.add(e.position);
  });
  return positions;
}
function sideLivingPositions(state, side) {
  return side === "enemy" ? enemySideLivingPositions(state) : playerSideLivingPositions(state);
}
// True for a BACK-row position whose own front (same column, same side)
// is occupied by a living, non-Fading unit. Positionless (null, e.g. no
// formation assigned yet) or front-row positions are never "covered" —
// used both for a back-row DEFENDER's own cover and a back-row
// ATTACKER's own melee penalty, the same condition either way.
function isBackRowCovered(side, position, state) {
  if (!position || position[0] !== "B") return false;
  const front = frontPositionForColumn(FORMATION_COLUMN[position]);
  return sideLivingPositions(state, side).has(front);
}
// §1.4: the cover incoming-mitigation ratio for a hit of `delivery`
// landing on a defender at `position`/`side` -- 0 (no change) unless the
// attack is melee AND the defender is covered. Folded into the SAME
// capped incoming-mitigation bucket every other calculateDamage.incoming
// entry shares, via calculateIncomingDamage's existing `extraMitigation`
// parameter -- see combat.js's enemyIncomingDamage (creature.dmgReduction)
// for the identical, pre-existing pattern this reuses rather than
// inventing a second mechanism.
function coverIncomingMitigation(delivery, side, position, state) {
  return delivery === "melee" && isBackRowCovered(side, position, state) ? COVER_INCOMING_MITIGATION : 0;
}
// §1.4: "a covered unit's own attacks get +10 Accuracy" -- no delivery
// gate on the attack ITSELF (unlike the mitigation above, which only
// ever answers a melee attack landing ON the covered unit); this is a
// flat bonus the covered unit's own attacker-side to-hit roll gets,
// whatever delivery that attack uses.
function coverAccuracyBonus(side, position, state) {
  return isBackRowCovered(side, position, state) ? COVER_ACCURACY_BONUS : 0;
}
// §1.5: a melee attack FROM a back-row position whose own front (same
// column) is occupied deals -30% damage. Returns the outgoing
// multiplier to apply (1 = no change).
function backRowMeleeOutgoingMultiplier(delivery, side, position, state) {
  return delivery === "melee" && isBackRowCovered(side, position, state) ? (1 - BACK_ROW_MELEE_PENALTY) : 1;
}

// §1.6: targeting weight factor table. Each enemy attack's own resolved
// delivery (melee/ranged/spell) picks a row; the defending candidate's
// own row/cover status (front, back uncovered, back covered) picks a
// column. Ranged favors the back row regardless of cover (spec: "ranged/
// spell attacks against [a covered unit] get no reduction" -- for
// ranged, no reduction in TARGETING weight either, back is back); spell
// is neutral across all three; melee favors an uncovered target and
// halves its interest in a covered one.
const ENEMY_TARGET_POSITION_FACTORS = {
  melee: { front: 1.0, backUncovered: 1.0, backCovered: 0.5 },
  ranged: { front: 1.0, backUncovered: 1.5, backCovered: 1.5 },
  spell: { front: 1.0, backUncovered: 1.0, backCovered: 1.0 },
};
function targetPositionFactor(delivery, side, position, state) {
  const table = ENEMY_TARGET_POSITION_FACTORS[delivery] || ENEMY_TARGET_POSITION_FACTORS.melee;
  if (!position || position[0] === "F") return table.front;
  return isBackRowCovered(side, position, state) ? table.backCovered : table.backUncovered;
}

// An enemy's resolved delivery for ONE attack attempt: an ability's own
// declared delivery (abilityCtx.delivery, Codex-confirmed per-ability
// data, none loaded yet) first, else the creature's own `delivery`
// (step 2's candidate CSV, not loaded yet either), else melee — same
// fallback order/reasoning as enemyBasicAttackDelivery, just also
// reachable for a named enemy ability.
function enemyAttackDelivery(creature, abilityCtx) {
  return (abilityCtx && abilityCtx.delivery) || creature.delivery || "melee";
}

// Renders a two-row grid from {position: label}, matching the spec's
// own example format exactly ("Front: Hadrian | You | Merc   Back: — |
// Kessa | —"). Used by the `formation` command for both the out-of-
// combat preview and (once in combat) the live per-side display.
function formationGridLines(labelByPosition) {
  const dash = "—";
  const front = ["F1", "F2", "F3"].map((p) => labelByPosition[p] || dash).join(" | ");
  const back = ["B1", "B2", "B3"].map((p) => labelByPosition[p] || dash).join(" | ");
  return [`Front: ${front}`, `Back:  ${back}`];
}

// Live in-combat grid for both sides — the enemy side's own current
// target is marked with "*", same idea as useTarget's "-> " marker.
// Step 3 (18 Dec), §1.8: a covered back-row unit is marked with "+"
// too (both marks can land on the same name, "*+").
function combatFormationLines(state) {
  const combat = state.combat;
  const lines = ["== Formation =="];
  const playerLabels = {};
  if (combat.player.position) playerLabels[combat.player.position] = `You${isBackRowCovered("player", combat.player.position, state) ? "+" : ""}`;
  (state.party || []).forEach((a) => {
    if (a.alive && a.position) playerLabels[a.position] = `${a.name}${isBackRowCovered("player", a.position, state) ? "+" : ""}`;
  });
  lines.push("Your side:");
  lines.push(...formationGridLines(playerLabels).map((l) => "  " + l));
  const enemyLabels = {};
  combat.enemies.forEach((e, i) => {
    if (!e.alive || !e.position) return;
    const covered = isBackRowCovered("enemy", e.position, state) ? "+" : "";
    enemyLabels[e.position] = `${e.creatureObj.name}${i === combat.activeIndex ? "*" : ""}${covered}`;
  });
  lines.push("Enemy side:");
  lines.push(...formationGridLines(enemyLabels).map((l) => "  " + l));
  const notes = [];
  if (aliveEnemies(state).length > 1) notes.push("* = current target");
  notes.push("+ = covered");
  lines.push(`(${notes.join(", ")})`);
  return lines;
}
