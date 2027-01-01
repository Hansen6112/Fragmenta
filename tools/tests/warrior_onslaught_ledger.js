// Warrior, Onslaught (23 Dec): the third and final visible class
// tree -- Warrior's three visible trees (Bulwark, Breaker, Onslaught)
// are now all in. Covers tier gate reachability plus all 4 actives
// (Twin Strike, Press the Gap, Storm of Steel, Unending Onslaught) and
// the tree's 4 passives (Pressing Advance, Dual-Wield Training, Battle
// Rhythm, Iron Nerve). Every new generic engine primitive this tree
// introduced (isWieldingOffhandWeapon/equipmentOffhandWeaponDamageType,
// Pressing Advance's own stack tracking in applyActionTypeTracking,
// resolvePlayerExtraHits/resolveRandomSpreadAttack, the
// alliesHitCountThisRound per-enemy-slot tracker, the selfTimedField
// ability shape, battle_rhythm's reuse of applyAndReact.onHitDealt) is
// exercised by at least one test here.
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

function learnOnslaughtNode(sb, s, nodeId, rank) {
  const node = sb.G("findAnyClassTreeNode")(nodeId);
  s.learnedNodes[nodeId] = rank;
  if (!Array.isArray(s.passives)) s.passives = [];
  if (!s.passives.includes(nodeId)) s.passives.push(nodeId);
  if (Array.isArray(node.immuneTo)) {
    if (!Array.isArray(s.statusImmune)) s.statusImmune = [];
    for (const id of node.immuneTo) if (!s.statusImmune.includes(id)) s.statusImmune.push(id);
  }
  return node;
}
function freshWarriorInCombat(sb, L) {
  const s = sb.makePlayer("warrior", L || 20);
  s.recomputeStats(false);
  sb.G("startCombat")(s, "stoneback_beetle", L || 20);
  sb.G("activeEnemySlot")(s.combat).hp = 100000; // padded so a forced hit never kills mid-assertion
  return s;
}
function equipOffhandWeapon(sb, s, itemName) {
  s.equipment.offhand = itemName || "a short sword";
  s.recomputeStats(false);
}
function addSecondEnemy(sb, s) {
  const template = sb.G("BESTIARY").stoneback_beetle;
  const creature2 = sb.G("buildFightCreature")(template, 20, template.dangerClass, "stoneback_beetle");
  const record2 = sb.G("buildSummonedEnemyRecord")("stoneback_beetle", creature2, "test", false, null, true);
  s.combat.enemies.push(record2);
  record2.hp = 100000;
  return record2;
}
function withForcedHit(sb, fn) {
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => true;");
  try { return fn(); } finally { sb.G("attackConnects = __savedAttackConnects;"); }
}
function withFixedRandom(sb, value, fn) {
  sb.G(`__savedRandom = Math.random; Math.random = () => ${value};`);
  try { return fn(); } finally { sb.G("Math.random = __savedRandom;"); }
}
// Counts real calculateDamage calls for the PLAYER specifically (never
// the enemy's own retaliation calls) -- far more robust than scraping
// line text, since several of this tree's own flavor lines (Twin
// Strike's "you lash out...") don't embed a damage number the way
// basic_attack's own narrative line does, and every retaliation line
// also contains the word "damage".
function withPlayerHitCounter(sb, fn) {
  sb.G('__hitCount = 0; __savedCalculateDamage = calculateDamage; calculateDamage = function(actor) { if (actor && actor.kind === "player") __hitCount++; return __savedCalculateDamage.apply(null, arguments); };');
  const result = fn();
  const count = sb.G("__hitCount");
  sb.G("calculateDamage = __savedCalculateDamage;");
  return { result, count };
}
// Bug fix (31 Dec 2026): forces every PLAYER hit's edmg to a fixed,
// known value -- needed to deterministically sequence "this hit does
// NOT kill, the next one does" across a multi-hit cast (Twin Strike's
// primary + follow-up) without fighting the real damage formula's own
// variance.
function withFixedPlayerDamage(sb, edmg, fn) {
  sb.G(`__savedCalcDmg2 = calculateDamage; calculateDamage = function(actor, target, action, ctx, hitInfo) {
    const info = __savedCalcDmg2(actor, target, action, ctx, hitInfo);
    if (actor && actor.kind === "player") info.edmg = ${edmg};
    return info;
  };`);
  try { return fn(); } finally { sb.G("calculateDamage = __savedCalcDmg2;"); }
}

