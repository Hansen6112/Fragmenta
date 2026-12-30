/*
 * FRAGMENTA -- which gear the C# engine can handle, for the exporter and the
 * recorder. engine-cs refuses to equip anything else.
 */
// Rebuilt in C#: must match PortedEffects in engine-cs Equipment.cs.
const PORTED_EFFECTS = [
  "guarded_strike", "opening_reach", "crushing_impact", "executioner", "armor_crack", "deep_cut", "regrowth", "hunters_instinct",
  "momentum", "perfect_balance", "corrosionproof", "riposte",
];
// These change nothing in the fights ported so far: they are about travel,
// shops, abilities, elements, or enemies and statuses that aren't ported.
// Move one to the list above when what it affects is ported.
const INERT_EFFECTS = [
  "trailwise", "merchants_eye", "stalwart", "heatproof", "spell_ward", "tactical_memory", "brace", "ambush_sense", "surefooted",
  "patient_aim", "feinting_edge", "elemental_focus", "conduit_ease", "coldproof", "surging_conduit", "ambush_mastery", "iron_will",
  "concussion_guard", "overwhelming_force", "second_wind", "spell_echo", "rivers_favor", "conduit_mastery",
];
// The number of pieces at which a set does more than add to stats, or null.
function firstUnportedTier(set) {
  const tiers = Object.keys(set.bonuses).map(Number).sort((a, b) => a - b);
  if (set.exclusive) return tiers[0];
  const tier = tiers.find((t) => set.bonuses[t].special || set.bonuses[t].effects);
  return tier == null ? null : tier;
}
const effectsPorted = (item) => (item.effects || []).every((e) => PORTED_EFFECTS.includes(e) || INERT_EFFECTS.includes(e));

module.exports = { PORTED_EFFECTS, INERT_EFFECTS, firstUnportedTier, effectsPorted };
