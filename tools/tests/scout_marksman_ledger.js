// Scout, Marksman (23 Dec): the 1st of Scout's 3 visible trees --
// "patience and precision with a bow: aimed shots, weak points,
// pinning targets." Covers the 18-point total, tier-gate reachability,
// and all 8 nodes: Bow Training, Aimed Shot, Patient Draw, Pinning
// Shot, Weak Point, Volley, Hawk's Eye, Deadeye. Every new generic
// engine primitive this tree introduced (isWieldingWeaponCategory,
// peekPlayerCritChance/weakPointCritPreroll, pendingCritChanceMultiplier,
// tookDamageThisRound/patientDrawStacks, rollToHit.attacker's new
// state/holder/role ctx fields, action.critChanceMultiplierByRank) is
// exercised by at least one test here.
const { buildSandbox } = require("./plain_sandbox.js");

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

function learnMarksmanNode(sb, s, nodeId, rank) {
  const node = sb.G("findAnyClassTreeNode")(nodeId);
  s.learnedNodes[nodeId] = rank;
  if (!Array.isArray(s.passives)) s.passives = [];
  if (!s.passives.includes(nodeId)) s.passives.push(nodeId);
  return node;
}
function freshScoutInCombat(sb, L) {
  const s = sb.makePlayer("scout", L || 20);
  s.equipment.mainhand = "a hunting bow";
  s.recomputeStats(false);
  sb.G("startCombat")(s, "stoneback_beetle", L || 20);
  sb.G("activeEnemySlot")(s.combat).hp = 100000; // padded so a forced hit never kills mid-assertion
  return s;
}
function withForcedHit(sb, fn) {
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => true;");
  try { return fn(); } finally { sb.G("attackConnects = __savedAttackConnects;"); }
}
function withFixedRandom(sb, value, fn) {
  sb.G(`__savedRandom = Math.random; Math.random = () => ${value};`);
  try { return fn(); } finally { sb.G("Math.random = __savedRandom;"); }
}
function withPlayerHitCounter(sb, fn) {
  sb.G('__hitCount = 0; __savedCalculateDamage = calculateDamage; calculateDamage = function(actor) { if (actor && actor.kind === "player") __hitCount++; return __savedCalculateDamage.apply(null, arguments); };');
  const result = fn();
  const count = sb.G("__hitCount");
  sb.G("calculateDamage = __savedCalculateDamage;");
  return { result, count };
}

// ---- Tier gates / structure ----
record("MARKSMAN-TOTAL-POINTS-MATCH-DOC-18-01", "Marksman's 8 nodes sum to 18 points to master, exactly matching the doc", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").scout.find((t) => t.id === "marksman");
  const total = tree.nodes.reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: total === 18, total };
});
record("MARKSMAN-IS-VISIBLE-FROM-THE-START-01", "Marksman is kind:\"visible\" (unlike Kar'Mhal's Rite/The Predator's Way), so visibleTreeRows shows it with no discovery step", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("scout", 20);
  const row = sb.G("visibleTreeRows")(s, "scout").find((r) => r.tree && r.tree.id === "marksman");
  return { pass: !!row && !row.hidden, row: !!row };
});
record("MARKSMAN-TIER-GATES-REACHABLE-BY-REAL-SPENDING-01", "each tier gate (3/8/14) is reachable by real points spent in strictly lower tiers", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("scout", 25);
  s.abilityPoints = 20;
  sb.G("learnNode")(s, "scout", "marksman", "bow_training");
  const tier2BeforeEnough = sb.G("treeTiersOpen")(s, "scout", "marksman").includes(2);
  sb.G("learnNode")(s, "scout", "marksman", "bow_training");
  sb.G("learnNode")(s, "scout", "marksman", "bow_training"); // bow_training maxed, 3 spent
  const tier2Open = sb.G("treeTiersOpen")(s, "scout", "marksman").includes(2);
  const r2 = sb.G("learnNode")(s, "scout", "marksman", "pinning_shot"); // needs aimed_shot prereq -- expect fail
  sb.G("learnNode")(s, "scout", "marksman", "aimed_shot");
  sb.G("learnNode")(s, "scout", "marksman", "aimed_shot"); // 5 spent
  sb.G("learnNode")(s, "scout", "marksman", "patient_draw");
  sb.G("learnNode")(s, "scout", "marksman", "patient_draw");
  sb.G("learnNode")(s, "scout", "marksman", "patient_draw"); // 8 spent
  const tier3Open = sb.G("treeTiersOpen")(s, "scout", "marksman").includes(3);
  return { pass: !tier2BeforeEnough && tier2Open && r2.ok === false && tier3Open, tier2BeforeEnough, tier2Open, r2, tier3Open };
});

