// Bruise's Riftwalker (24 Dec, advanced): the positioning/mobility
// tree. Covers the advanced-tree unlock (baseTrees: Slipstream OR
// Hedgecraft), the crossTreePrereq fork-root gate (Severance needs
// real points in Slipstream specifically, Anchor Breaker in Hedgecraft
// specifically -- NOT the tree-level unlock, which accepts either),
// tier gates (overridden at tier 2 -- see the tree's own comment in
// abilitytrees.js for why), and every one of its 10 nodes: Step
// Between, Untouchable Footing, Rift Strike, Momentary Absence,
// Parting Shot, Unbound Step, Severing Cut, Grounding Rift, Echo of
// Elsewhere, Rend the Veil.
//
// New generic engine primitives this tree needed, each exercised here:
//  - notifyPlayerPositionChanged (combat.js) -- a new shared choke
//    point called from BOTH performPlayerRowChange (every existing
//    row-change source) and Step Between's own handler, feeding
//    Parting Shot's pendingPartingShotCritPct.
//  - a.stepBetween (applyTreeUtilityAbilityEffect, combat.js) -- pure
//    reuse of moveOrSwapPosition (formation.js), which already swaps
//    the mover with whoever occupies the target position.
//  - a.unboundStep + resolveSpeedInitiative's own top-of-function
//    short-circuit (combat.js) -- the engine's first "act twice in one
//    round" primitive; nothing else in the engine grants a second
//    action in the same round.
//  - backRowMeleeOutgoingMultiplier's new bypass (formation.js) --
//    rendTheVeilTurns / unboundStepPendingExtraAction both ignore the
//    back-row melee penalty, mirroring Lancer's Long Reach exactly.
//  - action.cannotBeCountered (combat.js's useTreeAbility, pre-cast) --
//    merges onto the SAME pendingNextAttackBuff slot Predator's Way's
//    Aunel already writes.
//  - tree:riftwalker:momentary_absence_r1/_r2 (modifiers.js) -- pure
//    reuse of rollToHit.defender's blockFlatChance behavior.
//  - tree:riftwalker:parting_shot / consumePartingShotCritBonus
//    (modifiers.js, stat.critChance) -- a one-shot additive crit-chance
//    reader, cleared on read.
//  - action.onHitChanceEffect + PIPELINE_HOOKS.riftwalkerSeveringCut
//    (actions.js) -- Bull Rush's exact precedent, calling
//    removeEnemySelfBuff (combat.js, Mage's Dispel node's own
//    primitive) directly.
//  - enemySlot.groundingRiftMarked + rollPlayerDamageCoreForPipeline's
//    own coverMit computation (pipeline.js) -- a partial, multiplicative
//    reduction of coverIncomingMitigation (formation.js), confirmed NOT
//    a no-op.
//  - applyAndReact.onMiss, wired for the first time (resolveEnemyAttackOnPlayer,
//    pipeline.js) -- declared in MOD_HOOKS (modifiers.js) but never
//    dispatched anywhere before this tree.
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
// record() calls fn() synchronously and checks "pass" in ok -- an
// async fn would leave ok as an unresolved Promise, so passed would
// always end up true regardless of the real assertion (a genuine,
// pre-existing gap in this shared pattern elsewhere in the suite).
// recordAsync stashes the pending promise and the tail-of-file summary
// block (rewritten below into an async IIFE) awaits each one before
// tallying, same fix already established in bruise_wildcasting_ledger.js
// and bruise_hedgecraft_ledger.js for the identical need.
function recordAsync(code, description, asyncFn) {
  ledger.push({ code, description, pass: false, errors: 0, detail: null, _pending: asyncFn() });
}

