// Warrior, Bulwark (23 Dec): the first real class tree. Covers tier
// gate reachability (structural, mirroring M8's own audit) plus all 3
// actives (Shield Slam, Challenge, Hold Fast) and the tree's 2 passive
// reactions (Interpose, The Last Wall), per the governing instruction
// ("each tree's tests cover its tier gates and every active").
// Shield Training/Punishing Block/Steadfast (plain passives) get
// direct coverage too, since every one of Bulwark's new generic
// engine primitives (isWieldingShield, atkPctByRank, requiresShield,
// singleTauntCreature, incomingDmgReductionPct, the Punishing Block
// counter, statusImmune, the ally-protection hooks) is exercised by at
// least one test here.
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

// Directly sets a node's rank the same way learnNode's own first-rank
// side effects do (passives/statusImmune), bypassing ability-point
// spend and prereq/tier navigation -- the Framework's own tests
// (atframework_step*) already cover that process generically; these
// tests are about each ability's OWN behavior once learned.
function learnBulwarkNode(sb, s, nodeId, rank) {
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
  return s;
}
function equipShield(sb, s) {
  s.equipment.offhand = "a legion-issue shield";
  s.recomputeStats(false);
}

// ---- Tier gates (structural, same shape M8's own audit checks) ----
record("BULWARK-TOTAL-POINTS-MATCH-DOC-18-01", "Bulwark's 8 nodes sum to 18 points to master, exactly matching the doc", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").warrior.find((t) => t.id === "bulwark");
  const total = tree.nodes.reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: total === 18, total };
});
record("BULWARK-EVERY-TIER-GATE-IS-REACHABLE-BY-REAL-SPENDING-01", "each tier gate (3/8/14) is reachable by real points spent in strictly lower tiers, not just a structural sum across an exclusive pair", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").warrior.find((t) => t.id === "bulwark");
  const gates = sb.G("TREE_TIER_GATES");
  const below = (tier) => tree.nodes.filter((n) => n.tier < tier).reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: below(2) >= gates[2] && below(3) >= gates[3] && below(4) >= gates[4], tier2: below(2), tier3: below(3), tier4: below(4) };
});

// ---- Shield Training (passive) ----
record("SHIELD-TRAINING-BOOSTS-DEFENSE-ONLY-WITH-SHIELD-01", "Shield Training's +5/10/15% Defense only applies while a shield is equipped in the offhand", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  s.recomputeStats(false);
  const baseline = s.def;
  learnBulwarkNode(sb, s, "shield_training", 3);
  s.recomputeStats(false);
  const noShieldDef = s.def;
  equipShield(sb, s);
  const withShieldDef = s.def;
  return { pass: noShieldDef === baseline && withShieldDef > noShieldDef, baseline, noShieldDef, withShieldDef };
});
// Bug fix (31 Dec 2026): this used to read raw s.def right after
// recomputeStats, relying on recomputeStats baking Shield Training's
// own statMultiplier into the cached stat (Bug 10 -- that same bake
// compounded on every later recomputeStats call, e.g. every kill,
// instead of staying a flat 5/10/15%). s.def is now intentionally left
// as the pure, unmultiplied stat; effectivePlayerDef is the one place
// that applies this multiplier, live, every read -- matching
// Throw Caution's own existing test shape (berserker ledger).
record("SHIELD-TRAINING-RANK-SCALES-5-10-15-PERCENT-01", "each rank of Shield Training adds exactly 5% more Defense while shielded", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipShield(sb, s);
  const effectivePlayerDef = sb.G("effectivePlayerDef");
  const base = effectivePlayerDef(s);
  learnBulwarkNode(sb, s, "shield_training", 1);
  const r1 = effectivePlayerDef(s);
  s.learnedNodes.shield_training = 3;
  const r3 = effectivePlayerDef(s);
  return { pass: r1 === Math.round(base * 1.05) && r3 === Math.round(base * 1.15), base, r1, r3 };
});
// Bug 10: recomputeStats runs on every kill (resolveKill, combat.js)
// and several other mid-game triggers. It used to re-bake Shield
// Training's statMultiplier on top of an already-multiplied
// state.def every single time, compounding it further with each call
// instead of staying a flat +15% -- verified here by calling
// recomputeStats several more times (standing in for several kills in
// one fight) and confirming effectivePlayerDef's own result never moves.
record("SHIELD-TRAINING-DOES-NOT-COMPOUND-ACROSS-REPEATED-STAT-REFRESHES-01", "several more recomputeStats calls (standing in for several kills in one fight) leave effectivePlayerDef's +15% exactly where it was, not shrinking/growing further", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipShield(sb, s);
  learnBulwarkNode(sb, s, "shield_training", 3);
  const effectivePlayerDef = sb.G("effectivePlayerDef");
  const afterFirstRecompute = effectivePlayerDef(s);
  s.recomputeStats(false); s.recomputeStats(false); s.recomputeStats(false);
  const afterThreeMoreRecomputes = effectivePlayerDef(s);
  return { pass: afterFirstRecompute === afterThreeMoreRecomputes, afterFirstRecompute, afterThreeMoreRecomputes };
});

