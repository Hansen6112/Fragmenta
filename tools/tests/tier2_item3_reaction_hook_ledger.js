// Engine Build List Tier 2, item 3 (reaction hook, 23 Dec): shared
// primitives serving Lancer's Set the Spear, Kabal Discipline's
// Counterspell, Kabal Inquisitor's Reflective Counter, Skirmisher's
// Countercut -- armReactionCancel/clearReactionCancel/tryReactionCancel
// (Counterspell's cancel shape, blocked against a boss-kit's own
// pending windup), matchesReactionTrigger (Set the Spear's counter-
// first eligibility), meleeReactionEligible (melee reactions never fire
// on ranged/spell attacks), pickStrongerCounter (Riposte/Countercut
// exclusivity), isInsideReaction (a reaction's own damage never
// triggers another). Nothing live calls any of this yet -- no tree
// ability exists -- so every existing fight is unaffected; these tests
// exercise the new primitives directly with stub abilities, the same
// shape every other inert infra item in this engagement has used.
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

// ---- cancel (Counterspell) ----

record("T2I3-CANCEL-UNARMED-IS-NOOP-01", "tryReactionCancel with nothing armed never cancels", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const slot = sb.G("activeEnemySlot")(s.combat);
  const result = sb.G("tryReactionCancel")(s, s.combat.player, { id: "stub_bite", tags: [] }, slot);
  return { pass: result.cancelled === false && result.reason === "notArmed", result };
});

record("T2I3-CANCEL-ARMED-PLAIN-CANCELS-ANY-ACTIVE-01", "Counterspell's plain shape (no tag filter) cancels the next active ability, then consumes itself", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const slot = sb.G("activeEnemySlot")(s.combat);
  sb.G("armReactionCancel")(s.combat.player, {});
  const ability = { id: "stub_bite", tags: [] };
  const first = sb.G("tryReactionCancel")(s, s.combat.player, ability, slot);
  const second = sb.G("tryReactionCancel")(s, s.combat.player, ability, slot);
  return { pass: first.cancelled === true && first.cancelledAbility === ability && second.cancelled === false && second.reason === "notArmed", first, second };
});

record("T2I3-CANCEL-TAG-FILTER-NO-MATCH-LEAVES-ARMED-01", "an armed reaction with a tag filter that doesn't match the ability neither cancels nor consumes itself", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const slot = sb.G("activeEnemySlot")(s.combat);
  sb.G("armReactionCancel")(s.combat.player, { matchTags: ["charge"] });
  const noMatch = sb.G("tryReactionCancel")(s, s.combat.player, { id: "stub_bite", tags: ["bite"] }, slot);
  const stillArmed = !!s.combat.player.pendingReactionCancel;
  const matches = sb.G("tryReactionCancel")(s, s.combat.player, { id: "stub_charge", tags: ["charge"] }, slot);
  return { pass: noMatch.cancelled === false && noMatch.reason === "noTagMatch" && stillArmed && matches.cancelled === true, noMatch, stillArmed, matches };
});

record("T2I3-CANCEL-BLOCKED-ON-BOSS-KIT-PENDING-WINDUP-01", "'boss flag: cancelling a boss's signature ability' -- blocked outright when the ability IS that boss's own currently-pending kit windup, and stays armed for next time", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.creatureObj.dangerClass = "boss";
  slot.bossState = { pendingWindup: "test_enrage_slam" };
  sb.G("armReactionCancel")(s.combat.player, {});
  const result = sb.G("tryReactionCancel")(s, s.combat.player, { id: "test_enrage_slam", tags: [] }, slot);
  return { pass: result.cancelled === false && result.reason === "bossKitProtected" && !!s.combat.player.pendingReactionCancel, result };
});

record("T2I3-CANCEL-ALLOWED-FOR-ORDINARY-BOSS-ABILITY-DURING-WINDUP-01", "a boss's own ORDINARY (non-windup) active is still cancellable while a different ability is mid-windup", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.creatureObj.dangerClass = "boss";
  slot.bossState = { pendingWindup: "test_enrage_slam" };
  sb.G("armReactionCancel")(s.combat.player, {});
  const result = sb.G("tryReactionCancel")(s, s.combat.player, { id: "ordinary_claw", tags: [] }, slot);
  return { pass: result.cancelled === true, result };
});

