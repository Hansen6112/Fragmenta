// Ally-debuff fix (18 Dec, Tyler approved, follow-up to the 17 Dec
// handoff's own item 4 finding). Plain Node ledger (no Playwright) --
// requires the real sandboxed engine via sim_common.js's buildSandbox.
//
// The bug: a kit-bearing ally's (Hadrian's) own to-hit roll
// (js/engine/pipeline.js's rollToHitAllyActor, the `action.formula !==
// "allyPlain"` branch) read raw `ally.accuracy`, bypassing
// allyBuffStatTotal/allyStatusStatTotal entirely -- so Shocked/
// Chilled/Frozen/Pinned/Drowsy/Disoriented/... (every Accuracy-
// debuffing status in js/data/enemyabilities.js) silently did nothing
// to a kit-bearing ally's own attack roll. Fixed by routing through
// stat(state, actor, "acc") -- the SAME dispatch the plain-ally branch
// a few lines below it already used, and the same one every other
// ally-stat consumer in the engine already used.
//
// The audit (this file's own first two sections) found that was the
// ONLY gap: buildInitiativeOrder already calls effectiveAllySpeed for
// every ally uniformly (kit-bearing or not), and stat()'s ally "agi"
// case already calls effectiveAllyAgility uniformly too -- both
// confirmed correct by direct test here, not just by reading the
// source, so a future regression in either would be caught.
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

function makeHadrianVsBeetle(sb, L) {
  const s = sb.makePlayer("warrior", L);
  sb.equipPlayer(s, L, sb.gearFor);
  const hadrian = s.recruitAlly("hadrian");
  sb.G("recomputeAllyStats")(hadrian, L);
  sb.G("startCombat")(s, "stoneback_beetle", L);
  return { s, hadrian };
}

record("P4AD-ACCURACY-SHOCKED-REDUCES-KIT-ALLY-HIT-RATE-01", "Shocked (Accuracy -10) measurably lowers a kit-bearing ally's (Hadrian) own to-hit rate, read directly from rollToHitAllyActor across 500 seeded rolls -- the exact function and branch the bug lived in", () => {
  const sb = buildSandbox(true);
  function trial(shockedOn, n) {
    sb.seedRandom(1);
    const { s, hadrian } = makeHadrianVsBeetle(sb, 20);
    const enemySlot = s.combat.enemies[0];
    const actor = { kind: "ally", ref: hadrian };
    const target = { store: enemySlot };
    const action = { formula: "test_kit_formula" }; // anything other than "allyPlain" exercises the kit-bearing branch
    const ctx = { state: s };
    if (shockedOn) sb.G("applyAllyStatus")(hadrian, "shocked", sb.G("STATUS_EFFECTS").shocked, "test");
    const rollToHitAllyActor = sb.G("rollToHitAllyActor");
    let hits = 0;
    for (let i = 0; i < n; i++) if (rollToHitAllyActor(actor, target, action, ctx).hit) hits++;
    return hits / n;
  }
  const baseline = trial(false, 500);
  const shocked = trial(true, 500);
  return { pass: baseline - shocked > 0.15, baseline, shocked, delta: baseline - shocked };
});

record("P4AD-ACCURACY-PLAIN-ALLY-ALREADY-CORRECT-01", "a plain ally's (Kessa, no abilityKit) own to-hit roll already respected Shocked before this fix -- confirms the fix didn't change or duplicate the already-correct path", () => {
  const sb = buildSandbox(true);
  function trial(shockedOn, n) {
    sb.seedRandom(1);
    const s = sb.makePlayer("warrior", 20);
    sb.equipPlayer(s, 20, sb.gearFor);
    const kessa = s.recruitAlly("kessa");
    sb.G("recomputeAllyStats")(kessa, 20);
    sb.G("startCombat")(s, "stoneback_beetle", 20);
    const enemySlot = s.combat.enemies[0];
    const actor = { kind: "ally", ref: kessa };
    const target = { store: enemySlot };
    const action = { formula: "allyPlain" };
    const ctx = { state: s };
    if (shockedOn) sb.G("applyAllyStatus")(kessa, "shocked", sb.G("STATUS_EFFECTS").shocked, "test");
    const rollToHitAllyActor = sb.G("rollToHitAllyActor");
    let hits = 0;
    for (let i = 0; i < n; i++) if (rollToHitAllyActor(actor, target, action, ctx).hit) hits++;
    return hits / n;
  }
  const baseline = trial(false, 500);
  const shocked = trial(true, 500);
  return { pass: baseline - shocked > 0.15, baseline, shocked, delta: baseline - shocked };
});

