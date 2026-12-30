// Phase 4: the reference player learns abilities as data (17 Dec
// handoff, item 2). Plain Node ledger (no Playwright) -- requires the
// real sandboxed engine via sim_common.js's buildSandbox, same as the
// other sim-backed ledgers.
//
// Two things to prove, per the handoff's own "Done when":
//   1. The data-driven sensibleClassAction (tools/sim/reference_policy.js
//      + sim_common.js's evaluator helpers) ports today's behavior
//      EXACTLY. The now-deleted hand-coded version was proven
//      byte-for-byte equivalent across 1000 simulated fights / 3712
//      decision points (all 5 classes x 8 levels x 5 anchors x 5 seeds,
//      0 mismatches) before it was removed; the frozen sequences below
//      pin that same, now-sole implementation's behavior going forward
//      as a permanent regression check.
//   2. Adding an ability is one row in the table, no sim code change --
//      proven by temporarily prepending a dummy row (reusing the real
//      "decoy" ability under a NEW condition) and confirming the
//      reference player picks it up purely from data.
const { buildSandbox } = require("../sim/sim_common.js");
const { REFERENCE_POLICY } = require("../sim/reference_policy.js");

const ledger = [];
function record(code, description, fn) {
  let passed = false, errors = 0, detail = null;
  try {
    const ok = fn();
    passed = ok && typeof ok === "object" && "pass" in ok ? !!ok.pass : !!ok;
    detail = ok;
  } catch (e) {
    errors++;
    detail = { error: e.message, stack: (e.stack || "").split("\n").slice(0, 5).join(" / ") };
  }
  ledger.push({ code, description, pass: passed && errors === 0, errors, detail });
}

// A fixed 4-5 round sweep per class, same anchor/level/seed, recording
// which ability (if any) sensibleClassAction picks each round while the
// fight is driven forward exactly as runFightSensible's own loop does
// (picked.fn() with no args > basic attack). Captured once from the
// current (sole, data-driven) implementation and frozen here.
const GOLDEN_SWEEPS = {
  // Tier 1 item 1 (24 Dec): re-frozen now that TACTICS (Feint's own
  // Knowledge-gated form, what this plain L12-no-build sweep used to
  // reach) is gone with no fallback -- Skirmisher's tree Feint is the
  // only way to know "feint" now, and this sweep applies no ability-
  // tree build, so sensibleClassAction never picks anything here
  // anymore; the player (no Feint damage bonus to lean on either) dies
  // to bandit_warlord before either sweep reaches its old length, which
  // is why these two are shorter than before. (30 Dec: on calculator stats
  // the warlord also ends the Warrior's fight after one round.)
  warrior: [null],
  scout: [null],
  // Apothecary's own Knowledge-gated APOTHECARY_ABILITIES table
  // (rousing_tonic/fortify/field_triage/clear_focus/fleet_step/
  // steady_grip) was removed the same way Tactics was (second pass,
  // same day, 24 Dec) -- at L12 with no ability-tree build, the fresh
  // player now knows NOTHING (Remedies/Tonics/Toxins' own tree nodes,
  // mending_draught/panacea/bracing_salve/venom_vial/..., all require a
  // real ability-tree build, same as every other class), so every
  // round is a plain basic attack (null) -- same pattern as warrior/
  // scout above, covered instead by apothecary_remedies/tonics/
  // toxins_ledger.js's own tier-gate/active tests. Only one round
  // deep, unlike warrior/scout's three: apothecary's growthMult (atk
  // 0.65) leaves it too weak to survive bandit_warlord for longer on a
  // plain, buildless L12 loadout.
  apothecary: [null],
  // Mage/Bruise's own $primaryElement fallback row (the pre-tree basic
  // Magic attack) was dropped from REFERENCE_POLICY (Tyler, 25 Dec item
  // 3) -- with no ability-tree build applied, this fresh L12 player now
  // knows nothing either, same "every round is a plain basic attack
  // (null)" reasoning as warrior/scout/apothecary above, not a
  // mage-specific regression.
  mage: [null],
  bruise: [null],
};

function runSweep(sb, cls, anchor, L, seed, rounds) {
  sb.seedRandom(seed);
  const s = sb.makePlayer(cls, L);
  sb.equipPlayer(s, L, sb.gearFor);
  sb.G("setForcedAmbushState")("none"); // Formation/Ambush spec v0.2 step 6 -- this fixture is a frozen action-sequence sweep, not an ambush measurement; a live roll would shift the seeded stream
  sb.G("startCombat")(s, anchor, L);
  const keys = [];
  let n = 0;
  while (s.combat && (s.health > 0 || s.playerDowned) && n < rounds && s.combat.enemies.some((e) => e.alive && e.hp > 0)) {
    if (s.playerDowned) { sb.G("resolveDownedRound")(s); n++; continue; }
    const picked = sb.sensibleClassAction(s, cls);
    keys.push(picked ? picked.key : null);
    if (picked) picked.fn();
    else sb.G("playerAttack")(s);
    n++;
  }
  return keys;
}