// ---- Shield Slam (active) ----
record("SHIELD-SLAM-REQUIRES-SHIELD-01", "Shield Slam refuses to fire without a shield equipped, and costs no turn/cooldown", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnBulwarkNode(sb, s, "shield_slam", 1);
  const lines = sb.G("useTreeAbility")(s, "shield_slam");
  return { pass: lines.some((l) => /needs a shield/i.test(l)) && !s.combat.turnTaken && (s.combat.cooldowns.shield_slam || 0) === 0, lines };
});
record("SHIELD-SLAM-DAMAGE-TYPE-IS-ALWAYS-BLUNT-01", "resolveDamageType returns blunt for Shield Slam's action def regardless of the wielded weapon's own type", () => {
  const sb = buildSandbox(true);
  const def = sb.G("getActionDef")("shield_slam");
  const resolved = sb.G("resolveDamageType")(def, "slashing", null);
  return { pass: resolved === "blunt", resolved };
});
function withForcedHit(sb, fn) {
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => true;");
  try { return fn(); } finally { sb.G("attackConnects = __savedAttackConnects;"); }
}
// buildSandbox runs the engine in a vm context with its OWN standalone
// Math (ctx.Math, not the real Node global) -- overwriting the real
// Math.random from here never reaches code running inside the
// sandbox. Same string-eval trick as withForcedHit above, applied to
// Math.random instead of attackConnects.
function withFixedRandom(sb, value, fn) {
  sb.G(`__savedRandom = Math.random; Math.random = () => ${value};`);
  try { return fn(); } finally { sb.G("Math.random = __savedRandom;"); }
}
record("SHIELD-SLAM-CASTS-SETS-3-ROUND-COOLDOWN-AND-APPLIES-STAGGER-RANK1-01", "a successful rank-1 Shield Slam sets a 3-round cooldown and applies Stagger for 2 rounds (chance:1, always)", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipShield(sb, s);
  learnBulwarkNode(sb, s, "shield_slam", 1);
  const lines = withForcedHit(sb, () => sb.G("useTreeAbility")(s, "shield_slam"));
  const slot = sb.G("activeEnemySlot")(s.combat);
  const stagger = slot.statuses && slot.statuses.stagger;
  return { pass: s.combat.cooldowns.shield_slam === 3 && !!stagger && stagger.turnsLeft === 2, lines, cooldown: s.combat.cooldowns.shield_slam, stagger };
});
record("SHIELD-SLAM-RANK2-STAGGER-LASTS-3-ROUNDS-01", "rank 2's Stagger lasts 3 rounds (confirmed with Tyler -- the doc's own 'longer Stagger' left no number)", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipShield(sb, s);
  learnBulwarkNode(sb, s, "shield_slam", 2);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "shield_slam"));
  const slot = sb.G("activeEnemySlot")(s.combat);
  const stagger = slot.statuses && slot.statuses.stagger;
  return { pass: !!stagger && stagger.turnsLeft === 3, stagger };
});

