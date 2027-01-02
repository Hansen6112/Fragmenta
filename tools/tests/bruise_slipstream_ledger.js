// Bruise class trees (24 Dec): the class's 2nd visible tree, Slipstream.
// Covers tier gate reachability (structural, mirroring M8's own audit)
// plus all 3 actives (Slip, Passing Strike, Gone in the Mist) and all
// 5 passives (Quickstep, Fleetfoot Escape, First Move, Hard to Pin,
// Blur), per the governing instruction ("each tree's tests cover its
// tier gates and every active").
//
// New generic engine primitives this tree needed, each exercised here:
//  - formation.js's Formation/Ambush spec v0.2 step 5 position-movement
//    primitives (moveOrSwapPosition/getUnitPosition/setUnitPosition),
//    already built and tested in an earlier phase anticipating this
//    tree by name, plus a new oppositeRowPosition helper this tree
//    adds alongside them.
//  - performPlayerRowChange (combat.js) -- the one choke point every
//    row-change source (Slip, Passing Strike, Gone in the Mist's free
//    "shift") calls; also fires Blur's own Agility buff on success.
//  - action.changesRow / node.ability.changesRow -- the declared field
//    read generically by useTreeAbility's attack dispatch and by
//    applyTreeUtilityAbilityEffect respectively.
//  - node.ability.nextIncomingAttackAccDebuffByRank (Slip) ->
//    pendingSlipAccDebuffPts, consumed by tree:slipstream:slip_acc_debuff
//    (modifiers.js, rollToHit.attacker) the moment the next single-
//    target enemy attack on the player rolls, cleared at that same
//    call site (pipeline.js) regardless of hit or miss.
//  - buildInitiativeOrder's own firstMoveActsFirst check (combat.js) --
//    "always act first in round 1," read directly since it doesn't
//    fit hasModifier's presence-only contract.
//  - fleeChanceBonus (combat.js) -- a new additive term in attemptFlee's
//    own chance formula, the same slot state.stealthMod already
//    occupies.
//  - treeFlatStatBonus(state, "speed") newly folded into this.speed
//    (state.js recomputeStats), mirroring the existing Magic entry
//    (Kabal Training).
//  - a new "shift" parser verb + useShift (combat.js) -- Gone in the
//    Mist's free, cooldown-free row change, standalone from Slip's own
//    node/cooldown (see useShift's own header for why Slip itself
//    couldn't just be made free).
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

function freshBruiseInCombat(sb, element, L) {
  const s = sb.makePlayer("bruise", L || 20);
  s.primaryElement = element || "fire";
  s.secondaryElement = null;
  s.tertiaryElement = null;
  s.activeElement = element || "fire";
  s.recomputeStats(false);
  sb.G("startCombat")(s, "stoneback_beetle", L || 20);
  s.health = 1000; s.maxHealth = 1000;
  sb.G("activeEnemySlot")(s.combat).hp = 100000;
  sb.G("activeEnemySlot")(s.combat).maxHp = 100000;
  return s;
}
function withForcedHit(sb, fn) {
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => true;");
  try { return fn(); } finally { sb.G("attackConnects = __savedAttackConnects;"); }
}
function withForcedChance(sb, chance, fn) {
  sb.G(`__savedRandom = Math.random; Math.random = () => ${chance};`);
  try { return fn(); } finally { sb.G("Math.random = __savedRandom;"); }
}
// learnNode (engine/abilitytrees.js) is the only thing that pushes a
// node's id onto state.passives in real play; this helper mirrors that
// one side effect directly, same convention every other class-tree
// ledger file in this series uses.
function learn(s, nodeId, rank) {
  s.learnedNodes[nodeId] = rank;
  if (!Array.isArray(s.passives)) s.passives = [];
  if (!s.passives.includes(nodeId)) s.passives.push(nodeId);
}

// ---- Tier gates (structural, same shape M8's own audit checks) ----
record("SLIPSTREAM-TOTAL-POINTS-MATCH-DOC-18-01", "Slipstream's 8 nodes sum to 18 points to master, exactly matching the doc", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").bruise.find((t) => t.id === "slipstream");
  const total = tree.nodes.reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: total === 18, total, nodeCount: tree.nodes.length };
});
record("SLIPSTREAM-EVERY-TIER-GATE-IS-REACHABLE-BY-REAL-SPENDING-01", "each tier gate (3/8/14) is reachable by real points spent in strictly lower tiers", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").bruise.find((t) => t.id === "slipstream");
  const gates = { 2: 3, 3: 8, 4: 14 };
  const below = (tier) => tree.nodes.filter((n) => n.tier < tier).reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: below(2) >= gates[2] && below(3) >= gates[3] && below(4) >= gates[4], tier2: below(2), tier3: below(3), tier4: below(4) };
});

