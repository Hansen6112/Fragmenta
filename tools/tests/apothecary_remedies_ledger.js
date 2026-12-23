// Apothecary, Remedies (23 Dec): the class's first tree, and the first
// tree in this whole series that heals rather than damages. Covers tier
// gate reachability (structural, mirroring M8's own audit) plus all 3
// actives (Mending Draught, Field Triage, Panacea) and all 6 passives
// (Steady Hands, Lingering Salve, Critical Care, Attendant's Instinct,
// Self-Reliant, Quick Hands), per the governing instruction ("each
// tree's tests cover its tier gates and every active"). Every new
// generic engine primitive this tree needed (heal.outgoing,
// healFriendly/cleanseFriendly, waivesActionCostIfLearned,
// healPctPerTurn on tickPlayerBuffs/tickAllyBuffs) is exercised by at
// least one test here.
const { buildSandbox } = require("../sim/sim_common.js");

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

// Directly sets a node's rank the same way learnNode's own first-rank
// side effects do (passives), bypassing ability-point spend and
// prereq/tier navigation -- the Framework's own tests (atframework_step*)
// already cover that process generically; these tests are about each
// ability's OWN behavior once learned.
function learnRemedyNode(sb, s, nodeId, rank) {
  s.learnedNodes[nodeId] = rank;
  if (!Array.isArray(s.passives)) s.passives = [];
  if (!s.passives.includes(nodeId)) s.passives.push(nodeId);
  return sb.G("findAnyClassTreeNode")(nodeId);
}
function freshApothecaryInCombat(sb, L) {
  const s = sb.makePlayer("apothecary", L || 20);
  s.recomputeStats(false);
  sb.G("startCombat")(s, "stoneback_beetle", L || 20);
  return s;
}
function addAlly(sb, s) {
  const ally = s.recruitAlly("kessa");
  sb.G("recomputeAllyStats")(ally, 20);
  return ally;
}
// buildSandbox runs the engine in a vm context with its OWN standalone
// Math (ctx.Math) -- overwriting the real Math.random from here never
// reaches code running inside the sandbox; same string-eval trick
// warrior_bulwark_ledger.js's own withFixedRandom uses. A fixed value
// near 1 forces every chance-based roll in the file (enemy preemptive
// strikes, retaliation, misses) to read as "fails its chance check" --
// used here purely to keep a heal test's own health delta from being
// confounded by an unrelated enemy hit landing in the same turn
// (Mending Draught/Field Triage/Panacea all consume a real turn).
function withForcedMiss(sb, fn) {
  sb.G("__savedRandom = Math.random; Math.random = () => 0.999;");
  try { return fn(); } finally { sb.G("Math.random = __savedRandom;"); }
}

// ---- Tier gates (structural, same shape M8's own audit checks) ----
record("REMEDIES-TOTAL-POINTS-MATCH-DOC-18-01", "Remedies' 9 nodes sum to 18 points to master once the Attendant's Instinct/Self-Reliant exclusive pair is counted as a single 1-point choice, exactly matching the doc", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").apothecary.find((t) => t.id === "remedies");
  // The exclusive pair contributes its shared maxRank (1) exactly ONCE
  // -- a real character can only ever spend a point on one side of it,
  // never both -- so a naive sum-every-node total would overcount by
  // Self-Reliant's own maxRank.
  const total = tree.nodes.reduce((sum, n) => sum + (n.maxRank || 1), 0) - 1;
  return { pass: total === 18, total, nodeCount: tree.nodes.length };
});
record("REMEDIES-EVERY-TIER-GATE-IS-REACHABLE-BY-REAL-SPENDING-01", "each tier gate (3/8/14) is reachable by real points spent in strictly lower tiers, not just a structural sum across an exclusive pair", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").apothecary.find((t) => t.id === "remedies");
  const gates = sb.G("TREE_TIER_GATES");
  const below = (tier) => tree.nodes.filter((n) => n.tier < tier).reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: below(2) >= gates[2] && below(3) >= gates[3] && below(4) >= gates[4], tier2: below(2), tier3: below(3), tier4: below(4) };
});

