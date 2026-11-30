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
