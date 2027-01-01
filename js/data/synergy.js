/*
 * FRAGMENTA — Elemental Synergy
 * Once a mage has both a primary and secondary element (level 15+),
 * casting one element's ability right after the OTHER known element's
 * ability triggers a synergy bonus on that cast — a reward for actively
 * alternating your two elements rather than spamming one.
 *
 * Ten thematically obvious pairs get a curated, named combo effect
 * (SYNERGY_COMBOS below). The other 18 of the 28 possible pairs fall back
 * to GENERIC_SYNERGY: a flat +25% to the ability's main damage roll and a
 * plain resonance line naming both elements.
 *
 * Resolution lives in engine/combat.js (useElementAbility): it tracks
 * state.combat.player.lastElementUsed, looks up the pair via getSynergy(), and
 * applies dmgMultiplier to the damage roll(s) plus extraEffect() for any
 * additional mechanical effect, before pushing the combo's message line.
 */

function pairKey(a, b) {
  return [a, b].sort().join("+");
}

const SYNERGY_COMBOS = {
  "fire+water": {
    name: "Steamveil",
    message: (target) => `Fire and water collide into a wall of scalding steam — ${target} can barely track you through it.`,
    dmgMultiplier: 1.15,
    extraEffect: (state) => {
      state.combat.player.evasionTurns = Math.max(state.combat.player.evasionTurns, 2);
    },
  },
  "air+fire": {
    name: "Wildfire",
    message: () => `The wind catches the flame and it roars up into a wildfire.`,
    dmgMultiplier: 1.1,
    extraEffect: (state) => {
      // Enemy status system spec v0.2 step 2: burning now lives in the
      // status bag -- same direct-write convention as fireOnHit (not
      // applyEnemyStatus), same exact amplify-or-create math as before.
      const burning = activeEnemySlot(state.combat).statuses.burning;
      if (burning) {
        burning.dotPerTurn = Math.round(burning.dotPerTurn * 1.5);
        burning.turnsLeft = Math.max(burning.turnsLeft, 2) + 1;
      } else {
        activeEnemySlot(state.combat).statuses.burning = { turnsLeft: 3, stacks: 1, dotPerTurn: Math.max(1, Math.round(state.magic / 5)), appliedBy: "player" };
      }
    },
  },
  "acid+fire": {
    name: "Corrosive Flame",
    message: (target) => `Flame and acid fuse — ${target} burns and dissolves at once.`,
    dmgMultiplier: 1.15,
    extraEffect: (state) => {
      if (!activeEnemySlot(state.combat).statuses.burning) activeEnemySlot(state.combat).statuses.burning = { turnsLeft: 2, stacks: 1, dotPerTurn: Math.max(1, Math.round(state.magic / 5)), appliedBy: "player" };
      activeEnemySlot(state.combat).enemyDefPenalty = (activeEnemySlot(state.combat).enemyDefPenalty || 0) + 3; // stacks even if Corrode's own lock is already spent
    },
  },
  "earth+fire": {
    name: "Magma Burst",
    message: () => `Molten rock sheathes you as it sheathes them — armor and injury from the same casting.`,
    dmgMultiplier: 1.1,
    extraEffect: (state) => {
      if (!activeEnemySlot(state.combat).statuses.burning) activeEnemySlot(state.combat).statuses.burning = { turnsLeft: 2, stacks: 1, dotPerTurn: Math.max(1, Math.round(state.magic / 5)), appliedBy: "player" };
      state.combat.player.defBuffTurns = Math.max(state.combat.player.defBuffTurns, 2);
      state.combat.player.defBuffAmount = Math.max(state.combat.player.defBuffAmount, Math.max(2, Math.round(state.magic / 4)));
    },
  },
  "lightning+water": {
    name: "Electrocute",
    message: (target) => `The water carries the charge through every part of ${target} at once.`,
    dmgMultiplier: 1.25,
    // Bug fix (2 Jan 2027), Bug 77: combat.enemyStunned was a dead
    // field -- nothing anywhere ever reads it. tryApplyEnemyStun
    // (combat.js) is the real stun primitive every other stun source
    // (Concuss, Displacement, ...) routes through; it also returns the
    // boss-immunity/control-resistance line when the stun doesn't land,
    // which the call site below now surfaces.
    extraEffect: (state, creature) => tryApplyEnemyStun(state, creature),
  },
  "earth+water": {
    name: "Quagmire",
    message: (target) => `The ground turns to mud and swallows ${target}'s footing.`,
    dmgMultiplier: 1.05,
    extraEffect: (state) => {
      activeEnemySlot(state.combat).enemyAtkPenalty = (activeEnemySlot(state.combat).enemyAtkPenalty || 0) + 3; // stacks even if Disarm's own lock is already spent
    },
  },
  "acid+earth": {
    name: "Weathering",
    message: (target) => `Stone and acid together — ${target}'s defenses erode like a cliff face.`,
    dmgMultiplier: 1.1,
    extraEffect: (state) => {
      activeEnemySlot(state.combat).enemyDefPenalty = (activeEnemySlot(state.combat).enemyDefPenalty || 0) + 5;
    },
  },
  "force+transportation": {
    name: "Displacement Slam",
    message: (target) => `You arrive already swinging — ${target} is hit before it registers you've moved.`,
    dmgMultiplier: 1.3,
    // Bug fix (2 Jan 2027), Bug 77: see lightning+water's own comment above.
    extraEffect: (state, creature) => tryApplyEnemyStun(state, creature),
  },
  "force+lightning": {
    name: "Thunderclap",
    message: (target) => `Sound and force arrive on top of each other — ${target} reels from both.`,
    dmgMultiplier: 1.2,
    // Bug fix (2 Jan 2027), Bug 77: see lightning+water's own comment above.
    extraEffect: (state, creature) => tryApplyEnemyStun(state, creature),
  },
  "air+transportation": {
    name: "Windwalk",
    message: () => `You're already somewhere else by the time the air finishes moving.`,
    dmgMultiplier: 1.1,
    extraEffect: (state) => {
      state.combat.player.evasionTurns = Math.max(state.combat.player.evasionTurns, 3);
    },
  },
};