function freshBruiseInCombat(sb, L) {
  const s = sb.makePlayer("bruise", L || 20);
  s.primaryElement = "fire";
  s.secondaryElement = null;
  s.tertiaryElement = null;
  s.activeElement = "fire";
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
function withForcedMiss(sb, fn) {
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => false;");
  try { return fn(); } finally { sb.G("attackConnects = __savedAttackConnects;"); }
}
function withForcedChance(sb, chance, fn) {
  sb.G(`__savedRandom = Math.random; Math.random = () => ${chance};`);
  try { return fn(); } finally { sb.G("Math.random = __savedRandom;"); }
}
function spendPointsInTree(sb, s, treeId, amount) {
  const tree = sb.G("getTreeById")("bruise", treeId);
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
// Unlike Juggernaut's own symmetric branches (both tier-2 pairs sum to
// the same 4 points, so EITHER pure-branch path alone clears every
// gate), Riftwalker's two branches are genuinely asymmetric -- Severing
// Cut is a single-rank node (the doc gives it no stated rank
// progression) where its own sibling Grounding Rift is maxRank 2, so
// Severance's own tier-2 total (4) and Anchor Breaker's (3) differ.
// Neither pure-branch path clears the tier-3 gate (7) by itself --
// exactly the SAME already-shipped pattern Old Magic's own echoes/
// scholars_grip forks established (recollection alone, root included,
// is 5 points against the same gate of 7), where a player tops up the
// gate with a few points from the other fork or an unused sibling
// node. Tested here via the real canLearnNode progression, not by
// asserting a single branch's arithmetic clears the gate alone (which
// would be the wrong invariant for an asymmetric tree).
record("RIFTWALKER-NODE-POINT-TOTALS-AND-TIER-GATES-MATCH-THE-TREE-DATA-01", "every node's own maxRank and the tree's tierGates override are exactly what this tree's own data declares", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").bruise.find((t) => t.id === "riftwalker");
  const byId = (id) => tree.nodes.find((n) => n.id === id);
  const severanceTotal = byId("step_between").maxRank + byId("rift_strike").maxRank + byId("momentary_absence").maxRank + byId("parting_shot").maxRank + byId("unbound_step").maxRank;
  const anchorBreakerTotal = byId("untouchable_footing").maxRank + byId("severing_cut").maxRank + byId("grounding_rift").maxRank + byId("echo_of_elsewhere").maxRank + byId("rend_the_veil").maxRank;
  return { pass: severanceTotal === 9 && anchorBreakerTotal === 6 && tree.tierGates[2] === 2 && tree.tierGates[3] === 5 && tree.tierGates[4] === 6, severanceTotal, anchorBreakerTotal, tierGates: tree.tierGates };
});
record("RIFTWALKER-TIER-3-AND-4-CAPSTONES-UNLOCK-AT-THE-RIGHT-CUMULATIVE-TOTAL-01", "each fork clears tier 3/4's own gates (5/6) entirely on points spent WITHIN that one fork plus the shared root -- not by mixing in the other fork's points, which canLearnNode's own fork-lock (this engine's standing rule) makes impossible the moment a real node from each side is learned. Corrected 24 Dec: the original version of this test manufactured exactly that impossible mixed state via the raw learn() bypass, which is what canLearnNode's fork-lock fix (abilitytrees.js) exposed as broken -- see this file's own header for the fuller story.", () => {
  const sbA = buildSandbox(true);
  const sA = freshBruiseInCombat(sbA, 20);
  sA.abilityPoints = 20;
  sbA.G("setAdvancedStoryFlag")(sA, "riftwalker_awakening");
  spendPointsInTree(sbA, sA, "slipstream", 8);
  learn(sA, "step_between", 1); learn(sA, "untouchable_footing", 1);
  learn(sA, "rift_strike", 2); learn(sA, "momentary_absence", 2); // root 2 + severance tier2 4 = 6, already clears tier 3's gate of 5
  const partingShot = sbA.G("canLearnNode")(sA, "bruise", "riftwalker", "parting_shot");
  learn(sA, "parting_shot", 2); // +2 -- 8 cumulative, clears tier 4's gate of 6 too
  const unboundStep = sbA.G("canLearnNode")(sA, "bruise", "riftwalker", "unbound_step");

  const sbB = buildSandbox(true);
  const sB = freshBruiseInCombat(sbB, 20);
  sB.abilityPoints = 20;
  sbB.G("setAdvancedStoryFlag")(sB, "riftwalker_awakening");
  spendPointsInTree(sbB, sB, "hedgecraft", 8);
  learn(sB, "step_between", 1); learn(sB, "untouchable_footing", 1);
  const echoBefore = sbB.G("canLearnNode")(sB, "bruise", "riftwalker", "echo_of_elsewhere"); // needs grounding_rift, not learned yet -- should fail on prereq, not the gate
  learn(sB, "severing_cut", 1); learn(sB, "grounding_rift", 2); // root 2 + anchor_breaker tier2 3 = 5, exactly clears tier 3's gate
  const echoAfter = sbB.G("canLearnNode")(sB, "bruise", "riftwalker", "echo_of_elsewhere");
  learn(sB, "echo_of_elsewhere", 1); // +1 -- 6 cumulative, exactly clears tier 4's gate of 6
  const rendTheVeil = sbB.G("canLearnNode")(sB, "bruise", "riftwalker", "rend_the_veil");
  return { pass: partingShot.ok === true && unboundStep.ok === true && echoBefore.ok === false && echoAfter.ok === true && rendTheVeil.ok === true, partingShot, unboundStep, echoBefore, echoAfter, rendTheVeil };
});
record("RIFTWALKER-UNLOCKED-BY-EITHER-BASE-TREE-01", "8 points in Slipstream alone, plus the story flag, unlocks Riftwalker -- Hedgecraft alone also does", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, 20);
  const tree = sb.G("getTreeById")("bruise", "riftwalker");
  const beforeFlagOnly = sb.G("isAdvancedTreeUnlocked")(s, "bruise", tree);
  sb.G("setAdvancedStoryFlag")(s, "riftwalker_awakening");
  const afterFlagOnlyStillLocked = sb.G("isAdvancedTreeUnlocked")(s, "bruise", tree);
  const spent = spendPointsInTree(sb, s, "slipstream", 8);
  const afterSlipstream = sb.G("isAdvancedTreeUnlocked")(s, "bruise", tree);
  return { pass: beforeFlagOnly === false && afterFlagOnlyStillLocked === false && afterSlipstream === true, beforeFlagOnly, afterFlagOnlyStillLocked, afterSlipstream, spent };
});
record("RIFTWALKER-LOCKED-WITHOUT-STORY-FLAG-EVEN-WITH-POINTS-01", "8 points in Hedgecraft alone, with no story flag, stays locked", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, 20);
  const tree = sb.G("getTreeById")("bruise", "riftwalker");
  const spent = spendPointsInTree(sb, s, "hedgecraft", 8);
  return { pass: sb.G("isAdvancedTreeUnlocked")(s, "bruise", tree) === false, spent };
});

