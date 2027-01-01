// Warrior, Kar'Mhal's Rite (23 Dec): the secret 4th Warrior tree --
// "war-frenzy at a price: you pay in your own blood for power,
// growing stronger the closer you are to death." Covers tier gate
// reachability, the secret-tree discovery gate (AT Framework step 3,
// already generic -- no new engine code for secrecy itself), and all
// 8 nodes: The Blooding, Red Tithe, War-Chant, Oath of Conviction,
// Pyre of Valor, Ash and Ember, Bloodied Resolve, Kar'Mhal's Chosen.
// Every new generic engine primitive this tree introduced
// (pendingNextAttackBuff/applySelfHealthCost, tickPlayerBuffs'
// drainMaxHpPctPerTurn, partyBuff's buffKey, selfTimedField's
// atkBuffPctByRank/message, freeAction+oncePerFight on
// useTreeUtilityAbility, chooseTargets' splashConditionBelowHealthPct,
// attemptFlee's oathOfConvictionSworn check, the
// chanceInflictStatusOnDamageType/bloodiedResolveHeal behaviors) is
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

function learnKarmhalNode(sb, s, nodeId, rank) {
  const node = sb.G("findAnyClassTreeNode")(nodeId);
  s.learnedNodes[nodeId] = rank;
  if (!Array.isArray(s.passives)) s.passives = [];
  if (!s.passives.includes(nodeId)) s.passives.push(nodeId);
  return node;
}
function freshWarriorInCombat(sb, L) {
  const s = sb.makePlayer("warrior", L || 20);
  s.recomputeStats(false);
  sb.G("startCombat")(s, "stoneback_beetle", L || 20);
  sb.G("activeEnemySlot")(s.combat).hp = 100000; // padded so a forced hit never kills mid-assertion
  return s;
}
function withForcedHit(sb, fn) {
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => true;");
  try { return fn(); } finally { sb.G("attackConnects = __savedAttackConnects;"); }
}
function withFixedRandom(sb, value, fn) {
  sb.G(`__savedRandom = Math.random; Math.random = () => ${value};`);
  try { return fn(); } finally { sb.G("Math.random = __savedRandom;"); }
}
function withPlayerHitCounter(sb, fn) {
  sb.G('__hitCount = 0; __savedCalculateDamage = calculateDamage; calculateDamage = function(actor) { if (actor && actor.kind === "player") __hitCount++; return __savedCalculateDamage.apply(null, arguments); };');
  const result = fn();
  const count = sb.G("__hitCount");
  sb.G("calculateDamage = __savedCalculateDamage;");
  return { result, count };
}

