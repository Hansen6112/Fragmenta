/*
 * FRAGMENTA — Ability Tree Framework audit rule (M8, tools/audit.js)
 * Tree Rules handoff (23 Dec), step 1. A pure function, same pattern
 * as auditLevelRanges (tools/load_level_ranges.js), so a test can
 * exercise it directly against injected fixtures rather than only
 * against the game's own real CLASS_TREES. tools/audit.js is the only
 * live caller -- this is what actually wires the handoff's own "an
 * audit rule" into the real run.
 *
 * Checks, per node, across every class's every tree:
 *  1. its tier is reachable under tierGates -- a bare-bones 1-4(ish)
 *     range check, plus "a prereq can't live in a LATER tier than the
 *     node that requires it," plus the structural check that each
 *     tree actually has enough learnable points below a gate to ever
 *     reach it (a capstone a tree's own nodes can't mathematically
 *     afford, even maxing every other rank, is unreachable content).
 *  2. its name doesn't collide with an item, set, profession, enemy
 *     ability, or other ability-tree node's name (the Framework's own
 *     naming rule) -- case-insensitive.
 * "Every damage modifier carries a bucket" (the handoff's own third
 * item) is NOT re-checked here -- registerClassTreeModifiers
 * (abilitytrees.js) feeds every node's modifiers through the real
 * registerModifier(), so tools/audit.js's own M3/M6 already enforce
 * that for every one of these entries the same way they do for every
 * other registry entry in the game.
 *
 * nameOwners: a Map(lowercase name -> label string) seeded with every
 * item/set/profession/enemy-ability name already in the game; mutated
 * in place as tree names are checked, so a second tree's collision
 * against a FIRST tree's node is caught too, not just against
 * pre-existing game content.
 */
// Tyler's decision (23 Dec, Lancer): a tree node's name MAY collide with
// an ENEMY ABILITY's name specifically, as long as their mechanics
// differ -- flagged per the Framework's own naming rule (CLASS_TREES.
// scout.lancer.disarm, the player's temporary Attack-cut active, vs. the
// enemy ability "Disarm"/disarm_swipe), and Tyler chose to allow it
// rather than rename either side. NOT a blanket policy change: every
// other collision type (item/set/profession/another tree node's own
// name) still errors exactly as before -- only an enemy-ability name in
// this exact allowlist is exempted, so a future, different collision
// still needs its own explicit decision, not a silent pass here.
const ALLOWED_ENEMY_ABILITY_NAME_COLLISIONS = new Set(["disarm"]);

function auditClassTreeNodes(classTrees, tierGates, nameOwners) {
  const errors = [];
  for (const classId of Object.keys(classTrees || {})) {
    for (const tree of classTrees[classId]) {
      // Deepfire Alchemy (23 Dec): a tree's own, optional tierGates
      // (sparse -- only the tiers it overrides) takes priority over the
      // shared tierGates table, per-tier, same fallback js/data/
      // abilitytrees.js's own treeTierUnlocked uses at runtime -- so
      // this static reachability check stays consistent with the real
      // gate a player actually hits in-game.
      const effectiveGates = Object.assign({}, tierGates, tree.tierGates || {});
      const tierBudget = {}; // tier -> sum of maxRank for nodes AT a LOWER tier than the key
      for (const gateTier of Object.keys(effectiveGates).map(Number)) {
        tierBudget[gateTier] = tree.nodes.filter((n) => n.tier < gateTier).reduce((sum, n) => sum + (n.maxRank || 1), 0);
      }
      const byId = {};
      for (const node of tree.nodes) byId[node.id] = node;

      for (const node of tree.nodes) {
        const label = `CLASS_TREES.${classId}.${tree.id}.${node.id}`;
        if (!(node.tier in effectiveGates)) {
          errors.push(`${label} has tier ${node.tier}, not one of TREE_TIER_GATES' own keys (M8)`);
          continue;
        }
        const gate = effectiveGates[node.tier];
        if (gate > 0 && tierBudget[node.tier] < gate) {
          errors.push(`${label} sits at tier ${node.tier} (needs ${gate} points spent in ${tree.id}), but every lower-tier node in this tree only has ${tierBudget[node.tier]} point(s) to offer -- unreachable (M8)`);
        }
        if (node.prereq) {
          const prereqNode = byId[node.prereq];
          if (!prereqNode) {
            errors.push(`${label} has prereq "${node.prereq}", which isn't a node in ${tree.id} (M8)`);
          } else if (prereqNode.tier > node.tier) {
            errors.push(`${label} (tier ${node.tier}) has prereq "${node.prereq}" from a LATER tier (${prereqNode.tier}) (M8)`);
          }
        }
        if (node.name) {
          const key = node.name.toLowerCase();
          const existing = nameOwners.get(key);
          const allowedEnemyAbilityCollision = existing && existing.startsWith('enemy ability "') && ALLOWED_ENEMY_ABILITY_NAME_COLLISIONS.has(key);
          if (existing && !allowedEnemyAbilityCollision) {
            errors.push(`${label}'s name "${node.name}" collides with ${existing} (Framework naming rule, M8)`);
          } else if (!existing) {
            nameOwners.set(key, `${label}'s name "${node.name}"`);
          }
        }
      }
    }
  }
  return errors;
}

function buildNameOwners(itemDefs, sets, professions, enemyAbilities) {
  const nameOwners = new Map();
  for (const name of Object.keys(itemDefs || {})) nameOwners.set(name.toLowerCase(), `item "${name}"`);
  for (const name of Object.keys(sets || {})) nameOwners.set(name.toLowerCase(), `set "${name}"`);
  for (const p of Object.values(professions || {})) if (p.name) nameOwners.set(p.name.toLowerCase(), `profession "${p.name}"`);
  for (const a of Object.values(enemyAbilities || {})) if (a.name) nameOwners.set(a.name.toLowerCase(), `enemy ability "${a.name}"`);
  return nameOwners;
}

module.exports = { auditClassTreeNodes, buildNameOwners };
