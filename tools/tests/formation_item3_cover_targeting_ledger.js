// Formation/Ambush spec v0.1 step 3 (18 Dec handoff), the big balance
// shift: cover (§1.4, -30% incoming melee / +10 Accuracy for the
// covered unit's own attacks), the mirrored back-row melee outgoing
// penalty (§1.5, -30% from a covered back-row ATTACKER), and the
// targeting-factor table (§1.6) that reshapes enemy target selection by
// delivery x row/cover. Plain Node ledger (no Playwright) -- requires
// the real sandboxed engine via sim_common.js's buildSandbox, same
// pattern as every other sim-backed ledger this engagement has used.
const { buildSandbox } = require("./plain_sandbox.js");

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

function makeState(sb, cls) {
  const GameState = sb.G("GameState");
  const ORIGINS = sb.G("ORIGINS");
  const s = new GameState();
  s.race = "human"; s.class = cls || "warrior"; s.origin = Object.keys(ORIGINS)[0]; s.level = 20;
  s.recomputeStats(false);
  return s;
}

// ---- isBackRowCovered: the one shared condition cover/back-row-penalty/
// targeting all key on ----

record("FORM3-COVER-BACK-WITH-FRONT-OCCUPIED-01", "a back-row position IS covered when the same-column front position is held by a living unit of the same side", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const kessa = s.recruitAlly("kessa");
  s.combat.player.position = "F2";
  kessa.position = "B2";
  const isBackRowCovered = sb.G("isBackRowCovered");
  return { pass: isBackRowCovered("player", "B2", s) === true };
});

record("FORM3-COVER-BACK-WITH-FRONT-EMPTY-01", "the same back-row position is NOT covered once its own front column is empty", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const kessa = s.recruitAlly("kessa");
  s.combat.player.position = "F1"; // column 1, not column 2
  kessa.position = "B2";
  const isBackRowCovered = sb.G("isBackRowCovered");
  return { pass: isBackRowCovered("player", "B2", s) === false };
});

record("FORM3-COVER-FRONT-ROW-NEVER-COVERED-01", "a front-row position is never covered, regardless of who else is on the field", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const kessa = s.recruitAlly("kessa");
  s.combat.player.position = "F2";
  kessa.position = "F2"; // same column AND same row as itself, irrelevant -- F2 is front, full stop
  const isBackRowCovered = sb.G("isBackRowCovered");
  return { pass: isBackRowCovered("player", "F2", s) === false };
});

record("FORM3-COVER-NULL-POSITION-NEVER-COVERED-01", "a null/unassigned position is never covered", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const isBackRowCovered = sb.G("isBackRowCovered");
  return { pass: isBackRowCovered("player", null, s) === false && isBackRowCovered("enemy", undefined, s) === false };
});

record("FORM3-COVER-FADING-ALLY-PROVIDES-NO-COVER-01", "a Fading ally standing in front does NOT provide cover -- §1.4's own words", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const kessa = s.recruitAlly("kessa");
  const hadrian = s.recruitAlly("hadrian");
  s.combat.player.position = "B2";
  kessa.position = "F2"; // column 2, same as the player's back slot
  kessa.fading = true;
  hadrian.position = "F1"; // unrelated column -- control, proves the side/column lookup itself still works
  const isBackRowCovered = sb.G("isBackRowCovered");
  return { pass: isBackRowCovered("player", "B2", s) === false, hadrianColumnStillTracked: isBackRowCovered("player", "B1", s) === false };
});

record("FORM3-COVER-SIDES-INDEPENDENT-01", "player-side and enemy-side cover are computed independently -- an occupied enemy front doesn't cover a player-side back slot or vice versa", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20); // pack: F2,F1,F3,B2,B1
  s.combat.player.position = "B2"; // no player-side F2 occupant
  const isBackRowCovered = sb.G("isBackRowCovered");
  return {
    pass: isBackRowCovered("player", "B2", s) === false && isBackRowCovered("enemy", "B2", s) === true,
  };
});

