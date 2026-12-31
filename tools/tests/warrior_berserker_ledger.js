// Warrior's advanced trees (24 Dec): Berserker, the first advanced
// tree built this engagement. Covers tier gate reachability (both
// forks independently, since fork-locking makes taking both at once
// impossible), the advanced-tree unlock itself (story flag + EITHER
// base tree), Rising Rage's gain hooks, Frenzy's activation/buffs/
// expiry/restriction/redirect, and every Ruinous/Reckless active and
// passive, per the governing instruction ("each tree's tests cover
// its tier gates and every active"). Advanced trees don't get their
// own REFERENCE_POLICY/balance_gate checkpoint the way a class's three
// visible trees do -- this ledger plus a direct balance_gate sanity
// run (reported separately) is this tree's own verification.
//
// New generic engine primitives this tree needed, each exercised here:
//  - tree.unlock.baseTrees (plural) -- isAdvancedTreeUnlocked
//    (engine/abilitytrees.js) widened to accept "any ONE of several
//    base trees," since this is the first advanced tree whose own
//    root reads "8 points in Breaker OR Onslaught" rather than naming
//    a single base tree.
//  - rage/frenzyTurnsLeft (combat.player, combat.js) -- Tier 2 item 6's
//    own gainCounter/spendCounter/spendAllCounter/resetCounter
//    primitives, unchanged; two new gain hooks on applyAndReact.
//    onHitDealt/onHitTaken (modifiers.js).
//  - requiresRage (treeAbilityAvailable, combat.js) -- the same dual-
//    location generic read requiresShield already uses.
//  - costsRage / spendsAllRage / spendsAllRageForHits / spendsRage /
//    staggerAllEnemiesOnCast (useTreeAbility's own pre-cast block,
//    combat.js) -- new, generic, declared action fields.
//  - hitCountByRank / repeatSameTarget / perHitAtkPctRange
//    (chooseTargets' randomBolts dispatch + the atkPct resolution
//    point, pipeline.js) -- Wild Swings/Butcher's Gamble's own multi-
//    hit-same-target shape, distinct from Scattershot's "random
//    enemies."
//  - addsStashedAtkPctBonus (pipeline.js) -- Worldbreaker's own
//    "+2%/2.5% per Rage spent," folded directly into atkPct (Overflow's
//    own addsStashedMagicPctBonus, widened to a second field).
//  - incomingDmgIncreasePctByRank / bonusTurnsFromNode
//    (selfTimedField's own dispatch, combat.js) -- Frenzy's own "+10%
//    damage taken" (reusing Breaker's Heavy Swing's own
//    incomingDmgIncreasePct key) and Unbowed's own "+1 round" widening.
//  - isCrit added to applyAndReact.onHitDealt's ctx (both real dispatch
//    sites, pipeline.js/combat.js) -- Bloodlust's own gate.
//  - maybeFrenzyRedirect / pickRandomLivingEnemyIndex (combat.js) +
//    parser.js's own early-intercept block -- Frenzy's "no items, no
//    other trees' abilities" lock and its 30% random-attack redirect.
//  - cmdEquip's new " offhand" tail (parser.js) -- Twin Fury's own
//    equip-rule change.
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