record("P4AD-SPEED-EFFECTIVE-ALLY-SPEED-REFLECTS-DEBUFF-01", "effectiveAllySpeed(hadrian) drops after Stagger (Speed -15), for a kit-bearing ally -- the function buildInitiativeOrder already calls for every ally (floored at 0, same as the real function -- Hadrian's own base speed at this level is well under 15)", () => {
  const sb = buildSandbox(true);
  const { hadrian } = makeHadrianVsBeetle(sb, 20);
  const before = sb.G("effectiveAllySpeed")(hadrian);
  sb.G("applyAllyStatus")(hadrian, "stagger", sb.G("STATUS_EFFECTS").stagger, "test");
  const after = sb.G("effectiveAllySpeed")(hadrian);
  return { pass: after < before && after === Math.max(0, before - 15), before, after };
});

record("P4AD-SPEED-BUILD-INITIATIVE-ORDER-USES-EFFECTIVE-SPEED-01", "buildInitiativeOrder's own ally entry for a kit-bearing ally (Hadrian) reflects the debuffed speed, not the raw base -- initiative was already correct end to end, confirmed directly rather than just by reading the source", () => {
  const sb = buildSandbox(true);
  const { s, hadrian } = makeHadrianVsBeetle(sb, 20);
  const before = sb.G("buildInitiativeOrder")(s).find((e) => e.kind === "ally").speed;
  sb.G("applyAllyStatus")(hadrian, "stagger", sb.G("STATUS_EFFECTS").stagger, "test");
  const after = sb.G("buildInitiativeOrder")(s).find((e) => e.kind === "ally").speed;
  return { pass: after === Math.max(0, before - 15), before, after };
});

record("P4AD-AGILITY-EFFECTIVE-ALLY-AGILITY-REFLECTS-DEBUFF-01", "effectiveAllyAgility(hadrian) drops after Chilled (Agility -10), for a kit-bearing ally -- the ally's own defense stat (how hard they are to hit when attacked), separate from the to-hit bug above", () => {
  const sb = buildSandbox(true);
  const { hadrian } = makeHadrianVsBeetle(sb, 20);
  const before = sb.G("effectiveAllyAgility")(hadrian);
  sb.G("applyAllyStatus")(hadrian, "chilled", sb.G("STATUS_EFFECTS").chilled, "test");
  const after = sb.G("effectiveAllyAgility")(hadrian);
  return { pass: after === before - 10, before, after };
});

record("P4AD-AGILITY-STAT-DISPATCH-MATCHES-EFFECTIVE-01", "the generic stat(state, combatant, 'agi') dispatch (combatant.js) returns exactly effectiveAllyAgility's own value for a debuffed kit-bearing ally -- confirms the dispatcher itself, which an enemy's attack roll against this ally reads, is wired correctly", () => {
  const sb = buildSandbox(true);
  const { s, hadrian } = makeHadrianVsBeetle(sb, 20);
  sb.G("applyAllyStatus")(hadrian, "chilled", sb.G("STATUS_EFFECTS").chilled, "test");
  const viaStat = sb.G("stat")(s, { kind: "ally", ref: hadrian }, "agi");
  const viaDirect = sb.G("effectiveAllyAgility")(hadrian);
  return { pass: viaStat === viaDirect, viaStat, viaDirect };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
process.exitCode = passed === ledger.length ? 0 : 1;