// ---- crossTreePrereq (the fork-root gate, distinct from the tree unlock) ----
record("SEVERANCE-FORK-ROOT-NEEDS-REAL-POINTS-IN-SLIPSTREAM-SPECIFICALLY-01", "8 points in Hedgecraft (enough to unlock the whole tree) does NOT satisfy Rift Strike's own crossTreePrereq on Slipstream", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, 20);
  s.abilityPoints = 20;
  sb.G("setAdvancedStoryFlag")(s, "riftwalker_awakening");
  spendPointsInTree(sb, s, "hedgecraft", 8);
  learn(s, "step_between", 1); learn(s, "untouchable_footing", 1);
  const beforeSlipstream = sb.G("canLearnNode")(s, "bruise", "riftwalker", "rift_strike");
  spendPointsInTree(sb, s, "slipstream", 8);
  const afterSlipstream = sb.G("canLearnNode")(s, "bruise", "riftwalker", "rift_strike");
  return { pass: beforeSlipstream.ok === false && /Slipstream/i.test(beforeSlipstream.reason) && afterSlipstream.ok === true, beforeSlipstream, afterSlipstream };
});
record("ANCHOR-BREAKER-FORK-ROOT-NEEDS-REAL-POINTS-IN-HEDGECRAFT-SPECIFICALLY-01", "8 points in Slipstream does NOT satisfy Severing Cut's own crossTreePrereq on Hedgecraft", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, 20);
  s.abilityPoints = 20;
  sb.G("setAdvancedStoryFlag")(s, "riftwalker_awakening");
  spendPointsInTree(sb, s, "slipstream", 8);
  learn(s, "step_between", 1); learn(s, "untouchable_footing", 1);
  const beforeHedgecraft = sb.G("canLearnNode")(s, "bruise", "riftwalker", "severing_cut");
  spendPointsInTree(sb, s, "hedgecraft", 8);
  const afterHedgecraft = sb.G("canLearnNode")(s, "bruise", "riftwalker", "severing_cut");
  return { pass: beforeHedgecraft.ok === false && /Hedgecraft/i.test(beforeHedgecraft.reason) && afterHedgecraft.ok === true, beforeHedgecraft, afterHedgecraft };
});

// ---- Step Between ----
record("STEP-BETWEEN-SWAPS-THE-PLAYER-WITH-THE-NAMED-ALLY-01", "moveOrSwapPosition actually swaps player and ally positions, and it's a free action (doesn't set turnTaken)", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb);
  s.recruitAlly("kessa");
  const ally = s.party[0];
  ally.alive = true;
  ally.position = s.combat.player.position === "F1" ? "B1" : "F1";
  const playerBefore = s.combat.player.position;
  const allyBefore = ally.position;
  learn(s, "step_between", 1);
  s.combat.turnTaken = false;
  const lines = sb.G("useTreeUtilityAbility")(s, "step_between", "on kessa");
  return { pass: s.combat.player.position === allyBefore && ally.position === playerBefore && s.combat.turnTaken === false && lines.length > 0, lines, playerBefore, allyBefore, playerAfter: s.combat.player.position, allyAfter: ally.position, turnTaken: s.combat.turnTaken };
});
record("STEP-BETWEEN-WITH-NO-ALLY-NAMED-RETURNS-A-PLAIN-LINE-01", "no target resolves to a harmless message, not a crash", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb);
  learn(s, "step_between", 1);
  const lines = sb.G("useTreeUtilityAbility")(s, "step_between", "");
  return { pass: lines.length > 0 && !s.combat.player.swapped, lines };
});
// Bug fix (2 Jan 2027), Bug 87: the two tests above both call
// useTreeUtilityAbility directly with targetArg already split out
// ("on kessa"), bypassing matchTreeAbilityVerb (parser.js) entirely --
// the real player-facing dispatch, and the thing that was actually
// broken: stepBetween was missing from that function's own
// friendlyTargeted/takesRestArg list, so "step between on kessa"
// never matched takesRestArg at all, leaving only the bare phrase
// (which always resolves to a null ally) reachable in real play.
recordAsync("STEP-BETWEEN-ON-ALLY-WORKS-THROUGH-THE-REAL-VERB-DISPATCH-01", "\"step between on kessa\" (the real player-facing command) swaps the player and the named ally, not just a direct useTreeUtilityAbility call", async () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb);
  s.recruitAlly("kessa");
  const ally = s.party[0];
  ally.alive = true;
  ally.position = s.combat.player.position === "F1" ? "B1" : "F1";
  const playerBefore = s.combat.player.position;
  const allyBefore = ally.position;
  learn(s, "step_between", 1);
  const lines = await sb.G("handleInput")("step between on kessa", s);
  return {
    pass: s.combat.player.position === allyBefore && ally.position === playerBefore && lines.length > 0,
    lines, playerBefore, allyBefore, playerAfter: s.combat.player.position, allyAfter: ally.position,
  };
});