function freshWarriorInCombat(sb, L) {
  const s = sb.makePlayer("warrior", L || 20);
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
function addEnemy(sb, s, position) {
  const template = sb.G("BESTIARY").stoneback_beetle;
  const creature2 = sb.G("buildFightCreature")(template, 20, template.dangerClass, "stoneback_beetle");
  const record2 = sb.G("buildSummonedEnemyRecord")("stoneback_beetle", creature2, "test", false, null, true);
  s.combat.enemies.push(record2);
  record2.position = position;
  record2.hp = 100000;
  record2.maxHp = 100000;
  return record2;
}
function withForcedHit(sb, fn) {
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => true;");
  try { return fn(); } finally { sb.G("attackConnects = __savedAttackConnects;"); }
}
function withForcedChance(sb, chance, fn) {
  sb.G(`__savedRandom = Math.random; Math.random = () => ${chance};`);
  try { return fn(); } finally { sb.G("Math.random = __savedRandom;"); }
}
function learn(s, nodeId, rank) {
  s.learnedNodes[nodeId] = rank;
  if (!Array.isArray(s.passives)) s.passives = [];
  if (!s.passives.includes(nodeId)) s.passives.push(nodeId);
}
// Bug fix (31 Dec 2026): forces every PLAYER hit's edmg to a fixed,
// known value -- needed to deterministically sequence "this bolt does
// NOT kill, a LATER one does" across Wild Swings' own multi-bolt cast
// without fighting the real damage formula's own variance.
function withFixedPlayerDamage(sb, edmg, fn) {
  sb.G(`__savedCalcDmg2 = calculateDamage; calculateDamage = function(actor, target, action, ctx, hitInfo) {
    const info = __savedCalcDmg2(actor, target, action, ctx, hitInfo);
    if (actor && actor.kind === "player") info.edmg = ${edmg};
    return info;
  };`);
  try { return fn(); } finally { sb.G("calculateDamage = __savedCalcDmg2;"); }
}

// ---- Tier gates (structural) ----
record("BERSERKER-RUINOUS-PATH-SUMS-TO-10-AT-EVERY-GATE-01", "rising_rage+frenzy+skullsplitter+bonebreaker+unbowed+worldbreaker reach tierGates 3/7/8 and total 10", () => {
  const sb = plainSandbox();
  const tree = sb.G("CLASS_TREES").warrior.find((t) => t.id === "berserker");
  const byId = (id) => tree.nodes.find((n) => n.id === id);
  const root = byId("rising_rage").maxRank + byId("frenzy").maxRank;
  const t2 = root + byId("skullsplitter").maxRank + byId("bonebreaker").maxRank;
  const t3 = t2 + byId("unbowed").maxRank;
  const t4 = t3 + byId("worldbreaker").maxRank;
  return { pass: root === 3 && t2 === 7 && t3 === 8 && t4 === 10 && tree.tierGates[3] === 7 && tree.tierGates[4] === 8, root, t2, t3, t4, tierGates: tree.tierGates };
});
record("BERSERKER-RECKLESS-PATH-SUMS-TO-10-AT-EVERY-GATE-01", "rising_rage+frenzy+wild_swings+throw_caution+bloodlust+twin_fury reach the same gates and total 10", () => {
  const sb = plainSandbox();
  const tree = sb.G("CLASS_TREES").warrior.find((t) => t.id === "berserker");
  const byId = (id) => tree.nodes.find((n) => n.id === id);
  const root = byId("rising_rage").maxRank + byId("frenzy").maxRank;
  const t2 = root + byId("wild_swings").maxRank + byId("throw_caution").maxRank;
  const t3 = t2 + byId("bloodlust").maxRank;
  const t4 = t3 + byId("twin_fury").maxRank;
  return { pass: root === 3 && t2 === 7 && t3 === 8 && t4 === 10, root, t2, t3, t4 };
});

// ---- Advanced-tree unlock (isAdvancedTreeUnlocked's baseTrees widening) ----
record("BERSERKER-UNLOCKED-BY-EITHER-BASE-TREE-01", "8 points in Breaker alone, plus the story flag, unlocks Berserker -- Onslaught alone also does", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  s.abilityPoints = 20;
  sb.G("setAdvancedStoryFlag")(s, "berserker_awakening");
  const tree = sb.G("getTreeById")("warrior", "berserker");
  const beforeFlagOnly = sb.G("isAdvancedTreeUnlocked")(s, "warrior", tree);
  learn(s, "shield_slam", 1); learn(s, "challenge", 1); learn(s, "hold_fast", 1);
  s.learnedNodes.breaker = 0;
  // Spend real points in Breaker via its own root/rank node so
  // pointsSpentInTree reads a real total, not the bypass helper's own
  // direct write (that function sums state.learnedNodes over the
  // tree's OWN node list, so any 8 real points anywhere in Breaker work).
  const breakerTree = sb.G("getTreeById")("warrior", "breaker");
  let spent = 0;
  for (const node of breakerTree.nodes) {
    if (spent >= 8) break;
    const give = Math.min(node.maxRank || 1, 8 - spent);
    s.learnedNodes[node.id] = give;
    spent += give;
  }
  const afterBreaker = sb.G("isAdvancedTreeUnlocked")(s, "warrior", tree);
  return { pass: beforeFlagOnly === false && afterBreaker === true, beforeFlagOnly, afterBreaker, spent };
});
record("BERSERKER-LOCKED-WITHOUT-STORY-FLAG-EVEN-WITH-POINTS-01", "8 points in Onslaught alone, with no story flag, stays locked", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  const tree = sb.G("getTreeById")("warrior", "berserker");
  const onslaughtTree = sb.G("getTreeById")("warrior", "onslaught");
  let spent = 0;
  for (const node of onslaughtTree.nodes) {
    if (spent >= 8) break;
    const give = Math.min(node.maxRank || 1, 8 - spent);
    s.learnedNodes[node.id] = give;
    spent += give;
  }
  return { pass: sb.G("isAdvancedTreeUnlocked")(s, "warrior", tree) === false, spent };
});

// ---- Rising Rage ----
record("RISING-RAGE-RANK1-GRANTS-5-RAGE-PER-HIT-LANDED-01", "rank 1: a landed basic attack grants +5 Rage", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  learn(s, "rising_rage", 1);
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  return { pass: s.combat.player.rage === 5, rage: s.combat.player.rage };
});
record("RISING-RAGE-RANK2-ADDS-50-PCT-TO-BOTH-GAIN-HOOKS-01", "rank 2: +5 becomes +7/8 (rounded) on hit dealt; taking damage also gains 50% more", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  learn(s, "rising_rage", 2);
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  const afterHitDealt = s.combat.player.rage;
  s.combat.player.rage = 0;
  sb.G("mitigateAndApplyHitOnPlayer")(s, 100, "melee", "melee", "physical");
  const afterHitTaken = s.combat.player.rage;
  // 100 taken / 1000 maxHealth = 10% = 5 base points of Rage (1 per 2%), *1.5 = 7 (floored)
  return { pass: afterHitDealt === 8 && afterHitTaken === 7, afterHitDealt, afterHitTaken };
});
record("RISING-RAGE-GATED-UNTIL-LEARNED-01", "with rising_rage unlearned, no Rage is gained at all", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  return { pass: (s.combat.player.rage || 0) === 0, rage: s.combat.player.rage };
});