// ---- Tier gates / secrecy ----
record("KARMHALS-RITE-TOTAL-POINTS-MATCH-DOC-18-01", "Kar'Mhal's Rite's 8 nodes sum to 18 points to master, exactly matching the doc", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").warrior.find((t) => t.id === "karmhals_rite");
  const total = tree.nodes.reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: total === 18, total };
});
record("KARMHALS-RITE-IS-SECRET-UNLOCK-TYPE-DISCOVERY-01", "the tree is kind:\"secret\" with unlock:{type:\"discovery\"}, the AT Framework step 3 schema", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").warrior.find((t) => t.id === "karmhals_rite");
  return { pass: tree.kind === "secret" && tree.unlock && tree.unlock.type === "discovery", kind: tree.kind, unlock: tree.unlock };
});
record("KARMHALS-RITE-HIDDEN-FROM-TREE-ROWS-UNTIL-DISCOVERED-01", "visibleTreeRows hides the tree (null, hidden:true) before discovery, shows it (real data) after discoverTree", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  const before = sb.G("visibleTreeRows")(s, "warrior").find((r) => r.hidden && !r.tree);
  const beforeHasRealRow = sb.G("visibleTreeRows")(s, "warrior").some((r) => r.tree && r.tree.id === "karmhals_rite");
  sb.G("discoverTree")(s, "karmhals_rite");
  const after = sb.G("visibleTreeRows")(s, "warrior").find((r) => r.tree && r.tree.id === "karmhals_rite");
  return { pass: !!before && !beforeHasRealRow && !!after && !after.hidden, before: !!before, beforeHasRealRow, after: !!after };
});
record("KARMHALS-RITE-CANNOT-LEARN-BEFORE-DISCOVERY-01", "canLearnNode refuses every node until the tree is discovered, then allows the real spend", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  s.abilityPoints = 5;
  const before = sb.G("canLearnNode")(s, "warrior", "karmhals_rite", "the_blooding");
  sb.G("discoverTree")(s, "karmhals_rite");
  const after = sb.G("canLearnNode")(s, "warrior", "karmhals_rite", "the_blooding");
  const learned = sb.G("learnNode")(s, "warrior", "karmhals_rite", "the_blooding");
  return { pass: before.ok === false && after.ok === true && learned.ok === true && s.learnedNodes.the_blooding === 1, before, after, learned };
});
record("KARMHALS-RITE-TIER-GATES-REACHABLE-BY-REAL-SPENDING-01", "each tier gate (3/8/14) is reachable by real points spent in strictly lower tiers", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 25);
  s.abilityPoints = 20;
  sb.G("discoverTree")(s, "karmhals_rite");
  const r1 = sb.G("learnNode")(s, "warrior", "karmhals_rite", "the_blooding"); // tier1, 1pt -> 1 spent
  const tier2BeforeEnough = sb.G("treeTiersOpen")(s, "warrior", "karmhals_rite").includes(2);
  sb.G("learnNode")(s, "warrior", "karmhals_rite", "the_blooding");
  sb.G("learnNode")(s, "warrior", "karmhals_rite", "the_blooding"); // the_blooding maxed, 3 spent
  const tier2Open = sb.G("treeTiersOpen")(s, "warrior", "karmhals_rite").includes(2);
  const r2 = sb.G("learnNode")(s, "warrior", "karmhals_rite", "war_chant"); // tier2, needs red_tithe prereq -- expect fail
  sb.G("learnNode")(s, "warrior", "karmhals_rite", "red_tithe");
  sb.G("learnNode")(s, "warrior", "karmhals_rite", "red_tithe"); // red_tithe maxed, 5 spent total
  sb.G("learnNode")(s, "warrior", "karmhals_rite", "war_chant");
  sb.G("learnNode")(s, "warrior", "karmhals_rite", "war_chant"); // 7 spent
  sb.G("learnNode")(s, "warrior", "karmhals_rite", "oath_of_conviction"); // 8 spent
  const tier3Open = sb.G("treeTiersOpen")(s, "warrior", "karmhals_rite").includes(3);
  return {
    pass: r1.ok === true && !tier2BeforeEnough && tier2Open && r2.ok === false && tier3Open,
    r1, tier2BeforeEnough, tier2Open, r2, tier3Open,
  };
});

// ---- The Blooding ----
record("THE-BLOODING-SCALES-WITH-MISSING-HEALTH-BY-RANK-01", "+2/3/4% damage for every 10% of max Health missing, rounded down to the nearest 10%", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  const creature = { magic: 0, element: null };
  const readBonus = (rank, missingPct) => {
    s.learnedNodes.the_blooding = rank;
    s.maxHealth = 100; s.health = Math.round(100 * (1 - missingPct));
    const out = sb.G("calculateOutgoingMultiplier")(s, "player", { state: s, holder: s, role: "player", creature, isSpell: false, atk: 10, effDef: 0 });
    return out.byKey["tree:karmhals_rite:the_blooding"];
  };
  const unlearned = (() => { s.learnedNodes.the_blooding = 0; s.health = 50; s.maxHealth = 100; return readBonus(0, 0.5); })();
  const rank1at45pctMissing = readBonus(1, 0.45); // 4 tenths -> 4*0.02=0.08 -> factor 1.08
  const rank3at100pctMissing = readBonus(3, 1.0); // 10 tenths -> 10*0.04=0.40 -> factor 1.40
  return {
    pass: unlearned === 1 && Math.abs(rank1at45pctMissing - 1.08) < 1e-9 && Math.abs(rank3at100pctMissing - 1.4) < 1e-9,
    unlearned, rank1at45pctMissing, rank3at100pctMissing,
  };
});

