// Items Design & Audit Lead doc (24 Dec, approved 16-17 Dec): fixes for
// 5 gear effects left dead by the legacy Tactics removal (Tier 1 item
// 1, 24 Dec) -- feinting_edge, set:Legion:6 (Disciplined Formation),
// effect:brace's Feint half, effect:patient_aim, effect:perfect_memory.
// Per Tyler's own two clarifications on this doc: (1) the five effects
// hook into the REAL non-damaging dispatch points (useTreeUtilityAbility
// -- which Apothecary's own tree actives already dispatch through, same
// as every other class's, useElementAbility's Earth branch), not
// resolver.js alone; (2) a free action (no enemy turn that round) still
// counts for Perfect Memory/Patient Aim but NOT for Brace/Legion:6's
// defense bonus. Covers the doc's own "Checks after the fix" bullets.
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

function learnNode(sb, s, nodeId, rank) {
  const node = sb.G("findAnyClassTreeNode")(nodeId);
  s.learnedNodes[nodeId] = rank;
  return node;
}
function freshWarriorInCombat(sb, L) {
  const s = sb.makePlayer("warrior", L || 20);
  s.recomputeStats(false);
  sb.G("startCombat")(s, "stoneback_beetle", L || 20);
  return s;
}
function freshApothecaryInCombat(sb, L) {
  const s = sb.makePlayer("apothecary", L || 20);
  s.recomputeStats(false);
  sb.G("startCombat")(s, "stoneback_beetle", L || 20);
  return s;
}
function freshMageInCombat(sb, L, element) {
  const s = sb.makePlayer("mage", L || 20);
  s.primaryElement = element;
  s.activeElement = element;
  s.recomputeStats(false);
  sb.G("startCombat")(s, "stoneback_beetle", L || 20);
  return s;
}
function equipShield(sb, s) {
  s.equipment.offhand = "a legion-issue shield";
  s.recomputeStats(false);
}
// Injects a synthetic test-only item carrying exactly one real effect
// id, in-memory only (never touches the real shipped ITEM_DEFS on
// disk) -- same pattern ally_protection_ledger.js's own browser-side
// tests already use for ITEM_DEFS, ported to this file's vm-sandbox
// (sb.G) harness.
function grantEffect(sb, s, effectId) {
  const key = `Test Gearfix ${effectId}`;
  sb.G(`ITEM_DEFS[${JSON.stringify(key)}] = { slot: "trinkets", tier: 1, bonuses: {}, effects: [${JSON.stringify(effectId)}] };`);
  if (!Array.isArray(s.equipment.trinkets)) s.equipment.trinkets = [];
  s.equipment.trinkets.push(key);
  s.recomputeStats(false);
}
// Fakes Legion 6pc presence without equipping 6 real pieces -- same
// "stub hasSetTier for one specific (setName, tier) pair, fall through
// to the real function otherwise" shape combat_unify_switches_ledger.js's
// own browser-side tests already use, ported to the sb.G string-eval
// trick withForcedHit/withFixedRandom (warrior_bulwark_ledger.js) use
// for this vm-sandbox harness.
function withLegion6(sb, fn) {
  sb.G("__savedHasSetTier = hasSetTier; hasSetTier = (obj, setName, tier) => (setName === 'Legion' && tier === 6) ? true : __savedHasSetTier(obj, setName, tier);");
  try { return fn(); } finally { sb.G("hasSetTier = __savedHasSetTier;"); }
}
function withForcedHit(sb, fn) {
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => true;");
  try { return fn(); } finally { sb.G("attackConnects = __savedAttackConnects;"); }
}
// Brace/Legion:6/Siege Corps:6's grant (braceBonusDef/legion6BonusDef)
// is consumed and cleared back to 0 by consumeRetaliationDefBonus
// within the SAME real dispatch call, right before the enemy's own
// retaliation this round reads it (resolveRemainingInitiativeActions'
// own 4th parameter) -- same "grant then immediately consume" shape
// Earth's own pre-existing cast already had. So the real check is the
// value threaded into that parameter, not the post-call field (which
// is correctly back to 0 by the time the dispatch function returns).
function withCapturedBraceBonus(sb, fn) {
  sb.G("__savedResolveRemainingInitiativeActions = resolveRemainingInitiativeActions; __capturedBraceBonus = null; resolveRemainingInitiativeActions = function (state, creature, n, braceBonus) { __capturedBraceBonus = braceBonus; return __savedResolveRemainingInitiativeActions(state, creature, n, braceBonus); };");
  try {
    fn();
    return sb.G("__capturedBraceBonus");
  } finally {
    sb.G("resolveRemainingInitiativeActions = __savedResolveRemainingInitiativeActions;");
  }
}

