// Apothecary, Deepfire Alchemy (23 Dec): the class's secret 4th tree.
// Covers tier gate reachability (structural) plus all 4 actives (Velth
// Charge, Athek Pot, Valdrek Charge, Gethak Unbound) and all 3 passives
// (Volatility, Packed Powder, Skrel), per the governing instruction
// ("each tree's tests cover its tier gates and every active"). Per the
// Deepfire Alchemy fork's own directive, this tree does NOT get a
// REFERENCE_POLICY/balance_gate checkpoint yet (secret trees aren't part
// of the "3 visible trees" checkpoint) -- that's left for later.
//
// The doc's own row table has 7 entries, not 8 as an earlier fact-check
// claimed -- confirmed by the maxRank sum: 2+3+2+2+3+2+2 = 16, matching
// "16 points to master, not 18" exactly; tiers 1-3 alone sum to exactly
// 14, matching "the capstone is reachable at exactly 14" exactly.
//
// A genuine structural gap this tree exposed and Tyler resolved
// (AskUserQuestion): the Framework's own shared TREE_TIER_GATES table
// needs 8 points spent before tier 3 unlocks, but Deepfire's own tiers
// 1-2 (Velth Charge 2 + Volatility 3 + Athek Pot 2) only total 7 -- one
// short, so its 3 tier-3 nodes would otherwise be permanently
// unreachable even fully maxed. Tyler chose a small, generic per-tree
// override (tree.tierGates, js/data/abilitytrees.js's makeTree/
// treeTierUnlocked) over re-tiering the nodes -- Deepfire's own
// tierGates: {3: 7}, every other tree passing none and falling back to
// the shared table unchanged.
//
// New generic engine primitives this tree needed:
//  - action.bomb (useTreeAbility, combat.js) -- "each bomb you throw
//    adds a Volatility stack" via gainCounter (Tier 2 item 6's own
//    per-fight-counter primitive, built with this tree explicitly in
//    mind). At 5 stacks (cap), every bomb also self-burns for 5% of max
//    Health (applySelfHealthCost), reduced by Skrel if learned.
//  - action.packedPowderSplashEligible (Velth Charge only) +
//    combat.player.packedPowderFraction (useTreeAbility stash) +
//    pipeline.js's chooseTargets widened packSplash gate +
//    resolver.js's resolvePlayerSplashTargets deriving a splash pct on
//    the fly from the primary's own base pct array -- Packed Powder's
//    "each bomb also hits the other enemies in the target's row" passive.
//  - action.spendsVolatility (Gethak Unbound only) +
//    combat.player.pendingGethakUnboundBonusPct -- the capstone spends
//    Volatility ONCE before the cast (not re-read per packSplash
//    target), freezing the computed bonus so every target in the same
//    cast gets the identical amount.
//  - mitigateAndApplyHitOnPlayer's new, optional damageType param
//    (combat.js, threaded into calculateIncomingDamage's ctx) -- Skrel
//    needs "15/30% less Fire damage" from REAL enemy attacks, not just
//    its own Volatility self-burn; approved by Tyler via
//    AskUserQuestion (adding the plumbing generically, 3 call sites)
//    over scoping Skrel to the self-burn alone.
const { buildSandbox } = require("../sim/sim_common.js");
const { plainPracticeDummy } = require("./seed_rng.js");
function plainSandbox() { const sb = buildSandbox(true); plainPracticeDummy(sb.BESTIARY); return sb; }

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

