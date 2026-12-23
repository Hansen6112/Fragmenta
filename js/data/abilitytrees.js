/*
 * FRAGMENTA — Ability Tree Framework
 * Tree Rules handoff (23 Dec 2026), step 1: the schema and loader
 * itself. Design source: Player Abilities' Ability Tree Framework
 * (approved 14-17 Dec). NOT the class trees -- those are separate,
 * later commits, one tree per class document, each landing as data in
 * this same CLASS_TREES object. Nothing below is wired into character
 * creation, leveling, or combat yet (steps 2-6); CLASS_TREES carries
 * only a stub tree for step 1's own tests.
 *
 * The decided rules this schema encodes:
 *  - 1 ability point per level, 2 through 25 (24 total) -- separate
 *    from the 15 profession skill points (js/data/professions.js).
 *  - 4 trees per class: three visible from character creation, plus
 *    one secret tree. A secret tree's slot shows empty and unnamed
 *    (no placeholder name or marker anywhere) until a discovery flag
 *    (state.discoveredTrees, step 3) is set by content.
 *  - About 8 nodes per tree, rising tiers to a capstone; some nodes
 *    carry 2-3 ranks, 1 point per rank.
 *  - Tier gates (TREE_TIER_GATES below): tier 1 is open; tier 2 needs
 *    3 points already spent IN THAT TREE; tier 3 needs 8; the
 *    capstone (tier 4) needs 14.
 *  - Exclusive pairs: taking one node locks its partner until a
 *    respec -- already built, Tier 2 item 12
 *    (canTakeExclusiveNode/takeNode/respecNode, js/engine/combat.js).
 *    A node's own exclusiveWith lists its partner(s) by id.
 *  - Advanced trees (one per class, step 3): unlocked by a story flag
 *    (state.unlockedAdvanced) PLUS ~8 points already spent in the
 *    related base tree (unlock.baseTree/basePoints below). ~10 points:
 *    1-2 shared root nodes (fork: null even on an advanced tree), then
 *    a fork -- committing to one variant (fork: "a"/"b") locks the
 *    other branch until a respec.
 *  - Respec (step 4): a full reset -- every point refunded, every
 *    fork/exclusive pair unlocked again, but discoveries are KEPT.
 *  - Abilities are data: every node's `modifiers` entries are
 *    registerModifier()-shaped (js/data/modifiers.js) and get
 *    registered unconditionally at load, below -- the same
 *    `source: {kind:"passive", id:<node.id>}` convention Tier 2 item
 *    13's Immovable already established, so each one is a safe no-op
 *    until state.passives includes this node's id (step 2 is what
 *    will populate that, once learning a node is real). This also
 *    means M3/M6 (tools/audit.js) already enforce "every damage
 *    modifier carries a bucket" for these entries for free, the
 *    moment they're registered -- no separate check needed for that
 *    half of this step's own audit rule.
 */

// Tier gates (Framework table): tier -> points that must already be
// spent IN THIS TREE before a node at that tier can be learned.
const TREE_TIER_GATES = { 1: 0, 2: 3, 3: 8, 4: 14 };

function treeTierUnlocked(pointsSpentInTree, tier) {
  return (pointsSpentInTree || 0) >= (TREE_TIER_GATES[tier] || 0);
}

// Node shape -- see the file header for what each field means.
// `modifiers`/`ability` default to null: a node with neither is a
// pure placeholder (fine for the stub tree below; a real node will
// always carry at least one).
function makeNode(spec) {
  return {
    id: spec.id,
    name: spec.name,
    tier: spec.tier,
    maxRank: spec.maxRank || 1,
    prereq: spec.prereq || null,
    exclusiveWith: spec.exclusiveWith || null,
    fork: spec.fork || null,
    modifiers: spec.modifiers || null,
    ability: spec.ability || null,
  };
}

// Tree shape -- see the file header. `unlock` is null for a plain
// visible tree; a secret tree carries `{ type: "discovery" }`; an
// advanced tree carries `{ type: "advanced", storyFlag, baseTree,
// basePoints }` (step 3 wires the actual checks).
function makeTree(spec) {
  return {
    id: spec.id,
    name: spec.name,
    classId: spec.classId,
    kind: spec.kind,
    unlock: spec.unlock || null,
    nodes: spec.nodes,
  };
}

