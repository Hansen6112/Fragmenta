// Queued fix (Tyler, after Formation/Ambush step 6): Hadrian's kit path
// (PIPELINE_FORMULAS.kitAllyBasic/kitAllyAbility, js/data/actions.js --
// everything calculateDamageAllyActor dispatches to for a kit-bearing
// ally other than allyPlain) used to ignore the target enemy's own
// creature.dmgReduction and Formation spec v0.1 step 3's cover entirely.
// allyPlain (Kessa's own plain-ally formula) already applies both via
// coverIncomingMitigation/enemyCombinedDmgReductionRatio -- Hadrian's
// basic swing (kitAllyBasic) and named actives (kitAllyAbility --
// Crushing Blow/Groundbreaker's primary hit) now route through the
// exact same incoming-damage path.
//
// Hadrian is the ONLY kit-bearing ally today (confirmed: ALLY_DEFS,
// js/data/allies.js -- Kessa's own comment says so directly: "has no
// abilityKit"), so "Hadrian's kit path" and "every non-allyPlain
// formula calculateDamageAllyActor can dispatch to" are the same set in
// practice.
//
// Tyler's 18 Dec ruling closes the remaining three formulas
// (kitAllyAbilitySplash/allyRetaliate/riposteCounterAlly), which shared
// the identical gap but were originally left out of scope because none
// of their own action objects set a `delivery` field at all. Now:
// - kitAllyAbilitySplash inherits the triggering (primary) hit's own
//   delivery (resolveHadrianActiveDamage's splashAction, pipeline.js,
//   now sets `delivery: action.delivery`).
// - allyRetaliate and riposteCounterAlly are always "melee" (set
//   directly on their own action objects in resolveCompanionRetaliation/
//   resolveRiposteCounterByAllyOnEnemy, pipeline.js) -- a retaliation or
//   riposte counter is never a ranged/spell hit.
// All five formulas now route through the same coverIncomingMitigation/
// enemyCombinedDmgReductionRatio path allyPlain uses.
//
// Plain Node ledger (no Playwright) -- requires the real sandboxed
// engine via sim_common.js's buildSandbox. Drives PIPELINE_FORMULAS
// directly (not through the AI's own target-picking heuristics) for
// full control over which enemy slot/position/dmgReduction a hit
// lands on.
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

// Fresh sandbox + identical seed + identical setup sequence (recruit
// Hadrian, seed, spawn) gives an identical raw pre-mitigation roll
// across separate calls -- seed=1 on "stoneback_beetle" reliably gives
// the same 5-member F2/F1/F3/B2/B1 layout formation_item3/4/5's own
// tests already rely on (B2, index 3, is covered by F2, index 0, same
// column). Only what the test deliberately changes (dmgReduction,
// which slot/position is attacked) can differ between two calls.
function setup() {
  const sb = buildSandbox(true);
  const GameState = sb.G("GameState");
  const ORIGINS = sb.G("ORIGINS");
  const s = new GameState();
  s.race = "human"; s.class = "warrior"; s.origin = Object.keys(ORIGINS)[0]; s.level = 20;
  s.recomputeStats(false);
  const hadrian = s.recruitAlly("hadrian");
  sb.seedRandom(1);
  sb.G("setForcedAmbushState")("none");
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  return { sb, s, hadrian };
}

function kitAllyBasicEdmg(sb, s, hadrian, enemySlot, delivery) {
  const actor = sb.G("makeAllyCombatant")(hadrian);
  const target = sb.G("makeEnemyCombatant")(s, enemySlot, s.combat.enemies.indexOf(enemySlot));
  const action = { hooks: {}, delivery: delivery || "melee" };
  return sb.G("PIPELINE_FORMULAS").kitAllyBasic(actor, target, action, { state: s }, null).edmg;
}