// ---- Bow Training ----
record("BOW-TRAINING-DAMAGE-BONUS-ONLY-WITH-A-BOW-EQUIPPED-01", "+5/10/15% damage with a bow equipped, zero with any other weapon", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  const creature = { magic: 0, element: null };
  s.learnedNodes.bow_training = 2;
  const withBow = sb.G("calculateOutgoingMultiplier")(s, "player", { state: s, holder: s, role: "player", creature, isSpell: false, atk: 10, effDef: 0 });
  s.equipment.mainhand = "a short sword";
  const withoutBow = sb.G("calculateOutgoingMultiplier")(s, "player", { state: s, holder: s, role: "player", creature, isSpell: false, atk: 10, effDef: 0 });
  return {
    // A `when`-gated entry that doesn't fire is absent from byKey
    // entirely (not present at value 1) -- the `|| 1` mirrors how
    // every caller of byKey already treats a missing key as neutral.
    pass: withBow.byKey["tree:marksman:bow_training"] === 1.10 && (withoutBow.byKey["tree:marksman:bow_training"] || 1) === 1,
    withBow: withBow.byKey["tree:marksman:bow_training"], withoutBow: withoutBow.byKey["tree:marksman:bow_training"],
  };
});

// ---- Aimed Shot ----
record("AIMED-SHOT-GRANTS-PLUS-15-ACCURACY-ON-ITS-OWN-ATTACK-ONLY-01", "the +15 Accuracy entry fires only while Aimed Shot's own attack is in flight (actionIdInFlight), not on any other attack", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  const creature = { magic: 0, element: null };
  s.combat.player.actionIdInFlight = "aimed_shot";
  const duringAimedShot = sb.G("sumNumeric")(sb.G("runHook")("rollToHit.attacker", s, "player", { state: s, holder: s, role: "player", creature, targetName: "enemy" }));
  s.combat.player.actionIdInFlight = "basic_attack";
  const duringBasicAttack = sb.G("sumNumeric")(sb.G("runHook")("rollToHit.attacker", s, "player", { state: s, holder: s, role: "player", creature, targetName: "enemy" }));
  return { pass: duringAimedShot === 15 && duringBasicAttack === 0, duringAimedShot, duringBasicAttack };
});
record("AIMED-SHOT-DEALS-150-175-PCT-ATTACK-BY-RANK-01", "rank 1 is 150% Attack, rank 2 is 175%, via the standard atkPctByRank field", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  const node = learnMarksmanNode(sb, s, "aimed_shot", 1);
  return { pass: node.ability.action.atkPctByRank[0] === 1.5 && node.ability.action.atkPctByRank[1] === 1.75, atkPctByRank: node.ability.action.atkPctByRank };
});
// Bug fix (2 Jan 2027), Bug 52: none of Riposte/Countercut/Set the
// Spear's own free-strike resolvers (pipeline.js) ever touched
// actionIdInFlight -- so a leftover "aimed_shot" stamp from an earlier
// Aimed Shot cast stayed set (nothing else overwrites it between that
// cast and a reaction firing before the player's next real attack) and
// silently handed this same +15 Accuracy to each one's own toHit:"roll"
// check too, exactly the leak AIMED-SHOT-GRANTS-PLUS-15-ACCURACY-ON-
// ITS-OWN-ATTACK-ONLY-01 above already proves is gated OFF for a
// regular basic attack. These three read the hook the same way that
// test does, right after manufacturing the exact stale-stamp state a
// prior Aimed Shot cast would really leave behind.
record("RIPOSTE-DOES-NOT-INHERIT-A-STALE-AIMED-SHOT-ACCURACY-STAMP-01", "resolveRiposteCounterPlayer stamps its own actionIdInFlight before its own toHit roll, clearing a leftover \"aimed_shot\" stamp rather than inheriting its +15 Accuracy", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  const creature = s.combat.enemies[0].creatureObj;
  s.combat.player.actionIdInFlight = "aimed_shot";
  withForcedHit(sb, () => sb.G("resolveRiposteCounterPlayer")(s, creature));
  const accuracyAfter = sb.G("sumNumeric")(sb.G("runHook")("rollToHit.attacker", s, "player", { state: s, holder: s, role: "player", creature, targetName: "enemy" }));
  return { pass: accuracyAfter === 0 && s.combat.player.actionIdInFlight === "riposte", accuracyAfter, actionIdInFlight: s.combat.player.actionIdInFlight };
});
record("COUNTERCUT-DOES-NOT-INHERIT-A-STALE-AIMED-SHOT-ACCURACY-STAMP-01", "same actionIdInFlight leak as Riposte above, Countercut's own free strike", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  const creature = s.combat.enemies[0].creatureObj;
  s.combat.player.actionIdInFlight = "aimed_shot";
  withForcedHit(sb, () => sb.G("resolveCountercutCounterPlayer")(s, creature, 1));
  const accuracyAfter = sb.G("sumNumeric")(sb.G("runHook")("rollToHit.attacker", s, "player", { state: s, holder: s, role: "player", creature, targetName: "enemy" }));
  return { pass: accuracyAfter === 0 && s.combat.player.actionIdInFlight === "countercut", accuracyAfter, actionIdInFlight: s.combat.player.actionIdInFlight };
});
record("SET-THE-SPEAR-DOES-NOT-INHERIT-A-STALE-AIMED-SHOT-ACCURACY-STAMP-01", "same actionIdInFlight leak as Riposte above, Set the Spear's own free strike", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  const creature = s.combat.enemies[0].creatureObj;
  s.combat.player.actionIdInFlight = "aimed_shot";
  withForcedHit(sb, () => sb.G("resolveSetTheSpearCounter")(s, creature, 1));
  const accuracyAfter = sb.G("sumNumeric")(sb.G("runHook")("rollToHit.attacker", s, "player", { state: s, holder: s, role: "player", creature, targetName: "enemy" }));
  return { pass: accuracyAfter === 0 && s.combat.player.actionIdInFlight === "set_the_spear", accuracyAfter, actionIdInFlight: s.combat.player.actionIdInFlight };
});