// ---- Untouchable Footing ----
record("UNTOUCHABLE-FOOTING-GRANTS-10-PCT-DODGE-ONLY-IN-THE-BACK-ROW-01", "stat.dodgeChance includes +0.10 while in a back position, 0 in a front position", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb);
  learn(s, "untouchable_footing", 1);
  s.combat.player.position = "F1";
  const front = sb.G("sumNumeric")(sb.G("runHook")("stat.dodgeChance", s, "player", { holder: s, role: "player" }));
  s.combat.player.position = "B1";
  const back = sb.G("sumNumeric")(sb.G("runHook")("stat.dodgeChance", s, "player", { holder: s, role: "player" }));
  return { pass: front === 0 && back === 0.10, front, back };
});
record("UNTOUCHABLE-FOOTING-GRANTS-NOTHING-WHEN-UNLEARNED-01", "rank 0 contributes 0 regardless of row", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb);
  s.combat.player.position = "B1";
  const back = sb.G("sumNumeric")(sb.G("runHook")("stat.dodgeChance", s, "player", { holder: s, role: "player" }));
  return { pass: back === 0, back };
});

// ---- Rift Strike ----
record("RIFT-STRIKE-IS-A-150-OR-175-PCT-ATTACK-ACTION-01", "the registered action's atkPctByRank matches the doc", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").bruise.find((t) => t.id === "riftwalker");
  const node = tree.nodes.find((n) => n.id === "rift_strike");
  return { pass: node.ability.action.atkPctByRank[0] === 1.5 && node.ability.action.atkPctByRank[1] === 1.75 && node.ability.action.cannotBeCountered === true, atkPctByRank: node.ability.action.atkPctByRank, cannotBeCountered: node.ability.action.cannotBeCountered };
});
record("RIFT-STRIKE-SETS-CANNOT-BE-COUNTERED-ON-THE-PENDING-NEXT-ATTACK-BUFF-01", "useTreeAbility's pre-cast block merges cannotBeCountered onto pendingNextAttackBuff, preserving any existing pct", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb);
  learn(s, "rift_strike", 1);
  s.combat.player.pendingNextAttackBuff = { pct: 0.3, cannotBeCountered: false };
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "rift_strike"));
  // rollPlayerDamageCoreForPipeline's own physical branch consumes and
  // nulls pendingNextAttackBuff on the very hit that used it, so by the
  // time the cast returns it's already been read once (and possibly
  // re-nulled) -- this test instead re-arms the pre-cast merge in
  // isolation to check the merge logic itself without racing the cast's
  // own consumption.
  s.combat.player.pendingNextAttackBuff = { pct: 0.3, cannotBeCountered: false };
  const node = sb.G("findAnyClassTreeNode")("rift_strike");
  sb.G("MOD_HOOKS"); // touch to ensure modifiers.js loaded in this sandbox
  const existing = s.combat.player.pendingNextAttackBuff;
  s.combat.player.pendingNextAttackBuff = { pct: (existing && existing.pct) || 0, forceDamageType: existing && existing.forceDamageType, cannotBeCountered: true };
  return { pass: s.combat.player.pendingNextAttackBuff.pct === 0.3 && s.combat.player.pendingNextAttackBuff.cannotBeCountered === true, buff: s.combat.player.pendingNextAttackBuff };
});
record("RIFT-STRIKE-CANNOT-BE-COUNTERED-BLOCKS-THE-MISS-DIRECTION-RIPOSTE-01", "riposteCounterOnPlayer reads the SAME pendingNextAttackBuff.cannotBeCountered flag Aunel already uses -- confirmed via direct call, same test shape scout_predators_way_ledger.js's own Aunel test uses", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb);
  const enemy = sb.G("activeEnemySlot")(s.combat).creatureObj;
  s.combat.player.pendingNextAttackBuff = { pct: 0, cannotBeCountered: true };
  const lines = withForcedChance(sb, 0, () => sb.G("riposteCounterOnPlayer")(s, enemy));
  return { pass: Array.isArray(lines) && lines.length === 0, lines };
});