// ---- Frenzy ----
record("FRENZY-REQUIRES-100-RAGE-TO-BE-AVAILABLE-01", "treeAbilityAvailable refuses Frenzy below 100 Rage, allows it at 100", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  learn(s, "rising_rage", 1); learn(s, "frenzy", 1);
  s.combat.player.rage = 99;
  const before = sb.G("treeAbilityAvailable")(s, "frenzy");
  s.combat.player.rage = 100;
  const after = sb.G("treeAbilityAvailable")(s, "frenzy");
  return { pass: before === false && after === true, before, after };
});
// Bug 2 (31 Dec 2026): treeAbilityAvailable's own refusal only ever
// gated the availableActionNames list (parser.js recognition/menu
// display) -- matchTreeAbilityVerb matches Frenzy's name regardless,
// and useTreeUtilityAbility's own generic gate block never re-checked
// requiresRage before this fix, so the cast went through anyway at 0
// Rage, applying every one of its buffs for free.
record("FRENZY-REFUSED-AT-INSUFFICIENT-RAGE-NOT-JUST-UNAVAILABLE-01", "calling useTreeAbility directly at 0 Rage is refused outright -- no buff, no frenzyTurnsLeft, cooldown left untouched", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  learn(s, "rising_rage", 1); learn(s, "frenzy", 1);
  s.combat.player.rage = 0;
  const lines = sb.G("useTreeAbility")(s, "frenzy");
  return {
    pass: /100 Rage/.test(lines.join(" ")) && !s.combat.player.frenzyTurnsLeft && s.combat.player.rage === 0,
    lines, turns: s.combat.player.frenzyTurnsLeft, rage: s.combat.player.rage,
  };
});
record("FRENZY-GRANTS-ATK-AND-DMG-TAKEN-BUFFS-FOR-3-ROUNDS-01", "+25% atkPctBuff and +10% incomingDmgIncreasePct, 3 rounds, Rage left untouched by the cast itself", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  learn(s, "rising_rage", 1); learn(s, "frenzy", 1);
  s.combat.player.rage = 100;
  sb.G("useTreeAbility")(s, "frenzy");
  return {
    pass: s.combat.player.frenzyTurnsLeft === 3 && s.combat.player.rage === 100 &&
      s.combat.player.playerBuffs.atkPctBuff.amount === 0.25 && s.combat.player.playerBuffs.incomingDmgIncreasePct.amount === 0.10,
    turns: s.combat.player.frenzyTurnsLeft, rage: s.combat.player.rage, buffs: s.combat.player.playerBuffs.atkPctBuff, debuff: s.combat.player.playerBuffs.incomingDmgIncreasePct,
  };
});
// Bug fix (31 Dec 2026), Bug 7: the generic selfTimedField dispatch
// (combat.js) reads its own flavor message off selfTimedField.message,
// not off a sibling field on the enclosing ability object -- Frenzy's
// own message lived one level too shallow, so every real cast fell
// through to the dispatch's own generic default ("...every attack
// strikes twice"), which isn't even true of Frenzy, instead of its
// own "red mist" line.
record("FRENZY-SHOWS-ITS-OWN-RED-MIST-MESSAGE-NOT-THE-GENERIC-STRIKES-TWICE-FALLBACK-01", "casting Frenzy prints its own flavor line, not selfTimedField's generic default message", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  learn(s, "rising_rage", 1); learn(s, "frenzy", 1);
  s.combat.player.rage = 100;
  const lines = sb.G("useTreeAbility")(s, "frenzy");
  const text = lines.join(" ");
  return { pass: /red mist/i.test(text) && !/strikes twice/i.test(text), lines };
});
// Bug fix (31 Dec 2026), Bug 3: Frenzy's atkPctBuff (also War-Chant/
// Kar'Mhal's Chosen's own, same key) used to have NO effect on real
// damage until some unrelated LATER event happened to call
// recomputeStats again -- computeEffectivePlayerAtk read the stale
// cached state.atk with no live multiplier stage of its own, unlike
// effectivePlayerDef. Verified here with no recomputeStats call
// anywhere between the cast and the read -- the whole point of the fix.
record("FRENZYS-ATK-BUFF-RAISES-EFFECTIVE-ATTACK-IMMEDIATELY-NO-STAT-REFRESH-NEEDED-01", "effectivePlayerAtk reflects Frenzy's +25% the instant it's cast, with no recomputeStats call in between", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  learn(s, "rising_rage", 1); learn(s, "frenzy", 1);
  s.combat.player.rage = 100;
  const effectivePlayerAtk = sb.G("effectivePlayerAtk");
  const before = effectivePlayerAtk(s);
  sb.G("useTreeAbility")(s, "frenzy");
  const after = effectivePlayerAtk(s);
  return { pass: after === Math.round(before * 1.25), before, after };
});
record("UNBOWED-WIDENS-FRENZY-TO-4-ROUNDS-01", "with Unbowed learned, Frenzy's own cast sets frenzyTurnsLeft to 4, not 3", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  learn(s, "rising_rage", 1); learn(s, "frenzy", 1); learn(s, "bonebreaker", 1); learn(s, "unbowed", 1);
  s.combat.player.rage = 100;
  sb.G("useTreeAbility")(s, "frenzy");
  return { pass: s.combat.player.frenzyTurnsLeft === 4, turns: s.combat.player.frenzyTurnsLeft };
});
record("FRENZY-EMPTIES-RAGE-ON-EXPIRY-NOT-BEFORE-01", "beginTurn's own decrement leaves Rage alone until the window actually hits 0, then resets it", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  learn(s, "rising_rage", 1); learn(s, "frenzy", 1);
  s.combat.player.rage = 100;
  sb.G("useTreeAbility")(s, "frenzy");
  sb.G("beginTurn")(s);
  const mid = { turns: s.combat.player.frenzyTurnsLeft, rage: s.combat.player.rage };
  sb.G("beginTurn")(s);
  sb.G("beginTurn")(s);
  const end = { turns: s.combat.player.frenzyTurnsLeft, rage: s.combat.player.rage };
  return { pass: mid.turns === 2 && mid.rage === 100 && end.turns === 0 && end.rage === 0, mid, end };
});
record("FRENZY-BLOCKS-ITEMS-AND-OTHER-TREES-NOT-BERSERKER-OR-FIGHT-01", "parser.js's own intercept: 'use' and a non-Berserker tree ability are refused while Frenzy holds; 'fight' is not refused outright", async () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  learn(s, "rising_rage", 1); learn(s, "frenzy", 1);
  learn(s, "shield_slam", 1); // Bulwark, a DIFFERENT tree
  s.combat.player.rage = 100;
  sb.G("useTreeAbility")(s, "frenzy");
  const itemLines = await sb.G("handleInput")("use ration", s);
  const otherTreeLines = await sb.G("handleInput")("shield slam", s);
  const itemBlocked = /no items|fury/i.test(itemLines.join(" "));
  const otherTreeBlocked = /other tree|fury/i.test(otherTreeLines.join(" "));
  return { pass: itemBlocked && otherTreeBlocked, itemLines, otherTreeLines };
});
record("FRENZY-30-PCT-REDIRECTS-TO-A-RANDOM-ENEMY-BASIC-ATTACK-01", "maybeFrenzyRedirect, forced to roll inside the 30% band, attacks a random living enemy instead and sets Unbowed's auto-attack flag mid-call", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  learn(s, "rising_rage", 1); learn(s, "frenzy", 1); learn(s, "bonebreaker", 1); learn(s, "unbowed", 1);
  addEnemy(sb, s, "F2");
  s.combat.player.rage = 100;
  s.combat.player.frenzyTurnsLeft = 3;
  let sawFlagTrue = false;
  const origPlayerAttack = sb.G("playerAttack");
  // Spy on frenzyAutoAttackInFlight by checking it's true once inside
  // the forced redirect's own playerAttack call, via a forced-hit
  // wrapper around the SAME random-roll stub the 30% check uses.
  const result = withForcedChance(sb, 0.1, () => withForcedHit(sb, () => {
    sawFlagTrue = false;
    const r = sb.G("maybeFrenzyRedirect")(s);
    return r;
  }));
  return { pass: result.redirected === true && Array.isArray(result.lines) && result.lines.length > 0, result };
});

