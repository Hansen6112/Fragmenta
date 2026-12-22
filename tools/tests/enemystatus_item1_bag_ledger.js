// Enemy status system spec v0.2 (approved by Tyler, 22 Dec), step 1: the
// bag, applyEnemyStatus, ticking, queries and display -- js/engine/
// enemystatus.js. Nothing in js/ populates the bag yet (burn/bleed/chill/
// stun migrate in step 2; Disarm/Corrode/Hamstring in step 3), so this
// ledger proves the new plumbing directly, the same "test the mechanism
// with a constructed fixture" technique summons_item5_sim_support_ledger.js
// already uses for createSummon/setTrap. The suite's own full-game ledgers
// (run_all.js) are what prove boss_sweep/every frozen fixture stayed
// byte-identical -- that's a property of this file NOT existing yet in
// any of those, not something re-proven here.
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

function freshSlot(sb, creatureOverrides) {
  return {
    creatureObj: Object.assign({ name: "Test Dummy", dangerClass: "normal", def: 20, agi: 10, spd: 10, acc: 10 }, creatureOverrides),
    statuses: {},
    alive: true,
  };
}

// ---- PER_ENEMY_FIELDS / construction sites ----

record("ES1-PER-ENEMY-FIELDS-HAS-STATUSES-01", "PER_ENEMY_FIELDS includes \"statuses\"", () => {
  const sb = buildSandbox(true);
  const fields = sb.G("PER_ENEMY_FIELDS");
  return { pass: fields.includes("statuses"), fields };
});

record("ES1-STARTCOMBAT-ENEMY-HAS-EMPTY-BAG-01", "a real enemy built by startCombat starts with an empty statuses bag", () => {
  const sb = buildSandbox(true);
  sb.seedRandom(1);
  const s = sb.makePlayer("warrior", 10);
  sb.G("startCombat")(s, "gloomhawk", 10);
  const slot = s.combat.enemies[0];
  return { pass: !!slot.statuses && typeof slot.statuses === "object" && Object.keys(slot.statuses).length === 0, statuses: slot.statuses };
});

// ---- applyEnemyStatus: fresh application, refresh, immunity ----

record("ES1-APPLY-FRESH-01", "a fresh application writes turnsLeft/stacks/appliedBy/source/appliedThisTurn", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb);
  const result = sb.G("applyEnemyStatus")(slot, "chilled", { turns: 2, appliedBy: "player", source: "Rime" });
  const entry = slot.statuses.chilled;
  return {
    pass: result.applied && result.statusId === "chilled" && entry.turnsLeft === 2 && entry.stacks === 1 && entry.appliedBy === "player" && entry.source === "Rime" && entry.appliedThisTurn === true,
    result, entry,
  };
});

record("ES1-APPLY-IMMUNE-01", "a creature with statusImmune for this id never gets an entry", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb, { statusImmune: ["bleed"] });
  const result = sb.G("applyEnemyStatus")(slot, "bleed", { turns: 2, appliedBy: "player" });
  return { pass: result.applied === false && result.reason === "immune" && !slot.statuses.bleed, result };
});

record("ES1-APPLY-UNKNOWN-STATUS-01", "an id outside STATUS_EFFECTS is rejected, not silently written", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb);
  const result = sb.G("applyEnemyStatus")(slot, "not_a_real_status", { turns: 2 });
  return { pass: result.applied === false && result.reason === "unknownStatus" && Object.keys(slot.statuses).length === 0, result };
});

record("ES1-APPLY-NONSTACKING-REFRESH-01", "reapplying a non-stackable, non-escalating debuff refreshes to the LARGER of old/new turnsLeft, never stacks", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb);
  sb.G("applyEnemyStatus")(slot, "rooted", { turns: 2, appliedBy: "player" });
  slot.statuses.rooted.turnsLeft = 1; // simulate a tick having run
  sb.G("applyEnemyStatus")(slot, "rooted", { turns: 2, appliedBy: "ally1" });
  const entry = slot.statuses.rooted;
  return { pass: entry.turnsLeft === 2 && entry.stacks === 1 && entry.appliedBy === "ally1", entry };
});

// ---- stacking DoTs ----

record("ES1-APPLY-STACKING-GROWS-AND-CAPS-01", "bleed (stackable, maxStacks 3) adds a stack per application up to the cap, then stays capped", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb);
  sb.G("applyEnemyStatus")(slot, "bleed", { turns: 2, appliedBy: "player", dotPerTurn: 5 });
  const s1 = slot.statuses.bleed.stacks;
  sb.G("applyEnemyStatus")(slot, "bleed", { turns: 2, appliedBy: "player", dotPerTurn: 5 });
  const s2 = slot.statuses.bleed.stacks;
  sb.G("applyEnemyStatus")(slot, "bleed", { turns: 2, appliedBy: "player", dotPerTurn: 5 });
  const s3 = slot.statuses.bleed.stacks;
  sb.G("applyEnemyStatus")(slot, "bleed", { turns: 2, appliedBy: "player", dotPerTurn: 5 });
  const s4 = slot.statuses.bleed.stacks;
  return { pass: s1 === 1 && s2 === 2 && s3 === 3 && s4 === 3, s1, s2, s3, s4 };
});

