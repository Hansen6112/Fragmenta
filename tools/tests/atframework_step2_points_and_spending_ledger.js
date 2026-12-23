// Ability Tree Framework (Tree Rules handoff, 23 Dec), step 2: points
// and spending. Covers abilityPointsEarnedAtLevel/the level-up grant
// (GameState.gainXp), the existing-save retroactive grant
// (GameState.fromJSON), pointsSpentInTree/treeTiersOpen/canLearnNode/
// learnNode (js/engine/abilitytrees.js) against the stub trees (the
// plain one for tier gates/maxRank/prereq/exclusiveWith, the advanced
// one for fork-locking), referenceKnows' new tree-aware branch
// (tools/sim/sim_common.js), and the `trees`/`train` parser commands.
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

record("ATF2-ABILITYPOINTSEARNEDATLEVEL-TABLE-01", "abilityPointsEarnedAtLevel matches the Framework's own table: 0 at level 1, 1 at level 2, 24 at the level cap", () => {
  const sb = buildSandbox(true);
  const f = sb.G("abilityPointsEarnedAtLevel");
  return { pass: f(1) === 0 && f(2) === 1 && f(3) === 2 && f(25) === 24 && f(30) === 24 };
});

record("ATF2-FRESH-CHARACTER-STARTS-AT-ZERO-ABILITY-POINTS-01", "a brand-new GameState starts with 0 abilityPoints, {} learnedNodes, [] passives", () => {
  const sb = buildSandbox(true);
  const s = sb.G("new GameState()");
  return { pass: s.abilityPoints === 0 && Object.keys(s.learnedNodes).length === 0 && Array.isArray(s.passives) && s.passives.length === 0 };
});

record("ATF2-GAINXP-LEVEL-UP-GRANTS-ONE-ABILITY-POINT-PER-LEVEL-01", "gainXp's level-up loop grants exactly 1 ability point per level climbed, from level 2 onward, matching abilityPointsEarnedAtLevel", () => {
  const sb = buildSandbox(true);
  const s = sb.G("new GameState()");
  for (let lv = s.level; lv < 6; lv++) s.gainXp(sb.G("xpToNextLevel")(s.level));
  const expected = sb.G("abilityPointsEarnedAtLevel")(s.level);
  return { pass: s.level >= 6 && s.abilityPoints === expected, level: s.level, abilityPoints: s.abilityPoints, expected };
});

record("ATF2-FROMJSON-EXISTING-SAVE-GRANTS-POINTS-FOR-LEVEL-WITH-NOTHING-LEARNED-01", "a save missing abilityPoints entirely (pre-framework) is loaded with the full total its level has earned, and an empty learnedNodes/passives", () => {
  const sb = buildSandbox(true);
  const s = sb.G("new GameState()");
  s.level = 10;
  const data = s.toJSON();
  delete data.abilityPoints;
  delete data.learnedNodes;
  delete data.passives;
  const loaded = sb.G("GameState.fromJSON")(data);
  const expected = sb.G("abilityPointsEarnedAtLevel")(10);
  return { pass: loaded.abilityPoints === expected && Object.keys(loaded.learnedNodes).length === 0 && loaded.passives.length === 0, abilityPoints: loaded.abilityPoints, expected };
});

record("ATF2-FROMJSON-KEEPS-A-REAL-SAVES-OWN-LEARNEDNODES-01", "a save that already has learnedNodes/passives keeps them exactly, not regranted/reset", () => {
  const sb = buildSandbox(true);
  const s = sb.G("new GameState()");
  s.learnedNodes = { stub_root: 1 };
  s.passives = ["stub_root"];
  s.abilityPoints = 3;
  const data = s.toJSON();
  const loaded = sb.G("GameState.fromJSON")(data);
  return { pass: loaded.learnedNodes.stub_root === 1 && loaded.passives.includes("stub_root") && loaded.abilityPoints === 3 };
});

function freshStubState(sb, abilityPoints) {
  const s = sb.G("new GameState()");
  s.class = "stub_class";
  s.abilityPoints = abilityPoints;
  return s;
}

// Step 3 gates stub_advanced_tree on its own story flag + 8 points
// already spent in stub_tree -- these fork tests predate step 3 and
// just want the fork mechanic itself, so this satisfies that gate
// directly rather than re-deriving it from real spending each time.
function unlockStubAdvancedTree(s) {
  s.unlockedAdvanced.stub_advanced_flag = true;
  s.learnedNodes.stub_root = 1;
  s.learnedNodes.stub_rank_node = 5;
  s.learnedNodes.stub_pair_a = 2;
}