// ---- Tier gates ----
record("ONSLAUGHT-TOTAL-POINTS-MATCH-DOC-18-01", "Onslaught's 8 nodes sum to 18 points to master, exactly matching the doc", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").warrior.find((t) => t.id === "onslaught");
  const total = tree.nodes.reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: total === 18, total };
});
record("ONSLAUGHT-EVERY-TIER-GATE-IS-REACHABLE-BY-REAL-SPENDING-01", "each tier gate (3/8/14) is reachable by real points spent in strictly lower tiers, not just a structural sum", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").warrior.find((t) => t.id === "onslaught");
  const gates = sb.G("TREE_TIER_GATES");
  const below = (tier) => tree.nodes.filter((n) => n.tier < tier).reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: below(2) >= gates[2] && below(3) >= gates[3] && below(4) >= gates[4], tier2: below(2), tier3: below(3), tier4: below(4) };
});

// ---- Pressing Advance (passive) ----
record("PRESSING-ADVANCE-BUILDS-ON-CONSECUTIVE-ATTACK-TURNS-01", "applyActionTypeTracking increments the stack on an attack turn, up to the 5-stack cap", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnOnslaughtNode(sb, s, "pressing_advance", 1);
  for (let i = 0; i < 7; i++) sb.G("applyActionTypeTracking")(s, "attack");
  return { pass: s.combat.player.pressingAdvanceStacks === 5, stacks: s.combat.player.pressingAdvanceStacks };
});
record("PRESSING-ADVANCE-IS-LOST-AFTER-A-NON-ATTACK-TURN-01", "a tactic turn resets the stack back to 0", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnOnslaughtNode(sb, s, "pressing_advance", 1);
  sb.G("applyActionTypeTracking")(s, "attack");
  sb.G("applyActionTypeTracking")(s, "attack");
  sb.G("applyActionTypeTracking")(s, "tactic");
  return { pass: s.combat.player.pressingAdvanceStacks === 0, stacks: s.combat.player.pressingAdvanceStacks };
});
record("PRESSING-ADVANCE-CANT-BE-LOST-DURING-UNENDING-ONSLAUGHT-01", "a tactic turn during Unending Onslaught's own window leaves the stack untouched", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnOnslaughtNode(sb, s, "pressing_advance", 1);
  sb.G("applyActionTypeTracking")(s, "attack");
  sb.G("applyActionTypeTracking")(s, "attack");
  s.combat.player.unendingOnslaughtTurnsLeft = 3;
  sb.G("applyActionTypeTracking")(s, "tactic");
  return { pass: s.combat.player.pressingAdvanceStacks === 2, stacks: s.combat.player.pressingAdvanceStacks };
});
record("PRESSING-ADVANCE-RANK-SCALES-3-4-5-PERCENT-PER-STACK-01", "the registered modifier reads the per-stack percentage off pressing_advance's own rank", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  const entry = sb.G("MODIFIERS")[Object.keys(sb.G("MODIFIERS")).find((k) => k.includes("pressing_advance"))];
  s.learnedNodes.pressing_advance = 1;
  s.combat.player.pressingAdvanceStacks = 5;
  const r1 = entry.value({ holder: s });
  s.learnedNodes.pressing_advance = 3;
  const r3 = entry.value({ holder: s });
  return { pass: Math.abs(r1 - 0.15) < 1e-9 && Math.abs(r3 - 0.25) < 1e-9, r1, r3 };
});