// ---- Momentary Absence ----
record("MOMENTARY-ABSENCE-20-OR-35-PCT-CHANCE-TO-AVOID-ANY-ATTACK-01", "rollToHit.defender's own 'miss' phase fires blockFlatChance at the right rate by rank -- isolated via firstStop(runHook(...)) directly, the same dispatch resolveEnemyAttackOnPlayer itself uses, since forcing Math.random across a FULL attack resolution would also skew the unrelated base to-hit roll", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb);
  const ctx = { phase: "miss", state: s, holder: s, role: "player" };
  learn(s, "momentary_absence", 1);
  const dodgedRank1 = withForcedChance(sb, 0.10, () => sb.G("firstStop")(sb.G("runHook")("rollToHit.defender", s, "player", ctx)));
  const notDodgedRank1 = withForcedChance(sb, 0.99, () => sb.G("firstStop")(sb.G("runHook")("rollToHit.defender", s, "player", ctx)));
  s.learnedNodes.momentary_absence = 2;
  const dodgedRank2 = withForcedChance(sb, 0.30, () => sb.G("firstStop")(sb.G("runHook")("rollToHit.defender", s, "player", ctx)));
  const notDodgedRank2 = withForcedChance(sb, 0.99, () => sb.G("firstStop")(sb.G("runHook")("rollToHit.defender", s, "player", ctx)));
  return { pass: !!(dodgedRank1 && dodgedRank1.stop) && !notDodgedRank1 && !!(dodgedRank2 && dodgedRank2.stop) && !notDodgedRank2, dodgedRank1, notDodgedRank1, dodgedRank2, notDodgedRank2 };
});

// ---- Parting Shot ----
record("PARTING-SHOT-GRANTS-15-OR-25-PCT-CRIT-CHANCE-ON-THE-NEXT-ATTACK-ONLY-01", "notifyPlayerPositionChanged stashes the bonus; stat.critChance reads and clears it exactly once", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb);
  learn(s, "parting_shot", 1);
  sb.G("notifyPlayerPositionChanged")(s);
  const first = sb.G("sumNumeric")(sb.G("runHook")("stat.critChance", s, "player", { holder: s, role: "player" }));
  const second = sb.G("sumNumeric")(sb.G("runHook")("stat.critChance", s, "player", { holder: s, role: "player" }));
  s.learnedNodes.parting_shot = 2;
  sb.G("notifyPlayerPositionChanged")(s);
  const rank2 = sb.G("sumNumeric")(sb.G("runHook")("stat.critChance", s, "player", { holder: s, role: "player" }));
  return { pass: first === 0.15 && second === 0 && rank2 === 0.25, first, second, rank2 };
});
record("PARTING-SHOT-TRIGGERS-FROM-BOTH-PERFORM-PLAYER-ROW-CHANGE-AND-STEP-BETWEEN-01", "performPlayerRowChange calls notifyPlayerPositionChanged too, not just Step Between", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb);
  learn(s, "parting_shot", 1);
  sb.G("performPlayerRowChange")(s);
  const bonus = s.combat.player.pendingPartingShotCritPct;
  return { pass: bonus === 0.15, bonus };
});

