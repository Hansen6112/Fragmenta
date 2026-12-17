// Phase 4: solver write-up corrections (17 Dec handoff, item 1). Plain
// Node ledger (no Playwright) -- the code under test (summarizeClasses,
// sampleNoiseAt) is pure data-in/data-out, no engine dependency.
const { summarizeClasses, sampleNoiseAt } = require("../budget/solve.js");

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

record("P4W-SUMMARY-MATCHES-TABLE-01", "summarizeClasses names the actual highest and lowest classes from the table, not a stale assumption", () => {
  const perClass = { warrior: 0.58, scout: 0.78, apothecary: 0.68, mage: 0.56, bruise: 0.58 };
  const s = summarizeClasses(perClass);
  return {
    pass: s.highest.cls === "scout" && s.highest.rate === 0.78 && s.lowest.cls === "mage" && s.lowest.rate === 0.56 && s.line.includes("scout highest") && s.line.includes("mage lowest"),
    s,
  };
});

record("P4W-SUMMARY-REORDERS-WITH-DIFFERENT-TABLE-01", "a different table (Scout now lowest, Mage now highest) produces a different summary -- proves it's generated, not hand-written", () => {
  const perClass = { warrior: 0.96, scout: 0.62, apothecary: 0.94, mage: 0.98, bruise: 0.78 };
  const s = summarizeClasses(perClass);
  return { pass: s.highest.cls === "mage" && s.lowest.cls === "scout", s };
});

record("P4W-SUMMARY-IGNORES-NULL-CLASSES-01", "a class with no measured fights (null rate) is excluded from highest/lowest", () => {
  const perClass = { warrior: 0.8, scout: null, apothecary: 0.6 };
  const s = summarizeClasses(perClass);
  return { pass: s.highest.cls === "warrior" && s.lowest.cls === "apothecary", s };
});

record("P4W-SUMMARY-SINGLE-CLASS-01", "every class tied (or only one present) reports 'X only', not 'X highest, X lowest'", () => {
  const s = summarizeClasses({ warrior: 0.7 });
  return { pass: s.highest.cls === "warrior" && s.lowest.cls === "warrior" && s.line === "warrior only (70%)", s };
});

record("P4W-NOISE-SCALES-WITH-N-01", "sampleNoiseAt is in the stated ~7-10pt range at n=50, and shrinks at larger n (n=1000, the spec's real run size)", () => {
  const at50 = sampleNoiseAt(50);
  const at1000 = sampleNoiseAt(1000);
  return { pass: at50 >= 0.07 && at50 <= 0.10 && at1000 < at50, at50, at1000 };
});

record("P4W-NOISE-NEAR-MISS-WOULD-READ-WITHIN-NOISE-01", "a median just below band.winMin, within sampleNoiseAt(n), is the exact case the handoff describes as 'in band within noise'", () => {
  const n = 50;
  const noise = sampleNoiseAt(n);
  const band = { winMin: 0.50, winMax: 0.75 };
  const nearMissMedian = band.winMin - noise / 2; // inside the band once noise is accounted for
  const farMissMedian = band.winMin - noise * 3; // genuinely outside, even with noise
  const withinNoise = (m) => m >= band.winMin - noise && m <= band.winMax + noise;
  return { pass: withinNoise(nearMissMedian) && !withinNoise(farMissMedian), noise, nearMissMedian, farMissMedian };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
process.exitCode = passed === ledger.length ? 0 : 1;
