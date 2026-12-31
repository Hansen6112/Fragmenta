// Engine Build List Tier 2, item 8 (on-kill hooks, 23 Dec): corpse
// records and "an enemy has died this fight" (enemyDiedThisFight)
// already existed (Summons and traps spec v0.2); still to do was a
// registry hook named "onKill" plus a reusable condition wrapper. No
// ability registers "onKill" yet, so every dispatch test here
// registers its own stub entry, the same shape every other Tier 2 item
// used. Killer-identity attribution ("you killed it," Predator's Way/
// Breaking Point) stays explicitly unbuilt -- this hook only ever
// reports "an enemy died."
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

// Two real enemies in one fight, same shape as item 1's own
// addSecondEnemy helper -- killing one via resolveKill leaves the
// other alive, so state.combat survives the kill (resolveKill nulls
// state.combat out once the LAST enemy falls).
function fightWithTwoEnemies(sb, L) {
  const s = sb.makePlayer("warrior", L);
  sb.G("startCombat")(s, "stoneback_beetle", L);
  const template = sb.G("BESTIARY").stoneback_beetle;
  const second = sb.G("buildFightCreature")(template, L, template.dangerClass, "stoneback_beetle");
  const record2 = sb.G("buildSummonedEnemyRecord")("stoneback_beetle", second, "test", false, null, false);
  s.combat.enemies.push(record2);
  return s;
}
function activeCreature(s) {
  return s.combat.enemies[s.combat.activeIndex].creatureObj;
}

record("T2I8-ENEMY-DIED-THIS-FIGHT-FALSE-BEFORE-ANY-KILL-01", "enemyDiedThisFight(state) reads false before any kill this fight", () => {
  const sb = buildSandbox(true);
  const s = fightWithTwoEnemies(sb, 20);
  return { pass: sb.G("enemyDiedThisFight")(s) === false };
});

record("T2I8-ENEMY-DIED-THIS-FIGHT-TRUE-AFTER-RESOLVEKILL-01", "resolveKill sets enemyDiedThisFight, and the new condition wrapper reads it correctly (the fight's second enemy survives, so state.combat is still around to check)", () => {
  const sb = buildSandbox(true);
  const s = fightWithTwoEnemies(sb, 20);
  sb.G("resolveKill")(s, activeCreature(s));
  return { pass: sb.G("enemyDiedThisFight")(s) === true, flag: s.combat && s.combat.enemyDiedThisFight };
});

record("T2I8-ENEMY-DIED-THIS-FIGHT-FALSE-WITH-NO-COMBAT-01", "the condition wrapper is a safe false outside combat (no state.combat at all)", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  return { pass: sb.G("enemyDiedThisFight")(s) === false };
});

record("T2I8-ONKILL-HOOK-IS-A-KNOWN-HOOK-01", "\"onKill\" is accepted by the registry's own isKnownHook check, so a real registerModifier entry targeting it won't throw", () => {
  const sb = buildSandbox(true);
  return { pass: sb.G("isKnownHook")("onKill") === true };
});

record("T2I8-ONKILL-FIRES-WITH-NO-REGISTRY-ENTRY-IS-A-NOOP-01", "with no onKill entry registered, resolveKill's own dispatch is a safe no-op -- the kill still resolves normally", () => {
  const sb = buildSandbox(true);
  const s = fightWithTwoEnemies(sb, 20);
  const lines = sb.G("resolveKill")(s, activeCreature(s));
  return { pass: Array.isArray(lines) && lines.length > 0, lines: lines.slice(0, 2) };
});

