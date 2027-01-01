/*
 * FRAGMENTA — Ability Tree Framework, steps 2-5: points/spending,
 * secret/advanced unlocks, respec, and the combat ability menu. Tree
 * Rules handoff (23 Dec). js/data/abilitytrees.js (step 1) is the
 * schema/loader; js/engine/parser.js's `trees`/`train`/`respec`/
 * `abilities`/`next` commands are the only callers of these functions
 * today. Tier gates, max rank, prerequisites, exclusive pairs
 * (canTakeExclusiveNode, engine/combat.js, Tier 2 item 12), forks, a
 * tree's own secret/advanced UNLOCK condition (step 3), the full
 * reset a respec performs (step 4), and which learned nodes show up
 * as combat-usable actives (step 5) are all handled here.
 */

function pointsSpentInTree(state, classId, treeId) {
  const tree = getTreeById(classId, treeId);
  if (!tree) return 0;
  let sum = 0;
  for (const node of tree.nodes) sum += state.learnedNodes[node.id] || 0;
  return sum;
}

function treeTiersOpen(state, classId, treeId) {
  const tree = getTreeById(classId, treeId);
  const spent = pointsSpentInTree(state, classId, treeId);
  return Object.keys(TREE_TIER_GATES)
    .map(Number)
    .filter((tier) => treeTierUnlocked(spent, tier, tree && tree.tierGates))
    .sort((a, b) => a - b);
}