for (const [cls, expected] of Object.entries(GOLDEN_SWEEPS)) {
  record(
    `P4RP-FROZEN-SWEEP-${cls.toUpperCase()}-01`,
    `${cls}'s data-driven sensibleClassAction matches its frozen action sequence (anchor=bandit_warlord, L=12, seed=7) -- the sim code's own behavior, pinned against regression now that the hand-coded version is gone`,
    () => {
      const sb = buildSandbox();
      const keys = runSweep(sb, cls, "bandit_warlord", 12, 7, expected.length);
      return { pass: JSON.stringify(keys) === JSON.stringify(expected), keys, expected };
    }
  );
}

record("P4RP-DUMMY-ROW-DRIVES-CHOICE-01", "a brand-new row, prepended to REFERENCE_POLICY.warrior with no sim code change, wins priority once its own condition holds -- proves the table is genuinely data-driven, not just sufficient for today's four classes' rows", () => {
  const sb = buildSandbox();
  sb.seedRandom(7);
  const s = sb.makePlayer("warrior", 12);
  sb.equipPlayer(s, 12, sb.gearFor);
  sb.G("setForcedAmbushState")("none"); // same reasoning as runSweep above
  sb.G("startCombat")(s, "bandit_warlord", 12);
  if (!s.combat) return { pass: false, reason: "combat did not start" };
  // Tier 1 item 1 (24 Dec): this used to reuse "decoy" -- TACTICS
  // (decoy's own Knowledge-gated form) is gone with no fallback, and
  // "decoy" is now a Skirmisher-only tree node a plain warrior can
  // never know, so it can no longer stand in here. Nor can
  // "rousing_tonic" anymore -- APOTHECARY_ABILITIES (its own
  // Knowledge-gated form) was removed the same way in a second pass the
  // same day, and it's now a Tonics-only tree node too. "fire" (a real,
  // still-Knowledge-gated ELEMENT_ABILITIES id) plays the same role:
  // bump Knowledge so every real row is known, isolating the
  // test to priority + condition evaluation, which is what this test is
  // actually about. Force the player below 50% HP and prepend a dummy
  // row reusing "fire" under a brand-new condition never used
  // by today's real rows -- it should now win priority purely because
  // it's first in the list and its condition holds, with zero changes
  // to sim_common.js.
  s.knowledge = 20;
  s.health = Math.floor(s.maxHealth * 0.4);
  const dummyRow = { ability: "fire", requiresHostileEnemy: true, condition: { type: "selfHpBelow", pct: 0.5 } };
  REFERENCE_POLICY.warrior.unshift(dummyRow);
  let picked;
  try {
    picked = sb.sensibleClassAction(s, "warrior");
  } finally {
    REFERENCE_POLICY.warrior.shift(); // restore the real table unconditionally, even on failure
  }
  return { pass: !!picked && picked.key === "fire", picked: picked && picked.key };
});

record("P4RP-CONDITION-NOPENDINGBUFF-PLURAL-FIELDS-01", "Scout class trees (23 Dec): noPendingBuff's plural `fields` form reports true only when EVERY listed field is falsy -- Skirmisher's tree Feint (pendingNextAttackBuff) and the legacy tactic (nextAttackBonus) share one row now", () => {
  const sb = buildSandbox();
  const sNeither = { combat: { player: {} } };
  const sLegacyOnly = { combat: { player: { nextAttackBonus: 0.6 } } };
  const sTreeOnly = { combat: { player: { pendingNextAttackBuff: { pct: 0.6 } } } };
  const fields = ["nextAttackBonus", "pendingNextAttackBuff"];
  const holdsWhenNeither = sb.referenceConditionHolds(sNeither, { type: "noPendingBuff", fields });
  const notWhenLegacyPending = sb.referenceConditionHolds(sLegacyOnly, { type: "noPendingBuff", fields });
  const notWhenTreePending = sb.referenceConditionHolds(sTreeOnly, { type: "noPendingBuff", fields });
  return { pass: holdsWhenNeither === true && notWhenLegacyPending === false && notWhenTreePending === false, holdsWhenNeither, notWhenLegacyPending, notWhenTreePending };
});