// ---- coverIncomingMitigation (§1.4): melee only, 0.30, folds into the
// shared capped incoming-mitigation bucket ----

record("FORM3-INCOMING-MIT-MELEE-COVERED-IS-030-01", "a melee attack landing on a covered back-row defender gets 0.30 mitigation", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const kessa = s.recruitAlly("kessa");
  s.combat.player.position = "F2";
  kessa.position = "B2";
  const coverIncomingMitigation = sb.G("coverIncomingMitigation");
  return { pass: coverIncomingMitigation("melee", "player", "B2", s) === 0.3 };
});

record("FORM3-INCOMING-MIT-RANGED-SPELL-NO-REDUCTION-01", "ranged/spell attacks against a covered unit get NO reduction -- the spec's own words, not just 'less'", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const kessa = s.recruitAlly("kessa");
  s.combat.player.position = "F2";
  kessa.position = "B2";
  const coverIncomingMitigation = sb.G("coverIncomingMitigation");
  return { pass: coverIncomingMitigation("ranged", "player", "B2", s) === 0 && coverIncomingMitigation("spell", "player", "B2", s) === 0 };
});

record("FORM3-INCOMING-MIT-UNCOVERED-AND-FRONT-ARE-ZERO-01", "an uncovered back-row defender and any front-row defender get zero cover mitigation even against melee", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  s.combat.player.position = "B2"; // nobody in F2
  const coverIncomingMitigation = sb.G("coverIncomingMitigation");
  return { pass: coverIncomingMitigation("melee", "player", "B2", s) === 0 && coverIncomingMitigation("melee", "player", "F1", s) === 0 };
});

// ---- setCoverIncomingMitigationOverride (18 Dec, Tyler's own
// milestone-run request): a harness-only override for boss_sweep.js's/
// balance_gate's own --coverMitigation flag. Real gameplay never calls
// this setter, so the DEFAULT (0.30) must hold unless a test calls it
// -- every test above already proves that, implicitly, by never
// calling the setter and still getting 0.30. These three prove the
// setter itself: it changes the value, a null/undefined argument
// resets to the real default, and it survives past the fight it was
// set before (the value lives on the formation.js module scope, not on
// `state` -- nothing resets it between fights automatically, same as
// setForcedAmbushState's own documented shape, engine/ambush.js). ----

record("FORM3-COVER-MIT-OVERRIDE-CHANGES-VALUE-01", "setCoverIncomingMitigationOverride(0.15) makes coverIncomingMitigation return 0.15 instead of the real 0.30", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const kessa = s.recruitAlly("kessa");
  s.combat.player.position = "F2";
  kessa.position = "B2";
  try {
    sb.G("setCoverIncomingMitigationOverride")(0.15);
    return { pass: sb.G("coverIncomingMitigation")("melee", "player", "B2", s) === 0.15 };
  } finally {
    sb.G("setCoverIncomingMitigationOverride")(null); // leave this sandbox clean for any later use
  }
});

record("FORM3-COVER-MIT-OVERRIDE-NULL-RESETS-TO-DEFAULT-01", "calling the override with null/undefined resets to the real 0.30 default, not 0 or NaN", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const kessa = s.recruitAlly("kessa");
  s.combat.player.position = "F2";
  kessa.position = "B2";
  sb.G("setCoverIncomingMitigationOverride")(0.20);
  sb.G("setCoverIncomingMitigationOverride")(null);
  const afterNull = sb.G("coverIncomingMitigation")("melee", "player", "B2", s);
  sb.G("setCoverIncomingMitigationOverride")(0.20);
  sb.G("setCoverIncomingMitigationOverride")(undefined);
  const afterUndefined = sb.G("coverIncomingMitigation")("melee", "player", "B2", s);
  return { pass: afterNull === 0.3 && afterUndefined === 0.3, afterNull, afterUndefined };
});