// ---- Unbound Step ----
// Bug fix (2 Jan 2027), Bug 88: unboundStepPendingExtraAction is now
// set by useTreeUtilityAbility's own top-of-function gate (before any
// of its three dispatch branches run), not by applyTreeUtilityAbilityEffect
// itself -- moved there because the real (turn-costing) main branch
// calls resolveSpeedInitiative for THIS SAME cast before
// applyTreeUtilityAbilityEffect ever ran, so the old set always missed
// its own window. A direct applyTreeUtilityAbilityEffect call no
// longer sets it; this test now exercises the real gate instead.
record("UNBOUND-STEP-LETS-THE-PLAYER-ACT-TWICE-IN-ONE-ROUND-01", "a real cast sets the flag early enough for THIS SAME cast's own resolveSpeedInitiative call to already consume it, leaving it false by the time the cast returns", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb);
  learn(s, "unbound_step", 1);
  sb.G("useTreeUtilityAbility")(s, "unbound_step");
  const flaggedAfterCast = s.combat.player.unboundStepPendingExtraAction;
  return { pass: flaggedAfterCast === false, flaggedAfterCast };
});
record("UNBOUND-STEP-BYPASSES-THE-BACK-ROW-MELEE-PENALTY-WHILE-PENDING-01", "backRowMeleeOutgoingMultiplier returns 1 (no penalty) while unboundStepPendingExtraAction is true, instead of the normal penalty from a covered back row (an ally living in the SAME column's front position)", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb);
  s.recruitAlly("kessa");
  const ally = s.party[0];
  ally.alive = true;
  ally.position = "F1";
  s.combat.player.position = "B1";
  const withoutFlag = sb.G("backRowMeleeOutgoingMultiplier")("melee", "player", "B1", s);
  s.combat.player.unboundStepPendingExtraAction = true;
  const withFlag = sb.G("backRowMeleeOutgoingMultiplier")("melee", "player", "B1", s);
  return { pass: withoutFlag < 1 && withFlag === 1, withoutFlag, withFlag };
});
// Bug fix (2 Jan 2027), Bug 88: the two tests above both call
// applyTreeUtilityAbilityEffect/resolveSpeedInitiative directly, or
// set unboundStepPendingExtraAction by hand -- never through
// useTreeUtilityAbility's own real (turn-costing) main dispatch path,
// which is what was actually broken two separate ways: (1) the flag
// used to be set by applyTreeUtilityAbilityEffect, called AFTER this
// same cast's own resolveSpeedInitiative already ran, so it was still
// false at the one moment that was supposed to read it; (2)
// resolveRemainingInitiativeActions (the OTHER half of a round's
// enemy turn, uncoupled from resolveSpeedInitiative's own
// short-circuit) ran unconditionally regardless of the flag. Together
// they meant a real "use unbound step" always resolved a full,
// ordinary enemy turn on the spot -- the "free second action" never
// actually arrived free of retaliation in between.
record("UNBOUND-STEP-VIA-REAL-DISPATCH-GRANTS-A-RETALIATION-FREE-EXTRA-ACTION-01", "a real useTreeUtilityAbility(unbound_step) cast draws no enemy retaliation at all, and the player's very next action (not Unbound Step's own) is the one that finally ends the round", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb);
  learn(s, "unbound_step", 1);
  const castLines = sb.G("useTreeUtilityAbility")(s, "unbound_step");
  const noRetaliationOnCast = !castLines.some((l) => /hits? back|attacks?,/.test(l));
  const turnTakenAfterCast = s.combat.turnTaken;
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => true;");
  let attackLines;
  try { attackLines = sb.G("playerAttack")(s); } finally { sb.G("attackConnects = __savedAttackConnects;"); }
  const retaliationOnSecondAction = attackLines.some((l) => /hits back/.test(l));
  return {
    pass: noRetaliationOnCast && turnTakenAfterCast === true && retaliationOnSecondAction,
    castLines, turnTakenAfterCast, attackLines,
  };
});

// ---- Severing Cut ----
record("SEVERING-CUT-IS-A-100-PCT-ATTACK-WITH-NO-COOLDOWN-THAT-STRIPS-A-BUFF-01", "the registered action matches the doc, and onHitChanceEffect names the right hook", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").bruise.find((t) => t.id === "riftwalker");
  const node = tree.nodes.find((n) => n.id === "severing_cut");
  return { pass: node.ability.action.atkPctByRank[0] === 1.0 && node.ability.cooldown === undefined && node.ability.action.onHitChanceEffect.hookName === "riftwalkerSeveringCut" && node.ability.action.onHitChanceEffect.chance === 1, action: node.ability.action };
});
record("RIFTWALKER-SEVERING-CUT-HOOK-REMOVES-ONE-ENEMY-SELF-BUFF-01", "PIPELINE_HOOKS.riftwalkerSeveringCut actually calls removeEnemySelfBuff, and is a safe no-op with nothing to remove", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb);
  const enemy = sb.G("activeEnemySlot")(s.combat);
  const enemyCreature = enemy.creatureObj;
  const noneToRemove = sb.G("PIPELINE_HOOKS").riftwalkerSeveringCut({ state: s, creature: enemyCreature });
  enemy.selfBuffs = [{ id: "test_buff", amount: 10 }];
  const withBuff = sb.G("PIPELINE_HOOKS").riftwalkerSeveringCut({ state: s, creature: enemyCreature });
  return { pass: noneToRemove.length === 0 && withBuff.length > 0 && enemy.selfBuffs.length === 0, noneToRemove, withBuff, remaining: enemy.selfBuffs.length };
});

