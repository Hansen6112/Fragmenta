// Policy order (Tyler, 26 Dec Interpose balance follow-up): a reference
// build's own primary-tree actives must outrank actives incidentally
// learned from the class's other two visible trees, not just whichever
// happens to sit earlier in REFERENCE_POLICY's shared per-class array.
// Ruled out as the explanation for the Interpose win-rate discrepancy
// (that was a separate measurement mistake), but asked for anyway as
// "tidier." This ledger drives sensibleClassAction directly (no fight
// loop needed -- the fix lives entirely in which row gets returned) and
// checks: (1) with a primary-tree row available and off-cooldown, an
// off-tree row from the SAME call never wins, even when it sits earlier
// in the raw array; (2) "basicOnly" orderMode always returns null;
// (3) "reversed"/"offTreeFirst" are wired (produce a pick, don't throw).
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

function bulwarkPlayer(sb, seed) {
  sb.seedRandom(seed);
  const s = sb.makePlayer("warrior", 23);
  const order = sb.buildReferenceAbilityBuild("warrior", "bulwark");
  sb.applyReferenceAbilityBuild(s, "warrior", order);
  sb.equipPlayer(s, 23, (lvl, primary, treeId) => sb.gearExpected(lvl, primary, treeId), "bulwark");
  sb.G("startCombat")(s, "highway_captain", 23);
  if (!s.combat) throw new Error("startCombat didn't populate s.combat -- test setup assumption broken");
  return s;
}

record(
  "POLICY-ORDER-PRIMARY-TREE-OUTRANKS-OFF-TREE-PICKUP-01",
  "Bulwark primary: heavy_swing (Breaker, earlier in the raw array) never wins over shield_slam/challenge/hold_fast once primaryTreeId is passed",
  () => {
    const sb = buildSandbox();
    const s = bulwarkPlayer(sb, 12345);
    // heavy_swing is Breaker's own tier-1 active -- the reference build
    // picks up exactly 1 incidental point in it (buildReferenceAbilityBuild's
    // "1 point in each other visible tree"), so it's learned but off-tree.
    if (!(s.learnedNodes.heavy_swing > 0)) return { pass: false, reason: "heavy_swing not learned -- test setup assumption broken", learnedNodes: s.learnedNodes };
    if (!(s.learnedNodes.shield_slam > 0)) return { pass: false, reason: "shield_slam not learned -- test setup assumption broken" };
    let heavySwingWins = 0, bulwarkWins = 0, picks = 0;
    for (let i = 0; i < 40; i++) {
      s.combat.cooldowns = {}; // every row off cooldown, so array position/partition alone decides
      const picked = sb.sensibleClassAction(s, "warrior", "bulwark");
      if (!picked) continue;
      picks++;
      if (picked.key === "heavy_swing") heavySwingWins++;
      if (["shield_slam", "challenge", "hold_fast"].includes(picked.key)) bulwarkWins++;
    }
    return { pass: picks > 0 && heavySwingWins === 0 && bulwarkWins === picks, picks, heavySwingWins, bulwarkWins };
  }
);

record(
  "POLICY-ORDER-BASIC-ONLY-NEVER-PICKS-01",
  "orderMode 'basicOnly' always returns null regardless of what's learned/off-cooldown",
  () => {
    const sb = buildSandbox();
    const s = bulwarkPlayer(sb, 777);
    s.combat.cooldowns = {};
    const picked = sb.sensibleClassAction(s, "warrior", "bulwark", "basicOnly");
    return { pass: picked === null, picked };
  }
);

record(
  "POLICY-ORDER-OFFTREE-FIRST-AND-REVERSED-DONT-THROW-01",
  "orderMode 'offTreeFirst' and 'reversed' each still return a valid, castable pick",
  () => {
    const sb = buildSandbox();
    const s = bulwarkPlayer(sb, 777);
    s.combat.cooldowns = {};
    const offTreeFirst = sb.sensibleClassAction(s, "warrior", "bulwark", "offTreeFirst");
    s.combat.cooldowns = {};
    const reversed = sb.sensibleClassAction(s, "warrior", "bulwark", "reversed");
    return { pass: !!(offTreeFirst && offTreeFirst.key) && !!(reversed && reversed.key), offTreeFirst: offTreeFirst && offTreeFirst.key, reversed: reversed && reversed.key };
  }
);

record(
  "POLICY-ORDER-NO-PRIMARY-TREE-ID-IS-UNCHANGED-01",
  "Omitting primaryTreeId (every existing caller) keeps the original, unpartitioned REFERENCE_POLICY order -- same pick as before this fix existed",
  () => {
    const sb = buildSandbox();
    const s = bulwarkPlayer(sb, 777);
    s.combat.cooldowns = {};
    const picked = sb.sensibleClassAction(s, "warrior");
    // Raw array order (reference_policy.js): ... heavy_swing before shield_slam/challenge/hold_fast,
    // so with no primaryTreeId, heavy_swing (off-cooldown, learned) wins exactly like it always did.
    return { pass: picked && picked.key === "heavy_swing", picked: picked && picked.key };
  }
);

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
