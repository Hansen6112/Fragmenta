// Ability-tree engine rules, item 1 (18 Dec handoff): lethal-hit
// resolution order + named hook points. Plain Node ledger (no
// Playwright) -- requires the real sandboxed engine via
// sim_common.js's buildSandbox, same pattern as every other sim-backed
// ledger this engagement has used.
//
// What this proves:
//   1. The six-step order (damage reduction -> intercept -> per-hit
//      cap -> Temporary Health -> survive-at-1 floor -> Fading/death)
//      is real: a dummy calculateDamage.intercept entry and a dummy
//      calculateDamage.cap entry, driven through one lethal hit
//      (mitigateAndApplyHitOnPlayer), only produce the RIGHT final
//      damage if intercept really runs before cap -- the wrong order
//      produces a different, distinguishable number (see the comment
//      on TEST 1 below for exactly how).
//   2. The survive-at-1 floor is once per fight PER COMBATANT, ACROSS
//      ALL SOURCES, not once per source: two independent dummy
//      cheatDeath entries (own used-flags, like the five real ones)
//      -- the first lethal hit this fight uses ONE of them and sets
//      the shared floor; a SECOND lethal hit the same fight can't use
//      the OTHER one either, even though its own per-source flag was
//      never touched.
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

function freshPlayer(sb, L) {
  const s = sb.makePlayer("warrior", L);
  sb.G("startCombat")(s, "stoneback_beetle", L);
  return s;
}

record("TR1-ORDER-INTERCEPT-RUNS-BEFORE-CAP-01", "mitigateAndApplyHitOnPlayer dispatches calculateDamage.intercept BEFORE calculateDamage.cap -- a dummy intercept entry (subtracts 100) composed with a dummy cap entry (always forces exactly 50) only lands the player on the right-order result", () => {
  const sb = buildSandbox(true);
  const registerModifier = sb.G("registerModifier");
  const MODIFIER_BEHAVIORS = sb.G("MODIFIER_BEHAVIORS");
  // `value` alone can't express "subtract a constant and stop" (the
  // intercept/cheatDeath chain's own contract is a `behavior`, not a
  // plain value) -- a real behavior, same shape every other stop-chain
  // member (cheatDeath, rollToHit.defender) uses, registered before the
  // modifier that names it (registerModifier itself validates the name
  // exists in MODIFIER_BEHAVIORS already).
  MODIFIER_BEHAVIORS.tr1DummyIntercept = (ctx) => ({ stop: true, edmg: ctx.edmg - 100 });
  registerModifier("test:tr1_dummy_intercept", {
    source: { kind: "always" }, hook: "calculateDamage.intercept", order: 1, bucket: null, value: null,
    behavior: "tr1DummyIntercept", when: null, holders: ["player"], state: null,
  });
  MODIFIER_BEHAVIORS.tr1DummyCap = () => 50;
  registerModifier("test:tr1_dummy_cap", {
    source: { kind: "always" }, hook: "calculateDamage.cap", order: 1, bucket: null, value: null,
    behavior: "tr1DummyCap", when: null, holders: ["player"], state: null,
  });

  const s = freshPlayer(sb, 20);
  const healthBefore = s.health;
  const r = sb.G("mitigateAndApplyHitOnPlayer")(s, 100000, "physical");
  const healthAfter = s.health;
  // Right order (intercept first): edmg 100000 -> intercept subtracts
  // 100 -> cap forces exactly 50 (ignoring whatever intercept left) ->
  // applyPlayerDamage takes 50 real damage (health drops by 50).
  // Wrong order (cap first): cap would force 50 BEFORE intercept ever
  // ran, then intercept subtracts 100 from that -> edmg -50 ->
  // applyPlayerDamage's own `if (dmg <= 0) return []` no-ops entirely
  // (health drops by 0). The two orders are only distinguishable
  // because cap is a CONSTANT (ignores its own input) and intercept
  // SUBTRACTS (order-sensitive) -- composing them this way turns
  // "which ran first" into a visible, deterministic health delta.
  return { pass: r.edmg === 50 && healthBefore - healthAfter === 50, edmg: r.edmg, healthBefore, healthAfter, delta: healthBefore - healthAfter };
});

