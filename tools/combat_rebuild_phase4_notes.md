# Fragmenta: notes for Rebuild Phase 4 (the power budget)

Not a spec -- Phase 4 doesn't have one yet. A running list of findings
from Phase 2's own switch measurements that Phase 4's eventual
per-enemy power budget needs to account for, recorded as they're found
rather than left buried in a baseline JSON file nobody rereads.

## Build C: the strongest legal ally build already beats Dregnar 75-94%

**29 Nov, Tyler's own ruling** on the R1 legal-loadout re-measurement
(`tools/r1_measurement_log.md`, `tools/baselines/r1r3_legal_loadout_dregnar_n1000.json`):
R1's measured magnitude on Build C (an "offensive mix" -- Foreseen
Strike/Every Choice Matters/Guided Footsteps/Hunter's Instinct/Temporal
Echo/Rooted Resolve/Calming Presence/Lasting Foundation, plus 2 Crimson
Vanguard pieces clearing Blessing of Valor's 2pc as a side effect, not
the design goal) is **accepted as-is** -- allies benefiting meaningfully
from real, legal gear is the intended effect, not a bug to tune away.

The actual issue isn't R1's size -- it's what Build C already does to
Dregnar **with every COMBAT_UNIFY switch off** (R1/R2/R3 all stay off
until Phase 2 closes): an undergeared player, with Kessa in this one
specific legal loadout, already wins 75.6%-93.7% of fights against
Dregnar before any switch is even flipped (`tools/sim/r1_legal_loadout_measure.js`'s
own `C_offensive_mix` "before" column, every class). With R1+R3 on
together the floor rises further, to 93.4%-97.9%.

**Recorded here as Phase 4 input, not a Phase 2 bug:** Build C is the
"strongest legal ally build" a real player can assemble today, and
Dregnar -- this content's own flagship solo-boss encounter -- is
already not much of a threat to it. Whatever Phase 4's per-enemy power
budget ends up pricing bosses against, it needs a build at least this
strong in its own test roster, not just plus3_run.js's raw-stat-best
gearFor picks (which, per the R1 re-measurement's own expected-gear
findings, essentially never pick a set/effect item at all at endgame
tiers and so never exercise this).

Full build definition, exact before/after numbers for every class, and
seed: `tools/baselines/r1r3_legal_loadout_dregnar_n1000.json`
(`results.dregnar_ashvein_undergeared.C_offensive_mix`).

## Build C, reconfirmed as the live number (2 Dec, post Phase 2 close-out)

Phase 2 is now fully closed: R1+R2+R3 all ship `true`
(`js/engine/pipeline.js`), DAMAGE_TYPES_V2 has been live since 13 Nov,
and the R3 bucket-math bug (`fec6d82`) is fixed. Tyler asked for the
"strongest legal ally build" number to be re-recorded under the
*live* configuration, run **ally-only**: Builds A/B/C equipped on
Kessa alone, with Dregnar Ashvein and bandit_warlord left in their own
real gear (not the "player gear equipped onto the enemy" scenario --
that one's out of scope per Tyler's 1 Dec ruling, see
`post_phase2_baseline_feb1d0a.json`).

`tools/sim/r123_legal_loadout_measure.js --ally-only --switch on`,
N=1000, seed 777, against both bosses:

| build | avg win-rate delta vs Dregnar | avg vs bandit_warlord | single biggest cell |
|---|---|---|---|
| A_regalia_plus_4pc_plus_effect | +1.6 pts | +1.8 pts | +3.8 (bruise, bandit_warlord) |
| B_queen_carapace_plus_effects | +4.3 pts | +6.7 pts | +9.7 (apothecary, bandit_warlord) |
| **C_offensive_mix** | **+10.9 pts** | **+8.3 pts** | **+17.4 (apothecary, Dregnar)** |

**Build C is still the strongest legal ally build, now under the live
switches.** Every class flags on Build C vs Dregnar (max +17.4 pts,
apothecary); the `baseline_no_gear_swap` sanity row (ally left in its
own real gear, nothing equipped) stays at ~0.0 delta for both targets,
confirming the measured effect is the gear itself, not switch noise.

This is the number Phase 4's power budget should use as "best case
legal ally gear," live-configuration, not the pre-close-out one above.

Raw data: `tools/baselines/r123_switchon_allyonly_legal_loadout_dregnar_n1000.json`,
`tools/baselines/r123_switchon_allyonly_legal_loadout_bandit_warlord_n1000.json`
(`results.<target>.C_offensive_mix`, all 5 classes).