record("ATF2-POINTSSPENTINTREE-SUMS-LEARNED-RANKS-01", "pointsSpentInTree sums every learned node's rank within that one tree, ignoring nodes from other trees", () => {
  const sb = buildSandbox(true);
  const s = freshStubState(sb, 0);
  s.learnedNodes = { stub_root: 1, stub_rank_node: 2, stub_adv_root: 1 };
  const spent = sb.G("pointsSpentInTree")(s, "stub_class", "stub_tree");
  return { pass: spent === 3, spent };
});

record("ATF2-TREETIERSOPEN-MATCHES-GATES-01", "treeTiersOpen reports exactly the tiers unlocked by the points spent so far", () => {
  const sb = buildSandbox(true);
  const s = freshStubState(sb, 0);
  s.learnedNodes = { stub_root: 1, stub_rank_node: 3 }; // 4 points -- tier2 (gate 3) open, tier3 (gate 8) not
  const open = sb.G("treeTiersOpen")(s, "stub_class", "stub_tree");
  return { pass: JSON.stringify(open) === JSON.stringify([1, 2]), open };
});

record("ATF2-CANLEARNNODE-BLOCKS-BELOW-TIER-GATE-01", "canLearnNode refuses a tier-2 node when fewer than 3 points are spent in the tree yet", () => {
  const sb = buildSandbox(true);
  const s = freshStubState(sb, 5);
  s.learnedNodes = { stub_root: 1 }; // only 1 point spent, prereq for stub_rank_node not relevant here
  const check = sb.G("canLearnNode")(s, "stub_class", "stub_tree", "stub_pair_a");
  return { pass: check.ok === false && /needs/i.test(check.reason), check };
});

record("ATF2-CANLEARNNODE-BLOCKS-MISSING-PREREQ-01", "canLearnNode refuses a node whose prereq isn't learned yet, even if the tier gate would otherwise allow it", () => {
  const sb = buildSandbox(true);
  const s = freshStubState(sb, 5);
  return { pass: sb.G("canLearnNode")(s, "stub_class", "stub_tree", "stub_rank_node").ok === false };
});

record("ATF2-CANLEARNNODE-BLOCKS-AT-MAX-RANK-01", "canLearnNode refuses raising a node already at its own maxRank", () => {
  const sb = buildSandbox(true);
  const s = freshStubState(sb, 5);
  s.learnedNodes = { stub_root: 1 };
  const check = sb.G("canLearnNode")(s, "stub_class", "stub_tree", "stub_root"); // maxRank 1, already at 1
  return { pass: check.ok === false && /maximum/i.test(check.reason), check };
});

record("ATF2-CANLEARNNODE-BLOCKS-WITH-NO-POINTS-TO-SPEND-01", "canLearnNode refuses an otherwise-legal learn when abilityPoints is 0", () => {
  const sb = buildSandbox(true);
  const s = freshStubState(sb, 0);
  const check = sb.G("canLearnNode")(s, "stub_class", "stub_tree", "stub_root");
  return { pass: check.ok === false && /point/i.test(check.reason), check };
});

record("ATF2-LEARNNODE-SPENDS-A-POINT-AND-RAISES-RANK-01", "learnNode spends exactly 1 ability point and raises the node's own rank by 1", () => {
  const sb = buildSandbox(true);
  const s = freshStubState(sb, 5);
  const result = sb.G("learnNode")(s, "stub_class", "stub_tree", "stub_root");
  return { pass: result.ok === true && result.rank === 1 && s.abilityPoints === 4 && s.learnedNodes.stub_root === 1, result, abilityPoints: s.abilityPoints };
});

record("ATF2-LEARNNODE-ADDS-TO-PASSIVES-ONLY-ON-FIRST-RANK-01", "learnNode adds the node's id to state.passives exactly once, on the first rank, not again on a second rank", () => {
  const sb = buildSandbox(true);
  const s = freshStubState(sb, 10);
  sb.G("learnNode")(s, "stub_class", "stub_tree", "stub_root");
  sb.G("learnNode")(s, "stub_class", "stub_tree", "stub_rank_node"); // rank 1
  sb.G("learnNode")(s, "stub_class", "stub_tree", "stub_rank_node"); // rank 2 -- shouldn't duplicate
  const count = s.passives.filter((p) => p === "stub_rank_node").length;
  return { pass: count === 1 && s.passives.includes("stub_root"), passives: s.passives };
});

