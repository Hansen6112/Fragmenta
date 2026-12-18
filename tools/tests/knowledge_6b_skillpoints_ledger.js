// Knowledge removal item 6b, Category A (18 Dec handoff): the skill-
// point pool (earning schedule, spending, the rank-5 quest gate, save
// migration). Plain Node ledger (no Playwright) -- requires the real
// sandboxed engine via sim_common.js's buildSandbox, same pattern as
// every other sim-backed ledger this engagement has used.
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

// Sums xpToNextLevel(l) for l in [from, to), i.e. exactly enough XP to
// carry a character already AT `from` up to (not past) level `to`.
function xpBetween(sb, from, to) {
  const xpToNextLevel = sb.G("xpToNextLevel");
  let total = 0;
  for (let l = from; l < to; l++) total += xpToNextLevel(l);
  return total;
}

record("TR6B-SP-FORMULA-01", "skillPointsEarnedAtLevel: 1 at creation, +1 per odd level 3-25, +1 extra each at 10 and 12 -- 15 total by 25", () => {
  const sb = buildSandbox(true);
  const f = sb.G("skillPointsEarnedAtLevel");
  const expected = { 1: 1, 2: 1, 3: 2, 4: 2, 5: 3, 9: 5, 10: 6, 11: 7, 12: 8, 13: 9, 24: 14, 25: 15 };
  const mismatches = Object.entries(expected).filter(([lv, n]) => f(Number(lv)) !== n);
  return { pass: mismatches.length === 0, mismatches, got: Object.fromEntries(Object.keys(expected).map((lv) => [lv, f(Number(lv))])) };
});

record("TR6B-SP-CREATION-01", "A brand-new GameState starts with 1 skill point and empty profession state", () => {
  const sb = buildSandbox(true);
  const s = freshPlayer(sb);
  return { pass: s.skillPoints === 1 && Object.keys(s.professionRanks).length === 0 && Object.keys(s.professionRank5Quests).length === 0, skillPoints: s.skillPoints, professionRanks: s.professionRanks };
});

record("TR6B-SP-LEVELUP-FULL-01", "Leveling a fresh character all the way to the cap (25) via real gainXp lands on exactly 15 skill points", () => {
  const sb = buildSandbox(true);
  const s = freshPlayer(sb);
  s.gainXp(xpBetween(sb, 1, 25) + 1); // +1 slack, harmless -- gainXp stops dead at LEVEL_CAP regardless of leftover xp
  const f = sb.G("skillPointsEarnedAtLevel");
  return { pass: s.level === 25 && s.skillPoints === 15 && s.skillPoints === f(25), level: s.level, skillPoints: s.skillPoints };
});

record("TR6B-SP-LEVELUP-INCREMENTAL-01", "Leveling one level at a time through 3, 9, 10, 11, 12, 13 matches skillPointsEarnedAtLevel at every checkpoint (cross-checks gainXp's own incremental awards against the independent formula)", () => {
  const sb = buildSandbox(true);
  const s = freshPlayer(sb);
  const f = sb.G("skillPointsEarnedAtLevel");
  const checkpoints = [3, 9, 10, 11, 12, 13];
  const mismatches = [];
  let at = 1;
  for (const target of checkpoints) {
    s.gainXp(xpBetween(sb, at, target));
    at = target;
    if (s.level !== target || s.skillPoints !== f(target)) mismatches.push({ target, level: s.level, skillPoints: s.skillPoints, expected: f(target) });
  }
  return { pass: mismatches.length === 0, mismatches };
});

record("TR6B-SP-SPEND-01", "cmdProfession spends exactly 1 point and raises the named profession's rank by 1", () => {
  const sb = buildSandbox(true);
  const s = freshPlayer(sb);
  s.skillPoints = 3;
  const cmdProfession = sb.G("cmdProfession");
  const before = s.skillPoints;
  const lines = cmdProfession("artificing", s);
  return {
    pass: s.skillPoints === before - 1 && s.professionRanks.artificing === 1 && /rank 1/.test(lines[0]),
    skillPoints: s.skillPoints, rank: s.professionRanks.artificing, lines,
  };
});