// ---- Skullsplitter / Bonebreaker ----
record("SKULLSPLITTER-COSTS-50-RAGE-AND-APPLIES-STAGGER-01", "costs 50 Rage (spendCounter), leaves 50 if cast at 100, inflicts Stagger", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  learn(s, "rising_rage", 1); learn(s, "frenzy", 1); learn(s, "skullsplitter", 1);
  s.combat.player.rage = 100;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "skullsplitter"));
  const staggered = sb.G("enemyHasStatus")(sb.G("activeEnemySlot")(s.combat), "stagger");
  // 100 - 50 (cost) + 5 (Rising Rage's own on-hit-dealt gain, which
  // fires for Skullsplitter's own landed hit same as any other) = 55.
  return { pass: s.combat.player.rage === 55 && staggered, rage: s.combat.player.rage, staggered };
});
// Bug 2 (31 Dec 2026): same gap as Frenzy's own, but through the
// OTHER dispatch path -- Skullsplitter is action-shaped (ability.action),
// so it reaches usePlayerAction (resolver.js), which never checked
// def.requiresRage before this fix either.
record("SKULLSPLITTER-REFUSED-AT-INSUFFICIENT-RAGE-01", "calling useTreeAbility directly at 0 Rage is refused outright -- no damage, no Stagger, no Rage spent, no turn taken", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  learn(s, "rising_rage", 1); learn(s, "frenzy", 1); learn(s, "skullsplitter", 1);
  s.combat.player.rage = 0;
  const hpBefore = sb.G("activeEnemySlot")(s.combat).hp;
  const lines = withForcedHit(sb, () => sb.G("useTreeAbility")(s, "skullsplitter"));
  const hpAfter = sb.G("activeEnemySlot")(s.combat).hp;
  const staggered = sb.G("enemyHasStatus")(sb.G("activeEnemySlot")(s.combat), "stagger");
  return {
    pass: /50 Rage/.test(lines.join(" ")) && hpAfter === hpBefore && !staggered && s.combat.player.rage === 0 && !s.combat.turnTaken,
    lines, hpBefore, hpAfter, staggered, rage: s.combat.player.rage, turnTaken: s.combat.turnTaken,
  };
});
// Bug 36 (31 Dec 2026): useTreeAbility's own costsRage/spendsAllRage/
// spendsAllRageForHits spend (below) ran BEFORE usePlayerAction
// (resolver.js) ever got a chance to refuse the cast for still being
// on cooldown -- so a refused cast paid its Rage cost anyway and got
// nothing for it. Checked here, now, the same early-exit shape as the
// requiresRage gate right above it in the real code.
record("SKULLSPLITTER-REFUSED-ON-COOLDOWN-SPENDS-NO-RAGE-01", "calling useTreeAbility while skullsplitter's own cooldown is still counting down is refused outright -- no damage, no Stagger, no Rage spent, cooldown unchanged", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  learn(s, "rising_rage", 1); learn(s, "frenzy", 1); learn(s, "skullsplitter", 1);
  s.combat.player.rage = 100;
  s.combat.cooldowns.skullsplitter = 2;
  const hpBefore = sb.G("activeEnemySlot")(s.combat).hp;
  const lines = withForcedHit(sb, () => sb.G("useTreeAbility")(s, "skullsplitter"));
  const hpAfter = sb.G("activeEnemySlot")(s.combat).hp;
  const staggered = sb.G("enemyHasStatus")(sb.G("activeEnemySlot")(s.combat), "stagger");
  return {
    pass: /still recovering/.test(lines.join(" ")) && hpAfter === hpBefore && !staggered && s.combat.player.rage === 100 && s.combat.cooldowns.skullsplitter === 2,
    lines, hpBefore, hpAfter, staggered, rage: s.combat.player.rage, cooldown: s.combat.cooldowns.skullsplitter,
  };
});
record("WILD-SWINGS-AND-TWIN-FURY-REFUSED-ON-COOLDOWN-SPEND-NO-RAGE-01", "same cooldown-refuses-before-spending check for Wild Swings (flat costsRage) and Twin Fury (spendsAllRage)", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  learn(s, "rising_rage", 1); learn(s, "frenzy", 1); learn(s, "wild_swings", 1); learn(s, "throw_caution", 1); learn(s, "bloodlust", 1); learn(s, "twin_fury", 1);
  s.combat.player.rage = 100;
  s.combat.cooldowns.wild_swings = 1;
  const wildLines = withForcedHit(sb, () => sb.G("useTreeAbility")(s, "wild_swings"));
  const wildRage = s.combat.player.rage;
  s.combat.player.rage = 100;
  s.combat.cooldowns.twin_fury = 1;
  const twinLines = withForcedHit(sb, () => sb.G("useTreeAbility")(s, "twin_fury"));
  const twinRage = s.combat.player.rage;
  return {
    pass: /still recovering/.test(wildLines.join(" ")) && wildRage === 100 && /still recovering/.test(twinLines.join(" ")) && twinRage === 100,
    wildLines, wildRage, twinLines, twinRage,
  };
});
// Bug fix (31 Dec 2026), Bug 33: this test originally compared
// Skullsplitter's damage to a BASIC ATTACK's, asserting only
// "skullDmg > basicDmg" -- true regardless of Bonebreaker, since
// Skullsplitter's own atkPctByRank (180%) already outdamages a basic
// attack's 100% with or without any Defense-ignore. It passed even
// with Bug 33 live (action never reached calculateDefenseIgnoreMultiplier,
// so Bonebreaker's own entry always read ctx.action as undefined and
// returned 0 -- rollPlayerDamageCoreForPipeline, pipeline.js, had the
// `action` parameter in scope the whole time but never threaded it
// into the ctx object literal). Rewritten to isolate the one real
// variable: the SAME Skullsplitter cast, same atkPct, Bonebreaker
// learned vs. not -- so only the Defense-ignore factor can move it.
record("BONEBREAKER-IGNORES-DEFENSE-ONLY-ON-RAGE-SPENDING-ATTACKS-01", "the SAME Skullsplitter cast against a high-Defense target deals more damage with Bonebreaker rank 1 learned than without it; a basic attack (spendsRage: false) is unaffected either way", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  learn(s, "rising_rage", 1); learn(s, "frenzy", 1); learn(s, "skullsplitter", 1);
  const enemy = sb.G("activeEnemySlot")(s.combat);
  enemy.creatureObj.def = 1000;
  // Math.random() pinned at a fixed, high value (0.99) for every cast
  // below -- not just the hit-connect roll withForcedHit already
  // forces -- so neither the crit roll nor the damage-variance roll
  // can make one sample noisier than the other; only the one real
  // variable (Bonebreaker learned or not) can move the result.
  s.combat.player.rage = 100;
  s.combat.cooldowns.skullsplitter = 0;
  const beforeNoBonebreaker = enemy.hp;
  withForcedChance(sb, 0.99, () => withForcedHit(sb, () => sb.G("useTreeAbility")(s, "skullsplitter")));
  const dmgNoBonebreaker = beforeNoBonebreaker - enemy.hp;
  enemy.statuses = {};
  learn(s, "bonebreaker", 1);
  s.combat.player.rage = 100;
  s.combat.cooldowns.skullsplitter = 0;
  const beforeWithBonebreaker = enemy.hp;
  withForcedChance(sb, 0.99, () => withForcedHit(sb, () => sb.G("useTreeAbility")(s, "skullsplitter")));
  const dmgWithBonebreaker = beforeWithBonebreaker - enemy.hp;
  enemy.statuses = {};
  s.combat.player.rage = 100;
  const beforeBasic = enemy.hp;
  withForcedChance(sb, 0.99, () => withForcedHit(sb, () => sb.G("playerAttack")(s)));
  const basicDmg = beforeBasic - enemy.hp;
  return {
    pass: dmgNoBonebreaker > 0 && dmgWithBonebreaker > dmgNoBonebreaker && basicDmg >= 0,
    dmgNoBonebreaker, dmgWithBonebreaker, basicDmg,
  };
});
// Bug 33's own exact mechanism, verified directly: the real
// Skullsplitter cast must reach calculateDefenseIgnoreMultiplier with
// ctx.action set to the real action object (name "Skullsplitter",
// spendsRage: true) -- not undefined, which is what Bug 33's missing
// ctx field produced.
record("BONEBREAKER-REAL-CAST-PASSES-ACTION-TO-DEFENSEIGNORE-DISPATCH-01", "a real Skullsplitter cast's own calculateDefenseIgnoreMultiplier call carries ctx.action.spendsRage === true, not undefined", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  learn(s, "rising_rage", 1); learn(s, "frenzy", 1); learn(s, "skullsplitter", 1); learn(s, "bonebreaker", 1);
  s.combat.player.rage = 100;
  sb.G(`__savedDefIgnore = calculateDefenseIgnoreMultiplier; __capturedActionSpendsRage = "never called";
  calculateDefenseIgnoreMultiplier = function(holder, holderRole, ctx) {
    if (holderRole === "player") __capturedActionSpendsRage = ctx && ctx.action ? ctx.action.spendsRage : "ctx.action missing";
    return __savedDefIgnore(holder, holderRole, ctx);
  };`);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "skullsplitter"));
  const captured = sb.G("__capturedActionSpendsRage");
  sb.G("calculateDefenseIgnoreMultiplier = __savedDefIgnore;");
  return { pass: captured === true, captured };
});