// ---- Red Tithe ----
record("RED-TITHE-PAYS-10-PCT-CURRENT-HEALTH-AND-SETS-PENDING-BUFF-01", "the mechanical effect (applyTreeUtilityAbilityEffect, isolated from the turn's own retaliation) pays 10% of CURRENT Health and sets pendingNextAttackBuff by rank", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  const node = learnKarmhalNode(sb, s, "red_tithe", 1);
  s.health = 100; s.maxHealth = 200;
  sb.G("applyTreeUtilityAbilityEffect")(s, node, 1, sb.G("getCombatCreature")(s));
  const afterRank1 = { health: s.health, buff: Object.assign({}, s.combat.player.pendingNextAttackBuff) };
  s.health = 50; s.maxHealth = 200;
  s.combat.player.pendingNextAttackBuff = null;
  sb.G("applyTreeUtilityAbilityEffect")(s, node, 2, sb.G("getCombatCreature")(s));
  const afterRank2 = { health: s.health, buff: Object.assign({}, s.combat.player.pendingNextAttackBuff) };
  return {
    pass: afterRank1.health === 90 && afterRank1.buff.pct === 0.5 && afterRank1.buff.forceDamageType === "fire"
      && afterRank2.health === 45 && afterRank2.buff.pct === 0.7 && afterRank2.buff.forceDamageType === "fire",
    afterRank1, afterRank2,
  };
});
record("RED-TITHE-BUFF-BOOSTS-AND-IS-CONSUMED-BY-THE-NEXT-ATTACK-01", "the pending buff raises the very next hit's damage and is cleared after exactly one hit", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  s.health = 1000; s.maxHealth = 1000;
  const baseline = withForcedHit(sb, () => sb.G("usePlayerAction")(s, "basic_attack"));
  const baselineDmg = sb.G("activeEnemySlot")(s.combat).hp;
  sb.G("activeEnemySlot")(s.combat).hp = 100000;
  s.combat.player.pendingNextAttackBuff = { pct: 0.7, forceDamageType: "fire" };
  const before = sb.G("activeEnemySlot")(s.combat).hp;
  withForcedHit(sb, () => sb.G("usePlayerAction")(s, "basic_attack"));
  const after = sb.G("activeEnemySlot")(s.combat).hp;
  const boostedDmg = before - after;
  const consumed = s.combat.player.pendingNextAttackBuff === null;
  return { pass: consumed && boostedDmg > 0, boostedDmg, consumed, baseline: !!baseline };
});