function freshApothecaryInCombat(sb, L) {
  const s = sb.makePlayer("apothecary", L || 20);
  s.recomputeStats(false);
  sb.G("startCombat")(s, "stoneback_beetle", L || 20);
  // stoneback_beetle spawns as a pack (5) by default -- truncated to 1
  // so a single cast's own counter-attack noise doesn't blur an exact
  // damage/Health-delta assertion (the same reason multi-target Toxins
  // tests truncate to 1 before adding their own 2nd enemy explicitly).
  s.combat.enemies.length = 1;
  s.health = 1000; s.maxHealth = 1000;
  const enemy = sb.G("activeEnemySlot")(s.combat);
  enemy.hp = 100000;
  // Zeroed so the enemy's own (forced-to-connect, by withForcedHit's
  // shared attackConnects override) counter-attack each round deals a
  // real, deterministic 0 -- isolates each test's own damage/Health-
  // delta assertion from an unrelated retaliation hit landing in the
  // same cast (Remedies'/Toxins' own tests never needed this because
  // none of them compare an exact player-Health delta or an exact
  // enemy-vs-enemy damage parity the way this tree's self-burn/
  // equal-splash-pct/frozen-bonus tests do).
  enemy.creatureObj.atk = 0;
  return s;
}
function addEnemy(sb, s, position) {
  const template = sb.G("BESTIARY").stoneback_beetle;
  const creature2 = sb.G("buildFightCreature")(template, 20, template.dangerClass, "stoneback_beetle");
  const record2 = sb.G("buildSummonedEnemyRecord")("stoneback_beetle", creature2, "test", false, null, true);
  s.combat.enemies.push(record2);
  record2.position = position;
  record2.hp = 100000;
  record2.creatureObj.atk = 0; // same counter-attack neutralization as freshApothecaryInCombat's own primary enemy
  return record2;
}
// Same learnedNodes+passives convention every other tree's own ledger
// test uses (Warrior's learnBreakerNode/etc, Toxins has no passive-
// gated modifier test of its own so never needed one) -- a direct
// `s.learnedNodes.x = rank` write alone leaves state.passives empty,
// and sourceActiveOn (modifiers.js) gates every registered
// `source.kind === "passive"` modifier entry (Volatility/Skrel/Gethak
// Unbound's own calculateDamage entries here) on state.passives
// actually containing the node id -- real play always goes through
// learnNode (engine/abilitytrees.js), which sets both; a test that
// only sets learnedNodes directly would see the modifier silently
// never fire, not because the engine is broken but because the test
// skipped half of what learning a node really does.
function learn(sb, s, nodeId, rank) {
  s.learnedNodes[nodeId] = rank;
  if (!Array.isArray(s.passives)) s.passives = [];
  if (!s.passives.includes(nodeId)) s.passives.push(nodeId);
}
function withForcedHit(sb, fn) {
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => true;");
  try { return fn(); } finally { sb.G("attackConnects = __savedAttackConnects;"); }
}
// Same Math.random-pinning trick as Remedies'/Tonics' own withForcedMiss
// (0.999 reads as "fails any chance check") -- combined here with the
// forced-hit override so an exact damage/Health-delta comparison (equal
// splash pct, self-burn amount, frozen-bonus parity) isn't confounded by
// the real ±2 variance roll, crit chance, or the enemy's own counter-
// attack chance, all independent Math.random draws in the same cast.
function withForcedHitNoVariance(sb, fn) {
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => true;");
  sb.G("__savedRandom = Math.random; Math.random = () => 0.999;");
  try { return fn(); } finally {
    sb.G("attackConnects = __savedAttackConnects;");
    sb.G("Math.random = __savedRandom;");
  }
}

