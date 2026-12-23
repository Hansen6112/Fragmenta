// Ability Tree Framework (Tree Rules handoff, 23 Dec), step 1: schema
// and loader. Covers CLASS_TREES/the loader helpers (js/data/
// abilitytrees.js) against the stub tree, registerClassTreeModifiers'
// own wiring into the real modifier registry, and
// auditClassTreeNodes (tools/audit_ability_trees.js) -- the pure
// audit-rule function -- against both the real game data (should be
// clean) and deliberately broken injected fixtures (should flag each
// one), since a test can't safely corrupt the real CLASS_TREES in
// place.
const { buildSandbox } = require("../sim/sim_common.js");
const { auditClassTreeNodes, buildNameOwners } = require("../audit_ability_trees.js");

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

record("ATF1-GETCLASSTREES-RETURNS-STUB-TREES-01", "getClassTrees(\"stub_class\") returns both stub trees (the plain one and, since step 2, the advanced fork one)", () => {
  const sb = buildSandbox(true);
  const trees = sb.G("getClassTrees")("stub_class");
  return { pass: Array.isArray(trees) && trees.some((t) => t.id === "stub_tree") && trees.some((t) => t.id === "stub_advanced_tree"), trees: trees.map((t) => t.id) };
});

record("ATF1-GETCLASSTREES-UNKNOWN-CLASS-RETURNS-EMPTY-01", "getClassTrees on an unknown classId returns an empty array, not a throw", () => {
  const sb = buildSandbox(true);
  const trees = sb.G("getClassTrees")("no_such_class");
  return { pass: Array.isArray(trees) && trees.length === 0, trees };
});

record("ATF1-GETTREEBYID-AND-GETNODEBYID-01", "getTreeById/getNodeById resolve the stub tree's own nodes", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("getTreeById")("stub_class", "stub_tree");
  const node = sb.G("getNodeById")("stub_class", "stub_tree", "stub_rank_node");
  return { pass: !!tree && !!node && node.tier === 1 && node.maxRank === 5, tree: tree && tree.id, node };
});

record("ATF1-GETNODEBYID-MISSING-NODE-RETURNS-NULL-01", "getNodeById returns null, not a throw, for a nonexistent node id", () => {
  const sb = buildSandbox(true);
  const node = sb.G("getNodeById")("stub_class", "stub_tree", "no_such_node");
  return { pass: node === null, node };
});

record("ATF1-ALLCLASSTREENODES-FLATTENS-EVERY-NODE-01", "allClassTreeNodes flattens every {classId, tree, node} triple across CLASS_TREES", () => {
  const sb = buildSandbox(true);
  const flat = sb.G("allClassTreeNodes")();
  const stubTree = sb.G("getTreeById")("stub_class", "stub_tree");
  return { pass: Array.isArray(flat) && flat.length >= stubTree.nodes.length && flat.every((e) => e.classId && e.tree && e.node), count: flat.length };
});

record("ATF1-TREETIERUNLOCKED-MATCHES-THE-FRAMEWORK-TABLE-01", "treeTierUnlocked matches the Framework's own gate table: tier1 open, tier2 needs 3, tier3 needs 8, capstone needs 14", () => {
  const sb = buildSandbox(true);
  const f = sb.G("treeTierUnlocked");
  return {
    pass: f(0, 1) === true && f(2, 2) === false && f(3, 2) === true && f(7, 3) === false && f(8, 3) === true && f(13, 4) === false && f(14, 4) === true,
  };
});

record("ATF1-STUB-MODIFIER-NODE-IS-REGISTERED-INTO-THE-REAL-REGISTRY-01", "registerClassTreeModifiers fed the stub tree's own modifier spec into the real MODIFIERS table, under a namespaced key", () => {
  const sb = buildSandbox(true);
  const key = "tree:stub_class:stub_tree:stub_modifier_node:0";
  const all = sb.G("Object.keys(MODIFIERS)");
  return { pass: Array.isArray(all) && all.includes(key), hasKey: Array.isArray(all) && all.includes(key) };
});