// ---- escalation (reapplication-based and stack-count-based) ----

record("ES1-ESCALATE-REAPPLY-CHILLED-TO-FROZEN-01", "reapplying Chilled while it's already active escalates to Frozen, not a refresh/stack", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb);
  sb.G("applyEnemyStatus")(slot, "chilled", { turns: 2, appliedBy: "player" });
  const r2 = sb.G("applyEnemyStatus")(slot, "chilled", { turns: 2, appliedBy: "player" });
  return { pass: r2.escalated === true && r2.statusId === "frozen" && !!slot.statuses.frozen && !slot.statuses.chilled, r2, bag: slot.statuses };
});

record("ES1-ESCALATE-STACK-COUNT-BLIGHT-SEED-01", "Blight Seed escalates to Blight once its stack count reaches escalatesAt, not just on reapplication", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb);
  sb.G("applyEnemyStatus")(slot, "blight_seed", { turns: 99, appliedBy: "player" });
  sb.G("applyEnemyStatus")(slot, "blight_seed", { turns: 99, appliedBy: "player" });
  sb.G("applyEnemyStatus")(slot, "blight_seed", { turns: 99, appliedBy: "player" });
  const r4 = sb.G("applyEnemyStatus")(slot, "blight_seed", { turns: 99, appliedBy: "player" });
  const r5 = sb.G("applyEnemyStatus")(slot, "blight_seed", { turns: 99, appliedBy: "player" });
  return { pass: r4.escalated === false && r5.escalated === true && r5.statusId === "blight" && !!slot.statuses.blight && !slot.statuses.blight_seed, r4, r5 };
});

// ---- boss control resistance ----

record("ES1-BOSS-CONTROL-RESIST-CAPS-DURATION-01", "Rooted (a capped short-control status) lands at 1 turn on a boss regardless of the requested duration", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb, { dangerClass: "boss" });
  const result = sb.G("applyEnemyStatus")(slot, "rooted", { turns: 5, appliedBy: "player" });
  return { pass: result.applied && slot.statuses.rooted.turnsLeft === 1, result, entry: slot.statuses.rooted };
});

record("ES1-BOSS-CONTROL-RESIST-ASLEEP-SUBSTITUTES-DROWSY-01", "Asleep lands as Drowsy on a boss, never Asleep itself", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb, { dangerClass: "world_boss" });
  const result = sb.G("applyEnemyStatus")(slot, "asleep", { turns: 1, appliedBy: "player" });
  return { pass: result.applied && result.statusId === "drowsy" && !!slot.statuses.drowsy && !slot.statuses.asleep, result, bag: slot.statuses };
});

record("ES1-BOSS-CONTROL-RESIST-ESCALATION-TARGET-CAPPED-01", "Drowsy escalating to Asleep on a boss lands back at (refreshed) Drowsy, not Asleep -- the cap applies to the escalation target, not just the caller's own id", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb, { dangerClass: "boss" });
  sb.G("applyEnemyStatus")(slot, "drowsy", { turns: 2, appliedBy: "player" });
  const r2 = sb.G("applyEnemyStatus")(slot, "drowsy", { turns: 2, appliedBy: "player" });
  return { pass: r2.applied && r2.statusId === "drowsy" && !!slot.statuses.drowsy && !slot.statuses.asleep, r2, bag: slot.statuses };
});

record("ES1-NON-BOSS-UNAFFECTED-BY-CONTROL-RESIST-01", "the same Rooted application on a normal creature is NOT capped to 1 turn", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb, { dangerClass: "normal" });
  const result = sb.G("applyEnemyStatus")(slot, "rooted", { turns: 5, appliedBy: "player" });
  return { pass: result.applied && slot.statuses.rooted.turnsLeft === 5, result };
});

// ---- queries ----

record("ES1-QUERIES-HAS-AND-OWNED-BY-01", "enemyHasStatus/enemyStatusOwnedBy read the bag correctly", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb);
  sb.G("applyEnemyStatus")(slot, "chilled", { turns: 2, appliedBy: "ally_kessa" });
  const has = sb.G("enemyHasStatus")(slot, "chilled");
  const hasNot = sb.G("enemyHasStatus")(slot, "frozen");
  const ownedByKessa = sb.G("enemyStatusOwnedBy")(slot, "chilled", "ally_kessa");
  const ownedByPlayer = sb.G("enemyStatusOwnedBy")(slot, "chilled", "player");
  return { pass: has === true && hasNot === false && ownedByKessa === true && ownedByPlayer === false };
});

// ---- ticking ----

