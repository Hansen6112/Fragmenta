// Ability Tree Framework (Tree Rules handoff, 23 Dec), step 4: respec.
// Covers respecAbilityTrees (js/engine/abilitytrees.js) and the real
// `respec` parser command/cmdRespec against the placeholder "a respec
// token" item (js/data/items.js) and its 100 x level gold cost.
const { buildSandbox } = require("../sim/sim_common.js");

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

function freshStubState(sb, abilityPoints) {
  const s = sb.G("new GameState()");
  s.class = "stub_class";
  s.abilityPoints = abilityPoints;
  return s;
}

record("ATF4-RESPECABILITYTREES-REFUNDS-EVERY-POINT-01", "respecAbilityTrees refunds the exact sum of every learned node's own rank", () => {
  const sb = buildSandbox(true);
  const s = freshStubState(sb, 2);
  s.learnedNodes = { stub_root: 1, stub_rank_node: 5, stub_pair_a: 2 }; // 8 points spent
  const refund = sb.G("respecAbilityTrees")(s);
  return { pass: refund === 8 && s.abilityPoints === 10, refund, abilityPoints: s.abilityPoints };
});

record("ATF4-RESPECABILITYTREES-CLEARS-LEARNEDNODES-AND-PASSIVES-01", "respecAbilityTrees empties learnedNodes and passives completely", () => {
  const sb = buildSandbox(true);
  const s = freshStubState(sb, 0);
  s.learnedNodes = { stub_root: 1 };
  s.passives = ["stub_root"];
  sb.G("respecAbilityTrees")(s);
  return { pass: Object.keys(s.learnedNodes).length === 0 && s.passives.length === 0 };
});

record("ATF4-RESPECABILITYTREES-REOPENS-AN-EXCLUSIVE-PAIR-01", "after a respec, the partner of a previously-taken exclusive node can be learned -- canLearnNode no longer sees the old choice", () => {
  const sb = buildSandbox(true);
  const s = freshStubState(sb, 20);
  s.learnedNodes = { stub_root: 1, stub_rank_node: 5 };
  sb.G("learnNode")(s, "stub_class", "stub_tree", "stub_pair_a");
  const blockedBefore = sb.G("canLearnNode")(s, "stub_class", "stub_tree", "stub_pair_b");
  sb.G("respecAbilityTrees")(s);
  s.learnedNodes.stub_root = 1;
  s.learnedNodes.stub_rank_node = 5; // same prereqs re-spent, just not through learnNode's own cost (this test is about the lock, not the spend)
  const allowedAfter = sb.G("canLearnNode")(s, "stub_class", "stub_tree", "stub_pair_b");
  return { pass: blockedBefore.ok === false && allowedAfter.ok === true, blockedBefore, allowedAfter };
});

record("ATF4-RESPECABILITYTREES-REOPENS-A-FORK-01", "after a respec, a node on the OTHER fork can be learned -- the old fork commitment is gone", () => {
  const sb = buildSandbox(true);
  const s = freshStubState(sb, 20);
  s.unlockedAdvanced.stub_advanced_flag = true;
  s.learnedNodes = { stub_root: 1, stub_rank_node: 5, stub_pair_a: 2 }; // unlock the advanced tree
  sb.G("learnNode")(s, "stub_class", "stub_advanced_tree", "stub_adv_root");
  sb.G("learnNode")(s, "stub_class", "stub_advanced_tree", "stub_fork_a1");
  const blockedBefore = sb.G("canLearnNode")(s, "stub_class", "stub_advanced_tree", "stub_fork_b1");
  sb.G("respecAbilityTrees")(s);
  s.unlockedAdvanced.stub_advanced_flag = true; // permanent flag -- untouched by respec, re-affirmed here only because the test re-derives the base points below
  s.learnedNodes = { stub_root: 1, stub_rank_node: 5, stub_pair_a: 2, stub_adv_root: 1 }; // stub_fork_b1's own prereq
  const allowedAfter = sb.G("canLearnNode")(s, "stub_class", "stub_advanced_tree", "stub_fork_b1");
  return { pass: blockedBefore.ok === false && allowedAfter.ok === true, blockedBefore, allowedAfter };
});

record("ATF4-RESPECABILITYTREES-KEEPS-DISCOVERIES-01", "respecAbilityTrees never touches discoveredTrees/unlockedAdvanced -- discoveries and story flags are kept", () => {
  const sb = buildSandbox(true);
  const s = freshStubState(sb, 0);
  s.discoveredTrees.some_secret = true;
  s.unlockedAdvanced.stub_advanced_flag = true;
  s.learnedNodes = { stub_root: 1 };
  sb.G("respecAbilityTrees")(s);
  return { pass: s.discoveredTrees.some_secret === true && s.unlockedAdvanced.stub_advanced_flag === true };
});

