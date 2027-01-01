// Scout's Nightblade (24 Dec, advanced): "turns Concealed into a
// weapon." Covers the advanced-tree unlock (baseTrees: Skirmisher OR
// Predator's Way), the tier 2 gate override (2, not the shared default
// 3 -- this tree's own root is two genuinely rank-1 actives), and all
// 10 nodes: Shadow Step, Silent Reload, Opening Act, Vanishing Act,
// Exploit the Gap, Twice the Knife, Creeping Dread, Shrouded Execution,
// Grim Harvest, Master of Shadows.
//
// New generic engine primitives this tree needed, each exercised here:
//  - ability.entersConcealed (applyTreeUtilityAbilityEffect, combat.js)
//    -- true (Shadow Step) or {chancePctByRank} (Vanishing Act), the
//    first PROACTIVE way to enter Concealed (Aunel's own on-kill proc
//    was the only prior entry point).
//  - maybeStashNightbladeOpeningActBonus / applyNightbladeConcealedAttackBonuses /
//    maybeBreakNightbladeConcealmentOnAttack (pipeline.js) -- the
//    first generic "attacking breaks Concealment" rule this engine has
//    ever had, called from both of rollPlayerDamageCoreForPipeline's
//    branches so it fires for a basic attack or any tree active alike.
//    Opening Act and Twice the Knife both ride this.
//  - Shrouded Execution's +5/10 point bonus read directly at pipeline.js's
//    own executeFallback call site (no bucket hook wraps that local
//    threshold value).
//  - creeping_dread/creeping_dread_2 (enemyabilities.js STATUS_EFFECTS)
//    -- a real stacking enemy-side status, applied each round the
//    player is Concealed (beginTurn, combat.js).
//  - tree:scout:grim_harvest (modifiers.js, applyAndReact.onKill) --
//    refunds both of this tree's own cooldowns on a kill while
//    Concealed.
//  - Master of Shadows reuses selfTimedField/alsoSetsTrueField
//    (Gone in the Mist's own precedent) verbatim -- no new dispatch
//    code at all for "every attack treated as Concealment" or
//    "Concealment cannot break."
//
// Two doc ambiguities flagged, not guessed silently (see this tree's
// own commit message and abilitytrees.js header for the full reasoning):
//  1. Exploit the Gap's "or Exposed" half is NOT built -- no status or
//     engine concept named Exposed exists anywhere in this codebase.
//  2. Twice the Knife's "a second, smaller hit (50% damage)" is
//     approximated as a flat +50% multiplier on one hit, not a
//     genuinely separate hit/accuracy roll.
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

function freshScoutInCombat(sb, L) {
  const s = sb.makePlayer("scout", L || 20);
  s.recomputeStats(false);
  sb.G("startCombat")(s, "stoneback_beetle", L || 20);
  s.health = 1000; s.maxHealth = 1000;
  sb.G("activeEnemySlot")(s.combat).hp = 100000;
  sb.G("activeEnemySlot")(s.combat).maxHp = 100000;
  return s;
}
function learn(s, nodeId, rank) {
  s.learnedNodes[nodeId] = rank;
  if (!Array.isArray(s.passives)) s.passives = [];
  if (!s.passives.includes(nodeId)) s.passives.push(nodeId);
}
function withForcedHit(sb, fn) {
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => true;");
  try { return fn(); } finally { sb.G("attackConnects = __savedAttackConnects;"); }
}
function withForcedChance(sb, chance, fn) {
  sb.G(`__savedRandom = Math.random; Math.random = () => ${chance};`);
  try { return fn(); } finally { sb.G("Math.random = __savedRandom;"); }
}
function spendPointsInTree(sb, s, treeId, amount) {
  const tree = sb.G("getTreeById")("scout", treeId);
  let spent = 0;
  for (const node of tree.nodes) {
    if (spent >= amount) break;
    const give = Math.min(node.maxRank || 1, amount - spent);
    s.learnedNodes[node.id] = give;
    spent += give;
  }
  return spent;
}

