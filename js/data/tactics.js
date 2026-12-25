/*
 * FRAGMENTA — Tactical Skills
 * The old Knowledge-gated Feint/Decoy/Ambush/Disarm tactics (Warrior/
 * Scout's pre-ability-tree combat kit) were removed per Tyler's Tier 1
 * item 1 call (24 Dec): both classes now work entirely through their
 * ability trees' learned actives, the same as every other class
 * already did, with no legacy fallback. Skirmisher's own "feint"/
 * "decoy" tree nodes and Lancer's own "disarm" tree node are the real,
 * class-tree-native replacements -- unrelated code, unaffected by this
 * removal.
 *
 * Apothecary's own separate Knowledge-gated kit (APOTHECARY_ABILITIES
 * -- Rousing Tonic/Field Triage/Fortify/Clear Focus/Fleet Step/Steady
 * Grip) was removed the same way, in a second pass the same day (24
 * Dec): "all Knowledge gated skills from the legacy need to be removed
 * in their entirety," Tyler's own ruling, restated after it came up a
 * second time (once for the Rousing Tonic/Fortify/Field Triage id
 * overlap with Tonics/Remedies tree nodes crowding those trees' own
 * Toxins-branch actives out of the sim's per-round priority order --
 * abilityUses audit, task #35). Apothecary now works entirely through
 * Remedies/Tonics/Toxins' learned actives, same as every other class.
 * This file is kept present (loaded via a plain <script> tag in
 * index.html, not a require()) rather than deleted outright, since
 * removing it has no benefit over leaving it as this header alone.
 */
