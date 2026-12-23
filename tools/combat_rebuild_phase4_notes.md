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

## Run-cost check (17 Dec handoff, item 6): both harnesses take hours at the spec's own n, not minutes

**Flagged for Tyler -- a decision, not made here.** The spec's real runs
use n = 300-1,000. Measured directly (not just estimated) on this
machine (4 CPU cores, `os.cpus().length`):

- **`tools/budget/balance_gate.js`** iterates all 230 eligible anchors
  x 5 classes x n fights x 2 (party + solo), plus the 17 Dec handoff's
  own item 3 (a Build C ceiling pass over the 20 world_boss anchors)
  and item 4 (a dedicated Heated Mist pass) additions. A dry run at
  **n=10** -- 1/30th of the spec's own low end -- did not finish in 30
  minutes (the background execution limit; killed there, not a crash).
  Direct per-fight timing, measured by calling `runFightSensible` the
  same way the gate does, confirms why: ~23.7ms/fight (party, L10),
  ~46.4ms/fight (**solo is slower than party**, not faster -- an
  unescorted player lasts more rounds against a full pack before
  winning, losing, or hitting the 100-round cap, than a full party
  does), ~25.3ms/fight (party, L25, confirming the cost doesn't fall at
  higher levels). At ~25-45ms/fight across 230 anchors x 5 classes x 2
  (party+solo) alone (before the item 3/4 additions, which add well
  under an hour combined at either size):
  - n=300: ~690,000 fights -> roughly **5-9 hours**.
  - n=1,000: ~2.3M fights -> roughly **16-29 hours**.
- **`tools/budget/solve.js`**, the 7-creature set used throughout this
  engagement's own prior reruns (stoneback_beetle, mirrorfish,
  ridgeback_boar, ashwyrm, dragon, stitched, bandit_warlord) at the
  spec's own `--nSearch 300 --nConfirm 1000 --maxIter 8`: measured
  directly, partially. mirrorfish is an instant 0-base-Attack skip (no
  fights run at all -- see `solveEncounter`'s own non-combat-outlier
  branch); the other 6 anchors do the real work. **stoneback_beetle,
  ridgeback_boar, and ashwyrm (3 of the 6 real anchors) took 57
  minutes wall-clock** before this session's own container restarted
  mid-run on dragon (not a crash in solve.js itself -- the container
  under it was recycled). At that same per-anchor rate, the full
  6-real-anchor run projects to **roughly 2 hours** -- already,
  unambiguously, far past "an hour" on just 7 of the Codex's 233
  creatures, even before the real run's own full anchor list.

**Both harnesses take multiple hours at the spec's real n, confirmed
directly rather than assumed.** Proposed fixes (report only, per this
item's own "don't decide it" -- Tyler picks what, if anything, lands
before the ability trees land and the first real run happens):

1. **Parallelize via `worker_threads`.** `tools/sim/boss_sweep.js`
   already solved exactly this problem for its own sweep
   (`tools/sim/sweep_worker.js`): `os.cpus().length` workers, the
   task list chunked round-robin across them (`boss_sweep.js`'s own
   `numWorkers`/`chunks` lines). Both `solve.js`'s per-(anchor,class)
   cells and `balance_gate.js`'s per-(anchor,class) cells are already
   independent of each other (each builds its own `buildSandbox()`
   and reads SEED only through `cellSeed(SEED, key)`, a pure hash of
   the key -- never a running single stream -- so splitting cells
   across workers changes nothing about determinism). The single
   biggest lever here: near-linear with core count, so ~4x on this
   machine alone (whatever runs the real production pass may have
   more or fewer cores -- the saving scales with it, not with this
   number specifically).
2. **Cache party/Build C builds per (L, gearFn).** `buildLegalParty`/
   `buildC` (sim_common.js) re-equip Kessa/Hadrian/the Mercenary and
   call `recomputeAllyStats` from scratch on EVERY single fight, even
   though for a fixed (L, gearFn) pair within one cell's own n-fight
   loop, that setup is identical every time -- only the fight's own
   RNG varies. Caching the built ally objects per (L, gearFn) and
   cloning (resetting HP/statuses) instead of rebuilding avoids that
   repeated, provably-redundant setup cost.