// ---- Twin Strike (active) ----
record("TWIN-STRIKE-SETS-2-ROUND-COOLDOWN-AND-ALWAYS-LANDS-A-SECOND-HIT-01", "a successful Twin Strike deals damage twice to the same target, the second hit unconditional", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnOnslaughtNode(sb, s, "twin_strike", 1);
  const { count } = withPlayerHitCounter(sb, () => withForcedHit(sb, () => sb.G("useTreeAbility")(s, "twin_strike")));
  return { pass: s.combat.cooldowns.twin_strike === 2 && count === 2, cooldown: s.combat.cooldowns.twin_strike, count };
});
// Bug fix (31 Dec 2026), Bug 13: resolvePlayerExtraHits (resolver.js)
// builds a fresh extraAction clone per extra hit via Object.assign, but
// Object.assign copies action's own _bucketTotals BY REFERENCE -- since
// the primary hit (resolved beforehand, directly against the shared
// `action`) had already populated it, the follow-up's clone inherited
// (and kept adding to) that SAME bucket tracker instead of getting its
// own fresh room under a capped bucket's ceiling. Same root cause and
// fix as resolvePlayerSplashTargets' own identical regression test
// (warrior_breaker_ledger.js's Cleave one) -- see that comment for the
// full mechanism.
record("TWIN-STRIKES-FOLLOWUP-HIT-GETS-A-FRESH-CAPPED-BUCKET-NOT-THE-PRIMARYS-LEFTOVER-ROOM-01", "with a synthetic +90% conditional-bucket bonus active on every hit, Twin Strike's follow-up hit gets the full bonus too, not whatever room the primary hit left under the bucket's 100% cap", () => {
  const sb = buildSandbox(true);
  // Must run before freshWarriorInCombat's own startCombat/recomputeStats --
  // MODIFIERS_BY_HOOK (modifiers.js) is a lazily-built, one-time cache,
  // so a modifier registered after it's already built is silently
  // invisible to every hook dispatch.
  const registerModifier = sb.G("registerModifier");
  registerModifier("test:bug13_twinstrike_conditional_bonus", {
    source: { kind: "always" }, holders: ["player"],
    hook: "calculateDamage.outgoing", order: 55, bucket: "conditional",
    value: 0.9,
  });
  const s = freshWarriorInCombat(sb, 20);
  learnOnslaughtNode(sb, s, "twin_strike", 1);
  sb.G(`__savedCalcDmgT13b = calculateDamage; __t13bMultipliers = []; calculateDamage = function(actor, target, action, ctx, hitInfo) {
    const before = action._bucketTotals && typeof action._bucketTotals.conditional === "number" ? action._bucketTotals.conditional : 0;
    const info = __savedCalcDmgT13b(actor, target, action, ctx, hitInfo);
    if (actor && actor.kind === "player") __t13bMultipliers.push({ enteredWith: before, edmg: info.edmg });
    return info;
  };`);
  try {
    withForcedHit(sb, () => sb.G("useTreeAbility")(s, "twin_strike"));
  } finally {
    sb.G("calculateDamage = __savedCalcDmgT13b;");
  }
  const hits = sb.G("__t13bMultipliers");
  const everyHitEnteredCleanly = hits.every((h) => h.enteredWith === 0);
  return { pass: hits.length === 2 && everyHitEnteredCleanly, hits };
});
record("TWIN-STRIKE-SECOND-HIT-USES-OFFHAND-DAMAGE-TYPE-WHEN-DUAL-WIELDING-01", "resolveDamageType picks the offhand weapon's own damage type for the follow-up hit's extraHits entry", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipOffhandWeapon(sb, s, "a short sword"); // slashing, distinct from mainhand's default
  const def = sb.G("getActionDef")("twin_strike");
  const extra = def.extraHits[0];
  const resolved = extra.useOffhandType ? sb.G("equipmentOffhandWeaponDamageType")(s) : null;
  return { pass: extra.useOffhandType === true && resolved === "slashing", resolved };
});
// Bug fix (31 Dec 2026): applyAndReactPlayerActor's own kill-check used
// to trust target.index/target.store.creatureObj unconditionally.
// Twin Strike's primary hit and its follow-up (resolvePlayerExtraHits)
// share ONE target object -- the stale-creature shim built in
// usePlayerAction (resolver.js), whose .hp getter/setter always routes
// through activeEnemySlot(state.combat) rather than tracking a fixed
// slot. When the PRIMARY hit kills the active enemy and resolveKill
// moves activeIndex to the survivor, the shim's .hp now silently
// tracks THAT survivor -- so if the follow-up hit then kills the
// survivor too, the old code handed resolveKill the frozen
// target.index/creatureObj (the FIRST, already-dead enemy), re-paying
// its corpse a second time while the survivor's own real death was
// never resolved (left "alive: true" at <=0 Health). Exactly the
// double-pay Tyler reported for this fix. Verified here by both
// enemies ending up with their own, distinct corpse record and
// alive === false -- not one corpse recorded twice for the first
// enemy while the second sits bugged.
record("TWIN-STRIKE-FOLLOWUP-RESOLVES-THE-SURVIVORS-OWN-KILL-INSTEAD-OF-REPAYING-THE-FIRST-CORPSE-01", "primary hit kills the active enemy (moving activeIndex to the survivor); Twin Strike's follow-up then kills that survivor too -- each gets its own corpse record and ends up alive:false, neither double-resolved", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  // startCombat spawns a real multi-enemy pack (own positions F1/F2/F3/
  // B1/B2/...) -- trimmed down to just the one originally-active enemy
  // first, so the survivor pick below lands on OUR added enemies, not
  // an untouched pack member.
  s.combat.enemies.length = 1;
  s.combat.activeIndex = 0;
  learnOnslaughtNode(sb, s, "twin_strike", 1);
  const first = sb.G("activeEnemySlot")(s.combat);
  first.position = "F1";
  const second = addSecondEnemy(sb, s);
  second.position = "F2";
  // a third, untouched, high-HP enemy keeps state.combat alive after
  // both of the above die, so corpses/alive are still readable afterward.
  const third = addSecondEnemy(sb, s);
  third.position = "F3";
  first.hp = 10;
  second.hp = 10;
  // 10 dmg/hit, each exactly lethal on its own: the primary hit kills
  // `first` outright (activeIndex then moves to the survivor `second`),
  // and the follow-up hit -- same shared shim target, now tracking
  // `second` via the shim's own live .hp routing -- kills `second` too.
  withFixedPlayerDamage(sb, 10, () => withForcedHit(sb, () => sb.G("useTreeAbility")(s, "twin_strike")));
  const corpses = (s.combat && s.combat.corpses) || [];
  const positions = corpses.map((c) => c.position).sort();
  return {
    pass: !!s.combat && corpses.length === 2 && positions[0] !== positions[1] && first.alive === false && second.alive === false && third.alive === true,
    corpseCount: corpses.length, positions, firstAlive: first.alive, secondAlive: second.alive, thirdAlive: third.alive,
  };
});
// Bug fix (31 Dec 2026), Bug 11: effectiveEnemyDefense (combat.js) looks
// a creature's own slot up BY creatureObj identity -- usePlayerAction's
// own stale-creature shim (resolver.js) used to freeze .creatureObj at
// construction, unlike .hp/.maxHp/.position (already live getters), so
// once the primary hit here kills `first` and activeIndex moves to the
// survivor `second`, the follow-up's OWN damage still landed on
// `second` (via the shim's live .hp) but was MITIGATED against
// `first`'s own (dead) Defense -- the stale, frozen creatureObj. Given
// first's Defense a wildly higher value than second's, a follow-up
// that's still reading the dead enemy's Defense comes out crushed to
// almost nothing; one reading the live survivor's comes out close to a
// plain, unmitigated hit.
record("TWIN-STRIKE-FOLLOWUP-USES-THE-SURVIVORS-OWN-DEFENSE-NOT-THE-DEAD-ENEMYS-01", "the follow-up's real (unforced) damage reflects second's near-zero Defense, not first's sky-high Defense, even though first is who the primary hit actually killed", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  s.combat.enemies.length = 1;
  s.combat.activeIndex = 0;
  learnOnslaughtNode(sb, s, "twin_strike", 1);
  const first = sb.G("activeEnemySlot")(s.combat);
  first.position = "F1";
  first.creatureObj.def = 500; // if the follow-up mistakenly reads this (the bug), its damage is crushed near 0
  const second = addSecondEnemy(sb, s);
  second.position = "F2";
  second.creatureObj.def = 0; // the follow-up SHOULD mitigate against this instead
  first.hp = 10; // dies to the primary hit (forced to exactly 10 below)
  let primaryHitSeen = false;
  sb.G(`__savedCalcDmgT11 = calculateDamage; __t11FollowupDmg = null; calculateDamage = function(actor, target, action, ctx, hitInfo) {
    const info = __savedCalcDmgT11(actor, target, action, ctx, hitInfo);
    if (actor && actor.kind === "player") {
      if (__t11FollowupDmg === null) { info.edmg = 10; __t11FollowupDmg = -1; }
      else __t11FollowupDmg = info.edmg;
    }
    return info;
  };`);
  try {
    withForcedHit(sb, () => sb.G("useTreeAbility")(s, "twin_strike"));
  } finally {
    sb.G("calculateDamage = __savedCalcDmgT11;");
  }
  const followupDmg = sb.G("__t11FollowupDmg");
  return { pass: first.alive === false && second.alive === true && followupDmg > 15, followupDmg, firstAlive: first.alive, secondAlive: second.alive };
});

