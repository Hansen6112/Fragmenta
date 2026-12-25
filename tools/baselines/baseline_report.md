# Part B item 4: post-gear-fix / post-live-change 15-build rerun

n=300, full anchor set, seed 4242, primaryElement=fire for Mage/Bruise, tree-matched gear (Part A).

## normal

| class | tree | party win% | gate | solo win% |
|---|---|---|---|---|
| warrior | bulwark | 98.3% | PASS | 63.0% |
| warrior | breaker | 99.0% | PASS | 68.8% |
| warrior | onslaught | 99.1% | PASS | 74.9% |
| scout | marksman | 99.7% | PASS | 81.1% |
| scout | skirmisher | 98.9% | PASS | 65.4% |
| scout | lancer | 99.1% | PASS | 70.4% |
| apothecary | remedies | 99.1% | PASS | 64.7% |
| apothecary | tonics | 98.9% | PASS | 49.5% |
| apothecary | toxins | 99.0% | PASS | 60.1% |
| mage | evocation | 99.3% | PASS | 67.6% |
| mage | warding | 99.7% | PASS | 58.6% |
| mage | kabal_discipline | 99.6% | PASS | 75.1% |
| bruise | wildcasting | 99.2% | PASS | 66.8% |
| bruise | slipstream | 99.2% | PASS | 55.8% |
| bruise | hedgecraft | 99.1% | PASS | 50.1% |

Per-class median win%: apothecary=99.0%, warrior=99.0%, scout=99.1%, bruise=99.2%, mage=99.6%
Median class: **scout** (99.1%). Spread (max-min class median): 0.6pt.

## elite

| class | tree | party win% | gate | solo win% |
|---|---|---|---|---|
| warrior | bulwark | 72.2% | PASS | 2.4% |
| warrior | breaker | 86.2% | PASS | 8.3% |
| warrior | onslaught | 84.6% | PASS | 13.6% |
| scout | marksman | 90.6% | PASS | 19.3% |
| scout | skirmisher | 84.0% | PASS | 4.2% |
| scout | lancer | 87.4% | PASS | 14.8% |
| apothecary | remedies | 86.5% | PASS | 0.6% |
| apothecary | tonics | 84.6% | PASS | 0.3% |
| apothecary | toxins | 83.2% | PASS | 0.5% |
| mage | evocation | 88.3% | PASS | 8.0% |
| mage | warding | 90.5% | PASS | 2.3% |
| mage | kabal_discipline | 90.3% | PASS | 15.4% |
| bruise | wildcasting | 86.2% | PASS | 4.5% |
| bruise | slipstream | 84.2% | PASS | 1.8% |
| bruise | hedgecraft | 82.1% | PASS | 0.2% |

Per-class median win%: bruise=84.2%, warrior=84.6%, apothecary=84.6%, scout=87.4%, mage=90.3%
Median class: **apothecary** (84.6%). Spread (max-min class median): 6.1pt.

## boss

| class | tree | party win% | gate | solo win% |
|---|---|---|---|---|
| warrior | bulwark | 63.2% | PASS | 0.1% |
| warrior | breaker | 80.3% | FAIL | 2.4% |
| warrior | onslaught | 80.3% | FAIL | 10.2% |
| scout | marksman | 87.7% | FAIL | 5.9% |
| scout | skirmisher | 80.3% | FAIL | 2.3% |
| scout | lancer | 82.4% | FAIL | 10.3% |
| apothecary | remedies | 80.9% | FAIL | 0.1% |
| apothecary | tonics | 77.4% | PASS | 0.0% |
| apothecary | toxins | 76.5% | PASS | 0.1% |
| mage | evocation | 84.3% | FAIL | 3.3% |
| mage | warding | 89.1% | FAIL | 0.3% |
| mage | kabal_discipline | 89.8% | FAIL | 16.0% |
| bruise | wildcasting | 81.3% | FAIL | 1.5% |
| bruise | slipstream | 78.8% | PASS | 0.1% |
| bruise | hedgecraft | 77.9% | PASS | 0.0% |

Per-class median win%: apothecary=77.4%, bruise=78.8%, warrior=80.3%, scout=82.4%, mage=89.1%
Median class: **warrior** (80.3%). Spread (max-min class median): 11.6pt.

## world_boss