// ---- Tier gates (structural) ----
record("DEEPFIRE-TOTAL-POINTS-MATCH-DOC-16-01", "Deepfire's 7 nodes sum to 16 points to master, exactly matching the doc (16, not 18 -- the fuse ability was removed)", () => {
  const sb = plainSandbox();
  const tree = sb.G("CLASS_TREES").apothecary.find((t) => t.id === "deepfire_alchemy");
  const total = tree.nodes.reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: total === 16 && tree.nodes.length === 7, total, nodeCount: tree.nodes.length };
});
record("DEEPFIRE-TIER3-SPENDS-14-TOTAL-TIERS1-3-01", "tiers 1-3 sum to exactly 14, matching the doc's own \"capstone reachable at exactly 14\"", () => {
  const sb = plainSandbox();
  const tree = sb.G("CLASS_TREES").apothecary.find((t) => t.id === "deepfire_alchemy");
  const tiers1to3 = tree.nodes.filter((n) => n.tier <= 3).reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: tiers1to3 === 14, tiers1to3 };
});
record("DEEPFIRE-EVERY-TIER-GATE-IS-REACHABLE-WITH-THE-OWN-OVERRIDE-01", "each tier gate (3/7/14, tier 3 overridden from the shared 8) is reachable by real points spent in strictly lower tiers", () => {
  const sb = plainSandbox();
  const tree = sb.G("CLASS_TREES").apothecary.find((t) => t.id === "deepfire_alchemy");
  const gates = Object.assign({}, sb.G("TREE_TIER_GATES"), tree.tierGates || {});
  const below = (tier) => tree.nodes.filter((n) => n.tier < tier).reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: gates[3] === 7 && below(2) >= gates[2] && below(3) >= gates[3] && below(4) >= gates[4], gate3: gates[3], tier2: below(2), tier3: below(3), tier4: below(4) };
});
record("DEEPFIRE-TIER3-NODE-IS-UNREACHABLE-WITHOUT-THE-OVERRIDE-WOULD-FAIL-STRUCTURAL-CHECK-01", "sanity: the shared table's own gate (8) would NOT be satisfiable by tiers 1-2 alone -- confirms the override was actually necessary, not cosmetic", () => {
  const sb = plainSandbox();
  const tree = sb.G("CLASS_TREES").apothecary.find((t) => t.id === "deepfire_alchemy");
  const sharedGates = sb.G("TREE_TIER_GATES");
  const below3 = tree.nodes.filter((n) => n.tier < 3).reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: below3 < sharedGates[3], below3, sharedGate3: sharedGates[3] };
});

// ---- Velth Charge (active) ----
record("VELTH-CHARGE-DEALS-FIRE-DAMAGE-SCALING-BY-RANK-01", "rank 2 (120% Magic) deals more direct damage than rank 1 (100% Magic)", () => {
  const sb = plainSandbox();
  const s1 = freshApothecaryInCombat(sb, 20);
  learn(sb, s1, "velth_charge", 1);
  const before1 = sb.G("activeEnemySlot")(s1.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s1, "velth_charge"));
  const dmg1 = before1 - sb.G("activeEnemySlot")(s1.combat).hp;

  const sb2 = plainSandbox();
  const s2 = freshApothecaryInCombat(sb2, 20);
  learn(sb2, s2, "velth_charge", 2);
  const before2 = sb2.G("activeEnemySlot")(s2.combat).hp;
  withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "velth_charge"));
  const dmg2 = before2 - sb2.G("activeEnemySlot")(s2.combat).hp;
  return { pass: dmg1 > 0 && dmg2 > dmg1, dmg1, dmg2 };
});
record("VELTH-CHARGE-APPLIES-BURNING-01", "the inflictStatusOnHit hook puts the real \"burning\" status onto the enemy", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb, 20);
  learn(sb, s, "velth_charge", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "velth_charge"));
  const enemy = sb.G("activeEnemySlot")(s.combat);
  return { pass: !!(enemy.statuses && enemy.statuses.burning), statuses: enemy.statuses };
});
// Bug fix (2 Jan 2027), Bug 56: the test above only checks that Burning
// LANDS -- inflictStatusOnHit used to apply it with no dotPerTurn at
// all (same gap Bug 46 already found and fixed for Thoren's own Bleed,
// scout_predators_way_ledger.js), so it landed and then silently ticked
// for 0 every round. This checks the bag entry's own dotPerTurn
// directly, and that a real tick actually deals damage.
record("VELTH-CHARGE-BURNING-HAS-A-REAL-DOTPERTURN-AND-ACTUALLY-TICKS-01", "Velth Charge's own Burning carries a nonzero dotPerTurn (20% of the hit that applied it), and a real tick deals damage from it", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb, 20);
  learn(sb, s, "velth_charge", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "velth_charge"));
  const enemySlot = sb.G("activeEnemySlot")(s.combat);
  const dotPerTurn = enemySlot.statuses.burning && enemySlot.statuses.burning.dotPerTurn;
  const beforeTick = enemySlot.hp;
  sb.G("tickEnemyStatusBag")(s, enemySlot, s.combat.enemies.indexOf(enemySlot), 0);
  const afterTick = enemySlot.hp;
  return { pass: dotPerTurn > 0 && afterTick < beforeTick, dotPerTurn, beforeTick, afterTick };
});
record("VELTH-CHARGE-WITHOUT-VOLATILITY-LEARNED-GAINS-NO-STACK-01", "a bomb cast with Volatility at rank 0 never touches deepfireVolatilityStacks", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb, 20);
  learn(sb, s, "velth_charge", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "velth_charge"));
  return { pass: (s.combat.player.deepfireVolatilityStacks || 0) === 0, stacks: s.combat.player.deepfireVolatilityStacks };
});