// ---- Dual-Wield Training (passive, modifies basic_attack directly) ----
record("DUAL-WIELD-TRAINING-ADDS-A-FOLLOWUP-HIT-TO-BASIC-ATTACK-01", "with an offhand weapon equipped and the node learned, a basic attack lands a second follow-up hit", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipOffhandWeapon(sb, s);
  learnOnslaughtNode(sb, s, "dual_wield_training", 1);
  const { count } = withPlayerHitCounter(sb, () => withForcedHit(sb, () => sb.G("playerAttack")(s)));
  return { pass: count === 2, count };
});
record("DUAL-WIELD-TRAINING-DOES-NOTHING-WITHOUT-AN-OFFHAND-WEAPON-01", "with no offhand weapon, a basic attack stays a single hit even with the node learned", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnOnslaughtNode(sb, s, "dual_wield_training", 1);
  const { count } = withPlayerHitCounter(sb, () => withForcedHit(sb, () => sb.G("playerAttack")(s)));
  return { pass: count === 1, count };
});
// Bug fix (31 Dec 2026), Bug 11 follow-up: playerAttack (pipeline.js)
// has its own dedicated enemySlot shim, separate from usePlayerAction's
// (resolver.js, already fixed for Bug 11) -- it had the exact same
// frozen-creatureObj gap. Dual-Wield Training's own follow-up hit
// (resolvePlayerExtraHits, called from playerAttack directly, not
// through usePlayerAction) reuses this one shim across both hits, so
// if the primary hit kills `first` and activeIndex moves to the
// survivor `second`, the follow-up's damage landed on `second` (the
// shim's live .hp) but was mitigated against `first`'s own dead
// Defense -- the stale, frozen creatureObj effectiveEnemyDefense
// (combat.js) looks a slot up by.
record("DUAL-WIELD-TRAINING-FOLLOWUP-USES-THE-SURVIVORS-OWN-DEFENSE-NOT-THE-DEAD-ENEMYS-01", "a basic attack's follow-up real (unforced) damage reflects second's near-zero Defense, not first's sky-high Defense, even though first is who the primary hit actually killed", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipOffhandWeapon(sb, s);
  s.combat.enemies.length = 1;
  s.combat.activeIndex = 0;
  learnOnslaughtNode(sb, s, "dual_wield_training", 1);
  const first = sb.G("activeEnemySlot")(s.combat);
  first.position = "F1";
  first.creatureObj.def = 500; // if the follow-up mistakenly reads this (the bug), its damage is crushed near 0
  const second = addSecondEnemy(sb, s);
  second.position = "F2";
  second.creatureObj.def = 0; // the follow-up SHOULD mitigate against this instead
  first.hp = 10; // dies to the primary hit (forced to exactly 10 below)
  sb.G(`__savedCalcDmgDW = calculateDamage; __dwFollowupDmg = null; calculateDamage = function(actor, target, action, ctx, hitInfo) {
    const info = __savedCalcDmgDW(actor, target, action, ctx, hitInfo);
    if (actor && actor.kind === "player") {
      if (__dwFollowupDmg === null) { info.edmg = 10; __dwFollowupDmg = -1; }
      else __dwFollowupDmg = info.edmg;
    }
    return info;
  };`);
  try {
    // Fixed (not just forced-hit) so the +-2 base-roll variance doesn't
    // blur the crushed-vs-normal distinction: confirmed directly at this
    // same fixed value that the bug (stale def:500) produces 1, the real
    // fix (live def:0) produces 8 -- a threshold of 5 cleanly separates them.
    withFixedRandom(sb, 0.5, () => withForcedHit(sb, () => sb.G("playerAttack")(s)));
  } finally {
    sb.G("calculateDamage = __savedCalcDmgDW;");
  }
  const followupDmg = sb.G("__dwFollowupDmg");
  return { pass: first.alive === false && second.alive === true && followupDmg >= 5, followupDmg, firstAlive: first.alive, secondAlive: second.alive };
});

