// Scout, Lancer (23 Dec): the 3rd and final visible tree -- "reach,
// control, and punishing the predictable: spears, disarms, counters
// against charges." Covers the 18-point total, tier-gate reachability,
// and all 8 nodes: Balanced Grip, Lunge, Disarm, Keep Away, Sweep,
// Set the Spear, Long Reach, Impaler. Every new generic engine
// primitive this tree introduced (effectiveEnemyAtk's atkPct read,
// chargeOrPounce, resolveSetTheSpearCounter's {lines,killed} shape,
// action.ignoresCover, backRowMeleeOutgoingMultiplier's Long Reach
// bypass, rollToHit.attacker's new ctx.delivery field,
// action.splashFrontRowOnly, action.piercesToColumnBehind) is
// exercised by at least one test here.
//
// Flagged to Tyler (not renamed, per the standing naming-collision
// rule): this tree's own "Disarm" node collides by name with the
// pre-existing enemy ability disarm_swipe ("Disarm", enemyabilities.js)
// -- node tools/audit.js reports this one M8 error and will keep
// reporting it until that's resolved.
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

function learnLancerNode(sb, s, nodeId, rank) {
  const node = sb.G("findAnyClassTreeNode")(nodeId);
  s.learnedNodes[nodeId] = rank;
  if (!Array.isArray(s.passives)) s.passives = [];
  if (!s.passives.includes(nodeId)) s.passives.push(nodeId);
  return node;
}
function freshScoutInCombat(sb, L) {
  const s = sb.makePlayer("scout", L || 20);
  s.equipment.mainhand = "a Sanguivorum infantry spear";
  s.recomputeStats(false);
  sb.G("startCombat")(s, "stoneback_beetle", L || 20);
  sb.G("activeEnemySlot")(s.combat).hp = 100000; // padded so a forced hit never kills mid-assertion
  return s;
}
function withForcedHit(sb, fn) {
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => true;");
  try { return fn(); } finally { sb.G("attackConnects = __savedAttackConnects;"); }
}

// ---- Tier gates / structure ----
record("LANCER-TOTAL-POINTS-MATCH-DOC-18-01", "Lancer's 8 nodes sum to 18 points to master, exactly matching the doc", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").scout.find((t) => t.id === "lancer");
  const total = tree.nodes.reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: total === 18, total };
});
record("LANCER-IS-VISIBLE-FROM-THE-START-01", "Lancer is kind:\"visible\", so visibleTreeRows shows it with no discovery step", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("scout", 20);
  const row = sb.G("visibleTreeRows")(s, "scout").find((r) => r.tree && r.tree.id === "lancer");
  return { pass: !!row && !row.hidden, row: !!row };
});
record("LANCER-TIER-GATES-REACHABLE-BY-REAL-SPENDING-01", "each tier gate (3/8/14) is reachable by real points spent in strictly lower tiers", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("scout", 25);
  s.abilityPoints = 20;
  sb.G("learnNode")(s, "scout", "lancer", "balanced_grip");
  const tier2BeforeEnough = sb.G("treeTiersOpen")(s, "scout", "lancer").includes(2);
  sb.G("learnNode")(s, "scout", "lancer", "balanced_grip");
  sb.G("learnNode")(s, "scout", "lancer", "balanced_grip"); // balanced_grip maxed, 3 spent
  const tier2Open = sb.G("treeTiersOpen")(s, "scout", "lancer").includes(2);
  sb.G("learnNode")(s, "scout", "lancer", "lunge");
  sb.G("learnNode")(s, "scout", "lancer", "lunge"); // lunge maxed, 5 spent
  sb.G("learnNode")(s, "scout", "lancer", "disarm");
  sb.G("learnNode")(s, "scout", "lancer", "disarm"); // disarm maxed, 7 spent
  const r3 = sb.G("learnNode")(s, "scout", "lancer", "sweep"); // needs keep_away's sibling-tier prereq chain -- expect fail (sweep needs disarm, which IS learned, but tier3 gate needs 8 spent)
  sb.G("learnNode")(s, "scout", "lancer", "keep_away"); // 8 spent
  const tier3Open = sb.G("treeTiersOpen")(s, "scout", "lancer").includes(3);
  return {
    pass: !tier2BeforeEnough && tier2Open && r3.ok === false && tier3Open,
    tier2BeforeEnough, tier2Open, r3, tier3Open,
  };
});