// ---- Volatility (passive) ----
record("VOLATILITY-GAINS-ONE-STACK-PER-BOMB-THROWN-01", "each of 3 bomb casts (action.bomb) adds exactly 1 stack, capped at 5", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb, 20);
  learn(sb, s, "velth_charge", 1);
  learn(sb, s, "volatility", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "velth_charge"));
  const after1 = s.combat.player.deepfireVolatilityStacks;
  s.combat.cooldowns = {};
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "velth_charge"));
  const after2 = s.combat.player.deepfireVolatilityStacks;
  s.combat.cooldowns = {};
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "velth_charge"));
  const after3 = s.combat.player.deepfireVolatilityStacks;
  return { pass: after1 === 1 && after2 === 2 && after3 === 3, after1, after2, after3 };
});
record("VOLATILITY-BOOSTS-ONLY-BOMB-ACTIONS-BY-RANK-AND-STACKS-01", "+2/3/4% per stack (by rank), scoped to velth_charge/athek_pot/valdrek_charge -- zero on gethak_unbound (its own separate bonus) or basic_attack, zero at rank 0", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb, 20);
  const mod = sb.G("MODIFIERS")["tree:apothecary:deepfire_alchemy:volatility:0"];
  s.combat.player.deepfireVolatilityStacks = 3;
  s.combat.player.actionIdInFlight = "velth_charge";
  const rank0 = mod.value({ holder: s });
  learn(sb, s, "volatility", 3);
  const onVelth = mod.value({ holder: s });
  s.combat.player.actionIdInFlight = "athek_pot";
  const onAthek = mod.value({ holder: s });
  s.combat.player.actionIdInFlight = "gethak_unbound";
  const onGethak = mod.value({ holder: s });
  s.combat.player.actionIdInFlight = "basic_attack";
  const onBasic = mod.value({ holder: s });
  return { pass: rank0 === 0 && Math.abs(onVelth - 0.12) < 1e-9 && Math.abs(onAthek - 0.12) < 1e-9 && onGethak === 0 && onBasic === 0, rank0, onVelth, onAthek, onGethak, onBasic };
});
record("VOLATILITY-AT-CAP-SELF-BURNS-FOR-5-PERCENT-MAX-HEALTH-01", "the 5th stack (reaching cap) also costs the caster 5% of max Health via applySelfHealthCost", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb, 20);
  learn(sb, s, "velth_charge", 1);
  learn(sb, s, "volatility", 1);
  s.combat.player.deepfireVolatilityStacks = 4;
  const before = s.health;
  withForcedHitNoVariance(sb, () => sb.G("useTreeAbility")(s, "velth_charge"));
  const burn = before - s.health;
  return { pass: s.combat.player.deepfireVolatilityStacks === 5 && burn === Math.ceil(1000 * 0.05), burn, stacks: s.combat.player.deepfireVolatilityStacks };
});
record("VOLATILITY-SKREL-REDUCES-THE-SELF-BURN-01", "Skrel rank 2 (30% less Fire damage) cuts the at-cap self-burn by the same percentage", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb, 20);
  learn(sb, s, "velth_charge", 1);
  learn(sb, s, "volatility", 1);
  learn(sb, s, "skrel", 2);
  s.combat.player.deepfireVolatilityStacks = 4;
  const before = s.health;
  withForcedHitNoVariance(sb, () => sb.G("useTreeAbility")(s, "velth_charge"));
  const burn = before - s.health;
  return { pass: burn === Math.ceil(1000 * 0.05 * 0.70), burn };
});

