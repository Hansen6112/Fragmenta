// Phase 4: level-range loader (17 Dec handoff, item 5). Plain Node
// ledger (no Playwright) -- most tests here run against a SYNTHETIC
// CSV and a SYNTHETIC bestiary.js-shaped source file, built fresh in
// a temp directory per test and cleaned up after. Proves the
// mechanism, not the real content -- the real
// level_ranges_candidates.csv (233 rows, Tyler's own upload, 18 Dec)
// was dry-run directly (233 rows read, 144 to apply, 87 already
// approved, 2 scripted, 0 not found, 0 invalid -- matching its own
// needs_decision column's counts exactly), confirming the
// combined-range column support below against the real file, not
// just a synthetic one. Tyler approved the CSV and --apply landed on
// 26 Dec (144 applied, audit wired into tools/audit.js's live run) --
// the one test below that checks the REAL bestiary.js now expects
// that applied, clean state instead of the old "not loaded yet" one.
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  parseCSV, loadCsvRows, computeDiff, applyToBestiarySource, readBestiary, auditLevelRanges, splitRange, HEADER_ALIASES,
} = require("../load_level_ranges.js");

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

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "p4lr-"));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// A tiny bestiary.js-shaped source file, same `const BESTIARY = {...}`
// shape the real file uses -- enough for readBestiary/applyToBestiarySource
// to operate on.
function syntheticBestiarySource() {
  return [
    "const BESTIARY = {",
    "  wolf_cub: {",
    "    name: \"Wolf Cub\",",
    "    spawnRarity: \"common\",",
    "  },",
    "  marsh_crawler: {",
    "    name: \"Marsh Crawler\",",
    "    spawnRarity: \"rare\",",
    "  },",
    "  already_approved_npc: {",
    "    name: \"Already Approved NPC\",",
    "    spawnRarity: \"uncommon\",",
    "    levelRange: [6, 14],",
    "  },",
    "  story_boss: {",
    "    name: \"Story Boss\",",
    "    spawnRarity: \"unique\",",
    "    scriptedOnly: true,",
    "  },",
    "};",
    "",
  ].join("\n");
}

record("P4LR-PARSECSV-BASIC-01", "parseCSV splits a header row and data rows correctly, including a quoted field with an embedded comma", () => {
  const { header, rows } = parseCSV('id,lo,hi,note\nwolf_cub,1,5,"a, note"\nmarsh_crawler,10,15,plain\n');
  return { pass: header.length === 4 && rows.length === 2 && rows[0][3] === "a, note" && rows[1][0] === "marsh_crawler", header, rows };
});

record("P4LR-HEADER-ALIAS-MATCHING-01", "loadCsvRows finds id/lo/hi columns under several reasonable header spellings, not just the exact names", () => {
  const rows = loadCsvRows("Creature_ID,Level_Min,Level_Max\nwolf_cub,1,5\n");
  return { pass: rows.length === 1 && rows[0].id === "wolf_cub" && rows[0].lo === "1" && rows[0].hi === "5", rows };
});

record("P4LR-HEADER-NO-MATCH-THROWS-LOUDLY-01", "loadCsvRows throws, listing the headers it actually saw, when none of them match any known alias -- never silently guesses a column", () => {
  let threw = false, message = "";
  try {
    loadCsvRows("foo,bar,baz\n1,2,3\n");
  } catch (e) {
    threw = true;
    message = e.message;
  }
  return { pass: threw && message.includes("foo") && message.includes("bar") && message.includes("baz"), message };
});

record("P4LR-SPLIT-RANGE-PARSES-COMBINED-FORMAT-01", "splitRange splits a combined 'lo-hi' cell into its two numbers, including the spaced variant, and returns empty strings (never throws) for anything else", () => {
  const a = splitRange("1-30");
  const b = splitRange("22 - 30");
  const c = splitRange("(scripted)");
  const d = splitRange("");
  return {
    pass: a.lo === "1" && a.hi === "30" && b.lo === "22" && b.hi === "30" && c.lo === "" && c.hi === "" && d.lo === "" && d.hi === "",
    a, b, c, d,
  };
});