record("ATF1-STUB-MODIFIER-NODE-IS-INERT-WITHOUT-THE-PASSIVE-01", "the stub node's registered entry never dispatches for a holder without \"stub_modifier_node\" in state.passives -- same sourceActiveOn gate Tier 2 item 13 established", () => {
  const sb = buildSandbox(true);
  const holderWithout = { passives: [] };
  const entriesWithout = sb.G("modifiersFor")(holderWithout, "player", "calculateDamage.outgoing");
  const holderWith = { passives: ["stub_modifier_node"] };
  const entriesWith = sb.G("modifiersFor")(holderWith, "player", "calculateDamage.outgoing");
  const withoutHasIt = entriesWithout.some((e) => JSON.stringify(e).includes("stub_modifier_node"));
  const withHasIt = entriesWith.some((e) => JSON.stringify(e).includes("stub_modifier_node"));
  return { pass: !withoutHasIt && withHasIt, withoutHasIt, withHasIt };
});

record("ATF1-AUDITCLASSTREENODES-CLEAN-ON-REAL-GAME-DATA-01", "auditClassTreeNodes reports zero errors against the game's own real CLASS_TREES/TREE_TIER_GATES/name tables -- the same wiring tools/audit.js (M8) runs live", () => {
  const sb = buildSandbox(true);
  const classTrees = sb.G("CLASS_TREES");
  const tierGates = sb.G("TREE_TIER_GATES");
  const nameOwners = buildNameOwners(sb.G("ITEM_DEFS"), sb.G("SETS"), sb.G("PROFESSIONS"), sb.G("ENEMY_ABILITIES"));
  const errors = auditClassTreeNodes(classTrees, tierGates, nameOwners);
  return { pass: errors.length === 0, errors };
});

record("ATF1-AUDITCLASSTREENODES-FLAGS-A-BAD-TIER-NUMBER-01", "auditClassTreeNodes flags a node whose tier isn't one of tierGates' own keys", () => {
  const tierGates = { 1: 0, 2: 3, 3: 8, 4: 14 };
  const classTrees = { fake: [{ id: "t", nodes: [{ id: "n", name: "Fake Node Name Unlikely To Collide", tier: 9, maxRank: 1 }] }] };
  const errors = auditClassTreeNodes(classTrees, tierGates, new Map());
  return { pass: errors.some((e) => e.includes("tier 9") && e.includes("M8")), errors };
});

record("ATF1-AUDITCLASSTREENODES-FLAGS-AN-UNREACHABLE-TIER-01", "auditClassTreeNodes flags a tier-3 node when every lower-tier node in its tree can't structurally supply the 8 points tier3 needs", () => {
  const tierGates = { 1: 0, 2: 3, 3: 8, 4: 14 };
  const classTrees = { fake: [{ id: "t", nodes: [
    { id: "low", name: "Fake Low Node Unlikely To Collide", tier: 1, maxRank: 1 },
    { id: "high", name: "Fake High Node Unlikely To Collide", tier: 3, maxRank: 1, prereq: "low" },
  ] }] };
  const errors = auditClassTreeNodes(classTrees, tierGates, new Map());
  return { pass: errors.some((e) => e.includes("unreachable") && e.includes("M8")), errors };
});

record("ATF1-AUDITCLASSTREENODES-FLAGS-A-PREREQ-FROM-A-LATER-TIER-01", "auditClassTreeNodes flags a node whose prereq sits at a LATER tier than itself", () => {
  const tierGates = { 1: 0, 2: 3, 3: 8, 4: 14 };
  const classTrees = { fake: [{ id: "t", nodes: [
    { id: "early", name: "Fake Early Node Unlikely To Collide", tier: 1, maxRank: 20, prereq: "later" },
    { id: "later", name: "Fake Later Node Unlikely To Collide", tier: 2, maxRank: 1 },
  ] }] };
  const errors = auditClassTreeNodes(classTrees, tierGates, new Map());
  return { pass: errors.some((e) => e.includes("LATER tier") && e.includes("M8")), errors };
});