3. **Shrink the report-only passes.** Item 3's Build C ceiling confirm
   (`solve.js`) and item 3/4's own additions to `balance_gate.js`
   (world_boss Build C ceiling, the Heated Mist pass) don't drive a
   pass/fail decision -- they're reported, never gate anything. None
   of them need the spec's own full N_CONFIRM precision; a smaller,
   separate sample size for these specifically would cut their own
   (currently modest, but non-zero) share of the total.

**Not decided here, flagged for Tyler:** whether to build #1 (the
real lever) before the ability trees land and the first production
run happens, or just budget the wall-clock time for it as-is.

## Dragon's Build C ceiling, corrected (18 Dec) -- the real scale was 1.19, not 1.30

Item 3's own original ceiling pass (2df8ff7) measured Dragon's Build C
ceiling at scale **1.30** -- the solver's dry-run search result from a
small (`--nSearch 15 --nConfirm 30`) smoke test, not the real
expected-gear solve. The expected-gear solve itself settles at
**1.19**. Remeasured `measureEncounter(..., 1.19, 300, ..., "buildC")`
at that corrected scale, two independent seeds (both deterministic,
n=300, all 5 classes):

| seed | median | warrior | scout | apothecary | mage | bruise |
|---|---|---|---|---|---|---|
| 4242 | 98.7% | 99.0% | 96.7% | 99.3% | 98.7% | 98.0% |
| 777 | 98.3% | 99.0% | 95.0% | 98.3% | 99.3% | 98.3% |

**Dragon's own Build C ceiling flag DOES fire at the real scale --
98.3-98.7% median, well above the 90% threshold, not 83% as item 3's
own smoke test reported.** Still flagged, still no retune (the
ability trees own the eventual fix, same as always) -- this corrects
which number the flag is based on, not whether it fires.

## Ally-debuff fix: boss_sweep before/after (18 Dec)

**The bug:** `rollToHitAllyActor` (`js/engine/pipeline.js`) had two
branches keyed on `action.formula !== "allyPlain"`. The plain-ally
branch already read accuracy through `stat(state, actor, "acc")`
(which dispatches to `effectiveAllyAcc`, folding in
`allyBuffStatTotal`/`allyStatusStatTotal`). The kit-bearing-ally
branch read raw `ally.accuracy` instead -- so an accuracy-debuffing
status (Shocked, Restraining Strike's `acc:-8`, Tactical
Suppression's `acc:-10`, and every other `acc`-debuffing entry in
`js/data/enemyabilities.js`) silently did nothing to a kit-bearing
ally's own to-hit roll, while already working correctly for a plain
ally. Every one of Hadrian's attacks (actives and his own basic
attack fallback) goes through the kit-bearing branch, since
`basicCompanionAttack` always sets `action.formula` to the kit's own
formula name, never literally `"allyPlain"`.

Audited the two other places an ally-targeting debuff could leak: ally
initiative (`buildInitiativeOrder` -> `effectiveAllySpeed`) and the
generic `stat()` dispatch's `"agi"`/`"def"`/`"atk"` cases -- both were
already correct for every ally, kit-bearing or not. The fix is scoped
to `rollToHitAllyActor`'s kit-bearing branch only: it now reads
`stat(state, actor, "acc")`, the same call shape the plain-ally branch
already used. Ally Attack is untouched -- out of scope per Tyler's own
instruction.

**boss_sweep before/after** (`--rows existing`, `--n 200 --seed 42`,
160 cells: the full named boss roster x 5 classes x 2 spawn modes,
always `party: true`). 23 of 160 cells changed at all; the 19 with
|delta| >= 1 point are both bosses in the roster whose kit inflicts an
accuracy debuff:

- **Watch Captain** (`sang_sec_restraining_strike`: `acc: -8, turns: 2`)
- **Arbitarius Commander** (`tactical_suppression`: `acc: -10, turns: 3`)

| cell | before | after | delta |
|---|---|---|---|
| boss:watch_captain:asSpawned:bruise | 30.5% | 21.5% | -9.0 |
| boss:watch_captain:alone:apothecary | 91.5% | 83.0% | -8.5 |
| boss:watch_captain:asSpawned:apothecary | 20.5% | 25.0% | +4.5 |
| boss:arbitarius_commander:alone:warrior | 8.5% | 4.0% | -4.5 |
| boss:watch_captain:alone:warrior | 95.5% | 91.0% | -4.5 |
| boss:watch_captain:asSpawned:scout | 32.0% | 29.5% | -2.5 |
| boss:arbitarius_commander:asSpawned:scout | 3.5% | 1.0% | -2.5 |
| boss:arbitarius_commander:alone:bruise | 7.5% | 5.0% | -2.5 |
| boss:watch_captain:alone:mage | 94.0% | 91.5% | -2.5 |