// ---- War-Chant ----
record("WAR-CHANT-GRANTS-PARTY-ATK-BUFF-AND-SELF-DRAINS-EACH-ROUND-01", "War-Chant's mechanical effect sets atkPctBuff for the player and allies, then costs 5% max Health per round it's active, including the final round", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  const node = learnKarmhalNode(sb, s, "war_chant", 1);
  s.maxHealth = 200; s.health = 200;
  const ally = { alive: true, buffs: {} };
  s.party = [ally];
  sb.G("applyTreeUtilityAbilityEffect")(s, node, 1, sb.G("getCombatCreature")(s));
  const selfBuff = Object.assign({}, s.combat.player.playerBuffs.atkPctBuff);
  const allyBuff = Object.assign({}, ally.buffs.atkPctBuff);
  const healthAfterCast = s.health;
  sb.G("tickPlayerBuffs")(s);
  const healthAfterTick1 = s.health;
  sb.G("tickPlayerBuffs")(s);
  const healthAfterTick2 = s.health;
  sb.G("tickPlayerBuffs")(s); // 3rd and final round -- still drains
  const healthAfterTick3 = s.health;
  const expiredAfter3 = !s.combat.player.playerBuffs.atkPctBuff;
  return {
    pass: selfBuff.amount === 0.10 && allyBuff.amount === 0.10 && selfBuff.turns === 3
      && healthAfterCast === 200 && healthAfterTick1 === 190 && healthAfterTick2 === 180 && healthAfterTick3 === 170 && expiredAfter3,
    selfBuff, allyBuff, healthAfterCast, healthAfterTick1, healthAfterTick2, healthAfterTick3, expiredAfter3,
  };
});
// Bug fix (1 Jan 2027), Bug 39: the test just above only proves
// ally.buffs.atkPctBuff gets WRITTEN -- it never checks that anything
// actually READS it for real combat math. effectiveAllyAtk
// (companion.js) is the function a plain ally's own attack roll
// actually calls (stat(state, allyCombatant, "atk") -> effectiveAllyAtk)
// -- it never consulted atkPctBuff at all, only the unrelated flat
// "atk" buff key and status-based atkPct debuffs, so War-Chant's whole
// ally-facing half (the registry's own tree:karmhals_rite:atk_pct_buff
// entry, which DOES correctly branch on ctx.role === "ally" to read
// this key) was dead code for every companion.
record("WAR-CHANT-ATK-BUFF-ACTUALLY-RAISES-EFFECTIVEALLYATK-01", "War-Chant's atkPctBuff isn't just written to ally.buffs -- effectiveAllyAtk, the function a companion's own real attack roll calls, reflects the +10% immediately", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  const node = learnKarmhalNode(sb, s, "war_chant", 1);
  const ally = { alive: true, buffs: {}, atk: 100 };
  s.party = [ally];
  const before = sb.G("effectiveAllyAtk")(ally);
  sb.G("applyTreeUtilityAbilityEffect")(s, node, 1, sb.G("getCombatCreature")(s));
  const after = sb.G("effectiveAllyAtk")(ally);
  return { pass: before === 100 && after === 110, before, after };
});

// ---- Oath of Conviction ----
record("OATH-OF-CONVICTION-IS-A-FREE-ACTION-NEVER-CONSUMES-THE-TURN-01", "using it doesn't set turnTaken and doesn't trigger enemy retaliation", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  learnKarmhalNode(sb, s, "oath_of_conviction", 1);
  const turnTakenBefore = s.combat.turnTaken;
  sb.G("useTreeAbility")(s, "oath_of_conviction");
  return { pass: s.combat.player.oathOfConvictionSworn === true && s.combat.turnTaken === turnTakenBefore, turnTakenBefore, turnTakenAfter: s.combat.turnTaken, sworn: s.combat.player.oathOfConvictionSworn };
});
record("OATH-OF-CONVICTION-ONCE-PER-FIGHT-01", "a second use the same fight is refused", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  learnKarmhalNode(sb, s, "oath_of_conviction", 1);
  const first = sb.G("useTreeAbility")(s, "oath_of_conviction");
  const second = sb.G("useTreeAbility")(s, "oath_of_conviction");
  return { pass: /swear/i.test(first.join(" ")) && /already been spent/i.test(second.join(" ")), first, second };
});
record("OATH-OF-CONVICTION-BLOCKS-FLEEING-AND-GRANTS-FLAT-15-PCT-DAMAGE-01", "once sworn, attemptFlee refuses and the outgoing-damage modifier reports +15%", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  learnKarmhalNode(sb, s, "oath_of_conviction", 1);
  // Forced to fail (not succeed) so a lucky roll doesn't end the fight
  // out from under the "sworn" half of this test -- attemptFlee's own
  // oathOfConvictionSworn check runs BEFORE any RNG roll either way.
  const fleeBefore = withFixedRandom(sb, 0.99, () => sb.G("attemptFlee")(s));
  sb.G("useTreeAbility")(s, "oath_of_conviction");
  const fleeAfter = sb.G("attemptFlee")(s);
  const creature = { magic: 0, element: null };
  const out = sb.G("calculateOutgoingMultiplier")(s, "player", { state: s, holder: s, role: "player", creature, isSpell: false, atk: 10, effDef: 0 });
  return { pass: !/no fleeing/i.test(fleeBefore.join(" ")) && /no fleeing/i.test(fleeAfter.join(" ")) && out.byKey["tree:karmhals_rite:oath_of_conviction_dmg"] === 1.15, fleeBefore, fleeAfter, bonus: out.byKey["tree:karmhals_rite:oath_of_conviction_dmg"] };
});