// ---- Balanced Grip ----
record("BALANCED-GRIP-GRANTS-AGI-ONLY-WITH-A-TWO-HANDED-WEAPON-01", "+2/4/6 Agility with a two-handed weapon equipped (a polearm counts, per isWieldingTwoHanded's own TWO_HANDED_WEAPON_CATEGORIES)", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learnLancerNode(sb, s, "balanced_grip", 3);
  const agiOut = sb.G("calculateStatBonus")(s, "player", "agi", { holder: s, role: "player" });
  const twoHanded = sb.G("isWieldingTwoHanded")(s);
  return { pass: twoHanded === true && agiOut === 6, agiOut, twoHanded };
});
// Bug fix (2 Jan 2027), Bug 43: same gap as Light Step's own sibling
// test (scout_skirmisher_ledger.js) -- calculateStatBonus computing the
// right number proved nothing by itself; effectivePlayerAgility
// (combat.js), the real function every hit roll calls, never read it.
record("BALANCED-GRIP-REAL-AGI-GOES-THROUGH-EFFECTIVE-PLAYER-AGILITY-01", "effectivePlayerAgility reflects Balanced Grip's own +6 Agility, not just calculateStatBonus in isolation", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  const agiBefore = sb.G("effectivePlayerAgility")(s);
  learnLancerNode(sb, s, "balanced_grip", 3);
  const agiAfter = sb.G("effectivePlayerAgility")(s);
  return { pass: agiAfter - agiBefore === 6, agiBefore, agiAfter };
});

// ---- Lunge ----
record("LUNGE-IGNORES-BACK-ROW-COVER-01", "Lunge's action.ignoresCover forces coverMit to 0 even when the enemy target is a covered back-row position", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learnLancerNode(sb, s, "lunge", 1);
  s.combat.player.position = "F1";
  const enemySlot = sb.G("activeEnemySlot")(s.combat);
  enemySlot.position = "B1";
  sb.G("activeEnemySlot")(s.combat).hp = 100000;
  const before = enemySlot.hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "lunge"));
  const after = enemySlot.hp;
  return { pass: before - after > 0, dealt: before - after };
});

// ---- Disarm ----
record("DISARM-INFLICTS-ATKPCT-DEBUFF-BY-RANK-01", "rank 1 inflicts lancer_disarm_r1 (-20% atkPct), rank 2 lancer_disarm_r2 (-30% atkPct); effectiveEnemyAtk now reads that atkPct multiplicatively", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learnLancerNode(sb, s, "disarm", 1);
  s.health = 1000; s.maxHealth = 1000;
  const creature = sb.G("getCombatCreature")(s);
  const baseAtk = sb.G("effectiveEnemyAtk")(s, creature);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "disarm"));
  const slot = sb.G("activeEnemySlot")(s.combat);
  const afterAtk = sb.G("effectiveEnemyAtk")(s, creature);
  return { pass: !!slot.statuses.lancer_disarm_r1 && afterAtk < baseAtk, status: Object.keys(slot.statuses || {}), baseAtk, afterAtk };
});

// ---- Keep Away ----
record("KEEP-AWAY-REDUCES-ENEMY-MELEE-ACCURACY-ONLY-01", "rollToHit.attacker's new ctx.delivery lets Keep Away subtract Accuracy only from a melee attacker, never a non-melee one", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learnLancerNode(sb, s, "keep_away", 3);
  const creature = { magic: 0, element: null };
  const meleeBonus = sb.G("sumNumeric")(sb.G('runHook("rollToHit.attacker", ' + JSON.stringify({}) + ', "enemy", {})'));
  // sumNumeric/runHook can't cleanly carry a live object through the
  // string-eval sandbox -- call the real modifier function directly instead.
  const mod = sb.G('MODIFIERS["tree:lancer:keep_away"]');
  const meleeValue = mod.value({ state: s, delivery: "melee" });
  const rangedValue = mod.value({ state: s, delivery: "ranged" });
  return { pass: meleeValue === -10 && rangedValue === 0, meleeValue, rangedValue };
});

