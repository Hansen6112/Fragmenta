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
// Cover isn't marked here (step 3: nothing is covered yet).
function combatFormationLines(state) {
  const combat = state.combat;
  const lines = ["== Formation =="];
  const playerLabels = {};
  if (combat.player.position) playerLabels[combat.player.position] = "You";
  (state.party || []).forEach((a) => {
    if (a.alive && a.position) playerLabels[a.position] = a.name;
  });
  lines.push("Your side:");
  lines.push(...formationGridLines(playerLabels).map((l) => "  " + l));
  const enemyLabels = {};
  combat.enemies.forEach((e, i) => {
    if (!e.alive || !e.position) return;
    enemyLabels[e.position] = i === combat.activeIndex ? `${e.creatureObj.name}*` : e.creatureObj.name;
  });
  lines.push("Enemy side:");
  lines.push(...formationGridLines(enemyLabels).map((l) => "  " + l));
  if (aliveEnemies(state).length > 1) lines.push("(* = current target)");
  return lines;
}