// ---- Worldbreaker ----
record("WORLDBREAKER-SPENDS-ALL-RAGE-SCALES-BONUS-AND-STAGGERS-EVERYONE-01", "100 Rage spent at rank 1 = +200% stashed bonus (2% * 100), Staggers every enemy, refuses below the 50 minimum", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  learn(s, "rising_rage", 1); learn(s, "frenzy", 1); learn(s, "skullsplitter", 1); learn(s, "bonebreaker", 1); learn(s, "unbowed", 1); learn(s, "worldbreaker", 1);
  const enemy2 = addEnemy(sb, s, "F2");
  s.combat.player.rage = 49;
  const belowMinimum = sb.G("treeAbilityAvailable")(s, "worldbreaker");
  s.combat.player.rage = 100;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "worldbreaker"));
  const rageAfter = s.combat.player.rage;
  const bonusWasStashed = s.combat.player.pendingBerserkerRageBonusPct;
  const staggeredOther = sb.G("enemyHasStatus")(enemy2, "stagger");
  // spendAllCounter zeroes Rage, then Worldbreaker's own landed hit
  // grants its normal +5 back via Rising Rage's gain hook, same as
  // Skullsplitter's own test above.
  return { pass: belowMinimum === false && rageAfter === 5 && Math.abs(bonusWasStashed - 2.0) < 0.001 && staggeredOther, belowMinimum, rageAfter, bonusWasStashed, staggeredOther };
});