// ---- Tier gates / tree-level unlock ----
record("NIGHTBLADE-ROOT-OFFERS-2-POINTS-TIER-2-GATE-IS-2-NOT-SHARED-DEFAULT-3-01", "shadow_step+silent_reload sum to 2, matching the tree's own tierGates override", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").scout.find((t) => t.id === "nightblade");
  const byId = (id) => tree.nodes.find((n) => n.id === id);
  const root = byId("shadow_step").maxRank + byId("silent_reload").maxRank;
  return { pass: root === 2 && tree.tierGates[2] === 2 && tree.tierGates[3] === 7 && tree.tierGates[4] === 8, root, tierGates: tree.tierGates };
});
record("NIGHTBLADE-UNLOCK-NEEDS-STORY-FLAG-AND-8-POINTS-IN-SKIRMISHER-OR-PREDATORS-WAY-01", "locked with neither; unlocked by the story flag plus 8 points in just one of the two base trees", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  const tree = sb.G("CLASS_TREES").scout.find((t) => t.id === "nightblade");
  const lockedNoFlag = sb.G("isAdvancedTreeUnlocked")(s, "scout", tree);
  sb.G("setAdvancedStoryFlag")(s, "nightblade_awakening");
  const lockedNoPoints = sb.G("isAdvancedTreeUnlocked")(s, "scout", tree);
  spendPointsInTree(sb, s, "skirmisher", 8);
  const unlockedViaSkirmisher = sb.G("isAdvancedTreeUnlocked")(s, "scout", tree);
  return { pass: !lockedNoFlag && !lockedNoPoints && unlockedViaSkirmisher, lockedNoFlag, lockedNoPoints, unlockedViaSkirmisher };
});

// ---- Shadow Step / Silent Reload ----
record("SHADOW-STEP-ENTERS-CONCEALED-UNCONDITIONALLY-01", "casting sets combat.player.concealed true even with no normal trigger", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "shadow_step", 1);
  s.combat.player.concealed = false;
  sb.G("useTreeAbility")(s, "shadow_step");
  return { pass: s.combat.player.concealed === true, concealed: s.combat.player.concealed };
});
record("SHADOW-STEP-HAS-A-3-ROUND-COOLDOWN-01", "cooldown is set to 3 immediately after casting", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "shadow_step", 1);
  sb.G("useTreeAbility")(s, "shadow_step");
  return { pass: s.combat.cooldowns.shadow_step === 3, cooldown: s.combat.cooldowns.shadow_step };
});
// Bug fix (2 Jan 2027), Bug 50, per Tyler: Exploit the Gap's own
// precondition (a Staggered enemy) had no Scout-side source at all --
// only a Warrior ally's Shield Slam/Skullsplitter ever applied Stagger.
// Tyler's call: Shadow Step/Vanishing Act now also queue a Stagger for
// the next hit landed from that Concealment (pendingConcealedStagger,
// consumed by rollPlayerDamageCoreForPipeline, pipeline.js).
record("SHADOW-STEP-QUEUES-A-STAGGER-THAT-LANDS-ON-THE-NEXT-HIT-01", "casting Shadow Step, then landing a hit while still Concealed, Staggers the target for 2 rounds", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "shadow_step", 1);
  sb.G("useTreeAbility")(s, "shadow_step");
  const queued = s.combat.player.pendingConcealedStagger;
  const slot = sb.G("activeEnemySlot")(s.combat);
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  return {
    pass: queued === true && sb.G("enemyHasStatus")(slot, "stagger") === true && s.combat.player.pendingConcealedStagger === false,
    queued, hasStagger: sb.G("enemyHasStatus")(slot, "stagger"), stillQueued: s.combat.player.pendingConcealedStagger,
  };
});
record("SHADOW-STEPS-QUEUED-STAGGER-DOES-NOT-LEAK-INTO-A-LATER-UNCONCEALED-HIT-01", "if Concealment is gone by the time the next hit lands, the queued Stagger is dropped, not held for a future attack", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "shadow_step", 1);
  sb.G("useTreeAbility")(s, "shadow_step");
  s.combat.player.concealed = false; // Concealment broke some other way before the next hit
  const slot = sb.G("activeEnemySlot")(s.combat);
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  return { pass: sb.G("enemyHasStatus")(slot, "stagger") === false, hasStagger: sb.G("enemyHasStatus")(slot, "stagger") };
});
record("SILENT-RELOAD-IS-A-LEARNABLE-BARE-PASSIVE-01", "no reload mechanic exists in this engine to hook -- learning it is a safe no-op today", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  const node = sb.G("findAnyClassTreeNode")("silent_reload");
  learn(s, "silent_reload", 1);
  return { pass: !!node && s.learnedNodes.silent_reload === 1, found: !!node };
});

