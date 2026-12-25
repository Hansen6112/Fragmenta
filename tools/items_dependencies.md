# Combat-engine dependencies on Items/content authoring

Mechanics that are real, dispatched, and tested on the engine side, but
stay dormant in actual play because the item DATA they read has no
reviewed values loaded yet. Each is flagged in its own commit message
and in a code comment at its read site; this file exists so the gap
stays visible without having to find that commit again. Add a row here
whenever a tree/engine item ships ahead of the Codex-reviewed data it
needs, same discipline `tools/combat_asymmetry_register.md` uses for
path-difference gaps.

| Gap | Blocks | Read site | Status |
|---|---|---|---|
| No chest item in `js/data/items.js` declares `armorWeight` ("light" or "heavy") | Skirmisher's Light Step/Sidestep (`isWearingLightArmor`), Juggernaut's Iron Hide (`isWearingHeavyArmor`) -- all three permanently inactive in both the sim and real play | `js/data/equipment.js` (`isWearingLightArmor`/`isWearingHeavyArmor`), flagged 23/24 Dec in the Skirmisher/Juggernaut commit messages, restated 25 Dec (Tyler) | **Open.** `weaponCategory` had a reviewed CSV (`weapon-category-candidates/weapons.csv`) before any tree needed it; `armorWeight` has no such candidates file yet. Needs Items to review and load light/heavy weight onto chest items -- not guessed at here with invented data. |