record("TR6B-SP-SPEND-NO-POINTS-01", "cmdProfession with 0 skill points refuses -- no rank change", () => {
  const sb = buildSandbox(true);
  const s = freshPlayer(sb);
  s.skillPoints = 0;
  const cmdProfession = sb.G("cmdProfession");
  const lines = cmdProfession("artificing", s);
  return { pass: !s.professionRanks.artificing && /don't have a skill point/.test(lines[0]), lines };
});

record("TR6B-SP-SPEND-UNKNOWN-01", "cmdProfession rejects a name matching no profession, charging nothing", () => {
  const sb = buildSandbox(true);
  const s = freshPlayer(sb);
  s.skillPoints = 5;
  const cmdProfession = sb.G("cmdProfession");
  const lines = cmdProfession("basketweaving", s);
  return { pass: s.skillPoints === 5 && /No profession matches/.test(lines[0]), lines };
});

record("TR6B-SP-RANK5-GATE-01", "Raising rank 4 -> 5 is blocked without professionRank5Quests, even with points to spend; setting the flag unblocks it", () => {
  const sb = buildSandbox(true);
  const s = freshPlayer(sb);
  const PROFESSION_MAX_RANK = sb.G("PROFESSION_MAX_RANK");
  s.skillPoints = 5;
  s.professionRanks.medicine = PROFESSION_MAX_RANK - 1; // rank 4
  const cmdProfession = sb.G("cmdProfession");
  const blocked = cmdProfession("medicine", s);
  const blockedOk = s.skillPoints === 5 && s.professionRanks.medicine === PROFESSION_MAX_RANK - 1 && /quest/.test(blocked[0]);
  s.professionRank5Quests.medicine = true;
  const allowed = cmdProfession("medicine", s);
  const allowedOk = s.skillPoints === 4 && s.professionRanks.medicine === PROFESSION_MAX_RANK;
  return { pass: blockedOk && allowedOk, blocked, allowed, finalRank: s.professionRanks.medicine };
});

record("TR6B-SP-MAXRANK-01", "A profession already at PROFESSION_MAX_RANK refuses further spending", () => {
  const sb = buildSandbox(true);
  const s = freshPlayer(sb);
  const PROFESSION_MAX_RANK = sb.G("PROFESSION_MAX_RANK");
  s.skillPoints = 5;
  s.professionRanks.beastHandling = PROFESSION_MAX_RANK;
  const cmdProfession = sb.G("cmdProfession");
  const lines = cmdProfession("beast handling", s);
  return { pass: s.skillPoints === 5 && /maximum rank/.test(lines[0]), lines };
});

record("TR6B-SP-SAVE-MIGRATION-NEW-FIELD-01", "A save from before skillPoints existed grants the full total its level has earned, with no profession ranks to carry over", () => {
  const sb = buildSandbox(true);
  const GameState = sb.G("GameState");
  const f = sb.G("skillPointsEarnedAtLevel");
  const freshSave = new GameState();
  freshSave.level = 12;
  const data = JSON.parse(JSON.stringify(freshSave.toJSON()));
  delete data.skillPoints;
  delete data.professionRanks;
  delete data.professionRank5Quests;
  const loaded = GameState.fromJSON(data);
  return { pass: loaded.skillPoints === f(12) && Object.keys(loaded.professionRanks).length === 0, skillPoints: loaded.skillPoints, expected: f(12) };
});

record("TR6B-SP-SAVE-MIGRATION-EXISTING-FIELD-01", "A save that already has skillPoints/professionRanks (post-6b) loads them as-is -- migration never overrides a real value", () => {
  const sb = buildSandbox(true);
  const GameState = sb.G("GameState");
  const freshSave = new GameState();
  freshSave.level = 12;
  freshSave.skillPoints = 3; // player already spent some of the 8 they'd have earned by level 12
  freshSave.professionRanks = { artificing: 5 };
  const data = JSON.parse(JSON.stringify(freshSave.toJSON()));
  const loaded = GameState.fromJSON(data);
  return { pass: loaded.skillPoints === 3 && loaded.professionRanks.artificing === 5, skillPoints: loaded.skillPoints, professionRanks: loaded.professionRanks };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
