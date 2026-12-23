// Engine Build List Tier 2, item 2 (Concealed state, 23 Dec): a flag on
// the player (combat.player.concealed) or an ally (ally.concealed)
// serving Nightblade, Predator's Way's Aunel, Slipstream's Gone in the
// Mist, Riftwalker's Exodus. Single-target attacks can't choose a
// Concealed unit (pickEnemyAttackTarget's own new exclusion); area
// attacks still hit it (nothing here touches aliveAllies/
// allyTargetCandidates' own unfiltered list, the only thing an AoE
// target-gatherer reads); if the Concealed unit is alone (no other
// living friendly, summons included), it's targeted anyway with a -25
// Accuracy flag for the caller's own hit roll; using a taunt ends
// Concealment (endConcealmentOnTaunt, not yet wired into any live taunt
// activation since nothing grants Concealment yet). Nothing live sets
// `concealed` -- no tree ability exists -- so every existing fight's
// pickEnemyAttackTarget call is unaffected; these tests exercise the new
// primitives directly, the same shape every other inert infra item in
// this engagement has used.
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

function countKinds(results) {
  return { player: results.filter((r) => r.kind === "player").length, ally: results.filter((r) => r.kind === "ally").length };
}

record("T2I2-ISCONCEALED-BASIC-01", "isConcealed reads the flag off any holder, false/undefined/missing all read as not concealed", () => {
  const sb = buildSandbox(true);
  const isConcealed = sb.G("isConcealed");
  return { pass: isConcealed({ concealed: true }) === true && isConcealed({ concealed: false }) === false && isConcealed({}) === false && isConcealed(null) === false };
});

record("T2I2-END-CONCEALMENT-ON-TAUNT-01", "endConcealmentOnTaunt clears the flag; a safe no-op on a holder with no flag at all", () => {
  const sb = buildSandbox(true);
  const endConcealmentOnTaunt = sb.G("endConcealmentOnTaunt");
  const holder = { concealed: true };
  endConcealmentOnTaunt(holder);
  const noFlag = {};
  endConcealmentOnTaunt(noFlag);
  return { pass: holder.concealed === false && noFlag.concealed === false };
});

record("T2I2-PLAYER-CONCEALED-NEVER-SINGLE-TARGETED-WHEN-ALLIES-EXIST-01", "with the player Concealed and a living ally present, pickEnemyAttackTarget never returns kind:player across many draws", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("scout", 20);
  s.party = [{ name: "Ally", maxHealth: 100, health: 100, alive: true, position: "front", fading: false }];
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  s.combat.player.concealed = true;
  sb.seedRandom(12345);
  const pick = sb.G("pickEnemyAttackTarget");
  const results = [];
  for (let i = 0; i < 200; i++) results.push(pick(s, "melee"));
  const counts = countKinds(results);
  return { pass: counts.player === 0 && counts.ally === 200 && results.every((r) => r.concealedAccuracyPenalty === 0), counts };
});

record("T2I2-PLAYER-NOT-CONCEALED-CAN-STILL-BE-TARGETED-01", "control: with the player NOT Concealed, the same setup lets pickEnemyAttackTarget return kind:player at least sometimes", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("scout", 20);
  s.party = [{ name: "Ally", maxHealth: 100, health: 100, alive: true, position: "front", fading: false }];
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  sb.seedRandom(12345);
  const pick = sb.G("pickEnemyAttackTarget");
  const results = [];
  for (let i = 0; i < 200; i++) results.push(pick(s, "melee"));
  const counts = countKinds(results);
  return { pass: counts.player > 0, counts };
});

record("T2I2-ALLY-CONCEALED-NEVER-SINGLE-TARGETED-01", "a Concealed ally, with the player and another ally both available, is never chosen across many draws", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("scout", 20);
  const concealedAlly = { name: "Hidden", maxHealth: 100, health: 100, alive: true, position: "front", fading: false, concealed: true };
  const otherAlly = { name: "Visible", maxHealth: 100, health: 100, alive: true, position: "front", fading: false };
  s.party = [concealedAlly, otherAlly];
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  sb.seedRandom(777);
  const pick = sb.G("pickEnemyAttackTarget");
  let hitHidden = false;
  for (let i = 0; i < 200; i++) {
    const r = pick(s, "melee");
    if (r.kind === "ally" && r.ally === concealedAlly) hitHidden = true;
  }
  return { pass: !hitHidden, hitHidden };
});

record("T2I2-CONCEALED-PLAYER-ALONE-IS-TARGETED-WITH-PENALTY-01", "a Concealed player with NO living ally at all is targeted anyway, flagged with the -25 Accuracy 'alone' penalty", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("scout", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  s.combat.player.concealed = true;
  const pick = sb.G("pickEnemyAttackTarget");
  const result = pick(s, "melee");
  return { pass: result.kind === "player" && result.concealedAccuracyPenalty === 25, result };
});

record("T2I2-CONCEALED-ALLY-ALONE-WHILE-PLAYER-DOWNED-IS-TARGETED-WITH-PENALTY-01", "a Concealed ally is the only living friendly once the player is downed -- targeted anyway, flagged", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("scout", 20);
  const concealedAlly = { name: "Hidden", maxHealth: 100, health: 100, alive: true, position: "front", fading: false, concealed: true };
  s.party = [concealedAlly];
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  s.playerDowned = true;
  const pick = sb.G("pickEnemyAttackTarget");
  const result = pick(s, "melee");
  return { pass: result.kind === "ally" && result.ally === concealedAlly && result.concealedAccuracyPenalty === 25, result };
});

record("T2I2-CONCEALED-NEVER-AFFECTS-A-FORCED-TAUNT-TARGET-01", "an active ally taunt (getForcedAllyTarget) overrides everything, including Concealment -- unchanged early-return path", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("scout", 20);
  const taunter = { name: "Tank", maxHealth: 100, health: 100, alive: true, position: "front", fading: false, tauntTurnsLeft: 2 };
  s.party = [taunter];
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  s.combat.player.concealed = true;
  const pick = sb.G("pickEnemyAttackTarget");
  const result = pick(s, "melee");
  return { pass: result.kind === "ally" && result.ally === taunter && result.concealedAccuracyPenalty === undefined, result };
});

record("T2I2-CONCEALMENT-NEVER-TOUCHES-ALIVE-ALLIES-ALLYTARGETCANDIDATES-01", "aliveAllies/allyTargetCandidates (whatever an area attack reads) are untouched by Concealment -- 'area attacks still hit it'", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("scout", 20);
  const concealedAlly = { name: "Hidden", maxHealth: 100, health: 100, alive: true, position: "front", fading: false, concealed: true };
  s.party = [concealedAlly];
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const aliveAllies = sb.G("aliveAllies")(s);
  const candidates = sb.G("allyTargetCandidates")(s);
  return { pass: aliveAllies.includes(concealedAlly) && candidates.includes(concealedAlly), aliveAllies, candidates };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
