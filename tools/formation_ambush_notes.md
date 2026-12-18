# Formation, ranged attacks and Ambush — build notes

Spec: "Fragmenta: Formation, ranged attacks and the Ambush system, spec v0.1" (18 Dec, Tyler-approved for build, starting values + both open questions resolved per Tyler's 18 Dec follow-up). Build order is Part 4, steps 1–6, one commit per step, suite/audit green at every commit, boss_sweep before/after on every live step (2, 3, 6).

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
