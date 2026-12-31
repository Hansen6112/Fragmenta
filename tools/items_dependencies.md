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
| No chest item in `js/data/items.js` declares `armorWeight` ("light" or "heavy") | Skirmisher's Light Step/Sidestep (`isWearingLightArmor`), Juggernaut's Iron Hide (`isWearingHeavyArmor`) -- all three permanently inactive in both the sim and real play | `js/data/equipment.js` (`isWearingLightArmor`/`isWearingHeavyArmor`), flagged 23/24 Dec in the Skirmisher/Juggernaut commit messages, restated 25 Dec (Tyler) | **Closed 31 Dec 2026 (Bug 15).** `armor-weight-candidates/chests.csv` generated (`tools/generate_armor_weight_candidates.js`, keyword match against each chest item's name) and loaded (`tools/load_armor_weight_content.js`) onto 172 of 208 chest items -- the 165 high-confidence and 7 medium-confidence rows, the latter hand-checked against each item's own def bonus (the three "Mantle of..." items were corrected from the generator's "light" guess to "heavy": def 7/8/10, reading as heavy plate despite the name). The remaining 36 rows (ambiguous by name alone: "Commander Armor", "Veteran Legion Armor V1/V2/V3", "blood oak brigandine", etc.) were left untagged by Tyler's own call -- neither gate fires for those specific items until someone reviews them by hand, same as any item that simply doesn't match. |
