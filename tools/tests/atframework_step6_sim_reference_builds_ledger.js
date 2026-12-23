// Ability Tree Framework (Tree Rules handoff, 23 Dec), step 6: sim
// support. Tree review Section 4's own reference-build recipe --
// "each visible tree as primary, next tree's tier-1 nodes with
// leftover points" -- as buildReferenceAbilityBuild/
// referenceAbilityBuildSpecs/applyReferenceAbilityBuild
// (tools/sim/sim_common.js), proven against stub_class's now-TWO
// visible trees (stub_tree, and this step's own small stub_tree_2).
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

record("ATF6-REFERENCEABILITYBUILDSPECS-LISTS-BOTH-STUB-VISIBLE-TREES-AS-PRIMARY-01", "referenceAbilityBuildSpecs returns one spec per visible tree for stub_class -- stub_tree and stub_tree_2, each as its own primary -- and never includes stub_advanced_tree (kind \"advanced\", not visible)", () => {
  const sb = buildSandbox(true);
  const specs = sb.referenceAbilityBuildSpecs().filter((s) => s.classId === "stub_class");
  const primaries = specs.map((s) => s.primaryTreeId).sort();
  return { pass: primaries.length === 2 && primaries[0] === "stub_tree" && primaries[1] === "stub_tree_2", specs };
});

record("ATF6-BUILD-WITH-STUB-TREE-PRIMARY-CLIMBS-IT-FULLY-THEN-SPILLS-INTO-STUB-TREE-2-TIER-1-01", "buildReferenceAbilityBuild(stub_class, stub_tree) produces every point a FULL greedy climb of stub_tree needs (17 -- unlike step 2's own climb test, which deliberately stopped stub_capstone at rank 1, this function spends every legal point, including stub_capstone's own remaining 2 ranks up to its maxRank of 3) followed by stub_tree_2's tier-1 nodes only (stub2_root x1, stub2_follow x2 -- 3 more), all correctly tagged by treeId", () => {
  const sb = buildSandbox(true);
  const order = sb.buildReferenceAbilityBuild("stub_class", "stub_tree");
  const stubTreePart = order.filter((e) => e.treeId === "stub_tree");
  const stubTree2Part = order.filter((e) => e.treeId === "stub_tree_2");
  const stubTree2NodeIds = stubTree2Part.map((e) => e.nodeId);
  return {
    pass: stubTreePart.length === 17 && stubTree2Part.length === 3 && stubTree2NodeIds.filter((n) => n === "stub2_root").length === 1 && stubTree2NodeIds.filter((n) => n === "stub2_follow").length === 2,
    stubTreePartLength: stubTreePart.length, stubTree2NodeIds,
  };
});

record("ATF6-BUILD-WITH-STUB-TREE-PRIMARY-MATCHES-A-FULL-GREEDY-CLIMB-ORDER-01", "the primary-tree portion of the build is exactly a full greedy climb -- root, rank_node x5, pair_a x2, modifier_node x6, capstone x3 (its own maxRank, not just 1) -- not just the right length", () => {
  const sb = buildSandbox(true);
  const order = sb.buildReferenceAbilityBuild("stub_class", "stub_tree");
  const stubTreeNodeIds = order.filter((e) => e.treeId === "stub_tree").map((e) => e.nodeId);
  const expected = ["stub_root", "stub_rank_node", "stub_rank_node", "stub_rank_node", "stub_rank_node", "stub_rank_node", "stub_pair_a", "stub_pair_a", "stub_modifier_node", "stub_modifier_node", "stub_modifier_node", "stub_modifier_node", "stub_modifier_node", "stub_modifier_node", "stub_capstone", "stub_capstone", "stub_capstone"];
  return { pass: JSON.stringify(stubTreeNodeIds) === JSON.stringify(expected), stubTreeNodeIds };
});