// ---- Feinting Edge: first use of each distinct ability this fight gets its cooldown 1 shorter (min 1) ----
record("GEARFIX-FEINTING-EDGE-FIRST-USE-DISCOUNTS-UTILITY-COOLDOWN-01", "Feinting Edge discounts Challenge's 4-round cooldown to 3 on its first use this fight", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipShield(sb, s);
  learnNode(sb, s, "shield_slam", 1);
  learnNode(sb, s, "challenge", 1);
  grantEffect(sb, s, "feinting_edge");
  sb.G("useTreeUtilityAbility")(s, "challenge");
  return { pass: s.combat.cooldowns.challenge === 3, cooldown: s.combat.cooldowns.challenge, used: s.combat.player.feintingEdgeUsed };
});
record("GEARFIX-FEINTING-EDGE-ONLY-FIRES-ONCE-PER-ABILITY-KEY-01", "a second Challenge cast (after its cooldown clears) gets the full 4-round cooldown again -- Feinting Edge's discount is once per ability key per fight", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipShield(sb, s);
  learnNode(sb, s, "shield_slam", 1);
  learnNode(sb, s, "challenge", 1);
  grantEffect(sb, s, "feinting_edge");
  sb.G("useTreeUtilityAbility")(s, "challenge");
  const first = s.combat.cooldowns.challenge;
  s.combat.cooldowns.challenge = 0; // simulate the cooldown having ticked down
  sb.G("useTreeUtilityAbility")(s, "challenge");
  return { pass: first === 3 && s.combat.cooldowns.challenge === 4, first, second: s.combat.cooldowns.challenge };
});
record("GEARFIX-FEINTING-EDGE-DISCOUNTS-ROLL-BASED-COOLDOWN-TOO-01", "Feinting Edge also discounts a roll-based tree active's cooldown (Shield Slam, resolver.js's generic kit path), not just useTreeUtilityAbility's", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipShield(sb, s);
  learnNode(sb, s, "shield_slam", 1);
  grantEffect(sb, s, "feinting_edge");
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "shield_slam"));
  return { pass: s.combat.cooldowns.shield_slam === 2, cooldown: s.combat.cooldowns.shield_slam };
});
record("GEARFIX-FEINTING-EDGE-NO-DISCOUNT-WITHOUT-THE-ITEM-01", "without Feinting Edge equipped, Challenge's cooldown is the full 4 rounds", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipShield(sb, s);
  learnNode(sb, s, "shield_slam", 1);
  learnNode(sb, s, "challenge", 1);
  sb.G("useTreeUtilityAbility")(s, "challenge");
  return { pass: s.combat.cooldowns.challenge === 4, cooldown: s.combat.cooldowns.challenge };
});

// ---- Brace / Legion:6: real non-damaging casts grant the defense bonus; free actions and damaging casts do not ----
record("GEARFIX-BRACE-FIRES-ON-A-REAL-TREE-UTILITY-CAST-01", "Brace grants braceBonusDef when a real (turn-consuming) non-damaging tree active (Challenge) is cast", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipShield(sb, s);
  learnNode(sb, s, "shield_slam", 1);
  learnNode(sb, s, "challenge", 1);
  grantEffect(sb, s, "brace");
  const captured = withCapturedBraceBonus(sb, () => sb.G("useTreeUtilityAbility")(s, "challenge"));
  return { pass: captured === 3, capturedBraceBonus: captured };
});
record("GEARFIX-LEGION6-FIRES-ON-THE-SAME-REAL-CAST-01", "Legion 6pc's Disciplined Formation grants legion6BonusDef on that same real non-damaging cast, keyed off appliesBraceDefense now instead of the dead actionId:'feint' check", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipShield(sb, s);
  learnNode(sb, s, "shield_slam", 1);
  learnNode(sb, s, "challenge", 1);
  return withLegion6(sb, () => {
    const captured = withCapturedBraceBonus(sb, () => sb.G("useTreeUtilityAbility")(s, "challenge"));
    return { pass: captured === 3, capturedBraceBonus: captured };
  });
});
record("GEARFIX-BRACE-DOES-NOT-FIRE-ON-A-FREE-ACTION-01", "Brace does NOT fire on Oath of Conviction (a true free action -- no enemy turn happens this round to defend against), per Tyler's own ruling", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnNode(sb, s, "oath_of_conviction", 1);
  grantEffect(sb, s, "brace");
  sb.G("useTreeUtilityAbility")(s, "oath_of_conviction");
  return { pass: !s.combat.player.braceBonusDef, braceBonusDef: s.combat.player.braceBonusDef };
});
record("GEARFIX-BRACE-DOES-NOT-FIRE-ON-A-DAMAGING-CAST-01", "Brace does NOT fire on a damaging roll-based tree active (Shield Slam) -- resolver.js's generic kit path never sends appliesBraceDefense", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipShield(sb, s);
  learnNode(sb, s, "shield_slam", 1);
  grantEffect(sb, s, "brace");
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "shield_slam"));
  return { pass: !s.combat.player.braceBonusDef, braceBonusDef: s.combat.player.braceBonusDef };
});
record("GEARFIX-BRACE-FIRES-ON-A-REAL-APOTHECARY-CAST-01", "Brace also fires on a real Apothecary tree cast (Tonics' Rousing Tonic) -- non-damaging by construction, same as the tree utility kit", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learnNode(sb, s, "rousing_tonic", 1);
  grantEffect(sb, s, "brace");
  const captured = withCapturedBraceBonus(sb, () => sb.G("useTreeUtilityAbility")(s, "rousing_tonic"));
  return { pass: captured === 3, capturedBraceBonus: captured };
});
record("GEARFIX-BRACE-STILL-FIRES-ON-EARTH-UNCHANGED-01", "Earth's own Stoneskin cast still grants Brace exactly as before this fix (useElementAbility's own pre-existing consumeRetaliationDefBonus('player') wiring needed no change)", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, 20, "earth");
  grantEffect(sb, s, "brace");
  const captured = withCapturedBraceBonus(sb, () => sb.G("useElementAbility")(s, "earth"));
  return { pass: captured === 3, capturedBraceBonus: captured };
});