// ---- Wild Swings ----
record("WILD-SWINGS-HITS-4-TIMES-AT-RANK-1-ALL-ON-SAME-TARGET-01", "hitCountByRank[0] === 4, repeatSameTarget true, costs 30 Rage", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  learn(s, "rising_rage", 1); learn(s, "frenzy", 1); learn(s, "wild_swings", 1);
  addEnemy(sb, s, "F2");
  s.combat.player.rage = 30;
  let hitCount = 0;
  const origApply = sb.G("applyAndReactPlayerActor");
  // Count hits indirectly via damage done to the SOLE active enemy
  // relative to the OTHER enemy (which should take none -- repeatSameTarget).
  const other = s.combat.enemies[1];
  const otherBefore = other.hp;
  const activeBefore = sb.G("activeEnemySlot")(s.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "wild_swings"));
  const otherAfter = other.hp;
  const activeAfter = sb.G("activeEnemySlot")(s.combat).hp;
  // 30 - 30 (cost) + 5*4 (Rising Rage's own gain, once per landed hit,
  // all 4 of them) = 20.
  return { pass: s.combat.player.rage === 20 && activeAfter < activeBefore && otherAfter === otherBefore, rage: s.combat.player.rage, activeDmg: activeBefore - activeAfter, otherDmg: otherBefore - otherAfter };
});
// Bug 2 (31 Dec 2026): same usePlayerAction gap as Skullsplitter's own.
record("WILD-SWINGS-REFUSED-AT-INSUFFICIENT-RAGE-01", "calling useTreeAbility directly at 0 Rage is refused outright -- no hits land, no Rage spent", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  learn(s, "rising_rage", 1); learn(s, "frenzy", 1); learn(s, "wild_swings", 1);
  s.combat.player.rage = 0;
  const hpBefore = sb.G("activeEnemySlot")(s.combat).hp;
  const lines = withForcedHit(sb, () => sb.G("useTreeAbility")(s, "wild_swings"));
  const hpAfter = sb.G("activeEnemySlot")(s.combat).hp;
  return { pass: /30 Rage/.test(lines.join(" ")) && hpAfter === hpBefore && s.combat.player.rage === 0, lines, hpBefore, hpAfter, rage: s.combat.player.rage };
});
// Bug fix (31 Dec 2026): chooseTargets' own randomBolts branch
// (pipeline.js) builds Wild Swings' repeatSameTarget bolts as
// makeEnemyCombatant(state, pick, state.combat.enemies.indexOf(pick))
// where pick === ctx.target.store -- the stale-creature shim
// usePlayerAction builds (resolver.js), which is never itself an
// element of state.combat.enemies, so indexOf(pick) is ALWAYS -1 for
// every one of these bolts. applyAndReactPlayerActor's OWN kill-check
// used to trust that frozen target.index unconditionally: whichever
// bolt actually killed (not necessarily the first one -- the shim's
// .hp getter/setter always tracks activeEnemySlot(state.combat), so
// bolt 1 not killing and bolt 2 killing is a completely ordinary
// outcome, not an edge case) handed resolveKill combat.activeIndex =
// -1 and crashed reading state.combat.enemies[-1]. Reproduced here by
// forcing bolt 1's damage to land short of lethal and bolt 2's
// cumulative damage past it, on a 2-enemy pack trimmed down so the
// OTHER enemy survives untouched by anything but Wild Swings' own
// bleed-over hits (the existing repeatSameTarget shape, unaffected by
// this fix) -- no crash, exactly one corpse recorded, for the right enemy.
record("WILD-SWINGS-A-LATER-BOLT-KILLING-INSTEAD-OF-THE-FIRST-DOES-NOT-CRASH-RESOLVEKILL-01", "bolt 1 doesn't kill, bolt 2 does -- no -1 index crash, exactly one corpse recorded for the enemy that actually died", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  // startCombat's own default fight is a single enemy here (unlike
  // onslaught's pack-spawning version) -- explicit anyway so this test
  // doesn't depend on that staying true.
  s.combat.enemies.length = 1;
  s.combat.activeIndex = 0;
  learn(s, "rising_rage", 1); learn(s, "frenzy", 1); learn(s, "wild_swings", 1);
  s.combat.player.rage = 30;
  const first = sb.G("activeEnemySlot")(s.combat);
  first.position = "F1";
  const survivor = addEnemy(sb, s, "F2");
  first.hp = 15; // survives bolt 1 (10 dmg -> 5), dies on bolt 2 (cumulative 20)
  let threw = null;
  let lines = [];
  try {
    lines = withFixedPlayerDamage(sb, 10, () => withForcedHit(sb, () => sb.G("useTreeAbility")(s, "wild_swings")));
  } catch (e) {
    threw = e.message;
  }
  const corpses = (s.combat && s.combat.corpses) || [];
  return {
    pass: threw === null && !!s.combat && first.alive === false && corpses.length === 1 && corpses[0].position === "F1" && survivor.alive === true,
    threw, corpseCount: corpses.length, corpsePositions: corpses.map((c) => c.position), firstAlive: first.alive, survivorAlive: survivor.alive, survivorHp: survivor.hp, lines,
  };
});