// ---- Quickstep (passive) ----
record("QUICKSTEP-ADDS-FLAT-SPEED-BY-RANK-01", "rank 3 (+6 Speed) raises state.speed more than rank 1 (+2 Speed)", () => {
  const sb = buildSandbox(true);
  const s1 = freshBruiseInCombat(sb, "fire", 20);
  learn(s1, "quickstep", 1);
  s1.recomputeStats(false);
  const speed1 = s1.speed;

  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2, "fire", 20);
  learn(s2, "quickstep", 3);
  s2.recomputeStats(false);
  const speed2 = s2.speed;
  return { pass: speed2 === speed1 + 4, speed1, speed2 };
});

// ---- Slip (active) ----
record("SLIP-MOVES-THE-PLAYER-TO-THE-OTHER-ROW-01", "casting Slip from F1 moves the player to B1", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "slip", 1);
  s.combat.player.position = "F1";
  sb.G("useTreeAbility")(s, "slip");
  return { pass: s.combat.player.position === "B1", position: s.combat.player.position };
});
record("SLIP-SETS-THE-PENDING-ACC-DEBUFF-BY-RANK-01", "rank 2 (-35) sets a larger pendingSlipAccDebuffPts than rank 1 (-25)", () => {
  // Calls applyTreeUtilityAbilityEffect directly, bypassing the full
  // useTreeAbility pipeline -- a full cast's own retaliation tail
  // (the enemy's own single-target attack back at the player) would
  // immediately consume pendingSlipAccDebuffPts the instant it's set,
  // same as real play, which is the correct behavior but leaves
  // nothing left to observe afterward from outside that one call.
  const sb = buildSandbox(true);
  const s1 = freshBruiseInCombat(sb, "fire", 20);
  learn(s1, "slip", 1);
  const node1 = sb.G("CLASS_TREES").bruise.find((t) => t.id === "slipstream").nodes.find((n) => n.id === "slip");
  sb.G("applyTreeUtilityAbilityEffect")(s1, node1, 1, sb.G("activeEnemySlot")(s1.combat).creatureObj, null);
  const pts1 = s1.combat.player.pendingSlipAccDebuffPts;

  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2, "fire", 20);
  learn(s2, "slip", 2);
  const node2 = sb2.G("CLASS_TREES").bruise.find((t) => t.id === "slipstream").nodes.find((n) => n.id === "slip");
  sb2.G("applyTreeUtilityAbilityEffect")(s2, node2, 2, sb2.G("activeEnemySlot")(s2.combat).creatureObj, null);
  const pts2 = s2.combat.player.pendingSlipAccDebuffPts;
  return { pass: pts1 === 25 && pts2 === 35, pts1, pts2 };
});
record("SLIP-ACC-DEBUFF-REDUCES-THE-NEXT-ENEMY-ATTACK-ACCURACY-01", "a pending debuff lowers attackerBonus on the enemy's own next single-target attack", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  s.combat.player.pendingSlipAccDebuffPts = 35;
  const entry = sb.G("MODIFIERS")["tree:slipstream:slip_acc_debuff"];
  const value = entry.value({ state: s });
  return { pass: value === -35, value };
});
record("SLIP-ACC-DEBUFF-IS-CLEARED-BY-THE-NEXT-SINGLE-TARGET-ATTACK-ON-THE-PLAYER-01", "resolveEnemyAttackOnPlayer clears pendingSlipAccDebuffPts regardless of hit or miss", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  s.combat.player.pendingSlipAccDebuffPts = 25;
  const creature = sb.G("activeEnemySlot")(s.combat).creatureObj;
  withForcedChance(sb, 0.99, () => sb.G("resolveEnemyAttackOnPlayer")(s, creature, 2, 0));
  return { pass: s.combat.player.pendingSlipAccDebuffPts === 0, pts: s.combat.player.pendingSlipAccDebuffPts };
});

