// Bugfix regression (Tyler, 18 Dec): balance_gate.js crashed
// (`TypeError: Cannot read properties of undefined (reading 'n')`,
// balance_gate_core.js's own summarizeBucket) whenever a narrow
// --anchors/--classes filter left some GATE_TABLE encounterClass (or
// ambushInfo dangerClass/ambushState) bucket completely untouched --
// partyBuckets[ec]/soloBuckets[ec]/ambushInfoBuckets[key] are only
// created lazily, as fights actually land in them, so an ec no
// filtered fight ever reaches stays `undefined`, not an empty
// newBucket(). "Routine reruns of only the changed creatures are
// exactly that filtered usage" (Tyler's own words) -- a single-anchor,
// single-class run like the one this file drives reliably reproduces
// it, since a lone Normal-tier anchor never spawns an Elite/Boss/
// World-boss-class fight.
//
// Spawns the REAL CLI as a child process (unlike every other ledger in
// this suite, which drives the engine in-process via sim_common.js's
// buildSandbox) -- the bug lives in balance_gate.js's own argv-driven
// main()/worker_threads path, not in a pure function reachable any
// other way; summarizeBucket's own fix is a one-line null guard with
// nothing else worth isolating. --n 5 and a single anchor/class keep
// this fast (confirmed: ~0.3s).
const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const SCRIPT = path.join(ROOT, "tools", "budget", "balance_gate.js");

const ledger = [];
function record(code, description, fn) {
  let passed = false, detail = null;
  try { detail = fn(); passed = !!detail.pass; } catch (e) { detail = { error: e.message, stack: (e.stack || "").split("\n").slice(0, 4).join(" / ") }; }
  ledger.push({ code, description, passed, detail });
}

function runGate(args) {
  const outFile = path.join(os.tmpdir(), `balance_gate_narrow_filter_ledger_${process.pid}_${Math.random().toString(36).slice(2)}.json`);
  const result = spawnSync("node", [SCRIPT, "--n", "5", "--seed", "42", "--out", outFile, ...args], { encoding: "utf8", cwd: ROOT, timeout: 30000 });
  let outJson = null;
  if (fs.existsSync(outFile)) {
    outJson = JSON.parse(fs.readFileSync(outFile, "utf8"));
    fs.unlinkSync(outFile);
  }
  return { status: result.status, stdout: result.stdout || "", stderr: result.stderr || "", error: result.error, outJson };
}

record("BG-NARROW-FILTER-SINGLE-ANCHOR-CLASS-NO-CRASH-01", "--anchors <one Normal anchor> --classes <one class> exits 0 instead of crashing -- Elite/Boss/World-boss buckets are never touched by a lone Normal anchor's own fights", () => {
  const r = runGate(["--anchors", "stoneback_beetle", "--classes", "warrior"]);
  return { pass: r.status === 0 && !r.error, status: r.status, stderr: r.stderr.slice(0, 500) };
});

record("BG-NARROW-FILTER-REPORTS-EMPTY-BUCKETS-NOT-BLANK-01", "the untouched encounterClass buckets print '(no fights spawned this class)' rather than being silently skipped or crashing", () => {
  const r = runGate(["--anchors", "stoneback_beetle", "--classes", "warrior"]);
  const touchedOne = /^normal\s+PASS|^normal\s+FAIL/m.test(r.stdout);
  const untouchedThree = (r.stdout.match(/\(no fights spawned this class\)/g) || []).length;
  return { pass: r.status === 0 && touchedOne && untouchedThree === 3, touchedOne, untouchedThree, stdout: r.stdout.slice(0, 800) };
});

record("BG-NARROW-FILTER-OUT-JSON-NULL-PARTY-FOR-EMPTY-ECS-01", "the --out JSON's own summary has party/solo: null for an untouched encounterClass, not a missing/crashed key", () => {
  const r = runGate(["--anchors", "stoneback_beetle", "--classes", "warrior"]);
  if (!r.outJson) return { pass: false, reason: "no output JSON written", stderr: r.stderr.slice(0, 500) };
  const summary = r.outJson.summary;
  const normalTouched = summary.normal && summary.normal.party && summary.normal.party.n > 0;
  const eliteEmpty = summary.elite && summary.elite.party === null && summary.elite.solo === null;
  const bossEmpty = summary.boss && summary.boss.party === null && summary.boss.solo === null;
  const worldBossEmpty = summary.world_boss && summary.world_boss.party === null && summary.world_boss.solo === null;
  return { pass: !!(normalTouched && eliteEmpty && bossEmpty && worldBossEmpty), summary };
});

record("BG-NARROW-FILTER-AMBUSHINFO-NULL-FOR-UNTOUCHED-DANGERCLASS-01", "ambushInfo's own per-(dangerClass, ambushState) summaries are null for a dangerClass this filter never reaches (elite), not a crash", () => {
  const r = runGate(["--anchors", "stoneback_beetle", "--classes", "warrior"]);
  if (!r.outJson) return { pass: false, reason: "no output JSON written", stderr: r.stderr.slice(0, 500) };
  const ai = r.outJson.ambushInfo;
  const normalPresent = ai.normal && ai.normal.party && ai.normal.party.n > 0;
  const elitePresentButEmpty = ai.elite && ai.elite.party === null && ai.elite.enemy === null;
  return { pass: !!(normalPresent && elitePresentButEmpty), ambushInfo: ai };
});

record("BG-NARROW-FILTER-DIFFERENT-SINGLE-CLASS-ALSO-NO-CRASH-01", "a second, unrelated single-anchor/single-class narrow filter (confirms this isn't specific to one anchor/class pair) also exits 0", () => {
  const r = runGate(["--anchors", "mirrorfish", "--classes", "mage"]);
  return { pass: r.status === 0 && !r.error, status: r.status, stderr: r.stderr.slice(0, 500) };
});

const passed = ledger.filter((r) => r.passed).length;
console.log(JSON.stringify(ledger, null, 2));
console.log(`\n${passed}/${ledger.length} passed`);
if (passed !== ledger.length) {
  console.log("FAILURES:");
  for (const r of ledger) if (!r.passed) console.log(`  ${r.code}: ${r.description}\n    detail: ${JSON.stringify(r.detail)}`);
}
console.log(`RESULT: ${passed}/${ledger.length}`);