record("T2I8-ONKILL-DISPATCHES-A-STUB-REGISTRY-ENTRY-01", "a registered onKill entry fires exactly once per resolveKill call, with ctx.enemy set to the creature that died", () => {
  const sb = buildSandbox(true);
  const registerModifier = sb.G("registerModifier");
  let fired = 0, lastEnemyName = null;
  sb.G("MODIFIER_BEHAVIORS").t2i8DummyOnKill = (ctx) => {
    fired++;
    lastEnemyName = ctx.enemy && ctx.enemy.name;
    return null;
  };
  registerModifier("test:t2i8_dummy_on_kill", {
    source: { kind: "always" }, hook: "onKill", order: 1, bucket: null, value: null,
    behavior: "t2i8DummyOnKill", when: () => true, holders: ["player"], state: null,
  });
  const s = fightWithTwoEnemies(sb, 20);
  const creature = activeCreature(s);
  sb.G("resolveKill")(s, creature);
  return { pass: fired === 1 && lastEnemyName === creature.name, fired, lastEnemyName, creatureName: creature.name };
});

record("T2I8-ONKILL-FIRES-ONCE-PER-KILL-NOT-ONCE-PER-FIGHT-01", "two kills the same fight dispatch the onKill hook twice, independent of the once-per-fight enemyDiedThisFight flag", () => {
  const sb = buildSandbox(true);
  const registerModifier = sb.G("registerModifier");
  let fired = 0;
  sb.G("MODIFIER_BEHAVIORS").t2i8DummyOnKill2 = () => { fired++; return null; };
  registerModifier("test:t2i8_dummy_on_kill_2", {
    source: { kind: "always" }, hook: "onKill", order: 1, bucket: null, value: null,
    behavior: "t2i8DummyOnKill2", when: () => true, holders: ["player"], state: null,
  });
  const s = fightWithTwoEnemies(sb, 20);
  sb.G("resolveKill")(s, activeCreature(s)); // first kill -- enemyDiedThisFight now true, second enemy still alive
  sb.G("resolveKill")(s, activeCreature(s)); // second, distinct kill, same fight
  return { pass: fired === 2, fired };
});

// Regrowth (data/effects.js: "After combat ends, restore 5% of max
// Health") dispatches on the "fight.end" hook (modifiers.js's
// effect:regrowth, applyRegrowth in combat.js), called from resolveKill.
// Regression test (bug fix, 31 Dec 2026): applyRegrowth used to sit in
// resolveKill's SHARED tail, which runs after every single kill
// regardless of branch -- including the "more enemies stand against
// you" branch taken whenever a pack still has survivors -- so Regrowth
// healed after every kill in a multi-enemy fight, not just once when
// the fight actually ended. Moved into the genuine-fight-end branch
// only.
record("T2I8-REGROWTH-FIRES-ONLY-ON-THE-FIGHT-ENDING-KILL-NOT-EVERY-KILL-01", "Regrowth heals once combat truly ends (the pack's last enemy falls), not after every individual kill within a still-ongoing pack fight", () => {
  const sb = buildSandbox(true);
  const s = fightWithTwoEnemies(sb, 20); // stoneback_beetle's own pack (5) plus one more pushed on -- 6 total
  s.equipment.offhand = "a Vaeloris living-root greatshield"; // grants effect:regrowth
  s.recomputeStats(false);
  s.health = 10;
  let firedBeforeLastKill = false;
  let healthBeforeLastKill = null;
  while (s.combat.enemies.filter((e) => e.alive).length > 1) {
    healthBeforeLastKill = s.health;
    const out = sb.G("resolveKill")(s, activeCreature(s));
    if (out.some((l) => /Regrowth mends/.test(l))) firedBeforeLastKill = true;
  }
  const healthJustBeforeFinalKill = s.health;
  const finalOut = sb.G("resolveKill")(s, activeCreature(s)); // the pack's last survivor -- fight actually ends here
  const firedOnFinalKill = finalOut.some((l) => /Regrowth mends/.test(l));
  return {
    pass: !firedBeforeLastKill && healthJustBeforeFinalKill === 10 && firedOnFinalKill && s.health > 10 && !s.combat,
    firedBeforeLastKill, healthJustBeforeFinalKill, firedOnFinalKill, finalHealth: s.health, combatEnded: !s.combat,
  };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