// ---- Patient Draw ----
record("PATIENT-DRAW-GAINS-A-STACK-EACH-ROUND-WITHOUT-BEING-HIT-CAPPED-AT-3-01", "resolveSpeedInitiative's own round-boundary check gains a stack only when tookDamageThisRound was false, capped at 3", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learnMarksmanNode(sb, s, "patient_draw", 1);
  const creature = sb.G("activeEnemySlot")(s.combat).creatureObj;
  sb.G("resolveSpeedInitiative")(s, creature); // round 1: no damage yet -- gains a stack
  const after1 = s.combat.player.patientDrawStacks;
  sb.G("resolveSpeedInitiative")(s, creature); // round 2: still no damage -- gains another
  const after2 = s.combat.player.patientDrawStacks;
  s.combat.player.tookDamageThisRound = true; // simulate a hit landing this round
  sb.G("resolveSpeedInitiative")(s, creature); // round 3: was hit -- no gain, and the flag resets
  const after3 = s.combat.player.patientDrawStacks;
  const resetAfter = s.combat.player.tookDamageThisRound;
  sb.G("resolveSpeedInitiative")(s, creature);
  sb.G("resolveSpeedInitiative")(s, creature); // two more clean rounds -- capped at 3, not 4
  const after5 = s.combat.player.patientDrawStacks;
  return { pass: after1 === 1 && after2 === 2 && after3 === 2 && resetAfter === false && after5 === 3, after1, after2, after3, resetAfter, after5 };
});
record("PATIENT-DRAW-A-HIT-TAKEN-SETS-TOOKDAMAGETHISROUND-01", "mitigateAndApplyHitOnPlayer sets tookDamageThisRound, but a self-inflicted cost (applySelfHealthCost) does not", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  s.health = 1000; s.maxHealth = 1000;
  sb.G("applySelfHealthCost")(s, 10);
  const afterSelfCost = s.combat.player.tookDamageThisRound;
  sb.G("mitigateAndApplyHitOnPlayer")(s, 5, "physical", "melee");
  const afterRealHit = s.combat.player.tookDamageThisRound;
  return { pass: afterSelfCost === false && afterRealHit === true, afterSelfCost, afterRealHit };
});
record("PATIENT-DRAW-CONSUMED-BY-NEXT-OUTGOING-HIT-10-12-15-PCT-PER-STACK-01", "stacks are spent (zeroed) on the next outgoing damage calculation, worth 10/12/15% per stack by rank", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learnMarksmanNode(sb, s, "patient_draw", 2); // 12% per stack
  s.combat.player.patientDrawStacks = 3;
  const creature = { magic: 0, element: null };
  const out = sb.G("calculateOutgoingMultiplier")(s, "player", { state: s, holder: s, role: "player", creature, isSpell: false, atk: 10, effDef: 0 });
  const stacksAfter = s.combat.player.patientDrawStacks;
  const second = sb.G("calculateOutgoingMultiplier")(s, "player", { state: s, holder: s, role: "player", creature, isSpell: false, atk: 10, effDef: 0 });
  return {
    pass: Math.abs(out.byKey["tree:marksman:patient_draw"] - 1.36) < 1e-9 && stacksAfter === 0 && second.byKey["tree:marksman:patient_draw"] === 1,
    bonus: out.byKey["tree:marksman:patient_draw"], stacksAfter, secondBonus: second.byKey["tree:marksman:patient_draw"],
  };
});

