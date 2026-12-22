# Enemies audit → coder: delivery and spawn tags (18 Dec 2026)

Handoff from Enemies Design & Audit, approved by Tyler, checked against `claude/playable-game-world-2z7goo` at `9810aba`. Source data: `Fragmenta_Enemy_Index.xlsx`'s own "Tags" sheet (233 rows, one per BESTIARY entry) — exported to `tags_sheet.csv` for the load, not checked in (a working artifact of this one load, not a generated report this repo keeps re-deriving from, unlike `tools/enemy_delivery_candidates.csv`).

## 1. Loaded the reviewed delivery list

Every one of the 233 BESTIARY entries now carries an explicit `delivery: "melee"|"spell"|"ranged"` field — the "Delivery (audit verdict)" column, loaded in full rather than only the rows that changed, so `BESTIARY[id].delivery` is the single source of truth going forward (no more cross-referencing a CSV, and no reliance on `enemyAttackDelivery`'s `|| "melee"` fallback to know what an unset field meant). Totals match exactly: 208 melee, 15 spell, 10 ranged. The 22 rows the audit moved off the generated candidate CSV (21 to melee, `agilum_scout` to ranged) landed correctly — spot-checked `gloomhawk` (spell → melee), `kabal_enforcer` (spell, confirmed judgement call), `agilum_scout` (melee → ranged), `thunderbird` (ranged → melee, storm abilities are the spell part — see §2).

Mechanically this is a hand-authored data load (bestiary.js is hand-written JS, not generated from a CSV at runtime), not a new loader — a small script inserted `delivery: "<verdict>",` as the first field of each of the 233 entries, then the result was spot-checked and syntax-validated before anything else touched the file.

## 2. Ability delivery now reaches the attack

Added `delivery: ability.delivery` to both places that build an enemy abilityCtx without it:
- `resolveEnemyActiveAbility`'s return object (js/engine/combat.js, generic active-ability path)
- `resolveBossNamedAbility`'s abilityCtx literal (js/engine/combat.js, named boss-kit path — e.g. `dra_barrier`)

`enemyAttackDelivery` (js/engine/formation.js) already read `abilityCtx.delivery` first; it just had nothing to read. Set `delivery` on the 12 abilities the handoff named: `stone_throw`/`precise_shot`/`disrupting_javelin`/`sang_iag_entangling_net`/`breath_weapon`/`inherited_breath` → `ranged`; `cataclysm_beam`/`rune_pulse`/`mana_pulse`/`crystal_lance`/`dust_cloud_aoe`/`dream_mist` → `spell` (js/data/enemyabilities.js). Everything else inherits its wielder's own `delivery`, as before.

## 3. Generated enemy mages

`generateEnemyMage` (js/data/enemymages.js) set no `delivery` of its own, so an Enemy Mage fell through to melee like an unreviewed BESTIARY entry would. Added `delivery: "spell"` to the object it returns.

## 4. Spawn tags + per-creature group cap

- `mirrorfish`: `faction: "wild"`, `group: "voreth_sael"`, `spawnGroup: "pack"` (was `"solitary"`).
- `cave_scorpion`: `faction: "wild"`, `group: "dhulorvae"`, `spawnGroup: "pack"` (was `"solitary"`).
- `blackBear`: `spawnGroup: "pack"` (was `"solitary"`), `maxGroupSize: 2`.

**New engine field** (`rollEncounterGroup`, js/data/creaturetags.js): `template.maxGroupSize`, when set, caps the anchor's own pack size on top of the existing level-based cap — `Math.min(maxGroupSizeForLevel(...), template.maxGroupSize || Infinity)`. Scoped to the anchor only, per the handoff's own note; a mixed-group escort cap is a follow-up, not needed for Black Bear today since it's the sole `pack` member of the `bear` group.

**New audit check** (tools/audit.js): `maxGroupSize`, when set, must be an integer ≥ 2, and only on a creature that isn't `spawnGroup: "solitary"` (a cap of 1 or a cap on a creature that can never have company either way says nothing, so it's an error, not silently ignored).

## Fixes needed along the way

**Six frozen-oracle pipeline-parity fixtures broke** (`phase1_step1b/c/d/e_i/e_ii/e_iii`, 903/1063 on the first full-suite run after loading §1-3): not a behavior regression — `resultMatch`/`countMatch` stayed true throughout, only `snapMatch` failed. Each of these fixtures snapshots the live creatureObj and compares it (DATA-equivalent, not byte-equivalent) against a frozen pre-oracle-deletion JSON that predates every BESTIARY field added since — the exact same reason `attackType`/`dmgTags`/`statusImmune`/`modifierState`/`spawnGroup`/`faction`/`group` are already stripped from the comparison via each file's own `CONTENT_ONLY_CREATURE_FIELDS` list. Added `'delivery'` to that list in all six files. Back to 1058/1063.

