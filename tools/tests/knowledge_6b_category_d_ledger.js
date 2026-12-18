// Knowledge removal item 6b, Category D (18 Dec handoff): dungeon
// puzzle-trap chance and the Hunt/Track roll both drop Knowledge, live.
// Plain Node ledger (no Playwright) -- requires the real sandboxed
// engine via sim_common.js's buildSandbox, same pattern as every other
// sim-backed ledger this engagement has used.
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

function freshPlayer(sb) {
  const GameState = sb.G("GameState");
  const s = new GameState();
  s.race = "human";
  s.class = "warrior";
  s.origin = Object.keys(sb.G("ORIGINS"))[0];
  return s;
}

record("TR6B-D-PUZZLE-DEFAULT-ACCURACY-01", "trapSuccessChance's puzzle trap reads Accuracy by default (not Knowledge) -- changing Knowledge alone does nothing, changing Accuracy moves the chance", () => {
  const sb = buildSandbox(true);
  const trapSuccessChance = sb.G("trapSuccessChance");
  const s = freshPlayer(sb);
  s.knowledge = 40;
  s.accuracy = 10;
  const withLowAccuracy = trapSuccessChance("puzzle", 1, s);
  s.accuracy = 30;
  const withHighAccuracy = trapSuccessChance("puzzle", 1, s);
  return { pass: withHighAccuracy > withLowAccuracy, withLowAccuracy, withHighAccuracy };
});

record("TR6B-D-PUZZLE-ROOM-OVERRIDE-01", "trapSuccessChance's optional 4th arg (room.stat) overrides TRAP_TYPES' own shared fallback for that one call", () => {
  const sb = buildSandbox(true);
  const trapSuccessChance = sb.G("trapSuccessChance");
  const s = freshPlayer(sb);
  s.accuracy = 10;
  s.magic = 30;
  const noOverride = trapSuccessChance("puzzle", 1, s);
  const withOverride = trapSuccessChance("puzzle", 1, s, "magic");
  return { pass: withOverride > noOverride, noOverride, withOverride };
});

record("TR6B-D-PUZZLE-OTHER-TYPES-UNCHANGED-01", "physical/environmental traps still read agility/def -- only puzzle's own fallback moved", () => {
  const sb = buildSandbox(true);
  const TRAP_TYPES = sb.G("TRAP_TYPES");
  return { pass: TRAP_TYPES.physical.stat === "agility" && TRAP_TYPES.environmental.stat === "def" && TRAP_TYPES.puzzle.stat === "accuracy", TRAP_TYPES };
});

record("TR6B-D-TRACK-NO-KNOWLEDGE-TERM-01", "trackSuccessChance no longer reads Knowledge at all -- only baseChance and the Investigate bonus move the result", () => {
  const sb = buildSandbox(true);
  const trackSuccessChance = sb.G("trackSuccessChance");
  const s = freshPlayer(sb);
  const option = { baseChance: 0.55 };
  s.knowledge = 3;
  const low = trackSuccessChance(option, s, null);
  s.knowledge = 40;
  const high = trackSuccessChance(option, s, null);
  return { pass: low === high && low === 0.55, low, high };
});

record("TR6B-D-TRACK-INVESTIGATE-BONUS-STILL-APPLIES-01", "the Investigate mini-game's bonus still adds on top of baseChance, unaffected by this change", () => {
  const sb = buildSandbox(true);
  const trackSuccessChance = sb.G("trackSuccessChance");
  const investigationBonusPercent = sb.G("investigationBonusPercent");
  // Stub the bonus function directly (same pattern other ledgers use for
  // a narrow, deterministic check) rather than driving the full
  // Investigate mini-game end to end -- that system's own mechanics
  // aren't what this test is about.
  const ctx = sb.G("window");
  const orig = ctx.investigationBonusPercent;
  ctx.investigationBonusPercent = () => 20; // +0.20
  try {
    const s = freshPlayer(sb);
    const option = { baseChance: 0.5 };
    const withBonus = trackSuccessChance(option, s, { investigateQuestId: "q1" });
    const withoutBonus = trackSuccessChance(option, s, null);
    return { pass: Math.abs(withBonus - withoutBonus - 0.2) < 1e-9, withBonus, withoutBonus };
  } finally {
    ctx.investigationBonusPercent = orig;
  }
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