// ---- Pinning Shot ----
record("PINNING-SHOT-APPLIES-PINNED-TO-THE-ENEMY-FOR-1-OR-2-ROUNDS-BY-RANK-01", "the inflictStatusOnHit hook puts the real \"pinned\" status (-20 Speed/-15 Agility/-10 Accuracy) onto the enemy, not the player", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learnMarksmanNode(sb, s, "pinning_shot", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "pinning_shot"));
  const enemy = sb.G("activeEnemySlot")(s.combat);
  return { pass: !!(enemy.statuses && enemy.statuses.pinned) && enemy.statuses.pinned.turnsLeft === 1, statuses: enemy.statuses };
});

// ---- Weak Point ----
record("WEAK-POINT-CRIT-CHANCE-BONUS-ONLY-WITH-A-BOW-01", "+5/10/15% critical chance with a bow equipped, zero otherwise -- a normal additive stat.critChance entry", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  s.learnedNodes.weak_point = 3;
  const withBow = sb.G("sumNumeric")(sb.G("runHook")("stat.critChance", s, "player", { state: s, holder: s, role: "player", isSpell: false }));
  s.equipment.mainhand = "a short sword";
  const withoutBow = sb.G("sumNumeric")(sb.G("runHook")("stat.critChance", s, "player", { state: s, holder: s, role: "player", isSpell: false }));
  return { pass: Math.abs(withBow - 0.15) < 1e-9 && withoutBow === 0, withBow, withoutBow };
});
record("WEAK-POINT-PREROLLS-CRIT-STATUS-EARLY-SO-A-CRIT-IGNORES-25-PCT-DEFENSE-01", "when the preroll decides this hit crits, calculateDefenseIgnoreMultiplier's own weak_point_def_ignore entry contributes 0.25; critMultiplier then consumes (and clears) the same cached decision instead of rolling again", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learnMarksmanNode(sb, s, "weak_point", 3);
  s.combat.player.weakPointCritPreroll = true;
  const defIgnore = sb.G("calculateDefenseIgnoreMultiplier")(s, "player", { state: s, holder: s, role: "player", creature: { magic: 0 }, isSpell: false });
  const critFactor = sb.G("critMultiplier")(s, false);
  const clearedAfter = s.combat.player.weakPointCritPreroll;
  return {
    pass: Math.abs(defIgnore.byKey["tree:marksman:weak_point_def_ignore"] - 0.75) < 1e-9 && (critFactor === 1.5 || critFactor === 2.0) && clearedAfter === null,
    defIgnoreFactor: defIgnore.byKey["tree:marksman:weak_point_def_ignore"], critFactor, clearedAfter,
  };
});
record("WEAK-POINT-PREROLL-NEVER-FIRES-WITHOUT-THE-NODE-OR-A-BOW-01", "weakPointCritPreroll stays null for a hit that isn't gated behind Weak Point+bow -- a complete no-op for every other fight", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  s.health = 1000; s.maxHealth = 1000;
  withForcedHit(sb, () => sb.G("usePlayerAction")(s, "basic_attack"));
  const withoutNode = s.combat.player.weakPointCritPreroll;
  learnMarksmanNode(sb, s, "weak_point", 1);
  s.equipment.mainhand = "a short sword";
  s.recomputeStats(false);
  withForcedHit(sb, () => sb.G("usePlayerAction")(s, "basic_attack"));
  const withNodeNoBow = s.combat.player.weakPointCritPreroll;
  return { pass: withoutNode === null && withNodeNoBow === null, withoutNode, withNodeNoBow };
});

