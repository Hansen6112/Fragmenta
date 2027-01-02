/*
 * FRAGMENTA -- which gear the C# engine can handle, for the exporter and the
 * recorder. engine-cs refuses to equip anything else.
 */
// Rebuilt in C#: with the four lists below, must match PortedEffects in engine-cs Equipment.cs.
const PORTED_EFFECTS = [
  "guarded_strike", "opening_reach", "crushing_impact", "executioner", "armor_crack", "deep_cut", "regrowth", "hunters_instinct",
  "momentum", "perfect_balance", "corrosionproof", "riposte",
  "hamstring", "last_stand", "blood_debt", "unbreakable", "execution_protocol", "living_steel", "temporal_echo", "guardian_spirit", "soul_leech",
  "unsettling", "weavers_insight",
];
// The same, for those that only matter with a companion.
const PARTY_EFFECTS = ["sang_cu_ie010_officers_intercession", "sang_sec_ie005_gatekeepers_stand", "sang_sec_ie010_protective_intercession"];
// The same, for those that only matter to elemental abilities.
const SPELL_EFFECTS = [
  "elemental_focus", "conduit_ease", "surging_conduit", "spell_echo", "rivers_favor", "conduit_mastery", "brace", "patient_aim",
  "feinting_edge", "arcane_overflow", "precision_formula", "twin_rivers", "arcane_convergence", "world_walker", "trailblazer",
  "seedbearer", "living_forge", "hourglass_reserve", "swift_passage", "eureka", "river_harmony",
];
// The same, for those that only matter to abilities from trees.
const TREE_EFFECTS = ["perfect_recall", "tactical_memory", "perfect_timing", "master_strategist", "evasive_guard"];
// The same, for those that only pieces of a Divine Regalia have.
const REGALIA_EFFECTS = [
  "living_current", "rooted_resolve", "flourishing_soul", "natures_persistence", "endless_bloom", "between_worlds", "passing_whisper", "soul_ledger",
  "foreseen_strike", "every_choice_matters", "guided_footsteps", "worthy_challenge", "unbroken_line", "battle_tempered", "victors_momentum", "clash_of_steel",
  "rally_the_line", "endless_study", "prepared_response", "expanding_mind", "archive_eternal", "compassions_grace", "shared_burden", "unwavering_devotion",
  "faithful_heart", "calming_presence", "love_endures", "loaded_dice", "fortunes_favor", "winds_of_change", "unlikely_outcome", "never_where_expected",
  "stones_patience", "unyielding_wall", "bedrock", "ordered_mind", "lasting_foundation", "momentum_unbound", "open_road", "wanderers_reward",
  "tempered_steel", "reinforced", "work_refines", "master_craftsman", "flowing_waters", "cleansing_current", "adaptive_tide", "mercys_gift",
  "patient_current", "calm_waters", "borrowed_seconds", "timeless_guard", "perfect_memory", "unhurried_step",
];
// These change nothing in the fights ported so far: they are about travel,
// shops, or abilities, enemies and statuses that aren't ported.
// Move one to the list above when what it affects is ported.
const INERT_EFFECTS = [
  "trailwise", "merchants_eye", "stalwart", "heatproof", "spell_ward", "ambush_sense", "surefooted",
  "coldproof", "ambush_mastery", "iron_will", "concussion_guard", "overwhelming_force", "second_wind",
  // Only against elites and bosses, or only for actions other than attacking.
  "kingslayer", "evasive_release",
  // A third element, which isn't ported, or enemies that use magic.
  "conduit_ascendant", "adaptive_ward", "mirror_soul",
  // Nothing in js/ reads these.
  "titans_endurance", "fatewoven", "gentle_crossing", "rest_eternal", "calm_beyond_fear", "redirected_fate", "threads_intertwined",
  "double_or_nothing", "grounded", "unbound_spirit", "crafted_perfection", "moment_preserved",
  // The game gives these to enemies only: they do nothing when the player wears them.
  "dra_e01_ice_forged_edge", "dra_e02_unshaken_command", "dra_e03_flowing_guard", "dra_e04_unbroken_grip", "dra_e05_sure_foundation",
  "dra_e06_executioners_seal", "dra_e07_unquenched_focus", "dra_e08_ashward", "dra_e09_black_ice_reserve", "dra_e10_venom_tempering",
  "sang_cu_ie001_light_fingers", "sang_cu_ie002_marked_target", "sang_cu_ie003_serrated_opening", "sang_cu_ie004_spoils_of_the_road",
  "sang_cu_ie005_hidden_compartments", "sang_cu_ie006_smugglers_guard", "sang_cu_ie007_duelists_measure", "sang_cu_ie008_handlers_resilience",
  "sang_cu_ie009_hunters_call", "sang_cu_ie011_commanders_poise", "sang_cu_ie012_tyrants_edge",
  "sang_cu_ie013_conquerors_resolve", "sang_mil_ie001_hardened_formation", "sang_mil_ie002_field_salvage", "sang_mil_ie003_calculated_aim",
  "sang_mil_ie004_reconnaissance_insight", "sang_mil_ie005_decisive_impact", "sang_mil_ie006_boarding_discipline", "sang_mil_ie007_officers_bearing",
  "sang_mil_ie008_imperial_authority", "sang_sec_ie001_merchants_inspection", "sang_sec_ie002_roadwise_records", "sang_sec_ie003_customs_appraisal",
  "sang_sec_ie004_watchmans_resilience", "sang_sec_ie006_evidence_assessment", "sang_sec_ie007_duelists_bulwark",
  "sang_sec_ie008_civic_credentials", "sang_iag_ie001_pathfinders_eye", "sang_iag_ie002_contractors_endurance",
  "sang_iag_ie003_measured_aim", "sang_iag_ie004_company_standard", "sang_iag_ie005_arena_recognition", "sang_iag_ie006_champions_poise",
  "sang_iag_ie007_concealed_edge", "sang_iag_ie008_toxic_preparation", "sang_iag_ie009_beastkeepers_instinct", "sang_iag_ie010_rallying_standard",
];
// What sets do besides adding to stats: `special` or `effects` in js/data/sets.js.
// Each of these is read somewhere in engine-cs.
const PORTED_SET_BONUSES = [
  "vaeloris_natures_grace", "vaeloris_forest_guardian", "thraekor_forgeborn", "norrvael_silent_hunter", "legion_shield_wall", "hold_the_line",
  "vanguard_crushing_135", "vanguard_executioner_40", "siegecorps_armorcrack_4", "contracthunter_executioner_40", "vanguard_momentum",
  "masterappraiser_loot_120", "ashforged_crushing_140", "stonewarden_first_hit_75", "heartwood_regrowth_10", "heartwood_vitality",
  "whitewatch_riposte_75", "whitewatch_riposte_def", "drakehunter_executioner_40", "carapace_adaptation", "elderbark_regrowth_10",
  "elderbark_survive_1hp", "bonecaller_deepcut_35", "bleed_exploitation", "stonewarden_brace_5",
];
// The same, for those that only matter to elemental abilities.
const SPELL_SET_BONUSES = [
  "kabal_elemental_focus_115", "kabal_river_mastery", "legion_disciplined_formation", "siegecorps_brace_atk", "novitiate_focus_112",
  "novitiate_free_first_cast", "conduitmaster_ease_40", "conduitmaster_surging_twice", "leviathan_water_heal_75", "prekabal_focus_120",
  "fragmenta_surging_twice", "fragmenta_tag_override", "prekabal_generic_synergy_140",
];
// The same, for those that only matter to abilities from trees.
const TREE_SET_BONUSES = ["examiner_tacticalmemory_50", "firstkingdom_tacticalmemory_50", "firstkingdom_cooldowns"];
// The same, for the twelve Divine Regalia.
const REGALIA_SET_BONUSES = [
  "blessing_of_renewal", "overflowing_life", "avatar_of_bloom", "blessing_of_acceptance", "mercy_of_the_veil", "avatar_of_passing",
  "blessing_of_guidance", "threads_of_consequence", "avatar_of_fate", "blessing_of_valor", "commanding_presence", "avatar_of_war",
  "blessing_of_insight", "universal_understanding", "avatar_of_knowledge", "blessing_of_compassion", "heartward_bond", "avatar_of_devotion",
  "blessing_of_fortune", "twist_of_fate", "avatar_of_chaos", "blessing_of_stone", "walls_endure", "avatar_of_endurance",
  "blessing_of_freedom", "ever_forward", "avatar_of_freedom", "blessing_of_creation", "avatar_of_creation", "blessing_of_the_tide",
  "endless_current", "avatar_of_renewal", "blessing_of_the_hour", "keeper_of_history", "avatar_of_time",
];
const INERT_SET_BONUSES = [
  // Nothing in js/ reads this.
  "perfected_craft",
  "thraekor_heatproof_immunity", "sahrimor_merchants_eye_10", "sahrimor_trailwise_20", "master_merchant", "norrvael_ambush_sense_50",
  "scoutcorps_trailwise_20", "scoutcorps_ambush_170", "examiner_spellward_20",
  "riverwarden_spellward_20", "riverwarden_resist_magic", "mugamiirsafor_merchantseye_10",
  "mugamiirsafor_contract_10", "courier_trailwise_20", "courier_travel_75", "masterappraiser_merchantseye_15", "ashforged_heatproof_immunity",
  "canopyranger_ambushsense_50", "canopyranger_ranged_130", "sandstrider_heatproof_trailwise", "sandstrider_contract_10",
  "tidemerchant_merchantseye_10", "tidemerchant_jobgold_5", "stormwatch_spellward_20", "storm_barrier", "lizardfolk_corrosionproof_full",
  "marsh_survivor", "dragonslayer", "queencarapace_corrosionproof_stalwart", "leviathan_coldproof_spellward",
];
const setBonuses = (tier) => [...(tier.special ? [tier.special] : []), ...(tier.effects || [])];
// The number of pieces at which a set does something that isn't ported, or null.
function firstUnportedTier(set) {
  const tiers = Object.keys(set.bonuses).map(Number).sort((a, b) => a - b);
  if (set.exclusive) return tiers[0];
  const tier = tiers.find((t) => setBonuses(set.bonuses[t]).some((b) => !PORTED_SET_BONUSES.includes(b) && !SPELL_SET_BONUSES.includes(b) && !TREE_SET_BONUSES.includes(b) && !REGALIA_SET_BONUSES.includes(b) && !INERT_SET_BONUSES.includes(b)));
  return tier == null ? null : tier;
}
// Without what only a Divine Regalia has, so that older plans for fights still choose the same items.
const isOrdinary = (item) => (item.effects || []).every((e) => [...PORTED_EFFECTS, ...PARTY_EFFECTS, ...SPELL_EFFECTS, ...TREE_EFFECTS, ...INERT_EFFECTS].includes(e));
const effectsPorted = (item) => (item.effects || []).every((e) => REGALIA_EFFECTS.includes(e) || isOrdinary({ effects: [e] }));