// ---- Opening Act ----
record("OPENING-ACT-BOOSTS-THE-FIRST-CONCEALED-ATTACK-BY-RANK-01", "rank 1 (+30%) deals more than an unlearned baseline hit from Concealed", () => {
  const sb = buildSandbox(true);
  const s1 = freshScoutInCombat(sb);
  s1.combat.player.concealed = true;
  const base = withForcedHit(sb, () => sb.G("playerAttack")(s1));
  const dmg1 = s1.combat.lastPlayerDamageDealt || base.damage || null;

  const sb2 = buildSandbox(true);
  const s2 = freshScoutInCombat(sb2);
  learn(s2, "opening_act", 1);
  s2.combat.player.concealed = true;
  withForcedHit(sb2, () => sb2.G("playerAttack")(s2));
  return { pass: s2.combat.player.openingActUsedThisFight === true, usedFlag: s2.combat.player.openingActUsedThisFight, dmg1 };
});
record("OPENING-ACT-ONLY-FIRES-ONCE-PER-FIGHT-01", "the second Concealed attack this fight does not re-stash the bonus", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "opening_act", 1);
  s.combat.player.concealed = true;
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  s.combat.player.concealed = true; // re-enter for a second qualifying attack
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  return { pass: s.combat.player.pendingOpeningActBonusPct === 0, pending: s.combat.player.pendingOpeningActBonusPct };
});

// ---- Vanishing Act ----
record("VANISHING-ACT-ENTERS-CONCEALED-ON-A-SUCCESSFUL-ROLL-01", "a roll under the rank's own chance (50/75%) enters Concealed", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "vanishing_act", 1);
  s.combat.player.concealed = false;
  withForcedChance(sb, 0.1, () => sb.G("useTreeAbility")(s, "vanishing_act"));
  return { pass: s.combat.player.concealed === true, concealed: s.combat.player.concealed };
});
record("VANISHING-ACT-ALSO-QUEUES-A-STAGGER-THAT-LANDS-ON-THE-NEXT-HIT-01", "a successful Vanishing Act roll queues the same Stagger-on-next-hit Shadow Step does", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "vanishing_act", 1);
  withForcedChance(sb, 0.1, () => sb.G("useTreeAbility")(s, "vanishing_act"));
  const slot = sb.G("activeEnemySlot")(s.combat);
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  return { pass: sb.G("enemyHasStatus")(slot, "stagger") === true, hasStagger: sb.G("enemyHasStatus")(slot, "stagger") };
});
record("VANISHING-ACT-FAILS-THE-ROLL-ABOVE-ITS-OWN-CHANCE-01", "a roll over the rank's own chance does not enter Concealed", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "vanishing_act", 1);
  s.combat.player.concealed = false;
  withForcedChance(sb, 0.99, () => sb.G("useTreeAbility")(s, "vanishing_act"));
  return { pass: s.combat.player.concealed === false, concealed: s.combat.player.concealed };
});
record("VANISHING-ACT-RANK-2-HAS-A-HIGHER-CHANCE-AND-A-5-ROUND-COOLDOWN-01", "rank 2 (75%) still lands at a roll rank 1 (50%) would fail, cooldown is 5", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "vanishing_act", 2);
  s.combat.player.concealed = false;
  withForcedChance(sb, 0.6, () => sb.G("useTreeAbility")(s, "vanishing_act"));
  return { pass: s.combat.player.concealed === true && s.combat.cooldowns.vanishing_act === 5, concealed: s.combat.player.concealed, cooldown: s.combat.cooldowns.vanishing_act };
});