const GENERIC_SYNERGY_MULTIPLIER = 1.25;

// Pre-Kabal's 6pc set bonus raises the generic (uncurated-pair) synergy
// bonus from 25% to 40% — curated named combos (SYNERGY_COMBOS) are
// untouched, since each of those already has its own hand-picked value.
function genericSynergyMultiplier(holder) {
  // 2g: no registry entry wraps this -- called directly from pipeline.js's
  // useElementAbility (via getSynergy/genericSynergy below). Swapped the
  // raw hasSetTier for sourceActiveOn, same primitive. M2 close-out (30
  // Nov): param renamed state -> holder -- genuinely player-only today
  // (cast history is player-exclusive state), but the literal "state"
  // text match is gone; mechanical rename only, zero behavior change,
  // per Tyler's own ruling.
  return sourceActiveOn(holder, { kind: "set", setName: "Pre-Kabal", tier: 6 }) ? 1.4 : GENERIC_SYNERGY_MULTIPLIER;
}

// Bug fix (2 Jan 2027), Bug 80: getSynergy's own River Harmony branch
// (below) can pair the cast with prev = "divine"/"necrotic" (Offerendi's
// attunementAtTier swaps state.primaryElement to one of those non-
// castable attunement keys, per elements.js's own elementDisplayName
// header comment -- they're real entries in `known`, just not in
// ELEMENTS) whenever SYNERGY_COMBOS has no curated entry for that pair,
// falling through to this function -- the direct ELEMENTS[...].name
// read crashed exactly the way that same header comment already warned
// about for every other raw ELEMENTS[state.primaryElement].name call.
function genericSynergy(state, elementA, elementB) {
  const nameA = elementDisplayName(elementA);
  const nameB = elementDisplayName(elementB);
  return {
    name: null,
    message: () => `Your mastery of ${nameA} and ${nameB} resonates — this cast lands harder.`,
    dmgMultiplier: genericSynergyMultiplier(state),
    extraEffect: null,
  };
}

// Returns the synergy definition for casting `elementKey` right after
// `lastElementUsed`, or null if they're the same element, either is
// missing, or the mage doesn't actually know both (shouldn't happen in
// practice, but defends against stale combat state).
function getSynergy(holder, elementKey) {
  const state = holder;
  const combat = state.combat;
  const known = [state.primaryElement, state.secondaryElement, state.tertiaryElement].filter(Boolean);
  let prev = combat.player.lastElementUsed;
  // River Harmony (Artifact): a synergy bonus activates on every cast,
  // regardless of what (if anything) actually came before it. Rather than
  // requiring a real alternating pairing, this pairs the current cast with
  // whichever OTHER known element exists, so the very first cast of the
  // fight (no lastElementUsed yet) and an immediate same-element repeat
  // both still resolve a real (curated or generic) combo.
  // 2g: no registry entry wraps this -- called directly from
  // pipeline.js's useElementAbility. Swapped the raw hasEffect for
  // sourceActiveOn, same primitive. M2 close-out (30 Nov): param
  // renamed state -> holder (see genericSynergyMultiplier's own note
  // above) -- `const state = holder` alias keeps every other reference
  // in this function unchanged.
  if (sourceActiveOn(holder, { kind: "effect", id: "river_harmony" }) && (!prev || prev === elementKey)) {
    prev = known.find((e) => e !== elementKey) || null;
  }
  if (!prev || prev === elementKey) return null;
  if (!known.includes(prev) || !known.includes(elementKey)) return null;
  const key = pairKey(elementKey, prev);
  return SYNERGY_COMBOS[key] || genericSynergy(state, elementKey, prev);
}