// ---- Fleetfoot Escape (passive) ----
record("FLEETFOOT-ESCAPE-ADDS-FLEE-CHANCE-BONUS-BY-RANK-01", "rank 2 (+35%) adds more than rank 1 (+20%)", () => {
  const sb = buildSandbox(true);
  const s1 = freshBruiseInCombat(sb, "fire", 20);
  learn(s1, "fleetfoot_escape", 1);
  const bonus1 = sb.G("fleeChanceBonus")(s1);

  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2, "fire", 20);
  learn(s2, "fleetfoot_escape", 2);
  const bonus2 = sb2.G("fleeChanceBonus")(s2);
  return { pass: bonus1 === 0.20 && bonus2 === 0.35, bonus1, bonus2 };
});
record("FLEETFOOT-ESCAPE-IS-ZERO-UNLEARNED-01", "with rank 0, fleeChanceBonus contributes nothing", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  return { pass: sb.G("fleeChanceBonus")(s) === 0 };
});

// ---- Passing Strike (active) ----
record("PASSING-STRIKE-CHANGES-ROW-AND-DEALS-DAMAGE-AS-ONE-ACTION-01", "casting Passing Strike moves the player's row AND deals direct Magic-scaling damage", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "passing_strike", 1);
  s.combat.player.position = "F2";
  const before = sb.G("activeEnemySlot")(s.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "passing_strike"));
  const dmg = before - sb.G("activeEnemySlot")(s.combat).hp;
  return { pass: s.combat.player.position === "B2" && dmg > 0, position: s.combat.player.position, dmg };
});
record("PASSING-STRIKE-DEALS-MORE-DAMAGE-AT-HIGHER-RANK-01", "rank 3 (110% Magic) deals more than rank 1 (90% Magic)", () => {
  const sb = buildSandbox(true);
  const s1 = freshBruiseInCombat(sb, "fire", 20);
  learn(s1, "passing_strike", 1);
  const before1 = sb.G("activeEnemySlot")(s1.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s1, "passing_strike"));
  const dmg1 = before1 - sb.G("activeEnemySlot")(s1.combat).hp;

  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2, "fire", 20);
  learn(s2, "passing_strike", 3);
  const before2 = sb2.G("activeEnemySlot")(s2.combat).hp;
  withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "passing_strike"));
  const dmg2 = before2 - sb2.G("activeEnemySlot")(s2.combat).hp;
  return { pass: dmg1 > 0 && dmg2 > dmg1, dmg1, dmg2 };
});
record("PASSING-STRIKE-APPLIES-THE-ACTIVE-ELEMENTS-RIDER-01", "appliesRiderChance: 1 means the active element's own rider lands every cast -- here Fire's Burning", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "passing_strike", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "passing_strike"));
  const enemy = sb.G("activeEnemySlot")(s.combat);
  return { pass: !!(enemy.statuses && enemy.statuses.burning), statuses: enemy.statuses };
});

// ---- First Move (passive) ----
record("FIRST-MOVE-FORCES-ACTS-FIRST-ONLY-IN-ROUND-1-01", "buildInitiativeOrder's player entry is actsFirst when actionCounter === 1, not otherwise", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "first_move", 1);
  s.combat.player.actionCounter = 1;
  const order1 = sb.G("buildInitiativeOrder")(s);
  const playerEntry1 = order1.find((e) => e.kind === "player");

  s.combat.player.actionCounter = 2;
  const order2 = sb.G("buildInitiativeOrder")(s);
  const playerEntry2 = order2.find((e) => e.kind === "player");
  return { pass: playerEntry1.actsFirst === true && playerEntry2.actsFirst === false, round1: playerEntry1.actsFirst, round2: playerEntry2.actsFirst };
});
record("FIRST-MOVE-RANK-2-ADDS-10-PERCENT-DAMAGE-IN-ROUND-1-ONLY-01", "the rank 2 modifier fires only while actionCounter === 1", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").bruise.find((t) => t.id === "slipstream").nodes.find((n) => n.id === "first_move");
  const entry = tree.modifiers[0];
  const s1 = freshBruiseInCombat(sb, "fire", 20);
  learn(s1, "first_move", 2);
  s1.combat.player.actionCounter = 1;
  const round1Value = entry.value({ holder: s1 });
  s1.combat.player.actionCounter = 2;
  const round2Value = entry.value({ holder: s1 });
  return { pass: round1Value === 0.10 && round2Value === 0, round1Value, round2Value };
});
record("FIRST-MOVE-RANK-1-HAS-NO-DAMAGE-BONUS-01", "rank 1 (no +10%) returns 0 even in round 1", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").bruise.find((t) => t.id === "slipstream").nodes.find((n) => n.id === "first_move");
  const entry = tree.modifiers[0];
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "first_move", 1);
  s.combat.player.actionCounter = 1;
  return { pass: entry.value({ holder: s }) === 0 };
});