record("P4RP-CONDITION-ENEMYNOTDEBUFFED-PLURAL-TAGS-01", "Scout class trees (23 Dec): enemyNotDebuffed's plural `tags` form reports debuffed if ANY listed tag is active -- Lancer's tree Disarm (lancer_disarm_r1/r2) and the legacy tactic (disarmed) share one row now", () => {
  const sb = buildSandbox();
  const enemySlot = (statuses) => ({ statuses: statuses || {} });
  const combatNone = { enemies: [enemySlot({})], activeIndex: 0 };
  const combatLegacy = { enemies: [enemySlot({ disarmed: { turns: 2 } })], activeIndex: 0 };
  const combatTree = { enemies: [enemySlot({ lancer_disarm_r1: { turns: 2 } })], activeIndex: 0 };
  const tags = ["disarmed", "lancer_disarm_r1", "lancer_disarm_r2"];
  const notDebuffedWhenNone = sb.referenceConditionHolds({ combat: combatNone }, { type: "enemyNotDebuffed", tags });
  const debuffedByLegacy = sb.referenceConditionHolds({ combat: combatLegacy }, { type: "enemyNotDebuffed", tags });
  const debuffedByTree = sb.referenceConditionHolds({ combat: combatTree }, { type: "enemyNotDebuffed", tags });
  return { pass: notDebuffedWhenNone === true && debuffedByLegacy === false && debuffedByTree === false, notDebuffedWhenNone, debuffedByLegacy, debuffedByTree };
});

record("P4RP-CONDITION-SINGULAR-FIELD-TAG-STILL-WORK-01", "the original singular field/tag form (Warrior's own real rows) is unchanged by the plural generalization", () => {
  const sb = buildSandbox();
  const sPending = { combat: { player: { nextAttackBonus: 0.6 } } };
  const sClear = { combat: { player: {} } };
  const notWhenPending = sb.referenceConditionHolds(sPending, { type: "noPendingBuff", field: "nextAttackBonus" });
  const holdsWhenClear = sb.referenceConditionHolds(sClear, { type: "noPendingBuff", field: "nextAttackBonus" });
  const enemySlot = (statuses) => ({ statuses: statuses || {} });
  const combatDebuffed = { enemies: [enemySlot({ disarmed: { turns: 2 } })], activeIndex: 0 };
  const debuffed = sb.referenceConditionHolds({ combat: combatDebuffed }, { type: "enemyNotDebuffed", tag: "disarmed" });
  return { pass: notWhenPending === false && holdsWhenClear === true && debuffed === false, notWhenPending, holdsWhenClear, debuffed };
});

record("P4RP-CONDITION-ALLY-HP-BELOW-GENERIC-01", "referenceConditionHolds correctly evaluates allyHpBelow against a party -- one of the three condition types no real row uses today, proven generic via a direct check rather than only the dummy-row test above", () => {
  const sb = buildSandbox();
  const lowAlly = { alive: true, health: 10, maxHealth: 100, fading: false };
  const healthyAlly = { alive: true, health: 90, maxHealth: 100, fading: false };
  const sLow = { party: [healthyAlly, lowAlly] };
  const sHealthy = { party: [healthyAlly] };
  const holdsWhenLow = sb.referenceConditionHolds(sLow, { type: "allyHpBelow", pct: 0.35 });
  const notWhenHealthy = sb.referenceConditionHolds(sHealthy, { type: "allyHpBelow", pct: 0.35 });
  return { pass: holdsWhenLow === true && notWhenHealthy === false, holdsWhenLow, notWhenHealthy };
});

record("P4RP-CONDITION-ALLY-FADING-GENERIC-01", "referenceConditionHolds correctly evaluates allyFading against a party -- the remaining condition type no real row uses today", () => {
  const sb = buildSandbox();
  const fadingAlly = { alive: true, health: 50, maxHealth: 100, fading: true };
  const steadyAlly = { alive: true, health: 50, maxHealth: 100, fading: false };
  const sFading = { party: [steadyAlly, fadingAlly] };
  const sSteady = { party: [steadyAlly] };
  const holdsWhenFading = sb.referenceConditionHolds(sFading, { type: "allyFading" });
  const notWhenSteady = sb.referenceConditionHolds(sSteady, { type: "allyFading" });
  return { pass: holdsWhenFading === true && notWhenSteady === false, holdsWhenFading, notWhenSteady };
});

record("P4RP-KNOWLEDGE-GATE-STILL-DRIVES-KNOWN-01", "referenceKnows still reads Knowledge >= knowledgeReq (today's real engine gate) -- a below-threshold character is correctly reported as not knowing an ability it would otherwise be first-in-line for", () => {
  const sb = buildSandbox();
  const s = sb.makePlayer("mage", 1); // level 1: far below any element ability's knowledgeReq
  sb.equipPlayer(s, 1, sb.gearFor);
  const elementKey = s.primaryElement;
  return { pass: elementKey && sb.referenceKnows(s, elementKey) === false, elementKey, knowledge: s.knowledge };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
process.exitCode = passed === ledger.length ? 0 : 1;