// ---- Press the Gap (active) ----
record("PRESS-THE-GAP-BONUS-ONLY-WITH-AN-ALLY-HIT-THIS-ROUND-01", "the registered when only passes once an ally has hit this same target this round", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnOnslaughtNode(sb, s, "press_the_gap", 2);
  s.combat.player.actionIdInFlight = "press_the_gap";
  const entry = sb.G("MODIFIERS")[Object.keys(sb.G("MODIFIERS")).find((k) => k.includes("press_the_gap"))];
  const creature = sb.G("getCombatCreature")(s);
  const withoutAlly = entry.when({ holder: s, creature });
  sb.G("activeEnemySlot")(s.combat).alliesHitCountThisRound = 1;
  const withAlly = entry.when({ holder: s, creature });
  const value = entry.value({ holder: s });
  return { pass: withoutAlly === false && withAlly === true && Math.abs(value - 0.5) < 1e-9, withoutAlly, withAlly, value };
});
record("PRESS-THE-GAP-DOES-NOT-COUNT-THE-PLAYERS-OWN-EARLIER-HIT-01", "actionIdInFlight gates the bonus to Press the Gap's own cast specifically, and alliesHitCountThisRound only ever tracks ally hits", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnOnslaughtNode(sb, s, "press_the_gap", 2);
  s.combat.player.actionIdInFlight = "basic_attack"; // the player's own prior hit this round, not Press the Gap
  const entry = sb.G("MODIFIERS")[Object.keys(sb.G("MODIFIERS")).find((k) => k.includes("press_the_gap"))];
  const creature = sb.G("getCombatCreature")(s);
  sb.G("activeEnemySlot")(s.combat).alliesHitCountThisRound = 1;
  return { pass: entry.when({ holder: s, creature }) === false };
});
record("ALLIES-HIT-COUNT-RESETS-EACH-ROUND-01", "resolveSpeedInitiative clears every enemy slot's alliesHitCountThisRound", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  sb.G("activeEnemySlot")(s.combat).alliesHitCountThisRound = 3;
  const creature = sb.G("getCombatCreature")(s);
  sb.G("resolveSpeedInitiative")(s, creature);
  return { pass: sb.G("activeEnemySlot")(s.combat).alliesHitCountThisRound === 0 };
});
// Bug fix (31 Dec 2026), Bug 12: usePlayerAction (resolver.js) was the
// ONLY place that ever wrote actionIdInFlight -- a REAL Press the Gap
// cast left it stamped "press_the_gap" with nothing to ever overwrite
// it again, since playerAttack (basic attack's own dedicated
// orchestrator) never touched this field at all, unlike every
// usePlayerAction-routed tree action. The two tests above only ever
// poke actionIdInFlight directly, never actually casting through the
// real dispatch, which is why this stale leak went undetected.
record("A-REAL-BASIC-ATTACK-OVERWRITES-A-STALE-PRESS-THE-GAP-ACTIONIDINFLIGHT-01", "after really casting Press the Gap, a real basic attack stamps its own actionIdInFlight instead of leaving the tree action's id in place", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnOnslaughtNode(sb, s, "press_the_gap", 2);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "press_the_gap"));
  const afterPressTheGap = s.combat.player.actionIdInFlight;
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  const afterBasicAttack = s.combat.player.actionIdInFlight;
  return { pass: afterPressTheGap === "press_the_gap" && afterBasicAttack === "basic_attack", afterPressTheGap, afterBasicAttack };
});
record("A-REAL-BASIC-ATTACK-NO-LONGER-QUALIFIES-FOR-PRESS-THE-GAPS-BONUS-AFTER-A-REAL-CAST-01", "with an ally having hit the target this round, a real basic attack cast after a real Press the Gap no longer picks up Press the Gap's own +50% bonus", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnOnslaughtNode(sb, s, "press_the_gap", 2);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "press_the_gap"));
  sb.G("activeEnemySlot")(s.combat).alliesHitCountThisRound = 1;
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  const entry = sb.G("MODIFIERS")[Object.keys(sb.G("MODIFIERS")).find((k) => k.includes("press_the_gap"))];
  const creature = sb.G("getCombatCreature")(s);
  return { pass: entry.when({ holder: s, creature }) === false, actionIdInFlight: s.combat.player.actionIdInFlight };
});

