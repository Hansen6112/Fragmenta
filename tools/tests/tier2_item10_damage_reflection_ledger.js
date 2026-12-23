// Engine Build List Tier 2, item 10 (damage reflection, 23 Dec):
// "reflect onto attacker; not a hit; can't trigger reactions;
// melee-only reflection never fires on ranged/spell." Serves
// Juggernaut's Spiked Plating (melee-only) and Mage's Reflective
// Counter (any delivery). reflectDamageToAttacker reuses
// resolveEnemyDotTick's existing no-hit, no-reaction tick pipeline, so
// these tests exercise it directly against a real 2-enemy fight.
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

function fightWithTwoEnemies(sb, L) {
  const s = sb.makePlayer("warrior", L);
  sb.G("startCombat")(s, "stoneback_beetle", L);
  const template = sb.G("BESTIARY").stoneback_beetle;
  const second = sb.G("buildFightCreature")(template, L, template.dangerClass, "stoneback_beetle");
  const record2 = sb.G("buildSummonedEnemyRecord")("stoneback_beetle", second, "test", false, null, false);
  s.combat.enemies.push(record2);
  return s;
}

record("T2I10-REFLECT-REDUCES-ENEMY-HP-01", "reflectDamageToAttacker subtracts the given amount from the attacking enemy's HP", () => {
  const sb = buildSandbox(true);
  const s = fightWithTwoEnemies(sb, 20);
  const idx = s.combat.activeIndex;
  const slot = s.combat.enemies[idx];
  const hpBefore = slot.hp;
  sb.G("reflectDamageToAttacker")(s, slot, idx, 7, (name, edmg) => `${name} takes ${edmg} reflected damage.`);
  return { pass: slot.hp === hpBefore - 7, hpBefore, hpAfter: slot.hp };
});

record("T2I10-REFLECT-ZERO-OR-NEGATIVE-IS-A-NOOP-01", "reflectDamageToAttacker does nothing for a zero or negative amount", () => {
  const sb = buildSandbox(true);
  const s = fightWithTwoEnemies(sb, 20);
  const idx = s.combat.activeIndex;
  const slot = s.combat.enemies[idx];
  const hpBefore = slot.hp;
  const r1 = sb.G("reflectDamageToAttacker")(s, slot, idx, 0, () => "x");
  const r2 = sb.G("reflectDamageToAttacker")(s, slot, idx, -5, () => "x");
  return { pass: slot.hp === hpBefore && r1.lines.length === 0 && r2.lines.length === 0, hpBefore, hpAfter: slot.hp };
});

record("T2I10-REFLECT-IS-NOT-A-HIT-NO-ROLL-TO-HIT-01", "reflect damage is dispatched as a tick (toHit: none, isTick: true) -- it always lands, never misses or gets evaded", () => {
  const sb = buildSandbox(true);
  const s = fightWithTwoEnemies(sb, 20);
  const idx = s.combat.activeIndex;
  const slot = s.combat.enemies[idx];
  const hpBefore = slot.hp;
  // Run it 20 times across fresh fights to confirm it never once fails
  // to land (a miss/evade roll would show up as hp sometimes unchanged).
  let allLanded = true;
  for (let i = 0; i < 20; i++) {
    const s2 = fightWithTwoEnemies(sb, 20);
    const idx2 = s2.combat.activeIndex;
    const slot2 = s2.combat.enemies[idx2];
    const before2 = slot2.hp;
    sb.G("reflectDamageToAttacker")(s2, slot2, idx2, 5, () => "x");
    if (slot2.hp !== before2 - 5) allLanded = false;
  }
  return { pass: allLanded, hpBefore };
});

record("T2I10-REFLECT-NEVER-TRIGGERS-A-REACTION-01", "a reflect never dispatches tryReactionCancel/any reaction -- arming a reaction-cancel on the enemy's own turn and reflecting damage never consumes it", () => {
  const sb = buildSandbox(true);
  const s = fightWithTwoEnemies(sb, 20);
  const idx = s.combat.activeIndex;
  const slot = s.combat.enemies[idx];
  sb.G("armReactionCancel")(s.combat.player, { matchTags: null });
  sb.G("reflectDamageToAttacker")(s, slot, idx, 5, () => "x");
  return { pass: !!s.combat.player.pendingReactionCancel, pending: s.combat.player.pendingReactionCancel };
});