No other named boss in the roster inflicts an acc/spd/agi debuff on
the party, so every other cell is unchanged (within seeded-RNG noise
-- most show exactly 0.0 delta). Win rates move in both directions
(not uniformly down) because Hadrian missing more often changes fight
length and round-to-round RNG draws, not just his own hit rate --
consistent with a real mechanical change, not a one-directional
balance shift. No creature retune; this only fixes the bug Tyler
flagged.

## Run cost: profiled, fixed, parallelized (18 Dec)

Follow-up 3 asked to profile first, fix the top cost, then add
worker_threads -- in that order, since item 6's own proposed fixes
("cache party/Build C builds, skip log text in sim mode") were
candidates, not a conclusion.

**Profile.** `node --prof` on 2000 fights against bandit_warlord
(party, expected gear) and `node --prof-process` on the resulting
isolate log. There is no "logging" cost to find -- the sandbox's own
`console.log` is already a no-op (`buildSandbox`'s own `ctx.console`),
and nothing in `js/engine/*.js` builds a combat-log string anywhere
outside that no-op path. The real breakdown, by self-time:

| Category | Share | What it is |
|---|---|---|
| Registry dispatch | ~50%+ | `modifiersForHook`/`modifiersFor` (js/data/modifiers.js) plus the `LoadIC_Megamorphic`/`KeyedLoadIC_Megamorphic`/`ArrayIteratorPrototypeNext` builtins their own full-registry scan generates |
| Harness-only hook wrapper | ~8% | `hasSetTier`'s sandbox override (sim_common.js's own variant-pin/forced-presence hooks) -- real engine cost underneath, thin wrapper on top |
| Everything else (fight setup, vm `G()` lookups, rollToHit/damage/initiative call chains) | <5% combined | nowhere close to the top |

**The top cost, and why:** `modifiersFor(holder, holderRole)`
(js/data/modifiers.js) did `Object.values(MODIFIERS).filter(...)` --
scanning the ENTIRE registry (every hook, every mechanic in the game)
on every single hook dispatch (`rollToHit.attacker`,
`calculateDamage.outgoing`, `heal.applied`, ... many times per round),
even though a dispatch only ever wants the handful of entries
registered for ONE hook. Separately, `runHook` (and five `stat.*`/
`calculateDamage.*` dispatchers) recovered an already-known entry's
own registry key via `Object.keys(MODIFIERS).find((k) => MODIFIERS[k]
=== entry)` -- a SECOND full-registry scan, once per FIRED entry, on
every dispatch. Neither of item 6's own candidate fixes (cache
party/Build C builds, skip sim-mode logging) was the actual top cost --
confirmed by measuring, not assumed from the candidate list.

**The fix** (`js/data/modifiers.js`, engine code, not sim-only):
1. `registerModifier` now also fills a `Map<entry, key>`
   (`MODIFIER_KEY_BY_ENTRY`) as each entry registers. Every
   `Object.keys(MODIFIERS).find(...)` call site (12 of them) now reads
   `keyOfModifier(entry)` -- an O(1) Map lookup instead of an
   O(registry size) scan, same key string back every time.
2. `modifiersForHook` now looks its candidates up in
   `MODIFIERS_BY_HOOK`, an index built once (lazily, on first
   dispatch) by grouping `Object.values(MODIFIERS)` by `entry.hook` --
   the exact same final filtered+sorted list `modifiersFor`'s own
   per-call full scan used to produce (same relative order, since the
   index preserves `Object.values`'s own iteration order per hook
   bucket, and the final `.sort` by `order` is unchanged), just reached
   without re-scanning the whole registry for every one of the ~15
   hooks a single round touches.

Neither change alters what fires, in what order, or what any entry
returns -- both are pure restructurings of HOW a result already
computed the same way is reached. **Determinism check:** 1500 fights
(bandit_warlord, dragon, ancientSkrelDrak x 5 classes x 100, seed
4242, party, expected gear) recorded every per-fight field
(won/rounds/hp fractions/ally deaths/injury groups/status counters)
before and after the fix -- byte-identical JSON, confirmed via `diff`.