// ---- Storm of Steel (active, random spread) ----
record("STORM-OF-STEEL-SETS-4-ROUND-COOLDOWN-AND-HITS-4-TIMES-AT-RANK1-01", "a successful Storm of Steel lands exactly 4 hits at rank 1, every one independently rolled", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnOnslaughtNode(sb, s, "storm_of_steel", 1);
  const { count } = withPlayerHitCounter(sb, () => withForcedHit(sb, () => sb.G("useTreeAbility")(s, "storm_of_steel")));
  return { pass: s.combat.cooldowns.storm_of_steel === 4 && count === 4, cooldown: s.combat.cooldowns.storm_of_steel, count };
});
record("STORM-OF-STEEL-RANK2-HITS-5-TIMES-AND-CAN-REPEAT-A-LONE-TARGET-01", "rank 2 lands 5 hits, and in a 1-enemy fight every hit lands on that same enemy (repeats allowed, confirmed with Tyler)", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnOnslaughtNode(sb, s, "storm_of_steel", 2);
  const { count } = withPlayerHitCounter(sb, () => withForcedHit(sb, () => sb.G("useTreeAbility")(s, "storm_of_steel")));
  return { pass: count === 5, count };
});
record("STORM-OF-STEEL-SPREADS-ACROSS-A-PACK-01", "with extra enemies alive, Storm of Steel's hits land on more than just the active enemy", () => {
  // Real random target selection (resolveRandomSpreadAttack's own
  // Math.random() pick) left unseeded here would be genuinely flaky
  // -- "every hit happens to land on the active enemy" has real,
  // non-negligible odds. stoneback_beetle itself turns out to spawn
  // as a natural pack (startCombat's own swarm behavior), so the
  // exact living.length at call time isn't a number this test should
  // hardcode -- computed here instead, right before the ability
  // fires, so whatever the pack size actually is, fixedRandom always
  // resolves to a REAL non-active index deterministically (floor(fixedRandom * livingCount) === targetIdx),
  // proving the mechanism can and does reach a non-active target
  // without leaving this test's pass/fail up to chance.
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnOnslaughtNode(sb, s, "storm_of_steel", 1);
  addSecondEnemy(sb, s);
  for (const e of s.combat.enemies) e.hp = 100000; // pad every enemy (natural pack included) so none die early and skew the remaining pool
  const activeSlot = sb.G("activeEnemySlot")(s.combat);
  const livingCount = s.combat.enemies.length;
  const activeIdx = s.combat.enemies.indexOf(activeSlot);
  const targetIdx = activeIdx === 0 ? 1 : 0;
  const fixedRandom = targetIdx / livingCount + 0.001;
  const others = s.combat.enemies.filter((e) => e !== activeSlot);
  const beforeHps = others.map((e) => e.hp);
  withFixedRandom(sb, fixedRandom, () => withForcedHit(sb, () => sb.G("useTreeAbility")(s, "storm_of_steel")));
  const anyOtherHit = others.some((e, i) => e.hp < beforeHps[i]);
  return { pass: anyOtherHit, livingCount, activeIdx, targetIdx, afterHps: others.map((e) => e.hp) };
});