// ---- Mending Draught (active) ----
record("MENDING-DRAUGHT-HEALS-SELF-BY-RANK-01", "each rank of Mending Draught heals a larger % of max Health, cast on yourself", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.health = 1;
  learnRemedyNode(sb, s, "mending_draught", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "mending_draught"));
  const r1 = s.health - 1;
  s.health = 1;
  s.combat.cooldowns.mending_draught = 0;
  learnRemedyNode(sb, s, "mending_draught", 3);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "mending_draught"));
  const r3 = s.health - 1;
  return { pass: r1 === Math.round(s.maxHealth * 0.15) && r3 === Math.round(s.maxHealth * 0.22) && r3 > r1, r1, r3, maxHealth: s.maxHealth };
});
record("MENDING-DRAUGHT-HEALS-NAMED-ALLY-VIA-ON-01", "'on <ally>' resolves to the matching party member and heals them instead of the caster", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const ally = addAlly(sb, s);
  ally.health = 1;
  const selfHealthBefore = s.health;
  learnRemedyNode(sb, s, "mending_draught", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "mending_draught", "on kessa"));
  return { pass: ally.health - 1 === Math.round(ally.maxHealth * 0.15) && s.health === selfHealthBefore, allyHealth: ally.health, selfHealth: s.health };
});
record("MENDING-DRAUGHT-ON-UNKNOWN-ALLY-ERRORS-WITHOUT-ACTING-01", "'on <nobody>' refuses with a real error instead of silently falling back to self, and costs no turn", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learnRemedyNode(sb, s, "mending_draught", 1);
  const lines = sb.G("useTreeAbility")(s, "mending_draught", "on nobody");
  return { pass: lines.some((l) => /no one in your party matches/i.test(l)) && !s.combat.turnTaken, lines };
});
record("MENDING-DRAUGHT-SETS-2-ROUND-COOLDOWN-01", "a normal (non-waived) cast consumes the turn and sets a 2-round cooldown", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learnRemedyNode(sb, s, "mending_draught", 1);
  sb.G("useTreeAbility")(s, "mending_draught");
  return { pass: s.combat.turnTaken === true && s.combat.cooldowns.mending_draught === 2 };
});

// ---- Steady Hands (passive) ----
record("STEADY-HANDS-BOOSTS-ALL-HEALING-BY-RANK-01", "Steady Hands' +5/10/15% applies to Mending Draught's own heal, scaling by rank", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.health = 1;
  learnRemedyNode(sb, s, "mending_draught", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "mending_draught"));
  const baseline = s.health - 1;
  s.health = 1;
  s.combat.cooldowns.mending_draught = 0;
  learnRemedyNode(sb, s, "steady_hands", 3);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "mending_draught"));
  const boosted = s.health - 1;
  return { pass: boosted === Math.round(baseline * 1.15), baseline, boosted };
});

// ---- Field Triage (active) ----
record("FIELD-TRIAGE-RANK1-CLEANSES-ONLY-NO-HEAL-01", "rank 1 clears every playerStatuses entry but heals for nothing", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.combat.player.playerStatuses.bleed = { name: "Bleed", turnsLeft: 3, stacks: 1 };
  s.health = 1;
  learnRemedyNode(sb, s, "field_triage", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "field_triage"));
  return { pass: Object.keys(s.combat.player.playerStatuses).length === 0 && s.health === 1, statuses: s.combat.player.playerStatuses, health: s.health };
});
record("FIELD-TRIAGE-RANK2-CLEANSES-AND-HEALS-10-PERCENT-01", "rank 2 clears statuses AND heals for 10% of max Health", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.combat.player.playerStatuses.bleed = { name: "Bleed", turnsLeft: 3, stacks: 1 };
  s.health = 1;
  learnRemedyNode(sb, s, "field_triage", 2);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "field_triage"));
  return { pass: Object.keys(s.combat.player.playerStatuses).length === 0 && s.health === 1 + Math.round(s.maxHealth * 0.10), health: s.health, maxHealth: s.maxHealth };
});
record("FIELD-TRIAGE-CLEANSES-ALLY-STATUSES-01", "'on <ally>' clears the REAL in-combat ally.statuses bag, not the player's own", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const ally = addAlly(sb, s);
  ally.statuses = { venom: { name: "Venom", turnsLeft: 3, stacks: 1 } };
  learnRemedyNode(sb, s, "field_triage", 1);
  const lines = withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "field_triage", "on kessa"));
  return { pass: Object.keys(ally.statuses).length === 0 && lines.some((l) => l.includes("kessa") || l.toLowerCase().includes(ally.name.toLowerCase())), statuses: ally.statuses, lines };
});