record("P4LR-LOAD-CSV-ROWS-USES-COMBINED-RANGE-COLUMN-01", "loadCsvRows reads id + a single combined range column (Tyler's real CSV's own shape -- 'proposed_range', e.g. \"1-30\") when no separate lo/hi columns exist, including an unparseable '(scripted)' cell passing through as empty rather than throwing", () => {
  const rows = loadCsvRows('id,proposed_range\nwolf_cub,1-30\nstory_boss,(scripted)\n');
  return {
    pass: rows.length === 2 && rows[0].id === "wolf_cub" && rows[0].lo === "1" && rows[0].hi === "30" && rows[1].id === "story_boss" && rows[1].lo === "" && rows[1].hi === "",
    rows,
  };
});

record("P4LR-COMPUTE-DIFF-ALL-FIVE-BUCKETS-01", "computeDiff sorts every CSV row into exactly one of: apply, skip (already approved), skip (scripted), not found, or invalid", () => {
  const bestiary = {
    wolf_cub: { spawnRarity: "common" },
    already_approved_npc: { spawnRarity: "uncommon", levelRange: [6, 14] },
    story_boss: { spawnRarity: "unique", scriptedOnly: true },
  };
  const rows = [
    { id: "wolf_cub", lo: "1", hi: "5" },
    { id: "already_approved_npc", lo: "6", hi: "14" },
    { id: "story_boss", lo: "20", hi: "25" },
    { id: "no_such_creature", lo: "1", hi: "5" },
    { id: "wolf_cub", lo: "10", hi: "2" }, // lo > hi, invalid -- but wolf_cub already consumed above in toApply, so this exercises the SAME id appearing twice, independently, not a dedupe bug
  ];
  const diff = computeDiff(bestiary, rows);
  return {
    pass: diff.toApply.length === 1 && diff.toApply[0].id === "wolf_cub" && diff.toApply[0].lo === 1 && diff.toApply[0].hi === 5 &&
      diff.skippedApproved.length === 1 && diff.skippedApproved[0].id === "already_approved_npc" &&
      diff.skippedScripted.length === 1 && diff.skippedScripted[0].id === "story_boss" &&
      diff.notFound.length === 1 && diff.notFound[0].id === "no_such_creature" &&
      diff.invalid.length === 1 && diff.invalid[0].id === "wolf_cub",
    diff,
  };
});

record("P4LR-END-TO-END-APPLY-IS-CORRECT-AND-IDEMPOTENT-01", "a full dry-run then --apply cycle against a synthetic bestiary.js-shaped file writes exactly the expected levelRange fields, parses back cleanly, and a second apply is a true no-op", () => {
  return withTempDir((dir) => {
    const bestiaryPath = path.join(dir, "bestiary.js");
    fs.writeFileSync(bestiaryPath, syntheticBestiarySource());
    const csvPath = path.join(dir, "candidates.csv");
    fs.writeFileSync(csvPath, "id,lo,hi\nwolf_cub,1,5\nmarsh_crawler,11,15\nalready_approved_npc,6,14\nstory_boss,20,25\n");

    const rows1 = loadCsvRows(fs.readFileSync(csvPath, "utf8"));
    const bestiary1 = readBestiary(bestiaryPath);
    const diff1 = computeDiff(bestiary1, rows1);
    if (diff1.toApply.length !== 2) return { pass: false, reason: "expected 2 rows to apply on first pass", diff1 };
    applyToBestiarySource(bestiaryPath, diff1.toApply);

    const bestiary2 = readBestiary(bestiaryPath); // re-read the FILE JUST WRITTEN, not a cached copy
    const wolfOk = JSON.stringify(bestiary2.wolf_cub.levelRange) === JSON.stringify([1, 5]);
    const marshOk = JSON.stringify(bestiary2.marsh_crawler.levelRange) === JSON.stringify([11, 15]);
    const approvedUnchanged = JSON.stringify(bestiary2.already_approved_npc.levelRange) === JSON.stringify([6, 14]);
    const scriptedUntouched = !bestiary2.story_boss.levelRange;

    // Idempotency: rerunning against the JUST-WRITTEN file sees both
    // newly-written rows as "already approved" now, and the CSV's own
    // already_approved_npc/story_boss rows exactly as before.
    const diff2 = computeDiff(bestiary2, rows1);
    const secondPassIsNoOp = diff2.toApply.length === 0 && diff2.skippedApproved.length === 3 && diff2.skippedScripted.length === 1;

    return { pass: wolfOk && marshOk && approvedUnchanged && scriptedUntouched && secondPassIsNoOp, wolfOk, marshOk, approvedUnchanged, scriptedUntouched, diff2 };
  });
});