// Step 3: secret and advanced unlocks. A secret tree's own slot shows
// empty and unnamed until discovered (no placeholder name/marker
// anywhere -- the caller, cmdTrees, is what actually hides the name;
// this just answers the yes/no). Discovery is permanent -- respec
// (step 4) never clears discoveredTrees.
function isTreeDiscovered(state, treeId) {
  return !!(state.discoveredTrees && state.discoveredTrees[treeId]);
}
function discoverTree(state, treeId) {
  if (!state.discoveredTrees) state.discoveredTrees = {};
  state.discoveredTrees[treeId] = true;
}
// The story-flag half of an advanced tree's unlock -- set once by
// content (or, until real content exists, the dev-only `unlockflag`
// parser command) and never cleared.
function setAdvancedStoryFlag(state, flagId) {
  if (!state.unlockedAdvanced) state.unlockedAdvanced = {};
  state.unlockedAdvanced[flagId] = true;
}
// An advanced tree needs its own story flag AND ~8 points already
// spent in its related base tree (tree.unlock.baseTree/basePoints).
// The flag is permanent; the points check is live against
// learnedNodes, so it can newly fail again after a respec drops the
// base tree below the requirement. A non-advanced tree is always
// "unlocked" by this check -- it has nothing of this kind to gate.
function isAdvancedTreeUnlocked(state, classId, tree) {
  if (!tree.unlock || tree.unlock.type !== "advanced") return true;
  if (!(state.unlockedAdvanced && state.unlockedAdvanced[tree.unlock.storyFlag])) return false;
  // Berserker (24 Dec): the first real advanced tree, and the first
  // whose own root reads "8 points in Breaker OR Onslaught" -- the
  // stub's own unlock shape only ever carried ONE baseTree. baseTrees
  // (plural, an array) is the same gate widened to "any one of
  // these"; baseTree (singular) stays supported unchanged for the
  // stub tree and any future advanced tree with just one prerequisite
  // base tree.
  if (tree.unlock.baseTrees) {
    return tree.unlock.baseTrees.some((bt) => pointsSpentInTree(state, classId, bt) >= (tree.unlock.basePoints || 0));
  }
  return pointsSpentInTree(state, classId, tree.unlock.baseTree) >= (tree.unlock.basePoints || 0);
}
// Whether this tree can be spent in at ALL right now -- visible trees
// always can; a secret tree needs discovery; an advanced tree needs
// isAdvancedTreeUnlocked.
function isTreeAvailable(state, classId, tree) {
  if (tree.kind === "visible") return true;
  if (tree.kind === "secret") return isTreeDiscovered(state, tree.id);
  if (tree.kind === "advanced") return isAdvancedTreeUnlocked(state, classId, tree);
  return false;
}
// Every tree a `trees` listing should show for this class: a visible
// tree always; a discovered secret tree with its real data, an
// undiscovered one as a hidden row (the "empty slot" in the class's
// own tree ring -- no name, no node data); an advanced tree only once
// unlocked (nothing shown at all before that -- it isn't part of the
// ring the way a secret tree is, so there's no slot to hint at).
// Step 4: a full reset. Every point refunded (sum of every learned
// rank -- 1 ability point per rank, same rate learnNode charged),
// every fork/exclusive pair unlocked again (clearing learnedNodes
// clears every lock canLearnNode derives from it), discoveries KEPT
// -- discoveredTrees/unlockedAdvanced are untouched on purpose. An
// advanced tree's own story-flag half of its unlock stays set, but
// isAdvancedTreeUnlocked's base-points half will correctly report
// locked again until the player re-spends enough in the base tree --
// that's the intended "live check" behavior (step 3), not undone
// here. The gold/item cost itself is the caller's job (parser.js's
// cmdRespec) -- this only performs the reset once payment is settled.
function respecAbilityTrees(state) {
  const refund = Object.values(state.learnedNodes).reduce((sum, rank) => sum + (rank || 0), 0);
  // Twin Attunement (23 Dec): the second element it opens is tree-
  // granted, not a permanent one-time pick (unlike the old level-15
  // choice it replaces) -- a respec un-learns it too, same wholesale
  // treatment as statusImmune below. Checked BEFORE learnedNodes is
  // wiped so this never touches a secondaryElement set any other way.
  // Bug fix (2 Jan 2027), Bug 90: this used to check only
  // learnedNodes.twin_attunement by name -- Borrowed Element (Bruise's
  // Wildcasting) grants the exact same secondary-element choice via the
  // same generic node.grantsSecondaryElementChoice flag (the one
  // learnNode's own branch above actually reads), but a respec never
  // checked for IT, so a Bruise who'd chosen a second element through
  // Borrowed Element kept it forever, with no points left in anything
  // that grants it. Checking the generic flag, across every learned
  // node, covers both (and any future reuse) the same way learnNode's
  // own check already does.
  const hadSecondaryElementNode = Object.keys(state.learnedNodes).some((nodeId) => {
    const node = state.learnedNodes[nodeId] > 0 && findAnyClassTreeNode(nodeId);
    return node && node.grantsSecondaryElementChoice;
  });
  if (hadSecondaryElementNode) {
    state.secondaryElement = null;
    // Bug fix (2 Jan 2027), Bug 76: a respec BEFORE the player ever
    // ran "choose <element>" left pendingTwinAttunementChoice true
    // here untouched -- cmdChoose's own Twin Attunement branch (parser.js)
    // only ever checks this flag, never re-checking learnedNodes.
    // twin_attunement itself, so the flag outliving the respec let a
    // later "choose" grant a second element for free, with no points
    // ever spent in Twin Attunement again.
    state.flags.pendingTwinAttunementChoice = false;
  }
  // Offerendi (24 Dec): same wholesale treatment, same reasoning --
  // the tier-3 Divine attunement swap (learnNode's own
  // tree.attunementAtTier branch above) is reachable/undoable state,
  // not a permanent pick either. Checked before the wipe for the same
  // reason Twin Attunement's own check is.
  if (state.flags.attunementOverride) {
    state.primaryElement = state.flags.attunementOverride.originalElement;
    state.flags.attunementOverride = null;
  }
  // Juggernaut's Thick-Skinned (24 Dec): reverses exactly the flat
  // delta learnNode's own maxHealthPctBonus branch added (see that
  // branch's own comment for why a stashed delta, not a re-derived
  // percentage, is what's subtracted back) -- same wholesale,
  // checked-before-the-wipe treatment as Twin Attunement/Offerendi
  // just above. Clamps current health down if it now exceeds the
  // lowered max, same convention recomputeStats's own header already
  // documents for an unequipped +Health item.
  if (state.flags.treeMaxHealthBonusApplied) {
    state.maxHealth -= state.flags.treeMaxHealthBonusApplied;
    state.health = Math.min(state.health, state.maxHealth);
    state.flags.treeMaxHealthBonusApplied = 0;
  }
  state.abilityPoints += refund;
  state.learnedNodes = {};
  state.passives = [];
  state.statusImmune = []; // Steadfast (23 Dec): a respec un-learns any immunity node too
  // Bug fix (2 Jan 2027), Bug 109: Twin Attunement's own wipe just above
  // clears secondaryElement, and Offerendi/Necromancer's own wipe can
  // change primaryElement back -- neither ever touched activeElement,
  // so a player who had switched onto the now-gone element (switch
  // <element>, Bug 67) kept casting/computing damage with it after the
  // respec, even though useElementAbility's own gate would already
  // refuse to let them actually CAST that element's own signature
  // ability. Falls back to primaryElement, the one element every
  // character always keeps, same default state.js's own character
  // creation and save-load already use for a null activeElement.
  if (state.activeElement !== state.primaryElement && state.activeElement !== state.secondaryElement && state.activeElement !== state.tertiaryElement) {
    state.activeElement = state.primaryElement;
  }
  return refund;
}