// ---- Athek Pot (active) ----
record("ATHEK-POT-HITS-FRONT-ROW-ONLY-LEAVES-BACK-ROW-UNTOUCHED-01", "splashFrontRowOnly restricts Athek Pot to F-column enemies, the doc's \"every enemy in a row\"", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb, 20);
  s.combat.enemies.length = 1;
  s.combat.enemies[0].position = "F1";
  s.combat.enemies[0].hp = 100000;
  const back = addEnemy(sb, s, "B1");
  learn(sb, s, "athek_pot", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "athek_pot"));
  const front = s.combat.enemies[0];
  return { pass: !!(front.statuses && front.statuses.obscured) && !back.statuses.obscured, frontStatuses: front.statuses, backStatuses: back.statuses };
});
record("ATHEK-POT-RANK-1-APPLIES-OBSCURED-FOR-1-ROUND-RANK-2-FOR-2-01", "turnsByRank gives rank 1 a single round of Obscured and rank 2 two rounds", () => {
  const sb = plainSandbox();
  const s1 = freshApothecaryInCombat(sb, 20);
  learn(sb, s1, "athek_pot", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s1, "athek_pot"));
  const obscured1 = sb.G("activeEnemySlot")(s1.combat).statuses.obscured;

  const sb2 = plainSandbox();
  const s2 = freshApothecaryInCombat(sb2, 20);
  learn(sb2, s2, "athek_pot", 2);
  withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "athek_pot"));
  const obscured2 = sb2.G("activeEnemySlot")(s2.combat).statuses.obscured;
  return { pass: !!obscured1 && obscured1.turnsLeft === 1 && !!obscured2 && obscured2.turnsLeft === 2, obscured1, obscured2 };
});

// ---- Valdrek Charge (active, multi-target) ----
record("VALDREK-CHARGE-HITS-EVERY-ENEMY-FOR-THE-SAME-PCT-01", "unrestricted packSplash with equal magicPctByRank/splashMagicPctByRank -- true AoE, same amount for primary and splash (doc: \"every enemy takes 70%/85%\")", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb, 20);
  s.combat.enemies.length = 1;
  s.combat.enemies[0].position = "F1";
  s.combat.enemies[0].hp = 100000;
  const splash = addEnemy(sb, s, "B1");
  learn(sb, s, "valdrek_charge", 1);
  const before1 = s.combat.enemies[0].hp, before2 = splash.hp;
  withForcedHitNoVariance(sb, () => sb.G("useTreeAbility")(s, "valdrek_charge"));
  const dmg1 = before1 - s.combat.enemies[0].hp, dmg2 = before2 - splash.hp;
  return { pass: dmg1 > 10 && Math.abs(dmg1 - dmg2) <= 1, dmg1, dmg2 };
});
record("VALDREK-CHARGE-APPLIES-BURNING-TO-EVERY-TARGET-01", "both the primary and splash target get Burning from the same onHitChanceEffect", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb, 20);
  s.combat.enemies.length = 1;
  s.combat.enemies[0].position = "F1";
  s.combat.enemies[0].hp = 100000;
  const splash = addEnemy(sb, s, "B1");
  learn(sb, s, "valdrek_charge", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "valdrek_charge"));
  return { pass: !!s.combat.enemies[0].statuses.burning && !!splash.statuses.burning, primaryStatuses: s.combat.enemies[0].statuses, splashStatuses: splash.statuses };
});

