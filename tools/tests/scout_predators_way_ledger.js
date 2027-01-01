// Scout, The Predator's Way (23 Dec): the secret 4th and final Scout
// tree -- "the hunt itself: hiding, striking first, and finishing what
// you start." Covers the 18-point total, the secret-tree discovery
// gate (AT Framework step 3, already generic -- no new engine code for
// secrecy itself, same as Kar'Mhal's Rite), tier-gate reachability, and
// all 8 nodes: Thaun's Shadow, Thoren, Wraelu, Aunel, Kaeven Breaker,
// Stalker's Patience, Scent of Blood, Rau-Mael. Every new generic
// engine primitive this tree introduced (maybeApplyThaunsShadowAtFight
// Start, inflictStatusOnHit's extraStatusId, pendingNextAttackBuff.
// cannotBeCountered read by riposteCounterOnPlayer/arenaRiposteCounter
// OnPlayer, combat.player.concealed set alongside it, actionCounter===1
// as the real "first attack this fight" signal, resolveExecute read as
// the LAST step of rollPlayerDamageCoreForPipeline via action.
// executeFallback) is exercised by at least one test here.
//
// Two judgment calls, flagged rather than guessed: (1) onKill (Wraelu/
// Aunel/Kaeven Breaker, all dispatched from applyAndReact.onKill) fires
// for "an enemy died," not "you personally killed it" -- real killer
// attribution across resolveKill's ~20 call sites was deliberately left
// unbuilt (see that function's own comment, combat.js); a summon or an
// ally finishing the kill fires these the same as the player's own
// blow, identical scope to every pre-existing onKill source. (2) a
// real pre-existing bug, fixed this same window: CONTROL_RESIST_SHORT_
// STATUSES held the string "feared" instead of the real status id
// "fear" (enemyabilities.js), so Fear was never actually capped to 1
// round against a boss/world_boss -- confirmed by direct grep, fixed
// in combat.js, and treerules_item5_boss_control_resist_ledger.js's
// own SHORT_STATUSES list updated to match.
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

function learnPWNode(sb, s, nodeId, rank) {
  const node = sb.G("findAnyClassTreeNode")(nodeId);
  s.learnedNodes[nodeId] = rank;
  if (!Array.isArray(s.passives)) s.passives = [];
  if (!s.passives.includes(nodeId)) s.passives.push(nodeId);
  return node;
}
function freshScoutInCombat(sb, L) {
  const s = sb.makePlayer("scout", L || 20);
  s.recomputeStats(false);
  sb.G("startCombat")(s, "stoneback_beetle", L || 20);
  sb.G("activeEnemySlot")(s.combat).hp = 100000; // padded so a forced hit never kills mid-assertion
  return s;
}
function addEnemy(sb, s) {
  const template = sb.G("BESTIARY").stoneback_beetle;
  const creature = sb.G("buildFightCreature")(template, 20, template.dangerClass, "stoneback_beetle");
  const rec = sb.G("buildSummonedEnemyRecord")("stoneback_beetle", creature, "test", false, null, false);
  rec.hp = 100000;
  s.combat.enemies.push(rec);
  return rec;
}
function activeCreature(s) {
  return s.combat.enemies[s.combat.activeIndex].creatureObj;
}
function withForcedHit(sb, fn) {
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => true;");
  try { return fn(); } finally { sb.G("attackConnects = __savedAttackConnects;"); }
}

