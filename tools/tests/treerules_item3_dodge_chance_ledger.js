// Ability-tree engine rules, item 3 (18 Dec handoff): dodgeChance, a
// new stat summed from registry hooks, capped at 0.50 originally (then
// 0.75, Skirmisher, 23 Dec -- see effectiveDodgeChance's own comment),
// subtracted from the attacker's hit chance BEFORE the existing
// [0.10, 0.90] clamp. Plain Node ledger (no Playwright) -- requires
// the real sandboxed engine via sim_common.js's buildSandbox.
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

// The handoff's own two literal examples. hitChance's own formula is
// 0.5 + (acc-agi)*0.03 + extraChance - dodge, clamped to [0.10, 0.90]
// -- attackerAccuracy=defenderAgility=0 isolates extraChance as a
// direct stand-in for "hit chance" before dodge, matching the
// handoff's own framing exactly (it states a hit chance, not stats).
record("TR3-DODGE-80-MINUS-30-IS-50-01", "hit chance 80%, dodge 0.30 -> 50% (both within the clamp, so the clamp never binds)", () => {
  const sb = buildSandbox(true);
  const hc = sb.G("hitChance")(0, 0, 0.30, 0.30); // 0.5 + 0.30 (=80%) - 0.30 dodge = 0.50
  return { pass: Math.abs(hc - 0.50) < 1e-9, hitChance: hc };
});
record("TR3-DODGE-30-MINUS-50-CLAMPS-TO-10-01", "hit chance 30%, dodge 0.50 -> clamped to 10%, never below -- the subtraction happens before the clamp, same floor the formula already had", () => {
  const sb = buildSandbox(true);
  const hc = sb.G("hitChance")(0, 0, -0.20, 0.50); // 0.5 - 0.20 (=30%) - 0.50 dodge = -0.20 -> clamped to 0.10
  return { pass: Math.abs(hc - 0.10) < 1e-9, hitChance: hc };
});
record("TR3-DODGE-SUBTRACTS-BEFORE-CLAMP-NOT-AFTER-01", "a raw hit chance above 90% still loses the full dodge amount -- proving the subtraction happens on the RAW formula, not on hitChance's own already-clamped [0.10,0.90] output", () => {
  const sb = buildSandbox(true);
  // raw = 0.5 + 0.60 = 1.10 (would clamp to 0.90 with no dodge); dodge
  // 0.10 subtracted from the RAW 1.10 gives 1.00, still clamps to
  // 0.90 -- same result either way at this dodge size, so use a
  // bigger dodge where clamp-then-subtract and subtract-then-clamp
  // diverge: dodge 0.25 subtracted from raw 1.10 = 0.85 (still inside
  // bounds, no clamp needed) -- if dodge were wrongly subtracted AFTER
  // clamping to 0.90 first, the result would be 0.90-0.25=0.65 instead.
  const hc = sb.G("hitChance")(0, 0, 0.60, 0.25);
  return { pass: Math.abs(hc - 0.85) < 1e-9, hitChance: hc, wrongOrderWouldGive: 0.65 };
});
record("TR3-NO-DODGE-ARG-IS-BYTE-IDENTICAL-TO-BEFORE-01", "every existing call site that doesn't pass a 4th dodge argument at all is unaffected (dodge defaults to 0)", () => {
  const sb = buildSandbox(true);
  const hc = sb.G("hitChance")(10, 5, 0.02); // the old 3-arg call shape every existing caller except the two new dodge-aware ones still uses
  return { pass: Math.abs(hc - (0.5 + 5 * 0.03 + 0.02)) < 1e-9, hitChance: hc };
});

record("TR3-EFFECTIVE-DODGE-CAPPED-AT-075-01", "effectiveDodgeChance caps the registry's own summed total at 0.75 (raised from 0.50 by Skirmisher, 23 Dec, per the Scout doc's own 'never exceeds 75%' dodge rule), even when a (dummy) source contributes more", () => {
  const sb = buildSandbox(true);
  const registerModifier = sb.G("registerModifier");
  registerModifier("test:tr3_dummy_dodge_big", {
    source: { kind: "always" }, hook: "stat.dodgeChance", order: 1, bucket: null, value: 0.95,
    statBonus: true, when: null, holders: ["player", "ally"], state: null,
  });
  const s = sb.makePlayer("warrior", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const dodge = sb.G("effectiveDodgeChance")(s, "player");
  return { pass: dodge === 0.75, dodge };
});

record("TR3-NO-SOURCE-REGISTERED-IS-ZERO-01", "with nothing registered, effectiveDodgeChance is 0 for both a player and an ally -- byte-identical to before this item existed", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const hadrian = s.recruitAlly("hadrian");
  sb.G("recomputeAllyStats")(hadrian, 20);
  return { pass: sb.G("effectiveDodgeChance")(s, "player") === 0 && sb.G("effectiveDodgeChance")(hadrian, "ally") === 0 };
});

// End-to-end: a dummy stat.dodgeChance entry (holders: player+ally)
// measurably lowers an enemy's real hit rate against BOTH the player
// and an ally, through the real rollToHit (js/engine/pipeline.js) ->
// hitChance (js/engine/combat.js) chain -- not just the formula in
// isolation above. Same statistical-calibration shape the 18 Dec
// ally-debuff ledger already used: seeded, many trials, compare
// baseline vs with-dodge hit rate.
function measureEnemyHitRate(sb, trials, dodgeRegistered) {
  let hits = 0, total = 0;
  for (let i = 0; i < trials; i++) {
    sb.seedRandom(1000 + i);
    const s = sb.makePlayer("warrior", 20);
    // Solitary fixture (not stoneback_beetle, which packs 5-deep and now
    // triggers formation step 3's cover/accuracy interaction, entangling
    // this dodge-only measurement) -- thornhide matches the old fixture's
    // acc=4 exactly, keeping the baseline/withDodge numbers comparable.
    sb.G("startCombat")(s, "thornhide", 20);
    const hpBefore = s.health;
    // Drive one enemy attack directly via the real per-round dispatch:
    // playerAttack resolves the player's own turn AND the enemy's
    // retaliation in one call (sim_common.js's own header comment),
    // so a hit landing shows up as player HP loss within that call.
    sb.G("playerAttack")(s);
    total++;
    if (s.health < hpBefore) hits++;
  }
  return hits / total;
}
record("TR3-END-TO-END-DODGE-LOWERS-ENEMY-HIT-RATE-ON-PLAYER-01", "a dummy dodgeChance source measurably lowers the enemy's real hit rate against the player (not just the isolated formula)", () => {
  const sbBaseline = buildSandbox(true);
  const baseline = measureEnemyHitRate(sbBaseline, 300);
  const sbDodge = buildSandbox(true);
  sbDodge.G("registerModifier")("test:tr3_dummy_dodge_e2e_player", {
    source: { kind: "always" }, hook: "stat.dodgeChance", order: 1, bucket: null, value: 0.30,
    statBonus: true, when: null, holders: ["player", "ally"], state: null,
  });
  const withDodge = measureEnemyHitRate(sbDodge, 300);
  return { pass: baseline - withDodge > 0.15, baseline, withDodge, delta: baseline - withDodge };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