// Rebuilt for companions: must match CompanionPortedEffects in Equipment.cs.
const COMPANION_PORTED_EFFECTS = [
  "guarded_strike", "opening_reach", "executioner", "hunters_instinct", "riposte", "temporal_echo", "guardian_spirit",
  "brace", "feinting_edge", "tactical_memory",
];
// These do something for a companion, but aren't ported. Each is on one item.
const COMPANION_UNPORTED_EFFECTS = [
  "calming_presence", "every_choice_matters", "foreseen_strike", "guided_footsteps", "lasting_foundation", "never_where_expected", "rally_the_line",
  "rooted_resolve", "timeless_guard", "work_refines",
  "sang_cu_ie010_officers_intercession", "sang_sec_ie005_gatekeepers_stand", "sang_sec_ie010_protective_intercession",
];
// Anything else a companion wears changes nothing in the fights ported so far.
const companionInertEffects = (all) => all.filter((e) => !COMPANION_PORTED_EFFECTS.includes(e) && !COMPANION_UNPORTED_EFFECTS.includes(e));
// Sets add no stats for a companion, only their other bonuses. `god` is a Divine Regalia.
const companionFirstUnportedTier = (set) => (set.exclusive || set.god ? Math.min(...Object.keys(set.bonuses).map(Number)) : null);

module.exports = { COMPANION_PORTED_EFFECTS, companionInertEffects, companionFirstUnportedTier, PORTED_EFFECTS, PARTY_EFFECTS, SPELL_EFFECTS, TREE_EFFECTS, REGALIA_EFFECTS, INERT_EFFECTS, PORTED_SET_BONUSES, SPELL_SET_BONUSES, TREE_SET_BONUSES, REGALIA_SET_BONUSES, INERT_SET_BONUSES, setBonuses, firstUnportedTier, isOrdinary, effectsPorted };