// ---- Challenge (active) ----
record("CHALLENGE-RANK1-TAUNTS-ONLY-THE-ACTIVE-ENEMY-01", "Challenge rank 1 pins the single-target taunt to the current enemy, leaving the blanket taunt untouched", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnBulwarkNode(sb, s, "challenge", 1);
  const creature = sb.G("getCombatCreature")(s);
  sb.G("useTreeAbility")(s, "challenge");
  return {
    pass: s.combat.player.singleTauntCreature === creature && s.combat.player.singleTauntTurnsLeft === 2 && s.combat.player.tauntTurnsLeft === 0,
    singleTauntCreature: s.combat.player.singleTauntCreature === creature, singleTauntTurnsLeft: s.combat.player.singleTauntTurnsLeft, tauntTurnsLeft: s.combat.player.tauntTurnsLeft,
  };
});
record("CHALLENGE-RANK2-TAUNTS-EVERY-ENEMY-01", "Challenge rank 2 sets the blanket taunt (tauntTurnsLeft) instead of the single-target one", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnBulwarkNode(sb, s, "challenge", 2);
  sb.G("useTreeAbility")(s, "challenge");
  return { pass: s.combat.player.tauntTurnsLeft === 2 && s.combat.player.singleTauntCreature === null, tauntTurnsLeft: s.combat.player.tauntTurnsLeft, singleTauntCreature: s.combat.player.singleTauntCreature };
});
record("CHALLENGE-SETS-4-ROUND-COOLDOWN-AND-NEEDS-NO-SHIELD-01", "Challenge works with no shield equipped and sets a 4-round cooldown", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnBulwarkNode(sb, s, "challenge", 1);
  const lines = sb.G("useTreeAbility")(s, "challenge");
  return { pass: s.combat.cooldowns.challenge === 4 && !lines.some((l) => /needs a shield/i.test(l)), cooldown: s.combat.cooldowns.challenge, lines };
});
record("CHALLENGE-SINGLE-TAUNT-PINS-ENEMY-ATTACKS-01", "with Challenge rank 1 active, pickEnemyAttackTarget forces the pinned creature's own attacks onto the player, every time", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  const creature = sb.G("getCombatCreature")(s);
  s.combat.player.singleTauntCreature = creature;
  s.combat.player.singleTauntTurnsLeft = 2;
  const pick = sb.G("pickEnemyAttackTarget");
  const results = [];
  for (let i = 0; i < 20; i++) results.push(pick(s, "melee", creature));
  return { pass: results.every((r) => r.kind === "player"), sample: results[0] };
});

// ---- Hold Fast (active) ----
record("HOLD-FAST-REQUIRES-SHIELD-01", "Hold Fast refuses to fire without a shield equipped", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnBulwarkNode(sb, s, "hold_fast", 1);
  const lines = sb.G("useTreeAbility")(s, "hold_fast");
  return { pass: lines.some((l) => /needs a shield/i.test(l)) && !s.combat.turnTaken, lines };
});
record("HOLD-FAST-RANK1-GRANTS-20-10-PERCENT-FOR-2-ROUNDS-01", "Hold Fast rank 1 grants the player 20% incoming-damage reduction, living allies 10%, for 2 rounds, and sets a 5-round cooldown", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipShield(sb, s);
  const ally = s.recruitAlly("kessa");
  sb.G("recomputeAllyStats")(ally, 20);
  learnBulwarkNode(sb, s, "hold_fast", 1);
  sb.G("useTreeAbility")(s, "hold_fast");
  const selfBuff = s.combat.player.playerBuffs.incomingDmgReductionPct;
  const allyBuff = ally.buffs.incomingDmgReductionPct;
  return {
    pass: selfBuff && selfBuff.amount === 0.2 && selfBuff.turns === 2 && allyBuff && allyBuff.amount === 0.1 && allyBuff.turns === 2 && s.combat.cooldowns.hold_fast === 5,
    selfBuff, allyBuff, cooldown: s.combat.cooldowns.hold_fast,
  };
});
record("HOLD-FAST-RANK2-GRANTS-30-15-PERCENT-01", "Hold Fast rank 2 grants 30% self / 15% ally", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipShield(sb, s);
  const ally = s.recruitAlly("kessa");
  sb.G("recomputeAllyStats")(ally, 20);
  learnBulwarkNode(sb, s, "hold_fast", 2);
  sb.G("useTreeAbility")(s, "hold_fast");
  const selfBuff = s.combat.player.playerBuffs.incomingDmgReductionPct;
  const allyBuff = ally.buffs.incomingDmgReductionPct;
  return { pass: selfBuff.amount === 0.3 && allyBuff.amount === 0.15, selfBuff, allyBuff };
});
record("HOLD-FAST-MITIGATION-ENTRY-REDUCES-INCOMING-DAMAGE-RATIO-01", "the registered calculateDamage.incoming entry reads incomingDmgReductionPct generically and returns the 1-pct ratio for player and ally alike", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  const entry = sb.G("MODIFIERS")["tree:bulwark:hold_fast_mitigation"];
  s.combat.player.playerBuffs.incomingDmgReductionPct = { amount: 0.2, turns: 2 };
  const playerRatio = entry.value({ holder: s, role: "player" });
  const ally = { buffs: { incomingDmgReductionPct: { amount: 0.1, turns: 2 } } };
  const allyRatio = entry.value({ holder: ally, role: "ally" });
  return { pass: playerRatio === 0.8 && allyRatio === 0.9, playerRatio, allyRatio };
});