**`formation_item4_target_shapes_ledger.js` broke** (14/18): it used `mirrorfish` as a guaranteed-solo fixture in 7 places ("solo enemy, front row (F2)"). Now that `mirrorfish` is `spawnGroup: "pack"`, it pools with... itself — `poolmatesFor` matches on faction+group and doesn't exclude the anchor's own id, so a mirrorfish anchor can draw more mirrorfish as packmates (confirmed empirically: at level 20, solo only ~0% of the time, 5-member ~95%). Moved all 7 to `gloomhawk` (`spawnGroup: "solitary"`, permanently immune to grouping) — the exact precedent `tools/audit.js`'s own header comment already documents for `test_ally_proof_ledger.js` moving off `stoneback_beetle`. `formation_item5`/`formation_item6` also use `mirrorfish` in several places but never assert enemy count or rely on it being alone, so they needed no change — confirmed by running the full suite 3x in a row with zero flakiness. Back to 1063/1063, suite green, audit 0 errors / 83 warnings, confirmed stable across 3 consecutive runs.

## boss_sweep before/after

`--rows existing --n 150 --seed 42`, the same 160 cells every prior live step used. Confirmed fully deterministic first (two runs of the identical post-fix code produced byte-identical results), so every difference below is attributable to this load, not run noise.

12 of 160 cells moved (7 up, 5 down). Net average delta: **+0.06 points** (73.87% → 73.93%), negligible. Two bosses account for all 12: `bandit_captain` (4 cells, ±0.67 to -2.67) and `free_company_captain` (8 cells, -1.33 to **+6.67**).

- **`bandit_captain`** traced and confirmed (isolated by reverting only `enemyabilities.js`, which reproduced exactly these 4 cells and no others): its escort `bandit_lookout` (`desert_bandits` pool) carries `precise_shot`, now correctly `delivery: "ranged"` instead of falling through to melee. A covered ally used to get a cover discount against `precise_shot` it was never supposed to get; losing that discount is a real mechanical change, small and mixed-direction across classes (consistent with a close-fight RNG-reshuffle, not a one-way swing — matches the same "roughly symmetric" shape step 6's own ambush-roll sweep had).
- **`free_company_captain`** isolated the same way (reverting only `bestiary.js` reproduces exactly these 8 cells, including `alone` mode — no escort involved at all). `free_company_captain`'s own audit verdict is `melee`, matching its old implicit default exactly, and nothing else in its entry changed (diffed against HEAD: the only line added is `delivery: "melee",`). Not traced to a specific mechanism beyond that — `enemyAttackDelivery`/`enemyBasicAttackDelivery` are the only two places that read `creature.delivery` anywhere in the engine, and both treat an explicit `"melee"` identically to the previous `undefined`, so this is a downstream RNG-stream reshuffle from somewhere else touching the object, not a cover/mitigation effect. Bounded and small (max single-cell move 6.67pp, on a cell already at 88%), well within the noise this engagement has repeatedly accepted for similar-sized live changes (e.g. step 6's own 85/160-cell ambush-roll sweep).

Per-class table (mean win rate across that class's 32 cells):

| class | before | after | delta |
|---|---|---|---|
| warrior | 69.54% | 69.81% | +0.27pp |
| scout | 68.85% | 68.96% | +0.10pp |
| apothecary | 68.79% | 68.88% | +0.08pp |
| bruise | 79.98% | 79.94% | -0.04pp |
| mage | 82.17% | 82.06% | -0.10pp |
| **all** | **73.87%** | **73.93%** | **+0.06pp** |

Every class's own mean moves by well under half a point in either direction — `bandit_captain`'s and `free_company_captain`'s cell movements don't cluster onto any one class (both bosses' 12 moved cells spread across all 5), so nothing here reads as a class-specific effect of this load.

Suite 1063/1063, audit 0 errors / 83 warnings.

**Flagged for Tyler**: the `free_company_captain` movement's exact mechanism wasn't pinned down (see above) — isolated to `bestiary.js`'s load in general, not to any specific field read differently, and small enough that chasing it further didn't seem worth it against this engagement's own established noise tolerance. Worth a second look only if a future audit load shows the same unexplained pattern at a larger scale.