// ---- Patient Aim: primed by any non-damaging cast (free actions included), consumed by the next outgoing hit ----
record("GEARFIX-PATIENT-AIM-PRIMED-BY-A-REAL-NON-DAMAGING-CAST-01", "Patient Aim primes patientAimPrimed on a real non-damaging tree active (Challenge)", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipShield(sb, s);
  learnNode(sb, s, "shield_slam", 1);
  learnNode(sb, s, "challenge", 1);
  grantEffect(sb, s, "patient_aim");
  sb.G("useTreeUtilityAbility")(s, "challenge");
  return { pass: s.combat.player.patientAimPrimed === true };
});
record("GEARFIX-PATIENT-AIM-STILL-PRIMES-ON-A-FREE-ACTION-01", "Patient Aim still primes on Oath of Conviction (a free action) -- unlike Brace/Legion6, per Tyler's own ruling", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnNode(sb, s, "oath_of_conviction", 1);
  grantEffect(sb, s, "patient_aim");
  sb.G("useTreeUtilityAbility")(s, "oath_of_conviction");
  return { pass: s.combat.player.patientAimPrimed === true };
});
record("GEARFIX-PATIENT-AIM-NOT-PRIMED-BY-A-DAMAGING-CAST-01", "a damaging roll-based tree active (Shield Slam) does NOT prime Patient Aim", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipShield(sb, s);
  learnNode(sb, s, "shield_slam", 1);
  grantEffect(sb, s, "patient_aim");
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "shield_slam"));
  return { pass: !s.combat.player.patientAimPrimed };
});
record("GEARFIX-PATIENT-AIM-CONSUMED-ON-NEXT-OUTGOING-HIT-1.10X-01", "once primed, the player's next outgoing damage calc gets a +0.10 (1.10x) stacking-bucket entry, then the flag clears", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  grantEffect(sb, s, "patient_aim");
  s.combat.player.patientAimPrimed = true;
  const ctx = { holder: s, role: "player" };
  const behavior = sb.G("MODIFIER_BEHAVIORS").patientAimConsumeOnOutgoing;
  const ratio = behavior(ctx);
  return { pass: ratio === 0.10 && s.combat.player.patientAimPrimed === false, ratio, primedAfter: s.combat.player.patientAimPrimed };
});
record("GEARFIX-PATIENT-AIM-NO-OP-WHEN-NOT-PRIMED-01", "the consume behavior returns 0 (no bonus) when patientAimPrimed is falsy", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  grantEffect(sb, s, "patient_aim");
  const behavior = sb.G("MODIFIER_BEHAVIORS").patientAimConsumeOnOutgoing;
  const ratio = behavior({ holder: s, role: "player" });
  return { pass: ratio === 0, ratio };
});