// ---- Punishing Block (passive, reacts to Challenge) ----
record("PUNISHING-BLOCK-GAIN-BEHAVIOR-IS-A-PURE-INCREMENT-01", "the gain-side behavior itself always adds a stack when called -- the Challenge-active gate lives entirely in the node's own registered `when`, tested next", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  const gain = sb.G("MODIFIER_BEHAVIORS").punishingBlockGainOnHit;
  gain({ holder: s });
  const afterOne = s.combat.player.punishingBlockStacks;
  gain({ holder: s });
  const afterTwo = s.combat.player.punishingBlockStacks;
  return { pass: afterOne === 1 && afterTwo === 2, afterOne, afterTwo };
});
record("PUNISHING-BLOCK-NODE-WHEN-GATES-ON-CHALLENGE-ACTIVE-01", "Punishing Block's own registered `when` only passes while tauntTurnsLeft or singleTauntTurnsLeft is active", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  const entry = sb.G("MODIFIERS")["tree:warrior:bulwark:punishing_block:0"];
  const ctxBase = { role: "player", edmg: 10, holder: s };
  const withoutChallenge = entry.when(ctxBase);
  s.combat.player.singleTauntTurnsLeft = 2;
  const withSingleChallenge = entry.when(ctxBase);
  return { pass: withoutChallenge === false && withSingleChallenge === true, withoutChallenge, withSingleChallenge };
});
record("PUNISHING-BLOCK-STACKS-CAP-AT-3-01", "gainCounter caps Punishing Block's stacks at 3 no matter how many hits land", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  const gain = sb.G("MODIFIER_BEHAVIORS").punishingBlockGainOnHit;
  for (let i = 0; i < 6; i++) gain({ holder: s });
  return { pass: s.combat.player.punishingBlockStacks === 3, stacks: s.combat.player.punishingBlockStacks };
});
record("PUNISHING-BLOCK-CONSUMED-ON-NEXT-OUTGOING-BY-RANK-01", "the consuming behavior spends every stack on the next outgoing hit, scaling by rank (10/15/20% per stack), and resets stacks to 0", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  s.combat.player.punishingBlockStacks = 2;
  s.learnedNodes.punishing_block = 2;
  const consume = sb.G("MODIFIER_BEHAVIORS").punishingBlockConsumeOnOutgoing;
  const increment = consume({ holder: s });
  return { pass: Math.abs(increment - 0.3) < 1e-9 && s.combat.player.punishingBlockStacks === 0, increment, stacksAfter: s.combat.player.punishingBlockStacks };
});

