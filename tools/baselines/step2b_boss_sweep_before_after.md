# Phase 4 Step 2b: remove spawnRarityWeight from computeCreatureStats

**What changed:** `js/data/creaturetags.js`'s `computeCreatureStats` used to multiply every creature's Health/Attack/Defense per-level growth by `spawnRarityWeight(creature.spawnRarity)` (1 for common, up to 5 for unique), on top of `CREATURE_GROWTH_SCALE`. Approved for removal 12 Dec: Danger Class + level are meant to be the only levers that scale a creature's power once the Step 4c solver takes over; rarity was never supposed to also be an independent power lever. Removed the multiplier, the now-dead `spawnRarityWeight()` function, and the now-unused `weight` field on `SPAWN_RARITIES`. `CREATURE_GROWTH_SCALE` itself is unchanged.

**boss_sweep before/after:** `node tools/sim/boss_sweep.js --gear expected --n 200 --seed 4242 --rows all` run before and after the code change, same seed, same n, 285 cells (160 "existing" boss-roster rows, 125 "new" rows added since).

- **All 160 "existing" boss-roster cells are byte-identical before/after.** Every one of those rows happens to use `spawnRarity: "common"` (weight 1), so removing the multiplier is a no-op for them — the established boss roster's own balance is untouched by this change.
- **82 of the 125 "new" cells changed, across 19 distinct rows** — every one of those rows uses a non-common rarity (uncommon through unique). Every change moved in the same direction: the enemy got **easier** (player win rate went up). No cell got harder.
- Magnitude scales with the rarity that was removed:

| row | rarity-driven swing | avg win-rate delta | max win-rate delta |
|---|---|---|---|
| variant_ancientSkrelDrak_heatedmist | unique (weight 5 removed) | +93.3pt | +96.5pt |
| variant_juvenileDravenDrak_white | rare (weight 3 removed) | +84.3pt | +86.0pt |
| divine_elderThuelnMaur | unique (weight 5 removed) | +58.0pt | +68.5pt |
| lightning_youngSkrelDrak_pinned | rare (weight 3 removed) | +32.0pt | +53.0pt |
| acid_youngSkrelDrak_pinned | rare (weight 3 removed) | +31.7pt | +50.0pt |
| enemyMage_* (7 rows) | uncommon-ish (dynamically generated) | +3.8 to +5.0pt | up to +8.5pt |
| fire_ashWolf, earth_duneWolf, frost_frostWolf, poison_giantSerpent, spirit_restlessDead, allresist_elderLorvaunNauri | lower non-common rarities | +0.5 to +2.4pt | up to +4.5pt (noise-level for the lowest few) |

**Full suite:** 2198/2198, audit 0 — no frozen fixture moved (every fixture that exercises a specific enemy's stats happens to use a common-rarity creature).

**Consequence for the solver:** every boss/world-boss anchor that is `rare` rarity or above just got meaningfully easier at scale 1 than the Step 2 baseline (commit 2804254) measured it, since that baseline ran BEFORE this fix. The five middle builds were rerun against the same full 230-anchor set, same seed/n/settings as Step 2, to capture the new numbers before the Step 4 pilot resumes — see `tools/baselines/bg_<class>_<tree>_step2b_after.json`.

## Five-build rerun (warrior:onslaught, scout:lancer, apothecary:toxins, mage:evocation, bruise:slipstream)

Same settings as Step 2's own baseline (`--n 300 --seed 4242`, full 230-anchor set, `--primaryElement fire`), rerun after the Step 2b code change, diffed against the committed Step 2 files (`bg_<class>_<tree>.json`).

**Every build moved the same way, and the size of the move lines up exactly with rarity:**

| danger class / mode | typical delta (party) | typical delta (solo) |
|---|---|---|
| normal | ~0 (party already ~100%) | +2 to +4pt |
| elite | +4 to +6pt | +8 to +12pt |
| boss | +4 to +7pt | +20 to +34pt |
| world_boss | +15 to +28pt (several builds now 100%) | +30 to +62pt |

Boss/world_boss solo win rates moved the most — exactly where rarity-driven growth used to pile on top of Danger Class the hardest, and exactly where the player no longer has party support to absorb it.

**`worldBossCeiling` (balance_gate's own existing check) now flags `dragon`, `druith`, `tuskKing` at a perfect 1.0 median for every one of the five classes.** All three are `rare` or `unique` rarity `world_boss`es — precisely the creatures that lost the most growth. This is the expected, reported consequence of the fix, not a bug: Step 2b was never meant to retune these anchors itself, only to stop rarity from double-scaling them on top of Danger Class.

**`floorViolations` still lists several anchors near 0% win rate, unchanged by this fix** — `roadlord`, `ovum_champion`, `vigilis_unit_commander`, `arbitarius_commander`, `disgraced_ovum_fighter` (warrior/apothecary/bruise), `veiled_executor` (mage). All of these are `spawnRarity: "common"` — Step 2b has no effect on them by construction; their difficulty is Danger Class + level alone, which is exactly what Step 4/5's solver is meant to calibrate per-creature. `roadlord` and `ovum_champion` are two of the four enemies the pilot list was already widened to cover.

No stat changes were made to `bestiary.js` to react to either the ceiling or the floor findings — reported only, per standing instruction.

Not in scope here: `bestiary.js` per-creature stat overrides, player abilities, status numbers — only the shared growth formula changed.