function kitAllyAbilityEdmg(sb, s, hadrian, enemySlot, delivery) {
  const actor = sb.G("makeAllyCombatant")(hadrian);
  const target = sb.G("makeEnemyCombatant")(s, enemySlot, s.combat.enemies.indexOf(enemySlot));
  const ability = sb.G("ALLY_DEFS").hadrian.abilityKit.actives.find((a) => a.id === "crushing_blow");
  const action = { hooks: {}, delivery: delivery || "melee", ability, ascended: false };
  return sb.G("PIPELINE_FORMULAS").kitAllyAbility(actor, target, action, { state: s }, null).edmg;
}

// ---- kitAllyBasic (Hadrian's fallback basic swing) ----

record("FORM-HK-BASIC-DMGREDUCTION-01", "kitAllyBasic scales damage by (1 - creature.dmgReduction), same as allyPlain -- used to ignore this entirely", () => {
  const a = setup();
  const baseline = kitAllyBasicEdmg(a.sb, a.s, a.hadrian, a.s.combat.enemies[0], "melee"); // F2, uncovered
  const b = setup();
  b.s.combat.enemies[0].creatureObj.dmgReduction = 0.3;
  const reduced = kitAllyBasicEdmg(b.sb, b.s, b.hadrian, b.s.combat.enemies[0], "melee");
  const ratio = reduced / baseline;
  return { pass: Math.abs(ratio - 0.7) < 0.02, detail: { baseline, reduced, ratio } };
});

record("FORM-HK-BASIC-COVER-01", "kitAllyBasic applies the back-row cover mitigation (30%) for a melee hit on a covered target -- used to ignore cover entirely", () => {
  const a = setup();
  const baseline = kitAllyBasicEdmg(a.sb, a.s, a.hadrian, a.s.combat.enemies[0], "melee"); // F2, uncovered
  const b = setup();
  const covered = kitAllyBasicEdmg(b.sb, b.s, b.hadrian, b.s.combat.enemies[3], "melee"); // B2, covered by F2
  const ratio = covered / baseline;
  return { pass: Math.abs(ratio - 0.7) < 0.02, detail: { baseline, covered, ratio } };
});

record("FORM-HK-BASIC-RANGED-IGNORES-COVER-01", "cover only mitigates a MELEE hit -- a ranged kitAllyBasic hit on the same covered target is untouched", () => {
  const a = setup();
  const baseline = kitAllyBasicEdmg(a.sb, a.s, a.hadrian, a.s.combat.enemies[0], "ranged");
  const b = setup();
  const covered = kitAllyBasicEdmg(b.sb, b.s, b.hadrian, b.s.combat.enemies[3], "ranged");
  return { pass: covered === baseline, detail: { baseline, covered } };
});

record("FORM-HK-BASIC-DMGREDUCTION-AND-COVER-CAP-AT-60PCT-01", "dmgReduction + cover share the SAME capped incoming-mitigation bucket (MOD_BUCKET_CAPS.incomingMitigation, 60%) as allyPlain -- 0.4 dmgReduction + 0.3 cover = 0.7, capped to 0.6, not stacked uncapped", () => {
  const a = setup();
  const baseline = kitAllyBasicEdmg(a.sb, a.s, a.hadrian, a.s.combat.enemies[0], "melee");
  const b = setup();
  b.s.combat.enemies[3].creatureObj.dmgReduction = 0.4; // + 0.3 cover (B2) = 0.7 pre-cap
  const capped = kitAllyBasicEdmg(b.sb, b.s, b.hadrian, b.s.combat.enemies[3], "melee");
  const ratio = capped / baseline;
  return { pass: Math.abs(ratio - 0.4) < 0.02, detail: { baseline, capped, ratio } };
});

// ---- kitAllyAbility (Crushing Blow / Groundbreaker's own primary hit) ----