// ---- Hard to Pin (passive) ----
record("HARD-TO-PIN-GRANTS-IMMUNITY-TO-ROOTED-SLOWED-PINNED-01", "learning the node adds all 3 ids to state.statusImmune via the real learnNode", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  s.abilityPoints = 20; // makePlayer doesn't grant level-appropriate ability points -- same pre-existing limitation other ledger files already work around
  sb.G("learnNode")(s, "bruise", "slipstream", "quickstep");
  sb.G("learnNode")(s, "bruise", "slipstream", "quickstep");
  sb.G("learnNode")(s, "bruise", "slipstream", "quickstep");
  sb.G("learnNode")(s, "bruise", "slipstream", "slip");
  sb.G("learnNode")(s, "bruise", "slipstream", "slip");
  sb.G("learnNode")(s, "bruise", "slipstream", "fleetfoot_escape");
  sb.G("learnNode")(s, "bruise", "slipstream", "fleetfoot_escape");
  sb.G("learnNode")(s, "bruise", "slipstream", "passing_strike");
  sb.G("learnNode")(s, "bruise", "slipstream", "passing_strike");
  sb.G("learnNode")(s, "bruise", "slipstream", "passing_strike");
  const result = sb.G("learnNode")(s, "bruise", "slipstream", "hard_to_pin");
  return { pass: result.ok && ["rooted", "slowed", "pinned"].every((id) => s.statusImmune.includes(id)), ok: result.ok, statusImmune: s.statusImmune };
});

// ---- Blur (passive) ----
record("BLUR-GRANTS-AGILITY-BUFF-AFTER-A-ROW-CHANGE-BY-RANK-01", "rank 3 (+20 Agility) grants more than rank 1 (+10 Agility), each set to survive exactly one more beginTurn tick", () => {
  const sb = buildSandbox(true);
  const s1 = freshBruiseInCombat(sb, "fire", 20);
  learn(s1, "blur", 1);
  s1.combat.player.position = "F1";
  sb.G("performPlayerRowChange")(s1);
  const amount1 = s1.combat.player.playerBuffs.agi.amount;
  const turns1 = s1.combat.player.playerBuffs.agi.turns;

  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2, "fire", 20);
  learn(s2, "blur", 3);
  s2.combat.player.position = "F1";
  sb2.G("performPlayerRowChange")(s2);
  const amount2 = s2.combat.player.playerBuffs.agi.amount;
  const turns2 = s2.combat.player.playerBuffs.agi.turns;
  return { pass: amount1 === 10 && amount2 === 20 && turns1 === 2 && turns2 === 2, amount1, amount2, turns1, turns2 };
});
record("BLUR-DOES-NOTHING-UNLEARNED-01", "with Blur at rank 0, a row change grants no Agility buff", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  s.combat.player.position = "F1";
  sb.G("performPlayerRowChange")(s);
  return { pass: !s.combat.player.playerBuffs.agi, buff: s.combat.player.playerBuffs.agi };
});
// Bug fix (2 Jan 2027), Bug 86: Passing Strike's own changesRow dispatch
// (useTreeAbility) calls performPlayerRowChange before THIS SAME cast's
// own beginTurn call -- a turns:1 buff (the pre-fix value) is ticked to
// 0 and deleted by that very call, before the player's next action ever
// sees it. The real end-to-end proof: the buff must still be present
// (and effectivePlayerAgility-visible) through the next action's own
// beginTurn-then-resolution cycle, then gone one action after that --
// same shape as mage_spellblade_ledger.js's FLICKER-STEP-AGILITY-
// SURVIVES... test for the identical defect (Bug 74).
record("BLUR-AGILITY-SURVIVES-PASSING-STRIKES-OWN-CAST-AND-ONE-MORE-ACTION-01", "casting Passing Strike (which changes rows internally) leaves the Blur buff live through the very next action, then gone", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "passing_strike", 1);
  learn(s, "blur", 1);
  s.combat.player.position = "F1";
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "passing_strike"));
  const buffRightAfterCast = s.combat.player.playerBuffs.agi;
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  const buffAfterNextAction = s.combat.player.playerBuffs.agi;
  const agiDuringNextAction = sb.G("effectivePlayerAgility")(s);
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  const buffAfterSecondAction = s.combat.player.playerBuffs.agi;
  return {
    pass: !!buffRightAfterCast && !!buffAfterNextAction && buffAfterNextAction.amount === 10 && agiDuringNextAction >= s.agility + 10 && !buffAfterSecondAction,
    buffRightAfterCast, buffAfterNextAction, agiDuringNextAction, baseAgility: s.agility, buffAfterSecondAction,
  };
});
record("BLUR-AGILITY-VIA-SHIFT-SURVIVES-THE-NEXT-ACTIONS-OWN-BEGINTURN-TICK-01", "the free \"shift\" verb's own Blur grant (useShift, which never calls beginTurn itself) is still live through the player's next real action, then gone", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "blur", 2);
  s.combat.player.goneInTheMistTurnsLeft = 5;
  s.combat.player.position = "F1";
  sb.G("useShift")(s);
  const buffRightAfterShift = s.combat.player.playerBuffs.agi;
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  const buffAfterNextAction = s.combat.player.playerBuffs.agi;
  const agiDuringNextAction = sb.G("effectivePlayerAgility")(s);
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  const buffAfterSecondAction = s.combat.player.playerBuffs.agi;
  return {
    pass: !!buffRightAfterShift && !!buffAfterNextAction && buffAfterNextAction.amount === 15 && agiDuringNextAction >= s.agility + 15 && !buffAfterSecondAction,
    buffRightAfterShift, buffAfterNextAction, agiDuringNextAction, baseAgility: s.agility, buffAfterSecondAction,
  };
});