record("TR1-FLOOR-FIRST-LETHAL-HIT-USES-A-SAVE-01", "checkDeathPrevention's own survive-at-1 floor: the first lethal hit this fight fires a cheatDeath save and sets the shared per-fight flag", () => {
  const sb = buildSandbox(true);
  const registerModifier = sb.G("registerModifier");
  sb.G("MODIFIER_BEHAVIORS").tr1DummySaveA = (ctx) => {
    ctx.holder.combat.player.tr1DummySaveAUsed = true;
    ctx.holder.health = 1;
    return { stop: true, msg: "dummy save A" };
  };
  registerModifier("test:tr1_dummy_save_a", {
    source: { kind: "always" }, hook: "cheatDeath", order: 1, bucket: null, value: null,
    behavior: "tr1DummySaveA", when: (ctx) => !ctx.holder.combat.player.tr1DummySaveAUsed, holders: ["player"], state: null,
  });
  sb.G("MODIFIER_BEHAVIORS").tr1DummySaveB = (ctx) => {
    ctx.holder.combat.player.tr1DummySaveBUsed = true;
    ctx.holder.health = 1;
    return { stop: true, msg: "dummy save B" };
  };
  registerModifier("test:tr1_dummy_save_b", {
    source: { kind: "always" }, hook: "cheatDeath", order: 2, bucket: null, value: null,
    behavior: "tr1DummySaveB", when: (ctx) => !ctx.holder.combat.player.tr1DummySaveBUsed, holders: ["player"], state: null,
  });

  const s = freshPlayer(sb, 20);
  s.health = 0;
  const msg = sb.G("checkDeathPrevention")(s);
  return {
    pass: msg === "dummy save A" && s.health === 1 && s.combat.player.cheatDeathFloorUsed === true && s.combat.player.tr1DummySaveAUsed === true && !s.combat.player.tr1DummySaveBUsed,
    msg, health: s.health, floorUsed: s.combat.player.cheatDeathFloorUsed, saveAUsed: s.combat.player.tr1DummySaveAUsed, saveBUsed: s.combat.player.tr1DummySaveBUsed,
  };
});

record("TR1-FLOOR-SECOND-LETHAL-HIT-SAME-FIGHT-GETS-NO-SAVE-01", "once the shared floor is spent, a SECOND lethal hit the same fight gets no save at all -- even from a source whose own per-source flag was never touched", () => {
  const sb = buildSandbox(true);
  const registerModifier = sb.G("registerModifier");
  sb.G("MODIFIER_BEHAVIORS").tr1DummySaveA2 = (ctx) => {
    ctx.holder.combat.player.tr1DummySaveA2Used = true;
    ctx.holder.health = 1;
    return { stop: true, msg: "dummy save A2" };
  };
  registerModifier("test:tr1_dummy_save_a2", {
    source: { kind: "always" }, hook: "cheatDeath", order: 1, bucket: null, value: null,
    behavior: "tr1DummySaveA2", when: (ctx) => !ctx.holder.combat.player.tr1DummySaveA2Used, holders: ["player"], state: null,
  });
  sb.G("MODIFIER_BEHAVIORS").tr1DummySaveB2 = (ctx) => {
    ctx.holder.combat.player.tr1DummySaveB2Used = true;
    ctx.holder.health = 1;
    return { stop: true, msg: "dummy save B2" };
  };
  registerModifier("test:tr1_dummy_save_b2", {
    source: { kind: "always" }, hook: "cheatDeath", order: 2, bucket: null, value: null,
    behavior: "tr1DummySaveB2", when: (ctx) => !ctx.holder.combat.player.tr1DummySaveB2Used, holders: ["player"], state: null,
  });

  const s = freshPlayer(sb, 20);
  s.health = 0;
  const firstMsg = sb.G("checkDeathPrevention")(s); // save A2 fires, floor now spent
  s.health = 0; // a second lethal hit, same fight
  const secondMsg = sb.G("checkDeathPrevention")(s);
  return {
    pass: firstMsg === "dummy save A2" && secondMsg === null && s.health === 0 && !s.combat.player.tr1DummySaveB2Used,
    firstMsg, secondMsg, healthAfterSecond: s.health, saveA2Used: s.combat.player.tr1DummySaveA2Used, saveB2Used: s.combat.player.tr1DummySaveB2Used,
  };
});

record("TR1-REAL-CHEATDEATH-CHAIN-STILL-WORKS-UNCHANGED-01", "the floor doesn't break the real chain: a fresh fight with no gear, no save sources, resolves a lethal hit as a real (non-prevented) death same as before", () => {
  const sb = buildSandbox(true);
  const s = freshPlayer(sb, 20);
  s.health = 0;
  const msg = sb.G("checkDeathPrevention")(s);
  return { pass: msg === null, msg };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