record("ATF6-BUILD-NEVER-LEARNS-BOTH-SIDES-OF-AN-EXCLUSIVE-PAIR-01", "buildReferenceAbilityBuild never puts both stub_pair_a and stub_pair_b in the same order -- the real canLearnNode's exclusivity gate, not a hand-authored skip", () => {
  const sb = buildSandbox(true);
  const order = sb.buildReferenceAbilityBuild("stub_class", "stub_tree");
  const nodeIds = order.map((e) => e.nodeId);
  return { pass: nodeIds.includes("stub_pair_a") && !nodeIds.includes("stub_pair_b") };
});

record("ATF6-BUILD-WITH-STUB-TREE-2-PRIMARY-SWAPS-WHICH-TREE-GETS-THE-FULL-CLIMB-01", "buildReferenceAbilityBuild(stub_class, stub_tree_2) climbs stub_tree_2 fully (3 points: its whole tree, since every node is tier 1) and spills into stub_tree's tier-1 nodes only (stub_root x1, stub_rank_node x5 -- tier 1's own maxRank, not the whole tree)", () => {
  const sb = buildSandbox(true);
  const order = sb.buildReferenceAbilityBuild("stub_class", "stub_tree_2");
  const stubTree2Part = order.filter((e) => e.treeId === "stub_tree_2").map((e) => e.nodeId);
  const stubTreePart = order.filter((e) => e.treeId === "stub_tree").map((e) => e.nodeId);
  return {
    pass: stubTree2Part.length === 3 && stubTreePart.length === 6 && !stubTreePart.includes("stub_pair_a") && !stubTreePart.includes("stub_modifier_node") && !stubTreePart.includes("stub_capstone"),
    stubTree2Part, stubTreePart,
  };
});

record("ATF6-APPLYREFERENCEABILITYBUILD-STOPS-EXACTLY-WHEN-POINTS-RUN-OUT-01", "applyReferenceAbilityBuild grants exactly abilityPointsEarnedAtLevel(s.level) points and spends no more than that many, in order, leaving any leftover order entries unlearned", () => {
  const sb = buildSandbox(true);
  const s = sb.G("new GameState()");
  s.class = "stub_class";
  s.level = 3; // abilityPointsEarnedAtLevel(3) = 2
  const order = sb.buildReferenceAbilityBuild("stub_class", "stub_tree");
  sb.applyReferenceAbilityBuild(s, "stub_class", order);
  const totalLearned = Object.values(s.learnedNodes).reduce((sum, r) => sum + r, 0);
  const earned = sb.G("abilityPointsEarnedAtLevel")(3);
  return { pass: earned === 2 && totalLearned === 2 && s.abilityPoints === 0 && s.learnedNodes.stub_root === 1 && s.learnedNodes.stub_rank_node === 1 && !s.learnedNodes.stub_pair_a, learnedNodes: s.learnedNodes };
});

record("ATF6-APPLYREFERENCEABILITYBUILD-AT-A-HIGH-LEVEL-LEARNS-THE-WHOLE-ORDER-01", "applyReferenceAbilityBuild at a level with more points than the whole order needs learns every entry and leaves abilityPoints with the remainder", () => {
  const sb = buildSandbox(true);
  const s = sb.G("new GameState()");
  s.class = "stub_class";
  s.level = 25; // abilityPointsEarnedAtLevel(25) = 24, order below needs 20
  const order = sb.buildReferenceAbilityBuild("stub_class", "stub_tree"); // 17 (full stub_tree climb) + 3 (stub_tree_2 tier1) = 20
  sb.applyReferenceAbilityBuild(s, "stub_class", order);
  const totalLearned = Object.values(s.learnedNodes).reduce((sum, r) => sum + r, 0);
  return { pass: order.length === 20 && totalLearned === 20 && s.abilityPoints === 24 - 20, abilityPoints: s.abilityPoints, totalLearned };
});

