/*
 * FRAGMENTA — Tactical Skills
 * The old Knowledge-gated Feint/Decoy/Ambush/Disarm tactics (Warrior/
 * Scout's pre-ability-tree combat kit) were removed per Tyler's Tier 1
 * item 1 call (24 Dec): both classes now work entirely through their
 * ability trees' learned actives, the same as every other class
 * already did, with no legacy fallback. Skirmisher's own "feint"/
 * "decoy" tree nodes and Lancer's own "disarm" tree node are the real,
 * class-tree-native replacements -- unrelated code, unaffected by this
 * removal. Apothecary's own separate kit below (APOTHECARY_ABILITIES)
 * was never part of this system either.
 */

// Apothecary's own Knowledge-gated kit — six abilities, all castable on
// yourself or a living ally (engine/combat.js's useApothecaryAbility).
// `stat` is null for Field Triage (a cleanse, not a stat buff). `allyStat`
// is only set where the ally-cast targets a different stat than the
// self-cast one — Fleet Step's Speed has no ally consumer at all (allies
// have no speed-based turn order in this engine), so cast on an ally it
// grants Agility instead, for survivability rather than a no-op.
// Every Apothecary ability's own shape -- no target, no hit roll, no
// damage, castable on self or a living ally. useApothecaryAbility
// (combat.js) already dispatches generically off this very table
// (knowledgeReq/cooldown/stat/allyStat/cleanse), with no per-ability
// branching to remove -- this declares the shape for the audit (P2) and
// the coverage table.
const APOTHECARY_ACTION_SHAPE = { actorKinds: ["player"], actionType: "apothecary", targeting: "selfOrAlly", toHit: "none", damage: null };

const APOTHECARY_ABILITIES = {
  rousing_tonic: {
    name: "Rousing Tonic",
    knowledgeReq: 6,
    cooldown: 3,
    stat: "atk",
    description: "A bitter draught that quickens the blood — +Attack (scales with Knowledge) for 3 turns, cast on yourself or an ally.",
    action: APOTHECARY_ACTION_SHAPE,
  },
  field_triage: {
    name: "Field Triage",
    knowledgeReq: 9,
    cooldown: 4,
    stat: null,
    cleanse: true,
    description: "Fast, practiced hands clear whatever's clinging to you or an ally, mid-fight — cleanses all active statuses on the target.",
    action: APOTHECARY_ACTION_SHAPE,
  },
  fortify: {
    name: "Fortify",
    knowledgeReq: 11,
    cooldown: 3,
    stat: "def",
    description: "Brace yourself or an ally with a surge of applied know-how — +Defense (scales with Knowledge) for 3 turns.",
    action: APOTHECARY_ACTION_SHAPE,
  },
  clear_focus: {
    name: "Clear Focus",
    knowledgeReq: 13,
    cooldown: 3,
    stat: "acc",
    description: "Steady the hands and sharpen the eye — +Accuracy (scales with Knowledge) for 3 turns, cast on yourself or an ally.",
    action: APOTHECARY_ACTION_SHAPE,
  },
  fleet_step: {
    name: "Fleet Step",
    knowledgeReq: 16,
    cooldown: 3,
    stat: "spd",
    allyStat: "agi",
    description: "A tonic that lightens the feet — +Speed (scales with Knowledge) for 3 turns cast on yourself, or +Agility cast on an ally, who has no use for the former.",
    action: APOTHECARY_ACTION_SHAPE,
  },
  steady_grip: {
    name: "Steady Grip",
    knowledgeReq: 15,
    cooldown: 3,
    stat: "agi",
    description: "Calms the nerves, firms the footing — +Agility (scales with Knowledge) for 3 turns, cast on yourself or an ally.",
    action: APOTHECARY_ACTION_SHAPE,
  },
};

function unlockedApothecaryAbilities(state) {
  return Object.keys(APOTHECARY_ABILITIES).filter((id) => state.knowledge >= APOTHECARY_ABILITIES[id].knowledgeReq);
}