// ---- Steadfast (passive) ----
record("STEADFAST-GRANTS-STAGGER-AND-FEAR-IMMUNITY-01", "learning Steadfast populates state.statusImmune with stagger and fear", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  learnBulwarkNode(sb, s, "steadfast", 1);
  return { pass: s.statusImmune.includes("stagger") && s.statusImmune.includes("fear"), statusImmune: s.statusImmune };
});
record("STEADFAST-RESPEC-CLEARS-THE-IMMUNITY-01", "respecAbilityTrees clears statusImmune along with passives/learnedNodes", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  learnBulwarkNode(sb, s, "steadfast", 1);
  sb.G("respecAbilityTrees")(s);
  return { pass: s.statusImmune.length === 0, statusImmune: s.statusImmune };
});

// ---- Interpose (passive reaction) ----
record("INTERPOSE-REQUIRES-SHIELD-01", "Interpose never fires without a shield equipped, even if the chance roll would otherwise succeed", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnBulwarkNode(sb, s, "interpose", 3);
  const ally = s.recruitAlly("kessa");
  sb.G("recomputeAllyStats")(ally, 20);
  const result = withFixedRandom(sb, 0, () => sb.G("PIPELINE_HOOKS").bulwarkInterpose({ state: s, ally, edmg: 20 }));
  return { pass: result.dmg === 20 && result.lines.length === 0, result };
});
record("INTERPOSE-TRIGGERS-AND-REDIRECTS-TO-PLAYER-DEFENSE-01", "a successful Interpose zeroes the ally's incoming damage and instead reduces the player's own health by a Defense-remitigated amount", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipShield(sb, s);
  learnBulwarkNode(sb, s, "interpose", 3);
  const ally = s.recruitAlly("kessa");
  sb.G("recomputeAllyStats")(ally, 20);
  const healthBefore = s.health;
  // guarantees the 30% rank-3 chance succeeds
  const result = withFixedRandom(sb, 0, () => sb.G("PIPELINE_HOOKS").bulwarkInterpose({ state: s, ally, edmg: 20 }));
  return { pass: result.dmg === 0 && s.health < healthBefore && s.combat.player.interposeUsedThisRound === true, result, healthBefore, healthAfter: s.health };
});
record("INTERPOSE-ONCE-PER-ROUND-01", "a second Interpose chance this same round never fires again, even forcing the roll to succeed", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipShield(sb, s);
  learnBulwarkNode(sb, s, "interpose", 3);
  s.combat.player.interposeUsedThisRound = true;
  const ally = s.recruitAlly("kessa");
  sb.G("recomputeAllyStats")(ally, 20);
  const result = withFixedRandom(sb, 0, () => sb.G("PIPELINE_HOOKS").bulwarkInterpose({ state: s, ally, edmg: 20 }));
  return { pass: result.dmg === 20 && result.lines.length === 0, result };
});
record("INTERPOSE-RESETS-EACH-ROUND-01", "resolveSpeedInitiative (the per-round reset point) clears interposeUsedThisRound", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  s.combat.player.interposeUsedThisRound = true;
  const creature = sb.G("getCombatCreature")(s);
  sb.G("resolveSpeedInitiative")(s, creature);
  return { pass: s.combat.player.interposeUsedThisRound === false };
});
record("INTERPOSE-REDIRECT-IS-HALF-OF-THE-DEFENSE-REMITIGATED-HIT-01", "Tyler, 26 Dec Player Abilities memo: a full-damage redirect made Bulwark worse than not taking Interpose at all -- the actual Health loss is now ~half of interposeRedirectedDamage's own un-halved result, matching The Last Wall's own 0.5 multiplier", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipShield(sb, s);
  learnBulwarkNode(sb, s, "interpose", 3);
  const ally = s.recruitAlly("kessa");
  sb.G("recomputeAllyStats")(ally, 20);
  const unhalved = sb.G("interposeRedirectedDamage")(s, ally, 20);
  const healthBefore = s.health;
  const result = withFixedRandom(sb, 0, () => sb.G("PIPELINE_HOOKS").bulwarkInterpose({ state: s, ally, edmg: 20 }));
  const actualLoss = healthBefore - s.health;
  const expected = Math.max(1, Math.round(unhalved * 0.5));
  return { pass: result.dmg === 0 && actualLoss === expected && actualLoss < unhalved, result, unhalved, expected, actualLoss };
});
record("INTERPOSE-REDIRECT-NOW-COUNTS-HOLD-FASTS-OWN-DAMAGE-REDUCTION-01", "Tyler, 26 Dec Player Abilities memo's coder note: a redirected hit used to go straight to applyPlayerDamage, skipping Hold Fast's own incomingMitigation bucket entirely -- it now counts, same as every other hit on the player", () => {
  const sb = buildSandbox(true);
  const sPlain = freshWarriorInCombat(sb, 20);
  equipShield(sb, sPlain);
  learnBulwarkNode(sb, sPlain, "interpose", 3);
  const allyPlain = sPlain.recruitAlly("kessa");
  sb.G("recomputeAllyStats")(allyPlain, 20);
  const beforePlain = sPlain.health;
  withFixedRandom(sb, 0, () => sb.G("PIPELINE_HOOKS").bulwarkInterpose({ state: sPlain, ally: allyPlain, edmg: 20 }));
  const lossPlain = beforePlain - sPlain.health;

  const sHeld = freshWarriorInCombat(sb, 20);
  equipShield(sb, sHeld);
  learnBulwarkNode(sb, sHeld, "interpose", 3);
  const allyHeld = sHeld.recruitAlly("kessa");
  sb.G("recomputeAllyStats")(allyHeld, 20);
  sHeld.combat.player.playerBuffs.incomingDmgReductionPct = { amount: 0.2, turns: 2 };
  const beforeHeld = sHeld.health;
  withFixedRandom(sb, 0, () => sb.G("PIPELINE_HOOKS").bulwarkInterpose({ state: sHeld, ally: allyHeld, edmg: 20 }));
  const lossHeld = beforeHeld - sHeld.health;
  return { pass: lossHeld < lossPlain, lossPlain, lossHeld };
});