// CLASS_TREES: { [classId]: [tree, tree, tree, tree] }. Real class
// content (Warrior, Scout, Apothecary, Mage, Bruise, Rider) lands here
// one tree per later commit. "stub_class" exists ONLY to exercise the
// loader and the audit rules below -- never loaded by anything live
// (no character can be this class), and its names are deliberately
// unlike anything real so they can't collide with eventual class
// content either.
const CLASS_TREES = {
  stub_class: [
    makeTree({
      id: "stub_tree",
      name: "Stub Tree",
      classId: "stub_class",
      kind: "visible",
      // maxRanks below are sized so every tier gate is structurally
      // reachable (M8, tools/audit.js checks this): tier1 nodes sum to
      // 4 (>= tier2's gate of 3), tier1+2 sum to 8 (>= tier3's gate),
      // tier1+2+3 sum to 14 (>= the capstone's gate) -- not a realistic
      // 8-node tree's own rank spread, just enough arithmetic to prove
      // the check actually fires on a tree that DOESN'T add up (see
      // this file's own test, tools/tests/attreeframework_step1_*.js).
      nodes: [
        makeNode({ id: "stub_root", name: "Stub Root Node", tier: 1 }),
        makeNode({ id: "stub_rank_node", name: "Stub Rank Node", tier: 1, maxRank: 3, prereq: "stub_root" }),
        makeNode({ id: "stub_pair_a", name: "Stub Pair Node A", tier: 2, maxRank: 2, prereq: "stub_rank_node", exclusiveWith: ["stub_pair_b"] }),
        makeNode({ id: "stub_pair_b", name: "Stub Pair Node B", tier: 2, maxRank: 2, prereq: "stub_rank_node", exclusiveWith: ["stub_pair_a"] }),
        makeNode({
          id: "stub_modifier_node", name: "Stub Modifier Node", tier: 3, maxRank: 6, prereq: "stub_pair_a",
          modifiers: [{
            hook: "calculateDamage.outgoing", order: 50, bucket: "conditional", value: 0.1,
            notes: "Stub (AT Framework step 1): exercises registerModifier's own M3/M6 bucket enforcement for a tree-granted modifier. Never fires for real -- stub_class is not a playable class.",
          }],
        }),
        makeNode({ id: "stub_capstone", name: "Stub Capstone Node", tier: 4, maxRank: 3, prereq: "stub_modifier_node" }),
      ],
    }),
  ],
};

function getClassTrees(classId) {
  return CLASS_TREES[classId] || [];
}
function getTreeById(classId, treeId) {
  return getClassTrees(classId).find((t) => t.id === treeId) || null;
}
function getNodeById(classId, treeId, nodeId) {
  const tree = getTreeById(classId, treeId);
  return tree ? tree.nodes.find((n) => n.id === nodeId) || null : null;
}
// Flattened for the audit and for anything that needs to walk every
// node across every tree/class at once.
function allClassTreeNodes() {
  const out = [];
  for (const [classId, trees] of Object.entries(CLASS_TREES)) {
    for (const tree of trees) {
      for (const node of tree.nodes) out.push({ classId, tree, node });
    }
  }
  return out;
}

// Registers every node's own `modifiers` entries into the real
// modifier registry (js/data/modifiers.js), unconditionally, at load
// -- same discipline as every other registry entry in the game.
// Key is namespaced by class/tree/node/index so two nodes (even across
// different classes) never collide in MODIFIERS' own key space, which
// registerModifier() would otherwise throw on.
function registerClassTreeModifiers() {
  for (const { classId, tree, node } of allClassTreeNodes()) {
    if (!node.modifiers) continue;
    node.modifiers.forEach((spec, i) => {
      const key = `tree:${classId}:${tree.id}:${node.id}:${i}`;
      registerModifier(key, {
        source: { kind: "passive", id: node.id },
        holders: ["player"],
        order: 50, bucket: null, value: null, behavior: null, params: null, when: null, state: null,
        ...spec,
      });
    });
  }
}
registerClassTreeModifiers();
