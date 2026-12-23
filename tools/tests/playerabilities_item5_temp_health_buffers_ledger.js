// Player Abilities Engine Build List, item 5 (temporary Health buffers, 23
// Dec): grantTempHealthBuffer ("one buffer per friendly, the larger
// applies" -- the Fragmenta Ability Tree Framework's own defensive-
// stacking rule) and consumeTempHealthBuffer (the shared absorb-before-
// Health step, lethal-hit resolution order step 4), both usable for the
// player and for an ally. Nothing live grants anyone a buffer yet (no
// Warding-tree ability exists to) -- these tests exercise the new
// primitives directly, plus confirm the pre-existing Overflowing Life
// mechanic (additive, NOT this item's "larger applies" rule) is untouched.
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

record("PA5-GRANT-LARGER-APPLIES-NOT-STACKS-01", "granting a smaller buffer onto an existing one leaves the larger value in place; granting a bigger one raises it -- never additive", () => {
  const sb = buildSandbox(true);
  const grant = sb.G("grantTempHealthBuffer");
  const holder = { tempHealth: 0 };
  grant(holder, 10);
  const afterFirst = holder.tempHealth;
  grant(holder, 5); // smaller -- must NOT stack to 15
  const afterSmaller = holder.tempHealth;
  grant(holder, 20); // bigger -- must replace
  const afterBigger = holder.tempHealth;
  return { pass: afterFirst === 10 && afterSmaller === 10 && afterBigger === 20, afterFirst, afterSmaller, afterBigger };
});

record("PA5-GRANT-ZERO-OR-NEGATIVE-IS-NOOP-01", "granting 0 or a negative amount never touches the existing buffer", () => {
  const sb = buildSandbox(true);
  const grant = sb.G("grantTempHealthBuffer");
  const holder = { tempHealth: 8 };
  grant(holder, 0);
  grant(holder, -5);
  return { pass: holder.tempHealth === 8, tempHealth: holder.tempHealth };
});

record("PA5-GRANT-ON-UNDEFINED-TEMPHEALTH-WORKS-01", "granting onto a holder with no tempHealth key at all (an ally that's never had one) treats it as 0", () => {
  const sb = buildSandbox(true);
  const grant = sb.G("grantTempHealthBuffer");
  const holder = {};
  grant(holder, 12);
  return { pass: holder.tempHealth === 12, tempHealth: holder.tempHealth };
});

record("PA5-CONSUME-ABSORBS-PARTIALLY-THEN-RUNS-OUT-01", "consumeTempHealthBuffer absorbs up to the buffer's size, leaves the rest as real damage, and zeroes the buffer", () => {
  const sb = buildSandbox(true);
  const consume = sb.G("consumeTempHealthBuffer");
  const holder = { tempHealth: 6 };
  const result = consume(holder, 10, "Your");
  return {
    pass: result.remaining === 4 && holder.tempHealth === 0 && result.lines.length === 1 && result.lines[0].includes("Your Temporary Health absorbs 6"),
    result, tempHealthAfter: holder.tempHealth,
  };
});

record("PA5-CONSUME-FULLY-ABSORBS-WHEN-BUFFER-IS-BIGGER-01", "a buffer bigger than the incoming damage absorbs all of it and leaves the surplus on the buffer", () => {
  const sb = buildSandbox(true);
  const consume = sb.G("consumeTempHealthBuffer");
  const holder = { tempHealth: 20 };
  const result = consume(holder, 7, "Kessa's");
  return { pass: result.remaining === 0 && holder.tempHealth === 13, result, tempHealthAfter: holder.tempHealth };
});

record("PA5-CONSUME-NO-BUFFER-IS-A-SAFE-NOOP-01", "with no buffer (0, undefined, or missing) every bit of damage passes through untouched, no lines", () => {
  const sb = buildSandbox(true);
  const consume = sb.G("consumeTempHealthBuffer");
  const r1 = consume({ tempHealth: 0 }, 10, "Your");
  const r2 = consume({}, 10, "Your");
  return { pass: r1.remaining === 10 && r1.lines.length === 0 && r2.remaining === 10 && r2.lines.length === 0, r1, r2 };
});

record("PA5-PLAYER-APPLYPLAYERDAMAGE-ABSORBS-VIA-NEW-BUFFER-01", "applyPlayerDamage (refactored to call consumeTempHealthBuffer) still absorbs a grantTempHealthBuffer-granted buffer exactly as before", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  sb.G("grantTempHealthBuffer")(s.combat.player, 5);
  const before = s.health;
  const lines = sb.G("applyPlayerDamage")(s, 9);
  return {
    pass: s.health === before - 4 && s.combat.player.tempHealth === 0 && lines.some((l) => l.includes("Your Temporary Health absorbs 5")),
    before, after: s.health, lines,
  };
});