record("FORM3-COVER-MIT-OVERRIDE-UNUSED-STAYS-DEFAULT-01", "a sandbox that never calls the override still gets the real 0.30 -- the setter is opt-in only, same shape as setForcedAmbushState", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const kessa = s.recruitAlly("kessa");
  s.combat.player.position = "F2";
  kessa.position = "B2";
  return { pass: sb.G("coverIncomingMitigation")("melee", "player", "B2", s) === 0.3 };
});

// ---- coverAccuracyBonus (§1.4): +3 (Tyler, 25 Dec live change: was +10), no delivery gate on the attack ----

record("FORM3-ACCURACY-BONUS-COVERED-IS-3-REGARDLESS-OF-DELIVERY-01", "a covered unit's own +3 Accuracy applies with no delivery argument at all -- it's about the unit's OWN cover status, not what it's attacking with", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const kessa = s.recruitAlly("kessa");
  s.combat.player.position = "F2";
  kessa.position = "B2";
  const coverAccuracyBonus = sb.G("coverAccuracyBonus");
  return { pass: coverAccuracyBonus("player", "B2", s) === 3 };
});

record("FORM3-ACCURACY-BONUS-UNCOVERED-IS-ZERO-01", "an uncovered position gets zero accuracy bonus", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  s.combat.player.position = "B2";
  const coverAccuracyBonus = sb.G("coverAccuracyBonus");
  return { pass: coverAccuracyBonus("player", "B2", s) === 0 && coverAccuracyBonus("player", "F1", s) === 0 };
});

// ---- backRowMeleeOutgoingMultiplier (§1.5): the mirrored penalty, melee
// ATTACKERS only ----

record("FORM3-BACKROW-PENALTY-MELEE-ATTACKER-IS-070x-01", "a melee attack FROM a covered back-row position deals 0.70x -- the same condition as cover, just on the attacker", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20); // pack: B2's own front (F2) is occupied
  const backRowMeleeOutgoingMultiplier = sb.G("backRowMeleeOutgoingMultiplier");
  return { pass: backRowMeleeOutgoingMultiplier("melee", "enemy", "B2", s) === 0.7 };
});

record("FORM3-BACKROW-PENALTY-RANGED-SPELL-ATTACKER-NONE-01", "a ranged/spell attack from that same covered back-row position gets NO penalty -- gated to melee only", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const backRowMeleeOutgoingMultiplier = sb.G("backRowMeleeOutgoingMultiplier");
  return { pass: backRowMeleeOutgoingMultiplier("ranged", "enemy", "B2", s) === 1 && backRowMeleeOutgoingMultiplier("spell", "enemy", "B2", s) === 1 };
});

record("FORM3-BACKROW-PENALTY-FRONT-AND-UNCOVERED-BACK-NONE-01", "a front-row attacker, or an uncovered back-row attacker, always gets multiplier 1", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  s.combat.enemies[1].position = null; // free up F1 -- the 5-pack's own default fills every front slot, so B1 starts covered too; clearing F1 isolates an uncovered back slot
  const backRowMeleeOutgoingMultiplier = sb.G("backRowMeleeOutgoingMultiplier");
  return {
    pass: backRowMeleeOutgoingMultiplier("melee", "enemy", "F2", s) === 1 && backRowMeleeOutgoingMultiplier("melee", "enemy", "B1", s) === 1,
  };
});

// ---- targetPositionFactor (§1.6): the full delivery x row/cover table ----

