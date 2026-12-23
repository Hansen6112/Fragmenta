// Ability-tree engine rules, item 5 (18 Dec handoff): boss control
// resistance, keyed on danger class boss/world_boss, applied
// centrally where control effects land. Plain Node ledger (no
// Playwright) -- requires the real sandboxed engine via
// sim_common.js's buildSandbox.
//
// Most of what this rule covers has no real call site in js/ yet
// (confirmed by direct search before building this: no mechanic
// inflicts the 8 named statuses, Drowsy/Asleep, an execute, or a
// cooldown raise onto an ENEMY anywhere in the engine today) -- so
// those are proven here with stub creature objects, per the handoff's
// own "build the rule as a filter with tests on stub statuses." The
// one REAL mechanism this item changes (enemyStunCharges, Concuss) is
// covered by tools/tests/dregnar_stage_b_ledger.js's own updated
// DRA-B-E02-01 (a world_boss, Dregnar Ashvein) -- not duplicated here.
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

function stubCreature(dangerClass, overrides) {
  return Object.assign({ name: "Test Boss", dangerClass }, overrides);
}

// Predator's Way (23 Dec): "feared" -> "fear" -- fixed a pre-existing
// typo in CONTROL_RESIST_SHORT_STATUSES (combat.js) the same window
// this test's own assumption needed updating for. "fear" is the real
// status id (enemyabilities.js); "Feared" is only its display name.
// "feared" never matched anything real, so this test previously passed
// while proving nothing for Fear specifically -- see combat.js's own
// comment on the fix for the full story.
const SHORT_STATUSES = ["rooted", "pinned", "stagger", "fear", "disoriented", "intimidated", "off_balance", "frozen"];

record("TR5-IS-CONTROL-RESISTANT-BOSS-AND-WORLD-BOSS-ONLY-01", "isControlResistant is true for boss/world_boss, false for normal/elite/undefined", () => {
  const sb = buildSandbox(true);
  const isControlResistant = sb.G("isControlResistant");
  const results = {
    normal: isControlResistant(stubCreature("normal")),
    elite: isControlResistant(stubCreature("elite")),
    boss: isControlResistant(stubCreature("boss")),
    world_boss: isControlResistant(stubCreature("world_boss")),
    undefinedClass: isControlResistant({ name: "x" }),
  };
  return { pass: !results.normal && !results.elite && results.boss && results.world_boss && !results.undefinedClass, results };
});

record("TR5-SHORT-STATUSES-CAPPED-TO-1-ROUND-ON-BOSS-01", "every one of the 8 named statuses is capped to 1 round against a boss/world_boss, for any longer duration requested", () => {
  const sb = buildSandbox(true);
  const controlResistStatusTurns = sb.G("controlResistStatusTurns");
  const boss = stubCreature("boss");
  const worldBoss = stubCreature("world_boss");
  const results = {};
  for (const id of SHORT_STATUSES) {
    results[id] = { boss: controlResistStatusTurns(boss, 5, id), worldBoss: controlResistStatusTurns(worldBoss, 3, id) };
  }
  const pass = SHORT_STATUSES.every((id) => results[id].boss === 1 && results[id].worldBoss === 1);
  return { pass, results };
});

record("TR5-SHORT-STATUSES-UNCHANGED-ON-NON-BOSS-01", "the same 8 statuses pass through unchanged against a normal/elite creature -- the cap is boss/world_boss-only", () => {
  const sb = buildSandbox(true);
  const controlResistStatusTurns = sb.G("controlResistStatusTurns");
  const normal = stubCreature("normal");
  const elite = stubCreature("elite");
  const pass = SHORT_STATUSES.every((id) => controlResistStatusTurns(normal, 5, id) === 5 && controlResistStatusTurns(elite, 3, id) === 3);
  return { pass };
});

record("TR5-SHORT-STATUS-ALREADY-AT-OR-BELOW-1-ROUND-UNCHANGED-01", "a status already at 1 round (or less) against a boss is left as-is, not raised -- the rule is a cap, not a floor", () => {
  const sb = buildSandbox(true);
  const controlResistStatusTurns = sb.G("controlResistStatusTurns");
  const boss = stubCreature("boss");
  return { pass: controlResistStatusTurns(boss, 1, "rooted") === 1 && controlResistStatusTurns(boss, 0, "stagger") === 0 };
});

record("TR5-STATUS-OUTSIDE-THE-NAMED-8-IS-UNAFFECTED-01", "a status id outside the named 8 (e.g. a generic debuff, or Drowsy itself) is not capped by controlResistStatusTurns, even on a boss -- only the 8 named short-control statuses are", () => {
  const sb = buildSandbox(true);
  const controlResistStatusTurns = sb.G("controlResistStatusTurns");
  const boss = stubCreature("boss");
  return { pass: controlResistStatusTurns(boss, 5, "chilled") === 5 && controlResistStatusTurns(boss, 5, "drowsy") === 5 };
});

record("TR5-ASLEEP-SUBSTITUTES-TO-DROWSY-ON-BOSS-01", "a boss can be Drowsy but never Asleep -- controlResistStatusId substitutes drowsy for asleep on a control-resistant creature", () => {
  const sb = buildSandbox(true);
  const controlResistStatusId = sb.G("controlResistStatusId");
  const boss = stubCreature("boss");
  const worldBoss = stubCreature("world_boss");
  const normal = stubCreature("normal");
  return {
    pass: controlResistStatusId(boss, "asleep") === "drowsy" && controlResistStatusId(worldBoss, "asleep") === "drowsy" && controlResistStatusId(normal, "asleep") === "asleep" && controlResistStatusId(boss, "drowsy") === "drowsy",
  };
});

record("TR5-IMMUNE-TO-EXECUTE-01", "isImmuneToExecute is true for boss/world_boss, false otherwise -- the hook point a future execute effect checks before applying", () => {
  const sb = buildSandbox(true);
  const isImmuneToExecute = sb.G("isImmuneToExecute");
  return { pass: isImmuneToExecute(stubCreature("boss")) && isImmuneToExecute(stubCreature("world_boss")) && !isImmuneToExecute(stubCreature("elite")) };
});

record("TR5-COOLDOWN-RAISE-CAPPED-AT-1-ON-BOSS-01", "capCooldownRaise caps any raise amount to at most +1 round against a boss/world_boss, unchanged for a normal/elite creature", () => {
  const sb = buildSandbox(true);
  const capCooldownRaise = sb.G("capCooldownRaise");
  return {
    pass: capCooldownRaise(stubCreature("boss"), 3) === 1 && capCooldownRaise(stubCreature("world_boss"), 5) === 1 && capCooldownRaise(stubCreature("elite"), 3) === 3 && capCooldownRaise(stubCreature("boss"), 0) === 0,
  };
});

record("TR5-BOSS-KIT-PENDING-WINDUP-PROTECTED-01", "isBossKitAbilityProtected is true only for a boss/world_boss with an actual pending windup -- false with no pending windup, false for a non-boss even with one", () => {
  const sb = buildSandbox(true);
  const isBossKitAbilityProtected = sb.G("isBossKitAbilityProtected");
  const bossWithWindup = stubCreature("boss", { bossState: { pendingWindup: "test_enrage_slam" } });
  const bossNoWindup = stubCreature("boss", { bossState: { pendingWindup: null } });
  const eliteWithWindup = stubCreature("elite", { bossState: { pendingWindup: "test_enrage_slam" } });
  return {
    pass: isBossKitAbilityProtected(bossWithWindup) === true && isBossKitAbilityProtected(bossNoWindup) === false && isBossKitAbilityProtected(eliteWithWindup) === false,
  };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
