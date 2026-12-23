// Engine Build List Tier 2, item 13 (execute and per-hit caps, 23
// Dec): isImmuneToExecute (boss/world_boss immunity) and the
// calculateDamage.cap hook (Unyielding Wall, Perfect Fleshcraft)
// already existed; still to do was the execute decision itself
// (resolveExecute) plus Immovable's cap as a third registry entry on
// the existing hook. Serves the Scout's Rau-Mael ("a Normal or Elite
// enemy below 25% / 30% Health dies outright; a Boss or World Boss
// takes 250% Attack instead") and the Warrior's Immovable ("No single
// hit can take more than 25% of your max Health"). Neither ability
// exists yet, so every test drives the primitives directly.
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

function freshFight(sb, L) {
  const s = sb.makePlayer("warrior", L);
  sb.G("startCombat")(s, "stoneback_beetle", L);
  return s;
}

// ---- resolveExecute (Rau-Mael's own shape) ----

record("T2I13-EXECUTE-BELOW-THRESHOLD-FIRES-01", "a Normal/Elite enemy below the threshold is reported executed, not exempt", () => {
  const sb = buildSandbox(true);
  const s = freshFight(sb, 20);
  const slot = s.combat.enemies[0];
  slot.hp = Math.round(slot.maxHp * 0.2); // 20%, below a 25% threshold
  const r = sb.G("resolveExecute")(slot, 0.25);
  return { pass: r.executed === true && r.exempt === false, r };
});

record("T2I13-EXECUTE-ABOVE-THRESHOLD-DOES-NOT-FIRE-01", "a Normal/Elite enemy above the threshold is neither executed nor exempt", () => {
  const sb = buildSandbox(true);
  const s = freshFight(sb, 20);
  const slot = s.combat.enemies[0];
  slot.hp = Math.round(slot.maxHp * 0.5); // above a 25% threshold
  const r = sb.G("resolveExecute")(slot, 0.25);
  return { pass: r.executed === false && r.exempt === false, r };
});

record("T2I13-BOSS-IS-EXEMPT-EVEN-BELOW-THRESHOLD-01", "a boss below the threshold is reported exempt instead of executed -- Rau-Mael's own 'takes 250% Attack instead' fallback branch", () => {
  const sb = buildSandbox(true);
  const s = freshFight(sb, 20);
  const slot = s.combat.enemies[0];
  slot.creatureObj.dangerClass = "boss";
  slot.hp = Math.round(slot.maxHp * 0.1); // well below threshold
  const r = sb.G("resolveExecute")(slot, 0.25);
  return { pass: r.executed === false && r.exempt === true, r };
});

record("T2I13-WORLD-BOSS-IS-ALSO-EXEMPT-01", "a world_boss is exempt the same way a boss is", () => {
  const sb = buildSandbox(true);
  const s = freshFight(sb, 20);
  const slot = s.combat.enemies[0];
  slot.creatureObj.dangerClass = "world_boss";
  slot.hp = 1;
  const r = sb.G("resolveExecute")(slot, 0.3);
  return { pass: r.executed === false && r.exempt === true, r };
});

record("T2I13-EXECUTE-EXEMPTION-IS-UNCONDITIONAL-ON-HP-01", "a boss is exempt regardless of its current HP% -- exemption isn't itself threshold-gated", () => {
  const sb = buildSandbox(true);
  const s = freshFight(sb, 20);
  const slot = s.combat.enemies[0];
  slot.creatureObj.dangerClass = "boss";
  slot.hp = slot.maxHp; // full health
  const r = sb.G("resolveExecute")(slot, 0.9); // a deliberately huge threshold that would otherwise fire
  return { pass: r.executed === false && r.exempt === true, r };
});

record("T2I13-RAU-MAEL-SHAPE-CALLER-APPLIES-THE-REAL-EFFECT-01", "resolveExecute is a pure decision -- the caller still has to apply the kill or the fallback damage itself", () => {
  const sb = buildSandbox(true);
  const s = freshFight(sb, 20);
  const idx = s.combat.activeIndex;
  const slot = s.combat.enemies[idx];
  slot.hp = Math.round(slot.maxHp * 0.1);
  const decision = sb.G("resolveExecute")(slot, 0.25);
  let lines = [];
  if (decision.executed) lines = sb.G("resolveKill")(s, slot.creatureObj);
  return { pass: decision.executed === true && lines.length > 0 && slot.alive === false, decision, aliveAfter: slot.alive };
});

// ---- Immovable's cap (calculateDamage.cap registry entry) ----

record("T2I13-IMMOVABLE-CAPS-A-HIT-OVER-25-PERCENT-01", "applyImmovableCap caps a hit over 25% max Health down to exactly 25% -- unconditional, since the registry's own sourceActiveOn gate is what decides whether this ever gets called", () => {
  const sb = buildSandbox(true);
  const s = freshFight(sb, 20);
  const cap = Math.round(s.maxHealth * 0.25);
  const r = sb.G("applyImmovableCap")(s, cap + 500);
  return { pass: r === cap, r, cap };
});

record("T2I13-IMMOVABLE-LEAVES-A-SMALLER-HIT-UNCHANGED-01", "a hit already under 25% max Health passes through unchanged", () => {
  const sb = buildSandbox(true);
  const s = freshFight(sb, 20);
  const smallHit = Math.round(s.maxHealth * 0.05);
  const r = sb.G("applyImmovableCap")(s, smallHit);
  return { pass: r === smallHit, r, smallHit };
});

record("T2I13-IMMOVABLE-NEVER-DISPATCHES-WITHOUT-THE-PASSIVE-01", "with no state.passives array at all (today's real default -- no ability-tree system grants it), the real applyDamageCap dispatcher never reaches Immovable's own cap -- sourceActiveOn's own gate, same mechanism Unyielding Wall's hasEffect check relies on", () => {
  const sb = buildSandbox(true);
  const s = freshFight(sb, 20);
  const ctx = { holder: s, edmg: 999999 };
  const result = sb.G("applyDamageCap")(s, "player", ctx);
  return { pass: result === 999999, result };
});

record("T2I13-IMMOVABLE-DISPATCHES-THROUGH-APPLYDAMAGECAP-ONCE-GRANTED-01", "once state.passives includes 'immovable' (whatever future system grants it), the real applyDamageCap dispatcher picks up Immovable's own cap through the registry fan-out, proving the hook genuinely generalizes to a third entry", () => {
  const sb = buildSandbox(true);
  const s = freshFight(sb, 20);
  s.passives = ["immovable"];
  const cap = Math.round(s.maxHealth * 0.25);
  const ctx = { holder: s, edmg: cap + 1000 };
  const result = sb.G("applyDamageCap")(s, "player", ctx);
  return { pass: result === cap, result, cap };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