record("FORM3-TARGET-POSITION-FACTOR-TABLE-01", "the full melee/ranged/spell x front/backUncovered/backCovered table matches the spec exactly", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20); // pack gives a real covered back slot (B2, since F2 is occupied)
  s.combat.enemies[1].position = null; // free up F1 so B1 is a genuinely UNCOVERED back slot -- the 5-pack's default fills every front slot, covering B1 too
  const targetPositionFactor = sb.G("targetPositionFactor");
  const got = {
    meleeFront: targetPositionFactor("melee", "enemy", "F2", s),
    meleeBackUncovered: targetPositionFactor("melee", "enemy", "B1", s),
    meleeBackCovered: targetPositionFactor("melee", "enemy", "B2", s),
    rangedFront: targetPositionFactor("ranged", "enemy", "F2", s),
    rangedBackUncovered: targetPositionFactor("ranged", "enemy", "B1", s),
    rangedBackCovered: targetPositionFactor("ranged", "enemy", "B2", s),
    spellFront: targetPositionFactor("spell", "enemy", "F2", s),
    spellBackUncovered: targetPositionFactor("spell", "enemy", "B1", s),
    spellBackCovered: targetPositionFactor("spell", "enemy", "B2", s),
  };
  const want = { meleeFront: 1.0, meleeBackUncovered: 1.0, meleeBackCovered: 0.5, rangedFront: 1.0, rangedBackUncovered: 1.5, rangedBackCovered: 1.5, spellFront: 1.0, spellBackUncovered: 1.0, spellBackCovered: 1.0 };
  return { pass: Object.keys(want).every((k) => got[k] === want[k]), got, want };
});

// ---- enemyAttackDelivery: ability-ctx first, then creature.delivery,
// then melee ----

record("FORM3-ENEMY-ATTACK-DELIVERY-FALLBACK-ORDER-01", "enemyAttackDelivery prefers abilityCtx.delivery, then creature.delivery, then melee", () => {
  const sb = buildSandbox(true);
  const enemyAttackDelivery = sb.G("enemyAttackDelivery");
  const plain = { id: "d" };
  const tagged = { id: "d", delivery: "ranged" };
  return {
    pass: enemyAttackDelivery(plain, null) === "melee" && enemyAttackDelivery(tagged, null) === "ranged" && enemyAttackDelivery(tagged, { delivery: "spell" }) === "spell",
  };
});

// ---- combatFormationLines §1.8: the "+" covered marker ----

record("FORM3-FORMATION-LINES-MARK-COVERED-WITH-PLUS-01", "combatFormationLines marks a covered unit's name with '+' and leaves an uncovered one bare", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const kessa = s.recruitAlly("kessa");
  s.combat.player.position = "F2";
  kessa.position = "B2"; // covered by the player at F2
  const lines = sb.G("combatFormationLines")(s).join("\n");
  return { pass: /Kessa Vire\+/.test(lines) && !/You\+/.test(lines), lines };
});

// ---- pickEnemyAttackTarget: exactly one Math.random() call, both branches ----

record("FORM3-PICK-TARGET-EXACTLY-ONE-RANDOM-CALL-01", "pickEnemyAttackTarget makes exactly one Math.random() call in both the normal and the player-downed branch -- the forced-roll parity invariant this engagement has depended on throughout", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  s.recruitAlly("kessa");
  s.recruitAlly("hadrian");
  const window = sb.G("window");
  const orig = window.Math.random;
  let calls = 0;
  window.Math.random = (...a) => { calls++; return orig.apply(window.Math, a); };
  sb.G("pickEnemyAttackTarget")(s, "melee");
  const normalCalls = calls;
  s.playerDowned = true;
  calls = 0;
  sb.G("pickEnemyAttackTarget")(s, "melee");
  const downedCalls = calls;
  window.Math.random = orig;
  return { pass: normalCalls === 1 && downedCalls === 1, normalCalls, downedCalls };
});

// ---- pickEnemyAttackTarget: the player's-share-preserved-at-factor-1
// invariant (§1.6's own proof, statistically verified against the real
// function, not just the algebra) ----

record("FORM3-PLAYER-SHARE-PRESERVED-WHEN-NO-ONE-IS-COVERED-01", "with every position factor at 1.0 (nobody covered), the player's realized target share over many trials still matches playerTargetShare(totalWeight) exactly, same as before step 3 existed", () => {
  const sb = buildSandbox(true);
  function freshState() {
    const s = makeState(sb);
    const kessa = s.recruitAlly("kessa");
    const hadrian = s.recruitAlly("hadrian");
    sb.G("startCombat")(s, "stoneback_beetle", 20);
    s.combat.player.position = "F2";
    kessa.position = "F1";
    hadrian.position = "F3"; // everyone in front -- nobody's back, nobody's covered, every factor is 1.0
    return s;
  }
  let playerPicks = 0;
  const trials = 4000;
  for (let i = 0; i < trials; i++) {
    sb.seedRandom(i);
    const s = freshState();
    const pick = sb.G("pickEnemyAttackTarget")(s, "melee");
    if (pick.kind === "player") playerPicks++;
  }
  const measured = playerPicks / trials;
  const expected = sb.G("playerTargetShare")(2);
  return { pass: Math.abs(measured - expected) < 0.04, measured, expected };
});

