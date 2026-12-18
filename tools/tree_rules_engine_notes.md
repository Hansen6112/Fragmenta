# Fragmenta: notes for the ability-tree engine rules handoff (17 Dec)

Source: the "Fragmenta Combat: ability-tree engine rules (coder
handoff)" doc, approved by Tyler 17 Dec, checked at `4737848`. Seven
engine rules the ability trees depend on, built before the tree
abilities that use them. Per-item report: commit, one-line summary,
tests/audit counts, boss_sweep before/after for items marked live.

## Item 1: lethal-hit resolution order + hook points (live)

**Today's six-step order, before this item:** only steps 1
(`calculateDamage.incoming`, the incoming-mitigation bucket, capped at
60%), 4 (Temporary Health, `applyPlayerDamage`) and 6 (Fading/death,
`resolvePlayerDefeatOrDowned`) had content, dispatched from
`mitigateAndApplyHitOnPlayer` (js/engine/combat.js). Step 3 (the
per-hit cap) already existed too, just not named in the handoff's own
list of what's missing -- `calculateDamage.cap`/`applyDamageCap`
(js/data/modifiers.js) is a real, already-dispatched hook (Unyielding
Wall is its one real member today).

**What was actually missing:** step 2 (intercepts for a friendly) had
no hook point at all, and step 5 (the survive-at-1 floor) existed as
FIVE separate per-source saves (Elder Bark:6, Last Stand, Between
Worlds, Avatar of Fate, Avatar of Devotion -- the `cheatDeath` chain,
`firstStop`-dispatched from `checkDeathPrevention`), each with its own
"already used" flag, but nothing stopped a SECOND, different source
from firing after a first one already saved the player this same
fight -- not "once per fight per combatant, across all sources" as
the handoff requires.

**The fix:**
1. New hook `calculateDamage.intercept` (declared in MOD_HOOKS,
   dispatched via a new `applyDamageIntercept`, same `firstStop`
   "first one that fires wins" shape as `cheatDeath`/
   `rollToHit.defender`'s own miss chain). Wired into
   `mitigateAndApplyHitOnPlayer` between the incoming-mitigation step
   and the cap step -- the real six-step order now exists end to end.
   No entry registers to it yet (The Last Wall/Interpose aren't built)
   -- a pure no-op pass-through today, confirmed by the order test
   below using dummy entries, since nothing real exists to drive it.
2. The per-hit cap's own hook point already existed; confirmed its
   position (step 3, between the new intercept and Temporary Health)
   is unchanged.
3. `checkDeathPrevention` now checks (and, on a save, sets) ONE shared
   flag, `combat.player.cheatDeathFloorUsed`, before even running the
   `cheatDeath` hook -- closing the cross-source gap without touching
   any of the five existing entries' own `when`/`behavior`. Read/write
   directly against `combat.player` (not the generic
   `modifierStateHost`, since this function is player-only and a few
   narrow unit-test fixtures build a bare `combat` stub with no
   `.player` sub-object -- treated as "nothing to track" rather than
   thrown on, since real gameplay always has one from `startCombat`
   onward).

**Test** (`tools/tests/treerules_item1_lethal_hit_order_ledger.js`,
4/4): a dummy `calculateDamage.intercept` entry (subtracts 100) and a
dummy `calculateDamage.cap` entry (always forces exactly 50) composed
so the two possible orderings produce different, distinguishable
final health deltas (right order: -50 HP; wrong order: 0 HP, since a
negative edmg no-ops) -- proves intercept really runs before cap, not
just that both dispatch. Two dummy `cheatDeath` entries (own
used-flags, same shape as the five real ones) prove the shared floor:
the first lethal hit of a fight uses one of them; a second lethal hit
the same fight gets no save from either, even though the SECOND
dummy's own per-source flag was never touched. A fourth test confirms
an ordinary, source-free lethal hit still resolves as a real death,
unchanged.

**boss_sweep before/after** (`--rows existing`, `--n 200 --seed 42`,
160 cells): **0 of 160 cells changed.** Root cause, confirmed directly
(not assumed): `gearFor` (boss_sweep's own gear mode) never selects
Elder Bark:6, Last Stand, Between Worlds, Regalia of the Woven
Thread:6, or Regalia of the Eternal Heart:6 at any level checked (L10/
L20/L25/L28/L30) -- same "gearFor's raw-stat scoring never once
selects a set/effect item" finding Build C's own design is already
built around (29 Nov, Tyler's own ruling). `gearExpected` (checked the
same way) doesn't select any of them either. So no fight any existing
harness can run ever reaches a scenario where even ONE cheat-death
source is active, let alone two -- the fix is correct and tested
directly (above), but genuinely unreachable from today's own
simulated gear profiles. This mirrors the earlier `--rows new`
zero-diff finding from the ally-debuff fix: a real, honest "no
existing harness scenario exercises this" result, not a diffing bug.

Suite 920/920 (908 Phase-4-close baseline + 2 level-range-loader + 6
ally-debuff + 4 this item), audit 0 errors.

**Flagged for Tyler:** none -- the order and the floor are both now
real and tested; nothing here needed a judgment call.