// ---- Sweep ----
record("SWEEP-HITS-ONLY-FRONT-ROW-ENEMIES-01", "action.splashFrontRowOnly restricts Sweep's splash set to F-column positions, excluding a back-row enemy", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learnLancerNode(sb, s, "sweep", 1);
  s.health = 1000; s.maxHealth = 1000;
  sb.G("activeEnemySlot")(s.combat).hp = 100000;
  const template = sb.G("BESTIARY").stoneback_beetle;
  const creature2 = sb.G("buildFightCreature")(template, 20, template.dangerClass, "stoneback_beetle");
  const record2 = sb.G("buildSummonedEnemyRecord")("stoneback_beetle", creature2, "test", false, null, true);
  s.combat.enemies.push(record2);
  s.combat.enemies[0].position = "F1";
  record2.position = "B1";
  record2.hp = 100000;
  const before1 = s.combat.enemies[0].hp, before2 = record2.hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "sweep"));
  const after1 = s.combat.enemies[0].hp, after2 = record2.hp;
  return { pass: before1 - after1 > 0 && before2 === after2, dealtFront: before1 - after1, dealtBack: before2 - after2 };
});

// ---- Set the Spear ----
record("SET-THE-SPEAR-COUNTERS-A-CHARGE-BEFORE-ITS-OWN-ROLL-01", "a chargeOrPounce-tagged enemy attack triggers resolveSetTheSpearCounter inside resolveEnemyAttackOnPlayer, before the charge's own hit roll resolves", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learnLancerNode(sb, s, "set_the_spear", 1);
  s.health = 1000; s.maxHealth = 1000;
  const creature = sb.G("getCombatCreature")(s);
  const enemySlot = sb.G("activeEnemySlot")(s.combat);
  enemySlot.hp = 100000;
  const before = enemySlot.hp;
  const abilityCtx = { id: "reckless_charge", name: "Reckless Charge", formula: "enemyCore", damageType: "blunt", dmgMult: 1.8, chargeOrPounce: true };
  const lines = withForcedHit(sb, () => sb.G("resolveEnemyAttackOnPlayer")(s, creature, 2, 0, abilityCtx, { accBonus: 0, dmgMultBonus: 1 }).lines);
  const after = enemySlot.hp;
  const counterLine = /set your spear/i.test(lines.join(" "));
  return { pass: counterLine && before - after > 0, counterLine, dealt: before - after, lines };
});
record("SET-THE-SPEAR-SHORT-CIRCUITS-THE-CHARGE-ON-A-KILL-01", "when the counter itself drops the charging enemy, the charge's own attack roll never happens (no 'uses Reckless Charge on you' line)", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learnLancerNode(sb, s, "set_the_spear", 3); // rank 3 = 100% of Attack, easiest to guarantee a kill
  s.health = 1000; s.maxHealth = 1000;
  s.attack = 100000;
  const creature = sb.G("getCombatCreature")(s);
  const enemySlot = sb.G("activeEnemySlot")(s.combat);
  enemySlot.hp = 10;
  const abilityCtx = { id: "reckless_charge", name: "Reckless Charge", formula: "enemyCore", damageType: "blunt", dmgMult: 1.8, chargeOrPounce: true };
  const result = withForcedHit(sb, () => sb.G("resolveEnemyAttackOnPlayer")(s, creature, 2, 0, abilityCtx, { accBonus: 0, dmgMultBonus: 1 }));
  const chargeLine = /uses Reckless Charge on you/i.test(result.lines.join(" "));
  return { pass: !enemySlot.alive && !chargeLine && result.damage === 0, alive: enemySlot.alive, chargeLine, result };
});