| class | tree | party win% | gate | solo win% |
|---|---|---|---|---|
| warrior | bulwark | 47.4% | PASS | 0.0% |
| warrior | breaker | 80.3% | FAIL | 4.1% |
| warrior | onslaught | 76.9% | FAIL | 10.6% |
| scout | marksman | 87.6% | FAIL | 4.7% |
| scout | skirmisher | 84.0% | FAIL | 0.2% |
| scout | lancer | 84.7% | FAIL | 0.7% |
| apothecary | remedies | 87.1% | FAIL | 0.0% |
| apothecary | tonics | 73.9% | FAIL | 0.0% |
| apothecary | toxins | 78.3% | FAIL | 0.0% |
| mage | evocation | 85.5% | FAIL | 7.1% |
| mage | warding | 89.8% | FAIL | 0.9% |
| mage | kabal_discipline | 93.7% | FAIL | 10.5% |
| bruise | wildcasting | 79.5% | FAIL | 8.6% |
| bruise | slipstream | 79.7% | FAIL | 0.0% |
| bruise | hedgecraft | 79.1% | FAIL | 0.0% |

Per-class median win%: warrior=76.9%, apothecary=78.3%, bruise=79.5%, scout=84.7%, mage=89.8%
Median class: **bruise** (79.5%). Spread (max-min class median): 12.9pt.

## Ability use across the full anchor set (n=10/anchor x 230 anchors = 2300 fights/build)

Every active across all 15 builds fired at least once across the full anchor set (no zero-use actives).

### warrior:bulwark

| ability | uses (n=2300) | policy row |
|---|---|---|
| shield_slam | 3777 | yes |
| challenge | 2490 | yes |
| hold_fast | 1159 | yes |

### warrior:breaker

| ability | uses (n=2300) | policy row |
|---|---|---|
| heavy_swing | 3651 | yes |
| sunder_armor | 1988 | yes |
| cleave | 2577 | yes |
| breaking_point | 1589 | yes |

### warrior:onslaught

| ability | uses (n=2300) | policy row |
|---|---|---|
| twin_strike | 4280 | yes |
| press_the_gap | 1622 | yes |
| storm_of_steel | 2976 | yes |
| unending_onslaught | 1005 | yes |

### scout:marksman

| ability | uses (n=2300) | policy row |
|---|---|---|
| aimed_shot | 3490 | yes |
| pinning_shot | 1551 | yes |
| volley | 1505 | yes |
| deadeye | 1199 | yes |

### scout:skirmisher

| ability | uses (n=2300) | policy row |
|---|---|---|
| feint | 3453 | yes |
| decoy | 2403 | yes |
| blade_dance | 1842 | yes |
| untouchable | 1287 | yes |

### scout:lancer

| ability | uses (n=2300) | policy row |
|---|---|---|
| lunge | 3252 | yes |
| disarm | 1882 | yes |
| sweep | 2444 | yes |
| impaler | 1193 | yes |

### apothecary:remedies

| ability | uses (n=2300) | policy row |
|---|---|---|
| mending_draught | 3247 | yes |
| field_triage | 3409 | yes |
| panacea | 699 | yes |

### apothecary:tonics

| ability | uses (n=2300) | policy row |
|---|---|---|
| rousing_tonic | 2323 | yes |
| fortify | 3598 | yes |
| bracing_salve | 2889 | yes |
| quickening_draught | 2511 | yes |
| elixir_of_the_unbroken | 1629 | yes |

### apothecary:toxins

| ability | uses (n=2300) | policy row |
|---|---|---|
| venom_vial | 1567 | yes |
| reagent_flask | 2402 | yes |
| binding_resin | 1411 | yes |
| sleeping_draught | 2416 | yes |
| tainted_cloud | 2134 | yes |
| plague_draught | 1453 | yes |

### mage:evocation

| ability | uses (n=2300) | policy row |
|---|---|---|
| evokers_lance | 2464 | yes |
| elemental_burst | 2442 | yes |
| elemental_barrage | 2415 | yes |
| elemental_apex | 1075 | yes |

### mage:warding

| ability | uses (n=2300) | policy row |
|---|---|---|
| ward | 4641 | yes |
| elemental_skin | 2951 | yes |
| binding_glyph | 2066 | yes |
| dispel | 589 | yes |
| sanctum | 1402 | yes |

### mage:kabal_discipline

| ability | uses (n=2300) | policy row |
|---|---|---|
| counterspell | 2565 | yes |
| twinned_cast | 2888 | yes |
| hand_of_the_kabal | 1010 | yes |

### bruise:wildcasting

| ability | uses (n=2300) | policy row |
|---|---|---|
| raw_bolt | 2477 | yes |
| wild_surge | 2913 | yes |
| overflow | 1896 | yes |
| scattershot | 2062 | yes |
| unbound | 1431 | yes |

### bruise:slipstream

| ability | uses (n=2300) | policy row |
|---|---|---|
| slip | 5196 | yes |
| passing_strike | 3443 | yes |
| gone_in_the_mist | 1420 | yes |

### bruise:hedgecraft

| ability | uses (n=2300) | policy row |
|---|---|---|
| hedge_mending | 734 | yes |
| flash | 2363 | yes |
| purloin | 2890 | yes |
| jury_rigged_ward | 3916 | yes |
| turn_the_tables | 1372 | yes |
