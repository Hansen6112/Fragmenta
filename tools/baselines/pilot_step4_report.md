# Phase 4 Step 4: pilot report

Solved from tools/baselines/pilot_step4_solve.json -- n_search=100, n_confirm=300, maxIter=8, seed=4242.
Builds: warrior:onslaught, scout:lancer, apothecary:toxins, mage:evocation, bruise:slipstream (forcePrimaryElement fire).
Both-ends check run at n=300 per end (party capped at LEVEL_CAP, enemy at the levelRange's own lo / min(hi, 28)).

## Per-enemy results (scale, median win rate before/after, Build C ceiling for world bosses)

| id | danger class | L (mid) | scale1 median (before) | final scale | confirm median (after) | gate | spread | Build C ceiling |
|---|---|---|---|---|---|---|---|---|
| stoneback_beetle | normal | L15 | 100.0% | 4.36 | 93.3% | IN BAND | 9pt | -- |
| ridgeback_boar | normal | L15 | 100.0% | 3.67 | 94.7% | IN BAND | 12pt | -- |
| ashwyrm | elite | L20 | 100.0% | 3.08 | 89.7% | IN BAND | 16pt | -- |
| plainswolf | normal | L13 | 100.0% | 6.73 | 95.0% | IN BAND | 5pt | -- |
| dragon | world_boss | L25 | 100.0% | 2.23 | 37.0% | IN BAND | 62pt | 98.0% |
| greatMatriarchBear | world_boss | L25 | 100.0% | 1.76 | 51.7% | IN BAND (noise) | 60pt | 100.0% |
| timberWolf | normal | L13 | 100.0% | 8.00 | 93.7% | IN BAND | 8pt | -- |
| direWolf | normal | L16 | 100.0% | 4.76 | 91.7% | IN BAND (noise) | 8pt | -- |
| duskWolf | normal | L16 | 100.0% | 4.00 | 96.7% | IN BAND | 7pt | -- |
| frostWolf | normal | L18 | 100.0% | 4.00 | 97.3% | IN BAND | 4pt | -- |
| ashWolf | normal | L18 | 100.0% | 4.00 | 94.0% | IN BAND | 12pt | -- |
| emeraldWolf | normal | L18 | 100.0% | 5.19 | 92.0% | IN BAND | 7pt | -- |
| duneWolf | normal | L18 | 100.0% | 4.76 | 95.0% | IN BAND | 2pt | -- |
| crimsonWolf | elite | L22 | 25.0% | 0.00 | 38.7% | NOT BRACKETED | 17pt | -- |
| alphaWolf | elite | L22 | 22.0% | 0.00 | 33.0% | NOT BRACKETED | 14pt | -- |
| ancientWolf | boss | L25 | 31.0% | 0.00 | 41.0% | NOT BRACKETED | 9pt | -- |
| wildKethRhovael | elite | L17 | 68.0% | 0.77 | 88.3% | IN BAND | 14pt | -- |
| kethRhovaelGuardian | boss | L16 | 62.0% | 1.00 | 68.0% | LEFT ALONE | 21pt | -- |
| kethRhovaelQueen | boss | L21 | 99.0% | 2.00 | 64.3% | IN BAND | 42pt | -- |
| elderLorvaunNauri | elite | L20 | 79.0% | 1.00 | 80.0% | LEFT ALONE | 37pt | -- |
| rampagingSulRau | world_boss | L25 | 100.0% | 1.45 | 32.0% | IN BAND | 68pt | 100.0% |
| bandit_warlord | boss | L27 | 46.0% | 0.84 | 57.7% | IN BAND | 43pt | -- |
| highway_captain | boss | L23 | 15.0% | 0.25 | 65.3% | IN BAND | 23pt | -- |
| roadlord | boss | L26 | 6.0% | 0.25 | 69.7% | IN BAND | 25pt | -- |
| ovum_champion | boss | L27 | 0.0% | 0.68 | 56.7% | IN BAND | 43pt | -- |

## Both-ends check (lo and min(hi,28), party capped at 25) -- reported only, not solved for

| id | levelRange | lo median | lo in range? | hi (meetable) median | hi in range? |
|---|---|---|---|---|---|
| stoneback_beetle | [1, 30] (capped 28) | 99.7% | **NO** | 12.0% | **NO** |
| ridgeback_boar | [1, 30] (capped 28) | 97.0% | yes | 32.0% | **NO** |
| ashwyrm | [11, 30] (capped 28) | 58.3% | **NO** | 74.7% | **NO** |
| plainswolf | [1, 25] | 94.7% | yes | 1.3% | **NO** |
| dragon | [22, 30] (capped 28) | 16.0% | **NO** | 15.0% | **NO** |
| greatMatriarchBear | [22, 30] (capped 28) | 74.7% | **NO** | 13.7% | **NO** |
| timberWolf | [1, 25] | 83.3% | **NO** | 1.0% | **NO** |
| direWolf | [6, 25] | 23.3% | **NO** | 2.0% | **NO** |
| duskWolf | [6, 25] | 39.0% | **NO** | 2.0% | **NO** |
| frostWolf | [11, 25] | 5.0% | **NO** | 2.0% | **NO** |
| ashWolf | [11, 25] | 4.7% | **NO** | 1.3% | **NO** |
| emeraldWolf | [11, 25] | 4.0% | **NO** | 1.3% | **NO** |
| duneWolf | [11, 25] | 6.7% | **NO** | 3.3% | **NO** |
| crimsonWolf | [16, 30] (capped 28) | 38.0% | **NO** | 100.0% | **NO** |
| alphaWolf | [16, 30] (capped 28) | 31.0% | **NO** | 100.0% | **NO** |
| ancientWolf | [21, 30] (capped 28) | 46.7% | **NO** | 100.0% | **NO** |
| wildKethRhovael | [6, 30] (capped 28) | 100.0% | **NO** | 70.7% | **NO** |
| kethRhovaelGuardian | [11, 21] | 99.0% | **NO** | 64.0% | yes |
| kethRhovaelQueen | [16, 26] | 58.3% | yes | 60.0% | yes |
| elderLorvaunNauri | [11, 30] (capped 28) | 77.7% | yes | 63.3% | **NO** |
| rampagingSulRau | [22, 30] (capped 28) | 9.3% | **NO** | 5.3% | **NO** |
| bandit_warlord | [26, 30] (capped 28) | 60.3% | yes | 54.7% | yes |
| highway_captain | [18, 27] | 59.3% | yes | 77.7% | **NO** |
| roadlord | [24, 30] (capped 28) | 54.7% | yes | 63.0% | yes |
| ovum_champion | [25, 30] (capped 28) | 16.0% | **NO** | 48.3% | **NO** |

39 end(s) outside the approved range (reported, not solved for):

- **stoneback_beetle** (lo end, L1): median 99.7%, approved range 92.0%-98.0%
- **stoneback_beetle** (hi end, L28): median 12.0%, approved range 92.0%-98.0%
- **ridgeback_boar** (hi end, L28): median 32.0%, approved range 92.0%-98.0%
- **ashwyrm** (lo end, L11): median 58.3%, approved range 75.0%-90.0%
- **ashwyrm** (hi end, L28): median 74.7%, approved range 75.0%-90.0%
- **plainswolf** (hi end, L25): median 1.3%, approved range 92.0%-98.0%
- **dragon** (lo end, L22): median 16.0%, approved range 25.0%-50.0%
- **dragon** (hi end, L28): median 15.0%, approved range 25.0%-50.0%
- **greatMatriarchBear** (lo end, L22): median 74.7%, approved range 25.0%-50.0%
- **greatMatriarchBear** (hi end, L28): median 13.7%, approved range 25.0%-50.0%
- **timberWolf** (lo end, L1): median 83.3%, approved range 92.0%-98.0%
- **timberWolf** (hi end, L25): median 1.0%, approved range 92.0%-98.0%
- **direWolf** (lo end, L6): median 23.3%, approved range 92.0%-98.0%
- **direWolf** (hi end, L25): median 2.0%, approved range 92.0%-98.0%
- **duskWolf** (lo end, L6): median 39.0%, approved range 92.0%-98.0%
- **duskWolf** (hi end, L25): median 2.0%, approved range 92.0%-98.0%
- **frostWolf** (lo end, L11): median 5.0%, approved range 92.0%-98.0%
- **frostWolf** (hi end, L25): median 2.0%, approved range 92.0%-98.0%
- **ashWolf** (lo end, L11): median 4.7%, approved range 92.0%-98.0%
- **ashWolf** (hi end, L25): median 1.3%, approved range 92.0%-98.0%
- **emeraldWolf** (lo end, L11): median 4.0%, approved range 92.0%-98.0%
- **emeraldWolf** (hi end, L25): median 1.3%, approved range 92.0%-98.0%
- **duneWolf** (lo end, L11): median 6.7%, approved range 92.0%-98.0%
- **duneWolf** (hi end, L25): median 3.3%, approved range 92.0%-98.0%
- **crimsonWolf** (lo end, L16): median 38.0%, approved range 75.0%-90.0%
- **crimsonWolf** (hi end, L28): median 100.0%, approved range 75.0%-90.0%
- **alphaWolf** (lo end, L16): median 31.0%, approved range 75.0%-90.0%
- **alphaWolf** (hi end, L28): median 100.0%, approved range 75.0%-90.0%
- **ancientWolf** (lo end, L21): median 46.7%, approved range 50.0%-75.0%
- **ancientWolf** (hi end, L28): median 100.0%, approved range 50.0%-75.0%
- **wildKethRhovael** (lo end, L6): median 100.0%, approved range 75.0%-90.0%
- **wildKethRhovael** (hi end, L28): median 70.7%, approved range 75.0%-90.0%
- **kethRhovaelGuardian** (lo end, L11): median 99.0%, approved range 50.0%-75.0%
- **elderLorvaunNauri** (hi end, L28): median 63.3%, approved range 75.0%-90.0%
- **rampagingSulRau** (lo end, L22): median 9.3%, approved range 25.0%-50.0%
- **rampagingSulRau** (hi end, L28): median 5.3%, approved range 25.0%-50.0%
- **highway_captain** (hi end, L27): median 77.7%, approved range 50.0%-75.0%
- **ovum_champion** (lo end, L25): median 16.0%, approved range 50.0%-75.0%
- **ovum_champion** (hi end, L28): median 48.3%, approved range 50.0%-75.0%

## Class averages across the pilot's elites, bosses and world bosses (final scale; no class changed)

| class | average win rate (n=15 enemies) |
|---|---|
| warrior | 54.0% |
| scout | 73.5% |
| apothecary | 51.9% |
| mage | 73.3% |
| bruise | 53.2% |

### Best-to-worst class gap per enemy (elite/boss/world_boss only, worst gap first)

| id | danger class | best class | worst class | gap |
|---|---|---|---|---|
| rampagingSulRau | world_boss | mage (97.7%) | bruise (30.0%) | 68pt |
| dragon | world_boss | scout (62.3%) | bruise (0.0%) | 62pt |
| greatMatriarchBear | world_boss | mage (97.3%) | warrior (37.7%) | 60pt |
| ovum_champion | boss | mage (89.0%) | apothecary (45.7%) | 43pt |
| bandit_warlord | boss | scout (83.7%) | apothecary (40.7%) | 43pt |
| kethRhovaelQueen | boss | scout (91.0%) | apothecary (49.0%) | 42pt |
| elderLorvaunNauri | elite | scout (96.7%) | bruise (59.3%) | 37pt |
| roadlord | boss | mage (76.0%) | apothecary (51.3%) | 25pt |
| highway_captain | boss | mage (80.7%) | apothecary (57.7%) | 23pt |
| kethRhovaelGuardian | boss | scout (75.0%) | bruise (54.3%) | 21pt |
| crimsonWolf | elite | scout (53.0%) | bruise (36.0%) | 17pt |
| ashwyrm | elite | scout (93.7%) | apothecary (78.0%) | 16pt |
| wildKethRhovael | elite | scout (95.7%) | apothecary (82.0%) | 14pt |
| alphaWolf | elite | scout (43.7%) | bruise (30.0%) | 14pt |
| ancientWolf | boss | scout (47.3%) | bruise (38.3%) | 9pt |

## All-or-nothing fights (no scale tested landed the real gate -- not forced)

| id | danger class | closest above-band (too easy) | closest below-band (too hard) |
|---|---|---|---|
| crimsonWolf | elite | none explored | scale 1.00 (25.0%) |
| alphaWolf | elite | none explored | scale 1.00 (22.0%) |
| ancientWolf | boss | none explored | scale 1.00 (31.0%) |

## Too hard / on target / too easy (final confirm median vs. the real gate, all 25 pilot enemies)

| too hard (4) | on target (20) | too easy (1) | unmeasured (0) |
|---|---|---|---|
| direWolf, crimsonWolf, alphaWolf, ancientWolf | stoneback_beetle, ridgeback_boar, ashwyrm, plainswolf, dragon, timberWolf, duskWolf, frostWolf, ashWolf, emeraldWolf, duneWolf, wildKethRhovael, kethRhovaelGuardian, kethRhovaelQueen, elderLorvaunNauri, rampagingSulRau, bandit_warlord, highway_captain, roadlord, ovum_champion | greatMatriarchBear | -- |

## Companion/mercenary deaths vs. limits, extreme-scale flags

| id | comp deaths/fight (won or fled) | merc deaths/fight (won or fled) | extreme scale? |
|---|---|---|---|
| stoneback_beetle | 0.000 | 0.000 | **YES** (scale 4.36) |
| ridgeback_boar | 0.000 | 0.000 | **YES** (scale 3.67) |
| ashwyrm | 0.000 | 0.000 | **YES** (scale 3.08) |
| plainswolf | 0.001 | 0.002 | **YES** (scale 6.73) |
| dragon | 0.020 | 0.001 | no |
| greatMatriarchBear | 0.048 | 0.081 | no |
| timberWolf | 0.000 | 0.001 | **YES** (scale 8.00) |
| direWolf | 0.002 | 0.000 | **YES** (scale 4.76) |
| duskWolf | 0.001 | 0.001 | **YES** (scale 4.00) |
| frostWolf | 0.000 | 0.000 | **YES** (scale 4.00) |
| ashWolf | 0.000 | 0.001 | **YES** (scale 4.00) |
| emeraldWolf | 0.001 | 0.001 | **YES** (scale 5.19) |
| duneWolf | 0.000 | 0.001 | **YES** (scale 4.76) |
| crimsonWolf | 0.008 | 0.006 | **YES** (scale 0.00) |
| alphaWolf | 0.008 | 0.006 | **YES** (scale 0.00) |
| ancientWolf | 0.006 | 0.006 | **YES** (scale 0.00) |
| wildKethRhovael | 0.000 | 0.001 | no |
| kethRhovaelGuardian | 0.000 | 0.001 | no |
| kethRhovaelQueen | 0.002 | 0.003 | no |
| elderLorvaunNauri | 0.001 | 0.003 | no |
| rampagingSulRau | 0.014 | 0.029 | no |
| bandit_warlord | 0.004 | 0.007 | no |
| highway_captain | 0.003 | 0.003 | **YES** (scale 0.25) |
| roadlord | 0.007 | 0.014 | **YES** (scale 0.25) |
| ovum_champion | 0.000 | 0.001 | no |