// ---- Volley ----
record("VOLLEY-HITS-EVERY-ENEMY-UNCONDITIONALLY-01", "unlike Pyre of Valor, Volley has no splashConditionBelowHealthPct gate -- it always hits every enemy, at full Health or not", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learnMarksmanNode(sb, s, "volley", 1);
  const template = sb.G("BESTIARY").stoneback_beetle;
  const creature2 = sb.G("buildFightCreature")(template, 20, template.dangerClass, "stoneback_beetle");
  const record2 = sb.G("buildSummonedEnemyRecord")("stoneback_beetle", creature2, "test", false, null, true);
  s.combat.enemies.push(record2);
  record2.hp = 100000;
  s.health = s.maxHealth; // full Health -- Pyre of Valor's own gate would have refused the splash here
  const before2 = record2.hp;
  const { count } = withPlayerHitCounter(sb, () => withForcedHit(sb, () => sb.G("useTreeAbility")(s, "volley")));
  return { pass: count > 1 && record2.hp < before2, count, secondHit: before2 - record2.hp };
});

// ---- Hawk's Eye ----
record("HAWKS-EYE-GRANTS-IMMUNITY-TO-OBSCURED-AND-DISORIENTED-01", "immuneTo (Steadfast's own generic field) is read into state.statusImmune the moment the node is learned -- no modifiers.js entry needed", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("scout", 20);
  s.abilityPoints = 20;
  const before = sb.G("isStatusImmune")(s, "obscured") || sb.G("isStatusImmune")(s, "disoriented");
  // Hawk's Eye is tier 3, prereq weak_point -- immuneTo is a real
  // learnNode side effect (not a live learnedNodes read), so this has
  // to climb the tree for real (canLearnNode's own tier/prereq gates),
  // unlike the other tests here that poke learnedNodes directly.
  for (let i = 0; i < 3; i++) sb.G("learnNode")(s, "scout", "marksman", "bow_training");
  for (let i = 0; i < 2; i++) sb.G("learnNode")(s, "scout", "marksman", "aimed_shot");
  for (let i = 0; i < 3; i++) sb.G("learnNode")(s, "scout", "marksman", "patient_draw");
  sb.G("learnNode")(s, "scout", "marksman", "weak_point");
  const learned = sb.G("learnNode")(s, "scout", "marksman", "hawks_eye");
  const after = sb.G("isStatusImmune")(s, "obscured") && sb.G("isStatusImmune")(s, "disoriented");
  const stillVulnerable = sb.G("isStatusImmune")(s, "pinned");
  return { pass: !before && learned.ok === true && after && !stillVulnerable, before, learned, after, stillVulnerable };
});

// ---- Deadeye ----
record("DEADEYE-CANNOT-MISS-01", "toHit: \"none\" always lands, even against impossible odds (zero Accuracy vs. absurd Agility)", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learnMarksmanNode(sb, s, "deadeye", 1);
  s.recomputeStats(false);
  s.combat.player.atk = 0;
  sb.G("activeEnemySlot")(s.combat).creatureObj.agi = 100000;
  const { count } = withPlayerHitCounter(sb, () => sb.G("useTreeAbility")(s, "deadeye"));
  return { pass: count === 1, count };
});
record("DEADEYE-DOUBLES-CRIT-CHANCE-FOR-ITS-OWN-ATTACK-ONLY-01", "critChanceMultiplierByRank sets pendingCritChanceMultiplier to 2 for this one hit (flat at both ranks, per the doc -- only Attack% scales), consumed and reset to 1 by critMultiplier", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  const node = learnMarksmanNode(sb, s, "deadeye", 2);
  const before = s.combat.player.pendingCritChanceMultiplier;
  sb.G("useTreeAbility")(s, "deadeye");
  const after = s.combat.player.pendingCritChanceMultiplier;
  return {
    pass: before === 1 && after === 1 && node.ability.action.critChanceMultiplierByRank[0] === 2 && node.ability.action.critChanceMultiplierByRank[1] === 2,
    before, after, critChanceMultiplierByRank: node.ability.action.critChanceMultiplierByRank,
  };
});
record("DEADEYE-DEALS-220-260-PCT-ATTACK-BY-RANK-01", "rank 1 is 220% Attack, rank 2 is 260%", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  const node = learnMarksmanNode(sb, s, "deadeye", 1);
  return { pass: node.ability.action.atkPctByRank[0] === 2.2 && node.ability.action.atkPctByRank[1] === 2.6, atkPctByRank: node.ability.action.atkPctByRank };
});

const pass = ledger.filter((e) => e.pass).length;
console.log(JSON.stringify(ledger, null, 2));
console.log(`\n${pass}/${ledger.length} passed`);
if (pass !== ledger.length) {
  console.log("FAILURES:");
  for (const e of ledger) if (!e.pass) console.log(`  ${e.code}: ${e.description}\n    detail: ${JSON.stringify(e.detail)}`);
}
console.log(`RESULT: ${pass}/${ledger.length}`);
process.exitCode = pass === ledger.length ? 0 : 1;