record("P4LR-AUDIT-RULE-FLAGS-MISSING-LEVEL-RANGE-01", "auditLevelRanges flags a non-scripted creature with no levelRange at all -- the 'every creature has one' half of item 5's own rule", () => {
  const bestiary = { wolf_cub: { spawnRarity: "common" } };
  const errors = auditLevelRanges(bestiary, { common: 1, uncommon: 6, rare: 11, epic: 16, unique: 21 });
  return { pass: errors.length === 1 && errors[0].includes("wolf_cub") && errors[0].includes("missing"), errors };
});

record("P4LR-AUDIT-RULE-FLAGS-LOW-LOWER-BOUND-01", "auditLevelRanges flags a creature whose authored levelRange's own lower bound sits below its rarity's unlock level -- the 'lower bound >= unlock' half of item 5's own rule, distinct from tools/audit.js's existing upper-bound check", () => {
  const bestiary = { marsh_crawler: { spawnRarity: "rare", levelRange: [5, 20] } }; // rare unlocks at 11; authored lo is 5
  const errors = auditLevelRanges(bestiary, { common: 1, uncommon: 6, rare: 11, epic: 16, unique: 21 });
  return { pass: errors.length === 1 && errors[0].includes("marsh_crawler") && errors[0].includes("11"), errors };
});

record("P4LR-AUDIT-RULE-SKIPS-SCRIPTED-AND-EXEMPT-01", "auditLevelRanges skips scriptedOnly creatures (fixed set pieces) and levelBandExempt creatures (hand-placed, never randomly rolled) -- neither needs a levelRange at all", () => {
  const bestiary = {
    story_boss: { spawnRarity: "unique", scriptedOnly: true },
    hand_placed_npc: { spawnRarity: "common", levelBandExempt: true },
  };
  const errors = auditLevelRanges(bestiary, { common: 1, uncommon: 6, rare: 11, epic: 16, unique: 21 });
  return { pass: errors.length === 0, errors };
});

record("P4LR-AUDIT-RULE-PASSES-CLEAN-DATA-01", "auditLevelRanges reports zero errors once every non-scripted creature has a levelRange whose lower bound already respects its rarity's unlock level -- the state the real load is meant to reach", () => {
  const bestiary = {
    wolf_cub: { spawnRarity: "common", levelRange: [1, 8] },
    marsh_crawler: { spawnRarity: "rare", levelRange: [11, 20] },
    already_approved_npc: { spawnRarity: "uncommon", levelRange: [6, 14] },
    story_boss: { spawnRarity: "unique", scriptedOnly: true },
  };
  const errors = auditLevelRanges(bestiary, { common: 1, uncommon: 6, rare: 11, epic: 16, unique: 21 });
  return { pass: errors.length === 0, errors };
});

record("P4LR-AUDIT-RULE-AGAINST-TODAYS-REAL-BESTIARY-PASSES-CLEAN-01", "running auditLevelRanges against the REAL, current bestiary.js reports zero errors -- the 26 Dec level_ranges_candidates.csv --apply run landed (144 applied, 87 already set, 2 scripted) and this check is now wired into tools/audit.js's own live run, matching", () => {
  const { buildSandbox } = require("../sim/sim_common.js");
  const sb = buildSandbox();
  const unlockLevelTable = sb.G("SPAWN_RARITY_UNLOCK_LEVEL");
  const errors = auditLevelRanges(sb.BESTIARY, unlockLevelTable);
  return { pass: errors.length === 0, errorCount: errors.length };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
process.exitCode = passed === ledger.length ? 0 : 1;