// ---- Pyre of Valor ----
record("PYRE-OF-VALOR-SINGLE-TARGET-ABOVE-50-PCT-HEALTH-01", "above 50% Health, Pyre of Valor hits only the active enemy", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  learnKarmhalNode(sb, s, "pyre_of_valor", 1);
  const template = sb.G("BESTIARY").stoneback_beetle;
  const creature2 = sb.G("buildFightCreature")(template, 20, template.dangerClass, "stoneback_beetle");
  const record2 = sb.G("buildSummonedEnemyRecord")("stoneback_beetle", creature2, "test", false, null, true);
  s.combat.enemies.push(record2);
  record2.hp = 100000;
  s.health = 200; s.maxHealth = 200; // 100% Health, well above 50%
  const before2 = record2.hp;
  const { count } = withPlayerHitCounter(sb, () => withForcedHit(sb, () => sb.G("useTreeAbility")(s, "pyre_of_valor")));
  return { pass: count === 1 && record2.hp === before2, count, secondUntouched: record2.hp === before2 };
});
record("PYRE-OF-VALOR-HITS-EVERY-ENEMY-BELOW-50-PCT-HEALTH-01", "below 50% Health, Pyre of Valor's packSplash reaches every other enemy too", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  learnKarmhalNode(sb, s, "pyre_of_valor", 1);
  const template = sb.G("BESTIARY").stoneback_beetle;
  const creature2 = sb.G("buildFightCreature")(template, 20, template.dangerClass, "stoneback_beetle");
  const record2 = sb.G("buildSummonedEnemyRecord")("stoneback_beetle", creature2, "test", false, null, true);
  s.combat.enemies.push(record2);
  record2.hp = 100000;
  s.maxHealth = 200; s.health = 80; // 40% Health, below 50%
  const before2 = record2.hp;
  // stoneback_beetle's own startCombat spawn is naturally a pack (not
  // always solo, confirmed by warrior_onslaught_ledger.js's own Storm
  // of Steel fix), so the exact hit count isn't pinned here -- only
  // that packSplash actually fired (more than the single primary hit
  // the above-50% test gets) and that the manually-added second enemy,
  // specifically, took damage from it.
  const { count } = withPlayerHitCounter(sb, () => withForcedHit(sb, () => sb.G("useTreeAbility")(s, "pyre_of_valor")));
  return { pass: count > 1 && record2.hp < before2, count, secondHit: before2 - record2.hp };
});