record("T2I10-REFLECT-KILLS-THE-ENEMY-AND-DISPATCHES-ONKILL-01", "a reflect that drops the attacker to 0 kills it through the real resolveKill path -- gold/loot resolve and item 8's onKill hook fires", () => {
  const sb = buildSandbox(true);
  const registerModifier = sb.G("registerModifier");
  let onKillFired = 0;
  sb.G("MODIFIER_BEHAVIORS").t2i10DummyOnKill = () => { onKillFired++; return null; };
  registerModifier("test:t2i10_dummy_on_kill", {
    source: { kind: "always" }, hook: "onKill", order: 1, bucket: null, value: null,
    behavior: "t2i10DummyOnKill", when: () => true, holders: ["player"], state: null,
  });
  const s = fightWithTwoEnemies(sb, 20);
  const idx = s.combat.activeIndex;
  const slot = s.combat.enemies[idx];
  slot.hp = 3; // one reflect tick away from death
  const r = sb.G("reflectDamageToAttacker")(s, slot, idx, 10, (name, edmg) => `${name} takes ${edmg} reflected damage.`);
  return { pass: r.killed === true && slot.alive === false && onKillFired === 1, killed: r.killed, alive: slot.alive, onKillFired, lines: r.lines };
});

record("T2I10-SPIKED-PLATING-SHAPE-MELEE-ONLY-GATE-01", "Spiked Plating's own shape: melee delivery reflects, ranged/spell delivery never does, reusing item 3's meleeReactionEligible", () => {
  const sb = buildSandbox(true);
  const meleeEligible = sb.G("meleeReactionEligible");
  function maybeSpikedPlating(state, slot, idx, absorbed, delivery) {
    if (!meleeEligible(delivery)) return { lines: [] };
    return sb.G("reflectDamageToAttacker")(state, slot, idx, Math.round(absorbed * 0.2), (name, edmg) => `${name} is wounded by the spikes for ${edmg}.`);
  }
  const s = fightWithTwoEnemies(sb, 20);
  const idx = s.combat.activeIndex;
  const slot = s.combat.enemies[idx];
  const hpBeforeMelee = slot.hp;
  maybeSpikedPlating(s, slot, idx, 50, "melee"); // 20% of 50 = 10
  const hpAfterMelee = slot.hp;
  const hpBeforeRanged = slot.hp;
  maybeSpikedPlating(s, slot, idx, 50, "ranged"); // gated, no-op
  const hpAfterRanged = slot.hp;
  return { pass: hpAfterMelee === hpBeforeMelee - 10 && hpAfterRanged === hpBeforeRanged, hpBeforeMelee, hpAfterMelee, hpBeforeRanged, hpAfterRanged };
});

record("T2I10-REFLECTIVE-COUNTER-SHAPE-ANY-DELIVERY-01", "Reflective Counter's own shape: fires on a cancelled ability regardless of delivery -- no melee gate at all", () => {
  const sb = buildSandbox(true);
  function maybeReflectiveCounter(state, slot, idx, cancelledAbilityDamage, delivery) {
    // deliberately no meleeReactionEligible gate -- Reflective Counter
    // triggers off Counterspell, which cancels any enemy ability.
    return sb.G("reflectDamageToAttacker")(state, slot, idx, Math.round(cancelledAbilityDamage * 0.5), (name, edmg) => `${name} is struck by its own unravelling spell for ${edmg}.`);
  }
  const s = fightWithTwoEnemies(sb, 20);
  const idx = s.combat.activeIndex;
  const slot = s.combat.enemies[idx];
  const hpBefore = slot.hp;
  maybeReflectiveCounter(s, slot, idx, 40, "ranged"); // 50% of 40 = 20
  return { pass: slot.hp === hpBefore - 20, hpBefore, hpAfter: slot.hp };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