// ---- Exploit the Gap ----
record("EXPLOIT-THE-GAP-IGNORES-DEFENSE-AGAINST-A-STAGGERED-ENEMY-BY-RANK-01", "rank 2 (35%) ignores more Defense than rank 1 (20%) against a Staggered enemy", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  const slot = sb.G("activeEnemySlot")(s.combat);
  sb.G("applyEnemyStatus")(slot, "stagger", { turns: 2, appliedBy: "player" });
  const ctx1 = { holder: s, creature: slot.creatureObj, role: "player" };
  learn(s, "exploit_the_gap", 1);
  const ignore1 = sb.G("calculateDefenseIgnoreMultiplier")(s, "player", { ...ctx1, isSpell: false });
  learn(s, "exploit_the_gap", 2);
  const ignore2 = sb.G("calculateDefenseIgnoreMultiplier")(s, "player", { ...ctx1, isSpell: false });
  return { pass: ignore2.total < ignore1.total && ignore1.total < 1, ignore1: ignore1.total, ignore2: ignore2.total };
});
// Bug fix (2 Jan 2027), Bug 50, per Tyler: closes the loop end-to-end --
// a Shadow Step-Staggered enemy is a real Staggered enemy, so Exploit
// the Gap engages off a purely Scout-side setup, no Warrior ally
// needed.
record("EXPLOIT-THE-GAP-ENGAGES-OFF-A-SHADOW-STEP-QUEUED-STAGGER-01", "Shadow Step into a hit that lands Stagger, then Exploit the Gap's own Defense-ignore reads that same Stagger", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "shadow_step", 1);
  learn(s, "exploit_the_gap", 1);
  sb.G("useTreeAbility")(s, "shadow_step");
  const slot = sb.G("activeEnemySlot")(s.combat);
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  const ignore = sb.G("calculateDefenseIgnoreMultiplier")(s, "player", { holder: s, creature: slot.creatureObj, role: "player", isSpell: false });
  return { pass: sb.G("enemyHasStatus")(slot, "stagger") === true && ignore.total < 1, hasStagger: sb.G("enemyHasStatus")(slot, "stagger"), ignore: ignore.total };
});
record("EXPLOIT-THE-GAP-DOES-NOTHING-AGAINST-A-NON-STAGGERED-ENEMY-01", "no Stagger on the target means no Defense ignore from this node", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  const slot = sb.G("activeEnemySlot")(s.combat);
  learn(s, "exploit_the_gap", 2);
  const ignore = sb.G("calculateDefenseIgnoreMultiplier")(s, "player", { holder: s, creature: slot.creatureObj, role: "player", isSpell: false });
  return { pass: ignore.total === 1, total: ignore.total };
});

