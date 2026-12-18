/*
 * FRAGMENTA — Professions (Knowledge removal item 6b, Category A)
 * The profession-RANK system itself (what each rank of Artificing,
 * Medicine or Beast Handling actually unlocks) isn't built yet — this
 * is only the registry of profession ids/names/SKL codes the skill-
 * point economy (engine/state.js's skillPoints/professionRanks) spends
 * against. "Any others gated on Knowledge" (the spec's own phrase) have
 * no real code today either (tools/knowledge_inventory.js's Category A
 * count is 0) -- nothing to add here until Player Skills builds them.
 */
const PROFESSIONS = {
  artificing: { name: "Artificing", sklId: "SKL-003" },
  medicine: { name: "Medicine", sklId: "SKL-007" },
  beastHandling: { name: "Beast Handling", sklId: "SKL-008" },
};
// "Sized so a level-25 character can max three professions" (Tyler, 18
// Dec) -- 3 professions x 5 ranks x 1 point/rank = 15, exactly the
// total skillPointsEarnedAtLevel(25) grants (state.js). Not a
// coincidence to preserve separately; if either number changes, the
// other needs re-deriving from it.
const PROFESSION_MAX_RANK = 5;