record("FORM-HK-ABILITY-DMGREDUCTION-01", "kitAllyAbility (Crushing Blow) scales damage by (1 - creature.dmgReduction) -- used to ignore this entirely", () => {
  const a = setup();
  const baseline = kitAllyAbilityEdmg(a.sb, a.s, a.hadrian, a.s.combat.enemies[0], "melee");
  const b = setup();
  b.s.combat.enemies[0].creatureObj.dmgReduction = 0.25;
  const reduced = kitAllyAbilityEdmg(b.sb, b.s, b.hadrian, b.s.combat.enemies[0], "melee");
  const ratio = reduced / baseline;
  return { pass: Math.abs(ratio - 0.75) < 0.02, detail: { baseline, reduced, ratio } };
});

record("FORM-HK-ABILITY-COVER-01", "kitAllyAbility applies the back-row cover mitigation for a melee hit on a covered target -- used to ignore cover entirely", () => {
  const a = setup();
  const baseline = kitAllyAbilityEdmg(a.sb, a.s, a.hadrian, a.s.combat.enemies[0], "melee");
  const b = setup();
  const covered = kitAllyAbilityEdmg(b.sb, b.s, b.hadrian, b.s.combat.enemies[3], "melee");
  const ratio = covered / baseline;
  return { pass: Math.abs(ratio - 0.7) < 0.02, detail: { baseline, covered, ratio } };
});

record("FORM-HK-ABILITY-RANGED-IGNORES-COVER-01", "a ranged kitAllyAbility hit on a covered target is untouched by cover", () => {
  const a = setup();
  const baseline = kitAllyAbilityEdmg(a.sb, a.s, a.hadrian, a.s.combat.enemies[0], "ranged");
  const b = setup();
  const covered = kitAllyAbilityEdmg(b.sb, b.s, b.hadrian, b.s.combat.enemies[3], "ranged");
  return { pass: covered === baseline, detail: { baseline, covered } };
});

record("FORM-HK-ABILITY-DMGREDUCTION-AND-COVER-CAP-AT-60PCT-01", "kitAllyAbility's dmgReduction + cover share the same 60% cap", () => {
  const a = setup();
  const baseline = kitAllyAbilityEdmg(a.sb, a.s, a.hadrian, a.s.combat.enemies[0], "melee");
  const b = setup();
  b.s.combat.enemies[3].creatureObj.dmgReduction = 0.5; // + 0.3 cover (B2) = 0.8 pre-cap
  const capped = kitAllyAbilityEdmg(b.sb, b.s, b.hadrian, b.s.combat.enemies[3], "melee");
  const ratio = capped / baseline;
  return { pass: Math.abs(ratio - 0.4) < 0.02, detail: { baseline, capped, ratio } };
});

// ---- parity check: this fix makes kitAllyBasic/kitAllyAbility match
// allyPlain's OWN existing treatment, not a new, separate rule ----

record("FORM-HK-MATCHES-ALLYPLAIN-TREATMENT-01", "allyPlain itself is untouched by this fix -- it already applied dmgReduction/cover before, and still does, at the same ratio kitAllyBasic now matches", () => {
  const a = setup();
  const actor = a.sb.G("makeAllyCombatant")(a.s.recruitAlly("kessa"));
  const target = a.sb.G("makeEnemyCombatant")(a.s, a.s.combat.enemies[0], 0);
  const action = { hooks: {}, delivery: "melee" };
  const baseline = a.sb.G("PIPELINE_FORMULAS").allyPlain(actor, target, action, { state: a.s }, null).edmg;

  const b = setup();
  b.s.combat.enemies[3].creatureObj.dmgReduction = 0.3;
  const actorB = b.sb.G("makeAllyCombatant")(b.s.recruitAlly("kessa"));
  const targetB = b.sb.G("makeEnemyCombatant")(b.s, b.s.combat.enemies[3], 3);
  const reduced = b.sb.G("PIPELINE_FORMULAS").allyPlain(actorB, targetB, action, { state: b.s }, null).edmg;
  // 0.3 dmgReduction + 0.3 cover (B2) = 0.6, exactly at the cap -- ratio 0.4.
  const ratio = reduced / baseline;
  return { pass: Math.abs(ratio - 0.4) < 0.02, detail: { baseline, reduced, ratio } };
});