// ---- The Last Wall (capstone, passive reaction) ----
record("LAST-WALL-DOES-NOTHING-IF-THE-ALLY-WOULDNT-FALL-01", "The Last Wall only intercepts a hit that would actually drop the ally to 0 or below -- a survivable hit passes through untouched", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipShield(sb, s);
  learnBulwarkNode(sb, s, "the_last_wall", 1);
  const ally = s.recruitAlly("kessa");
  sb.G("recomputeAllyStats")(ally, 20);
  ally.health = 50;
  const result = sb.G("PIPELINE_HOOKS").bulwarkLastWall({ state: s, ally, edmg: 20 });
  return { pass: result.dmg === 20 && result.lines.length === 0 && (s.combat.player.lastWallUsesThisCombat || 0) === 0, result };
});
record("LAST-WALL-REDIRECTS-AT-HALF-DAMAGE-AND-CHALLENGES-EVERYONE-01", "a fall-causing hit is fully redirected to the player at 50% damage, and every enemy is taunted for 1 round", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipShield(sb, s);
  learnBulwarkNode(sb, s, "the_last_wall", 1);
  const ally = s.recruitAlly("kessa");
  sb.G("recomputeAllyStats")(ally, 20);
  ally.health = 15;
  const healthBefore = s.health;
  const result = sb.G("PIPELINE_HOOKS").bulwarkLastWall({ state: s, ally, edmg: 20 });
  return {
    pass: result.dmg === 0 && s.health === healthBefore - 10 && s.combat.player.lastWallUsesThisCombat === 1 && s.combat.player.tauntTurnsLeft === 1,
    result, healthBefore, healthAfter: s.health, tauntTurnsLeft: s.combat.player.tauntTurnsLeft,
  };
});
record("LAST-WALL-RANK1-ONCE-PER-FIGHT-RANK2-TWICE-01", "rank 1 allows exactly one save per fight; rank 2 allows a second", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipShield(sb, s);
  learnBulwarkNode(sb, s, "the_last_wall", 1);
  const ally = s.recruitAlly("kessa");
  sb.G("recomputeAllyStats")(ally, 20);
  ally.health = 15;
  sb.G("PIPELINE_HOOKS").bulwarkLastWall({ state: s, ally, edmg: 20 });
  ally.health = 15;
  const second = sb.G("PIPELINE_HOOKS").bulwarkLastWall({ state: s, ally, edmg: 20 });
  s.learnedNodes.the_last_wall = 2;
  const third = sb.G("PIPELINE_HOOKS").bulwarkLastWall({ state: s, ally, edmg: 20 });
  return { pass: second.dmg === 20 && third.dmg === 0, second, third };
});
record("LAST-WALL-REDIRECT-NOW-COUNTS-HOLD-FASTS-OWN-DAMAGE-REDUCTION-01", "Tyler, 26 Dec Player Abilities memo's coder note (same fix as Interpose's own entry above): the redirected half-hit used to go straight to applyPlayerDamage, skipping Hold Fast's own incomingMitigation bucket -- it now counts", () => {
  const sb = buildSandbox(true);
  const sPlain = freshWarriorInCombat(sb, 20);
  equipShield(sb, sPlain);
  learnBulwarkNode(sb, sPlain, "the_last_wall", 1);
  const allyPlain = sPlain.recruitAlly("kessa");
  sb.G("recomputeAllyStats")(allyPlain, 20);
  allyPlain.health = 15;
  const beforePlain = sPlain.health;
  sb.G("PIPELINE_HOOKS").bulwarkLastWall({ state: sPlain, ally: allyPlain, edmg: 20 });
  const lossPlain = beforePlain - sPlain.health;

  const sHeld = freshWarriorInCombat(sb, 20);
  equipShield(sb, sHeld);
  learnBulwarkNode(sb, sHeld, "the_last_wall", 1);
  const allyHeld = sHeld.recruitAlly("kessa");
  sb.G("recomputeAllyStats")(allyHeld, 20);
  allyHeld.health = 15;
  sHeld.combat.player.playerBuffs.incomingDmgReductionPct = { amount: 0.2, turns: 2 };
  const beforeHeld = sHeld.health;
  sb.G("PIPELINE_HOOKS").bulwarkLastWall({ state: sHeld, ally: allyHeld, edmg: 20 });
  const lossHeld = beforeHeld - sHeld.health;
  return { pass: lossPlain === 10 && lossHeld < lossPlain, lossPlain, lossHeld };
});