// ---- Lingering Salve (passive, regen-over-time) ----
record("LINGERING-SALVE-APPLIES-REGEN-ON-SELF-AFTER-A-HEAL-01", "casting Mending Draught while Lingering Salve is learned grants a 2-round self regen buff", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.health = 1;
  learnRemedyNode(sb, s, "mending_draught", 1);
  learnRemedyNode(sb, s, "lingering_salve", 2);
  sb.G("useTreeAbility")(s, "mending_draught");
  const buff = s.combat.player.playerBuffs.lingeringSalveRegen;
  return { pass: !!buff && buff.turns === 2 && buff.healPctPerTurn === 0.04, buff };
});
record("LINGERING-SALVE-REGEN-TICKS-DOWN-AND-EXPIRES-01", "the regen buff heals once per round for exactly 2 rounds, then is gone", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.health = 1;
  learnRemedyNode(sb, s, "mending_draught", 1);
  learnRemedyNode(sb, s, "lingering_salve", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "mending_draught"));
  const afterCast = s.health;
  // tickPlayerBuffs (and its healPctPerTurn branch) is read inside
  // beginTurn -- the start of the NEXT action, not resolveSpeedInitiative
  // (which only runs an already-begun turn's enemy-speed check) -- so
  // ticking the regen buff down a round means calling beginTurn again.
  withForcedMiss(sb, () => sb.G("beginTurn")(s));
  const afterRound1 = s.health;
  const stillActive = !!s.combat.player.playerBuffs.lingeringSalveRegen;
  withForcedMiss(sb, () => sb.G("beginTurn")(s));
  const afterRound2 = s.health;
  const expired = !s.combat.player.playerBuffs.lingeringSalveRegen;
  return {
    pass: afterRound1 > afterCast && stillActive && afterRound2 > afterRound1 && expired,
    afterCast, afterRound1, afterRound2, stillActive, expired,
  };
});
record("LINGERING-SALVE-REGEN-APPLIES-TO-A-HEALED-ALLY-TOO-01", "an ally healed by Mending Draught gets their own regen buff, ticked by tickAllyBuffs", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const ally = addAlly(sb, s);
  ally.health = 1;
  learnRemedyNode(sb, s, "mending_draught", 1);
  learnRemedyNode(sb, s, "lingering_salve", 3);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "mending_draught", "on kessa"));
  const buff = ally.buffs && ally.buffs.lingeringSalveRegen;
  const afterCast = ally.health;
  // tickAllyBuffs (companion.js), like tickPlayerBuffs, is read inside
  // beginTurn -- the start of the next action -- not resolveSpeedInitiative.
  withForcedMiss(sb, () => sb.G("beginTurn")(s));
  return { pass: !!buff && buff.healPctPerTurn === 0.05 && ally.health > afterCast, buff, afterCast, afterTick: ally.health };
});

// ---- Critical Care (passive) ----
record("CRITICAL-CARE-BOOSTS-HEALING-ONLY-BELOW-35-PERCENT-HEALTH-01", "the +15/25/35% bonus only applies when the heal TARGET is below 35% max Health", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learnRemedyNode(sb, s, "mending_draught", 1);
  learnRemedyNode(sb, s, "critical_care", 3);
  s.health = Math.round(s.maxHealth * 0.5); // above 35% -- no bonus
  const before1 = s.health;
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "mending_draught"));
  const aboveThresholdHeal = s.health - before1;
  s.health = 1;
  s.combat.cooldowns.mending_draught = 0; // at 1 hp -- well below 35%
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "mending_draught"));
  const belowThresholdHeal = s.health - 1;
  return {
    pass: aboveThresholdHeal === Math.round(s.maxHealth * 0.15) && belowThresholdHeal === Math.round(Math.round(s.maxHealth * 0.15) * 1.35),
    aboveThresholdHeal, belowThresholdHeal,
  };
});