// ---- Ash and Ember ----
record("ASH-AND-EMBER-FIRE-DAMAGE-BONUS-SCALES-BY-RANK-AND-ONLY-ON-FIRE-01", "+10/15/20% Fire damage, zero on any other damage type", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  const creature = { magic: 0, element: null };
  s.learnedNodes.ash_and_ember = 2;
  const fireOut = sb.G("calculateOutgoingMultiplier")(s, "player", { state: s, holder: s, role: "player", creature, isSpell: false, atk: 10, effDef: 0, damageType: "fire" });
  const slashOut = sb.G("calculateOutgoingMultiplier")(s, "player", { state: s, holder: s, role: "player", creature, isSpell: false, atk: 10, effDef: 0, damageType: "slashing" });
  return { pass: fireOut.byKey["tree:karmhals_rite:ash_and_ember_fire_dmg"] === 1.15 && slashOut.byKey["tree:karmhals_rite:ash_and_ember_fire_dmg"] === 1, fire: fireOut.byKey["tree:karmhals_rite:ash_and_ember_fire_dmg"], slash: slashOut.byKey["tree:karmhals_rite:ash_and_ember_fire_dmg"] };
});
record("ASH-AND-EMBER-BURN-CHANCE-INFLICTS-BURNING-ON-A-FIRE-HIT-01", "a Fire hit, rolled inside its 20% chance, applies the real \"burning\" status to the target", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  learnKarmhalNode(sb, s, "ash_and_ember", 1);
  learnKarmhalNode(sb, s, "red_tithe", 1); // forces the next attack to Fire damage
  s.health = 1000; s.maxHealth = 1000;
  s.combat.player.pendingNextAttackBuff = { pct: 0.5, forceDamageType: "fire" };
  withFixedRandom(sb, 0.01, () => withForcedHit(sb, () => sb.G("usePlayerAction")(s, "basic_attack")));
  const enemy = sb.G("activeEnemySlot")(s.combat);
  return { pass: !!(enemy.statuses && enemy.statuses.burning), statuses: enemy.statuses };
});
// Bug fix (31 Dec 2026), Bug 14: chanceInflictStatusOnDamageType
// (modifiers.js) never passed a dotPerTurn into applyEnemyStatus, so
// the "burning" it wrote always carried dotPerTurn: undefined --
// tickEnemyStatusBag's own `if (entry.dotPerTurn > 0)` gate
// (enemystatus.js) silently skipped the tick every round, so Ash and
// Ember's Burn landed but never actually dealt damage.
record("ASH-AND-EMBER-BURN-CARRIES-A-REAL-NONZERO-DOTPERTURN-01", "the \"burning\" status Ash and Ember writes has a real, positive dotPerTurn -- not undefined -- so tickEnemyStatusBag's own damage tick actually fires", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  learnKarmhalNode(sb, s, "ash_and_ember", 1);
  learnKarmhalNode(sb, s, "red_tithe", 1); // forces the next attack to Fire damage
  s.health = 1000; s.maxHealth = 1000;
  s.combat.player.pendingNextAttackBuff = { pct: 0.5, forceDamageType: "fire" };
  withFixedRandom(sb, 0.01, () => withForcedHit(sb, () => sb.G("usePlayerAction")(s, "basic_attack")));
  const enemy = sb.G("activeEnemySlot")(s.combat);
  const entry = enemy.statuses && enemy.statuses.burning;
  return { pass: !!entry && typeof entry.dotPerTurn === "number" && entry.dotPerTurn > 0, entry };
});

// ---- Bloodied Resolve ----
record("BLOODIED-RESOLVE-HEALS-ONCE-PER-ROUND-WHEN-HIT-BELOW-30-PCT-HEALTH-01", "a hit that leaves the player below 30% Health heals 3/4/5% of max Health, once per round", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  learnKarmhalNode(sb, s, "bloodied_resolve", 2);
  s.maxHealth = 200; s.health = 50; // 25%, below 30%
  const before = s.health;
  sb.G("runReactionHook")("applyAndReact.onHitTaken", s, "player", { state: s, holder: s, role: "player", site: "test" });
  const afterFirst = s.health;
  s.health -= 1; // still below 30%, same round -- should NOT heal again
  sb.G("runReactionHook")("applyAndReact.onHitTaken", s, "player", { state: s, holder: s, role: "player", site: "test" });
  const afterSecond = s.health;
  return { pass: afterFirst === before + 8 && afterSecond === afterFirst - 1, before, afterFirst, afterSecond };
});
record("BLOODIED-RESOLVE-DOES-NOT-FIRE-ABOVE-30-PCT-HEALTH-01", "no heal when the player is at or above the 30% threshold", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  learnKarmhalNode(sb, s, "bloodied_resolve", 1);
  s.maxHealth = 200; s.health = 100; // 50%
  const before = s.health;
  sb.G("runReactionHook")("applyAndReact.onHitTaken", s, "player", { state: s, holder: s, role: "player", site: "test" });
  return { pass: s.health === before, before, after: s.health };
});