record("T2I3-CLEAR-REACTION-CANCEL-01", "clearReactionCancel removes an armed reaction without it ever consuming on a match", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const slot = sb.G("activeEnemySlot")(s.combat);
  sb.G("armReactionCancel")(s.combat.player, {});
  sb.G("clearReactionCancel")(s.combat.player);
  const result = sb.G("tryReactionCancel")(s, s.combat.player, { id: "stub", tags: [] }, slot);
  return { pass: result.cancelled === false && result.reason === "notArmed", result };
});

// ---- counter-first trigger match (Set the Spear) ----

record("T2I3-COUNTER-FIRST-TAG-MATCH-01", "matchesReactionTrigger is true when the ability's own tags overlap the watched-for set (Set the Spear watching for charge/pounce)", () => {
  const sb = buildSandbox(true);
  const match = sb.G("matchesReactionTrigger");
  return { pass: match({ tags: ["charge"] }, ["charge", "pounce"]) === true && match({ tags: ["pounce"] }, ["charge", "pounce"]) === true };
});

record("T2I3-COUNTER-FIRST-NO-TAG-MATCH-01", "matchesReactionTrigger is false with no overlap, a missing tags array, or no watched-for list at all", () => {
  const sb = buildSandbox(true);
  const match = sb.G("matchesReactionTrigger");
  return { pass: match({ tags: ["bite"] }, ["charge", "pounce"]) === false && match({}, ["charge"]) === false && match({ tags: ["charge"] }, null) === false };
});

// ---- melee-only gate ----

record("T2I3-MELEE-REACTION-ELIGIBLE-01", "meleeReactionEligible is true only for a melee delivery, false for ranged/spell", () => {
  const sb = buildSandbox(true);
  const eligible = sb.G("meleeReactionEligible");
  return { pass: eligible("melee") === true && eligible("ranged") === false && eligible("spell") === false };
});

// ---- Riposte/Countercut exclusivity ----

record("T2I3-STRONGER-COUNTER-WINS-01", "pickStrongerCounter returns whichever candidate has the larger magnitude", () => {
  const sb = buildSandbox(true);
  const pick = sb.G("pickStrongerCounter");
  const riposte = { name: "riposte", magnitude: 0.5 };
  const countercut = { name: "countercut", magnitude: 0.6 };
  const winner = pick(riposte, countercut);
  return { pass: winner === countercut, winner };
});

record("T2I3-EQUAL-MAGNITUDE-TIE-KEEPS-FIRST-01", "a tie in magnitude keeps candidate a (Riposte's own existing precedence)", () => {
  const sb = buildSandbox(true);
  const pick = sb.G("pickStrongerCounter");
  const riposte = { name: "riposte", magnitude: 0.5 };
  const countercut = { name: "countercut", magnitude: 0.5 };
  const winner = pick(riposte, countercut);
  return { pass: winner === riposte, winner };
});

record("T2I3-ONLY-ONE-CANDIDATE-ELIGIBLE-01", "with only one candidate eligible (the other null/undefined), that one wins outright", () => {
  const sb = buildSandbox(true);
  const pick = sb.G("pickStrongerCounter");
  const countercut = { name: "countercut", magnitude: 0.6 };
  return { pass: pick(null, countercut) === countercut && pick(countercut, null) === countercut && pick(null, null) === null };
});

// ---- recursion guard ----

record("T2I3-INSIDE-REACTION-FLAG-01", "isInsideReaction reads the ctx marker a reaction's own damage-application ctx would carry", () => {
  const sb = buildSandbox(true);
  const isInsideReaction = sb.G("isInsideReaction");
  return { pass: isInsideReaction({ insideReaction: true }) === true && isInsideReaction({}) === false && isInsideReaction(null) === false };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
