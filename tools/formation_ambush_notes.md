# Formation, ranged attacks and Ambush — build notes

Spec: "Fragmenta: Formation, ranged attacks and the Ambush system," v0.1 (18 Dec, Tyler-approved for build, starting values + both open questions resolved per Tyler's 18 Dec follow-up) for steps 1-3; v0.2 (18 Dec, Tyler-approved) for steps 4-6's own sections. Build order is Part 4, steps 1–6, one commit per step, suite/audit green at every commit, boss_sweep before/after on every live step (2, 3, 6).

Not in scope for this handoff: player traps, the player-summon system, multi-position enemies.

## Step 1 — Positions (not live)

Built the position data model, starting placement (§1.3), the `formation` command, and the status display (§1.8). Placement only — nothing in the engine reads a position for any mechanical effect yet (cover, the back-row melee penalty, and the targeting factors all arrive in step 3).

**New file `js/engine/formation.js`** (loaded in index.html right before `combat.js`):
- `FORMATION_POSITIONS` (`F1`–`F3`, `B1`–`B3`) and `FORMATION_COLUMN` (column lookup, laid down now for step 3's cover rule and step 6's `column` target shape — not read by step 1 itself).
- `defaultPlayerSideFormation(state)`: honors `state.formation` (the persisted preference, keyed `"player"` or an ally's `defId`) first; auto-fills whoever has none, melee to the front / ranged+spell to the back, column 2 first in both rows (which is what gives the player, always processed first, column 2 of their own row — §1.3 — with no special-casing).
- `assignPlayerSideFormationPositions(state)`: applies the above onto `combat.player.position` and each living ally's own `position`, called from `startCombat` right after `combat.player` is built.
- `assignEnemyFormationPositions(enemies)`: melee-first fill with the boss/tank/juggernaut centre-front tie-break (§1.3), called from `startCombat` right after the `enemies` roster is built.
- `formationGridLines`/`combatFormationLines`: render the two-row grid, matching the spec's own example format. The live in-combat view marks the current target with `*`; cover isn't marked (step 3).

**Step-1 placement classification is deliberately provisional.** §1.3's default rule ("melee to the front, ranged/spell to the back") needs to know what's melee/ranged/spell, but the real per-combatant `delivery` field (basic attack delivery, every ability's own declaration, the enemy candidate CSV) is step 2's job, not built yet. Rather than build delivery twice, step 1 uses a narrow placement-only stand-in (`placementGroupForPlayer`/`placementGroupForAlly`, `enemyPlacementPriority`) that step 2 supersedes outright:
- Player: `back` only if Mage/Bruise with an element chosen, else `front`. No item in `ITEM_DEFS` carries a real `weaponCategory` yet (the Codex's reviewed data isn't loaded — `js/data/equipment.js`'s own `TWO_HANDED_WEAPON_CATEGORIES` comment), so "bow → ranged" can't fire for anyone today.
- Allies: always `front` — neither Kessa nor Hadrian has a ranged or spell kit.
- Enemies: always melee-first (every enemy fills front, then back), since no creature has a real `delivery` yet either. The boss/tank/juggernaut tie-break (dangerClass/archetype) is already answerable today, so it's applied even at this provisional stage.

**Persisted preference**: `state.formation = {}` (state.js), added to `toJSON()`; `fromJSON`'s existing `Object.assign(s, data)` picks it up with no extra migration (an old save with no `formation` key keeps the constructor's `{}` default).

**`formation` command** (parser.js, verb synonyms `formation`/`lineup`): out of combat, `formation` alone previews where the next fight would place everyone (today's default placement, or the persisted preference); `formation <name> f1|f2|f3|b1|b2|b3` sets a preference, `formation auto` clears it. In combat, `formation` shows the live grid for both sides instead (setting is blocked mid-fight — "the player sets a formation outside combat, and it persists"). Added to `cmdParty`'s hint line and the `help` command's Party section.

**Why the live grid isn't printed automatically every round**: the spec's example ("the combat status shows both formations every round") reads naturally as "the current layout is always available," not "force it into the text log after every attack." Printing it unprompted would mean touching `playerAttack`'s/`resolveEnemyAttackOnPlayer`'s own returned lines — the hottest, most heavily byte-for-byte-tested code path in the engine (6 frozen-oracle parity fixtures alone). Built as an on-demand `formation` call instead, which shows the same information faithfully whenever asked. Flagged for Tyler to confirm that reading is right — happy to wire it into the per-round text instead if not.

**Fixed, not a design call**: adding the `position` field to every enemy slot, `combat.player`, and each ally broke all 6 of the frozen-oracle parity fixtures (`phase1_step1b/c/d/e-i/e-ii/e-iii`) — each compares today's live state snapshot against a byte-exact JSON fixture frozen back in Phase 1, before `position` (or any of this handoff) existed, and those fixtures can't be regenerated (the legacy oracle functions they were captured from were deleted in step 1h-ii). Every failure had `resultMatch: true` (identical output lines) and only `snapMatch: false` (the new field inflating the snapshot's byte length by a constant amount) — confirming this was the fixture shape issue, not a real behavior change. Fixed the same way those files already reconcile other shape differences (flattening `combat.player` back, copying `PER_ENEMY_FIELDS` back onto `combat`'s top level): strip `position` from the flattened `combat`, from every `combat.enemies` entry, and from every `party` entry before stringifying. 947/947 after.

**boss_sweep before/after** (`--rows existing --n 60 --seed 42`, anchors spanning all 4 dangerClasses): byte-identical JSON output (only `generatedAt` differs) — confirms zero behavior change, as expected for a placement-only step.

Suite: 947/947. Audit: 0 errors, 82 warnings (unchanged).

**Flagged for Tyler**: the "every round" status-display reading above (on-demand `formation` command vs. forced into the per-round text log).

## Step 2 — Delivery (live)

Built the `delivery` concept (melee/ranged/spell) and the rule that a ranged/spell attack never triggers a melee reaction (§1.2's own table: Riposte/Spiked Plating/Crystal Hide-style effects trigger for melee, never for ranged/spell).

**Declarative `delivery` field**, added everywhere the spec asks for it:
- `engine/formation.js`: `playerBasicAttackDelivery(state)` (spell for Mage/Bruise with an element; `ranged` for a bow mainhand — still unreachable today, no item carries a real `weaponCategory` yet, same standing limitation step 1 already documented; else melee), `allyBasicAttackDelivery` (always melee — neither Kessa nor Hadrian has a ranged/spell kit), `enemyBasicAttackDelivery` (reads an optional `creature.delivery`, falling back to melee). Step 1's own placement-only stand-in (`placementGroupForPlayer`/`placementGroupForAlly`) now delegates to these instead of duplicating the logic.
- `data/tactics.js`: Decoy/Ambush/Disarm declare `delivery: "melee"` — Warrior/Scout-only tactics, never reachable by a Mage/Bruise, so this is exhaustive, not a guess.
- `data/elementabilities.js`: every pipelined element ability declares `delivery: "spell"` (a spell cast, by definition).
- `basic_attack`'s own action object gets `delivery: playerBasicAttackDelivery(state)` merged in at construction (pipeline.js's `playerAttack`).
- Apothecary abilities carry no delivery — none of them ever target or attack an enemy (`targeting: "selfOrAlly"`), so the concept doesn't apply.

**Enemy delivery candidate CSV** (`tools/generate_enemy_delivery_candidates.js`, writes `tools/enemy_delivery_candidates.csv`): classifies all 233 BESTIARY creatures from the three signals the spec names — equipment (a mainhand weapon name matching bow/crossbow/sling → ranged, staff/wand/tome/grimoire/orb → spell), archetype (artillery → ranged; controller/summoner → spell), and attackType (anything outside piercing/slashing/blunt → spell, including `"fromCreature"`'s own elemental-being case). Result: 188 melee, 35 spell, 10 ranged — the full breakdown with each one's own reasoning is in the CSV. **Generated only — nothing loads until the Codex confirms it**; `enemyBasicAttackDelivery` keeps defaulting every creature to melee until then.

**Found and fixed 3 real, live gaps** where a ranged/spell attack currently (incorrectly) triggers a melee reaction — found by tracing every call site of the enemy on-hit-taken reaction family (Barbed Hide/Quills/Crystal Hide's reflect/Powdered Wings/Residual Memory, `applyEnemyOnHitTakenPassives`) and the counter-on-hit family (Countering Guard, Arena Riposte, Arena Counter):
1. `combat.js`'s `rollPlayerDamage` (Riposte's own dedicated call path) and `pipeline.js`'s `rollPlayerDamageCoreForPipeline` (the real basic-attack/element-ability path) both dispatched `applyEnemyOnHitTakenPassives` unconditionally — now skipped when `isSpell` (a Mage/Bruise's own basic attack, element ability, or Riposte). `applyEnemyFlatDamageReduction` (passive armor, e.g. Crystal Hide's own −15%) is untouched — that's mitigation, not a reaction.
2. `pipeline.js`'s basic-attack path called `arenaRiposteCounterOnPlayer` without the `isPhysical` gate its own sibling (`applyPhysicalOnHitEffects`, the very line above it) already had — a Mage/Bruise's basic attack could trigger Arena Riposte/Arena Counter. Added the missing `isPhysical &&`.
3. `pipeline.js`'s element-ability orchestrator called `checkCounteringGuard` unconditionally whenever a cast dealt damage — every element ability is a spell by definition, so this always fired incorrectly. Skipped outright for that path (`checkEnemyLowHealthTriggers`, not a melee reaction, is unaffected).

Decoy/Ambush/Disarm needed no fix: Warrior/Scout-only, so the `onHitEffectsForm: "unconditional"` gate on their own Countering Guard dispatch (no `isPhysical` check at all) never actually reaches a non-melee case.

**boss_sweep before/after** (`--rows existing --n 150 --seed 42`, anchors spanning all 4 dangerClasses): byte-identical except 4 cells, all `boss:ovum_champion` (the Arena duel) for Mage/Bruise specifically — the exact, sole mechanism these fixes touch (Arena Riposte/Arena Counter no longer fire off a spellcaster's own basic attack in the arena):

| Cell | Before | After |
| --- | --- | --- |
| ovum_champion:alone:mage | 3.33% | 4.67% |
| ovum_champion:asSpawned:mage | 3.33% | 7.33% |
| ovum_champion:alone:bruise | 2.00% | 3.33% |
| ovum_champion:asSpawned:bruise | 1.33% | 6.67% |

Every Warrior/Scout/Apothecary cell, and every other encounter (bosses/normal/elite/world_boss), is untouched — confirms the fix is scoped exactly to the mechanism it targets. All 4 moves are improvements (removing an enemy reaction that shouldn't have fired), small in absolute terms since Ovum Champion is already a rare win for either class at n=150, but real.

Suite 973/973 (+10), audit 0 errors / 83 warnings (unchanged).

**Flagged for Tyler**: none for the melee-reaction fixes themselves (the rule is the rule). The enemy delivery CSV (`tools/enemy_delivery_candidates.csv`) needs the Codex's review before it loads — 45 non-melee candidates to spot-check, each with its own reasoning column.

## Step 3 — Cover, the back-row melee penalty, and targeting factors (live, the big one)

Built §1.4 (cover), §1.5 (the mirrored back-row melee outgoing penalty), and §1.6 (the enemy targeting-factor table), plus §1.8's "+" covered marker on the live formation grid.

**The one shared condition** (`isBackRowCovered(side, position, state)`, `engine/formation.js`): a back-row position is covered when the SAME-column front position, on the SAME side, is held by a living, non-Fading unit. Front-row and null/unassigned positions are never covered. A Fading ally never provides cover (§1.4's own words) — excluded at the living-positions set, not at each call site. Player-side and enemy-side are independent lookups (same function, different `side`).

- **§1.4, defender side**: `coverIncomingMitigation(delivery, side, position, state)` — 0.30 melee-only, folded into the SAME capped incoming-mitigation bucket (`MOD_BUCKET_CAPS.incomingMitigation`, 60%) every other `calculateIncomingDamage` entry shares, via its existing `extraMitigation` parameter — reusing `creature.dmgReduction`'s own established pattern rather than inventing a second mechanism. Ranged/spell get **no** reduction against a covered unit — the spec's own words, not just "less." Wired into all 3 defender roles: the player (`mitigateAndApplyHitOnPlayer`, now takes a `delivery` 4th arg threaded from `action.delivery` at every real call site), the enemy-as-defender (`enemyIncomingDamage`/`rollPlayerDamageCoreForPipeline`, looking the attacking position up via `state.combat.enemies.find` since the bare `creature` object has no `.position` of its own), and the ally-as-defender (`actions.js`'s `allyPlain` and `enemyCore`'s ally-target branches).
- **§1.4, attacker side**: `coverAccuracyBonus(side, position, state)` — flat +10 Accuracy for a covered unit's OWN attack, no delivery gate (covered status is about the unit itself, not what it's attacking with). Wired into all 3 attacker roles: the player (`rollToHitPlayerActor`), an ally (`rollToHitAllyActor`), and an enemy (`rollToHit`'s two enemy-as-attacker branches).
- **§1.5**: `backRowMeleeOutgoingMultiplier(delivery, side, position, state)` — the exact SAME `isBackRowCovered` condition, just read from the attacker's own position instead of the defender's: a melee attack FROM a covered back-row position deals 0.70x. Wired into all 3 attacker roles' own damage formulas (`rollPlayerDamageCoreForPipeline`, `allyPlain`, `enemyCore`'s magic/flat x player-target/ally-target — 4 sub-branches).
- **§1.6**: `ENEMY_TARGET_POSITION_FACTORS` (melee: front 1.0/back-uncovered 1.0/back-covered 0.5; ranged: 1.0/1.5/1.5 — favors the back row regardless of cover, since a covered unit gets no reduction against ranged either; spell: neutral, 1.0 everywhere) reshapes `pickEnemyAttackTarget`'s own weighting. The player's own base weight is derived algebraically — `playerWeight = totalWeight * playerShare / (1 - playerShare) * targetPositionFactor(...)` — so that with every factor at 1.0 (nobody covered, the pre-step-3 baseline) the player's realized share reproduces today's `playerTargetShare(totalWeight)` exactly; proven both algebraically and by a 4000-trial statistical test against the real function (`FORM3-PLAYER-SHARE-PRESERVED-WHEN-NO-ONE-IS-COVERED-01`). Exactly one `Math.random()` call is preserved in both the normal and player-downed branches — the same forced-roll parity invariant every other test in this engagement depends on, now explicitly tested (`FORM3-PICK-TARGET-EXACTLY-ONE-RANDOM-CALL-01`).

**Known asymmetries preserved, not completed** (full detail in `tools/combat_asymmetry_register.md`):
- Hadrian's kit-bearing ally attacks (`calculateDamageAllyActor`'s non-`allyPlain` branch, pipeline.js) get neither cover mitigation nor the back-row outgoing penalty — the exact same pre-existing gap as `creature.dmgReduction` itself, which his kit path never applied either. Not given its own `U3`-style switch: this isn't an enemy-kit-vs-ally-shape asymmetry, it's "Hadrian's kit path doesn't compute damage reduction at all," already out of scope for step 3.
- An enemy's counter-Riposte landing on an ally (`applyAndReactReactionOnAlly`, pipeline.js) gets no cover mitigation — that function has no mitigation chain at all today (`dmgInfo.edmg` applied raw), so adding cover there alone would mean inventing new plumbing for a narrow, rare case.

**A real new-feature interaction, not a bug, found and isolated**: `tools/tests/treerules_item3_dodge_chance_ledger.js`'s end-to-end hit-rate test used `stoneback_beetle` as a generic enemy fixture — which turns out to spawn as a 5-member pack (F2,F1,F3,B2,B1), so 2 of the 5 are genuinely covered under step 3 and correctly get +10 Accuracy, pushing the test's measured baseline/with-dodge hit-rate delta from ~0.22 to ~0.13 and failing its `>0.15` threshold. Confirmed by neutralizing `coverAccuracyBonus`/`coverIncomingMitigation`/`backRowMeleeOutgoingMultiplier` to no-ops, which exactly reproduced the pre-step-3 numbers. Not a step-3 bug — fixed by swapping the fixture to `thornhide` (solitary, same `acc: 4` as `stoneback_beetle`, so the baseline hit rate is unchanged) to re-isolate the dodge-only measurement, matching that test's own stated intent.

**New test file** `tools/tests/formation_item3_cover_targeting_ledger.js` (23 tests, registered in `run_all.js`): cover detection (all the edge cases above), the incoming-mitigation gate (melee-only, capped), the accuracy bonus (no delivery gate), the back-row outgoing penalty (melee-only), the full targeting-factor table, `enemyAttackDelivery`'s fallback order, the "+" formation-grid marker, the exactly-one-random-call and player-share-preserved invariants (statistical, against the real `pickEnemyAttackTarget`), and 3 live end-to-end checks against the real pipeline: cover's 0.70x on `mitigateAndApplyHitOnPlayer` (deterministic), the covered player's measurable to-hit improvement via `rollToHitPlayerActor` (statistical), and the back-row attacker penalty's measurable damage reduction via `resolveEnemyAction` (deterministic, using the real `stoneback_beetle` pack layout).

**boss_sweep before/after** (`--rows existing --n 150 --seed 42`, tool defaults otherwise — same convention as steps 1–2, isolating the code diff cleanly; the existing 16-boss roster, alone + asSpawned, across all 5 classes, 160 cells): this is the big one, as expected — **89 of 160 cells moved**, all but 14 upward, none past the 10-point "stop and tell Tyler" line on any SINGLE cell except where noted below.

**Per-class average win rate across all 32 of that class's cells:**

| Class | Before | After | Δ |
| --- | --- | --- | --- |
| Mage | 70.79% | 82.15% | **+11.35pp** |
| Bruise | 70.71% | 79.92% | **+9.21pp** |
| Apothecary | 67.02% | 68.77% | +1.75pp |
| Warrior | 68.12% | 69.56% | +1.44pp |
| Scout | 67.73% | 68.81% | +1.08pp |

**Why Mage/Bruise move so much more than the other three**: those are the only two classes that default to the BACK row themselves (`placementGroupForPlayer`, step 1 — "back only if Mage/Bruise with an element chosen"). With the enemy delivery CSV still unloaded (step 2 — every creature defaults to melee until the Codex confirms it), essentially every incoming hit today is melee, so a Mage/Bruise player sitting behind a front-row ally in their own column is covered against nearly everything that attacks them — a real -30% incoming reduction on most of the damage they'd otherwise take. Warrior/Scout/Apothecary default to the FRONT row, so they're never personally covered; their modest +1-2pp gains come from the targeting table pulling melee attacks away from any covered ally (never the player) and from occasional ally cover reducing ally deaths/injuries enough to matter at the margins. This is the mechanism working exactly as specced, not a bug — but it's a genuinely large, class-skewed defensive swing worth flagging explicitly rather than burying in an aggregate. It should shrink once the enemy delivery CSV loads and a meaningful share of enemies stop defaulting to melee (ranged/spell enemies don't give the covered unit this same incoming-mitigation break).

**Biggest single-cell moves** (full 89-row list in `tools/baselines/formation_step3/`):

| Cell | Before | After | Δ |
| --- | --- | --- | --- |
| arbitarius_commander:asSpawned:mage | 15.33% | 54.67% | +39.33pp |
| militia_warleader:alone:bruise | 28.00% | 66.67% | +38.67pp |
| militia_warleader:asSpawned:bruise | 30.00% | 66.00% | +36.00pp |
| watch_captain:asSpawned:bruise | 21.33% | 57.33% | +36.00pp |
| arbitarius_commander:alone:mage | 9.33% | 44.67% | +35.33pp |
| watch_captain:asSpawned:mage | 31.33% | 66.67% | +35.33pp |
| militia_warleader:asSpawned:mage | 30.00% | 64.67% | +34.67pp |
| ovum_champion:alone:mage | 4.67% | 36.67% | +32.00pp |
| ovum_champion:alone:bruise | 3.33% | 31.33% | +28.00pp |
| ovum_champion:asSpawned:mage | 7.33% | 34.00% | +26.67pp |

Every one of the top movers is Mage or Bruise, all `asSpawned` or `alone` boss fights where the default formation puts the caster behind at least one living ally — consistent with the class-level explanation above, not a separate anomaly per boss.

**The 14 cells that moved DOWN** (none below -6pp, all `asSpawned` pack fights): `watch_captain:asSpawned:scout` (-6.00pp), `watch_captain:asSpawned:apothecary` (-2.67pp), `highway_captain:asSpawned:warrior` (-2.67pp), `bandit_captain:asSpawned:scout` (-2.67pp), `mercenary_commander:asSpawned:scout` (-2.00pp), `free_company_captain:asSpawned:warrior` (-2.00pp), `roadlord:asSpawned:warrior` (-2.00pp), `roadlord:alone:scout` (-1.33pp), `amahri_field_commander:asSpawned:warrior` (-1.33pp), `amahri_field_commander:asSpawned:apothecary` (-1.33pp), `bandit_captain:asSpawned:warrior` (-0.67pp), `highway_captain:alone:bruise` (-0.67pp), `ovum_champion:alone:apothecary` (-0.67pp), `bandit_captain:asSpawned:apothecary` (-0.67pp). Every one is a front-row class fighting a pack boss with its own escort — plausible mirror-image of the same mechanism: an escort member standing behind the boss (or behind another escort member) now gets covered too, so the pack occasionally hits a little harder/more accurately against a front-row player than before. Small and expected, not flagged as a regression.

Suite 996/996 (+23), audit 0 errors / 83 warnings (unchanged).

**Flagged for Tyler**: the Mage/Bruise win-rate jump above is real and large (+9 to +11pp average, individual cells up to +39pp) — not a bug, but worth an explicit sign-off before steps 4-6 build on top of it, since it's driven partly by the enemy delivery CSV still being unloaded (every enemy defaulting to melee inflates how often cover's incoming-mitigation applies). Confirm this is the intended shape of the balance shift before the CSV loads and changes the mix.

**Tyler's answer (accepted 7ce9b3e)**: the swing is the intended shape. It's overstated while every enemy defaults to melee, and cover's -30% gets judged at the milestone run with the delivery CSV loaded, not now.

**Queued for after step 6**: Hadrian's kit-bearing ally attack path (`calculateDamageAllyActor`'s non-`allyPlain` branch, pipeline.js) ignores `creature.dmgReduction` and cover entirely — route it through the same incoming-damage path `allyPlain` uses, with its own test and boss_sweep before/after.

## Step 4 — Target shapes (§1.6, spec v0.2; helpers only, not live)

Built the reusable shape-resolution helpers the spec's own abilities (Impaler, Thundering Charge, Barrage, Storm of Steel, Scattershot) will declare later: `single`, `row`, `frontRow`, `backRow`, `column`, `all`, `random:N`. Nothing loads or declares a shape yet — pure infrastructure, built and tested ahead of the abilities that will use it, per the spec's own "Step 4 is helpers plus tests, not live."

**`engine/formation.js`**, added right after `combatFormationLines`:
- `originSideAndPosition(origin, state)`: derives `{side, position}` from the already-chosen target (`{kind:"player"}`/`{kind:"ally", ally}`/`{kind:"enemy", enemySlot}` — the same shape `pickEnemyAttackTarget`'s own callers already use).
- `sideCombatantsInOrder(state, side)`: every living combatant on `side`, one per occupied position, in §1.6's own output order (front before back, column 1 to 3 — `FORMATION_POSITIONS`' own order). Deliberately **includes** a Fading ally (only dead/empty is excluded) — the opposite of step 3's `playerSideLivingPositions`, which excludes Fading because a Fading ally provides no cover. Two different rules, two different functions, on purpose.
- `isConcealed(unitRef)`: reads an optional `.concealed` flag nothing sets yet — always false today, same "wired so a future source is reachable" shape as every other not-yet-reachable hook this engagement has built. Scoped to the `single` shape only, per the spec's own wording ("aren't candidates for single-target attacks") — a multi-target shape still hits a concealed unit along with everyone else in its area.
- `parseTargetShapeSpec(shape)`: splits `random:N` into `{type:"random", n}`; every other name passes through bare.
- `resolveTargetShape(shape, origin, state)`: the dispatcher. `single` returns `[origin]` (or `[]` if concealed) with no row restriction at all. Every other shape filters `sideCombatantsInOrder`'s output by position (row = origin's own row; frontRow/backRow = that row regardless of origin's row; column = origin's column, front slot then back slot; all = everyone), then de-duplicates on the underlying creature/ally/player reference before returning — the hook for "a multi-position entity resolves once per action," which no creature uses today (confirmed: zero position-spanning fields anywhere in `bestiary.js`) but Rider's own future mount rules (step 5) anticipate one. `random:N` reuses `data/jobs.js`'s own existing shuffle-and-slice idiom (not a new convention) to pick N distinct members, then re-filters against the position-ordered roster so the OUTPUT still comes back front-to-back/column-ordered even though the selection itself is random — the position-order rule applies to every shape, the spec says so without carving out an exception for the random ones.

**New test file** `tools/tests/formation_item4_target_shapes_ledger.js` (18 tests, registered in `run_all.js`): every shape against a full 5-member pack, a partial formation (some slots empty), and a solo/near-empty one; the concealed-single gate; dead-skipped/Fading-included; `random:N`'s distinctness, clamping at 0 and past the pool size, and output ordering; a synthetic multi-position-entity fixture (two roster slots sharing one `creatureObj`) proving the dedupe mechanism itself, ahead of whatever real data shape a future multi-position mount ends up using; and resolution from an ally origin on the player's own side, not just an enemy origin.

Suite 1014/1014 (+18), audit 0 errors / 83 warnings (unchanged). No boss_sweep — the spec says so explicitly ("Step 4 is helpers plus tests, not live"), and nothing in the live game calls `resolveTargetShape` yet.

**Flagged for Tyler**: none. The one open design question — how a future multi-position entity would actually be represented in the data model (two roster slots sharing one `creatureObj`, vs. one slot with a `positions` array) — doesn't need an answer today; `resolveTargetShape`'s dedupe is written to collapse correctly under the first shape and documented as not yet handling the second, since no creature needs either one yet.

**Found and fixed while building step 4/5's tests**: every test across `formation_item3_cover_targeting_ledger.js`, `formation_item4_target_shapes_ledger.js`, and the new `formation_item5_reposition_ledger.js` that used `startCombat(s, "stoneback_beetle", 20)` as a 5-member-pack fixture did so WITHOUT seeding the sandbox's RNG first. `startCombat` internally calls `rollEncounterGroup` (`creaturetags.js`), which rolls real `Math.random()` for any non-`solitary` `spawnGroup` creature — confirmed by a 200-trial sample (197 runs gave the expected 5-member pack, 3 gave a 4-member one). This had been silently passing on luck; a full-suite run surfaced it as a one-off failure in an already-committed step-4 test. Fixed by adding `sb.seedRandom(1)` (confirmed to reproduce the expected F2/F1/F3/B2/B1 layout) immediately before every such `startCombat` call across all three files. Re-ran each file standalone 5x and the full suite 3x after the fix — stable every time.

## Step 5 — Moving (§1.7, spec v0.2; helpers only, not live)

Built the shared move/swap mechanic the spec's own abilities (Slip, Wheel and Strike, Passing Strike, Shunt, Drag Through, Collapse the Lines) will call later. None of those abilities exist in `js/data/*.js` yet — confirmed by grep — so, per the spec's own "Step 5 is live only through abilities," this is pure helper infrastructure, same unreachable-until-an-ability-exists shape as step 4, and for the same reason not in the boss_sweep list. No new player-facing command was added — Reposition is specced as an ability-driven action, not a standalone verb.

**`engine/formation.js`**, added right after step 4's `resolveTargetShape`:
- `unitSide(unit)`, `getUnitPosition(unit, state)`, `setUnitPosition(unit, position, state)`: small generic accessors over the same `{kind, ...}` origin shape step 4 already uses.
- `isMultiPositionEntity(unitRef)`: reads an optional `.multiPositionMount` flag nothing sets yet — always false today (confirmed: zero position-spanning fields anywhere in `bestiary.js`; Rider creatures are explicitly documented as one combat entity, no separate positional mount). Same "wired for a future source" pattern as `isConcealed`.
- `moveOrSwapPosition(unit, targetPosition, state)`: the one mechanic behind both voluntary Reposition and forced movement (Shunt/Drag Through/Collapse the Lines). Fails cleanly (`{ok:false}`) on an unrecognized position, a no-op move to the mover's own position, or a mover with no position at all. If the target is free, moves the mover there. If occupied, swaps both units' positions — "moving into a full row swaps places with an occupant of that row," exactly as specced. The Rider exception: if the move (or the resulting swap) would change the ROW of a unit flagged `isMultiPositionEntity`, on either side of the move, it fails instead — "on a multi-position mount, abilities that change your own row can't be used." An ordinary unit with no flag set is never blocked. "Uses the turn" and the free-move flag (Slip/Wheel and Strike/Passing Strike) are deliberately NOT this function's concern — that's the future ability's own action-economy field, the same pattern `delivery` and target `shape` already follow by living on the action object rather than on the position-math helpers themselves.
- **"After any move, recompute cover" is automatically satisfied**: cover (`isBackRowCovered` and everything built on it) is derived live from current positions every time it's called, with no caching anywhere. Proven directly (`FORM5-COVER-RECOMPUTES-IMMEDIATELY-AFTER-A-MOVE-01`): cover reads false before a move, true immediately after, through the real `isBackRowCovered`, no separate "recompute" step needed.
- Enemies don't reposition themselves in v0.2 — `moveOrSwapPosition` is side-agnostic and works identically on the enemy side (tested), but nothing calls it for an enemy today; that's for a future enemy-AI or scripted-ability hook.

**New test file** `tools/tests/formation_item5_reposition_ledger.js` (12 tests, registered in `run_all.js`): free move, swap with an occupant (both sides updated), an invalid position, a same-position no-op, a mover not on the field, the mechanic working identically on the enemy side (free move + swap), side independence (a player-side move never touches enemy positions), the live cover-recompute round-trip, the Rider exception blocking the mover's own row change (while still permitting an in-row move), the Rider exception blocking a swap that would force the OCCUPANT into a new row, confirmation the exception is opt-in (no flag = free row change), and `isMultiPositionEntity`'s always-false default.

Suite 1026/1026 (+12), audit 0 errors / 83 warnings (unchanged). No boss_sweep — the spec says so explicitly ("Step 5 is live only through abilities"), and nothing in the live game calls `moveOrSwapPosition` yet.

**Flagged for Tyler**: none. "Uses the turn vs. free" is left entirely to whichever future ability calls this — `moveOrSwapPosition` itself has no opinion on action economy, matching how `delivery`/`shape` already work.
