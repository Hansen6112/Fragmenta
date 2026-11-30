#!/usr/bin/env node
/*
 * FRAGMENTA -- r3_forced_stack_measure.js (29 Nov, Phase 2 spec section 5's
 * own required extra R3 measurement: "R3 needs one extra measurement the
 * harness can't see, because it only uses basic attacks: report the
 * LARGEST SINGLE HIT per class with and without R3, using the 2a
 * catalogue's worst-case stacks as forced test cases.")
 *
 * Forces the spec's OWN worked example stack (section 4: "An example
 * stack that's legal today... gives x20.5" / "x8.2 bucketed") directly
 * onto a test fighter via setForcedPresence + direct state writes, then
 * calls calculateOutgoingMultiplier ONCE with COMBAT_UNIFY.R3 off and on
 * -- no fight simulation needed, this measures the combinator itself,
 * exactly the way a single "largest hit" reading should.
 *
 * The 7 forced sources (all plain early-phase calculateDamage.outgoing
 * entries -- confirmed directly against js/data/modifiers.js, none of
 * them lateOutgoingPhase/elementCastPhase, so they're all inside R3's
 * own documented scope, see COMBAT_UNIFY.R3's own pipeline.js comment):
 *   - effect:execution_protocol (burst)   -- needs defender hp<=20% max
 *   - effect:temporal_echo (burst)        -- needs actionCounter%5===0
 *   - effect:kingslayer (conditional)     -- needs a "notable" (boss+) creature
 *   - effect:momentum (stacking)          -- momentumStacks=5 (cap)
 *   - effect:tempered_steel (stacking)    -- temperedSteelStacks=15 (cap)
 *   - set:Regalia of the Woven Thread:4 (burst) -- threadsOfConsequencePending
 *   - always:crit (crit)                  -- unlikelyOutcomeGuaranteedCrit
 */
const { buildSandbox } = require("./sim_common");

function measureFor(sb, cls, L) {
  const makePlayer = sb.makePlayer, equipPlayer = sb.equipPlayer, G = sb.G;
  const s = makePlayer(cls, L);
  // No real gear needed -- every forced source bypasses hasEffect/
  // hasSetTier via setForcedPresence below; equip nothing so no OTHER
  // real item effect sneaks into the same calculateOutgoingMultiplier
  // call and muddies the reading.
  s.equipment = {};
  G("startCombat")(s, "bandit_warlord", L);
  if (!s.combat) throw new Error(`startCombat failed for ${cls} L${L}`);

  const enemy = s.combat.enemies[0];
  enemy.dangerClass = "boss"; // Kingslayer's own isNotableCreature gate
  enemy.hp = Math.max(1, Math.floor(enemy.maxHp * 0.2)); // Execution Protocol's own <=20% max gate (floor, not round -- rounding up can land just OVER the <= threshold)
  s.combat.player.momentumStacks = 5; // capped, +50%
  s.combat.player.temperedSteelStacks = 15; // capped, +30%
  s.combat.player.actionCounter = 5; // Temporal Echo's own %5===0 gate
  s.combat.player.threadsOfConsequencePending = true; // modifierStateHost(s,"player") resolves to s.combat.player
  s.combat.player.unlikelyOutcomeGuaranteedCrit = true; // consumed (set back to false) by critMultiplier itself

  sb.setForcedPresence(
    s,
    ["execution_protocol", "temporal_echo", "kingslayer", "momentum", "tempered_steel"],
    ["Regalia of the Woven Thread:4"]
  );

  const calculateOutgoingMultiplier = G("calculateOutgoingMultiplier");
  const activeEnemySlot = G("activeEnemySlot");
  const slot = activeEnemySlot(s.combat);
  const ctx = {
    state: s, holder: s, role: "player", creature: enemy, isSpell: false,
    atk: 50, effDef: 10, defenderHp: slot.hp, defenderMaxHp: slot.maxHp,
  };

  G("COMBAT_UNIFY").R3 = false;
  const legacy = calculateOutgoingMultiplier(s, "player", ctx);
  // unlikelyOutcomeGuaranteedCrit is consumed (set false) by the first
  // call -- re-arm it so the R3-on call gets the identical crit roll,
  // not "no crit the second time because the flag's already spent."
  s.combat.player.unlikelyOutcomeGuaranteedCrit = true;
  G("COMBAT_UNIFY").R3 = true;
  const bucketed = calculateOutgoingMultiplier(s, "player", ctx);
  G("COMBAT_UNIFY").R3 = false;

  return { legacy: legacy.total, bucketed: bucketed.total };
}

/*
 * Cross-dispatch-point proof (29 Nov, Tyler's own instruction: "Prove it
 * with a forced stack that spans the core point and a late point and
 * still caps at the spec values"). Saturates the "conditional" bucket
 * (cap +100%) from the EARLY dispatch alone (Kingslayer +25%, Hunter's
 * Instinct +30%, Blessing of Valor +30%, Master Craftsman +20% = +105%,
 * already over cap on its own), then adds Opening Reach -- a LATE,
 * lateOutgoingPhase:"openingReach" entry, also "conditional" -- on top,
 * via the SAME shared ctx.bucketTotals calculateOutgoingMultiplier and
 * calculateLateOutgoingMultiplier both read/write. If the cap genuinely
 * spans both dispatch points, the combined factor must land at EXACTLY
 * 1 + 1.00 = 2.00 (conditional's own cap), not 2.00 * 1.15 (what
 * Opening Reach's own +15% would add if it got a fresh, un-shared cap
 * of its own at its own dispatch point).
 */