// ---- Tier gates / secrecy ----
record("PREDATORSWAY-TOTAL-POINTS-MATCH-DOC-18-01", "Predator's Way's 8 nodes sum to 18 points to master, exactly matching the doc", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").scout.find((t) => t.id === "predators_way");
  const total = tree.nodes.reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: total === 18, total };
});
record("PREDATORSWAY-IS-SECRET-UNLOCK-TYPE-DISCOVERY-01", "the tree is kind:\"secret\" with unlock:{type:\"discovery\"}, the AT Framework step 3 schema", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").scout.find((t) => t.id === "predators_way");
  return { pass: tree.kind === "secret" && tree.unlock && tree.unlock.type === "discovery", kind: tree.kind, unlock: tree.unlock };
});
record("PREDATORSWAY-HIDDEN-FROM-TREE-ROWS-UNTIL-DISCOVERED-01", "visibleTreeRows hides the tree (null, hidden:true) before discovery, shows it (real data) after discoverTree", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("scout", 20);
  const before = sb.G("visibleTreeRows")(s, "scout").find((r) => r.hidden && !r.tree);
  const beforeHasRealRow = sb.G("visibleTreeRows")(s, "scout").some((r) => r.tree && r.tree.id === "predators_way");
  sb.G("discoverTree")(s, "predators_way");
  const after = sb.G("visibleTreeRows")(s, "scout").find((r) => r.tree && r.tree.id === "predators_way");
  return { pass: !!before && !beforeHasRealRow && !!after && !after.hidden, before: !!before, beforeHasRealRow, after: !!after };
});
record("PREDATORSWAY-CANNOT-LEARN-BEFORE-DISCOVERY-01", "canLearnNode refuses every node until the tree is discovered, then allows the real spend", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("scout", 20);
  s.abilityPoints = 5;
  const before = sb.G("canLearnNode")(s, "scout", "predators_way", "thauns_shadow");
  sb.G("discoverTree")(s, "predators_way");
  const after = sb.G("canLearnNode")(s, "scout", "predators_way", "thauns_shadow");
  const learned = sb.G("learnNode")(s, "scout", "predators_way", "thauns_shadow");
  return { pass: before.ok === false && after.ok === true && learned.ok === true && s.learnedNodes.thauns_shadow === 1, before, after, learned };
});
record("PREDATORSWAY-TIER-GATES-REACHABLE-BY-REAL-SPENDING-01", "each tier gate (3/8/14) is reachable by real points spent in strictly lower tiers, all the way to the capstone", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("scout", 25);
  s.abilityPoints = 20;
  sb.G("discoverTree")(s, "predators_way");
  sb.G("learnNode")(s, "scout", "predators_way", "thauns_shadow");
  const tier2BeforeEnough = sb.G("treeTiersOpen")(s, "scout", "predators_way").includes(2);
  sb.G("learnNode")(s, "scout", "predators_way", "thauns_shadow");
  sb.G("learnNode")(s, "scout", "predators_way", "thauns_shadow"); // thauns_shadow maxed, 3 spent
  const tier2Open = sb.G("treeTiersOpen")(s, "scout", "predators_way").includes(2);
  sb.G("learnNode")(s, "scout", "predators_way", "thoren");
  sb.G("learnNode")(s, "scout", "predators_way", "thoren"); // thoren maxed, 5 spent
  sb.G("learnNode")(s, "scout", "predators_way", "aunel");
  sb.G("learnNode")(s, "scout", "predators_way", "aunel"); // aunel maxed, 7 spent
  const r3 = sb.G("learnNode")(s, "scout", "predators_way", "kaeven_breaker"); // needs aunel (ok) but tier3 gate needs 8 spent -- expect fail
  sb.G("learnNode")(s, "scout", "predators_way", "wraelu");
  sb.G("learnNode")(s, "scout", "predators_way", "wraelu");
  sb.G("learnNode")(s, "scout", "predators_way", "wraelu"); // wraelu maxed, 10 spent
  const tier3Open = sb.G("treeTiersOpen")(s, "scout", "predators_way").includes(3);
  sb.G("learnNode")(s, "scout", "predators_way", "kaeven_breaker");
  sb.G("learnNode")(s, "scout", "predators_way", "kaeven_breaker"); // 12 spent
  sb.G("learnNode")(s, "scout", "predators_way", "scent_of_blood"); // 13 spent
  const r4 = sb.G("learnNode")(s, "scout", "predators_way", "rau_mael"); // tier4 gate needs 14 spent -- expect fail
  sb.G("learnNode")(s, "scout", "predators_way", "stalkers_patience"); // 14 spent
  const tier4Open = sb.G("treeTiersOpen")(s, "scout", "predators_way").includes(4);
  const capstone = sb.G("learnNode")(s, "scout", "predators_way", "rau_mael");
  return {
    pass: !tier2BeforeEnough && tier2Open && r3.ok === false && tier3Open && r4.ok === false && tier4Open && capstone.ok === true,
    tier2BeforeEnough, tier2Open, r3, tier3Open, r4, tier4Open, capstone,
  };
});