// ---- Packed Powder (passive) ----
record("PACKED-POWDER-ADDS-SPLASH-DAMAGE-TO-VELTH-CHARGE-ONLY-WHEN-LEARNED-01", "Velth Charge, normally single-target, hits a second enemy in the row for a fraction of its own damage once Packed Powder is learned -- zero splash at rank 0", () => {
  const sb = plainSandbox();
  const s0 = freshApothecaryInCombat(sb, 20);
  s0.combat.enemies.length = 1;
  s0.combat.enemies[0].position = "F1";
  s0.combat.enemies[0].hp = 100000;
  const splash0 = addEnemy(sb, s0, "B1");
  learn(sb, s0, "velth_charge", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s0, "velth_charge"));
  const noSplashDmg = 100000 - splash0.hp;

  const sb2 = plainSandbox();
  const s2 = freshApothecaryInCombat(sb2, 20);
  s2.combat.enemies.length = 1;
  s2.combat.enemies[0].position = "F1";
  s2.combat.enemies[0].hp = 100000;
  const splash2 = addEnemy(sb2, s2, "B1");
  learn(sb2, s2, "velth_charge", 1);
  learn(sb2, s2, "packed_powder", 2);
  const before2 = s2.combat.enemies[0].hp;
  withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "velth_charge"));
  const primaryDmg = before2 - s2.combat.enemies[0].hp;
  const splashDmg = 100000 - splash2.hp;
  return { pass: noSplashDmg === 0 && splashDmg > 0 && splashDmg < primaryDmg, noSplashDmg, primaryDmg, splashDmg };
});
record("PACKED-POWDER-DOES-NOT-ADD-A-SECOND-SPLASH-TO-AN-ALREADY-MULTI-TARGET-BOMB-01", "Valdrek Charge (already packSplash) doesn't declare packedPowderSplashEligible -- Packed Powder changes nothing about its existing splash pct", () => {
  const sb = plainSandbox();
  const s1 = freshApothecaryInCombat(sb, 20);
  s1.combat.enemies.length = 1;
  s1.combat.enemies[0].position = "F1";
  s1.combat.enemies[0].hp = 100000;
  const splash1 = addEnemy(sb, s1, "B1");
  learn(sb, s1, "valdrek_charge", 1);
  withForcedHitNoVariance(sb, () => sb.G("useTreeAbility")(s1, "valdrek_charge"));
  const dmgWithout = 100000 - splash1.hp;

  const sb2 = plainSandbox();
  const s2 = freshApothecaryInCombat(sb2, 20);
  s2.combat.enemies.length = 1;
  s2.combat.enemies[0].position = "F1";
  s2.combat.enemies[0].hp = 100000;
  const splash2 = addEnemy(sb2, s2, "B1");
  learn(sb2, s2, "valdrek_charge", 1);
  learn(sb2, s2, "packed_powder", 3);
  withForcedHitNoVariance(sb2, () => sb2.G("useTreeAbility")(s2, "valdrek_charge"));
  const dmgWith = 100000 - splash2.hp;
  return { pass: Math.abs(dmgWithout - dmgWith) <= 1, dmgWithout, dmgWith };
});

// ---- Skrel (passive) ----
record("SKREL-REDUCES-REAL-INCOMING-FIRE-DAMAGE-ONLY-01", "the calculateDamage.incoming entry only discounts ctx.damageType === \"fire\", leaving non-Fire hits untouched, zero at rank 0", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb, 20);
  const mod = sb.G("MODIFIERS")["tree:apothecary:deepfire_alchemy:skrel:0"];
  const rank0 = mod.value({ holder: s, damageType: "fire" });
  learn(sb, s, "skrel", 1);
  const fireRank1 = mod.value({ holder: s, damageType: "fire" });
  const physicalRank1 = mod.value({ holder: s, damageType: "physical" });
  learn(sb, s, "skrel", 2);
  const fireRank2 = mod.value({ holder: s, damageType: "fire" });
  return { pass: rank0 === 1 && Math.abs(fireRank1 - 0.85) < 1e-9 && physicalRank1 === 1 && Math.abs(fireRank2 - 0.70) < 1e-9, rank0, fireRank1, physicalRank1, fireRank2 };
});

