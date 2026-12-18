// Ability-tree engine rules, item 2 (18 Dec handoff): summons don't
// Fade. Plain Node ledger (no Playwright) -- requires the real
// sandboxed engine via sim_common.js's buildSandbox.
//
// No summon system exists in js/ yet (the handoff's own "if no summon
// system exists yet, add the flag and the rule... with a test using a
// stub summon") -- every test here builds a bare stub object shaped
// like whatever the real system will eventually recruit/summon (name,
// summon:true, alive, health, maxHealth), and drives it through
// resolveAllyHitOutcome (js/engine/combat.js), the one real dispatcher
// every ally-damage call site already routes through.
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

function stubSummon(overrides) {
  return Object.assign({ name: "Test Golem", summon: true, alive: true, fading: false, health: 50, maxHealth: 50, injuries: [], equipment: {} }, overrides);
}
function freshPlayer(sb, L) {
  const s = sb.makePlayer("warrior", L);
  sb.G("startCombat")(s, "stoneback_beetle", L);
  return s;
}

record("TR2-SUMMON-DESTROYED-NOT-FADING-AT-0HP-01", "a combatant flagged summon:true reaching 0 Health is destroyed outright -- alive:false, fading never set", () => {
  const sb = buildSandbox(true);
  const s = freshPlayer(sb, 20);
  const summon = stubSummon({ health: 0 });
  const r = sb.G("resolveAllyHitOutcome")(s, summon, "physical");
  return { pass: r.died === true && summon.alive === false && summon.fading === false && summon.health === 0, lines: r.lines, alive: summon.alive, fading: summon.fading };
});

record("TR2-SUMMON-NO-INJURY-ROLLED-01", "a destroyed summon never rolls an injury -- its own injuries array stays empty", () => {
  const sb = buildSandbox(true);
  const s = freshPlayer(sb, 20);
  const summon = stubSummon({ health: 0 });
  sb.G("resolveAllyHitOutcome")(s, summon, "physical");
  return { pass: Array.isArray(summon.injuries) && summon.injuries.length === 0, injuries: summon.injuries };
});

record("TR2-SUMMON-NEVER-EMITS-ALLY-DIED-01", "destroying a summon never emits killAlly's own \"ally.died\" event -- every ally-loss tally (deathLog, gear-return, companionDeaths/mercenaryDeaths) is wired to that one event, so a summon's death can't reach any of them", () => {
  const sb = buildSandbox(true);
  const s = freshPlayer(sb, 20);
  let allyDiedCount = 0, summonDestroyedCount = 0;
  sb.G("Events").on("ally.died", () => { allyDiedCount++; });
  sb.G("Events").on("summon.destroyed", () => { summonDestroyedCount++; });
  const summon = stubSummon({ health: 0 });
  sb.G("resolveAllyHitOutcome")(s, summon, "physical");
  return { pass: allyDiedCount === 0 && summonDestroyedCount === 1, allyDiedCount, summonDestroyedCount };
});

record("TR2-SUMMON-ALREADY-DESTROYED-IS-A-NOOP-01", "a later hit against an already-destroyed summon no-ops (same guard ally.fading gives a real ally against a double-kill)", () => {
  const sb = buildSandbox(true);
  const s = freshPlayer(sb, 20);
  const summon = stubSummon({ health: 0 });
  sb.G("resolveAllyHitOutcome")(s, summon, "physical"); // destroys it
  const r2 = sb.G("resolveAllyHitOutcome")(s, summon, "physical"); // hit the corpse again
  return { pass: r2.died === false && r2.lines.length === 0, result: r2 };
});

record("TR2-SUMMON-ABOVE-ZERO-HP-STAYS-UNTOUCHED-01", "a summon above 0 Health is untouched by this dispatcher (no premature destroy)", () => {
  const sb = buildSandbox(true);
  const s = freshPlayer(sb, 20);
  const summon = stubSummon({ health: 25 });
  const r = sb.G("resolveAllyHitOutcome")(s, summon, "physical");
  return { pass: r.died === false && summon.alive === true && summon.health === 25, result: r, alive: summon.alive, health: summon.health };
});

record("TR2-REAL-ALLY-STILL-FADES-UNCHANGED-01", "an ordinary (non-summon) ally dropping to 0 Health still begins Fading exactly as before -- the summon check doesn't leak onto real allies", () => {
  const sb = buildSandbox(true);
  const s = freshPlayer(sb, 20);
  const hadrian = s.recruitAlly("hadrian");
  sb.G("recomputeAllyStats")(hadrian, 20);
  hadrian.health = 0;
  const r = sb.G("resolveAllyHitOutcome")(s, hadrian, "physical");
  return { pass: r.died === false && hadrian.fading === true && hadrian.alive === true, result: r, fading: hadrian.fading, alive: hadrian.alive };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