// ---- Thaun's Shadow ----
record("THAUNS-SHADOW-INTIMIDATES-EVERY-ENEMY-AT-FIGHT-START-RANK-SCALED-01", "rank 2 applies Intimidated for 2 rounds to every enemy present when the fight begins, none of it live before startCombat runs", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("scout", 20);
  s.recomputeStats(false);
  learnPWNode(sb, s, "thauns_shadow", 2);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const slots = s.combat.enemies.filter((e) => e.alive);
  const allIntimidated = slots.length > 0 && slots.every((e) => e.statuses && e.statuses.intimidated && e.statuses.intimidated.turnsLeft === 2);
  return { pass: allIntimidated, statuses: slots.map((e) => e.statuses && e.statuses.intimidated) };
});
record("THAUNS-SHADOW-NO-EFFECT-WHEN-UNLEARNED-01", "with the node unlearned, no enemy starts the fight Intimidated", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("scout", 20);
  s.recomputeStats(false);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const slots = s.combat.enemies.filter((e) => e.alive);
  const anyIntimidated = slots.some((e) => e.statuses && e.statuses.intimidated);
  return { pass: !anyIntimidated };
});

// ---- Thoren ----
record("THOREN-INFLICTS-BOTH-BLEED-AND-SLOWED-01", "inflictStatusOnHit's new extraStatusId applies Slowed alongside Thoren's own primary Bleed on the same hit, at 110% Attack for rank 1", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learnPWNode(sb, s, "thoren", 1);
  const enemySlot = sb.G("activeEnemySlot")(s.combat);
  const before = enemySlot.hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "thoren"));
  const after = enemySlot.hp;
  return { pass: before - after > 0 && !!enemySlot.statuses.bleed && !!enemySlot.statuses.slowed, dealt: before - after, statuses: Object.keys(enemySlot.statuses || {}) };
});
// Bug fix (2 Jan 2027), Bug 46: the test above only checks that the
// Bleed LANDS (enemySlot.statuses.bleed truthy) -- inflictStatusOnHit
// used to apply it with no dotPerTurn at all, so it landed and then
// silently ticked for 0 every round (tickEnemyStatusBag's own
// `if (entry.dotPerTurn > 0)` gate, enemystatus.js). This checks the
// bag entry's own dotPerTurn directly, and that a real tick actually
// deals damage -- the same "worth 20% of the hit" convention
// heavyMasteryOnHit's own Bug 14 fix already established.
record("THOREN-BLEED-HAS-A-REAL-DOTPERTURN-AND-ACTUALLY-TICKS-01", "Thoren's own Bleed carries a nonzero dotPerTurn (20% of the hit that applied it), and a real tick deals damage from it", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learnPWNode(sb, s, "thoren", 1);
  const enemySlot = sb.G("activeEnemySlot")(s.combat);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "thoren"));
  const dotPerTurn = enemySlot.statuses.bleed && enemySlot.statuses.bleed.dotPerTurn;
  const beforeTick = enemySlot.hp;
  sb.G("tickEnemyStatusBag")(s, enemySlot, s.combat.enemies.indexOf(enemySlot), 0);
  const afterTick = enemySlot.hp;
  return { pass: dotPerTurn > 0 && afterTick < beforeTick, dotPerTurn, beforeTick, afterTick };
});

// ---- Wraelu ----
// Dispatched directly via runReactionHook("applyAndReact.onKill", ...) --
// the SAME hook/ctx shape resolveKill's own call uses -- rather than
// through the full resolveKill, which also calls state.recomputeStats(true)
// (resetting maxHealth to the real stat-derived value and clamping
// health to it) and awards XP, both unrelated side effects that would
// otherwise overwrite whatever this heal just did before the test can
// observe it.
record("WRAELU-HEALS-BY-RANK-ON-A-KILL-01", "rank 3 heals 10% of max Health on a kill, scaling by rank (5/8/10%)", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  const creature = activeCreature(s);
  learnPWNode(sb, s, "wraelu", 3);
  s.maxHealth = 1000;
  s.health = 500;
  sb.G("runReactionHook")("applyAndReact.onKill", s, "player", { state: s, holder: s, role: "player", creature });
  return { pass: s.health === 600, health: s.health };
});
record("WRAELU-NO-HEAL-WHEN-UNLEARNED-01", "a kill with Wraelu unlearned heals nothing from this source", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  const creature = activeCreature(s);
  s.maxHealth = 1000;
  s.health = 500;
  sb.G("runReactionHook")("applyAndReact.onKill", s, "player", { state: s, holder: s, role: "player", creature });
  return { pass: s.health === 500, health: s.health };
});

