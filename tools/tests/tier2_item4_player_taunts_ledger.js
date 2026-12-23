// Engine Build List Tier 2, item 4 (player taunts, 23 Dec): generalizes
// getForcedAllyTarget (ally-only today) to the player too, serving
// Bulwark's Challenge, Spellblade's Bastion of the Rivers, Summoner's
// Standing Guard. Summons needed no change (a living summon already
// sits in aliveAllies with its own tauntTurnsLeft); only the player
// needed a new slot (combat.player.tauntTurnsLeft) and a decrement in
// beginTurn, mirroring companion.js's own ally-side tick. Nothing live
// sets combat.player.tauntTurnsLeft -- no tree ability exists -- so
// every existing fight's pickEnemyAttackTarget call is unaffected.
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

record("T2I4-NO-TAUNT-RETURNS-NULL-01", "getForcedTaunt returns null when nothing holds a taunt", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  s.party = [{ name: "Ally", maxHealth: 100, health: 100, alive: true, position: "front", fading: false }];
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const result = sb.G("getForcedTaunt")(s);
  return { pass: result === null, result };
});

record("T2I4-PLAYER-TAUNT-FORCES-PLAYER-TARGET-01", "a player taunt (combat.player.tauntTurnsLeft > 0) forces pickEnemyAttackTarget onto kind:player every time, even with allies present", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  s.party = [{ name: "Ally", maxHealth: 100, health: 100, alive: true, position: "front", fading: false }];
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  s.combat.player.tauntTurnsLeft = 2;
  sb.seedRandom(999);
  const pick = sb.G("pickEnemyAttackTarget");
  const results = [];
  for (let i = 0; i < 50; i++) results.push(pick(s, "melee"));
  return { pass: results.every((r) => r.kind === "player"), sample: results[0] };
});

record("T2I4-ALLY-TAUNT-STILL-WORKS-UNCHANGED-01", "an ally taunt still forces kind:ally,ally -- getForcedTaunt wraps getForcedAllyTarget without changing its own behavior", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  const tank = { name: "Tank", maxHealth: 100, health: 100, alive: true, position: "front", fading: false, tauntTurnsLeft: 3 };
  s.party = [tank];
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const result = sb.G("getForcedTaunt")(s);
  const pick = sb.G("pickEnemyAttackTarget")(s, "melee");
  return { pass: result.kind === "ally" && result.ally === tank && pick.kind === "ally" && pick.ally === tank, result, pick };
});

record("T2I4-PLAYER-TAUNT-TAKES-PRECEDENCE-OVER-ALLY-TAUNT-01", "if both the player and an ally somehow hold a taunt at once, the player's own is checked first", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  const tank = { name: "Tank", maxHealth: 100, health: 100, alive: true, position: "front", fading: false, tauntTurnsLeft: 3 };
  s.party = [tank];
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  s.combat.player.tauntTurnsLeft = 2;
  const result = sb.G("getForcedTaunt")(s);
  return { pass: result.kind === "player", result };
});

record("T2I4-PLAYER-TAUNT-TICKS-DOWN-EACH-ROUND-01", "combat.player.tauntTurnsLeft decrements by 1 per round in beginTurn, same cadence as allyProtectionCooldown", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  s.combat.player.tauntTurnsLeft = 2;
  sb.G("beginTurn")(s);
  const after1 = s.combat.player.tauntTurnsLeft;
  sb.G("beginTurn")(s);
  const after2 = s.combat.player.tauntTurnsLeft;
  sb.G("beginTurn")(s);
  const after3 = s.combat.player.tauntTurnsLeft;
  return { pass: after1 === 1 && after2 === 0 && after3 === 0, after1, after2, after3 };
});

record("T2I4-PLAYER-TAUNT-DEFAULTS-TO-ZERO-01", "a fresh fight starts combat.player.tauntTurnsLeft at 0", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  return { pass: s.combat.player.tauntTurnsLeft === 0, value: s.combat.player.tauntTurnsLeft };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