record("PA5-ALLY-GETS-OWN-TEMPHEALTH-FIELD-AND-ABSORBS-REAL-HIT-01", "a real enemy attack on an ally, through resolveEnemyAttackOnAlly, absorbs a granted buffer before Health -- end-to-end through the actual pipeline, not just the isolated formula", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  const hadrian = s.recruitAlly("hadrian");
  sb.G("recomputeAllyStats")(hadrian, 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const creature = sb.G("activeEnemySlot")(s.combat).creatureObj;
  // Seeded search for a seed where the enemy's attack actually connects
  // AND deals nonzero damage against hadrian -- same shape dodge's own
  // end-to-end test uses, since rollToHit/hit magnitude are both random.
  for (let seed = 1; seed < 500; seed++) {
    const hpBefore = hadrian.health;
    sb.G("grantTempHealthBuffer")(hadrian, 999); // deliberately bigger than anything this creature can hit for
    sb.seedRandom(seed);
    const result = sb.G("resolveEnemyAttackOnAlly")(s, creature, hadrian, null, false);
    const absorbLine = result.lines.find((l) => l.includes("Temporary Health absorbs"));
    if (absorbLine) {
      return { pass: hadrian.health === hpBefore && hadrian.tempHealth < 999, seed, hpBefore, hpAfter: hadrian.health, tempHealthAfter: hadrian.tempHealth, absorbLine, lines: result.lines };
    }
    hadrian.tempHealth = 0; // no hit this seed -- reset and retry
  }
  return { pass: false, reason: "no seed in range produced an absorbed hit on hadrian" };
});

record("PA5-ALLY-TEMPHEALTH-DOESNT-CARRY-BETWEEN-FIGHTS-01", "a leftover ally buffer is cleared at the start of the next fight (startCombat's own per-fight ally reset)", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  const hadrian = s.recruitAlly("hadrian");
  sb.G("recomputeAllyStats")(hadrian, 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  sb.G("grantTempHealthBuffer")(hadrian, 40);
  const beforeNextFight = hadrian.tempHealth;
  sb.G("startCombat")(s, "stoneback_beetle", 20); // next fight
  return { pass: beforeNextFight === 40 && !hadrian.tempHealth, beforeNextFight, afterReset: hadrian.tempHealth };
});

record("PA5-OVERFLOWING-LIFE-STAYS-ADDITIVE-UNCHANGED-01", "Overflowing Life's own pre-existing behavior still ADDS onto tempHealth (not this item's replace-if-larger rule) -- it's a different, untouched mechanic. Calls the behavior function directly (MODIFIER_BEHAVIORS), bypassing the set-equipped gate -- not the point of this test", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const cap = Math.round(s.maxHealth * 0.3); // overflowingLifeConvert's own cap, Overflowing Life's 30% max Health
  const overflowingLifeConvert = sb.G("MODIFIER_BEHAVIORS")["overflowingLifeConvert"];
  overflowingLifeConvert({ state: s, holder: s, role: "player", overflow: 4 });
  const afterFirst = s.combat.player.tempHealth;
  overflowingLifeConvert({ state: s, holder: s, role: "player", overflow: 3 });
  const afterSecond = s.combat.player.tempHealth;
  return { pass: afterFirst === Math.min(cap, 4) && afterSecond === Math.min(cap, 7), cap, afterFirst, afterSecond };
});

record("PA5-OVERFLOWING-LIFE-NEVER-LOWERS-A-BIGGER-BARRIER-01", "a barrier already above Overflowing Life's own 30% cap (a future Warding barrier, grantTempHealthBuffer's shared field) is left unchanged by an overflow-heal, never pulled down to the cap", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const cap = Math.round(s.maxHealth * 0.3);
  sb.G("grantTempHealthBuffer")(s.combat.player, cap + 25); // a barrier bigger than Overflowing Life's own cap
  const before = s.combat.player.tempHealth;
  const overflowingLifeConvert = sb.G("MODIFIER_BEHAVIORS")["overflowingLifeConvert"];
  const message = overflowingLifeConvert({ state: s, holder: s, role: "player", overflow: 4 });
  const after = s.combat.player.tempHealth;
  return { pass: before === cap + 25 && after === before && message === undefined, cap, before, after, message };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
