// Engine Build List Tier 2, item 7 (free actions, 23 Dec): "still to
// do: generic 'doesn't use the turn' flag with optional once-per-fight
// limit." Being a free action is structural (the resolver never calls
// beginTurn), already true of switchActiveElement; what's new here is
// a shared once-per-fight gate, for Unwritten Rite ("free action, once
// per fight, that resets a chosen cooldown") and any future free
// action shaped the same way. No such ability exists yet, so every
// test drives canUseFreeAction/markFreeActionUsed directly.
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

record("T2I7-FRESH-HOLDER-CAN-USE-01", "a holder with no freeActionsUsed dict at all can use any free action", () => {
  const sb = buildSandbox(true);
  const holder = {};
  return { pass: sb.G("canUseFreeAction")(holder, "unwritten_rite") === true, holder };
});

record("T2I7-MARK-USED-THEN-GATED-01", "marking a free action used makes canUseFreeAction false for that same id", () => {
  const sb = buildSandbox(true);
  const holder = {};
  sb.G("markFreeActionUsed")(holder, "unwritten_rite");
  return { pass: sb.G("canUseFreeAction")(holder, "unwritten_rite") === false && holder.freeActionsUsed.unwritten_rite === true, holder };
});

record("T2I7-DIFFERENT-ACTION-IDS-DONT-INTERFERE-01", "spending one free action never gates a different one on the same holder", () => {
  const sb = buildSandbox(true);
  const holder = {};
  sb.G("markFreeActionUsed")(holder, "unwritten_rite");
  return { pass: sb.G("canUseFreeAction")(holder, "some_other_free_action") === true, holder };
});

record("T2I7-MARKING-TWICE-IS-IDEMPOTENT-01", "marking the same free action used twice is harmless -- still just gated once", () => {
  const sb = buildSandbox(true);
  const holder = {};
  sb.G("markFreeActionUsed")(holder, "unwritten_rite");
  sb.G("markFreeActionUsed")(holder, "unwritten_rite");
  return { pass: sb.G("canUseFreeAction")(holder, "unwritten_rite") === false, holder };
});

record("T2I7-UNWRITTEN-RITE-SHAPE-01", "Unwritten Rite's own shape: a free action usable once, refused on a second attempt the same fight, with cooldowns untouched by the gate itself", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const player = s.combat.player;
  function tryUnwrittenRite() {
    if (!sb.G("canUseFreeAction")(player, "unwritten_rite")) return { ok: false, lines: ["You've already used this once this fight."] };
    sb.G("markFreeActionUsed")(player, "unwritten_rite");
    return { ok: true, lines: ["A forgotten working unwinds a cooldown."] };
  }
  const first = tryUnwrittenRite();
  const second = tryUnwrittenRite();
  return { pass: first.ok === true && second.ok === false, first, second };
});

record("T2I7-FREE-ACTION-NEVER-TOUCHES-ACTIONCOUNTER-01", "using a once-per-fight free action never advances actionCounter or lastElementSwitchRound -- it's not routed through beginTurn at all, same structural guarantee switchActiveElement already relies on", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const player = s.combat.player;
  const counterBefore = player.actionCounter;
  const switchRoundBefore = player.lastElementSwitchRound;
  sb.G("markFreeActionUsed")(player, "unwritten_rite");
  return { pass: player.actionCounter === counterBefore && player.lastElementSwitchRound === switchRoundBefore, counterBefore, counterAfter: player.actionCounter };
});

record("T2I7-FRESH-FIGHT-RESETS-THE-GATE-01", "freeActionsUsed never survives into the next fight -- combat.player is rebuilt fresh by startCombat, same as every other Tier 2 field with no PLAYER_FIELDS default", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  sb.G("markFreeActionUsed")(s.combat.player, "unwritten_rite");
  sb.G("startCombat")(s, "stoneback_beetle", 20); // fight 2
  return { pass: sb.G("canUseFreeAction")(s.combat.player, "unwritten_rite") === true, used: s.combat.player.freeActionsUsed };
});

record("T2I7-WORKS-ON-AN-ALLY-HOLDER-TOO-01", "the gate is generic over any holder, not just combat.player -- an ally record works identically", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  const ally = s.recruitAlly("hadrian");
  sb.G("recomputeAllyStats")(ally, 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  sb.G("markFreeActionUsed")(ally, "unwritten_rite");
  return { pass: sb.G("canUseFreeAction")(ally, "unwritten_rite") === false && sb.G("canUseFreeAction")(s.combat.player, "unwritten_rite") === true, allyFlags: ally.freeActionsUsed };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