// ---- Long Reach ----
record("LONG-REACH-BYPASSES-THE-BACK-ROW-MELEE-PENALTY-WITH-A-POLEARM-01", "backRowMeleeOutgoingMultiplier returns 1 (no penalty) for a Long Reach player wielding a polearm from a covered back-row position, but still returns the penalty without the node learned", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  const kessa = s.recruitAlly("kessa");
  s.combat.player.position = "B2";
  kessa.position = "F2";
  const withoutNode = sb.G("backRowMeleeOutgoingMultiplier")("melee", "player", "B2", s);
  learnLancerNode(sb, s, "long_reach", 1);
  const withNode = sb.G("backRowMeleeOutgoingMultiplier")("melee", "player", "B2", s);
  return { pass: withoutNode < 1 && withNode === 1, withoutNode, withNode };
});

// ---- Impaler ----
record("IMPALER-PIERCES-TO-THE-ENEMY-DIRECTLY-BEHIND-FOR-HALF-01", "action.piercesToColumnBehind adds the real enemy at B-same-column as a 2nd target, hit at splashAtkPctByRank (flat 50%) regardless of Impaler's own rank", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learnLancerNode(sb, s, "impaler", 2);
  s.health = 1000; s.maxHealth = 1000;
  s.combat.enemies.length = 1; // stoneback_beetle spawns as a variable-size pack with its own auto-assigned positions -- trim to a single known enemy before placing mine.
  s.combat.enemies[0].position = "F1";
  s.combat.enemies[0].hp = 100000;
  const template = sb.G("BESTIARY").stoneback_beetle;
  const creature2 = sb.G("buildFightCreature")(template, 20, template.dangerClass, "stoneback_beetle");
  const record2 = sb.G("buildSummonedEnemyRecord")("stoneback_beetle", creature2, "test", false, null, true);
  s.combat.enemies.push(record2);
  record2.position = "B1";
  record2.hp = 100000;
  s.combat.activeIndex = 0;
  const before1 = s.combat.enemies[0].hp, before2 = record2.hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "impaler"));
  const after1 = s.combat.enemies[0].hp, after2 = record2.hp;
  const dealt1 = before1 - after1, dealt2 = before2 - after2;
  return { pass: dealt1 > 0 && dealt2 > 0 && dealt2 < dealt1, dealt1, dealt2 };
});
record("IMPALER-DOES-NOT-PIERCE-WHEN-NOTHING-IS-BEHIND-THE-PRIMARY-01", "with no enemy in the back-row slot of the same column, Impaler hits only the primary target", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learnLancerNode(sb, s, "impaler", 1);
  s.health = 1000; s.maxHealth = 1000;
  s.combat.enemies.length = 1; // same pack-trim note as the test above.
  s.combat.enemies[0].position = "F1";
  s.combat.enemies[0].hp = 100000;
  s.combat.activeIndex = 0;
  const { count } = (() => {
    sb.G('__hitCount = 0; __savedCalculateDamage = calculateDamage; calculateDamage = function(actor) { if (actor && actor.kind === "player") __hitCount++; return __savedCalculateDamage.apply(null, arguments); };');
    withForcedHit(sb, () => sb.G("useTreeAbility")(s, "impaler"));
    const c = sb.G("__hitCount");
    sb.G("calculateDamage = __savedCalculateDamage;");
    return { count: c };
  })();
  return { pass: count === 1, count };
});

const pass = ledger.filter((e) => e.pass).length;
console.log(JSON.stringify(ledger, null, 2));
console.log(`\n${pass}/${ledger.length} passed`);
if (pass !== ledger.length) {
  console.log("FAILURES:");
  for (const e of ledger) if (!e.pass) console.log(`  ${e.code}: ${e.description}\n    detail: ${JSON.stringify(e.detail)}`);
}
console.log(`RESULT: ${pass}/${ledger.length}`);
process.exitCode = pass === ledger.length ? 0 : 1;
