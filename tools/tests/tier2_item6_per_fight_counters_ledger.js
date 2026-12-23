// Engine Build List Tier 2, item 6 (per-fight counters, 23 Dec): a
// generic resource that builds, caps, decays, triggers at cap, and is
// spendable, resetting each fight. Serves Berserker's Rage, Deepfire's
// Volatility, Wildcasting's Strain. No such ability exists yet, so
// every test here drives the primitive directly against a plain stub
// holder with made-up field names (rage/volatility/strain), the same
// "test with stub abilities" shape every other Tier 2 item used.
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

record("T2I6-GAIN-BASIC-01", "gainCounter adds the amount and reports before/after/gained", () => {
  const sb = buildSandbox(true);
  const holder = {};
  const r = sb.G("gainCounter")(holder, "rage", 5, 100);
  return { pass: holder.rage === 5 && r.before === 0 && r.after === 5 && r.gained === 5 && r.atCap === false, r, rage: holder.rage };
});

record("T2I6-GAIN-RAGE-SHAPE-01", "Rage's own shape: +5 per hit landed, +1 per 2% max Health taken, accumulating across several gains toward a 100 cap", () => {
  const sb = buildSandbox(true);
  const holder = { rage: 0 };
  sb.G("gainCounter")(holder, "rage", 5, 100); // hit landed
  sb.G("gainCounter")(holder, "rage", 1, 100); // 2% max HP taken
  sb.G("gainCounter")(holder, "rage", 5, 100); // another hit landed
  return { pass: holder.rage === 11, rage: holder.rage };
});

record("T2I6-GAIN-CAPS-AT-MAX-NEVER-OVERFLOWS-01", "gainCounter never pushes the stored value past its cap, even when the gain would overshoot", () => {
  const sb = buildSandbox(true);
  const holder = { rage: 97 };
  const r = sb.G("gainCounter")(holder, "rage", 5, 100);
  return { pass: holder.rage === 100 && r.after === 100 && r.gained === 3 && r.atCap === true, r, rage: holder.rage };
});

record("T2I6-GAIN-VOLATILITY-STACK-SHAPE-01", "Volatility's own shape: +1 stack per bomb, capped at 5, atCap flips true exactly on reaching 5", () => {
  const sb = buildSandbox(true);
  const holder = { volatility: 0 };
  let atCapHistory = [];
  for (let i = 0; i < 6; i++) {
    const r = sb.G("gainCounter")(holder, "volatility", 1, 5);
    atCapHistory.push(r.atCap);
  }
  return { pass: holder.volatility === 5 && atCapHistory.join(",") === "false,false,false,false,true,true", atCapHistory, volatility: holder.volatility };
});

record("T2I6-DECAY-BASIC-01", "decayCounter subtracts the amount and never goes below 0", () => {
  const sb = buildSandbox(true);
  const holder = { strain: 3 };
  const r1 = sb.G("decayCounter")(holder, "strain", 1);
  const r2 = sb.G("decayCounter")(holder, "strain", 1);
  const r3 = sb.G("decayCounter")(holder, "strain", 1);
  const r4 = sb.G("decayCounter")(holder, "strain", 1); // already 0
  return { pass: r1.after === 2 && r2.after === 1 && r3.after === 0 && r4.after === 0 && holder.strain === 0, r1, r2, r3, r4 };
});

record("T2I6-STRAIN-GAIN-AND-DECAY-SHAPE-01", "Strain's own shape: +1 per spell cast, decays by 1 on a turn that doesn't add it, capped at 5", () => {
  const sb = buildSandbox(true);
  const holder = { strain: 0 };
  sb.G("gainCounter")(holder, "strain", 1, 5); // cast a Wildcasting spell
  sb.G("gainCounter")(holder, "strain", 1, 5); // cast another
  sb.G("decayCounter")(holder, "strain", 1); // a turn without a Wildcasting spell
  return { pass: holder.strain === 1, strain: holder.strain };
});

record("T2I6-SPEND-SUFFICIENT-01", "spendCounter deducts the amount when enough is available", () => {
  const sb = buildSandbox(true);
  const holder = { rage: 60 };
  const r = sb.G("spendCounter")(holder, "rage", 50);
  return { pass: r.spent === 50 && r.after === 10 && r.insufficient === false && holder.rage === 10, r, rage: holder.rage };
});

record("T2I6-SPEND-INSUFFICIENT-IS-A-NOOP-01", "spendCounter refuses and leaves the counter untouched when not enough is available", () => {
  const sb = buildSandbox(true);
  const holder = { rage: 30 };
  const r = sb.G("spendCounter")(holder, "rage", 50);
  return { pass: r.spent === 0 && r.insufficient === true && holder.rage === 30, r, rage: holder.rage };
});

record("T2I6-SPEND-ALL-BASIC-01", "spendAllCounter (Worldbreaker/Butcher's Gamble/Gethak Unbound's own shape) drains the counter to 0 and reports how much was spent", () => {
  const sb = buildSandbox(true);
  const holder = { rage: 73 };
  const r = sb.G("spendAllCounter")(holder, "rage", null);
  return { pass: r.spent === 73 && r.after === 0 && holder.rage === 0, r, rage: holder.rage };
});

record("T2I6-SPEND-ALL-RESPECTS-A-MINIMUM-01", "Worldbreaker's own 'spends all Rage (minimum 50)' shape: spendAllCounter refuses below the minimum and leaves the counter untouched", () => {
  const sb = buildSandbox(true);
  const holder = { rage: 40 };
  const r = sb.G("spendAllCounter")(holder, "rage", 50);
  return { pass: r.spent === 0 && r.insufficient === true && holder.rage === 40, r, rage: holder.rage };
});

record("T2I6-SPEND-ALL-AT-EXACTLY-THE-MINIMUM-SUCCEEDS-01", "spendAllCounter succeeds when the counter is exactly at the stated minimum", () => {
  const sb = buildSandbox(true);
  const holder = { rage: 50 };
  const r = sb.G("spendAllCounter")(holder, "rage", 50);
  return { pass: r.spent === 50 && r.after === 0 && holder.rage === 0, r };
});

record("T2I6-RESET-COUNTER-01", "resetCounter (Frenzy's own 'Rage empties when it ends' shape) zeroes the field directly", () => {
  const sb = buildSandbox(true);
  const holder = { rage: 85 };
  sb.G("resetCounter")(holder, "rage");
  return { pass: holder.rage === 0, rage: holder.rage };
});

record("T2I6-SEPARATE-FIELDS-DONT-INTERFERE-01", "Rage, Volatility and Strain can coexist as distinct fields on the same holder without interfering with each other", () => {
  const sb = buildSandbox(true);
  const holder = {};
  sb.G("gainCounter")(holder, "rage", 20, 100);
  sb.G("gainCounter")(holder, "volatility", 3, 5);
  sb.G("gainCounter")(holder, "strain", 2, 5);
  sb.G("spendCounter")(holder, "rage", 10);
  return { pass: holder.rage === 10 && holder.volatility === 3 && holder.strain === 2, holder };
});

record("T2I6-REAL-PLAYER-HOLDER-WORKS-THE-SAME-01", "the primitive works identically against a real combat.player object, not just a bare stub", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const r = sb.G("gainCounter")(s.combat.player, "rage", 5, 100);
  return { pass: s.combat.player.rage === 5 && r.after === 5, rage: s.combat.player.rage, r };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