record("ATF4-RESPECABILITYTREES-CAN-NEWLY-LOCK-AN-ADVANCED-TREE-AGAIN-01", "after a respec that also drops base-tree points, the advanced tree's own isAdvancedTreeUnlocked goes back to false -- the live half of its unlock, not the permanent flag", () => {
  const sb = buildSandbox(true);
  const s = freshStubState(sb, 0);
  s.unlockedAdvanced.stub_advanced_flag = true;
  s.learnedNodes = { stub_root: 1, stub_rank_node: 5, stub_pair_a: 2 };
  const tree = sb.G("getTreeById")("stub_class", "stub_advanced_tree");
  const beforeRespec = sb.G("isAdvancedTreeUnlocked")(s, "stub_class", tree);
  sb.G("respecAbilityTrees")(s);
  const afterRespec = sb.G("isAdvancedTreeUnlocked")(s, "stub_class", tree);
  return { pass: beforeRespec === true && afterRespec === false, beforeRespec, afterRespec };
});

function playerWithLearnedStubNode(sb) {
  const s = sb.makePlayer("warrior", 10);
  s.class = "stub_class";
  s.abilityPoints = 5;
  sb.G("learnNode")(s, "stub_class", "stub_tree", "stub_root");
  return s;
}

record("ATF4-CMDRESPEC-REFUSES-WITHOUT-ANYTHING-LEARNED-01", "cmdRespec refuses with nothing spent, before even checking for the token", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 10);
  const cmdRespec = sb.G("cmdRespec");
  const lines = cmdRespec(s);
  return { pass: /haven't spent/i.test(lines.join(" ")) };
});

record("ATF4-CMDRESPEC-REFUSES-WITHOUT-THE-TOKEN-01", "cmdRespec refuses when the player has points spent but no respec token in inventory", () => {
  const sb = buildSandbox(true);
  const s = playerWithLearnedStubNode(sb);
  const cmdRespec = sb.G("cmdRespec");
  const lines = cmdRespec(s);
  return { pass: /need a respec token/i.test(lines.join(" ")) && s.learnedNodes.stub_root === 1 };
});

record("ATF4-CMDRESPEC-REFUSES-WITHOUT-ENOUGH-GOLD-01", "cmdRespec refuses when the player has the token but not 100 x level gold, and does NOT consume the token", () => {
  const sb = buildSandbox(true);
  const s = playerWithLearnedStubNode(sb);
  s.inventory.push("a respec token");
  s.gold = 0;
  const cmdRespec = sb.G("cmdRespec");
  const lines = cmdRespec(s);
  return { pass: /gold/i.test(lines.join(" ")) && s.inventory.includes("a respec token") && s.learnedNodes.stub_root === 1 };
});

record("ATF4-CMDRESPEC-REFUSES-IN-COMBAT-01", "cmdRespec refuses while state.combat is set, before touching the token/gold/points at all", () => {
  const sb = buildSandbox(true);
  const s = playerWithLearnedStubNode(sb);
  s.inventory.push("a respec token");
  s.gold = 100 * s.level;
  sb.G("startCombat")(s, "stoneback_beetle", s.level);
  const cmdRespec = sb.G("cmdRespec");
  const goldBefore = s.gold;
  const lines = cmdRespec(s);
  return { pass: /in combat/i.test(lines.join(" ")) && s.inventory.includes("a respec token") && s.gold === goldBefore && s.learnedNodes.stub_root === 1 };
});

record("ATF4-CMDRESPEC-SUCCEEDS-AND-CONSUMES-EXACTLY-ONE-TOKEN-AND-THE-RIGHT-GOLD-01", "cmdRespec, with the token and enough gold outside combat, refunds every point, consumes exactly 1 token, and spends exactly 100 x level gold", () => {
  const sb = buildSandbox(true);
  const s = playerWithLearnedStubNode(sb);
  s.inventory.push("a respec token", "a respec token"); // 2 tokens -- only 1 should be consumed
  const cost = 100 * s.level;
  s.gold = cost + 50;
  const abilityPointsBefore = s.abilityPoints;
  const cmdRespec = sb.G("cmdRespec");
  const lines = cmdRespec(s);
  const tokenCount = s.inventory.filter((i) => i === "a respec token").length;
  return {
    pass: Object.keys(s.learnedNodes).length === 0 && s.abilityPoints === abilityPointsBefore + 1 && tokenCount === 1 && s.gold === 50 && /refunded/i.test(lines.join(" ")),
    abilityPointsAfter: s.abilityPoints, tokenCount, gold: s.gold, lines,
  };
});

record("ATF4-RESPEC-TOKEN-ITEM-EXISTS-WITH-A-RESERVED-SOURCE-01", "\"a respec token\" is a real ITEM_DEFS entry, flagged respecToken, with the reserved \"placeholder\" source (no real delivery path yet, on purpose)", () => {
  const sb = buildSandbox(true);
  const def = sb.G("ITEM_DEFS")["a respec token"];
  return { pass: !!def && def.respecToken === true && def.source === "placeholder", def };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