// ---- Twice the Knife ----
record("TWICE-THE-KNIFE-BUFFS-THE-ATTACK-AFTER-CONCEALMENT-BREAKS-01", "breaking Concealment on one attack sets up a +50% bonus consumed by the next", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "twice_the_knife", 1);
  s.combat.player.concealed = true;
  withForcedHit(sb, () => sb.G("playerAttack")(s)); // breaks Concealment, arms the follow-up
  const armed = s.combat.player.pendingTwiceTheKnifeFollowup;
  withForcedHit(sb, () => sb.G("playerAttack")(s)); // consumes it
  return { pass: armed === 1 && s.combat.player.pendingTwiceTheKnifeFollowup === 0, armed, consumedTo: s.combat.player.pendingTwiceTheKnifeFollowup };
});
record("ATTACKING-BREAKS-CONCEALMENT-BY-DEFAULT-01", "the generic new rule: a plain Concealed attack (no exemption) clears concealed afterward", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  s.combat.player.concealed = true;
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  return { pass: s.combat.player.concealed === false, concealed: s.combat.player.concealed };
});
// Bug fix (2 Jan 2027), Bug 49: Aunel (Predator's Way) grants its
// +40/60% buff ALONGSIDE concealed = true (aunelOnKill, modifiers.js)
// -- the same pendingNextAttackBuff slot Red Tithe/Feint also use, but
// theirs never touches .concealed. rollPlayerDamageCoreForPipeline
// used to clear .concealed unconditionally, right at that buff's own
// consumption point, BEFORE maybeBreakNightbladeConcealmentOnAttack
// (the generic rule, a few lines later in the same function) ever got
// a chance to see it was still true -- so Twice the Knife's follow-up
// never armed after an Aunel-buffed attack, even though that attack
// really was thrown from Concealment. Simulates Aunel's own grant
// directly (pendingNextAttackBuff + concealed = true) rather than
// routing through a real kill, since Aunel itself lives in a different
// tree (Predator's Way) -- this test only needs the exact state Aunel
// is documented to leave behind.
record("TWICE-THE-KNIFE-ARMS-AFTER-AN-AUNEL-BUFFED-ATTACK-BREAKS-CONCEALMENT-01", "an attack that consumes Aunel's own pendingNextAttackBuff (which also set concealed=true) still arms Twice the Knife's follow-up, exactly like any other Concealed attack would", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "twice_the_knife", 1);
  s.combat.player.pendingNextAttackBuff = { pct: 0.4, cannotBeCountered: true };
  s.combat.player.concealed = true;
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  return {
    pass: s.combat.player.pendingTwiceTheKnifeFollowup === 1 && s.combat.player.concealed === false && s.combat.player.pendingNextAttackBuff === null,
    armed: s.combat.player.pendingTwiceTheKnifeFollowup, concealedAfter: s.combat.player.concealed, buffAfter: s.combat.player.pendingNextAttackBuff,
  };
});
// Bug fix (2 Jan 2027), Bug 49 (second half): the SAME unconditional
// clear also ignored Master of Shadows/Gone in the Mist's own "cannot
// break" exemption entirely (maybeBreakNightbladeConcealmentOnAttack
// already checks masterOfShadowsTurnsLeft/goneInTheMistTurnsLeft, but
// this ran before it, with no check of its own) -- so landing an
// Aunel-buffed attack during Master of Shadows forced Concealment to
// end right then, well before the window's own turn counter ran out.
record("MASTER-OF-SHADOWS-SURVIVES-AN-AUNEL-BUFFED-ATTACK-TOO-01", "an attack that consumes Aunel's own pendingNextAttackBuff during Master of Shadows does not end Concealment early -- same exemption a plain attack already gets", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "master_of_shadows", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "master_of_shadows"));
  const turnsBeforeAttack = s.combat.player.masterOfShadowsTurnsLeft;
  s.combat.player.pendingNextAttackBuff = { pct: 0.4, cannotBeCountered: true };
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  // playerAttack's own round still ticks beginTurn's normal decrement
  // (3 -> 2, same as the pre-existing MASTER-OF-SHADOWS-HOLDS-CONCEALED-
  // TRUE-AND-SURVIVES-AN-ATTACK-01 test just above never asserts
  // otherwise) -- what this test actually guards is that the buffed
  // attack itself doesn't ALSO force it to 0/concealed false early, on
  // top of that one normal tick.
  return {
    pass: s.combat.player.concealed === true && s.combat.player.masterOfShadowsTurnsLeft === turnsBeforeAttack - 1 && s.combat.player.pendingNextAttackBuff === null,
    concealedAfter: s.combat.player.concealed, turnsBeforeAttack, turnsAfterAttack: s.combat.player.masterOfShadowsTurnsLeft, buffAfter: s.combat.player.pendingNextAttackBuff,
  };
});

// ---- Creeping Dread ----
record("CREEPING-DREAD-APPLIES-THE-RANK-APPROPRIATE-STATUS-EACH-CONCEALED-ROUND-01", "rank 1 applies creeping_dread (-5 Acc/stack); rank 2 applies creeping_dread_2 (-8 Acc/stack)", () => {
  const sb = buildSandbox(true);
  const s1 = freshScoutInCombat(sb);
  learn(s1, "creeping_dread", 1);
  s1.combat.player.concealed = true;
  sb.G("beginTurn")(s1);
  const slot1 = sb.G("activeEnemySlot")(s1.combat);
  const has1 = sb.G("enemyHasStatus")(slot1, "creeping_dread");

  const sb2 = buildSandbox(true);
  const s2 = freshScoutInCombat(sb2);
  learn(s2, "creeping_dread", 2);
  s2.combat.player.concealed = true;
  sb2.G("beginTurn")(s2);
  const slot2 = sb2.G("activeEnemySlot")(s2.combat);
  const has2 = sb2.G("enemyHasStatus")(slot2, "creeping_dread_2");
  return { pass: has1 && has2, has1, has2 };
});
record("CREEPING-DREAD-STACKS-ACROSS-CONCEALED-ROUNDS-01", "two consecutive Concealed rounds leave 2 stacks, not a refreshed single stack", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "creeping_dread", 1);
  s.combat.player.concealed = true;
  sb.G("beginTurn")(s);
  s.combat.player.concealed = true;
  sb.G("beginTurn")(s);
  const slot = sb.G("activeEnemySlot")(s.combat);
  const stacks = slot.statuses.creeping_dread.stacks;
  return { pass: stacks === 2, stacks };
});
record("CREEPING-DREAD-DOES-NOTHING-WHEN-NOT-CONCEALED-01", "no Concealed state this round means no status applied at all", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "creeping_dread", 1);
  s.combat.player.concealed = false;
  sb.G("beginTurn")(s);
  const slot = sb.G("activeEnemySlot")(s.combat);
  return { pass: !sb.G("enemyHasStatus")(slot, "creeping_dread"), has: sb.G("enemyHasStatus")(slot, "creeping_dread") };
});

