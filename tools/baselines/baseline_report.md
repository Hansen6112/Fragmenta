# Part B item 4 / Phase 4 Step 2: fresh 15-build baseline after Step 1b (level cap fix)

n=300, full anchor set (230 anchors), seed 4242, primaryElement=fire for Mage/Bruise, tree-matched gear.
Run after Step 1b: party/allies capped at LEVEL_CAP (25), enemy keeps its own level; levelFor uses the middle of [lo, min(hi, 28)].

## normal

| class | tree | party win% | gate | solo win% |
|---|---|---|---|---|
| warrior | bulwark | 98.7% | PASS | 53.8% |
| warrior | breaker | 99.0% | PASS | 64.1% |
| warrior | onslaught | 99.2% | PASS | 68.5% |
| scout | marksman | 99.6% | PASS | 73.9% |
| scout | skirmisher | 98.6% | PASS | 55.1% |
| scout | lancer | 98.9% | PASS | 71.8% |
| apothecary | remedies | 99.3% | PASS | 58.1% |
| apothecary | tonics | 98.8% | PASS | 50.4% |
| apothecary | toxins | 98.9% | PASS | 40.6% |
| mage | evocation | 99.1% | PASS | 60.2% |
| mage | warding | 99.6% | PASS | 51.0% |
| mage | kabal_discipline | 99.0% | PASS | 60.6% |
| bruise | wildcasting | 98.9% | PASS | 57.7% |
| bruise | slipstream | 98.8% | PASS | 47.1% |
| bruise | hedgecraft | 98.7% | PASS | 32.1% |

Per-class median win%: bruise=98.8%, scout=98.9%, apothecary=98.9%, warrior=99.0%, mage=99.1%
Median class: **apothecary** (98.9%). Spread (max-min class median): 0.4pt.

## elite

| class | tree | party win% | gate | solo win% |
|---|---|---|---|---|
| warrior | bulwark | 66.1% | FAIL | 1.0% |
| warrior | breaker | 78.9% | PASS | 8.5% |
| warrior | onslaught | 76.3% | PASS | 6.1% |
| scout | marksman | 86.1% | PASS | 15.8% |
| scout | skirmisher | 76.1% | PASS | 5.8% |
| scout | lancer | 82.6% | PASS | 13.7% |
| apothecary | remedies | 78.7% | PASS | 0.6% |
| apothecary | tonics | 77.1% | PASS | 3.2% |
| apothecary | toxins | 74.7% | PASS | 2.4% |
| mage | evocation | 83.1% | PASS | 13.4% |
| mage | warding | 82.3% | PASS | 3.6% |
| mage | kabal_discipline | 82.3% | PASS | 9.8% |
| bruise | wildcasting | 80.4% | PASS | 7.3% |
| bruise | slipstream | 76.8% | PASS | 2.7% |
| bruise | hedgecraft | 72.4% | PASS | 0.6% |

Per-class median win%: warrior=76.3%, bruise=76.8%, apothecary=77.1%, mage=82.3%, scout=82.6%
Median class: **apothecary** (77.1%). Spread (max-min class median): 6.3pt.

## boss

| class | tree | party win% | gate | solo win% |
|---|---|---|---|---|
| warrior | bulwark | 67.2% | PASS | 0.0% |
| warrior | breaker | 78.3% | PASS | 2.2% |
| warrior | onslaught | 78.3% | PASS | 4.6% |
| scout | marksman | 84.7% | FAIL | 4.7% |
| scout | skirmisher | 77.2% | PASS | 1.9% |
| scout | lancer | 81.5% | FAIL | 8.8% |
| apothecary | remedies | 78.7% | PASS | 0.0% |
| apothecary | tonics | 75.9% | PASS | 1.6% |
| apothecary | toxins | 75.5% | PASS | 0.3% |
| mage | evocation | 83.6% | FAIL | 9.4% |
| mage | warding | 84.2% | FAIL | 0.6% |
| mage | kabal_discipline | 81.9% | FAIL | 9.5% |
| bruise | wildcasting | 81.1% | FAIL | 3.7% |
| bruise | slipstream | 75.8% | PASS | 0.5% |
| bruise | hedgecraft | 74.5% | PASS | 0.1% |

Per-class median win%: bruise=75.8%, apothecary=75.9%, warrior=78.3%, scout=81.5%, mage=83.6%
Median class: **warrior** (78.3%). Spread (max-min class median): 7.8pt.

## world_boss

| class | tree | party win% | gate | solo win% |
|---|---|---|---|---|
| warrior | bulwark | 56.1% | FAIL | 0.0% |
| warrior | breaker | 76.8% | FAIL | 3.1% |
| warrior | onslaught | 72.2% | FAIL | 6.2% |
| scout | marksman | 85.3% | FAIL | 4.0% |
| scout | skirmisher | 78.0% | FAIL | 0.1% |
| scout | lancer | 81.8% | FAIL | 0.5% |
| apothecary | remedies | 85.4% | FAIL | 0.0% |
| apothecary | tonics | 69.4% | FAIL | 0.0% |
| apothecary | toxins | 74.2% | FAIL | 0.0% |
| mage | evocation | 84.6% | FAIL | 3.9% |
| mage | warding | 86.4% | FAIL | 0.1% |
| mage | kabal_discipline | 86.1% | FAIL | 1.5% |
| bruise | wildcasting | 77.8% | FAIL | 4.2% |
| bruise | slipstream | 75.0% | FAIL | 0.0% |
| bruise | hedgecraft | 71.0% | FAIL | 0.0% |

Per-class median win%: warrior=72.2%, apothecary=74.2%, bruise=75.0%, scout=81.8%, mage=86.1%
Median class: **bruise** (75.0%). Spread (max-min class median): 13.9pt.