// Bug fix (31 Dec 2026), Bug 19: a LONE fading companion (no standing
// allies) pushes totalWeight down to FADING_TARGET_WEIGHT.companion
// (0.35, state.js) -- low enough that playerTargetShare(totalWeight)'s
// own Math.min(1, ...) clamp reaches exactly 1 (1.4/1.35 > 1). Before
// the fix, playerWeight's algebraic solve (totalWeight * playerShare /
// (1 - playerShare)) divided by zero there, handing both playerWeight
// and totalCandidateWeight Infinity -- so `roll < playerWeight` read
// `Infinity < Infinity`, always false, and the enemy picked the fading
// companion on literally every roll instead of the player on every one.
record("FORM3-LONE-FADING-COMPANION-STILL-LETS-THE-PLAYER-BE-TARGETED-01", "with the player's only ally a lone Fading companion, pickEnemyAttackTarget's own 100% player share (playerTargetShare clamps to 1 here) resolves to the player on every roll, not Infinity-vs-Infinity always picking the fading companion instead", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const kessa = s.recruitAlly("kessa"); // allyType "companion" -- FADING_TARGET_WEIGHT.companion is 0.35
  kessa.fading = true;
  let playerPicks = 0;
  const trials = 50;
  for (let i = 0; i < trials; i++) {
    sb.seedRandom(i);
    const pick = sb.G("pickEnemyAttackTarget")(s, "melee");
    if (pick.kind === "player") playerPicks++;
  }
  return { pass: playerPicks === trials, playerPicks, trials };
});

record("FORM3-TARGETING-MELEE-FAVORS-UNCOVERED-ALLY-2-TO-1-01", "a melee enemy's targeting weighs an uncovered ally 2x a covered one (1.0 vs 0.5, §1.6) -- measured on the real pickEnemyAttackTarget, not the table alone", () => {
  const sb = buildSandbox(true);
  function freshState() {
    const s = makeState(sb);
    const kessa = s.recruitAlly("kessa");
    const hadrian = s.recruitAlly("hadrian");
    sb.G("startCombat")(s, "stoneback_beetle", 20);
    s.combat.player.position = "F1"; // covers hadrian at B1 (column 1)
    kessa.position = "F3"; // front -- never covered
    hadrian.position = "B1"; // back, column 1 front occupied by the player -- covered
    return s;
  }
  let kessaPicks = 0, hadrianPicks = 0;
  const trials = 6000;
  for (let i = 0; i < trials; i++) {
    sb.seedRandom(i);
    const s = freshState();
    const pick = sb.G("pickEnemyAttackTarget")(s, "melee");
    if (pick.kind === "ally") (pick.ally.defId === "kessa" ? kessaPicks++ : hadrianPicks++);
  }
  const ratio = kessaPicks / hadrianPicks;
  return { pass: ratio > 1.6 && ratio < 2.4, kessaPicks, hadrianPicks, ratio };
});

// ---- Live, end-to-end: the real defender-side mitigation call
// (mitigateAndApplyHitOnPlayer) -- deterministic, no RNG involved once
// a fixed edmg is fed straight in ----