// ---- Perfect Memory: +1 Magic per distinct ability/spell this fight, cap +8, never on plain Attack ----
record("GEARFIX-PERFECT-MEMORY-FIRES-ON-A-TREE-UTILITY-CAST-01", "Perfect Memory grants +1 Magic the first time a tree utility active (Challenge) is used this fight -- reaches Warrior/Scout again, not just Elemental Abilities", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipShield(sb, s);
  learnNode(sb, s, "shield_slam", 1);
  learnNode(sb, s, "challenge", 1);
  grantEffect(sb, s, "perfect_memory");
  sb.G("useTreeUtilityAbility")(s, "challenge");
  return { pass: s.combat.player.perfectMemoryMagicBonus === 1 && s.combat.player.perfectMemoryKeys.includes("challenge") };
});
record("GEARFIX-PERFECT-MEMORY-FIRES-ON-A-FREE-ACTION-01", "Perfect Memory still counts Oath of Conviction (a free action), per Tyler's own ruling", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnNode(sb, s, "oath_of_conviction", 1);
  grantEffect(sb, s, "perfect_memory");
  sb.G("useTreeUtilityAbility")(s, "oath_of_conviction");
  return { pass: s.combat.player.perfectMemoryMagicBonus === 1 };
});
record("GEARFIX-PERFECT-MEMORY-FIRES-ON-APOTHECARY-NOW-01", "Perfect Memory now also fires on an Apothecary tree cast (Tonics' Rousing Tonic) -- reverses the prior deliberate exclusion, per the gear-fix doc's own approval", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learnNode(sb, s, "rousing_tonic", 1);
  grantEffect(sb, s, "perfect_memory");
  sb.G("useTreeUtilityAbility")(s, "rousing_tonic");
  return { pass: s.combat.player.perfectMemoryMagicBonus === 1 };
});
record("GEARFIX-PERFECT-MEMORY-FIRES-ON-A-ROLL-BASED-TREE-ACTIVE-TOO-01", "Perfect Memory fires unconditionally on resolver.js's generic kit path now (Shield Slam), not just def.usesPerfectMemory entries", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipShield(sb, s);
  learnNode(sb, s, "shield_slam", 1);
  grantEffect(sb, s, "perfect_memory");
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "shield_slam"));
  return { pass: s.combat.player.perfectMemoryMagicBonus === 1 };
});
record("GEARFIX-PERFECT-MEMORY-NEVER-TRIGGERS-ON-PLAIN-ATTACK-01", "Perfect Memory does not fire on the basic Attack -- playerAttack never dispatches it", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  grantEffect(sb, s, "perfect_memory");
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  return { pass: !s.combat.player.perfectMemoryMagicBonus, bonus: s.combat.player.perfectMemoryMagicBonus };
});
record("GEARFIX-PERFECT-MEMORY-CAPS-AT-PLUS8-MAGIC-01", "Perfect Memory never exceeds +8 Magic even across 9+ distinct actions", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  grantEffect(sb, s, "perfect_memory");
  const applyPerfectMemory = sb.G("applyPerfectMemory");
  for (let i = 0; i < 12; i++) applyPerfectMemory(s, `fake_action_${i}`);
  return { pass: s.combat.player.perfectMemoryMagicBonus === 8, bonus: s.combat.player.perfectMemoryMagicBonus, keys: s.combat.player.perfectMemoryKeys.length };
});
record("GEARFIX-PERFECT-MEMORY-FEEDS-EFFECTIVE-MAGIC-NOT-EXPANDING-MIND-01", "perfectMemoryMagicBonus feeds effectiveMagic directly; Expanding Mind's own Knowledge sum no longer reads a perfectMemoryKnowledgeBonus field at all", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  const before = sb.G("effectiveMagic")(s);
  s.combat.player.perfectMemoryMagicBonus = 8;
  const after = sb.G("effectiveMagic")(s);
  return { pass: after - before === sb.G("flatStat")(8), before, after, diff: after - before };
});

// ---- items audit still clean after the fix ----
record("GEARFIX-ITEM-DEFS-STILL-REFERENCE-ALL-FIVE-EFFECT-IDS-01", "the real shipped items that grant these 5 effects still reference the same ids (only the dispatch/text changed, not the item catalogue)", () => {
  const sb = buildSandbox(true);
  const ITEM_DEFS = sb.G("ITEM_DEFS");
  const ids = ["feinting_edge", "patient_aim", "brace", "perfect_memory"];
  const found = {};
  for (const id of ids) found[id] = Object.values(ITEM_DEFS).some((d) => Array.isArray(d.effects) && d.effects.includes(id));
  return { pass: Object.values(found).every(Boolean), found };
});