record("ES1-TICK-DECREMENTS-AFTER-FIRST-TURN-FLAG-CLEARS-01", "a status applied this turn isn't counted down on the very next tick, but IS on the one after", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb);
  sb.G("applyEnemyStatus")(slot, "rooted", { turns: 2, appliedBy: "player" });
  const s = sb.makePlayer("warrior", 10);
  sb.G("startCombat")(s, "gloomhawk", 10);
  sb.G("tickEnemyStatusBag")(s, slot, 0, 0);
  const afterFirst = slot.statuses.rooted.turnsLeft;
  sb.G("tickEnemyStatusBag")(s, slot, 0, 0);
  const afterSecond = slot.statuses.rooted.turnsLeft;
  return { pass: afterFirst === 2 && afterSecond === 1, afterFirst, afterSecond };
});

record("ES1-TICK-REMOVES-AT-ZERO-01", "a status is deleted from the bag once turnsLeft reaches 0", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb);
  sb.G("applyEnemyStatus")(slot, "rooted", { turns: 1, appliedBy: "player" });
  slot.statuses.rooted.appliedThisTurn = false; // simulate: not applied on this specific tick's own turn
  const s = sb.makePlayer("warrior", 10);
  sb.G("startCombat")(s, "gloomhawk", 10);
  const result = sb.G("tickEnemyStatusBag")(s, slot, 0, 0);
  return { pass: !slot.statuses.rooted && result.lines.some((l) => /fades/.test(l)), result, bag: slot.statuses };
});

record("ES1-TICK-DOT-DEALS-DAMAGE-01", "a DoT entry (dotPerTurn set) deals damage on tick through resolveEnemyDotTick, same as today's burn/bleed", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 10);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 10);
  const slot = s.combat.enemies[0];
  const hpBefore = slot.hp;
  sb.G("applyEnemyStatus")(slot, "bleed", { turns: 2, appliedBy: "player", dotPerTurn: 7 });
  slot.statuses.bleed.appliedThisTurn = false;
  const result = sb.G("tickEnemyStatusBag")(s, slot, 0, s.combat.activeIndex);
  return { pass: slot.hp < hpBefore && result.lines.length > 0, hpBefore, hpAfter: slot.hp, lines: result.lines };
});

// ---- display ----

record("ES1-DISPLAY-EMPTY-BAG-IS-BLANK-01", "an empty bag's display suffix is the empty string -- today's \"name (hp/maxHp HP)\" line is untouched", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb);
  const line = sb.G("enemyStatusDisplayLine")(slot);
  return { pass: line === "", line };
});

record("ES1-DISPLAY-FORMATS-NAME-STACKS-TURNS-01", "a populated bag renders \" [Name xStacks turnsLeft, ...]\"", () => {
  const sb = buildSandbox(true);
  const slot = freshSlot(sb);
  sb.G("applyEnemyStatus")(slot, "bleed", { turns: 2, appliedBy: "player", dotPerTurn: 5 });
  sb.G("applyEnemyStatus")(slot, "bleed", { turns: 2, appliedBy: "player", dotPerTurn: 5 });
  sb.G("applyEnemyStatus")(slot, "rooted", { turns: 2, appliedBy: "player" });
  const line = sb.G("enemyStatusDisplayLine")(slot);
  return { pass: line.includes("Bleeding") && line.includes("\u00d72") && line.includes("Rooted") && line.startsWith(" ["), line };
});

// ---- effective-stat routing (combat.js) ----

record("ES1-EFFECTIVE-DEFENSE-READS-BAG-01", "effectiveEnemyDefense sums the status bag's own def debuff (corrosion: -8) alongside creature.def", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 10);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 10);
  const slot = s.combat.enemies[0];
  const creature = slot.creatureObj;
  const before = sb.G("effectiveEnemyDefense")(s, creature);
  sb.G("applyEnemyStatus")(slot, "corrosion", { turns: 3, appliedBy: "player" });
  const after = sb.G("effectiveEnemyDefense")(s, creature);
  return { pass: after === before - 8, before, after };
});

record("ES1-EFFECTIVE-AGILITY-READS-BAG-01", "effectiveEnemyAgility sums the status bag's own agi debuff (chilled: -10) alongside creature.agi", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 10);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 10);
  const slot = s.combat.enemies[0];
  const before = sb.G("effectiveEnemyAgility")(slot);
  sb.G("applyEnemyStatus")(slot, "chilled", { turns: 2, appliedBy: "player" });
  const after = sb.G("effectiveEnemyAgility")(slot);
  return { pass: after === Math.max(0, before - 10), before, after };
});

// ---- summary ----

const failures = ledger.filter((r) => !r.pass);
if (failures.length) {
  console.log("FAILURES:");
  for (const f of failures) console.log(" ", f.code + ":", f.description, JSON.stringify(f.detail));
}
console.log(`RESULT: ${ledger.filter((r) => r.pass).length}/${ledger.length}`);
if (require.main !== module) module.exports = { ledger };
if (failures.length) process.exitCode = 1;