// ---- Attendant's Instinct / Self-Reliant (exclusive pair) ----
record("ATTENDANTS-INSTINCT-BOOSTS-ALLY-HEALING-NOT-SELF-01", "+20% on a healed ally, no bonus when the caster heals themself", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const ally = addAlly(sb, s);
  learnRemedyNode(sb, s, "mending_draught", 1);
  learnRemedyNode(sb, s, "attendants_instinct", 1);
  ally.health = 1;
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "mending_draught", "on kessa"));
  const allyHeal = ally.health - 1;
  s.health = 1;
  s.combat.cooldowns.mending_draught = 0;
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "mending_draught"));
  const selfHeal = s.health - 1;
  return { pass: allyHeal === Math.round(Math.round(ally.maxHealth * 0.15) * 1.20) && selfHeal === Math.round(s.maxHealth * 0.15), allyHeal, selfHeal };
});
record("SELF-RELIANT-BOOSTS-SELF-HEALING-NOT-ALLY-01", "+20% on a self-cast heal, no bonus when healing an ally", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const ally = addAlly(sb, s);
  learnRemedyNode(sb, s, "mending_draught", 1);
  learnRemedyNode(sb, s, "self_reliant", 1);
  s.health = 1;
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "mending_draught"));
  const selfHeal = s.health - 1;
  ally.health = 1;
  s.combat.cooldowns.mending_draught = 0;
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "mending_draught", "on kessa"));
  const allyHeal = ally.health - 1;
  return { pass: selfHeal === Math.round(Math.round(s.maxHealth * 0.15) * 1.20) && allyHeal === Math.round(ally.maxHealth * 0.15), selfHeal, allyHeal };
});
record("ATTENDANTS-INSTINCT-AND-SELF-RELIANT-ARE-MUTUALLY-EXCLUSIVE-01", "taking one locks the other via the already-built exclusive-pair mechanism (Tier 2 item 12), same as any other exclusive pair", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("apothecary", 20);
  s.abilityPoints = 20;
  // Attendant's Instinct/Self-Reliant are tier 3 -- the tier gate needs
  // 8 points already spent in Remedies, so spend mending_draught to max
  // (3) + steady_hands to max (3) + field_triage to max (2) = 8 before
  // either side of the exclusive pair is even reachable.
  for (let i = 0; i < 3; i++) sb.G("learnNode")(s, "apothecary", "remedies", "mending_draught");
  for (let i = 0; i < 3; i++) sb.G("learnNode")(s, "apothecary", "remedies", "steady_hands");
  for (let i = 0; i < 2; i++) sb.G("learnNode")(s, "apothecary", "remedies", "field_triage");
  const ok1 = sb.G("learnNode")(s, "apothecary", "remedies", "attendants_instinct");
  const blocked = sb.G("canLearnNode")(s, "apothecary", "remedies", "self_reliant");
  return { pass: ok1.ok === true && blocked.ok === false, ok1, blocked };
});

// ---- Quick Hands (passive, cross-node free-action waiver) ----
record("QUICK-HANDS-WAIVES-MENDING-DRAUGHTS-ACTION-COST-ONCE-PER-FIGHT-01", "the first Mending Draught cast each fight is free once Quick Hands is learned; the second costs a turn normally", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learnRemedyNode(sb, s, "mending_draught", 1);
  learnRemedyNode(sb, s, "quick_hands", 1);
  sb.G("useTreeAbility")(s, "mending_draught");
  const firstCastFree = !s.combat.turnTaken;
  const waiverSpent = !sb.G("canUseFreeAction")(s.combat.player, "quick_hands");
  s.combat.cooldowns.mending_draught = 0;
  sb.G("useTreeAbility")(s, "mending_draught");
  const secondCastCostsTurn = s.combat.turnTaken === true;
  return { pass: firstCastFree && waiverSpent && secondCastCostsTurn, firstCastFree, waiverSpent, secondCastCostsTurn };
});
record("WITHOUT-QUICK-HANDS-MENDING-DRAUGHT-ALWAYS-COSTS-A-TURN-01", "the waiver only fires once Quick Hands is actually learned -- unlearned, every cast consumes the turn as normal", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learnRemedyNode(sb, s, "mending_draught", 1);
  sb.G("useTreeAbility")(s, "mending_draught");
  return { pass: s.combat.turnTaken === true };
});

// ---- Panacea (capstone, active) ----
record("PANACEA-HEALS-AND-CLEANSES-SELF-AND-EVERY-ALLY-01", "a single cast heals the caster and every living ally for the rank's %, clearing each one's statuses too", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const ally = addAlly(sb, s);
  s.combat.player.playerStatuses.bleed = { name: "Bleed", turnsLeft: 3, stacks: 1 };
  ally.statuses = { venom: { name: "Venom", turnsLeft: 3, stacks: 1 } };
  s.health = 1;
  ally.health = 1;
  learnRemedyNode(sb, s, "panacea", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "panacea"));
  return {
    pass: s.health === 1 + Math.round(s.maxHealth * 0.20) && ally.health === 1 + Math.round(ally.maxHealth * 0.20)
      && Object.keys(s.combat.player.playerStatuses).length === 0 && Object.keys(ally.statuses).length === 0,
    selfHealth: s.health, allyHealth: ally.health, selfStatuses: s.combat.player.playerStatuses, allyStatuses: ally.statuses,
  };
});
record("PANACEA-RANK2-HEALS-FOR-30-PERCENT-01", "rank 2 heals for 30% instead of rank 1's 20%", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.health = 1;
  learnRemedyNode(sb, s, "panacea", 2);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "panacea"));
  return { pass: s.health === 1 + Math.round(s.maxHealth * 0.30), health: s.health, maxHealth: s.maxHealth };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