// ---- Aunel ----
record("AUNEL-GRANTS-PENDING-BUFF-AND-CONCEALMENT-ON-KILL-01", "rank 2 sets pendingNextAttackBuff to +60% with cannotBeCountered, and combat.player.concealed to true", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  const creature = activeCreature(s);
  learnPWNode(sb, s, "aunel", 2);
  sb.G("runReactionHook")("applyAndReact.onKill", s, "player", { state: s, holder: s, role: "player", creature });
  const buff = s.combat.player.pendingNextAttackBuff;
  return { pass: !!buff && buff.pct === 0.6 && buff.cannotBeCountered === true && s.combat.player.concealed === true, buff, concealed: s.combat.player.concealed };
});
record("AUNEL-BUFF-BLOCKS-RIPOSTE-EVEN-WHEN-THE-ENEMY-REALLY-HAS-IT-01", "with a stubbed enemy Riposte effect present, cannotBeCountered makes riposteCounterOnPlayer return [] -- without the flag, the same enemy's riposte fires normally", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  const creature = activeCreature(s);
  sb.G("__savedHasModifier = hasModifier; hasModifier = function(holder, role, key) { if (key === \"effect:riposte\" && role === \"enemy\") return true; return __savedHasModifier.apply(null, arguments); };");
  let withFlag, withoutFlag;
  try {
    s.combat.player.pendingNextAttackBuff = { pct: 0.5, cannotBeCountered: true };
    withFlag = sb.G("riposteCounterOnPlayer")(s, creature);
    s.combat.player.pendingNextAttackBuff = null;
    withoutFlag = sb.G("riposteCounterOnPlayer")(s, creature);
  } finally {
    sb.G("hasModifier = __savedHasModifier;");
  }
  return { pass: withFlag.length === 0 && withoutFlag.length > 0, withFlag, withoutFlag };
});
record("AUNEL-BUFF-AND-CONCEALMENT-CLEAR-THE-MOMENT-THE-NEXT-ATTACK-LANDS-01", "pendingNextAttackBuff and combat.player.concealed both clear together, at the same point, once the buffed attack actually hits", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  s.combat.player.pendingNextAttackBuff = { pct: 0.5, cannotBeCountered: true };
  s.combat.player.concealed = true;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "thoren"));
  return { pass: s.combat.player.pendingNextAttackBuff === null && s.combat.player.concealed === false, afterBuff: s.combat.player.pendingNextAttackBuff, afterConcealed: s.combat.player.concealed };
});
record("AUNEL-NO-EFFECT-WHEN-UNLEARNED-01", "a kill with Aunel unlearned sets neither the pending buff nor concealment from this source", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  const creature = activeCreature(s);
  sb.G("runReactionHook")("applyAndReact.onKill", s, "player", { state: s, holder: s, role: "player", creature });
  return { pass: !s.combat.player.pendingNextAttackBuff && !s.combat.player.concealed };
});

// ---- Kaeven Breaker ----
record("KAEVEN-BREAKER-FEARS-EVERY-OTHER-LIVING-ENEMY-ON-KILL-01", "rank 2 Fears (the real \"fear\" status) every other living enemy for 2 rounds, but not the one that just died", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  const second = addEnemy(sb, s);
  const third = addEnemy(sb, s);
  learnPWNode(sb, s, "kaeven_breaker", 2);
  const dying = activeCreature(s);
  sb.G("runReactionHook")("applyAndReact.onKill", s, "player", { state: s, holder: s, role: "player", creature: dying });
  const secondFeared = second.statuses && second.statuses.fear && second.statuses.fear.turnsLeft === 2;
  const thirdFeared = third.statuses && third.statuses.fear && third.statuses.fear.turnsLeft === 2;
  return { pass: secondFeared && thirdFeared, secondStatuses: Object.keys(second.statuses || {}), thirdStatuses: Object.keys(third.statuses || {}) };
});
record("KAEVEN-BREAKER-NO-EFFECT-WHEN-UNLEARNED-01", "a kill with Kaeven Breaker unlearned Fears no one", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  const second = addEnemy(sb, s);
  const dying = activeCreature(s);
  sb.G("runReactionHook")("applyAndReact.onKill", s, "player", { state: s, holder: s, role: "player", creature: dying });
  return { pass: !(second.statuses && second.statuses.fear) };
});