// ---- Gone in the Mist (capstone) ----
record("GONE-IN-THE-MIST-GRANTS-CONCEALED-AND-A-TURN-WINDOW-BY-RANK-01", "rank 2 (3 rounds -- doc says 2, turnsByRank: [1,2] means rank 2 is 2 rounds) grants more rounds than rank 1", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "gone_in_the_mist", 2);
  sb.G("useTreeUtilityAbility")(s, "gone_in_the_mist");
  return { pass: s.combat.player.goneInTheMistTurnsLeft === 2 && s.combat.player.concealed === true, turnsLeft: s.combat.player.goneInTheMistTurnsLeft, concealed: s.combat.player.concealed };
});
record("GONE-IN-THE-MIST-RANK-1-LASTS-1-ROUND-NOT-2-01", "turnsByRank: [1, 2] -- rank 1 grants exactly 1 round", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "gone_in_the_mist", 1);
  sb.G("useTreeUtilityAbility")(s, "gone_in_the_mist");
  return { pass: s.combat.player.goneInTheMistTurnsLeft === 1, turnsLeft: s.combat.player.goneInTheMistTurnsLeft };
});
record("GONE-IN-THE-MIST-EXPIRY-CLEARS-CONCEALED-01", "when the window naturally ends (beginTurn's own decrement), concealed clears", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  s.combat.player.goneInTheMistTurnsLeft = 1;
  s.combat.player.concealed = true;
  sb.G("beginTurn")(s);
  return { pass: s.combat.player.goneInTheMistTurnsLeft === 0 && s.combat.player.concealed === false, turnsLeft: s.combat.player.goneInTheMistTurnsLeft, concealed: s.combat.player.concealed };
});
record("GONE-IN-THE-MIST-ATTACKING-DOES-NOT-BREAK-CONCEALMENT-01", "a basic attack during the window leaves concealed true (only a taunt or Aunel's own buff-consumption clears it)", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  s.combat.player.goneInTheMistTurnsLeft = 2;
  s.combat.player.concealed = true;
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  return { pass: s.combat.player.concealed === true, concealed: s.combat.player.concealed };
});
record("SHIFT-VERB-MOVES-THE-PLAYER-FOR-FREE-WHILE-THE-WINDOW-IS-ACTIVE-01", "useShift moves the player without consuming a turn or touching cooldowns", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  s.combat.player.goneInTheMistTurnsLeft = 1;
  s.combat.player.position = "F3";
  const turnTakenBefore = s.combat.turnTaken;
  sb.G("useShift")(s);
  return { pass: s.combat.player.position === "B3" && s.combat.turnTaken === turnTakenBefore, position: s.combat.player.position, turnTaken: s.combat.turnTaken };
});
record("SHIFT-VERB-DOES-NOTHING-OUTSIDE-THE-WINDOW-01", "useShift refuses when goneInTheMistTurnsLeft is 0", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  s.combat.player.position = "F3";
  sb.G("useShift")(s);
  return { pass: s.combat.player.position === "F3", position: s.combat.player.position };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