record("ATF1-AUDITCLASSTREENODES-FLAGS-A-MISSING-PREREQ-ID-01", "auditClassTreeNodes flags a prereq id that isn't any node in the tree", () => {
  const tierGates = { 1: 0, 2: 3, 3: 8, 4: 14 };
  const classTrees = { fake: [{ id: "t", nodes: [{ id: "n", name: "Fake Orphan Node Unlikely To Collide", tier: 1, maxRank: 1, prereq: "ghost_node" }] }] };
  const errors = auditClassTreeNodes(classTrees, tierGates, new Map());
  return { pass: errors.some((e) => e.includes('"ghost_node"') && e.includes("M8")), errors };
});

record("ATF1-AUDITCLASSTREENODES-FLAGS-A-NAME-COLLISION-WITH-A-REAL-ITEM-01", "auditClassTreeNodes flags a node whose name collides (case-insensitively) with a real item name", () => {
  const sb = buildSandbox(true);
  const itemDefs = sb.G("ITEM_DEFS");
  const realItemName = Object.keys(itemDefs)[0];
  const tierGates = { 1: 0 };
  const classTrees = { fake: [{ id: "t", nodes: [{ id: "n", name: realItemName.toUpperCase(), tier: 1, maxRank: 1 }] }] };
  const nameOwners = buildNameOwners(itemDefs, {}, {}, {});
  const errors = auditClassTreeNodes(classTrees, tierGates, nameOwners);
  return { pass: errors.some((e) => e.includes("collides") && e.includes("M8")), realItemName, errors };
});

record("ATF1-AUDITCLASSTREENODES-FLAGS-A-NAME-COLLISION-ACROSS-TWO-TREES-01", "auditClassTreeNodes flags a second tree's node name colliding with a FIRST tree's own node name, not just against pre-existing game content", () => {
  const tierGates = { 1: 0 };
  const classTrees = {
    fake: [
      { id: "tree_one", nodes: [{ id: "n1", name: "Shared Fake Node Name", tier: 1, maxRank: 1 }] },
      { id: "tree_two", nodes: [{ id: "n2", name: "Shared Fake Node Name", tier: 1, maxRank: 1 }] },
    ],
  };
  const errors = auditClassTreeNodes(classTrees, tierGates, new Map());
  return { pass: errors.some((e) => e.includes("collides") && e.includes("M8")), errors };
});

record("ATF1-AUDITCLASSTREENODES-ALLOWS-THE-DISARM-ENEMY-ABILITY-EXEMPTION-01", "Tyler's 23 Dec decision: a tree node named \"Disarm\" does NOT collide with the enemy ability \"Disarm\" (disarm_swipe) -- an explicit, narrow exemption, not a disabled rule", () => {
  const tierGates = { 1: 0 };
  const classTrees = { fake: [{ id: "t", nodes: [{ id: "n", name: "Disarm", tier: 1, maxRank: 1 }] }] };
  const nameOwners = buildNameOwners({}, {}, {}, { disarm_swipe: { name: "Disarm" } });
  const errors = auditClassTreeNodes(classTrees, tierGates, nameOwners);
  return { pass: errors.length === 0, errors };
});

record("ATF1-AUDITCLASSTREENODES-DISARM-EXEMPTION-IS-NARROW-NOT-A-BLANKET-PASS-01", "the Disarm exemption doesn't suppress a DIFFERENT name colliding with a DIFFERENT enemy ability -- the naming rule still fires for everything else", () => {
  const tierGates = { 1: 0 };
  const classTrees = { fake: [{ id: "t", nodes: [{ id: "n", name: "Sunder Armor", tier: 1, maxRank: 1 }] }] };
  const nameOwners = buildNameOwners({}, {}, {}, { some_enemy_ability: { name: "Sunder Armor" } });
  const errors = auditClassTreeNodes(classTrees, tierGates, nameOwners);
  return { pass: errors.some((e) => e.includes("collides") && e.includes("M8")), errors };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