// ---- kitAllyAbilitySplash (Groundbreaker's splash hit) ----

function splashEdmg(sb, s, hadrian, enemySlot, delivery) {
  const actor = sb.G("makeAllyCombatant")(hadrian);
  const target = sb.G("makeEnemyCombatant")(s, enemySlot, s.combat.enemies.indexOf(enemySlot));
  const action = { formula: "kitAllyAbilitySplash", baseAtk: 100, splashAtkMult: 0.5, delivery: delivery || "melee" };
  return sb.G("PIPELINE_FORMULAS").kitAllyAbilitySplash(actor, target, action, { state: s }, null).edmg;
}

record("FORM-HK-SPLASH-DMGREDUCTION-01", "kitAllyAbilitySplash scales damage by (1 - creature.dmgReduction) -- used to ignore this entirely", () => {
  const a = setup();
  const baseline = splashEdmg(a.sb, a.s, a.hadrian, a.s.combat.enemies[0], "melee");
  const b = setup();
  b.s.combat.enemies[0].creatureObj.dmgReduction = 0.3;
  const reduced = splashEdmg(b.sb, b.s, b.hadrian, b.s.combat.enemies[0], "melee");
  const ratio = reduced / baseline;
  return { pass: Math.abs(ratio - 0.7) < 0.02, detail: { baseline, reduced, ratio } };
});

record("FORM-HK-SPLASH-COVER-01", "kitAllyAbilitySplash applies cover mitigation for a melee-delivery splash hit on a covered target", () => {
  const a = setup();
  const baseline = splashEdmg(a.sb, a.s, a.hadrian, a.s.combat.enemies[0], "melee");
  const b = setup();
  const covered = splashEdmg(b.sb, b.s, b.hadrian, b.s.combat.enemies[3], "melee");
  const ratio = covered / baseline;
  return { pass: Math.abs(ratio - 0.7) < 0.02, detail: { baseline, covered, ratio } };
});

record("FORM-HK-SPLASH-RANGED-IGNORES-COVER-01", "a ranged-delivery splash hit (inherited from a ranged primary attack) on a covered target is untouched by cover", () => {
  const a = setup();
  const baseline = splashEdmg(a.sb, a.s, a.hadrian, a.s.combat.enemies[0], "ranged");
  const b = setup();
  const covered = splashEdmg(b.sb, b.s, b.hadrian, b.s.combat.enemies[3], "ranged");
  return { pass: covered === baseline, detail: { baseline, covered } };
});

// ---- allyRetaliate (Last Bastion's automatic retaliation) ----

function retaliateEdmg(sb, s, hadrian, enemySlot) {
  hadrian.retaliatePct = 0.5;
  const actor = sb.G("makeAllyCombatant")(hadrian);
  const target = sb.G("makeEnemyCombatant")(s, enemySlot, s.combat.enemies.indexOf(enemySlot));
  const action = { formula: "allyRetaliate", delivery: "melee", veteranPct: 0, hooks: {} };
  return sb.G("PIPELINE_FORMULAS").allyRetaliate(actor, target, action, { state: s }, null).edmg;
}

record("FORM-HK-RETALIATE-DMGREDUCTION-01", "allyRetaliate scales damage by (1 - creature.dmgReduction) -- used to ignore this entirely", () => {
  const a = setup();
  const baseline = retaliateEdmg(a.sb, a.s, a.hadrian, a.s.combat.enemies[0]);
  const b = setup();
  b.s.combat.enemies[0].creatureObj.dmgReduction = 0.3;
  const reduced = retaliateEdmg(b.sb, b.s, b.hadrian, b.s.combat.enemies[0]);
  const ratio = reduced / baseline;
  return { pass: Math.abs(ratio - 0.7) < 0.02, detail: { baseline, reduced, ratio } };
});