**Per-fight timing, before/after** (clean, no `--prof`; same script,
same seeds, `git stash` for the "before" run):

| Scenario | Before | After | Speedup |
|---|---|---|---|
| party, L10 | 20.959ms | 4.411ms | 4.75x |
| solo, L10 | 62.763ms | 5.387ms | 11.65x |
| party, L25 | 32.117ms | 5.754ms | 5.58x |

(In the same range as item 6's own original 23.7/46.4/25.3ms
measurements, confirming the two harnesses measure comparably.)

**worker_threads**, mirroring `tools/sim/boss_sweep.js`'s own existing
pattern (`os.cpus().length` workers, cellSeed(masterSeed, key) as the
pure per-task seed, reassembled in original task order so output is
byte-identical regardless of which worker finishes which task when):
- `tools/budget/solve_core.js` (new) holds `measureEncounter`/
  `solveEncounter`/etc., byte-identical bodies to solve.js's own prior
  inline versions, with SEED/N_SEARCH/N_CONFIRM/MAX_ITER now explicit
  parameters (a worker has its own workerData, not solve.js's argv) --
  `solve.js` and `solve_worker.js` both require it. One task per
  ANCHOR (a bisection search is sequential within itself -- each
  iteration's scale depends on the last -- but anchors are fully
  independent of each other).
- `tools/budget/balance_gate_core.js` (new) holds `newBucket`/
  `foldFight`/`summarizeBucket`/`gateVerdict`/the per-(anchor,class)
  cell runner/the Heated Mist cell runner, byte-identical bodies. One
  task per (anchor, class) pair (plus one per Heated Mist class
  slice). Each worker folds its own fights into LOCAL buckets; the
  main thread merges every task's buckets into the real global
  per-encounterClass buckets via a new `mergeBucketInto` (plain
  per-field sum, `Math.max` for `healingMax`) -- provably identical to
  folding every fight sequentially into one bucket, since sum and max
  are both associative/commutative regardless of how fights are
  grouped into tasks. `tools/budget/balance_gate_worker.js` is the
  worker entry point.
- **Determinism check, both files:** ran a representative smoke case
  (solve.js: 3 anchors spanning normal/boss/world_boss;
  balance_gate.js: 4 anchors spanning every encounterClass, 3 classes)
  through `git stash` (original, sequential) and the new worker-split
  code, same seed -- `diff` on the full console output: byte-identical
  both times. `node tools/tests/run_all.js`: 916/916 (two
  `solveEncounter` direct-call tests in
  `tools/tests/phase4_build_c_ledger.js` needed updating for the new
  explicit-`opts` signature -- a call-site signature change, not a
  behavior change; all 8 of that file's own tests pass against the new
  code).

**Report: per-fight time, full gate, and solver projections.**

Full gate (`balance_gate.js`, all 230 eligible anchors x 5 classes,
party+solo+world-boss-ceiling+Heated Mist -- everything one real run
does), measured directly:

| | n | Wall time |
|---|---|---|
| Before (git stash, original code) | 2 | 4m54s |
| After (both fixes) | 10 | 42.8s |

Normalized to the same n for a direct before/after (cost scales
linearly with n; everything else -- 230 anchors, 5 classes, the extra
world-boss/Heated Mist passes -- is fixed):

| n | Before (projected) | After (projected) | Speedup |
|---|---|---|---|
| 300 | ~12.3 hours | ~21.4 minutes | ~34x |
| 1000 | ~40.9 hours | ~71.4 minutes (~1.2h) | ~34x |

Solver (`solve.js`, the 7-creature set used throughout this engagement
-- stoneback_beetle, mirrorfish, ridgeback_boar, ashwyrm, dragon,
stitched, bandit_warlord): **ran directly at the spec's own real
`--nSearch 300 --nConfirm 1000`, not projected** -- **4m38s**, seed
4242, all 6 real anchors converged in band (mirrorfish is the
expected non-combat-outlier skip). Item 6's own original measurement
(before either fix): 3 of 6 real anchors took 57 minutes wall-clock;
the full 6-anchor run projected to roughly 2 hours. ~26x faster,
measured against measured, not projection against projection.

**No behavior change, confirmed, not assumed:** every fix above is
either a pure lookup-structure change (Map/index instead of a linear
scan, same final value) or a pure parallel-vs-sequential reassembly
(same per-task seed, same final sum/max, reassembled in original
order) -- same seeds give the same results, verified by direct diff at
three different scales (1500 raw fights, a solve.js smoke run, a
balance_gate.js smoke run) before committing.

## Enemy status system v0.2, step 3: measured via balance_gate, not boss_sweep (22 Dec)

boss_sweep.js only ever calls `playerAttack` -- Disarm, Corrode and
Hamstring can never fire there, so its own before/after for step 3
(all 160 cells byte-identical) was guaranteed by construction, not
evidence the live change is small. Re-measured with balance_gate.js
(the P4-9 sensible-policy harness, `gearExpected`), `e84f844` (before
step 3) vs `b9b60eb` (after step 3 + the reference-policy Disarm-check
fix it needed), same seed (778899), n=500/cell: stoneback_beetle
(Normal, L3), drake (Elite, L13), bandit_captain (L24), watch_captain
(L27), highway_captain (L23), all 5 classes.

One cell of 25 moved: **scout x watch_captain, win rate 10.8% -> 12.2%**
(rounds 16.30 -> 16.95, player HP% 22.58 -> 19.94). Mechanism confirmed
directly via `abilityUses`, not inferred: Disarm needs 18 Knowledge
(`TACTICS.disarm.knowledgeReq`); across these 5 anchors only Scout at
watch_captain's L27 reaches it (Knowledge exactly 18 -- every other
(class, anchor) pair in this set stays below 18, Warrior tops out at
14). There, replaying the exact cell seed with `abilityUses`
instrumented: Disarm cast 478/500 fights before (lands once, then the
old permanent `disarmed` lock blocks it for the rest of that fight) vs
**1243/500 fights after** (reapplies every time the 2-turn status
expires, across this fight's own ~16-17 rounds) -- more Disarm uptime
in a long fight, which is exactly the designed effect. Scout's own
Hamstring never fires on either commit in this measurement: the only
item carrying `effect:hamstring` ("a swamp-forged bone billhook," tier
3, monster-sourced) isn't picked by `gearExpected` for any class/level
here (confirmed by instrumenting `applyEnemyStatus` directly: 0
calls) -- a pre-existing gear-selection gap, not something step 3
touches.

Acid-Mage checked separately, forcing `primaryElement: "acid"` on the
same 5 anchors/seed (Mage/Bruise's policy always casts its element,
every turn, so Corrode fires on nearly every attack once Acid is
active): win rate moves a little in both directions at the three boss
anchors (bandit_captain 4.4%->5.2%, watch_captain 1.6%->2.2%, highway_
captain 4.2%->3.8%, drake 91.4%->92.0%) -- old code applied -4 Defense
once, permanently; new code refreshes -8 Defense (matching the Acid
rider's own table entry) continuously, but these specific matchups are
already near-unwinnable for a forced-Acid Mage (80-92 round fights,
mostly timing out at the 100-round cap), so the bigger debuff doesn't
change the fundamental outcome. No regression either direction. No
retune made from any of this -- record only.

**Two things flagged for the milestone run, not fixed now (Tyler, 22
Dec) -- both retired once the ability trees land, not bugs to chase
today:**

1. **The reference policy still gates every legacy Tactic (Disarm
   included) on Knowledge**, the pre-tree stand-in for "do you know
   this ability." That's what made Disarm unreachable for Warrior at
   all 5 anchors above, and reachable for Scout at only one. Once the
   real ability trees replace this, `referenceKnows`'s whole
   Knowledge-threshold gate goes with it -- not worth patching for
   Disarm specifically in the meantime.
2. **The acid-Mage reference policy casts Corrode every turn even
   when it's already applied** (no "don't recast an active debuff"
   check -- `$primaryElement` is unconditionally the only row in
   Mage/Bruise's policy), which is what drove the forced-acid boss
   cells above down to 2-5% win rate (100-round timeouts). With
   `primaryElement` rolled at random per fight today, that's about 1
   in 9 Mage/Bruise fights, so every blended Mage/Bruise number
   measured so far (this note and step 3's own report) reads low from
   this, independent of any real balance question. Also retired with
   the trees, not fixed now. **For any future milestone run:
   `primaryElement` must be set explicitly per build (one case per
   element -- tree review's own scenario f), never left to the random
   per-fight roll**, or Mage/Bruise numbers keep reading artificially
   low for this reason alone.