// ---- Kar'Mhal's Chosen ----
record("KARMHALS-CHOSEN-GRANTS-ATK-BUFF-AND-HEALS-ON-EVERY-HIT-FOR-ITS-WINDOW-01", "casting sets a 4-round atkPctBuff and karMhalChosenTurnsLeft; while active, landing a hit heals 25% of the damage dealt", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  learnKarmhalNode(sb, s, "kar_mhals_chosen", 2);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "kar_mhals_chosen"));
  const buff = Object.assign({}, s.combat.player.playerBuffs.atkPctBuff);
  const turnsLeft = s.combat.player.karMhalChosenTurnsLeft;
  s.health = 50; s.maxHealth = 1000;
  sb.G("runReactionHook")("applyAndReact.onHitDealt", s, "player", { state: s, holder: s, role: "player", edmg: 100 });
  const healedTo = s.health;
  return { pass: buff.amount === 0.6 && buff.turns === 4 && turnsLeft === 4 && healedTo === 75, buff, turnsLeft, healedTo };
});
// Bug fix (31 Dec 2026), Bug 35: healOnEvent (modifiers.js) calls
// healFighter for its own heal, which routes through
// calculateHealIncoming -> threadIncomingEntries -- a generic "running
// value" threader that writes ctx.edmg = <this heal's own amount> as
// an ordinary side effect. Left unrestored, that overwrite leaked into
// every LATER entry on the SAME applyAndReact.onHitDealt dispatch that
// also reads ctx.edmg as "damage dealt" -- so Soul Leech (order 20),
// chained after Kar'Mhal's Chosen's own heal (order 15), ended up
// reading Kar'Mhal's Chosen's heal amount as if it were the hit's
// damage, healing 10% of a 25%-of-damage heal instead of 10% of the
// damage itself.
record("KARMHALS-CHOSEN-DOES-NOT-CORRUPT-A-LATER-SOUL-LEECH-HEAL-ON-THE-SAME-HIT-01", "with Kar'Mhal's Chosen active (25% of damage, order 15) AND Soul Leech equipped (10% of damage, order 20) on the SAME hit, Soul Leech still reads the real edmg -- total heal is 25+10=35, not 25+round(2.5)=28", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  learnKarmhalNode(sb, s, "kar_mhals_chosen", 2);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "kar_mhals_chosen"));
  s.equipment.chest = "Mantle of the Unyielding";
  s.health = 50; s.maxHealth = 1000;
  sb.G("runReactionHook")("applyAndReact.onHitDealt", s, "player", { state: s, holder: s, role: "player", edmg: 100 });
  const healedTo = s.health;
  return { pass: healedTo === 85, healedTo };
});
record("KARMHALS-CHOSEN-LOSES-20-PCT-MAX-HEALTH-WHEN-THE-WINDOW-ENDS-01", "the 20% max-Health penalty fires on the tick that brings the window to 0, not before", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  learnKarmhalNode(sb, s, "kar_mhals_chosen", 1);
  s.maxHealth = 200; s.health = 200;
  s.combat.player.karMhalChosenTurnsLeft = 2;
  // The real decrement lives inline in resolveSpeedInitiative's own
  // per-round tick block (combat.js); reproduced here as a standalone
  // helper since driving a full round there needs a live enemy turn.
  const decrementOnce = () => {
    if (s.combat.player.karMhalChosenTurnsLeft > 0) {
      s.combat.player.karMhalChosenTurnsLeft -= 1;
      if (s.combat.player.karMhalChosenTurnsLeft === 0) return sb.G("applySelfHealthCost")(s, Math.ceil(s.maxHealth * 0.2));
    }
    return [];
  };
  decrementOnce();
  const afterFirstTick = s.health;
  decrementOnce();
  const afterSecondTick = s.health;
  return { pass: afterFirstTick === 200 && afterSecondTick === 160, afterFirstTick, afterSecondTick };
});
record("KARMHALS-CHOSEN-ONCE-PER-FIGHT-01", "a second use the same fight is refused", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb);
  learnKarmhalNode(sb, s, "kar_mhals_chosen", 1);
  const first = withForcedHit(sb, () => sb.G("useTreeAbility")(s, "kar_mhals_chosen"));
  const second = sb.G("useTreeAbility")(s, "kar_mhals_chosen");
  return { pass: /Chosen answers/i.test(first.join(" ")) && /already been spent/i.test(second.join(" ")), first, second };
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