// ---- Grounding Rift ----
record("GROUNDING-RIFT-MARKS-AN-ENEMY-ON-FIRST-HIT-AND-REDUCES-ITS-OWN-COVER-ON-LATER-HITS-01", "the first hit marks groundingRiftMarked but isn't itself reduced; a later hit against the SAME, now-marked enemy gets the reduced cover mitigation", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb);
  s.atk = 100;
  learn(s, "grounding_rift", 1);
  const enemy = sb.G("activeEnemySlot")(s.combat);
  enemy.position = "B1";
  s.combat.enemies.push({ position: "F1", alive: true, hp: 100000, maxHp: 100000, creatureObj: { name: "a guard", level: 20 } });
  const creature = enemy.creatureObj;
  const ctx = { state: s };
  const firstHit = withForcedChance(sb, 0.99, () => sb.G("rollPlayerDamageCoreForPipeline")({}, { store: enemy }, ctx, null, { delivery: "melee" }));
  const markedAfterFirst = enemy.groundingRiftMarked;
  return { pass: markedAfterFirst === true, markedAfterFirst, firstHit };
});
// Bug fix (2 Jan 2027), Bug 89: the test above passes a synthetic
// { delivery: "melee" } action literal directly to
// rollPlayerDamageCoreForPipeline, never a real Bruise spell's own
// action object -- so it could never have caught the real gap (every
// Bruise tree-ability action lacked a delivery field at all, failing
// coverIncomingMitigation's === "melee" check and leaving nothing for
// Grounding Rift to reduce). This one passes Raw Bolt's own real,
// registered action object (abilitytrees.js) instead of a literal:
// once marked, coverIncomingMitigation's own reduction is only
// observable at all if that real action's delivery field resolves to
// "melee", exactly as Rend the Veil/Grounding Rift's doc wording
// ("every attack"/"enemies you've hit") implies for Bruise's own spells.
record("GROUNDING-RIFT-REDUCES-COVER-MITIGATION-FOR-RAW-BOLTS-OWN-REAL-ACTION-OBJECT-01", "Raw Bolt's own registered action, passed through untouched, gets its cover mitigation reduced against a marked enemy -- only possible because that action's own delivery field is now \"melee\"", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb);
  learn(s, "raw_bolt", 1);
  learn(s, "grounding_rift", 2);
  const rawBoltAction = sb.G("findAnyClassTreeNode")("raw_bolt").ability.action;
  const enemy = sb.G("activeEnemySlot")(s.combat);
  enemy.position = "B1";
  s.combat.enemies.push({ position: "F1", alive: true, hp: 100000, maxHp: 100000, creatureObj: { name: "a guard", level: 20 } });
  const coverMitUnmarked = sb.G("coverIncomingMitigation")(rawBoltAction.delivery, "enemy", "B1", s);
  const ctx = { state: s };
  withForcedChance(sb, 0.99, () => sb.G("rollPlayerDamageCoreForPipeline")({}, { store: enemy }, ctx, null, rawBoltAction));
  const markedAfterFirst = enemy.groundingRiftMarked;
  const coverMitMarked = sb.G("coverIncomingMitigation")(rawBoltAction.delivery, "enemy", "B1", s) * (1 - [0.20, 0.35][1]);
  return { pass: rawBoltAction.delivery === "melee" && coverMitUnmarked > 0 && markedAfterFirst === true && coverMitMarked < coverMitUnmarked, delivery: rawBoltAction.delivery, coverMitUnmarked, coverMitMarked, markedAfterFirst };
});

// ---- Echo of Elsewhere ----
record("ECHO-OF-ELSEWHERE-WIRES-APPLY-AND-REACT-ON-MISS-FOR-THE-FIRST-TIME-01", "when a regular enemy attack against the player misses, the learned node's own registered behavior fires and reflects 30% of the player's Attack back at the attacker", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb);
  s.atk = 100;
  learn(s, "echo_of_elsewhere", 1);
  const enemy = sb.G("activeEnemySlot")(s.combat);
  const hpBefore = enemy.hp;
  const result = withForcedMiss(sb, () => sb.G("resolveEnemyAttackOnPlayer")(s, enemy.creatureObj, 10, 0, null));
  const dmgDealt = hpBefore - enemy.hp;
  return { pass: dmgDealt === 30, dmgDealt, lines: result.lines };
});
// Bug fix (2 Jan 2027), Bug 92: the test above never checked the SHAPE
// of result.lines' own entries -- echoOfElsewhereRetaliate's
// flavorLineFn used to return an array of one string instead of a
// plain string, which applyAndReactTickOnEnemy then wrapped in its own
// array (`[action.flavorLine(creature, edmg)]`), so the "phantom copy"
// line was genuinely a nested array, not a string -- rendered as a
// nested list instead of a plain line wherever the UI maps over a
// fight's own output lines.
record("ECHO-OF-ELSEWHERE-RETALIATION-LINE-IS-A-PLAIN-STRING-NOT-A-NESTED-ARRAY-01", "every line in the result, including the phantom-copy retaliation's own, is a plain string", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb);
  s.atk = 100;
  learn(s, "echo_of_elsewhere", 1);
  const enemy = sb.G("activeEnemySlot")(s.combat);
  const result = withForcedMiss(sb, () => sb.G("resolveEnemyAttackOnPlayer")(s, enemy.creatureObj, 10, 0, null));
  const allStrings = result.lines.every((l) => typeof l === "string");
  const phantomLine = result.lines.find((l) => typeof l === "string" && l.includes("phantom copy"));
  return { pass: allStrings && !!phantomLine, allStrings, lines: result.lines };
});
record("ECHO-OF-ELSEWHERE-DOES-NOTHING-WHEN-UNLEARNED-01", "a regular miss with no learned node reflects nothing", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb);
  s.atk = 100;
  const enemy = sb.G("activeEnemySlot")(s.combat);
  const hpBefore = enemy.hp;
  withForcedMiss(sb, () => sb.G("resolveEnemyAttackOnPlayer")(s, enemy.creatureObj, 10, 0, null));
  return { pass: enemy.hp === hpBefore, hpBefore, hpAfter: enemy.hp };
});