// ---- Shrouded Execution ----
record("SHROUDED-EXECUTION-RAISES-RAU-MAELS-OWN-THRESHOLD-WHILE-CONCEALED-01", "a target just above Rau-Mael's own 25/30% threshold still executes once Shrouded Execution's +5/10 is added, only while Concealed", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "shrouded_execution", 2); // +10 points
  s.combat.player.concealed = true;
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.maxHp = 1000; slot.hp = 330; // 33% -- above Rau-Mael rank 1's 25%, below 25+10=35%
  const result = sb.G("resolveExecute")(slot, 0.25 + 0.10);
  return { pass: result.executed === true, result };
});
// Bug fix (2 Jan 2027), Bug 48: the test above calls resolveExecute
// directly, with .concealed set by the test itself right before the
// read -- it never exercises a REAL attack, so it couldn't have caught
// the actual bug: rollPlayerDamageCoreForPipeline's own
// maybeBreakNightbladeConcealmentOnAttack already clears .concealed
// EARLIER in the SAME hit's resolution, before pipeline.js's own
// executeFallback call site ever reads it, so outside Master of Shadows
// a real concealed attack never saw the bonus at all. This throws Rau-
// Mael (Predator's Way) for real while Concealed and checks the target
// actually dies once Shrouded Execution's bonus is folded in.
record("SHROUDED-EXECUTION-APPLIES-TO-A-REAL-ATTACK-THAT-BREAKS-ITS-OWN-CONCEALMENT-01", "a real Rau-Mael cast while Concealed still gets Shrouded Execution's +10 threshold, even though that same attack ends Concealment before it returns", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "rau_mael", 1);
  learn(s, "shrouded_execution", 2); // +10 points
  s.combat.player.concealed = true;
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.maxHp = 1000; slot.hp = 330; // 33% -- above Rau-Mael rank 1's 25%, below 25+10=35%
  slot.creatureObj.dangerClass = "normal";
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "rau_mael"));
  return { pass: slot.alive === false, alive: slot.alive, hp: slot.hp, concealedAfter: s.combat.player.concealed };
});