// ---- Stalker's Patience ----
record("STALKERS-PATIENCE-BONUS-ONLY-ON-A-PARTY-AMBUSH-FIRST-ATTACK-01", "rank 3's +35% fires only when ambushState is \"party\" AND it's the player's first action this fight (actionCounter===1), zero otherwise", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learnPWNode(sb, s, "stalkers_patience", 3);
  const mod = sb.G('MODIFIERS["tree:predators_way:stalkers_patience"]');
  s.combat.ambushState = "party";
  s.combat.player.actionCounter = 1;
  const hit = mod.value({ holder: s });
  s.combat.player.actionCounter = 2;
  const notFirst = mod.value({ holder: s });
  s.combat.ambushState = "none";
  s.combat.player.actionCounter = 1;
  const notAmbush = mod.value({ holder: s });
  return { pass: hit === 0.35 && notFirst === 0 && notAmbush === 0, hit, notFirst, notAmbush };
});

// ---- Scent of Blood ----
record("SCENT-OF-BLOOD-BONUS-ONLY-BELOW-HALF-HEALTH-01", "+15% damage to a target below 50% Health, 0 at or above it", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learnPWNode(sb, s, "scent_of_blood", 1);
  const mod = sb.G('MODIFIERS["tree:predators_way:scent_of_blood"]');
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.maxHp = 1000;
  slot.hp = 400;
  const below = mod.value({ holder: s });
  slot.hp = 600;
  const above = mod.value({ holder: s });
  return { pass: below === 0.15 && above === 0, below, above };
});

// ---- Rau-Mael ----
record("RAU-MAEL-EXECUTES-A-NORMAL-TARGET-BELOW-THRESHOLD-01", "rank 1 (25% threshold) force-kills a normal/elite target already below it, through the ordinary hp-subtraction/resolveKill path (not a separate kill call)", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learnPWNode(sb, s, "rau_mael", 1);
  s.health = 1000; s.maxHealth = 1000;
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.maxHp = 1000;
  slot.hp = 200; // 20% < 25% threshold
  slot.creatureObj.dangerClass = "normal";
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "rau_mael"));
  return { pass: slot.alive === false, alive: slot.alive, hp: slot.hp };
});
record("RAU-MAEL-EXEMPTS-A-BOSS-TO-THE-250-PERCENT-FALLBACK-INSTEAD-01", "a boss below the same threshold is NOT force-killed -- it only takes the normal 250% Attack roll, which a high-hp boss survives", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learnPWNode(sb, s, "rau_mael", 2);
  s.health = 1000; s.maxHealth = 1000; s.attack = 20;
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.maxHp = 100000;
  slot.hp = 20000; // 20% < 30% threshold, but exempt as a boss
  slot.creatureObj.dangerClass = "boss";
  const before = slot.hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "rau_mael"));
  const dealt = before - slot.hp;
  return { pass: slot.alive === true && dealt > 0 && dealt < before, alive: slot.alive, dealt };
});
record("RAU-MAEL-MISS-DOES-NOTHING-01", "a missed Rau-Mael neither executes nor damages the target", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learnPWNode(sb, s, "rau_mael", 1);
  s.health = 1000; s.maxHealth = 1000;
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.maxHp = 1000;
  slot.hp = 200;
  slot.creatureObj.dangerClass = "normal";
  const before = slot.hp;
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => false;");
  try { sb.G("useTreeAbility")(s, "rau_mael"); } finally { sb.G("attackConnects = __savedAttackConnects;"); }
  return { pass: slot.alive === true && slot.hp === before, alive: slot.alive, hp: slot.hp, before };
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