record("FORM3-LIVE-MITIGATE-PLAYER-MELEE-COVERED-IS-070x-01", "mitigateAndApplyHitOnPlayer applies the full 30% cover reduction to a melee hit on a covered player, byte-exact", () => {
  function scenario(playerPos, allyPos, delivery) {
    const sb = buildSandbox(true);
    const s = makeState(sb);
    sb.seedRandom(1);
    const kessa = s.recruitAlly("kessa");
    sb.G("startCombat")(s, "stoneback_beetle", 20);
    s.combat.player.position = playerPos;
    kessa.position = allyPos;
    return sb.G("mitigateAndApplyHitOnPlayer")(s, 100, "physical", delivery).edmg;
  }
  const uncovered = scenario("B2", "F1", "melee");
  const covered = scenario("B2", "F2", "melee");
  const rangedCovered = scenario("B2", "F2", "ranged");
  const front = scenario("F2", "F1", "melee");
  return { pass: uncovered === 100 && covered === 70 && rangedCovered === 100 && front === 100, uncovered, covered, rangedCovered, front };
});

record("FORM3-LIVE-PLAYER-COVER-ACCURACY-BONUS-RAISES-HIT-RATE-01", "a covered player's own to-hit roll measurably benefits from the +3 Accuracy bonus (Tyler, 25 Dec live change: was +10), through the real rollToHitPlayerActor -- not just the isolated formula", () => {
  function dummyCreature() {
    return { id: "test_dummy", name: "Test Dummy", hp: 99999, atk: 1, def: 0, spd: 1, acc: 1, agi: 15, archetype: null, dangerClass: "normal", passives: [] };
  }
  function measure(sb, trials, playerPos, allyPos) {
    let hits = 0;
    for (let i = 0; i < trials; i++) {
      sb.seedRandom(3000 + i);
      const s = makeState(sb);
      const kessa = s.recruitAlly("kessa");
      sb.G("startCombat")(s, dummyCreature(), 20);
      s.combat.player.position = playerPos;
      kessa.position = allyPos;
      const enemySlot = s.combat.enemies[0];
      const result = sb.G("rollToHitPlayerActor")(null, { store: enemySlot }, { missLine: () => [] }, { state: s });
      if (result.hit) hits++;
    }
    return hits / trials;
  }
  const sbA = buildSandbox(true);
  const uncovered = measure(sbA, 300, "B2", "F1");
  const sbB = buildSandbox(true);
  const covered = measure(sbB, 300, "B2", "F2");
  // Threshold scaled down with the bonus itself (25 Dec: +10 -> +3, so
  // the measurable swing shrinks too) -- was > 0.15 under +10, observed
  // ~0.087 under +3 across 300 trials; 0.05 keeps a real stochastic
  // margin while still proving the effect is non-trivial, not flat.
  return { pass: covered - uncovered > 0.05, uncovered, covered, delta: covered - uncovered };
});

record("FORM3-LIVE-BACKROW-ATTACKER-PENALTY-LOWERS-DAMAGE-01", "an enemy attacking FROM a covered back-row position (its own front occupied by a packmate) deals measurably less than the same enemy attacking from the front, through the real resolveEnemyAction dispatch", () => {
  function trial(sb, attackerIndex) {
    const s = makeState(sb);
    sb.G("startCombat")(s, "stoneback_beetle", 20); // pack: F2,F1,F3,B2,B1 -- slot 3 (B2) is covered by slot 0 (F2)
    const window = sb.G("window");
    const origAC = window.attackConnects;
    const origPick = window.pickEnemyAttackTarget;
    window.attackConnects = () => true;
    window.pickEnemyAttackTarget = () => ({ kind: "player" });
    const creature = s.combat.enemies[attackerIndex].creatureObj;
    const hpBefore = s.health;
    sb.G("resolveEnemyAction")(s, creature, 0, 0);
    window.attackConnects = origAC;
    window.pickEnemyAttackTarget = origPick;
    return hpBefore - s.health;
  }
  const sb1 = buildSandbox(true);
  sb1.seedRandom(42);
  const fromFront = trial(sb1, 0); // F2, uncovered by construction (front)
  const sb2 = buildSandbox(true);
  sb2.seedRandom(42);
  const fromCoveredBack = trial(sb2, 3); // B2, covered by the packmate at F2
  const ratio = fromCoveredBack / fromFront;
  return { pass: fromCoveredBack < fromFront && ratio > 0.55 && ratio < 0.85, fromFront, fromCoveredBack, ratio };
});