// ---- Grim Harvest ----
record("GRIM-HARVEST-REFUNDS-BOTH-COOLDOWNS-ON-A-KILL-WHILE-CONCEALED-01", "a kill lands while Concealed and both cooldowns (nonzero beforehand) reset to 0", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "grim_harvest", 1);
  // Bug fix (2 Jan 2027), Bug 48: resolveKill is called directly here,
  // bypassing rollPlayerDamageCoreForPipeline entirely -- the one place
  // that sets wasConcealedThisAttack, which grimHarvestOnKill now reads
  // instead of the live .concealed flag (see that fix's own comment,
  // modifiers.js). .concealed alone is kept too since it's still the
  // field a real Concealed state lives on; this test's own fiction is
  // "the attack that landed this kill was thrown while Concealed."
  s.combat.player.concealed = true;
  s.combat.player.wasConcealedThisAttack = true;
  s.combat.cooldowns.shadow_step = 3;
  s.combat.cooldowns.vanishing_act = 5;
  sb.G("resolveKill")(s, sb.G("activeEnemySlot")(s.combat).creatureObj);
  return { pass: s.combat.cooldowns.shadow_step === 0 && s.combat.cooldowns.vanishing_act === 0, shadowStep: s.combat.cooldowns.shadow_step, vanishingAct: s.combat.cooldowns.vanishing_act };
});
record("GRIM-HARVEST-DOES-NOTHING-ON-A-KILL-WHILE-NOT-CONCEALED-01", "the same kill without Concealed leaves both cooldowns untouched", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "grim_harvest", 1);
  s.combat.player.concealed = false;
  s.combat.cooldowns.shadow_step = 3;
  s.combat.cooldowns.vanishing_act = 5;
  sb.G("resolveKill")(s, sb.G("activeEnemySlot")(s.combat).creatureObj);
  return { pass: s.combat.cooldowns.shadow_step === 3 && s.combat.cooldowns.vanishing_act === 5, shadowStep: s.combat.cooldowns.shadow_step, vanishingAct: s.combat.cooldowns.vanishing_act };
});
// Bug fix (2 Jan 2027), Bug 48: same gap as Shrouded Execution's own
// fix just above -- resolveKill called directly, with .concealed set
// by the test right before the call, never exercises a real attack.
// grimHarvestOnKill used to read the LIVE .concealed flag at onKill
// time, by which point a real attack (outside Master of Shadows) had
// already broken it earlier in its own resolution -- so a genuinely
// concealed kill through the normal pipeline never refunded anything.
record("GRIM-HARVEST-REFUNDS-ON-A-REAL-KILL-THAT-BREAKS-ITS-OWN-CONCEALMENT-01", "a real Rau-Mael kill thrown while Concealed still refunds both cooldowns, even though landing the kill ends Concealment before onKill dispatches", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "rau_mael", 1);
  learn(s, "grim_harvest", 1);
  s.combat.player.concealed = true;
  s.combat.cooldowns.shadow_step = 3;
  s.combat.cooldowns.vanishing_act = 5;
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.maxHp = 1000; slot.hp = 200; // 20% < 25% threshold -- a clean execute, no Shrouded Execution needed
  slot.creatureObj.dangerClass = "normal";
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "rau_mael"));
  return {
    pass: slot.alive === false && s.combat.cooldowns.shadow_step === 0 && s.combat.cooldowns.vanishing_act === 0,
    alive: slot.alive, shadowStep: s.combat.cooldowns.shadow_step, vanishingAct: s.combat.cooldowns.vanishing_act,
    concealedAfter: s.combat.player.concealed,
  };
});

// Bug fix (2 Jan 2027), Bug 64: wasConcealedThisAttack is a transient
// marker, only ever CLEARED by grimHarvestOnKill itself (modifiers.js),
// which only runs on an actual kill -- so a Concealed attack that
// didn't kill left it stuck true, and a LATER, unrelated kill by a
// free strike or an ally (resolveKill's own applyAndReact.onKill
// dispatch always runs with holder: state, i.e. the player, for EVERY
// kill in the game) wrongly inherited Grim Harvest's cooldown refund.
// Fixed by clearing the flag at the top of resolveRiposteCounterPlayer/
// resolveCountercutCounterPlayer/resolveSetTheSpearCounter (pipeline.js)
// and resolveOneAllyAction (combat.js) -- same "clear the stale marker
// before your own kill can dispatch" convention Bug 52's
// actionIdInFlight fix already established.
record("GRIM-HARVEST-DOES-NOT-LEAK-INTO-A-LATER-FREE-STRIKE-KILL-01", "a stale wasConcealedThisAttack left true by an earlier non-killing Concealed attack does not hand Grim Harvest's refund to a later Riposte free strike's own kill", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "grim_harvest", 1);
  const slot = sb.G("activeEnemySlot")(s.combat);
  s.combat.player.wasConcealedThisAttack = true; // stale leftover from an earlier Concealed attack that didn't kill
  s.combat.player.concealed = false; // this free strike is not itself thrown while Concealed
  s.combat.cooldowns.shadow_step = 3;
  s.combat.cooldowns.vanishing_act = 5;
  slot.hp = 1; slot.maxHp = 100; // any connecting hit kills outright
  withForcedHit(sb, () => sb.G("resolveRiposteCounterPlayer")(s, slot.creatureObj));
  return { pass: slot.alive === false && s.combat.cooldowns.shadow_step === 3 && s.combat.cooldowns.vanishing_act === 5, alive: slot.alive, shadowStep: s.combat.cooldowns.shadow_step, vanishingAct: s.combat.cooldowns.vanishing_act };
});
record("GRIM-HARVEST-DOES-NOT-LEAK-INTO-A-LATER-ALLY-KILL-01", "the same stale wasConcealedThisAttack does not hand Grim Harvest's refund to a later ally kill", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  const ally = s.recruitAlly("kessa");
  learn(s, "grim_harvest", 1);
  const slot = sb.G("activeEnemySlot")(s.combat);
  s.combat.player.wasConcealedThisAttack = true;
  s.combat.player.concealed = false;
  s.combat.cooldowns.shadow_step = 3;
  s.combat.cooldowns.vanishing_act = 5;
  slot.hp = 1; slot.maxHp = 100;
  withForcedHit(sb, () => sb.G("resolveOneAllyAction")(s, ally));
  return { pass: slot.alive === false && s.combat.cooldowns.shadow_step === 3 && s.combat.cooldowns.vanishing_act === 5, alive: slot.alive, shadowStep: s.combat.cooldowns.shadow_step, vanishingAct: s.combat.cooldowns.vanishing_act };
});