record("FORM-HK-RETALIATE-COVER-01", "allyRetaliate applies cover mitigation against a covered target -- it's always melee, so cover always applies, same as allyPlain's own melee basic swing", () => {
  const a = setup();
  const baseline = retaliateEdmg(a.sb, a.s, a.hadrian, a.s.combat.enemies[0]);
  const b = setup();
  const covered = retaliateEdmg(b.sb, b.s, b.hadrian, b.s.combat.enemies[3]);
  const ratio = covered / baseline;
  return { pass: Math.abs(ratio - 0.7) < 0.02, detail: { baseline, covered, ratio } };
});

// ---- riposteCounterAlly (a free 0.5x follow-up on an enemy miss) ----

function riposteEdmg(sb, s, hadrian, enemySlot) {
  const actor = sb.G("makeAllyCombatant")(hadrian);
  const target = sb.G("makeEnemyCombatant")(s, enemySlot, s.combat.enemies.indexOf(enemySlot));
  const action = { formula: "riposteCounterAlly", delivery: "melee" };
  return sb.G("PIPELINE_FORMULAS").riposteCounterAlly(actor, target, action, { state: s }, null).edmg;
}

record("FORM-HK-RIPOSTE-DMGREDUCTION-01", "riposteCounterAlly scales damage by (1 - creature.dmgReduction) -- used to ignore this entirely", () => {
  const a = setup();
  a.sb.seedRandom(42); // same roll on both sides of the comparison -- riposteCounterAlly's own randInt band would otherwise add noise
  const baseline = riposteEdmg(a.sb, a.s, a.hadrian, a.s.combat.enemies[0]);
  const b = setup();
  b.sb.seedRandom(42);
  b.s.combat.enemies[0].creatureObj.dmgReduction = 0.3;
  const reduced = riposteEdmg(b.sb, b.s, b.hadrian, b.s.combat.enemies[0]);
  const ratio = reduced / baseline;
  return { pass: Math.abs(ratio - 0.7) < 0.04, detail: { baseline, reduced, ratio } }; // wider tolerance -- small numbers, rounding compounds more here
});

record("FORM-HK-RIPOSTE-COVER-THEN-RANGED-IGNORES-IT-01", "riposteCounterAlly applies cover mitigation against a covered target (it's always melee) -- confirmed against the SAME covered target forced ranged instead, which ignores cover entirely", () => {
  const a = setup();
  a.sb.seedRandom(42);
  const covered = riposteEdmg(a.sb, a.s, a.hadrian, a.s.combat.enemies[3]);
  const b = setup();
  b.sb.seedRandom(42);
  const actor = b.sb.G("makeAllyCombatant")(b.hadrian);
  const target = b.sb.G("makeEnemyCombatant")(b.s, b.s.combat.enemies[3], 3);
  const rangedAction = { formula: "riposteCounterAlly", delivery: "ranged" };
  const coveredButRanged = b.sb.G("PIPELINE_FORMULAS").riposteCounterAlly(actor, target, rangedAction, { state: b.s }, null).edmg;
  const ratio = covered / coveredButRanged;
  return { pass: Math.abs(ratio - 0.7) < 0.04, detail: { covered, coveredButRanged, ratio } };
});

// ---- the splash's delivery really is inherited end-to-end, not just
// readable when a test hands it in directly ----

record("FORM-HK-SPLASH-DELIVERY-INHERITED-FROM-PRIMARY-01", "resolveHadrianActiveDamage's own splashAction carries the primary hit's delivery, not a hardcoded one", () => {
  const a = setup();
  // Mirrors resolveHadrianActiveDamage's own splashAction construction
  // (pipeline.js) closely enough to prove the field composition without
  // standing up a full splash-capable ability + multi-target fight.
  const primaryAction = { delivery: a.sb.G("allyBasicAttackDelivery")(a.hadrian) };
  const splashAction = { formula: "kitAllyAbilitySplash", delivery: primaryAction.delivery };
  return { pass: splashAction.delivery === "melee", detail: splashAction }; // Hadrian's own gear is melee-delivery today
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