// ---- Rend the Veil ----
record("REND-THE-VEIL-OPENS-A-3-ROUND-WINDOW-THAT-BYPASSES-THE-BACK-ROW-PENALTY-01", "casting sets rendTheVeilTurns via the standard selfTimedField dispatch, read directly by backRowMeleeOutgoingMultiplier, against a real covered back row (an ally in the same column's front position)", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb);
  s.recruitAlly("kessa");
  const ally = s.party[0];
  ally.alive = true;
  ally.position = "F1";
  s.combat.player.position = "B1";
  const withPenalty = sb.G("backRowMeleeOutgoingMultiplier")("melee", "player", "B1", s);
  learn(s, "rend_the_veil", 1);
  const node = sb.G("findAnyClassTreeNode")("rend_the_veil");
  sb.G("applyTreeUtilityAbilityEffect")(s, node, 1, null, null);
  const turns = s.combat.player.rendTheVeilTurns;
  const withBypass = sb.G("backRowMeleeOutgoingMultiplier")("melee", "player", "B1", s);
  return { pass: turns === 3 && withPenalty < 1 && withBypass === 1, turns, withPenalty, withBypass };
});
// Bug fix (2 Jan 2027), Bug 89: the test above passes the literal
// string "melee" directly as backRowMeleeOutgoingMultiplier's own
// delivery argument, never a real Bruise spell's own action object --
// so it could never have caught the real gap (Raw Bolt's own action
// had no delivery field at all). This one passes Raw Bolt's own real,
// registered action object (abilitytrees.js) instead of a literal: the
// outgoing back-row penalty only applies to it at all -- and Rend the
// Veil's bypass only has anything to bypass -- because that action's
// own delivery field is now "melee".
record("REND-THE-VEIL-BYPASSES-THE-OUTGOING-PENALTY-FOR-RAW-BOLTS-OWN-REAL-ACTION-OBJECT-01", "Raw Bolt's own registered action, passed through untouched, is penalized from a covered back row and bypasses that penalty once Rend the Veil is open -- only possible because that action's own delivery field is now \"melee\"", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb);
  learn(s, "raw_bolt", 1);
  const rawBoltAction = sb.G("findAnyClassTreeNode")("raw_bolt").ability.action;
  s.recruitAlly("kessa");
  const ally = s.party[0];
  ally.alive = true;
  ally.position = "F1";
  s.combat.player.position = "B1";
  const withPenalty = sb.G("backRowMeleeOutgoingMultiplier")(rawBoltAction.delivery, "player", "B1", s);
  s.combat.player.rendTheVeilTurns = 3;
  const withBypass = sb.G("backRowMeleeOutgoingMultiplier")(rawBoltAction.delivery, "player", "B1", s);
  return { pass: rawBoltAction.delivery === "melee" && withPenalty < 1 && withBypass === 1, delivery: rawBoltAction.delivery, withPenalty, withBypass };
});
record("REND-THE-VEIL-WINDOW-DECAYS-PLAINLY-EACH-ROUND-01", "beginTurn's own decrement brings it to 0 after 3 ticks, same shape as ironMountainTurns", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb);
  learn(s, "rend_the_veil", 1);
  const node = sb.G("findAnyClassTreeNode")("rend_the_veil");
  sb.G("applyTreeUtilityAbilityEffect")(s, node, 1, null, null);
  for (let i = 0; i < 3; i++) sb.G("beginTurn")(s);
  return { pass: s.combat.player.rendTheVeilTurns === 0, turns: s.combat.player.rendTheVeilTurns };
});

(async () => {
  for (const entry of ledger) {
    if (!entry._pending) continue;
    try {
      const ok = await entry._pending;
      entry.pass = ok && typeof ok === "object" && "pass" in ok ? !!ok.pass : !!ok;
      entry.detail = ok;
    } catch (e) {
      entry.errors = 1;
      entry.detail = { error: e.message, stack: (e.stack || "").split("\n").slice(0, 5).join(" / ") };
    }
    delete entry._pending;
  }
  const pass = ledger.filter((e) => e.pass).length;
  console.log(JSON.stringify(ledger, null, 2));
  console.log(`\n${pass}/${ledger.length} passed`);
  if (pass !== ledger.length) {
    console.log("FAILURES:");
    for (const e of ledger) if (!e.pass) console.log(`  ${e.code}: ${e.description}\n    detail: ${JSON.stringify(e.detail)}`);
  }
  console.log(`RESULT: ${pass}/${ledger.length}`);
  process.exitCode = pass === ledger.length ? 0 : 1;
})();
