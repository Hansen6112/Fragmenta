// Bug fix (31 Dec 2026), Bug 31: "Living Forge, Blood Debt, Heartwood
// Vitality heal you while downed but you stay down." Injury System v0.2
// §3 ("Healing... does nothing to a downed fighter") was only ever
// enforced at applyHeal's own guard (js/engine/combat.js) -- but these
// three sources (and every other turn.start/onKill heal that calls
// healFighter directly: Endless Bloom, Blessing of Renewal, Lasting
// Foundation, ...) never go through applyHeal at all, so none of them
// were ever actually stopped. Fixed by moving the guard onto healFighter
// itself, the one real choke point every heal source shares. Plain Node
// ledger, same "test the mechanism directly" technique
// enemystatus_item1_bag_ledger.js already uses.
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

record("DOWNHEAL-HEALFIGHTER-NO-OP-ON-A-DOWNED-PLAYER", "healFighter itself (the shared primitive every heal source funnels through, directly or via applyHeal) is a no-op for a downed player -- matching applyHeal's own existing guard", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  s.health = 1; s.maxHealth = 100;
  s.playerDowned = true;
  const result = sb.G("healFighter")(s, "player", 50, "test", { state: s });
  return { pass: result.healed === 0 && s.health === 1, healed: result.healed, healthAfter: s.health };
});

record("DOWNHEAL-BLOODDEBT-NO-OP-WHILE-DOWNED", "Blood Debt (applyAndReact.onKill) no longer heals a downed player on a kill -- real integration, not just the primitive in isolation", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  sb.seedRandom(1);
  s.recomputeStats(false);
  sb.G("startCombat")(s, "gloomhawk", 20);
  s.health = 1;
  s.playerDowned = true;
  sb.setForcedPresence(s, ["blood_debt"], []);
  const creature = s.combat.enemies[0].creatureObj;
  sb.G("runReactionHook")("applyAndReact.onKill", s, "player", { state: s, holder: s, role: "player", creature });
  return { pass: s.health === 1 && s.playerDowned === true, healthAfter: s.health, stillDowned: s.playerDowned };
});

record("DOWNHEAL-LIVINGFORGE-NO-OP-WHILE-DOWNED", "Living Forge (turn.start, dispatched by key with a real completion count) no longer heals a downed player", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  sb.seedRandom(1);
  s.recomputeStats(false);
  sb.G("startCombat")(s, "gloomhawk", 20);
  s.health = 1;
  s.playerDowned = true;
  sb.setForcedPresence(s, ["living_forge"], []);
  sb.G("runHookEntry")("effect:living_forge", s, "player", { state: s, holder: s, role: "player", livingForgeCompletions: 2 });
  return { pass: s.health === 1, healthAfter: s.health };
});

record("DOWNHEAL-HEARTWOODVITALITY-NO-OP-WHILE-DOWNED", "Heartwood Vitality (set:Heartwood:6, turn.start, dispatched by key every 3rd round) no longer heals a downed player", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  sb.seedRandom(1);
  s.recomputeStats(false);
  sb.G("startCombat")(s, "gloomhawk", 20);
  s.health = 1;
  s.playerDowned = true;
  s.combat.player.actionCounter = 3;
  sb.setForcedPresence(s, [], ["Heartwood:6"]);
  sb.G("runHookEntry")("set:Heartwood:6", s, "player", { state: s, holder: s, role: "player" });
  return { pass: s.health === 1, healthAfter: s.health };
});

record("DOWNHEAL-BLOODDEBT-STILL-HEALS-WHEN-NOT-DOWNED", "sanity check: the same Blood Debt dispatch still heals normally when the player ISN'T downed -- the fix is scoped to the downed guard, not a blanket break", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  sb.seedRandom(1);
  s.recomputeStats(false);
  sb.G("startCombat")(s, "gloomhawk", 20);
  s.health = 1;
  sb.setForcedPresence(s, ["blood_debt"], []);
  const creature = s.combat.enemies[0].creatureObj;
  sb.G("runReactionHook")("applyAndReact.onKill", s, "player", { state: s, holder: s, role: "player", creature });
  return { pass: s.health > 1, healthAfter: s.health };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