// ---- Battle Rhythm (passive, heals at full Pressing Advance stacks) ----
record("BATTLE-RHYTHM-HEALS-ONLY-AT-FULL-PRESSING-ADVANCE-STACKS-01", "the registered when only passes at exactly 5 stacks", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnOnslaughtNode(sb, s, "battle_rhythm", 2);
  const entry = sb.G("MODIFIERS")[Object.keys(sb.G("MODIFIERS")).find((k) => k.includes("battle_rhythm"))];
  s.combat.player.pressingAdvanceStacks = 4;
  const belowFull = entry.when({ holder: s });
  s.combat.player.pressingAdvanceStacks = 5;
  const atFull = entry.when({ holder: s });
  return { pass: belowFull === false && atFull === true, belowFull, atFull };
});
record("BATTLE-RHYTHM-HEALS-PER-HIT-AT-4-PERCENT-MAX-HP-RANK3-01", "the registered behavior heals 4% of max Health EACH time it's invoked -- onHitDealt's own dispatch point (rollPlayerDamageCoreForPipeline) already fires once per calculateDamage call, so a multi-hit active heals once per individual hit landed, not once per cast", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  learnOnslaughtNode(sb, s, "battle_rhythm", 3);
  s.health = 10;
  s.maxHealth = 1000;
  const entry = sb.G("MODIFIERS")[Object.keys(sb.G("MODIFIERS")).find((k) => k.includes("battle_rhythm"))];
  const behavior = sb.G("MODIFIER_BEHAVIORS").healOnEvent;
  const ctx = { holder: s, role: "player", edmg: 50 };
  behavior(ctx, entry);
  const afterOne = s.health;
  behavior(ctx, entry);
  const afterTwo = s.health;
  return { pass: afterOne === 50 && afterTwo === 90, afterOne, afterTwo };
});

// ---- Iron Nerve (passive) ----
record("IRON-NERVE-GRANTS-INTIMIDATED-AND-DISORIENTED-IMMUNITY-01", "learning Iron Nerve populates state.statusImmune with intimidated and disoriented", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  learnOnslaughtNode(sb, s, "iron_nerve", 1);
  return { pass: s.statusImmune.includes("intimidated") && s.statusImmune.includes("disoriented"), statusImmune: s.statusImmune };
});