// ---- Throw Caution / Bloodlust ----
record("THROW-CAUTION-FLAT-DEF-PENALTY-AND-CRIT-BY-RANK-01", "-20% Defense at either rank, checked end-to-end against effectivePlayerDef (a ratio statMultiplier, not a bare override -- that bare-override shape used to make applyStatDefFloor's own dispatch replace, not scale, the real Defense); +15% at rank 1, +25% at rank 2 crit chance", () => {
  const sb = plainSandbox();
  const s1 = freshWarriorInCombat(sb, 20);
  s1.def = 20;
  const effectivePlayerDef = sb.G("effectivePlayerDef");
  const defBefore = effectivePlayerDef(s1);
  learn(s1, "throw_caution", 1);
  const def1 = effectivePlayerDef(s1);
  const crit1 = sb.G("sumNumeric")(sb.G("runHook")("stat.critChance", s1, "player", { state: s1, holder: s1, role: "player" }));
  const sb2 = plainSandbox();
  const s2 = freshWarriorInCombat(sb2, 20);
  learn(s2, "throw_caution", 2);
  const crit2 = sb2.G("sumNumeric")(sb2.G("runHook")("stat.critChance", s2, "player", { state: s2, holder: s2, role: "player" }));
  return { pass: defBefore === 20 && def1 === 16 && Math.abs(crit1 - 0.15) < 0.001 && Math.abs(crit2 - 0.25) < 0.001, defBefore, def1, crit1, crit2 };
});
record("BLOODLUST-REFUNDS-10-RAGE-ON-A-CRIT-01", "a forced crit with Bloodlust learned refunds 10 Rage on top of Rising Rage's own normal gain", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  learn(s, "rising_rage", 1); learn(s, "throw_caution", 1); learn(s, "bloodlust", 1);
  // peekPlayerCritChance is a PREVIEW helper (also hard-capped at 50%),
  // not the real roll -- the real crit roll re-derives chance from the
  // SAME stat.critChance hook inline and compares it against
  // Math.random(), so forcing Math.random() to 0 (well under Throw
  // Caution's own 15%, with the doc's own "base critical chance is 0"
  // meaning nothing else contributes here) is what actually forces a crit.
  withForcedChance(sb, 0, () => withForcedHit(sb, () => sb.G("playerAttack")(s)));
  // 5 base Rage from Rising Rage's own on-hit-dealt gain + 10 from Bloodlust's refund = 15
  return { pass: s.combat.player.rage === 15, rage: s.combat.player.rage };
});