record("ATF6-APPLYREFERENCEABILITYBUILD-RESULT-IS-REAL-LEARNED-STATE-REFERENCEKNOWS-SEES-01", "after applyReferenceAbilityBuild, referenceKnows reports the learned nodes as known -- the sim's own reference-player gate, not just a raw learnedNodes write", () => {
  const sb = buildSandbox(true);
  const s = sb.G("new GameState()");
  s.class = "stub_class";
  s.level = 25;
  const order = sb.buildReferenceAbilityBuild("stub_class", "stub_tree");
  sb.applyReferenceAbilityBuild(s, "stub_class", order);
  return { pass: sb.referenceKnows(s, "stub_root") === true && sb.referenceKnows(s, "stub_capstone") === true && sb.referenceKnows(s, "stub_pair_b") === false };
});

// Bulwark (23 Dec) landed as real warrior content after this test was
// first written ("today's spec count is 2, only stub_class"), adding
// one more real entry (warrior:bulwark) -- updated to the new real
// count (3) rather than re-hardcoding the old one; the point of this
// test (counts real data, never a hardcoded number) survives either
// way.
// Updated again (Onslaught, 23 Dec): 4 -> 5 (stub_class's 2 plus
// warrior:bulwark, warrior:breaker, warrior:onslaught) -- same
// reasoning as the comments just above: the real count keeps moving
// as real trees land, the point of this test (counts real data, never
// a hardcoded number) survives either way.
// Predator's Way (23 Dec): the first SECRET tree ever used as a
// buildReferenceAbilityBuild/applyReferenceAbilityBuild primary (Kar'
// Mhal's Rite, Warrior's own earlier secret tree, never exercised this
// path either). A fresh scratch/player state's discoveredTrees is
// always {} -- without marking the primary discovered first, every
// node in it would fail canLearnNode's isTreeAvailable check, and
// applyReferenceAbilityBuild's own loop `break`s on the FIRST failure,
// silently losing every later legal spend too, not just this tree's
// own points. See both functions' own comments (sim_common.js) for
// the fix.
record("ATF6-BUILD-WITH-A-SECRET-TREE-PRIMARY-ACTUALLY-SPENDS-IN-IT-01", "buildReferenceAbilityBuild(scout, predators_way) -- a secret tree -- produces a real, non-empty order of predators_way's own node ids, not just spillover into scout's visible trees", () => {
  const sb = buildSandbox(true);
  const order = sb.buildReferenceAbilityBuild("scout", "predators_way");
  const pwPart = order.filter((e) => e.treeId === "predators_way");
  return { pass: pwPart.length === 18, pwPartLength: pwPart.length, nodeIds: pwPart.map((e) => e.nodeId) };
});
record("ATF6-APPLYREFERENCEABILITYBUILD-ON-A-SECRET-PRIMARY-ACTUALLY-LEARNS-ITS-NODES-01", "applying that same order to a real scout state learns predators_way's own nodes (not just the other visible trees' spillover points), and referenceKnows sees them as known", () => {
  const sb = buildSandbox(true);
  const s = sb.G("new GameState()");
  s.class = "scout";
  s.level = 25;
  const order = sb.buildReferenceAbilityBuild("scout", "predators_way");
  sb.applyReferenceAbilityBuild(s, "scout", order);
  return { pass: s.learnedNodes.thauns_shadow === 3 && s.learnedNodes.rau_mael === 2 && sb.referenceKnows(s, "rau_mael") === true, learnedNodes: { thauns_shadow: s.learnedNodes.thauns_shadow, rau_mael: s.learnedNodes.rau_mael } };
});

record("ATF6-REFERENCEABILITYBUILDSPECS-COUNT-IS-NOT-HARDCODED-TO-15-01", "the spec count always matches the real number of visible trees across every class in CLASS_TREES, counted independently here -- never a hardcoded number that needs bumping every time a new visible tree lands (Marksman, 23 Dec, is this test's own first real proof: the count grew from 5 to 6 and this assertion didn't need touching)", () => {
  const sb = buildSandbox(true);
  const specs = sb.referenceAbilityBuildSpecs();
  const classTrees = sb.G("CLASS_TREES");
  let expectedCount = 0;
  for (const trees of Object.values(classTrees)) {
    for (const tree of trees) if (tree.kind === "visible") expectedCount += 1;
  }
  return { pass: specs.length === expectedCount && expectedCount > 0, expectedCount, specs };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