## Middle build per class (ranked by win rate over all boss + world_boss fights)

| class | tree | boss+world_boss party win% | rank |
|---|---|---|---|
| warrior | bulwark | 63.9% | 1/3 |
| warrior | onslaught | 76.5% | 2/3 |
| warrior | breaker | 77.9% | 3/3 |
| scout | skirmisher | 77.4% | 1/3 |
| scout | lancer | 81.6% | 2/3 |
| scout | marksman | 84.9% | 3/3 |
| apothecary | tonics | 74.0% | 1/3 |
| apothecary | toxins | 75.1% | 2/3 |
| apothecary | remedies | 80.7% | 3/3 |
| mage | kabal_discipline | 83.1% | 1/3 |
| mage | evocation | 83.9% | 2/3 |
| mage | warding | 84.9% | 3/3 |
| bruise | hedgecraft | 73.5% | 1/3 |
| bruise | slipstream | 75.5% | 2/3 |
| bruise | wildcasting | 80.1% | 3/3 |

**Middle build per class** (median of its 3 trees by boss+world_boss win rate):

- **warrior**: onslaught
- **scout**: lancer
- **apothecary**: toxins
- **mage**: evocation
- **bruise**: slipstream

### Comparison against the handoff's smaller-run guess

| class | handoff guess | full-run middle build | match? |
|---|---|---|---|
| warrior | onslaught | onslaught | yes |
| scout | lancer | lancer | yes |
| apothecary | toxins | toxins | yes |
| mage | kabal_discipline | evocation | NO |
| bruise | slipstream | slipstream | yes |

## Ability use across the full anchor set (n=10/anchor x 230 anchors = 2300 fights/build)

Every active across all 15 builds fired at least once across the full anchor set (no zero-use actives).

### warrior:bulwark

| ability | uses (n=2300) | policy row |
|---|---|---|
| shield_slam | 4788 | yes |
| challenge | 3365 | yes |
| hold_fast | 1971 | yes |

### warrior:breaker

| ability | uses (n=2300) | policy row |
|---|---|---|
| heavy_swing | 3407 | yes |
| sunder_armor | 1763 | yes |
| cleave | 2855 | yes |
| breaking_point | 2550 | yes |

### warrior:onslaught

| ability | uses (n=2300) | policy row |
|---|---|---|
| twin_strike | 4649 | yes |
| press_the_gap | 1496 | yes |
| storm_of_steel | 3740 | yes |
| unending_onslaught | 1506 | yes |

### scout:marksman

| ability | uses (n=2300) | policy row |
|---|---|---|
| aimed_shot | 3254 | yes |
| pinning_shot | 1525 | yes |
| volley | 2255 | yes |
| deadeye | 1977 | yes |

### scout:skirmisher

| ability | uses (n=2300) | policy row |
|---|---|---|
| feint | 3807 | yes |
| decoy | 2994 | yes |
| blade_dance | 3466 | yes |
| untouchable | 2463 | yes |

### scout:lancer

| ability | uses (n=2300) | policy row |
|---|---|---|
| lunge | 3747 | yes |
| disarm | 1985 | yes |
| sweep | 3085 | yes |
| impaler | 2196 | yes |

### apothecary:remedies

| ability | uses (n=2300) | policy row |
|---|---|---|
| mending_draught | 3432 | yes |
| field_triage | 3996 | yes |
| panacea | 1017 | yes |

### apothecary:tonics

| ability | uses (n=2300) | policy row |
|---|---|---|
| rousing_tonic | 2630 | yes |
| fortify | 3706 | yes |
| bracing_salve | 3011 | yes |
| quickening_draught | 3791 | yes |
| elixir_of_the_unbroken | 2732 | yes |

### apothecary:toxins

| ability | uses (n=2300) | policy row |
|---|---|---|
| venom_vial | 1584 | yes |
| reagent_flask | 2414 | yes |
| binding_resin | 1837 | yes |
| sleeping_draught | 2908 | yes |
| tainted_cloud | 2545 | yes |
| plague_draught | 2381 | yes |

### mage:evocation

| ability | uses (n=2300) | policy row |
|---|---|---|
| evokers_lance | 2290 | yes |
| elemental_burst | 2374 | yes |
| elemental_barrage | 2816 | yes |
| elemental_apex | 1974 | yes |

### mage:warding

| ability | uses (n=2300) | policy row |
|---|---|---|
| ward | 4361 | yes |
| elemental_skin | 2866 | yes |
| binding_glyph | 2246 | yes |
| dispel | 1597 | yes |
| sanctum | 2214 | yes |

### mage:kabal_discipline

| ability | uses (n=2300) | policy row |
|---|---|---|
| counterspell | 3034 | yes |
| twinned_cast | 3535 | yes |
| hand_of_the_kabal | 1995 | yes |

### bruise:wildcasting

| ability | uses (n=2300) | policy row |
|---|---|---|
| raw_bolt | 2133 | yes |
| wild_surge | 2865 | yes |
| overflow | 2061 | yes |
| scattershot | 3185 | yes |
| unbound | 2184 | yes |

### bruise:slipstream

| ability | uses (n=2300) | policy row |
|---|---|---|
| slip | 5251 | yes |
| passing_strike | 3767 | yes |
| gone_in_the_mist | 2338 | yes |

### bruise:hedgecraft

| ability | uses (n=2300) | policy row |
|---|---|---|
| hedge_mending | 882 | yes |
| flash | 2786 | yes |
| purloin | 3361 | yes |
| jury_rigged_ward | 4262 | yes |
| turn_the_tables | 2207 | yes |
