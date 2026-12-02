/*
 * FRAGMENTA — Boss Kits (Combat Rebuild Phase 3, Step 3b)
 *
 * Narrative-owned data for `resolveBossTurn` (engine/combat.js), the
 * generic boss engine replacing resolveDregnarAction's bespoke state
 * machine. `{name}` in any line below stands in for
 * `${withThe(creatureObj.name, true)}` -- resolveBossTurn substitutes it
 * at the point each line is actually used (kitLine helper), never baked
 * in here, so a kit never hardcodes a creature's name directly (P3-4).
 *
 * A kit shape (see dregnar_ashvein below for every field in use):
 *   initialState  -- the state key a fresh fight lazily starts in.
 *   lines         -- turn-level flavor not tied to one ability or
 *                     transition (today: the once-per-combat P03
 *                     trigger line; P01/P02/P03 themselves stay
 *                     bespoke, non-kit-data code until Phase 3 3c).
 *   selfBuffLines -- per-ability-id flavor for a SELF-BUFF ability
 *                     (ENEMY_ABILITIES[id].selfBuff present) — resolved
 *                     by that data flag, never by id (P4/B4).
 *   windups       -- per-ability-id metadata for a telegraphed, two-
 *                     phase ability: windupLine (the wind-up turn, no
 *                     damage), resolveLine (the turn it actually
 *                     lands), forbiddenSlots (slot names it may never
 *                     wind up/resolve from), cancelledByStun.line (a
 *                     stun on the one slot where it WOULD have resolved
 *                     denies it outright instead of leaving it pending).
 *   states        -- { <state key>: { slots, transitions } }.
 *     slots       -- { <slot name>: { priority, stunLine, announceLine?,
 *                     guardOngoing?, tickBookkeeping? } }, iterated in
 *                     authored order (plain-object key order) each turn.
 *       priority         -- ability ids tried in order; first one off
 *                            cooldown (and not wind-up-blocked) wins.
 *                            Falls through to a plain basic attack if
 *                            none are eligible.
 *       stunLine         -- this slot's own "stunned, does nothing" line.
 *       announceLine     -- pushed right before this slot actually
 *                            resolves something (never on a wind-up
 *                            pick) — Dregnar's bonus slot only.
 *       guardOngoing     -- true: skip this slot entirely unless the
 *                            fight is still genuinely live for the
 *                            player side (state.combat && (state.health
 *                            > 0 || state.playerDowned)) — the primary
 *                            slot never needs this (resolveBossTurn is
 *                            only ever called while it's already this
 *                            creature's live turn).
 *       tickBookkeeping  -- true: this is the slot the once-per-turn
 *                            P01/P02/P03/gear-timer countdowns and the
 *                            new (currently-empty) "boss.timerTick" hook
 *                            fire after — exactly one slot per state
 *                            should set this (Dregnar's "normal").
 *     transitions -- array (checked in order, first match wins) of
 *                     { to, when, hardCapTurns?, enterLine }.
 *       when         -- { turnsInState: n } | { hpBelowPct: pct } |
 *                        { onEvent: "<name>" }. hpBelowPct/onEvent are
 *                        implemented now (Step 3 spec §3) but unused by
 *                        Dregnar, who only ever transitions on
 *                        turnsInState — wired for a future kit.
 *       hardCapTurns -- reaching this many turns in the state forces the
 *                        transition even if `when` alone would have let
 *                        a pending wind-up extend it one more turn; any
 *                        pending wind-up is force-cancelled (cooldown
 *                        started, nothing resolves) rather than carried
 *                        across the transition.
 *       enterLine    -- announced at the START of the turn AFTER this
 *                        transition fires (never the turn that decided
 *                        it) — resolveBossTurn stashes it on
 *                        e.bossState.pendingEnterLine for exactly that
 *                        one read.
 *
 * Every line below is copied character for character from
 * resolveDregnarAction/resolveDregnarAttempt (combat.js) as they stood
 * immediately before this step, with {name} standing in for the
 * `${withThe(creatureObj.name, true)}` each one used. Those two
 * functions (plus dregnarResolveDamagingAttempt) are UNCHANGED and still
 * exist, reachable only from tools/tests/phase3_boss_kit_parity.js —
 * this file and resolveBossTurn are the new, live path.
 */
const BOSS_KITS = {
  dregnar_ashvein: {
    initialState: "water_guard",
    lines: {
      p03Trigger: "{name} grits its teeth, First Sword's Resolve steadying its grip.",
    },
    selfBuffLines: {
      dra_barrier: "{name} raises a shifting water barrier, turning aside the next blow aimed at it.",
    },
    windups: {
      dra_judgment: {
        windupLine: "{name} raises Ashquench overhead, black ice crawling up the haft — Ashquench Judgment, incoming!",
        resolveLine: "Ashquench Judgment falls!",
        forbiddenSlots: ["bonus"],
        cancelledByStun: {
          line: "{name} is still reeling — the overhead strike never comes. Ashquench Judgment is denied.",
        },
      },
    },
    states: {
      water_guard: {
        slots: {
          normal: {
            priority: ["dra_barrier", "dra_hammerfall", "dra_frostbite_brand"],
            stunLine: "{name} is still reeling and doesn't act.",
            tickBookkeeping: true,
          },
        },
        transitions: [
          {
            to: "ashquench_unbound",
            when: { turnsInState: 2 },
            hardCapTurns: 3,
            enterLine: "{name}'s water barrier shatters — Ashquench flares black-ice cold as it closes the distance!",
          },
        ],
      },
      ashquench_unbound: {
        slots: {
          normal: {
            priority: ["dra_judgment", "dra_cleave", "dra_hammerfall", "dra_frostbite_brand"],
            stunLine: "{name} is still reeling and doesn't act.",
            tickBookkeeping: true,
          },
          bonus: {
            priority: ["dra_cleave", "dra_hammerfall", "dra_frostbite_brand"],
            stunLine: "{name} tries to move again, but the stun holds it fast.",
            announceLine: "{name} moves again, fast as the ice-bound water itself!",
            guardOngoing: true,
          },
        },
        transitions: [
          {
            to: "water_guard",
            when: { turnsInState: 2 },
            hardCapTurns: 3,
            enterLine: "{name} falls back into a guarded stance, a shifting water barrier forming around it.",
          },
        ],
      },
    },
  },
};