// ---- Gethak Unbound (capstone, multi-target) ----
record("GETHAK-UNBOUND-SPENDS-ALL-VOLATILITY-ONCE-01", "casting the capstone zeroes deepfireVolatilityStacks regardless of how many were banked", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb, 20);
  learn(sb, s, "gethak_unbound", 1);
  s.combat.player.deepfireVolatilityStacks = 4;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "gethak_unbound"));
  return { pass: s.combat.player.deepfireVolatilityStacks === 0, stacks: s.combat.player.deepfireVolatilityStacks };
});
record("GETHAK-UNBOUND-DAMAGE-SCALES-WITH-STACKS-SPENT-AND-RANK-01", "more stacks spent at cast time deals more damage; rank 2's per-stack bonus (20%) beats rank 1's (15%) at the same stack count", () => {
  const sb = plainSandbox();
  const s1 = freshApothecaryInCombat(sb, 20);
  learn(sb, s1, "gethak_unbound", 1);
  s1.combat.player.deepfireVolatilityStacks = 1;
  const before1 = sb.G("activeEnemySlot")(s1.combat).hp;
  withForcedHitNoVariance(sb, () => sb.G("useTreeAbility")(s1, "gethak_unbound"));
  const dmgLowStacks = before1 - sb.G("activeEnemySlot")(s1.combat).hp;

  const sb2 = plainSandbox();
  const s2 = freshApothecaryInCombat(sb2, 20);
  learn(sb2, s2, "gethak_unbound", 1);
  s2.combat.player.deepfireVolatilityStacks = 5;
  const before2 = sb2.G("activeEnemySlot")(s2.combat).hp;
  withForcedHitNoVariance(sb2, () => sb2.G("useTreeAbility")(s2, "gethak_unbound"));
  const dmgHighStacks = before2 - sb2.G("activeEnemySlot")(s2.combat).hp;

  const sb3 = plainSandbox();
  const s3 = freshApothecaryInCombat(sb3, 20);
  learn(sb3, s3, "gethak_unbound", 2);
  s3.combat.player.deepfireVolatilityStacks = 5;
  const before3 = sb3.G("activeEnemySlot")(s3.combat).hp;
  withForcedHitNoVariance(sb3, () => sb3.G("useTreeAbility")(s3, "gethak_unbound"));
  const dmgHighStacksRank2 = before3 - sb3.G("activeEnemySlot")(s3.combat).hp;
  return { pass: dmgHighStacks > dmgLowStacks && dmgHighStacksRank2 > dmgHighStacks, dmgLowStacks, dmgHighStacks, dmgHighStacksRank2 };
});
record("GETHAK-UNBOUND-GIVES-EVERY-PACKSPLASH-TARGET-THE-SAME-FROZEN-BONUS-01", "with 5 stacks spent, BOTH the primary and the splash target get the full per-stack bonus -- the frozen pendingGethakUnboundBonusPct isn't zeroed out after the first target", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb, 20);
  s.combat.enemies.length = 1;
  s.combat.enemies[0].position = "F1";
  s.combat.enemies[0].hp = 100000;
  const splash = addEnemy(sb, s, "B1");
  learn(sb, s, "gethak_unbound", 1);
  s.combat.player.deepfireVolatilityStacks = 5;
  const before1 = s.combat.enemies[0].hp, before2 = splash.hp;
  withForcedHitNoVariance(sb, () => sb.G("useTreeAbility")(s, "gethak_unbound"));
  const dmg1 = before1 - s.combat.enemies[0].hp, dmg2 = before2 - splash.hp;
  return { pass: dmg1 > 0 && Math.abs(dmg1 - dmg2) <= 1, dmg1, dmg2 };
});
record("GETHAK-UNBOUND-APPLIES-STAGGERED-TO-EVERY-TARGET-01", "both the primary and splash target get the real \"stagger\" status", () => {
  const sb = plainSandbox();
  const s = freshApothecaryInCombat(sb, 20);
  s.combat.enemies.length = 1;
  s.combat.enemies[0].position = "F1";
  s.combat.enemies[0].hp = 100000;
  const splash = addEnemy(sb, s, "B1");
  learn(sb, s, "gethak_unbound", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "gethak_unbound"));
  return { pass: !!s.combat.enemies[0].statuses.stagger && !!splash.statuses.stagger, primaryStatuses: s.combat.enemies[0].statuses, splashStatuses: splash.statuses };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