// ---- Unending Onslaught (capstone, active + passive) ----
record("UNENDING-ONSLAUGHT-SETS-6-ROUND-COOLDOWN-AND-A-3-ROUND-WINDOW-01", "casting Unending Onslaught sets unendingOnslaughtTurnsLeft to 3 and its own cooldown to 6", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnOnslaughtNode(sb, s, "unending_onslaught", 1);
  sb.G("useTreeAbility")(s, "unending_onslaught");
  return { pass: s.combat.cooldowns.unending_onslaught === 6 && s.combat.player.unendingOnslaughtTurnsLeft === 3, cooldown: s.combat.cooldowns.unending_onslaught, turnsLeft: s.combat.player.unendingOnslaughtTurnsLeft };
});
record("UNENDING-ONSLAUGHT-DOUBLES-A-SINGLE-HIT-BASIC-ATTACK-01", "during the window, a plain basic attack (no offhand weapon) strikes twice", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  s.combat.player.unendingOnslaughtTurnsLeft = 3;
  const { count } = withPlayerHitCounter(sb, () => withForcedHit(sb, () => sb.G("playerAttack")(s)));
  return { pass: count === 2, count };
});
record("UNENDING-ONSLAUGHT-DOES-NOT-STACK-WITH-TWIN-STRIKES-OWN-DOUBLE-HIT-01", "confirmed with Tyler: during the window, Twin Strike stays at exactly 2 hits, not 4", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnOnslaughtNode(sb, s, "twin_strike", 1);
  s.combat.player.unendingOnslaughtTurnsLeft = 3;
  const { count } = withPlayerHitCounter(sb, () => withForcedHit(sb, () => sb.G("useTreeAbility")(s, "twin_strike")));
  return { pass: count === 2, count };
});
record("UNENDING-ONSLAUGHT-DOES-NOT-STACK-WITH-DUAL-WIELD-TRAININGS-OWN-FOLLOWUP-01", "a basic attack with an offhand weapon and Dual-Wield Training learned stays at 2 hits during the window, not 3", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipOffhandWeapon(sb, s);
  learnOnslaughtNode(sb, s, "dual_wield_training", 1);
  s.combat.player.unendingOnslaughtTurnsLeft = 3;
  const { count } = withPlayerHitCounter(sb, () => withForcedHit(sb, () => sb.G("playerAttack")(s)));
  return { pass: count === 2, count };
});
record("PAIRED-STEEL-GRANTS-HALF-OR-3Q-OF-OFFHAND-ATK-BONUS-WHILE-DUAL-WIELDING-01", "the registered statHook(atk) entry adds 50%/75% of the offhand weapon's own Attack bonus, only while dual-wielding", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  const entry = sb.G("MODIFIERS")[Object.keys(sb.G("MODIFIERS")).find((k) => k.includes("unending_onslaught"))];
  const withoutWeapon = entry.value({ holder: s });
  equipOffhandWeapon(sb, s, "a short sword"); // bonuses.atk: 1
  s.learnedNodes.unending_onslaught = 1;
  const rank1 = entry.value({ holder: s });
  s.learnedNodes.unending_onslaught = 2;
  const rank2 = entry.value({ holder: s });
  return { pass: withoutWeapon === 0 && Math.abs(rank1 - 0.5) < 1e-9 && Math.abs(rank2 - 0.75) < 1e-9, withoutWeapon, rank1, rank2 };
});
// Bug fix (31 Dec 2026), Bug 6: the test above calls the registry
// entry's own value(ctx) directly, which is correct math either way --
// it never exercised whether calculateStatBonus (modifiers.js) actually
// PICKS UP this entry. calculateStatBonus only collects entries that
// declare statBonus: true, which Paired Steel's entry never did --
// silently excluded from every real stat.atk read, contributing
// nothing regardless of gear/rank. Verified here through
// calculateStatBonus itself, the same function computeEffectivePlayerAtk
// (combat.js) calls for its own flatStacks term.
record("PAIRED-STEEL-IS-ACTUALLY-PICKED-UP-BY-CALCULATESTATBONUS-NOT-JUST-COMPUTED-IN-ISOLATION-01", "calculateStatBonus(\"atk\") includes Paired Steel's own contribution once learned and dual-wielding", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  const calculateStatBonus = sb.G("calculateStatBonus");
  const before = calculateStatBonus(s, "player", "atk", { holder: s, role: "player" });
  equipOffhandWeapon(sb, s, "a short sword"); // bonuses.atk: 1
  learnOnslaughtNode(sb, s, "unending_onslaught", 1);
  const afterRank1 = calculateStatBonus(s, "player", "atk", { holder: s, role: "player" });
  learnOnslaughtNode(sb, s, "unending_onslaught", 2);
  const afterRank2 = calculateStatBonus(s, "player", "atk", { holder: s, role: "player" });
  return { pass: afterRank1 - before === 0.5 && afterRank2 - before === 0.75, before, afterRank1, afterRank2 };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