function measureCrossPointFor(sb, L) {
  const makePlayer = sb.makePlayer, G = sb.G;
  const s = makePlayer("warrior", L);
  s.equipment = {};
  G("startCombat")(s, "bandit_warlord", L);
  if (!s.combat) throw new Error(`startCombat failed at L${L}`);
  const enemy = s.combat.enemies[0];
  enemy.dangerClass = "boss"; // Kingslayer's own isNotableCreature gate
  enemy.def = 0; // Master Craftsman's own atk-def>=10 gate (atk fixed at 50 below)
  s.combat.player.actionCounter = 1; // Hunter's Instinct's own "first action" gate

  sb.setForcedPresence(s, ["kingslayer", "hunters_instinct", "master_craftsman", "opening_reach"], ["Regalia of the Crimson Vanguard:2"]);

  const calculateOutgoingMultiplier = G("calculateOutgoingMultiplier");
  const calculateLateOutgoingMultiplier = G("calculateLateOutgoingMultiplier");
  const COMBAT_UNIFY = G("COMBAT_UNIFY");

  function run(r3On) {
    COMBAT_UNIFY.R3 = r3On;
    const ctx = { state: s, holder: s, role: "player", creature: enemy, isSpell: false, atk: 50, effDef: 10, defenderHp: enemy.hp, defenderMaxHp: enemy.maxHp };
    const early = calculateOutgoingMultiplier(s, "player", ctx);
    ctx.edmg = 1000; // an arbitrary round base -- only the FACTOR matters here, not any real damage roll
    const earlyApplied = Math.round(ctx.edmg * early.total);
    ctx.edmg = earlyApplied;
    s.combat.player.firstPhysicalAttackDone = false; // abilityFlagHost(ctx).firstPhysicalAttackDone -- Opening Reach's own one-shot gate, fresh for both the R3-off and R3-on call
    const late = calculateLateOutgoingMultiplier(s, "player", ctx, "openingReach");
    COMBAT_UNIFY.R3 = false;
    return { earlyFactor: early.total, lateFactor: late.edmg / earlyApplied, combinedFactor: late.edmg / 1000 };
  }

  const legacy = run(false);
  const bucketed = run(true);
  return { legacy, bucketed };
}

const sb = buildSandbox(false);
console.log("Forced worst-case stack (spec section 4's own example): Execution Protocol, Temporal Echo, Kingslayer, Momentum@5, Tempered Steel@15, Threads of Consequence, guaranteed crit.");
console.log("Spec's own worked example: legacy (uncapped product) x20.5 -> bucketed (R3) x8.2.\n");
const results = {};
for (const cls of sb.CLASS_IDS) {
  const r = measureFor(sb, cls, 30);
  results[cls] = r;
  console.log(`${cls.padEnd(11)} legacy=${r.legacy.toFixed(3)}x   R3-bucketed=${r.bucketed.toFixed(3)}x   ratio(legacy/bucketed)=${(r.legacy / r.bucketed).toFixed(2)}`);
}

console.log("\nCross-dispatch-point proof (early 'conditional' saturation + a late 'conditional' entry, Opening Reach):");
const crossPoint = measureCrossPointFor(sb, 30);
console.log(`legacy:   early factor ${crossPoint.legacy.earlyFactor.toFixed(3)}x, late adds another ${crossPoint.legacy.lateFactor.toFixed(3)}x on top, combined ${crossPoint.legacy.combinedFactor.toFixed(3)}x (legacy never shared a cap -- late always gets its own full effect)`);
console.log(`R3-on:    early factor ${crossPoint.bucketed.earlyFactor.toFixed(3)}x (conditional bucket already capped at +100% -> x2.00), late adds another ${crossPoint.bucketed.lateFactor.toFixed(3)}x on top, combined ${crossPoint.bucketed.combinedFactor.toFixed(3)}x`);
const crossPointCorrect = Math.abs(crossPoint.bucketed.combinedFactor - 2.0) < 1e-9;
console.log(crossPointCorrect
  ? "PASS: combined factor is exactly 2.00x (conditional's own cap) -- Opening Reach's own late addition correctly got ZERO remaining room once the early dispatch had already saturated the bucket."
  : `FAIL: expected exactly 2.00x, got ${crossPoint.bucketed.combinedFactor.toFixed(4)}x -- the cap did NOT correctly span both dispatch points.`);

require("fs").writeFileSync(
  require("path").join(__dirname, "..", "baselines", "r3_forced_stack_measure.json"),
  JSON.stringify({ generatedAt: new Date().toISOString(), note: "spec example: legacy x20.5 -> bucketed x8.2", results, crossPointProof: { ...crossPoint, pass: crossPointCorrect } }, null, 2)
);