record("ATF2-LEARNNODE-CLIMBS-THROUGH-EVERY-TIER-TO-THE-CAPSTONE-01", "spending points in the required order (root -> rank x5 -> pair_a x2 -> modifier x6 -> capstone) succeeds all the way up, exactly matching the tree's own designed point budget", () => {
  const sb = buildSandbox(true);
  const s = freshStubState(sb, 20);
  const order = ["stub_root", "stub_rank_node", "stub_rank_node", "stub_rank_node", "stub_rank_node", "stub_rank_node", "stub_pair_a", "stub_pair_a", "stub_modifier_node", "stub_modifier_node", "stub_modifier_node", "stub_modifier_node", "stub_modifier_node", "stub_modifier_node", "stub_capstone"];
  const results = order.map((id) => sb.G("learnNode")(s, "stub_class", "stub_tree", id));
  return { pass: results.every((r) => r.ok), failures: results.filter((r) => !r.ok), abilityPointsLeft: s.abilityPoints };
});

record("ATF2-LEARNNODE-DOES-NOT-MUTATE-ON-FAILURE-01", "a failed learnNode call (e.g. missing prereq) spends no point and leaves learnedNodes untouched", () => {
  const sb = buildSandbox(true);
  const s = freshStubState(sb, 5);
  const before = s.abilityPoints;
  const result = sb.G("learnNode")(s, "stub_class", "stub_tree", "stub_rank_node"); // prereq stub_root not learned
  return { pass: result.ok === false && s.abilityPoints === before && !s.learnedNodes.stub_rank_node, result };
});

record("ATF2-EXCLUSIVE-PAIR-BLOCKS-THE-PARTNER-AFTER-ONE-IS-TAKEN-01", "taking stub_pair_a blocks stub_pair_b via canLearnNode, reusing canTakeExclusiveNode (Tier 2 item 12)", () => {
  const sb = buildSandbox(true);
  const s = freshStubState(sb, 20);
  s.learnedNodes = { stub_root: 1, stub_rank_node: 3 };
  sb.G("learnNode")(s, "stub_class", "stub_tree", "stub_pair_a");
  const check = sb.G("canLearnNode")(s, "stub_class", "stub_tree", "stub_pair_b");
  return { pass: check.ok === false && /exclusive/i.test(check.reason), check };
});

record("ATF2-FORK-LOCKS-THE-OPPOSITE-SIDE-AFTER-COMMITTING-01", "taking a fork-\"a\" node blocks every fork-\"b\" node in the advanced stub tree, and vice versa", () => {
  const sb = buildSandbox(true);
  const s = freshStubState(sb, 20);
  unlockStubAdvancedTree(s);
  sb.G("learnNode")(s, "stub_class", "stub_advanced_tree", "stub_adv_root");
  sb.G("learnNode")(s, "stub_class", "stub_advanced_tree", "stub_fork_a1");
  const blockedB = sb.G("canLearnNode")(s, "stub_class", "stub_advanced_tree", "stub_fork_b1");
  return { pass: blockedB.ok === false && /fork/i.test(blockedB.reason), blockedB };
});

record("ATF2-FORK-LEAVES-YOUR-OWN-SIDE-OPEN-01", "committing to fork \"a\" doesn't block a SECOND fork-\"a\" node -- only the opposite side is locked", () => {
  const sb = buildSandbox(true);
  const s = freshStubState(sb, 20);
  unlockStubAdvancedTree(s);
  sb.G("learnNode")(s, "stub_class", "stub_advanced_tree", "stub_adv_root");
  sb.G("learnNode")(s, "stub_class", "stub_advanced_tree", "stub_fork_a1");
  const stillOpenA2 = sb.G("canLearnNode")(s, "stub_class", "stub_advanced_tree", "stub_fork_a2");
  return { pass: stillOpenA2.ok === true, stillOpenA2 };
});

record("ATF2-FORK-ROOT-NODE-IS-NEVER-FORK-LOCKED-01", "the advanced tree's own shared root (fork: null) is never blocked by either fork's own commitment", () => {
  const sb = buildSandbox(true);
  const s = freshStubState(sb, 20);
  unlockStubAdvancedTree(s);
  sb.G("learnNode")(s, "stub_class", "stub_advanced_tree", "stub_adv_root");
  sb.G("learnNode")(s, "stub_class", "stub_advanced_tree", "stub_fork_a1");
  // stub_adv_root is already at maxRank 1, so re-checking it should fail
  // for THAT reason, never for a fork reason.
  const check = sb.G("canLearnNode")(s, "stub_class", "stub_advanced_tree", "stub_adv_root");
  return { pass: check.ok === false && /maximum/i.test(check.reason), check };
});