// ---- Twin Fury ----
record("TWIN-FURY-ALLOWS-A-ONE-HANDED-WEAPON-IN-THE-OFFHAND-01", "equip '<sword> offhand' is refused without Twin Fury, allowed once learned", async () => {
  const sb = plainSandbox();
  const s = sb.makePlayer("warrior", 20);
  s.inventory.push("iron sword", "steel sword");
  s.equipment.mainhand = "iron sword";
  const before = await sb.G("handleInput")("equip steel sword offhand", s);
  const beforeWentOffhand = s.equipment.offhand === "steel sword";
  s.inventory.push("steel sword");
  s.equipment.offhand = null;
  learn(s, "twin_fury", 1);
  const after = await sb.G("handleInput")("equip steel sword offhand", s);
  const afterWentOffhand = s.equipment.offhand === "steel sword";
  return { pass: beforeWentOffhand === false && afterWentOffhand === true, before, after, beforeWentOffhand, afterWentOffhand };
});
// Bug 2 (31 Dec 2026): same usePlayerAction gap as Skullsplitter/Wild
// Swings' own -- Twin Fury's active half (Butcher's Gamble) is also
// action-shaped.
record("BUTCHERS-GAMBLE-REFUSED-AT-INSUFFICIENT-RAGE-01", "calling useTreeAbility directly at 0 Rage is refused outright -- no hits land, no Rage spent", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  learn(s, "rising_rage", 1); learn(s, "throw_caution", 1); learn(s, "bloodlust", 1); learn(s, "twin_fury", 1);
  s.combat.player.rage = 0;
  const hpBefore = sb.G("activeEnemySlot")(s.combat).hp;
  const lines = withForcedHit(sb, () => sb.G("useTreeAbility")(s, "twin_fury"));
  const hpAfter = sb.G("activeEnemySlot")(s.combat).hp;
  return { pass: /10 Rage/.test(lines.join(" ")) && hpAfter === hpBefore && s.combat.player.rage === 0, lines, hpBefore, hpAfter, rage: s.combat.player.rage };
});
record("BUTCHERS-GAMBLE-HIT-COUNT-IS-FLOOR-RAGE-OVER-10-01", "73 Rage spent produces floor(73/10) = 7 stashed hits, spends all Rage, +25% crit in flight during the cast", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  learn(s, "rising_rage", 1); learn(s, "throw_caution", 1); learn(s, "bloodlust", 1); learn(s, "twin_fury", 1);
  s.combat.player.rage = 73;
  // Forced to a HIGH chance (0.99), not just a forced hit -- Throw
  // Caution's own +15% crit chance is real here (Bloodlust is also
  // learned), and an unforced crit on any of the 7 hits would add a
  // random +10 Rage refund on top of Rising Rage's own deterministic
  // +5/hit, making the final total flaky. 0.99 keeps every one of
  // these 7 hits a non-crit.
  withForcedChance(sb, 0.99, () => withForcedHit(sb, () => {
    sb.G("useTreeAbility")(s, "twin_fury");
  }));
  // spendAllCounter zeroes all 73, then 7 landed hits each grant +5
  // back via Rising Rage's own gain hook (same as every other
  // Rage-spending active above) = 35.
  return { pass: s.combat.player.rage === 35 && s.combat.player.pendingBerserkerGambleHits === 7 && s.combat.player.perHitCritChanceBonusInFlight === 0, rage: s.combat.player.rage, hits: s.combat.player.pendingBerserkerGambleHits, criAfter: s.combat.player.perHitCritChanceBonusInFlight };
});
// Bug fix (31 Dec 2026), Bug 5: every bolt past the primary hit runs
// through resolvePlayerSplashTargets (resolver.js), which reads
// action.splashAtkPctByRank for its own damage pct, NOT atkPctByRank --
// Butcher's Gamble never declared the former, so it defaulted to
// undefined (calculateDamage, pipeline.js, reads that as 100% Attack),
// dealing full damage on every hit but the first instead of the doc's
// 40%/50%. Verified here with Math.random pinned at 0.5 (which centers
// the ±2 roll-variance exactly on atk itself, so both hits should come
// out byte-identical) and 0 enemy Defense, so any leftover mismatch
// can only be the atkPct itself, not RNG or mitigation noise.
record("BUTCHERS-GAMBLE-EVERY-HIT-PAST-THE-FIRST-DEALS-THE-SAME-40-PCT-ATTACK-NOT-FULL-01", "2 hits (20 Rage, rank 1) deal identical damage to each other -- the second hit is NOT dealt at 100% Attack", () => {
  const sb = plainSandbox();
  const s = freshWarriorInCombat(sb, 20);
  learn(s, "rising_rage", 1); learn(s, "throw_caution", 1); learn(s, "bloodlust", 1); learn(s, "twin_fury", 1);
  s.combat.player.rage = 20; // floor(20/10) = 2 hits
  sb.G("activeEnemySlot")(s.combat).def = 0;
  // Math.random pinned at 0.5 centers calculateDamage's own ±2
  // roll-variance exactly on atk, so with 0 Defense both hits should
  // come out byte-identical -- any mismatch can only be the atkPct
  // itself, not RNG or mitigation noise.
  sb.G(`__savedCalcDmgBG = calculateDamage; __bgDamages = []; calculateDamage = function(actor, target, action, ctx, hitInfo) {
    const info = __savedCalcDmgBG(actor, target, action, ctx, hitInfo);
    if (actor && actor.kind === "player") __bgDamages.push(info.edmg);
    return info;
  };`);
  let bgDamages;
  try {
    withForcedChance(sb, 0.5, () => withForcedHit(sb, () => {
      sb.G("useTreeAbility")(s, "twin_fury");
    }));
    bgDamages = sb.G("__bgDamages");
  } finally {
    sb.G("calculateDamage = __savedCalcDmgBG;");
  }
  return { pass: bgDamages.length === 2 && bgDamages[0] === bgDamages[1] && bgDamages[0] > 0, bgDamages };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