record("FORM3-LIVE-PLAYER-BASIC-ATTACK-RESPECTS-COVER-01", "the player's own basic attack (playerAttack, pipeline.js) deals measurably less to a covered back-row enemy than the same enemy would take uncovered, through the real dispatch -- regression test: playerAttack's enemySlot shim never forwarded `position`, so rollPlayerDamageCoreForPipeline's coverMit always read 'not covered' and a basic attack hit a covered target at full damage (bug fix, 30 Dec 2026)", () => {
  function trial(sb, coveredTargetPosition) {
    const s = makeState(sb);
    sb.G("startCombat")(s, "stoneback_beetle", 20); // pack: F2,F1,F3,B2,B1
    s.health = 99999; // survive whatever the enemy's own pre-emptive strike does
    const window = sb.G("window");
    const origHit = window.attackConnects;
    window.attackConnects = () => true; // every roll (player's and the enemy's) lands
    const targetIndex = s.combat.enemies.findIndex((e) => e.position === coveredTargetPosition);
    s.combat.activeIndex = targetIndex;
    const hpBefore = s.combat.enemies[targetIndex].hp;
    sb.G("playerAttack")(s);
    window.attackConnects = origHit;
    if (!s.combat) return null; // fight ended (shouldn't happen at 99999 health, but guard anyway)
    return hpBefore - s.combat.enemies[targetIndex].hp;
  }
  const sb1 = buildSandbox(true);
  sb1.seedRandom(5);
  const fromFront = trial(sb1, "F2"); // uncovered (front row)
  const sb2 = buildSandbox(true);
  sb2.seedRandom(5);
  const fromCoveredBack = trial(sb2, "B2"); // covered by the packmate at F2
  const ratio = fromCoveredBack / fromFront;
  return { pass: fromCoveredBack != null && fromFront != null && fromCoveredBack < fromFront && ratio > 0.55 && ratio < 0.85, fromFront, fromCoveredBack, ratio };
});

record("FORM3-LIVE-BLEED-DEATH-AT-ROUND-START-RESYNCS-TARGET-01", "if the active enemy bleeds to death as beginTurn's own per-round tick resolves, playerAttack's basic attack lands on -- and is computed against -- the survivor that combat.activeIndex advances to, not the dead enemy's stale stats or name, through the real dispatch -- regression test: `creature` used to stay pinned to whoever was active when playerAttack started, even though beginTurn's own bleed tick can kill and replace the active enemy entirely before resolveSpeedInitiative or the damage math ever runs (bug fix, 31 Dec 2026)", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  s.atk = 500; // a big, contrast-amplifying hit so the two enemies' very different Defense values produce clearly different damage
  sb.G("startCombat")(s, "thornhide", 20); // def 28 -- the enemy about to bleed out
  s.health = 99999;
  const dying = s.combat.enemies[0];
  dying.hp = 5;
  dying.statuses.bleed = { dotPerTurn: 999, turnsLeft: 2 }; // guaranteed to kill it the instant beginTurn ticks it
  const survivor = JSON.parse(JSON.stringify(dying));
  survivor.creatureObj = Object.assign({}, dying.creatureObj, { def: 0, name: "Test Survivor" });
  survivor.name = "Test Survivor";
  survivor.hp = 99999;
  survivor.maxHp = 99999;
  survivor.position = "F1";
  survivor.statuses = {};
  s.combat.enemies.push(survivor);
  const window = sb.G("window");
  window.attackConnects = () => true;
  const hpBefore = survivor.hp;
  const out = sb.G("playerAttack")(s);
  const dmg = hpBefore - survivor.hp;
  const namedSurvivor = out.some((l) => /strike the Test Survivor/.test(l));
  const namedDying = out.some((l) => /strike the Thornhide/.test(l));
  return { pass: !dying.alive && dmg > 0 && namedSurvivor && !namedDying, dyingAlive: dying.alive, dmg, namedSurvivor, namedDying, lines: out };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