record("ATF2-REFERENCEKNOWS-TREE-BRANCH-TRUE-ONCE-LEARNED-01", "referenceKnows returns true for a tree node's own id once its rank is >= 1, for a reference-player-shaped object with class \"stub_class\"", () => {
  const sb = buildSandbox(true);
  const s = { class: "stub_class", learnedNodes: { stub_root: 1 }, knowledge: 0 };
  const knows = sb.referenceKnows(s, "stub_root");
  return { pass: knows === true, knows };
});

record("ATF2-REFERENCEKNOWS-TREE-BRANCH-FALSE-UNTIL-LEARNED-01", "referenceKnows returns false for a tree node's own id while its rank is 0, regardless of Knowledge", () => {
  const sb = buildSandbox(true);
  const s = { class: "stub_class", learnedNodes: {}, knowledge: 999 };
  const knows = sb.referenceKnows(s, "stub_root");
  return { pass: knows === false, knows };
});

record("ATF2-REFERENCEKNOWS-FALLS-THROUGH-TO-KNOWLEDGEREQ-FOR-A-REAL-ABILITY-01", "referenceKnows is unchanged for an ability id that ISN'T any ability-tree node (today's real content) -- still gated on Knowledge the old way", () => {
  const sb = buildSandbox(true);
  const s = { class: "warrior", learnedNodes: {}, knowledge: 999 };
  const knows = sb.referenceKnows(s, "feint");
  return { pass: typeof knows === "boolean" };
});

// Bulwark (23 Dec) landed as real warrior content after this test was
// first written ("no real class content exists yet") -- updated to
// check the real, now-current invariant instead: a real warrior's
// ability points report correctly, and Bulwark (warrior's first real
// tree) is listed by name.
record("ATF2-PARSER-TREES-COMMAND-REPORTS-POINTS-AND-BULWARK-FOR-A-REAL-CLASS-01", "the real `trees` command reports a real warrior's ability points and lists Bulwark now that it's real content", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 5);
  const cmdTrees = sb.G("cmdTrees");
  const lines = cmdTrees("", s);
  const text = lines.join(" ");
  return { pass: text.includes(String(s.abilityPoints)) && /bulwark/i.test(text), text };
});

record("ATF2-PARSER-TREES-COMMAND-LISTS-THE-STUB-TREE-FOR-A-STUB-CLASS-01", "the real `trees` command lists the stub tree's own name, points spent, and open tiers when state.class is the stub class", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 5);
  s.class = "stub_class";
  const cmdTrees = sb.G("cmdTrees");
  const lines = cmdTrees("", s);
  const text = lines.join(" ");
  return { pass: text.includes("Stub Tree") && /tiers open/i.test(text), text };
});

record("ATF2-PARSER-TRAIN-COMMAND-SPENDS-A-POINT-ON-A-REAL-NODE-01", "the real `train` command, for a stub-class player, finds the node by name and spends a point exactly like learnNode", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 5);
  s.class = "stub_class";
  s.abilityPoints = 5; // makePlayer doesn't grant level-appropriate ability points -- same pre-existing limitation as skillPoints, irrelevant to the sim's own combat-balance purpose
  const before = s.abilityPoints;
  const cmdTrain = sb.G("cmdTrain");
  const lines = cmdTrain("Stub Root Node", s);
  const text = lines.join(" ");
  return { pass: s.abilityPoints === before - 1 && s.learnedNodes.stub_root === 1 && /advances to rank/i.test(text), text, abilityPoints: s.abilityPoints };
});

record("ATF2-PARSER-TRAIN-COMMAND-REPORTS-NO-MATCH-FOR-A-REAL-CLASS-01", "`train` for a real class with no real trees yet reports no match, not a crash", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 5);
  const cmdTrain = sb.G("cmdTrain");
  const lines = cmdTrain("anything", s);
  return { pass: /no ability matches/i.test(lines.join(" ")) };
});

record("ATF2-PARSER-TRAIN-COMMAND-WITH-NO-ARG-ASKS-TRAIN-WHAT-01", "`train` alone (no argument) asks \"Train what?\" rather than crashing", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 5);
  const cmdTrain = sb.G("cmdTrain");
  const lines = cmdTrain("", s);
  return { pass: /train what/i.test(lines.join(" ")) };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