function visibleTreeRows(state, classId) {
  const rows = [];
  for (const tree of getClassTrees(classId)) {
    if (tree.kind === "visible") rows.push({ tree, hidden: false });
    else if (tree.kind === "secret") rows.push(isTreeDiscovered(state, tree.id) ? { tree, hidden: false } : { tree: null, hidden: true });
    else if (tree.kind === "advanced" && isAdvancedTreeUnlocked(state, classId, tree)) rows.push({ tree, hidden: false });
  }
  return rows;
}

// A pure check -- never mutates state. {ok:true, reason:null} or
// {ok:false, reason:"<player-facing line>"}.
function canLearnNode(state, classId, treeId, nodeId) {
  const tree = getTreeById(classId, treeId);
  if (!tree) return { ok: false, reason: "No such tree." };
  if (!isTreeAvailable(state, classId, tree)) return { ok: false, reason: "That tree isn't available to you yet." };
  const node = tree.nodes.find((n) => n.id === nodeId);
  if (!node) return { ok: false, reason: "No such ability." };
  const currentRank = state.learnedNodes[node.id] || 0;
  if (currentRank >= node.maxRank) return { ok: false, reason: `${node.name} is already at its maximum rank.` };
  const spent = pointsSpentInTree(state, classId, treeId);
  if (!treeTierUnlocked(spent, node.tier, tree.tierGates)) {
    const gate = (tree.tierGates && tree.tierGates[node.tier] != null) ? tree.tierGates[node.tier] : TREE_TIER_GATES[node.tier];
    return { ok: false, reason: `${node.name} needs ${gate} point(s) spent in ${tree.name} first (you have ${spent}).` };
  }
  if (node.prereq && !(state.learnedNodes[node.prereq] > 0)) {
    const prereqNode = tree.nodes.find((n) => n.id === node.prereq);
    return { ok: false, reason: `${node.name} requires ${prereqNode ? prereqNode.name : node.prereq} first.` };
  }
  // Juggernaut (24 Dec): a FORK-root prereq tied to points spent in a
  // different tree of the same class -- "Ironclad needs 8 points in
  // Bulwark, not a shield, so a two-hander can take it too." Distinct
  // from tree.unlock.baseTree/baseTrees (that gates the whole tree;
  // EITHER Bulwark or Breaker opens Juggernaut's root), and from
  // node.prereq (a sibling node id, not a tree-wide points count).
  // Generic the same way every other Tier-2-style primitive is: any
  // future advanced tree whose forks each want a different specific
  // base tree reuses this with no new code.
  if (node.crossTreePrereq) {
    const crossSpent = pointsSpentInTree(state, classId, node.crossTreePrereq.treeId);
    if (crossSpent < node.crossTreePrereq.points) {
      const crossTree = getTreeById(classId, node.crossTreePrereq.treeId);
      return { ok: false, reason: `${node.name} needs ${node.crossTreePrereq.points} point(s) spent in ${crossTree ? crossTree.name : node.crossTreePrereq.treeId} first (you have ${crossSpent}).` };
    }
  }
  // Exclusive-pair/fork locks only matter the FIRST time a node is
  // taken -- raising an already-learned node's rank was never the
  // choice that locked anything.
  if (currentRank === 0) {
    if (node.exclusiveWith && !canTakeExclusiveNode(state.learnedNodes, node.exclusiveWith)) {
      return { ok: false, reason: `${node.name} is locked by an exclusive choice you've already made -- respec to free it.` };
    }
    if (node.fork) {
      // Was hardcoded to the stub tree's own "a"/"b" fork ids, so it
      // silently never found an opposite fork (and never locked
      // anything) on every real tree using descriptive fork names
      // instead (Berserker's ruinous/reckless, Old Magic's
      // echoes/scholars_grip, Riftwalker's severance/anchor_breaker) --
      // found auditing Riftwalker's own commit (24 Dec). Generalized to
      // "every node in this tree on a different fork than this one,"
      // which reduces to the exact same a<->b behavior on the stub tree.
      const oppositeIds = tree.nodes.filter((n) => n.fork && n.fork !== node.fork).map((n) => n.id);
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
    // Bulwark's Steadfast (23 Dec): a node can declare `immuneTo`, an
    // array of STATUS_EFFECTS ids the player becomes immune to for as
    // long as this node is learned (first rank is enough -- Steadfast
    // itself is maxRank 1, but this reads generically for any future
    // multi-rank immunity node too). isStatusImmune (js/data/
    // damagetypes.js) already reads holder.statusImmune as a plain
    // array -- this is the first thing that ever writes to it for the
    // player.
    if (Array.isArray(node.immuneTo)) {
      if (!Array.isArray(state.statusImmune)) state.statusImmune = [];
      for (const statusId of node.immuneTo) {
        if (!state.statusImmune.includes(statusId)) state.statusImmune.push(statusId);
      }
    }
    // Twin Attunement (23 Dec): opens the one-time secondary-element
    // choice the instant it's first learned -- cmdTrain (parser.js)
    // surfaces the prompt right after this returns; cmdChoose's own
    // pendingTwinAttunementChoice branch resolves it. Guarded on
    // !state.secondaryElement so re-learning after a respec (or a
    // redundant call) never re-prompts someone who already has one.
    if (node.grantsSecondaryElementChoice && state.primaryElement && !state.secondaryElement) {
      state.flags.pendingTwinAttunementChoice = true;
    }
    // Juggernaut's Thick-Skinned (24 Dec): "+15% max Health," a
    // PERMANENT passive -- maxHealth has no modifier hook at all
    // (unlike atk/def/magic's stat.* hooks), so this mutates
    // state.maxHealth/state.health directly, once, the instant it's
    // learned (same timing Twin Attunement's choice-prompt above
    // already uses for a one-time learn-time effect). The exact
    // granted delta is stashed in state.flags.treeMaxHealthBonusApplied
    // (a running total, in case a future node reuses this same field)
    // so respecAbilityTrees can reverse precisely what was added, with
    // no drift if state.maxHealth itself changes (gear, injury)
    // between learning and a later respec.
    if (node.maxHealthPctBonus) {
      const bonus = Math.round(state.maxHealth * node.maxHealthPctBonus);
      state.maxHealth += bonus;
      state.health += bonus;
      state.flags.treeMaxHealthBonusApplied = (state.flags.treeMaxHealthBonusApplied || 0) + bonus;
    }
  }
  // Offerendi (24 Dec): tree.attunementAtTier -- unconditional (not
  // inside the currentRank===0 block above), since crossing the tier's
  // own point threshold can happen on ANY spend, including a rank-up of
  // an already-learned node, not just a brand-new node's first rank.
  // Guarded on !state.flags.attunementOverride so it only ever stashes
  // the ORIGINAL element once; respecAbilityTrees restores and clears
  // it. state.activeElement is deliberately untouched -- see that
  // field's own tree-level comment (data/abilitytrees.js).
  if (tree.attunementAtTier && !state.flags.attunementOverride) {
    const spent = pointsSpentInTree(state, classId, treeId);
    if (treeTierUnlocked(spent, tree.attunementAtTier.tier, tree.tierGates)) {
      state.flags.attunementOverride = { treeId, originalElement: state.primaryElement };
      state.primaryElement = tree.attunementAtTier.element;
    }
  }
  return { ok: true, reason: null, node, rank: currentRank + 1 };
}

// Step 5: the combat ability menu. Every learned (rank > 0) node
// across every tree for this class whose own def carries `ability`
// (js/data/abilitytrees.js's makeNode -- a passive-only node like
// stub_rank_node never qualifies). Cooldown is read straight out of
// state.combat.cooldowns (engine/combat.js) -- a tree-granted active
// is just another key in that dict, nothing new to tick. For Warrior/
// Scout this is now the only source of actives in combat (Tier 1 item
// 1, 24 Dec, removed the old Feint/Decoy/Ambush/Disarm tactics that
// used to coexist alongside it).
function learnedActiveAbilities(state, classId) {
  const out = [];
  for (const [nodeId, rank] of Object.entries(state.learnedNodes || {})) {
    if (!(rank > 0)) continue;
    const node = findClassTreeNode(classId, nodeId);
    if (node && node.ability) out.push(node);
  }
  return out;
}

const ABILITY_MENU_PAGE_SIZE = 4;

// Returns { entries, page, pageCount } for the given page (clamped
// into range, wrapping like a dial rather than erroring on an empty
// tree or a stale page number from before a respec/level-down).
function abilityMenuPage(state, classId, page) {
  const all = learnedActiveAbilities(state, classId);
  const pageCount = Math.max(1, Math.ceil(all.length / ABILITY_MENU_PAGE_SIZE));
  const clamped = ((page % pageCount) + pageCount) % pageCount;
  const start = clamped * ABILITY_MENU_PAGE_SIZE;
  return { entries: all.slice(start, start + ABILITY_MENU_PAGE_SIZE), page: clamped, pageCount, total: all.length };
}