// Bug fix (1 Jan 2027), Bug 40: every test above calls
// PIPELINE_HOOKS.bulwarkInterpose/bulwarkLastWall directly -- they
// never exercise applyAndReact's own ally-target branch (pipeline.js),
// the CALLER that dispatches those hooks and, until this fix, never
// checked afterward whether the redirect it just ran had dropped the
// player's own Health to 0. This test goes through the real entry
// point an enemy's attack on an ally actually uses
// (resolveEnemyAttackOnAlly), so the fix's own call site is the one
// under test, not the hook in isolation.
record("LAST-WALL-REDIRECT-THAT-TAKES-THE-PLAYERS-LAST-HEALTH-DOWNS-THEM-RIGHT-THEN-01", "a Last Wall redirect that drops the player's own Health to 0 calls resolvePlayerDefeatOrDowned immediately, same as any other lethal hit on the player -- it doesn't leave them standing at 0 Health until some later event happens to notice", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipShield(sb, s);
  learnBulwarkNode(sb, s, "the_last_wall", 1);
  const ally = s.recruitAlly("kessa");
  sb.G("recomputeAllyStats")(ally, 20);
  ally.health = 1; // any positive hit drops her to <= 0, guaranteeing the redirect fires
  s.health = 1; // any redirected loss (always >= 1, per bulwarkLastWall's own Math.max(1, ...)) drops the player to <= 0
  const creature = sb.G("getCombatCreature")(s);
  const result = withFixedRandom(sb, 0.5, () => withForcedHit(sb, () => sb.G("resolveEnemyAttackOnAlly")(s, creature, ally, null, { accBonus: 0, dmgMultBonus: 1 })));
  return {
    pass: s.health <= 0 && s.playerDowned === true && !!s.combat && s.combat.player.lastWallUsesThisCombat === 1 && ally.health === 1,
    health: s.health, playerDowned: s.playerDowned, hasCombat: !!s.combat, allyHealth: ally.health, lines: result.lines,
  };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