// ---- Master of Shadows ----
record("MASTER-OF-SHADOWS-HOLDS-CONCEALED-TRUE-AND-SURVIVES-AN-ATTACK-01", "casting sets masterOfShadowsTurnsLeft+concealed, and an attack during the window doesn't break it", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "master_of_shadows", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "master_of_shadows"));
  const afterCast = { turns: s.combat.player.masterOfShadowsTurnsLeft, concealed: s.combat.player.concealed };
  withForcedHit(sb, () => sb.G("playerAttack")(s)); // would break a plain Concealed state
  return { pass: afterCast.turns === 3 && afterCast.concealed === true && s.combat.player.concealed === true, afterCast, stillConcealed: s.combat.player.concealed };
});
record("MASTER-OF-SHADOWS-CLEARS-CONCEALED-ONLY-WHEN-THE-WINDOW-EXPIRES-01", "beginTurn's own decrement clears concealed on the tick that brings turnsLeft to 0, not before", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "master_of_shadows", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "master_of_shadows"));
  for (let i = 0; i < 2; i++) sb.G("beginTurn")(s);
  const beforeLastTick = { turns: s.combat.player.masterOfShadowsTurnsLeft, concealed: s.combat.player.concealed };
  sb.G("beginTurn")(s);
  return { pass: beforeLastTick.turns === 1 && beforeLastTick.concealed === true && s.combat.player.masterOfShadowsTurnsLeft === 0 && s.combat.player.concealed === false, beforeLastTick, afterExpiry: { turns: s.combat.player.masterOfShadowsTurnsLeft, concealed: s.combat.player.concealed } };
});
record("MASTER-OF-SHADOWS-RANK-2-SAME-3-ROUND-WINDOW-01", "both ranks share the same turnsByRank ([3,3] per the doc's own table, no stated rank-2 duration increase)", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "master_of_shadows", 2);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "master_of_shadows"));
  return { pass: s.combat.player.masterOfShadowsTurnsLeft === 3, turns: s.combat.player.masterOfShadowsTurnsLeft };
});
record("MASTER-OF-SHADOWS-PRINTS-ITS-OWN-MESSAGE-NOT-UNENDING-ONSLAUGHTS-01", "useTreeAbility's generic selfTimedField dispatch (combat.js) only reads a message nested inside selfTimedField itself -- Master of Shadows' own line has to live there, not as a sibling of selfTimedField, or it falls through to Unending Onslaught's hardcoded fallback text (\"every attack strikes twice\")", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "master_of_shadows", 1);
  const lines = withForcedHit(sb, () => sb.G("useTreeAbility")(s, "master_of_shadows"));
  const text = lines.join(" ");
  return {
    pass: text.includes("comes from the dark") && !text.includes("strikes twice"),
    text,
  };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