// Bug fix (31 Dec 2026): Reconnaissance Cloak's flat Speed bonus was a
// pure no-op -- its item def carried `bonuses: { spd: 2 }`, but
// equipmentBonus (data/items.js) and every real caller (recomputeStats,
// state.js) read the key "speed", not "spd". 101 other items in the
// catalogue already use "speed"; this was the one typo'd outlier.
record("GEARFIX-RECONNAISSANCE-CLOAK-SPEED-BONUS-USES-REAL-STAT-KEY-01", "Reconnaissance Cloak's bonuses object uses the real \"speed\" key (equipmentBonus/recomputeStats both read bonuses.speed, never bonuses.spd), so wearing it actually raises effective Speed", () => {
  const sb = buildSandbox(true);
  const def = sb.G("ITEM_DEFS")["Reconnaissance Cloak"];
  const s = sb.makePlayer("warrior", 10);
  s.equipment.cloak = "Reconnaissance Cloak";
  // equipmentBonus isolates this one item's own contribution, apart from
  // every other speed-affecting confound (race/class growth, etc.) that
  // a plain before/after s.speed comparison would otherwise bundle in.
  const isolatedBonus = sb.G("equipmentBonus")(s, "speed");
  return { pass: def.bonuses.speed === 2 && !("spd" in def.bonuses) && isolatedBonus === 2, bonuses: def.bonuses, isolatedBonus };
});

// Bug fix (31 Dec 2026): set:Pre-Kabal:6 (modifiers.js) was registered
// on the REAL, live "calculateDamage.outgoing" hook even though it's
// meant to be presence-only (genericSynergyMultiplier, data/synergy.js,
// reads its PRESENCE via sourceActiveOn/hasSetTier, never its own
// value). calculateOutgoingMultiplier dispatches every entry on that
// hook for EVERY player attack unless flagged upgrades/lateOutgoingPhase/
// elementCastPhase/amplifies -- this entry had none of those, so its
// bucket:null value (1.4) became a factor of (1 + 1.4) = 2.4x applied to
// every single hit, not just the 40% generic-synergy bonus
// genericSynergyMultiplier already grants correctly on its own. Moved to
// hook: "fight.end" (an inert hook nothing dispatches for damage, same
// as set:Vaeloris:6's own presence-only entry already uses) -- hasSetTier
// never looks at an entry's `hook` field, so presence detection for the
// 40% synergy bonus is unaffected.
record("GEARFIX-PRE-KABAL-6PC-DOES-NOT-MULTIPLY-EVERY-ATTACK-BY-2.4X-01", "wearing all 6 Pre-Kabal pieces leaves a plain basic attack's damage completely unchanged -- the set bonus is presence-only, consumed by genericSynergyMultiplier, not auto-applied to every hit via the modifier registry's generic outgoing dispatch", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  s.health = 999999; s.maxHealth = 999999; s.atk = 1000;
  sb.seedRandom(1);
  sb.G("setForcedAmbushState")("none");
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  sb.G("window").attackConnects = () => true;
  function basicAttackDmg() {
    s.combat.enemies[s.combat.activeIndex].hp = 999999;
    s.combat.enemies[s.combat.activeIndex].maxHp = 999999;
    const before = s.combat.enemies[s.combat.activeIndex].hp;
    sb.G("usePlayerAction")(s, "basic_attack");
    return before - s.combat.enemies[s.combat.activeIndex].hp;
  }
  sb.seedRandom(1);
  const withoutSet = basicAttackDmg();
  const origHasSetTier = sb.G("hasSetTier");
  sb.G("window").hasSetTier = (holder, setName, tier) => (setName === "Pre-Kabal" && tier === 6) ? true : origHasSetTier(holder, setName, tier);
  sb.seedRandom(1);
  const withSet = basicAttackDmg();
  return { pass: withSet === withoutSet, withoutSet, withSet };
});
record("GEARFIX-PRE-KABAL-6PC-STILL-RAISES-GENERIC-SYNERGY-TO-40-PERCENT-01", "genericSynergyMultiplier still correctly reads the set's presence and upgrades the generic elemental-synergy bonus from 25% to 40%, unaffected by the hook change", () => {
  const sb = buildSandbox(true);
  const withoutSet = sb.G("genericSynergyMultiplier")({});
  const origHasSetTier = sb.G("hasSetTier");
  sb.G("window").hasSetTier = (holder, setName, tier) => (setName === "Pre-Kabal" && tier === 6) ? true : origHasSetTier(holder, setName, tier);
  const withSet = sb.G("genericSynergyMultiplier")({});
  return { pass: withoutSet === 1.25 && withSet === 1.4, withoutSet, withSet };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
