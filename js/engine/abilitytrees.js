/*
 * FRAGMENTA — Ability Tree Framework, step 2: points and spending.
 * Tree Rules handoff (23 Dec). js/data/abilitytrees.js (step 1) is
 * the schema/loader; js/engine/parser.js's `train`/`trees` commands
 * are the only callers of learnNode/canLearnNode today. Tier gates,
 * max rank, prerequisites, exclusive pairs (canTakeExclusiveNode,
 * engine/combat.js, Tier 2 item 12) and forks are all enforced here;
 * a tree's own secret/advanced UNLOCK condition (is this tree even
 * available to spend in at all) is step 3's job, not this file's --
 * every node check below assumes the caller already has a legitimate
 * (classId, treeId) to spend in.
 */

function pointsSpentInTree(state, classId, treeId) {
  const tree = getTreeById(classId, treeId);
  if (!tree) return 0;
  let sum = 0;
  for (const node of tree.nodes) sum += state.learnedNodes[node.id] || 0;
  return sum;
}

function treeTiersOpen(state, classId, treeId) {
  const spent = pointsSpentInTree(state, classId, treeId);
  return Object.keys(TREE_TIER_GATES)
    .map(Number)
    .filter((tier) => treeTierUnlocked(spent, tier))
    .sort((a, b) => a - b);
}

function forkNodeIds(tree, fork) {
  return tree.nodes.filter((n) => n.fork === fork).map((n) => n.id);
}

// A pure check -- never mutates state. {ok:true, reason:null} or
// {ok:false, reason:"<player-facing line>"}.
function canLearnNode(state, classId, treeId, nodeId) {
  const tree = getTreeById(classId, treeId);
  if (!tree) return { ok: false, reason: "No such tree." };
  const node = tree.nodes.find((n) => n.id === nodeId);
  if (!node) return { ok: false, reason: "No such ability." };
  const currentRank = state.learnedNodes[node.id] || 0;
  if (currentRank >= node.maxRank) return { ok: false, reason: `${node.name} is already at its maximum rank.` };
  const spent = pointsSpentInTree(state, classId, treeId);
  if (!treeTierUnlocked(spent, node.tier)) {
    return { ok: false, reason: `${node.name} needs ${TREE_TIER_GATES[node.tier]} point(s) spent in ${tree.name} first (you have ${spent}).` };
  }
  if (node.prereq && !(state.learnedNodes[node.prereq] > 0)) {
    const prereqNode = tree.nodes.find((n) => n.id === node.prereq);
    return { ok: false, reason: `${node.name} requires ${prereqNode ? prereqNode.name : node.prereq} first.` };
  }
  // Exclusive-pair/fork locks only matter the FIRST time a node is
  // taken -- raising an already-learned node's rank was never the
  // choice that locked anything.
  if (currentRank === 0) {
    if (node.exclusiveWith && !canTakeExclusiveNode(state.learnedNodes, node.exclusiveWith)) {
      return { ok: false, reason: `${node.name} is locked by an exclusive choice you've already made -- respec to free it.` };
    }
    if (node.fork) {
      const oppositeIds = forkNodeIds(tree, node.fork === "a" ? "b" : "a");
      if (!canTakeExclusiveNode(state.learnedNodes, oppositeIds)) {
        return { ok: false, reason: `${node.name} is on the fork you didn't commit to -- respec to free it.` };
      }
    }
  }
  if ((state.abilityPoints || 0) < 1) return { ok: false, reason: "No ability point to spend." };
  return { ok: true, reason: null };
}

// Mutates state: spends 1 ability point, raises the node's rank, and
// (on the FIRST rank only) adds the node's id to state.passives so
// the modifier registry's sourceActiveOn (js/data/modifiers.js) sees
// it -- the same convention Tier 2 item 13's Immovable established.
// Returns canLearnNode's own failure shape unchanged if the spend
// isn't legal; nothing is mutated in that case.
function learnNode(state, classId, treeId, nodeId) {
  const check = canLearnNode(state, classId, treeId, nodeId);
  if (!check.ok) return check;
  const tree = getTreeById(classId, treeId);
  const node = tree.nodes.find((n) => n.id === nodeId);
  const currentRank = state.learnedNodes[node.id] || 0;
  state.abilityPoints -= 1;
  state.learnedNodes[node.id] = currentRank + 1;
  if (currentRank === 0) {
    if (!Array.isArray(state.passives)) state.passives = [];
    if (!state.passives.includes(node.id)) state.passives.push(node.id);
  }
  return { ok: true, reason: null, node, rank: currentRank + 1 };
}
