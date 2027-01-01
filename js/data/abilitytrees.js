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

// Deepfire Alchemy (23 Dec): a per-tree override, flagged to Tyler
// rather than guessed -- its own doc tiers (16 points, not 18, "the
// fuse ability was removed") give only 7 points across tiers 1-2
// (Velth Charge 2 + Volatility 3 + Athek Pot 2), one short of this
// shared table's own tier-3 gate (8), so its tier-3 nodes (Valdrek
// Charge/Packed Powder/Skrel) would otherwise be permanently
// unreachable even fully maxed out. Tyler chose a small, generic
// per-tree override over re-tiering the nodes themselves. `overrideGates`
// is optional and sparse (only the tiers a tree actually needs to
// differ on; every other tier still falls back to TREE_TIER_GATES) --
// every pre-existing tree passes none, so this stays byte-identical
// for them.
function treeTierUnlocked(pointsSpentInTree, tier, overrideGates) {
  const gate = (overrideGates && overrideGates[tier] != null) ? overrideGates[tier] : TREE_TIER_GATES[tier];
  return (pointsSpentInTree || 0) >= (gate || 0);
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
    // Bulwark's Steadfast (23 Dec): an array of STATUS_EFFECTS ids this
    // node makes the player immune to for as long as it's learned --
    // read by learnNode/respecAbilityTrees (engine/abilitytrees.js) to
    // keep state.statusImmune in sync, the same way `modifiers`/
    // `ability` are read generically rather than by node identity.
    immuneTo: spec.immuneTo || null,
    // Kabal Discipline's Twin Attunement (23 Dec): a node can declare
    // this to open a one-time permanent secondary-element choice the
    // instant it's first learned -- read generically by learnNode
    // (engine/abilitytrees.js), the same "effect lives on a generic
    // node field, not a per-node special case" convention immuneTo
    // established. Only Twin Attunement declares it.
    grantsSecondaryElementChoice: spec.grantsSecondaryElementChoice || false,
    // Kabal Training (23 Dec): a flat raw-stat bonus that scales with
    // this node's own rank -- { stat, amountByRank } -- read generically
    // by treeFlatStatBonus (engine/state.js), the player's recomputeStats'
    // own caller. Only Kabal Training declares it today.
    flatStatBonusByRank: spec.flatStatBonusByRank || null,
    // Juggernaut (24 Dec): a fork-root prereq tied to points in a
    // DIFFERENT tree of the same class -- { treeId, points } -- read
    // generically by canLearnNode (engine/abilitytrees.js), distinct
    // from tree.unlock.baseTrees (gates the whole tree via EITHER base
    // tree) and from `prereq` (a sibling node id in this same tree).
    crossTreePrereq: spec.crossTreePrereq || null,
    // Juggernaut's Thick-Skinned (24 Dec): a permanent +% max Health
    // granted the instant this node is first learned -- read
    // generically by learnNode/respecAbilityTrees (engine/abilitytrees.js),
    // since maxHealth has no stat-multiplier hook to plug a modifier
    // into (see state.js's recomputeStats, a flat one-shot formula).
    maxHealthPctBonus: spec.maxHealthPctBonus || null,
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
    // Deepfire Alchemy (23 Dec): see treeTierUnlocked's own header note.
    // null for every other tree -- treeTierUnlocked falls back to the
    // shared TREE_TIER_GATES table whenever this is null/sparse.
    tierGates: spec.tierGates || null,
    // Offerendi (24 Dec): { tier, element } -- once `tier` points are
    // spent in this tree, learnNode (engine/abilitytrees.js) sets
    // state.primaryElement to `element`, stashing the original for
    // respecAbilityTrees to restore. null for every other tree today.
    // Only Offerendi declares it.
    attunementAtTier: spec.attunementAtTier || null,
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
      // maxRanks below are sized so every tier gate is reachable by
      // ACTUAL spending, not just M8's own structural sum (which only
      // checks that every lower-tier node's maxRank adds up, without
      // knowing stub_pair_a/b are mutually exclusive -- a real tree
      // must never rely on summing BOTH sides of an exclusive pair to
      // clear a gate, since a real character can only ever take one):
      // tier1 alone (root 1 + rank_node 5 = 6) plus just ONE exclusive
      // side (pair_a's own 2) already clears tier3's gate of 8, and
      // adding the modifier node's 6 clears the capstone's gate of 14
      // -- not a realistic 8-node tree's own rank spread, just enough
      // arithmetic to prove the gates (and M8's own check) actually
      // fire on a tree that DOESN'T add up (see this file's own test,
      // tools/tests/atframework_step1_*.js/atframework_step2_*.js).
      // Step 5 (23 Dec): 5 of these 6 nodes also carry `ability` --
      // marking them as combat-usable actives (cooldown only; no real
      // cast behavior exists until a real class tree lands) so the
      // `abilities`/`next` combat menu has enough learned actives to
      // actually exercise 4-per-page pagination. stub_rank_node stays
      // ability-less on purpose, proving a passive-only node never
      // shows up in that menu.
      nodes: [
        makeNode({ id: "stub_root", name: "Stub Root Node", tier: 1, ability: { cooldown: 2 } }),
        makeNode({ id: "stub_rank_node", name: "Stub Rank Node", tier: 1, maxRank: 5, prereq: "stub_root" }),
        makeNode({ id: "stub_pair_a", name: "Stub Pair Node A", tier: 2, maxRank: 2, prereq: "stub_rank_node", exclusiveWith: ["stub_pair_b"], ability: { cooldown: 3 } }),
        makeNode({ id: "stub_pair_b", name: "Stub Pair Node B", tier: 2, maxRank: 2, prereq: "stub_rank_node", exclusiveWith: ["stub_pair_a"], ability: { cooldown: 3 } }),
        makeNode({
          id: "stub_modifier_node", name: "Stub Modifier Node", tier: 3, maxRank: 6, prereq: "stub_pair_a",
          ability: { cooldown: 4 },
          modifiers: [{
            hook: "calculateDamage.outgoing", order: 50, bucket: "conditional", value: 0.1,
            notes: "Stub (AT Framework step 1): exercises registerModifier's own M3/M6 bucket enforcement for a tree-granted modifier. Never fires for real -- stub_class is not a playable class.",
          }],
        }),
        makeNode({ id: "stub_capstone", name: "Stub Capstone Node", tier: 4, maxRank: 3, prereq: "stub_modifier_node", ability: { cooldown: 6 } }),
      ],
    }),
    // Ability Tree Framework step 6 (23 Dec): a second VISIBLE stub
    // tree, small (tier 1 only, no gates to climb), purely so
    // stub_class has more than one visible tree -- the minimum needed
    // to exercise "each visible tree as primary, next tree's tier-1
    // nodes with leftover points" (tools/sim/sim_common.js's
    // buildReferenceAbilityBuild). A real class always has 3.
    makeTree({
      id: "stub_tree_2",
      name: "Stub Tree 2",
      classId: "stub_class",
      kind: "visible",
      nodes: [
        makeNode({ id: "stub2_root", name: "Stub2 Root Node", tier: 1, ability: { cooldown: 2 } }),
        makeNode({ id: "stub2_follow", name: "Stub2 Follow Node", tier: 1, maxRank: 2, prereq: "stub2_root" }),
      ],
    }),
    // Ability Tree Framework step 2 (23 Dec): a second stub tree,
    // "advanced" kind, purely to exercise fork-locking (canLearnNode,
    // engine/abilitytrees.js) and later step 3's own advanced-unlock
    // check -- one shared root, then a fork. A real advanced tree's
    // own unlock gets its own class-specific storyFlag/baseTree once
    // step 3 lands; these values are placeholders no real save can
    // ever satisfy (stub_class isn't a playable class).
    makeTree({
      id: "stub_advanced_tree",
      name: "Stub Advanced Tree",
      classId: "stub_class",
      kind: "advanced",
      unlock: { type: "advanced", storyFlag: "stub_advanced_flag", baseTree: "stub_tree", basePoints: 8 },
      nodes: [
        makeNode({ id: "stub_adv_root", name: "Stub Advanced Root Node", tier: 1 }),
        makeNode({ id: "stub_fork_a1", name: "Stub Fork A Node 1", tier: 1, fork: "a", prereq: "stub_adv_root" }),
        makeNode({ id: "stub_fork_a2", name: "Stub Fork A Node 2", tier: 1, fork: "a", prereq: "stub_fork_a1" }),
        makeNode({ id: "stub_fork_b1", name: "Stub Fork B Node 1", tier: 1, fork: "b", prereq: "stub_adv_root" }),
        makeNode({ id: "stub_fork_b2", name: "Stub Fork B Node 2", tier: 1, fork: "b", prereq: "stub_fork_b1" }),
      ],
    }),
  ],
  // Warrior, Bulwark (23 Dec, Fragmenta_Warrior_Ability_Trees.md): the
  // first real class tree. 18 points to master, 3 actives (Shield
  // Slam, Challenge, Hold Fast) -- Interpose and The Last Wall are
  // passive REACTIONS, not cast-able actives, so neither carries an
  // `ability` block; their logic lives entirely in
  // PIPELINE_HOOKS.bulwarkInterpose/bulwarkLastWall (js/data/
  // actions.js), reached by name through ON_INCOMING_DAMAGE_ALLY_HOOKS,
  // exactly the way Hadrian's own ally-protection reaction already is.
  // Shield Slam rank 2's exact Stagger duration ("longer Stagger," no
  // number in the doc) was flagged and confirmed with Tyler: 3 rounds
  // (up from rank 1's 2).
  warrior: [
    makeTree({
      id: "bulwark",
      name: "Bulwark",
      classId: "warrior",
      kind: "visible",
      nodes: [
        makeNode({
          id: "shield_training", name: "Shield Training", tier: 1, maxRank: 3,
          modifiers: [{
            hook: statHook("def"), order: 50, bucket: null,
            value: (ctx) => 1 + 0.05 * Math.min(ctx.holder.learnedNodes.shield_training || 0, 3),
            when: (ctx) => isWieldingShield(ctx.holder), holders: ["player"], statMultiplier: true,
            notes: "Shield Training: +5/10/15% Defense per rank while wielding a shield.",
          }],
        }),
        makeNode({
          id: "shield_slam", name: "Shield Slam", tier: 1, maxRank: 2,
          ability: {
            cooldown: 3,
            action: {
              name: "Shield Slam", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", damageType: "blunt", formula: "playerCore", requiresShield: true,
              // 80%/100% Attack by rank -- see pipeline.js's own header
              // on atkPctByRank (the first playerCore action to need
              // this field; every other playerCore action defaults to
              // 100%, unchanged).
              atkPctByRank: [0.8, 1.0],
              missLine: (state, creature) => [`Your shield bash goes wide -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You slam your shield into ${withThe(creature.name, false)}, the blow landing with a dull, heavy crack.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              // Confirmed with Tyler (23 Dec): rank 2's Stagger is 3
              // rounds, up from rank 1's 2 -- the doc's own "longer
              // Stagger" left the exact number unstated.
              onHitChanceEffect: { chance: 1, hookName: "inflictStatusOnHit", statusId: "stagger", turnsByRank: [2, 3] },
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "challenge", name: "Challenge", tier: 2, maxRank: 2, prereq: "shield_slam",
          ability: { cooldown: 4, taunt: { turns: 2, scopeByRank: ["single", "all"] } },
        }),
        // Interpose: a passive reaction (PIPELINE_HOOKS.bulwarkInterpose,
        // js/data/actions.js) -- no `ability` block, nothing to cast by
        // name; its chance (10/20/30%), the requiresShield/once-per-
        // round gates, and the Defense re-mitigation all live there.
        makeNode({ id: "interpose", name: "Interpose", tier: 2, maxRank: 3, prereq: "shield_training" }),
        makeNode({
          id: "hold_fast", name: "Hold Fast", tier: 3, maxRank: 2, prereq: "challenge",
          ability: {
            cooldown: 5, requiresShield: true,
            partyBuff: { turns: 2, selfPctByRank: [0.20, 0.30], allyPctByRank: [0.10, 0.15] },
          },
        }),
        makeNode({
          id: "punishing_block", name: "Punishing Block", tier: 3, maxRank: 3, prereq: "challenge",
          modifiers: [
            {
              hook: "calculateDamage.incoming", order: 45, bucket: "incomingMitigation", behavior: "punishingBlockGainOnHit",
              when: (ctx) => ctx.role === "player" && ctx.edmg > 0 && (ctx.holder.combat.player.tauntTurnsLeft > 0 || ctx.holder.combat.player.singleTauntTurnsLeft > 0),
              notes: "Punishing Block: gain a stack (cap 3) on any hit taken while Challenge is active.",
            },
            {
              hook: "calculateDamage.outgoing", order: 45, bucket: "stacking", behavior: "punishingBlockConsumeOnOutgoing",
              notes: "Punishing Block: spend accumulated stacks on your own next outgoing hit, +10/15/20% damage per stack by rank.",
            },
          ],
        }),
        makeNode({ id: "steadfast", name: "Steadfast", tier: 3, maxRank: 1, prereq: "interpose", immuneTo: ["stagger", "fear"] }),
        // The Last Wall: the capstone, also a passive reaction
        // (PIPELINE_HOOKS.bulwarkLastWall) -- no `ability` block, same
        // reasoning as Interpose above.
        makeNode({ id: "the_last_wall", name: "The Last Wall", tier: 4, maxRank: 2, prereq: "hold_fast" }),
      ],
    }),
    makeTree({
      id: "breaker",
      name: "Breaker",
      classId: "warrior",
      kind: "visible",
      nodes: [
        makeNode({
          id: "two_handed_training", name: "Two-Handed Training", tier: 1, maxRank: 3,
          modifiers: [{
            hook: "calculateDamage.outgoing", order: 50, bucket: "conditional",
            value: (ctx) => 0.05 * Math.min(ctx.holder.learnedNodes.two_handed_training || 0, 3),
            when: (ctx) => isWieldingTwoHanded(ctx.holder), holders: ["player"],
            notes: "Two-Handed Training: +5/10/15% damage with a two-handed weapon.",
          }],
        }),
        makeNode({
          id: "heavy_swing", name: "Heavy Swing", tier: 1, maxRank: 2,
          ability: {
            cooldown: 2,
            action: {
              name: "Heavy Swing", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore",
              atkPctByRank: [1.4, 1.6],
              // Confirmed shape with Tyler (23 Dec, same round as Heavy
              // Mastery's own scope question): the +10% self-penalty is
              // flat at both ranks -- only the Attack% scales. See
              // resolver.js's own selfDebuffOnCast header for why this
              // is a brand new field rather than reusing Hold Fast's own
              // incomingDmgReductionPct key.
              selfDebuffOnCast: { key: "incomingDmgIncreasePct", amount: 0.1, turns: 1 },
              missLine: (state, creature) => [`Your heavy swing goes wide, overbalancing you -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You wind up and bring your weapon down on ${withThe(creature.name, false)} with crushing force.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              // Breaker's Heavy Mastery (23 Dec): confirmed with Tyler
              // this is one of its 3 "heavy hit" triggers.
              onHitChanceEffect: { chance: 1, hookName: "heavyMasteryOnHit" },
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "sunder_armor", name: "Sunder Armor", tier: 2, maxRank: 2, prereq: "heavy_swing",
          ability: {
            cooldown: 4,
            action: {
              name: "Sunder Armor", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore",
              atkPctByRank: [1.0, 1.0],
              missLine: (state, creature) => [`Your strike glances off ${withThe(creature.name, false)}'s guard without finding purchase.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You carve into ${withThe(creature.name, false)}'s armor, tearing a gap open.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              // Not a Heavy Mastery trigger (confirmed with Tyler) --
              // Sunder Armor already has its own guaranteed effect here.
              onHitChanceEffect: { chance: 1, hookName: "inflictStatusOnHit", statusIdByRank: ["sunder_armor_r1", "sunder_armor_r2"], turns: 3 },
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "weight_of_iron", name: "Weight of Iron", tier: 2, maxRank: 3, prereq: "two_handed_training",
          modifiers: [{
            hook: "calculateDamage.outgoing", order: 51, bucket: "conditional",
            value: (ctx) => {
              const rank = ctx.holder.learnedNodes.weight_of_iron || 0;
              return [0, 0.10, 0.15, 0.20][Math.min(rank, 3)];
            },
            when: (ctx) => {
              const slot = enemySlotForCreature(ctx.holder, ctx.creature);
              return !!slot && enemyHasStatus(slot, "stagger");
            },
            holders: ["player"],
            notes: "Weight of Iron: +10/15/20% damage against a Staggered enemy (pairs with Bulwark's Shield Slam).",
          }],
        }),
        makeNode({
          id: "cleave", name: "Cleave", tier: 3, maxRank: 2, prereq: "sunder_armor",
          ability: {
            cooldown: 4,
            action: {
              name: "Cleave", actorKinds: ["player"], actionType: "attack", targeting: "packSplash",
              toHit: "roll", formula: "playerCore",
              atkPctByRank: [1.2, 1.2],
              splashAtkPctByRank: [0.4, 0.6],
              missLine: (state, creature) => [`Your cleaving blow goes wide -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You swing in a wide arc, the blow catching ${withThe(creature.name, false)} and tearing onward.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              onHitChanceEffect: { chance: 1, hookName: "heavyMasteryOnHit" },
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        // Heavy Mastery: a pure data marker -- no modifiers/ability of
        // its own. Its 15/25/35% chance and its weapon-type branch both
        // live in PIPELINE_HOOKS.heavyMasteryOnHit (js/data/actions.js),
        // read off state.learnedNodes.heavy_mastery directly by the 3
        // actions (Heavy Swing, Cleave, Breaking Point) that declare it
        // as their own onHitChanceEffect hook -- confirmed with Tyler
        // which actions count as "heavy hits."
        makeNode({ id: "heavy_mastery", name: "Heavy Mastery", tier: 3, maxRank: 3, prereq: "weight_of_iron" }),
        makeNode({ id: "unstoppable", name: "Unstoppable", tier: 3, maxRank: 1, prereq: "weight_of_iron", immuneTo: ["slowed", "rooted", "pinned", "restrained"] }),
        makeNode({
          id: "breaking_point", name: "Breaking Point", tier: 4, maxRank: 2, prereq: "cleave",
          ability: {
            cooldown: 6,
            action: {
              name: "Breaking Point", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore",
              atkPctByRank: [2.5, 3.0],
              defIgnorePctByRank: [0.5, 0.5],
              missLine: (state, creature) => [`Your desperate, all-or-nothing blow goes wide -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You unleash everything into one shattering blow against ${withThe(creature.name, false)}.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              onHitChanceEffect: { chance: 1, hookName: "heavyMasteryOnHit" },
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
          modifiers: [{
            hook: "onKill", order: 50, bucket: null, behavior: "breakingPointResetCooldown",
            when: (ctx) => ctx.holder.combat.player.actionIdInFlight === "breaking_point",
            notes: "Breaking Point: if it kills, its own cooldown resets -- gated on actionIdInFlight (resolver.js) so any OTHER kill while this node happens to be learned doesn't also reset it.",
          }],
        }),
      ],
    }),
    makeTree({
      id: "onslaught",
      name: "Onslaught",
      classId: "warrior",
      kind: "visible",
      nodes: [
        makeNode({
          id: "pressing_advance", name: "Pressing Advance", tier: 1, maxRank: 3,
          modifiers: [{
            hook: "calculateDamage.outgoing", order: 52, bucket: "stacking",
            value: (ctx) => {
              const rank = ctx.holder.learnedNodes.pressing_advance || 0;
              const perStack = [0, 0.03, 0.04, 0.05][Math.min(rank, 3)];
              return (ctx.holder.combat.player.pressingAdvanceStacks || 0) * perStack;
            },
            notes: "Pressing Advance: +3/4/5% damage per stack (built/cleared in applyActionTypeTracking, combat.js), up to 5 stacks.",
          }],
        }),
        makeNode({
          id: "twin_strike", name: "Twin Strike", tier: 1, maxRank: 2,
          ability: {
            cooldown: 2,
            action: {
              name: "Twin Strike", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore",
              atkPctByRank: [0.65, 0.75],
              // Confirmed with Tyler (23 Dec): the second hit lands
              // unconditionally once the first connects (same "one
              // flurry" precedent Cleave's splash already established),
              // not a second independent accuracy roll.
              extraHits: [{ atkPctByRank: [0.65, 0.75], useOffhandType: true }],
              missLine: (state, creature) => [`Your flurry of blows goes wide -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You lash out in a rapid one-two against ${withThe(creature.name, false)}.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        // Dual-Wield Training: a pure data marker, like Heavy Mastery --
        // its own 15/25/35% follow-up lives directly in playerAttack
        // (pipeline.js), read off this node's learned rank, since
        // basic_attack has its own dedicated orchestrator rather than
        // going through usePlayerAction's declared-field path.
        makeNode({ id: "dual_wield_training", name: "Dual-Wield Training", tier: 2, maxRank: 3, prereq: "pressing_advance" }),
        makeNode({
          id: "press_the_gap", name: "Press the Gap", tier: 2, maxRank: 2, prereq: "twin_strike",
          ability: {
            cooldown: 3,
            action: {
              name: "Press the Gap", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore",
              missLine: (state, creature) => [`You press for an opening that isn't there -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You drive in on ${withThe(creature.name, false)}, pressing every gap in its guard.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
          modifiers: [{
            hook: "calculateDamage.outgoing", order: 53, bucket: "conditional",
            value: (ctx) => {
              const rank = ctx.holder.learnedNodes.press_the_gap || 1;
              return rank >= 2 ? 0.5 : 0.3;
            },
            // Confirmed with Tyler (23 Dec): only an ALLY/companion hit
            // on this same target this round qualifies -- not the
            // player's own earlier hit this round (possible via a free
            // action/Perfect Timing). actionIdInFlight scopes the bonus
            // to Press the Gap's own cast, not every attack.
            when: (ctx) => {
              if (ctx.holder.combat.player.actionIdInFlight !== "press_the_gap") return false;
              const slot = enemySlotForCreature(ctx.holder, ctx.creature);
              return !!slot && (slot.alliesHitCountThisRound || 0) > 0;
            },
            notes: "Press the Gap: +30/50% damage if an ally hit the same target this round.",
          }],
        }),
        makeNode({
          id: "storm_of_steel", name: "Storm of Steel", tier: 3, maxRank: 2, prereq: "press_the_gap",
          ability: {
            cooldown: 4,
            action: {
              name: "Storm of Steel", actorKinds: ["player"], actionType: "attack", targeting: "randomSpread",
              toHit: "roll", formula: "playerCore",
              // Confirmed with Tyler (23 Dec): each of the 4/5 hits
              // independently picks any living enemy (repeats allowed --
              // a 1-enemy fight takes every hit), and each rolls its
              // own accuracy check (resolveRandomSpreadAttack,
              // resolver.js) -- a genuinely different shape from Twin
              // Strike/Cleave's own unconditional follow-through.
              randomSpreadHits: { countByRank: [4, 5], atkPct: 0.5 },
              missLine: (state, creature) => [`One strike in the storm goes wide.`],
              flavorLine: (state, creature) => [`You wade in, blades whirling through everything in reach.`],
              onHitEffectsForm: "gated",
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "battle_rhythm", name: "Battle Rhythm", tier: 3, maxRank: 3, prereq: "pressing_advance",
          modifiers: [{
            hook: "applyAndReact.onHitDealt", order: 50, bucket: null, behavior: "healOnEvent",
            params: {
              basis: "maxHp",
              pct: (ctx) => [0.02, 0.03, 0.04][Math.min(ctx.holder.learnedNodes.battle_rhythm || 1, 3) - 1],
            },
            // onHitDealt fires once per individual landed hit (it's
            // dispatched from inside rollPlayerDamageCoreForPipeline,
            // called once per calculateDamage -- primary, every extra
            // hit, every splash/spread hit alike), so "every hit you
            // land" at full stacks is exact, not an approximation.
            when: (ctx) => (ctx.holder.combat.player.pressingAdvanceStacks || 0) >= 5,
            notes: "Battle Rhythm: at full Pressing Advance stacks, every hit you land heals 2/3/4% of max Health.",
          }],
        }),
        makeNode({ id: "iron_nerve", name: "Iron Nerve", tier: 3, maxRank: 1, prereq: "dual_wield_training", immuneTo: ["intimidated", "disoriented"] }),
        makeNode({
          id: "unending_onslaught", name: "Unending Onslaught", tier: 4, maxRank: 2, prereq: "storm_of_steel",
          ability: { cooldown: 6, selfTimedField: { field: "unendingOnslaughtTurnsLeft", turns: 3 } },
          modifiers: [{
            // Paired Steel: a flat Attack add (statHook, not a
            // multiplier), scaled off the offhand weapon's own atk
            // bonus -- "the offhand weapon's Attack bonus already
            // counts toward your Attack, so this effectively makes it
            // count 1.5x/1.75x" (doc's own words: this is the EXTRA
            // half/three-quarters on top of what it already grants).
            // Bug fix (31 Dec 2026), Bug 6: calculateStatBonus
            // (modifiers.js) only ever collects entries that declare
            // statBonus: true -- missing here, this entry was silently
            // excluded from every stat.atk read (computeEffectivePlayerAtk,
            // combat.js), contributing nothing regardless of gear/rank.
            hook: statHook("atk"), order: 60, bucket: null, statBonus: true,
            value: (ctx) => {
              if (!isWieldingOffhandWeapon(ctx.holder)) return 0;
              const offhandName = ctx.holder.equipment && ctx.holder.equipment.offhand;
              const def = offhandName && ITEM_DEFS[offhandName];
              const offhandAtk = (def && def.bonuses && def.bonuses.atk) || 0;
              const rank = ctx.holder.learnedNodes.unending_onslaught || 0;
              return offhandAtk * (rank >= 2 ? 0.75 : 0.5);
            },
            notes: "Paired Steel (passive half of Unending Onslaught): while dual-wielding, Attack gains 50/75% of the offhand weapon's own Attack bonus, on top of what it already grants.",
          }],
        }),
      ],
    }),
    // Kar'Mhal's Rite (23 Dec): Warrior's secret tree -- "war-frenzy at
    // a price: you pay in your own blood for power, growing stronger
    // the closer you are to death." kind: "secret"/unlock:
    // {type:"discovery"} are the only two fields that make this
    // different from a visible tree -- isTreeDiscovered/isTreeAvailable/
    // the menu-hiding branch (js/engine/abilitytrees.js) already handle
    // the rest generically (AT Framework step 3), so this tree needs no
    // new engine code for its OWN secrecy. Discovery itself (the
    // Blooding rite or a Kar'Mhal devotion beat, per the doc) is
    // "Narrative to author" -- not yet written anywhere, so nothing
    // calls markTreeDiscovered for this tree id yet; flagged to Tyler
    // rather than guessed at.
    makeTree({
      id: "karmhals_rite",
      name: "Kar'Mhal's Rite",
      classId: "warrior",
      kind: "secret",
      unlock: { type: "discovery" },
      nodes: [
        // The Blooding: a live, continuously-recomputed read of the
        // player's own current Health ratio -- see modifiers.js's own
        // tree:karmhals_rite:the_blooding entry. Bare passive (no
        // ability/modifiers field here), same convention Heavy
        // Mastery/Interpose use for an effect that lives in a
        // standalone, "always"-sourced registry entry instead of an
        // inline one.
        makeNode({ id: "the_blooding", name: "The Blooding", tier: 1, maxRank: 3 }),
        makeNode({
          id: "red_tithe", name: "Red Tithe", tier: 1, maxRank: 2,
          ability: {
            cooldown: 3,
            // Pays 10% of CURRENT Health (applySelfHealthCost,
            // combat.js -- NOT applyPlayerDamage: a cost you chose to
            // pay isn't "damage taken," so it skips Temporary Health
            // absorption and the onHitTaken reaction fan-out, but still
            // runs through resolvePlayerDefeatOrDowned exactly like any
            // other source that can drop Health to 0). The buff itself
            // is consumed by whichever hit reaches
            // rollPlayerDamageCoreForPipeline first (pipeline.js) --
            // basic attack or any tree active, not just this tree's own.
            selfHealthCostThenNextAttackBuff: { costPct: 0.10, pctByRank: [0.5, 0.7], forceDamageType: "fire" },
          },
        }),
        makeNode({
          id: "war_chant", name: "War-Chant", tier: 2, maxRank: 2, prereq: "red_tithe",
          ability: {
            cooldown: 5,
            // buffKey: "atkPctBuff" -- Hold Fast's own partyBuff always
            // writes incomingDmgReductionPct; this generalizes that
            // dispatch (applyTreeUtilityAbilityEffect, combat.js) to a
            // DIFFERENT key, read by modifiers.js's own
            // tree:karmhals_rite:atk_pct_buff entry. selfDrainMaxHpPctPerTurn
            // is tickPlayerBuffs' own new generic per-round self-cost
            // read (combat.js) -- "you lose 5% max Health each round
            // it's active," including its own final round.
            partyBuff: {
              turns: 3, selfPctByRank: [0.10, 0.15], allyPctByRank: [0.10, 0.15],
              buffKey: "atkPctBuff", selfDrainMaxHpPctPerTurn: 0.05,
              message: (selfPct, allyPct, turns) => `War-Chant surges through the party -- everyone's Attack rises ${Math.round(selfPct * 100)}% for ${turns} round(s), paid for in your own blood.`,
            },
          },
        }),
        makeNode({
          id: "oath_of_conviction", name: "Oath of Conviction", tier: 2, maxRank: 1, prereq: "the_blooding",
          // Free action (doesn't consume the turn -- Tier 2 item 7's
          // own contract) AND once per fight (canUseFreeAction/
          // markFreeActionUsed, combat.player, reset fresh every
          // fight). "Fleeing becomes impossible" is attemptFlee's own
          // new oathOfConvictionSworn check (combat.js); the doc's own
          // note -- Systems' "fleeing is always possible" default still
          // holds until the player chooses this -- is exactly why it's
          // opt-in per fight rather than a standing passive.
          ability: { freeAction: true, oncePerFight: true, oathOfConviction: true },
        }),
        makeNode({
          id: "pyre_of_valor", name: "Pyre of Valor", tier: 3, maxRank: 2, prereq: "war_chant",
          ability: {
            cooldown: 5,
            action: {
              name: "Pyre of Valor", actorKinds: ["player"], actionType: "attack", targeting: "packSplash",
              toHit: "roll", damageType: "fire", formula: "playerCore",
              atkPctByRank: [1.3, 1.6],
              splashAtkPctByRank: [1.3, 1.6],
              // splashConditionBelowHealthPct: chooseTargets' own new
              // gate (pipeline.js) on the SAME packSplash targeting
              // Cleave/Groundbreaker use -- "below 50% Health it hits
              // every enemy," unconditional for every pre-existing
              // packSplash action (the field is absent there).
              splashConditionBelowHealthPct: 0.5,
              missLine: (state, creature) => [`Your pyre gutters out before it catches -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`Fire wreathes your weapon as you strike ${withThe(creature.name, false)} down in a pillar of flame.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        // Ash and Ember: a pure data marker, same convention Heavy
        // Mastery uses -- both halves (the Fire-damage% and the
        // Burn-chance) live in modifiers.js's own
        // tree:karmhals_rite:ash_and_ember_fire_dmg/_burn entries,
        // reading state.learnedNodes.ash_and_ember directly.
        makeNode({ id: "ash_and_ember", name: "Ash and Ember", tier: 3, maxRank: 3, prereq: "red_tithe" }),
        // Bloodied Resolve: same convention -- modifiers.js's own
        // tree:karmhals_rite:bloodied_resolve entry.
        makeNode({ id: "bloodied_resolve", name: "Bloodied Resolve", tier: 3, maxRank: 3, prereq: "the_blooding" }),
        makeNode({
          id: "kar_mhals_chosen", name: "Kar'Mhal's Chosen", tier: 4, maxRank: 2, prereq: "pyre_of_valor",
          ability: {
            // No cooldown field -- oncePerFight is its only gate
            // (useTreeUtilityAbility skips the cooldowns[] write
            // entirely when ability.cooldown is falsy).
            oncePerFight: true,
            selfTimedField: {
              field: "karMhalChosenTurnsLeft", turns: 4,
              message: (turns) => `Kar'Mhal's Chosen answers -- for ${turns} round(s) you fight like a cornered beast, healing on every blow you land.`,
            },
            // atkBuffPctByRank rides the SAME selfTimedField window
            // (applyTreeUtilityAbilityEffect, combat.js), writing into
            // the same atkPctBuff key War-Chant's own partyBuff uses.
            // The heal-25%-of-damage-dealt half is modifiers.js's own
            // tree:karmhals_rite:kar_mhals_chosen_heal entry (reuses
            // healOnEvent verbatim); the 20%-max-Health-loss-on-end
            // half is the karMhalChosenTurnsLeft decrement block
            // (combat.js's own per-round tick), both gated on this same field.
            atkBuffPctByRank: [0.4, 0.6],
          },
        }),
      ],
    }),
    // Berserker (24 Dec, Fragmenta_Warrior_Ability_Trees.md): the
    // first advanced tree -- kind: "advanced", unlocked by a story flag
    // (to be authored; "berserker_awakening" is a placeholder id no
    // real save can set today except the DEV_MODE-only `unlockflag`
    // command) PLUS 8 points already spent in Breaker OR Onslaught
    // (unlock.baseTrees, plural -- isAdvancedTreeUnlocked,
    // engine/abilitytrees.js, widened this window to accept "any ONE
    // of several base trees" instead of just one, since this is the
    // first advanced tree whose own root reads "OR" rather than naming
    // a single base tree).
    //
    // Rage (the engine's first class resource) is built entirely on
    // Tier 2 item 6's own generic per-fight counter primitive
    // (gainCounter/spendCounter/spendAllCounter/resetCounter,
    // combat.js) -- no new counter mechanism needed, just a new
    // `rage` field (PLAYER_FIELDS, combat.player's own init literal)
    // that resets to 0 every fight the same way wildcastingStrain
    // already does. The two GAIN hooks ("+5 per hit you land," "+1 per
    // 2% of max Health a hit takes from you") are new -- see
    // modifiers.js's own tree:warrior:berserker_rage_on_hit_dealt/
    // _on_hit_taken entries, dispatched off the existing
    // applyAndReact.onHitDealt/onHitTaken hooks (Ash and Ember/
    // Bloodied Resolve's own precedent) rather than anything per-
    // ability, so Rage builds from EVERY player action (basic attack,
    // any OTHER tree's own active), not just Berserker's own.
    //
    // Own tier budget doesn't fit the shared TREE_TIER_GATES table
    // (see Deepfire Alchemy's own override note just above, in this
    // same file) -- this is a 10-point tree (3 points at the shared
    // root, then exactly 7 more down ONE fork; fork-locking,
    // engine/abilitytrees.js, already makes taking both forks'
    // points impossible), nowhere near the shared table's tier-4 gate
    // of 14. tierGates: { 3: 7, 4: 8 } -- tier 1/2 both already match
    // the shared defaults (0, 3) so this stays sparse.
    makeTree({
      id: "berserker",
      name: "Berserker",
      classId: "warrior",
      kind: "advanced",
      unlock: { type: "advanced", storyFlag: "berserker_awakening", baseTrees: ["breaker", "onslaught"], basePoints: 8 },
      tierGates: { 3: 7, 4: 8 },
      nodes: [
        // Rising Rage: "Unlocks Rage" at rank 1 -- read as the GATE on
        // both gain hooks (modifiers.js checks
        // ctx.holder.learnedNodes.rising_rage >= 1 before either
        // fires), not a separate flag; rank 2 is a flat +50% multiplier
        // on both the same gain hooks read directly. Bare passive, same
        // convention as The Blooding/Heavy Mastery -- no `ability`/
        // `modifiers` field on the node itself.
        makeNode({ id: "rising_rage", name: "Rising Rage", tier: 1, maxRank: 2 }),
        // Frenzy: needs Rage at 100 to activate (requiresRage, a new
        // generic availability field read by treeAbilityAvailable the
        // SAME dual-location way requiresShield already is -- see that
        // function's own header, combat.js) -- NOT a cost; Rage is
        // deliberately left untouched by the cast itself (no
        // costsRage/spendsAllRage field here) and instead "empties when
        // it ends" (beginTurn's own frenzyTurnsLeft-expiry side effect,
        // combat.js, the same decrement-with-expiry shape
        // unboundTurnsLeft/handOfTheKabalTurnsLeft already use) --
        // flagged as a judgment call, not a silent guess: the doc's
        // "needs 100 Rage" reads as an activation GATE (same word
        // "needs" Skullsplitter/Worldbreaker's own gates use for their
        // real Rage COSTS), while Frenzy's price is explicitly stated
        // separately ("Rage empties when it ends"), so treating entry
        // itself as free (no spend) is the reading that doesn't double-
        // charge the player for the same resource.
        //
        // "+25% damage" rides atkBuffPctByRank on the SAME
        // selfTimedField window every other timed self-buff uses
        // (Kar'Mhal's Chosen's own precedent); "+10% damage taken"
        // rides a NEW sibling field, incomingDmgIncreasePctByRank
        // (combat.js's own selfTimedField dispatch), writing into
        // playerBuffs.incomingDmgIncreasePct -- the SAME key Breaker's
        // Heavy Swing already writes (selfDebuffOnCast) and
        // tree:breaker:heavy_swing_penalty (modifiers.js) already reads
        // generically, so this needed no new registry entry at all, just
        // a second real writer of a key that already existed
        // specifically so an increase and a reduction (Hold Fast's own
        // incomingDmgReductionPct) never get merged against each other.
        //
        // "No items, no abilities from other trees" and "each turn a
        // 30% chance you attack a random enemy instead" are BOTH
        // handled by a single new early-intercept block in parser.js
        // (handleInput), placed right after the existing
        // playerDowned/mustSkipNextAction checks -- see that block's
        // own comment for why this couldn't just reuse
        // mustSkipNextAction's shape (that one replaces EVERY verb
        // unconditionally; Frenzy only touches a turn-consuming combat
        // action, and redirects rather than skips).
        makeNode({
          id: "frenzy", name: "Frenzy", tier: 1, maxRank: 1, prereq: "rising_rage",
          ability: {
            requiresRage: 100,
            selfTimedField: {
              field: "frenzyTurnsLeft", turns: 3,
              // Unbowed (Ruinous) widens this SAME field's own duration
              // by 1 -- read directly off state.learnedNodes.unbowed at
              // cast time via bonusTurnsFromNode (combat.js's own
              // selfTimedField dispatch), not a second copy of this tree.
              bonusTurnsFromNode: { node: "unbowed", amount: 1 },
              // Bug fix (31 Dec 2026), Bug 7: the generic selfTimedField
              // dispatch (combat.js) reads message off selfTimedField
              // itself (a.selfTimedField.message), not off the sibling
              // ability object -- nested one level too shallow here, so
              // every real cast fell through to the dispatch's own
              // generic default ("...every attack strikes twice"),
              // which isn't even true of Frenzy, instead of this node's
              // own flavor line.
              message: (turns) => `The red mist takes you -- for ${turns} round(s) your blows land harder, but so do theirs, and your mind may slip the leash.`,
            },
            atkBuffPctByRank: [0.25],
            incomingDmgIncreasePctByRank: [0.10],
          },
        }),
        makeNode({
          id: "skullsplitter", name: "Skullsplitter", tier: 2, maxRank: 2, prereq: "frenzy", fork: "ruinous",
          ability: {
            cooldown: 3,
            requiresRage: 50,
            action: {
              name: "Skullsplitter", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", damageType: "physical", formula: "playerCore",
              atkPctByRank: [1.8, 2.2],
              costsRage: 50,
              spendsRage: true,
              missLine: (state, creature) => [`Your blow goes wide, overcommitted -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You bury your weapon into ${withThe(creature.name, false)} with both hands behind it.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              onHitChanceEffect: { chance: 1, hookName: "inflictStatusOnHit", statusId: "stagger", turnsByRank: [2, 2] },
              followupForm: "gated",
            },
          },
        }),
        // Bonebreaker: "Attacks that spend Rage ignore 15%/25%
        // Defense" -- a new registerModifier entry on the existing
        // calculateDamage.defenseIgnore bucket (Foreseen Strike's own
        // precedent, modifiers.js), gated on ctx.action.spendsRage (a
        // new, generic, declared marker -- set true on every Berserker
        // active that actually spends Rage: Skullsplitter/Wild Swings/
        // Worldbreaker/Butcher's Gamble, never on Frenzy, which doesn't
        // spend it). Bare passive -- the rank/value live entirely in
        // that registry entry.
        makeNode({ id: "bonebreaker", name: "Bonebreaker", tier: 2, maxRank: 2, prereq: "frenzy", fork: "ruinous" }),
        // Unbowed: read directly by Frenzy's own cast (turnsByRank
        // above) and by a new calculateDamage.outgoing entry
        // (modifiers.js) gated on combat.player.frenzyAutoAttackInFlight
        // -- a one-shot transient flag the parser.js redirect sets
        // immediately before calling playerAttack and clears right
        // after, so the +25% applies ONLY to Frenzy's own forced
        // attacks, never a normally-chosen one.
        makeNode({ id: "unbowed", name: "Unbowed", tier: 3, maxRank: 1, prereq: "bonebreaker", fork: "ruinous" }),
        makeNode({
          id: "worldbreaker", name: "Worldbreaker", tier: 4, maxRank: 2, prereq: "unbowed", fork: "ruinous",
          ability: {
            cooldown: 6,
            requiresRage: 50,
            action: {
              name: "Worldbreaker", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", damageType: "physical", formula: "playerCore",
              // atkPctByRank is a FLAT 100% floor -- the "2%/2.5% per
              // Rage spent" half is a one-shot bonus frozen into
              // pendingBerserkerRageBonusPct by useTreeAbility's own
              // pre-cast block (combat.js, the same "spend once, read
              // once" shape pendingOverflowMagicPctBonus/
              // pendingGethakUnboundBonusPct already established),
              // added directly to atkPct by addsStashedAtkPctBonus
              // (pipeline.js, Overflow's own addsStashedMagicPctBonus
              // widened to a second field for atkPct) -- NOT a
              // calculateDamage.outgoing modifier bucket: every bucket
              // caps well under the 250% this bonus alone can reach at
              // full Rage (audit.js's own isKnownBucket rejected a
              // first attempt at this that tried a new "flat" bucket
              // name outright), same reasoning Overflow's own comment
              // gives for Strain's high range.
              atkPctByRank: [1.0, 1.0],
              addsStashedAtkPctBonus: "pendingBerserkerRageBonusPct",
              spendsAllRage: { minimum: 50, pctPerPointByRank: [0.02, 0.025] },
              spendsRage: true,
              // Staggers EVERY enemy, not just the primary -- a new,
              // generic, declared ability.staggerAllEnemiesOnCast flag
              // (useTreeAbility's own pre-cast block applies it to
              // every living enemy via applyEnemyStatus, same primitive
              // Shield Slam's own onHitChanceEffect already calls
              // under the hood), independent of the single-target
              // damage this action itself deals.
              staggerAllEnemiesOnCast: { statusId: "stagger", turns: 2 },
              missLine: (state, creature) => [`The shockwave goes wide -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You spend everything the rage gave you in a single, world-ending blow against ${withThe(creature.name, false)}.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "wild_swings", name: "Wild Swings", tier: 2, maxRank: 2, prereq: "frenzy", fork: "reckless",
          ability: {
            cooldown: 3,
            requiresRage: 30,
            action: {
              name: "Wild Swings", actorKinds: ["player"], actionType: "attack", targeting: "randomBolts", repeatSameTarget: true,
              toHit: "roll", damageType: "physical", formula: "playerCore",
              // hitCountByRank (new, rank-indexed, read the SAME place
              // boltCountRange already is, pipeline.js's own
              // randomBolts dispatch) -- 4/5 hits, every one landing on
              // the SAME target (repeatSameTarget: true, a new sibling
              // flag to boltCountRange's own "pick a random enemy per
              // extra bolt" default, read right next to it) since the
              // doc names no enemy-spread for this ability, unlike
              // Elemental Barrage/Scattershot's own "random enemies."
              hitCountByRank: [4, 5],
              // perHitAtkPctRange (new, read at the SAME atkPct
              // resolution point atkPctByRank already is,
              // rollPlayerDamageCoreForPipeline, pipeline.js) -- each
              // of the hitCountByRank passes rolls its OWN 30-90%
              // independently, rather than one shared roll for the
              // whole cast, matching "each a random 30-90%" read
              // literally (plural "each").
              perHitAtkPctRange: [0.3, 0.9],
              costsRage: 30,
              spendsRage: true,
              missLine: (state, creature) => [`One swing after another goes wide -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You cut loose, a storm of wild, uncontrolled swings raining down on ${withThe(creature.name, false)}.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              followupForm: "gated",
            },
          },
        }),
        // Throw Caution: "-20% Defense, always" (new stat.def entry,
        // modifiers.js, flat -20% unconditional on any rank -- not
        // rank-scaled, per the doc's own wording) + "+15%/25% critical
        // chance" (new stat.critChance entry, rank-indexed). Bare
        // passive, same convention as Bonebreaker.
        makeNode({ id: "throw_caution", name: "Throw Caution", tier: 2, maxRank: 2, prereq: "frenzy", fork: "reckless" }),
        // Bloodlust: "Critical hits refund 10 Rage" -- a new
        // registerBehavior on applyAndReact.onHitDealt (the SAME hook
        // Rage's own gain-on-hit entry uses), gated on ctx.isCrit (a
        // new field threaded into that hook's own ctx payload at both
        // its real dispatch sites -- pipeline.js's
        // applyAndReactPlayerActor and combat.js's rollPlayerDamage,
        // the "byte-identical sibling call site" its own comment
        // already names -- rather than inventing a second hook).
        makeNode({ id: "bloodlust", name: "Bloodlust", tier: 3, maxRank: 1, prereq: "throw_caution", fork: "reckless" }),
        makeNode({
          id: "twin_fury", name: "Twin Fury", tier: 4, maxRank: 2, prereq: "bloodlust", fork: "reckless",
          ability: {
            cooldown: 6,
            requiresRage: 10,
            // Twin Fury's own PASSIVE half (a one-handed main-hand
            // weapon can go in the offhand) is a new equip-rule change
            // in cmdEquip (parser.js), gated on
            // state.learnedNodes.twin_fury >= 1 -- see that function's
            // own new comment for exactly what's modeled (the
            // permission itself) versus flagged as blocked on data
            // that doesn't exist yet (weaponCategory/damage-type-by-
            // slot, the Codex's own still-unloaded CSV -- same gap
            // isTwoHandedWeapon's own header already calls dormant).
            // Butcher's Gamble (the ACTIVE half) spends all Rage for
            // floor(rage/10) hits, each 40%/50% Attack with +25% crit
            // chance -- reuses the exact same randomBolts/
            // repeatSameTarget/hitCountByRank shape Wild Swings just
            // established, except the hit COUNT itself is dynamic (not
            // rank-indexed), so hitCountByRank doesn't fit; a new
            // spendsAllRage.hitsPerPoints field (read by
            // useTreeAbility's own pre-cast block, which freezes the
            // computed hit count into a one-shot
            // pendingBerserkerGambleHits field the same way
            // pendingGethakUnboundBonusPct already freezes a spent-
            // Rage-derived number once per cast) drives the repeat
            // count instead. No stated minimum in the doc (unlike
            // Worldbreaker's explicit "minimum 50") -- flagged, not
            // guessed silently: requiresRage: 10 above is a judgment
            // call (at least 1 hit), since a cast at 0-9 Rage would
            // spend nothing and swing nothing, a wasted turn no doc
            // line asks for.
            action: {
              name: "Butcher's Gamble", actorKinds: ["player"], actionType: "attack", targeting: "randomBolts", repeatSameTarget: true,
              toHit: "roll", damageType: "physical", formula: "playerCore",
              // atkPctByRank (the plain, pre-existing, rank-indexed
              // field every other playerCore action already uses) is
              // the right fit here, NOT perHitAtkPctRange -- unlike
              // Wild Swings' own random 30-90%, Butcher's Gamble's
              // 40%/50% is fixed by rank, so every one of this cast's
              // hits reads the SAME value, no new resolution needed.
              atkPctByRank: [0.4, 0.5],
              // Bug fix (31 Dec 2026), Bug 5: every extra bolt beyond
              // the primary hit runs through resolvePlayerSplashTargets
              // (resolver.js), which reads splashAtkPctByRank, NOT
              // atkPctByRank, for its own damage pct -- undeclared here,
              // it defaulted to undefined, which calculateDamage
              // (pipeline.js) reads as "100% Attack," so every hit past
              // the first dealt full damage instead of the doc's own
              // 40%/50%. Set equal to atkPctByRank, same convention
              // every other multi-target action in this file already
              // follows (Cleave, Sweep, Scattershot, etc.) -- "every
              // bolt hits for the same percentage," per
              // resolvePlayerSplashTargets' own header comment.
              splashAtkPctByRank: [0.4, 0.5],
              spendsAllRageForHits: { hitsPerPoints: 10 },
              perHitCritChanceBonus: 0.25,
              spendsRage: true,
              missLine: (state, creature) => [`Your gamble doesn't pay off -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You throw everything you have left at ${withThe(creature.name, false)}, one wild hit after another.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              followupForm: "gated",
            },
          },
        }),
      ],
    }),
    // Juggernaut (24 Dec, Warrior advanced): "the thing that won't
    // fall," ~10 points (3-point shared root, then 7 more down ONE
    // fork -- same "about 10" shape Berserker's own tierGates comment
    // already established, hence the identical custom gates below).
    // Plating is the player's own existing tempHealth (Item 5),
    // auto-filled every round by applyPlatingGain (combat.js) --
    // Iron Hide/Immovable declare no modifiers block of their own at
    // all: Iron Hide is a pure beginTurn read of this node's own rank,
    // and Immovable's id matches the ALREADY-REGISTERED
    // "passive:immovable" entry (modifiers.js, Tier 2 item 13) exactly,
    // so learnNode's own generic state.passives.push(node.id) is all
    // that's needed to make it live.
    makeTree({
      id: "juggernaut",
      name: "Juggernaut",
      classId: "warrior",
      kind: "advanced",
      unlock: { type: "advanced", storyFlag: "juggernaut_awakening", baseTrees: ["bulwark", "breaker"], basePoints: 8 },
      tierGates: { 3: 7, 4: 8 },
      nodes: [
        makeNode({ id: "iron_hide", name: "Iron Hide", tier: 1, maxRank: 2 }),
        makeNode({ id: "immovable", name: "Immovable", tier: 1, maxRank: 1 }),
        // Ironclad (8 points in Bulwark, not a shield -- the doc's own
        // "so a two-hander can take it too" -- crossTreePrereq, NOT
        // isWieldingShield, keeps 'absorb' separate from 'shield').
        makeNode({
          id: "spiked_plating", name: "Spiked Plating", tier: 2, maxRank: 2, prereq: "iron_hide",
          crossTreePrereq: { treeId: "bulwark", points: 8 },
        }),
        makeNode({
          id: "brace_for_impact", name: "Brace for Impact", tier: 2, maxRank: 2, prereq: "iron_hide",
          crossTreePrereq: { treeId: "bulwark", points: 8 },
          ability: {
            cooldown: 4,
            selfTimedField: { field: "bracedForImpactTurns", turns: 1, message: () => "You brace for the next blow -- your Plating surges, your guard hardening." },
            defBuffPctByRank: [0.15, 0.25],
          },
        }),
        // Endure the Storm (24 Dec, redesigned 31 Dec 2026 as Bug
        // 16's fix): originally "Plating also absorbs damage over
        // time," which was already unconditionally true (Plating IS
        // tempHealth, and tempHealth already absorbed every player
        // damage source including DoT ticks, with or without this
        // node) -- flagged to Tyler rather than built as a disguised
        // no-op. Tyler's replacement effect: while you have Plating,
        // a DoT tick costs only half as much of it for the same
        // damage absorbed (30 bleed damage absorbs in full but costs
        // 15 Plating, not 30); a direct hit still costs Plating 1-for-1.
        // No modifiers of its own -- this is a pure engine-mechanics
        // change, gated directly on learnedNodes.endure_the_storm at
        // its one real read site (consumeTempHealthBuffer's
        // `efficiency` param, applyPlayerDamage's isTick branch,
        // combat.js).
        makeNode({ id: "endure_the_storm", name: "Endure the Storm", tier: 3, maxRank: 1, prereq: "spiked_plating" }),
        makeNode({ id: "iron_mountain", name: "Iron Mountain", tier: 4, maxRank: 2, prereq: "endure_the_storm" }),
        // Colossus (8 points in Breaker).
        makeNode({
          id: "mountains_weight", name: "Mountain's Weight", tier: 2, maxRank: 2, prereq: "immovable",
          crossTreePrereq: { treeId: "breaker", points: 8 },
        }),
        makeNode({
          id: "bull_rush", name: "Bull Rush", tier: 2, maxRank: 2, prereq: "immovable",
          crossTreePrereq: { treeId: "breaker", points: 8 },
          ability: {
            cooldown: 4,
            action: {
              name: "Bull Rush", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore",
              atkPctByRank: [1.5, 1.75],
              missLine: (state, creature) => [`Your charge overshoots -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You drive your full weight into ${withThe(creature.name, false)}.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              onHitChanceEffect: { chance: 1, hookName: "juggernautBullRush" },
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({ id: "thick_skinned", name: "Thick-Skinned", tier: 3, maxRank: 1, prereq: "bull_rush", maxHealthPctBonus: 0.15 }),
        makeNode({
          id: "titans_stride", name: "Titan's Stride", tier: 4, maxRank: 2, prereq: "thick_skinned",
          ability: { cooldown: 6, titansStride: { turns: 4, maxHealthPctByRank: [0.20, 0.30] } },
        }),
      ],
    }),
  ],
  scout: [
    makeTree({
      id: "marksman",
      name: "Marksman",
      classId: "scout",
      kind: "visible",
      nodes: [
        // Bow Training: a live, continuously-recomputed read of
        // whichever weapon is in the mainhand right now -- see
        // modifiers.js's own tree:marksman:bow_training entry. Bare
        // passive, same convention Kar'Mhal's Rite's The Blooding uses.
        makeNode({ id: "bow_training", name: "Bow Training", tier: 1, maxRank: 3 }),
        makeNode({
          id: "aimed_shot", name: "Aimed Shot", tier: 1, maxRank: 2,
          ability: {
            cooldown: 2,
            action: {
              name: "Aimed Shot", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore",
              // 150%/175% Attack; the +15 Accuracy half is
              // modifiers.js's own tree:marksman:aimed_shot_accuracy
              // entry, gated on actionIdInFlight === "aimed_shot".
              atkPctByRank: [1.5, 1.75],
              missLine: (state, creature) => [`Your aimed shot goes wide -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You draw a slow, steady bead and loose a carefully aimed shot at ${withThe(creature.name, false)}.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        // Patient Draw: the stack-gain half lives in resolveSpeedInitiative
        // (combat.js, built at the start of any round where the player
        // took no damage), the stack-consume half in modifiers.js's own
        // tree:marksman:patient_draw entry (same gain/consume shape as
        // Bulwark's Punishing Block, just gained on a round boundary
        // instead of on a hit taken).
        makeNode({ id: "patient_draw", name: "Patient Draw", tier: 2, maxRank: 3 }),
        makeNode({
          id: "pinning_shot", name: "Pinning Shot", tier: 2, maxRank: 2, prereq: "aimed_shot",
          ability: {
            cooldown: 4,
            action: {
              name: "Pinning Shot", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore",
              atkPctByRank: [1.0, 1.0],
              missLine: (state, creature) => [`Your shot goes wide -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You put an arrow through ${withThe(creature.name, false)}'s leg, pinning it in place.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              // pinned (js/data/enemyabilities.js) already exists as a
              // real status -- today only ever inflicted ON the player
              // by an enemy. Same inflictStatusOnHit hook Shield Slam/
              // Sunder Armor already use to put a status ON an enemy
              // instead; nothing about pinned's own shape (a plain
              // stat debuff) is player-specific.
              onHitChanceEffect: { chance: 1, hookName: "inflictStatusOnHit", statusId: "pinned", turnsByRank: [1, 2] },
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({ id: "weak_point", name: "Weak Point", tier: 3, maxRank: 3, prereq: "patient_draw" }),
        makeNode({
          id: "volley", name: "Volley", tier: 3, maxRank: 2, prereq: "pinning_shot",
          ability: {
            cooldown: 5,
            action: {
              name: "Volley", actorKinds: ["player"], actionType: "attack", targeting: "packSplash",
              toHit: "roll", formula: "playerCore",
              // Unconditional packSplash -- no splashConditionBelowHealthPct
              // (Pyre of Valor's own gate), same shape as Cleave/
              // Groundbreaker: it always hits every enemy, at the SAME
              // Attack% for both the primary target and the splash.
              atkPctByRank: [0.6, 0.75],
              splashAtkPctByRank: [0.6, 0.75],
              missLine: (state, creature) => [`Your volley goes wide -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You loose a volley of arrows, raining them down across the enemy line.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        // Hawk's Eye: immuneTo is the generic field Bulwark's Steadfast
        // already established (js/engine/abilitytrees.js's own
        // learnNode/respecAbilityTrees) -- no modifiers.js entry needed.
        makeNode({ id: "hawks_eye", name: "Hawk's Eye", tier: 3, maxRank: 1, prereq: "weak_point", immuneTo: ["obscured", "disoriented"] }),
        makeNode({
          id: "deadeye", name: "Deadeye", tier: 4, maxRank: 2, prereq: "volley",
          ability: {
            cooldown: 6,
            action: {
              name: "Deadeye", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              // "Cannot miss": toHit: "none" always lands, same
              // mechanism arenaRiposteCounterOnPlayer's own reaction
              // already uses -- no new engine code for this half.
              toHit: "none", formula: "playerCore",
              atkPctByRank: [2.2, 2.6],
              // "double critical chance": a one-shot multiplier
              // consumed by critMultiplier/peekPlayerCritChance
              // (combat.js) -- flat at both ranks, per the doc (only
              // the Attack% scales by rank).
              critChanceMultiplierByRank: [2, 2],
              flavorLine: (state, creature) => [`You draw a breath, go utterly still, and loose a shot that cannot miss at ${withThe(creature.name, false)}.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
      ],
    }),
    makeTree({
      id: "skirmisher",
      name: "Skirmisher",
      classId: "scout",
      kind: "visible",
      nodes: [
        // Light Step: bare passive, same convention as Bow Training --
        // see modifiers.js's own tree:skirmisher:light_step_agi/spd
        // entries (gated on isWieldingLightWeapon && isWearingLightArmor).
        makeNode({ id: "light_step", name: "Light Step", tier: 1, maxRank: 3 }),
        makeNode({
          id: "feint", name: "Feint", tier: 1, maxRank: 2,
          ability: {
            cooldown: 2,
            // "Give up this turn's attack; your next strike deals
            // +60%/75%. The enemy still counters this turn" -- the SAME
            // pendingNextAttackBuff slot Red Tithe already consumes,
            // minus the Health cost (see useTreeUtilityAbility's own
            // nextAttackBuff block, combat.js). Dispatched through the
            // normal turn-consuming useTreeUtilityAbility path, so the
            // enemy's own retaliation fires exactly as the doc says,
            // with no separate flag needed for that half.
            nextAttackBuff: { pctByRank: [0.6, 0.75] },
          },
        }),
        makeNode({
          id: "decoy", name: "Decoy", tier: 2, maxRank: 2, prereq: "feint",
          ability: {
            // "Rank 2: 2-round cooldown" -- the first node whose own
            // cooldown varies by rank; see resolver.js's own
            // cooldownByRank support.
            cooldownByRank: [3, 2],
            action: {
              name: "Decoy", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore", damageType: "inherit",
              atkPctByRank: [1.0, 1.0],
              // "Your target wastes its attack on a decoy while you
              // attack normally" -- a new, generic, declared field on
              // usePlayerAction (resolver.js) that passes the targeted
              // enemy's own index as resolveRemainingInitiativeActions'
              // excludeIndex. This absorbed the old universal Decoy
              // tactic's own equivalent mechanism (the Knowledge-gated
              // tactics system was removed entirely, Tier 1 item 1, 24
              // Dec) -- this tree node's own ranks/cooldowns are per
              // the doc, not inherited from what it replaced.
              excludesTargetFromRetaliation: true,
              missLine: (state, creature) => [`Your decoy doesn't hold ${withThe(creature.name, false)}'s attention -- the attack still goes wide.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You plant a decoy and strike at ${withThe(creature.name, false)} while its attention is elsewhere.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        // Sidestep: bare passive -- see modifiers.js's own
        // tree:skirmisher:sidestep_dodge entry (stat.dodgeChance,
        // gated on isWearingLightArmor).
        makeNode({ id: "sidestep", name: "Sidestep", tier: 2, maxRank: 3 }),
        // Countercut: bare passive -- the mechanic (compose with the
        // Riposte gear effect, whichever is stronger wins) lives in
        // maybeRiposte itself (combat.js), not a modifiers.js entry,
        // since it's a cross-cutting choice between two whole
        // resolution paths, not a value contributed to one hook.
        makeNode({ id: "countercut", name: "Countercut", tier: 3, maxRank: 3, prereq: "sidestep" }),
        // Unseen Opening: bare passive, maxRank 1 -- see
        // modifiers.js's own tree:skirmisher:unseen_opening entry
        // (rollToHit.attacker, holders:["enemy"], reading the
        // player's own state off a widened ctx).
        makeNode({ id: "unseen_opening", name: "Unseen Opening", tier: 3, maxRank: 1, prereq: "countercut" }),
        makeNode({
          id: "blade_dance", name: "Blade Dance", tier: 3, maxRank: 2, prereq: "decoy",
          ability: {
            cooldown: 4,
            action: {
              name: "Blade Dance", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore",
              atkPctByRank: [0.6, 0.7],
              // "Three hits at 60%/70%" -- the primary hit above, plus
              // two more at the same rank-indexed %, same extraHits
              // shape Onslaught's Twin Strike already uses.
              extraHits: [{ atkPctByRank: [0.6, 0.7] }, { atkPctByRank: [0.6, 0.7] }],
              // "+10% Sidestep chance until your next turn" -- the
              // SAME generic selfDebuffOnCast field Breaker's Heavy
              // Swing uses (resolver.js), just a positive amount into
              // playerBuffs.dodgeChanceBuff (read by
              // tree:skirmisher:dodge_chance_buff) instead of a penalty.
              selfDebuffOnCast: { key: "dodgeChanceBuff", amountByRank: [0.10, 0.10], turns: 1 },
              missLine: (state, creature) => [`Your blade dance falters -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You weave into a blade dance, striking at ${withThe(creature.name, false)} again and again.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "untouchable", name: "Untouchable", tier: 4, maxRank: 2, prereq: "blade_dance",
          ability: {
            cooldown: 6,
            // "For 2/3 rounds: +40% dodge chance; every dodge triggers
            // Countercut at full damage" -- turnsByRank (a new,
            // optional field on selfTimedField, combat.js) for the
            // duration, dodgeChanceBuffPctByRank (flat at both ranks,
            // per the doc -- only the duration scales) for the dodge
            // bonus; the Countercut-at-full-damage half is read
            // directly off untouchableTurnsLeft by maybeRiposte itself.
            selfTimedField: {
              field: "untouchableTurnsLeft", turnsByRank: [2, 3],
              message: (turns) => `You become Untouchable -- for ${turns} round(s), you're far harder to hit, and every dodge answers with Countercut at full force.`,
            },
            dodgeChanceBuffPctByRank: [0.4, 0.4],
          },
        }),
      ],
    }),
    makeTree({
      id: "lancer",
      name: "Lancer",
      classId: "scout",
      kind: "visible",
      nodes: [
        // Balanced Grip: bare passive -- see modifiers.js's own
        // tree:lancer:balanced_grip entry (isWieldingTwoHanded gate).
        makeNode({ id: "balanced_grip", name: "Balanced Grip", tier: 1, maxRank: 3 }),
        makeNode({
          id: "lunge", name: "Lunge", tier: 1, maxRank: 2,
          ability: {
            cooldown: 2,
            action: {
              name: "Lunge", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore", damageType: "inherit",
              atkPctByRank: [1.3, 1.5],
              // "ignores back-row cover" -- a new, optional action field
              // read by rollPlayerDamageCoreForPipeline (pipeline.js),
              // forcing this hit's own coverMit to 0 regardless of the
              // target's real position. The OUTGOING-side bypass, not
              // to be confused with Long Reach's own INCOMING-side
              // bypass (the Lancer's own back-row melee penalty) below.
              ignoresCover: true,
              missLine: (state, creature) => [`Your lunge goes wide -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You close the distance in a single lunging stride and drive your spear at ${withThe(creature.name, false)}.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "disarm", name: "Disarm", tier: 2, maxRank: 2, prereq: "lunge",
          ability: {
            cooldown: 4,
            action: {
              name: "Disarm", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore", damageType: "inherit",
              atkPctByRank: [0.7, 0.7],
              // "the target loses 20%/30% Attack for 2 rounds. Refreshes,
              // never stacks, never permanent" -- lancer_disarm_r1/r2
              // (js/data/enemyabilities.js), the atkPct sibling of
              // Breaker's own sunder_armor_r1/r2, picked by rank via
              // statusIdByRank (same mechanism Pinning Shot already
              // uses). This absorbed the old universal Disarm tactic's
              // role (the Knowledge-gated tactics system was removed
              // entirely, Tier 1 item 1, 24 Dec) -- this node's own
              // ranks/cooldown are per the doc, not inherited from what
              // it replaced.
              onHitChanceEffect: { chance: 1, hookName: "inflictStatusOnHit", statusIdByRank: ["lancer_disarm_r1", "lancer_disarm_r2"] },
              missLine: (state, creature) => [`Your disarming strike goes wide -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You jab at ${withThe(creature.name, false)}'s grip, trying to wrench its weapon loose.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        // Keep Away: bare passive -- see modifiers.js's own
        // tree:lancer:keep_away entry (rollToHit.attacker, holders:["enemy"]).
        makeNode({ id: "keep_away", name: "Keep Away", tier: 2, maxRank: 3, prereq: "balanced_grip" }),
        makeNode({
          id: "sweep", name: "Sweep", tier: 3, maxRank: 2, prereq: "disarm",
          ability: {
            cooldown: 4,
            action: {
              name: "Sweep", actorKinds: ["player"], actionType: "attack", targeting: "packSplash",
              toHit: "roll", formula: "playerCore", damageType: "inherit",
              // "Hits every FRONT-ROW enemy" -- splashFrontRowOnly (a
              // new, optional field on the SAME packSplash targeting
              // Volley/Pyre of Valor already use) restricts the splash
              // set to F-column positions; unlike those two, this is
              // unconditional (no splashConditionBelowHealthPct).
              atkPctByRank: [0.8, 1.0],
              splashAtkPctByRank: [0.8, 1.0],
              splashFrontRowOnly: true,
              // "applies Off Balance" -- the real, pre-existing status
              // (js/data/enemyabilities.js), not rank-scaled by the doc
              // (only the Attack% scales), so a flat chance:1 with no
              // turnsByRank override (the status's own default turns:2).
              onHitChanceEffect: { chance: 1, hookName: "inflictStatusOnHit", statusId: "off_balance" },
              missLine: (state, creature) => [`Your sweeping strike goes wide -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You sweep your spear low in a wide arc across the enemy line.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        // Set the Spear: bare passive -- the mechanic (a counter-hit
        // fired from resolveEnemyAttackOnPlayer, pipeline.js, before an
        // enemy's own chargeOrPounce-tagged attack rolls) lives there,
        // not a modifiers.js entry, since it's a cross-cutting
        // short-circuit on a whole resolution path, not a value
        // contributed to one hook -- same reasoning Countercut's own
        // maybeRiposte composition uses.
        makeNode({ id: "set_the_spear", name: "Set the Spear", tier: 3, maxRank: 3, prereq: "keep_away" }),
        // Long Reach: bare passive, maxRank 1 -- see formation.js's own
        // backRowMeleeOutgoingMultiplier (isWieldingWeaponCategory(state,
        // "polearm") gate, the doc's own "reach weapon" category,
        // distinct from Balanced Grip's broader isWieldingTwoHanded).
        makeNode({ id: "long_reach", name: "Long Reach", tier: 3, maxRank: 1, prereq: "sweep" }),
        makeNode({
          id: "impaler", name: "Impaler", tier: 4, maxRank: 2, prereq: "long_reach",
          ability: {
            cooldown: 6,
            action: {
              name: "Impaler", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", damageType: "piercing", formula: "playerCore",
              atkPctByRank: [2.0, 2.4],
              // "pierces to the enemy behind it for 50%" -- a flat 50%
              // (not rank-scaled per the doc; only the primary's own
              // Attack% scales), reusing the SAME splashAtkPctByRank
              // field and resolver.js's existing generic
              // targets.length>1 tail (resolvePlayerSplashTargets) --
              // piercesToColumnBehind (chooseTargets, pipeline.js) adds
              // the real second target only when one exists directly
              // behind the primary (same column, back row).
              piercesToColumnBehind: true,
              splashAtkPctByRank: [0.5, 0.5],
              // "Pins the target" -- the real pinned status, same one
              // Pinning Shot already uses, no turnsByRank override (its
              // own default turns:2) since the doc gives no rank-scaled
              // duration for this clause.
              onHitChanceEffect: { chance: 1, hookName: "inflictStatusOnHit", statusId: "pinned" },
              missLine: (state, creature) => [`Your impaling thrust goes wide -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You drive your spear forward with your whole weight behind it, aiming to run ${withThe(creature.name, false)} through.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
      ],
    }),
    // The Predator's Way (23 Dec): Scout's secret 4th and final tree --
    // same kind:"secret"/unlock:{type:"discovery"} convention as
    // Kar'Mhal's Rite (see that tree's own header comment above; no new
    // engine code needed for secrecy itself). Discovery itself ("Narrative
    // to author" per the doc) is not yet written anywhere -- flagged to
    // Tyler rather than guessed at, same as Kar'Mhal's Rite's own.
    makeTree({
      id: "predators_way",
      name: "The Predator's Way",
      classId: "scout",
      kind: "secret",
      unlock: { type: "discovery" },
      nodes: [
        // Thaun's Shadow: bare passive marker -- the actual effect
        // (apply Intimidated to every enemy at fight start) lives in
        // maybeApplyThaunsShadowAtFightStart (combat.js), called from
        // startCombat right after ambushState reaches its final value,
        // same hook-point shape as Tripwire's own
        // maybeSetTripwireAtFightStart. Not a modifiers.js entry since
        // it's a one-shot fight-start action, not a value contributed
        // to a hook.
        makeNode({ id: "thauns_shadow", name: "Thaun's Shadow", tier: 1, maxRank: 3 }),
        makeNode({
          id: "thoren", name: "Thoren", tier: 1, maxRank: 2,
          ability: {
            cooldown: 2,
            action: {
              name: "Thoren", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", damageType: "slashing", formula: "playerCore",
              atkPctByRank: [1.1, 1.3],
              // "a Bleed that also Slows" -- inflictStatusOnHit's new
              // extraStatusId field (js/data/actions.js, added for this
              // node): the Bleed is the primary (statusId, its own
              // default turns/stacking from STATUS_EFFECTS), the Slow
              // rides alongside it unconditionally, same chance: 1.
              onHitChanceEffect: { chance: 1, hookName: "inflictStatusOnHit", statusId: "bleed", extraStatusId: "slowed" },
              missLine: (state, creature) => [`Your strike goes wide -- ${withThe(creature.name, false)} slips free.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You open ${withThe(creature.name, false)} with a vicious cut, the wound already slowing its step.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        // Wraelu: bare passive marker -- modifiers.js's own
        // tree:predators_way:wraelu entry (onKill hook) heals
        // 5/8/10% of max Health on any kill.
        makeNode({ id: "wraelu", name: "Wraelu", tier: 2, maxRank: 3, prereq: "thoren" }),
        // Aunel: bare passive marker -- modifiers.js's own
        // tree:predators_way:aunel entry (onKill hook) sets the SAME
        // pendingNextAttackBuff slot Red Tithe/Feint already consume
        // (combat.js/pipeline.js, so "ends when the buffed attack
        // lands" is free), plus combat.player.concealed = true (Tier 2
        // item 2's own named future consumer). "Can't be countered" is
        // pendingNextAttackBuff.cannotBeCountered, checked in both
        // riposteCounterOnPlayer and arenaRiposteCounterOnPlayer
        // (combat.js) -- this engine's only two counter-on-player
        // mechanisms.
        makeNode({ id: "aunel", name: "Aunel", tier: 2, maxRank: 2, prereq: "thauns_shadow" }),
        // Kaeven Breaker: bare passive marker -- modifiers.js's own
        // tree:predators_way:kaeven_breaker entry (onKill hook) Fears
        // every OTHER living enemy for 1/2 rounds via applyEnemyStatus
        // (which refreshes rather than stacks Fear automatically, same
        // as any other non-stackable status).
        makeNode({ id: "kaeven_breaker", name: "Kaeven Breaker", tier: 3, maxRank: 2, prereq: "aunel" }),
        // Stalker's Patience: bare passive marker -- modifiers.js's own
        // tree:predators_way:stalkers_patience entry, a standalone
        // calculateDamage.outgoing read of the real ambushState === "party"
        // field (set by determineAmbushState, ambush.js) plus
        // !turnTaken (the same "first action this fight" signal the
        // legacy ambush tactic's own reference-policy row already
        // uses). ambush.detectChance is always 0 today (engine/ambush.js),
        // so "party" is correctly unreachable except via
        // setForcedAmbushState -- dormant, not broken, same as every
        // other not-yet-wired dependency this engagement has hit.
        makeNode({ id: "stalkers_patience", name: "Stalker's Patience", tier: 3, maxRank: 3, prereq: "wraelu" }),
        // Scent of Blood: bare passive marker -- modifiers.js's own
        // tree:predators_way:scent_of_blood entry, a standalone
        // calculateDamage.outgoing read of the live target's own
        // hp/maxHp ratio (activeEnemySlot(ctx.state.combat)).
        makeNode({ id: "scent_of_blood", name: "Scent of Blood", tier: 3, maxRank: 1, prereq: "wraelu" }),
        makeNode({
          id: "rau_mael", name: "Rau-Mael", tier: 4, maxRank: 2, prereq: "kaeven_breaker",
          ability: {
            cooldown: 6,
            action: {
              name: "Rau-Mael", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", damageType: "piercing", formula: "playerCore",
              // Flat 250% Attack -- only the execute THRESHOLD scales
              // by rank (executeFallback.thresholdPctByRank below), per
              // the doc's own wording ("takes 250% Attack instead",
              // no rank split given for the fallback itself).
              atkPctByRank: [2.5, 2.5],
              // Engine Build List Tier 2 item 13's resolveExecute
              // (combat.js), read as the LAST step of
              // rollPlayerDamageCoreForPipeline (pipeline.js), after
              // every other reduction that function applies -- see
              // that check's own comment for why it has to run last.
              // isImmuneToExecute (boss/world_boss) is resolveExecute's
              // own exempt case; this action declares no other
              // multiplier field, so nothing downstream can shrink a
              // real execute's forced damage back below the target's hp.
              executeFallback: { thresholdPctByRank: [0.25, 0.30] },
              missLine: (state, creature) => [`Your killing stroke misses its mark -- ${withThe(creature.name, false)} is still standing.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You drive for the kill with everything you have.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
      ],
    }),
    // Hunt Master (24 Dec, advanced): Scout's "turns the fight into a
    // hunt" tree -- Marksman/Lancer advanced, same unlock shape
    // Berserker/Juggernaut (Warrior's own advanced trees) already
    // established (setAdvancedStoryFlag/isAdvancedTreeUnlocked,
    // tree.unlock.baseTrees, tierGates: {3:7, 4:8}).
    //
    // Hunter's Mark's own persistent target identity (huntersMarkTargetIndex,
    // combat.js) is stored as an INDEX into combat.enemies, not a
    // creature object reference -- combat.enemies is a stable,
    // fixed-size array for the whole fight (dead enemies stay in place
    // with alive:false, confirmed by reading aliveEnemies' own filter),
    // the same identity-survives-target-switching shape
    // reflectDamageToAttacker's own enemyIndex param already relies on
    // (combat.js). Every later Hunt Master node that reads "is the
    // active enemy the Marked one" just compares
    // combat.activeIndex === combat.player.huntersMarkTargetIndex --
    // no cleanup needed if the marked enemy dies, since a dead slot
    // can never become active again.
    //
    // Doc ambiguity flagged, not guessed silently: Hunter's Mark/Kill
    // Zone/Relentless Tracking all read "+10%/+15%/-5% Accuracy or
    // Defense" with a literal percent sign, but this engine's own
    // existing rollToHit.attacker entries (Duelist's Measure, Calculated
    // Aim, Measured Aim, this file's own siblings, modifiers.js) use
    // FLAT Accuracy-stat points (value: 8/10), not direct hit-chance
    // percentage points -- hitChance's own header is explicit that each
    // Accuracy point shifts hit chance by a fixed 3%, so "+10%
    // Accuracy" and "+10 Accuracy" read identically through that lens
    // and there's no existing "+X% Accuracy" (direct hit-chance-pp)
    // convention anywhere to match instead. Read as "+10 flat Accuracy"
    // for Hunter's Mark, matching the existing convention exactly;
    // Relentless Tracking/Kill Zone's own "%" wording is unambiguous
    // (Defense/damage really are percentage multipliers elsewhere), so
    // only Hunter's Mark's Accuracy half needed this call. Flagged to
    // Tyler in this tree's own commit message rather than silently
    // picked.
    makeTree({
      id: "hunt_master",
      name: "Hunt Master",
      classId: "scout",
      kind: "advanced",
      unlock: { type: "advanced", storyFlag: "hunt_master_awakening", baseTrees: ["marksman", "lancer"], basePoints: 8 },
      // Berserker/Juggernaut's own {3:7, 4:8} override leaves tier 2 at
      // the shared default of 3, because their own root nodes total
      // exactly 3 points (a maxRank-2 node plus a maxRank-1 node), AND
      // because EACH of their forks independently sums to the tier-3/4
      // gates on its own nodes alone (JUGGERNAUT-IRONCLAD-PATH-SUMS-TO-10,
      // warrior_juggernaut_ledger.js) -- a player who only ever has
      // crossTreePrereq points in ONE base tree can still clear every
      // gate of the fork that unlocks.
      // Hunt Master's own two Root nodes (Hunter's Mark, Pack Instinct)
      // are BOTH maxRank 1 per the doc, only 2 points total, so tier 2
      // needs its own override too. Tier 3/4 are ALSO lower than
      // Berserker/Juggernaut's (5/7, not 7/8): Trapper's own path is
      // Root(2) + Snare Shot(1) + Kill Zone(2) = 5 before Relentless
      // Tracking (tier 3), + Relentless Tracking(2) = 7 before Apex
      // Hunter (tier 4); Pack Leader's own path is Root(2) +
      // Pre-Planned Strike(2) + Alpha's Resolve(1) = 5 before Seize the
      // Opening (tier 3), + Seize the Opening(2) = 7 before Run Them
      // Down (tier 4) -- the same symmetric 2/5/7 for both forks, each
      // reachable without any point in the OTHER fork.
      tierGates: { 2: 2, 3: 5, 4: 7 },
      nodes: [
        // Hunter's Mark: bare active marker, ability.huntersMark below
        // drives the actual cast (combat.js's applyTreeUtilityAbilityEffect,
        // same generic node.ability-field dispatch every utility active
        // in this engine already uses) -- "1 charge regenerating every
        // 3 rounds" is, with only ONE charge ever in play, exactly a
        // flat 3-round cooldown; no new "charge pool" primitive needed.
        makeNode({
          id: "hunters_mark", name: "Hunter's Mark", tier: 1, maxRank: 1,
          ability: { cooldown: 3, huntersMark: true },
        }),
        // Pack Instinct: bare passive marker -- modifiers.js's own
        // tree:scout:pack_instinct entry (calculateDamage.outgoing),
        // gated on aliveAllies(ctx.state).length > 0. Seize the
        // Opening (below) extends its effective magnitude permanently
        // via combat.player.packInstinctBonusPct, read by that same
        // entry, rather than a second competing modifier.
        makeNode({ id: "pack_instinct", name: "Pack Instinct", tier: 1, maxRank: 1 }),
        // ---- Trapper (8 points in Marksman) ----
        makeNode({
          id: "snare_shot", name: "Snare Shot", tier: 2, maxRank: 1, prereq: "hunters_mark",
          crossTreePrereq: { treeId: "marksman", points: 8 },
          ability: {
            cooldown: 4,
            action: {
              name: "Snare Shot", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", damageType: "piercing", formula: "playerCore",
              atkPctByRank: [1.0],
              onHitChanceEffect: { chance: 1, hookName: "inflictStatusOnHit", statusId: "rooted", turnsByRank: [2] },
              missLine: (state, creature) => [`Your snare-shot kicks up dust -- ${withThe(creature.name, false)} was never where you aimed.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You put a weighted bolt down and under ${withThe(creature.name, false)}'s feet -- the line snaps taut, and it's Rooted.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "kill_zone", name: "Kill Zone", tier: 2, maxRank: 2, prereq: "snare_shot",
          crossTreePrereq: { treeId: "marksman", points: 8 },
          modifiers: [{
            hook: "calculateDamage.outgoing", order: 55, bucket: "conditional",
            // Bug fix (2 Jan 2027), Bug 42: same ctx.state-delta gap as
            // Pack Instinct's own entry (modifiers.js) -- calculateOutgoingMultiplier's
            // dispatch already does `factor = 1 + v` for a "conditional"
            // bucket entry, so this needs to return the bare 0.15/0.25
            // delta, not the full 1.15/1.25 ratio (which doubled to
            // 2.15/2.25 once the dispatcher's own `1 +` landed on top).
            value: (ctx) => [0.15, 0.25][Math.min(ctx.holder.learnedNodes.kill_zone, 2) - 1],
            when: (ctx) => {
              const slot = ctx.state.combat && activeEnemySlot(ctx.state.combat);
              return !!slot && (enemyHasStatus(slot, "rooted") || enemyHasStatus(slot, "stagger") || enemyHasStatus(slot, "slowed"));
            },
            notes: "Kill Zone: +15%/25% damage vs a Rooted, Staggered, or Slowed target, by rank. Playtest watch item (doc's own wording): compounds with every other Scout Rooted/Staggered/Slowed synergy against the same conditional bucket -- flagged, not pre-nerfed, same bucket Deepfire Alchemy/other conditional-damage entries already share without a cross-tree cap.",
          }],
        }),
        makeNode({
          id: "relentless_tracking", name: "Relentless Tracking", tier: 3, maxRank: 2, prereq: "kill_zone",
          crossTreePrereq: { treeId: "marksman", points: 8 },
        }),
        makeNode({
          id: "apex_predator", name: "Apex Hunter", tier: 4, maxRank: 2, prereq: "relentless_tracking",
          crossTreePrereq: { treeId: "marksman", points: 8 },
        }),
        // ---- Pack Leader (8 points in Lancer) ----
        makeNode({
          id: "coordinated_strike", name: "Pre-Planned Strike", tier: 2, maxRank: 2, prereq: "pack_instinct",
          crossTreePrereq: { treeId: "lancer", points: 8 },
          ability: { cooldown: 4, coordinatedStrike: { pctByRank: [0.50, 0.75] } },
        }),
        makeNode({ id: "alphas_resolve", name: "Alpha's Resolve", tier: 2, maxRank: 1, prereq: "coordinated_strike", crossTreePrereq: { treeId: "lancer", points: 8 } }),
        makeNode({ id: "press_the_advantage", name: "Seize the Opening", tier: 3, maxRank: 2, prereq: "alphas_resolve", crossTreePrereq: { treeId: "lancer", points: 8 } }),
        makeNode({
          id: "run_them_down", name: "Run Them Down", tier: 4, maxRank: 1, prereq: "press_the_advantage",
          crossTreePrereq: { treeId: "lancer", points: 8 },
          ability: { cooldown: 6, runThemDown: { turns: 3 } },
        }),
      ],
    }),
    // Nightblade (24 Dec, advanced): Scout's "turns Concealed into a
    // weapon" tree -- Skirmisher/Predator's Way advanced, same unlock
    // shape Berserker/Juggernaut/Hunt Master already established
    // (setAdvancedStoryFlag/isAdvancedTreeUnlocked, tree.unlock.baseTrees,
    // tierGates: {3:7, 4:8}).
    //
    // Concealed state (Tier 2 item 2) had exactly ONE live entry point
    // before this tree -- Predator's Way's Aunel, a reactive on-kill
    // proc -- and no engine rule ever broke it on attack (Aunel's own
    // pendingNextAttackBuff-consumption self-clears; Slipstream's Gone
    // in the Mist deliberately holds it through an attack). Shadow
    // Step/Vanishing Act are the first PROACTIVE entries (a new,
    // generic ability.entersConcealed field, applyTreeUtilityAbilityEffect,
    // combat.js); Opening Act/Twice the Knife are the first things that
    // actually read "attacking while Concealed" as a damage bonus
    // (pendingOpeningActBonusPct/pendingTwiceTheKnifeFollowup, stashed
    // and consumed by two new small helpers both of
    // rollPlayerDamageCoreForPipeline's branches call, pipeline.js) --
    // which means THIS tree is also the one that has to decide whether
    // attacking breaks Concealment at all, since nothing needed that
    // rule to exist before. maybeBreakNightbladeConcealmentOnAttack
    // (pipeline.js) is that new generic rule, exempting
    // goneInTheMistTurnsLeft/masterOfShadowsTurnsLeft the same way Gone
    // in the Mist's own doc text already asked for.
    //
    // Master of Shadows reuses selfTimedField/alsoSetsTrueField
    // (Gone in the Mist's own precedent) verbatim -- "every attack
    // treated as Concealment" and "cannot break" both fall out for
    // free, with zero new dispatch code, the exact same way Gone in
    // the Mist's own header already argued for its own window.
    //
    // Creeping Dread is a real stacking enemy-side status
    // (creeping_dread/creeping_dread_2, enemyabilities.js -- two ids
    // rather than one, since applyEnemyStatus's own stacking reads a
    // FIXED per-stack debuff off the static table, not a rank passed
    // at application time; rank picks which id beginTurn applies, never
    // both on the same character) rather than a bespoke counter, so it
    // rides applyEnemyStatus's existing refresh-vs-stack handling for
    // free. Shrouded Execution adds a flat threshold bonus directly at
    // pipeline.js's own executeFallback call site (no bucket hook wraps
    // that local variable today); Grim Harvest is a real onKill
    // registry hook (modifiers.js) refunding both of this tree's own
    // cooldowns.
    //
    // Two doc ambiguities flagged, not guessed silently:
    // 1. "Attacks against a Staggered OR EXPOSED enemy ignore X%
    //    Defense" (Exploit the Gap) -- Stagger is a real, well-precedented
    //    status (enemyHasStatus(slot, "stagger"), reused directly
    //    below). "Exposed" has no definition ANYWHERE in this engine --
    //    not a status in enemyabilities.js's STATUS_EFFECTS table, not
    //    an enemy ability name, nothing. Built against Stagger only;
    //    the Exposed half is commented out at its own registry entry
    //    below rather than invented wholesale. Tyler needs to say what
    //    creates Exposed (a new status? an existing enemy state under a
    //    different name?) before it can be wired.
    // 2. "Your next attack after breaking Concealment always deals a
    //    second, smaller hit (50% damage)" (Twice the Knife) --
    //    approximated as a flat +50% multiplier on that one hit (same
    //    TOTAL damage as a genuinely separate 100%+50% two-roll
    //    sequence) rather than an actual second hit/accuracy roll,
    //    since no existing primitive rolls "one more hit" for an
    //    arbitrary player action (only for an action that already
    //    declares targeting: "randomBolts", e.g. Butcher's Gamble) and
    //    building one bespoke for a single capstone wasn't a good use
    //    of this tree's own time budget. Flagged for Tyler to confirm
    //    the approximation is acceptable, or ask for a true second roll.
    // 3. Silent Reload ("Reloading no longer costs a turn") -- this
    //    engine has no reload/ammo mechanic anywhere (a repo-wide
    //    case-insensitive search for "reload" turns up nothing in any
    //    combat/parser/action file). Registered as a bare passive
    //    marker, inert until a reload mechanic exists, same
    //    "wired so a future source is actually reachable" convention
    //    isConcealed's own header used for Concealed state itself
    //    before Aunel existed.
    makeTree({
      id: "nightblade",
      name: "Nightblade",
      classId: "scout",
      kind: "advanced",
      unlock: { type: "advanced", storyFlag: "nightblade_awakening", baseTrees: ["skirmisher", "predators_way"], basePoints: 8 },
      // tier 2's gate is lowered to 2 (shared default is 3): unlike
      // Berserker/Juggernaut, whose own root offers exactly 3 points
      // (e.g. Iron Hide rank 2 + Immovable rank 1), Nightblade's root
      // is two genuinely rank-1 actives per the doc (Shadow Step,
      // Silent Reload) -- only 2 points to spend before branching, so
      // the tier 2 gate has to match that instead of inflating either
      // root node's own rank just to hit the shared default.
      tierGates: { 2: 2, 3: 7, 4: 8 },
      nodes: [
        // Bug fix (2 Jan 2027), Bug 50, per Tyler: Exploit the Gap's own
        // precondition (a Staggered enemy) was unreachable through any
        // Scout ability -- only a Warrior's Shield Slam/Skullsplitter
        // ever applied Stagger. Tyler's call: entering Concealment
        // through Shadow Step or Vanishing Act also queues a Stagger
        // for whatever the next hit made from that Concealment lands
        // on (alsoQueuesStaggerOnNextHit, applyTreeUtilityAbilityEffect,
        // combat.js -- sets pendingConcealedStagger, consumed by
        // rollPlayerDamageCoreForPipeline, pipeline.js, on the same hit
        // maybeBreakNightbladeConcealmentOnAttack would break
        // Concealment for). Flat 2-round Stagger, matching Shield
        // Slam/Skullsplitter rank 1's own duration -- neither node has
        // an existing rank axis that maps onto a stagger-duration
        // scale (Vanishing Act's own ranks scale its ENTRY chance, not
        // anything about the hit that follows).
        makeNode({ id: "shadow_step", name: "Shadow Step", tier: 1, maxRank: 1, ability: { cooldown: 3, entersConcealed: true, alsoQueuesStaggerOnNextHit: true } }),
        // Silent Reload: see this tree's own header, ambiguity 3 -- bare
        // marker, no reload mechanic exists in this engine to hook.
        makeNode({ id: "silent_reload", name: "Silent Reload", tier: 1, maxRank: 1 }),
        // Opening Act: bare passive marker -- the +30/45% first-attack-
        // from-Concealed bonus is stashed/consumed generically by
        // maybeStashNightbladeOpeningActBonus/applyNightbladeConcealedAttackBonuses
        // (pipeline.js), not a registry modifier (it's a one-shot per-
        // fight event, the same pendingNextAttackBuff-style shape Red
        // Tithe/Feint/Overreach already use, just its own independent
        // field so it can stack with one of those on the same hit
        // rather than overwrite it).
        makeNode({
          id: "opening_act", name: "Opening Act", tier: 2, maxRank: 2, prereq: "shadow_step",
          crossTreePrereq: { treeId: "skirmisher", points: 8 },
        }),
        makeNode({
          id: "vanishing_act", name: "Vanishing Act", tier: 2, maxRank: 2, prereq: "shadow_step",
          crossTreePrereq: { treeId: "skirmisher", points: 8 },
          ability: { cooldown: 5, entersConcealed: { chancePctByRank: [0.5, 0.75] }, alsoQueuesStaggerOnNextHit: true },
        }),
        // Exploit the Gap: see this tree's own header, ambiguity 1 --
        // same inline node.modifiers convention Weight of Iron (Bulwark)
        // already established for "a bonus against a Staggered enemy,"
        // just on the defenseIgnore bucket instead of outgoing. Built
        // against the real Stagger status only.
        makeNode({
          id: "exploit_the_gap", name: "Exploit the Gap", tier: 3, maxRank: 2, prereq: "opening_act",
          modifiers: [{
            hook: "calculateDamage.defenseIgnore", order: 25, bucket: "defenseIgnore",
            value: (ctx) => {
              const rank = ctx.holder.learnedNodes.exploit_the_gap || 0;
              return [0, 0.20, 0.35][Math.min(rank, 2)];
            },
            when: (ctx) => {
              const slot = enemySlotForCreature(ctx.holder, ctx.creature);
              return !!slot && enemyHasStatus(slot, "stagger");
            },
            holders: ["player"],
            notes: "Exploit the Gap: attacks against a Staggered enemy ignore 20/35% Defense. The doc's own 'or Exposed' half is NOT built -- no status or engine concept named Exposed exists anywhere in this codebase; flagged to Tyler in this tree's own commit rather than inventing one.",
          }],
        }),
        // Twice the Knife: see this tree's own header, ambiguity 2 --
        // approximated as a flat +50% bonus, bare marker (the field
        // read is pendingTwiceTheKnifeFollowup, set generically by
        // maybeBreakNightbladeConcealmentOnAttack whenever Concealment
        // actually breaks and this node is learned, consumed by
        // applyNightbladeConcealedAttackBonuses -- both pipeline.js).
        makeNode({ id: "twice_the_knife", name: "Twice the Knife", tier: 4, maxRank: 1, prereq: "exploit_the_gap" }),
        // Creeping Dread: bare passive marker -- the real stacking
        // enemy-side status application lives in beginTurn (combat.js),
        // gated on learnedNodes.creeping_dread and combat.player.concealed.
        makeNode({
          id: "creeping_dread", name: "Creeping Dread", tier: 2, maxRank: 2, prereq: "shadow_step",
          crossTreePrereq: { treeId: "predators_way", points: 8 },
        }),
        // Shrouded Execution: bare passive marker -- the +5/10 point
        // execute-threshold bonus is read directly off learnedNodes at
        // pipeline.js's own executeFallback call site (Rau-Mael's), the
        // only live executeFallback action today; no modifier bucket
        // wraps that local threshold value.
        makeNode({
          id: "shrouded_execution", name: "Shrouded Execution", tier: 2, maxRank: 2, prereq: "shadow_step",
          crossTreePrereq: { treeId: "predators_way", points: 8 },
        }),
        // Grim Harvest: bare passive marker -- modifiers.js's own
        // tree:scout:grim_harvest entry (onKill hook) refunds both of
        // this tree's own cooldowns (shadow_step, vanishing_act) when
        // the kill lands while Concealed.
        makeNode({ id: "grim_harvest", name: "Grim Harvest", tier: 3, maxRank: 1, prereq: "creeping_dread" }),
        makeNode({
          id: "master_of_shadows", name: "Master of Shadows", tier: 4, maxRank: 2, prereq: "grim_harvest",
          ability: {
            cooldown: 6,
            // Bug fix (2 Jan 2027), Bug 53: useTreeAbility's own generic
            // selfTimedField message dispatch (combat.js) reads
            // a.selfTimedField.message, not a sibling a.message -- this
            // was declared one level too shallow (a typo against Brace
            // for Impact/Rend the Veil's own selfTimedField.message
            // precedent, the only other two nodes that override the
            // generic fallback), so it was never found and every cast
            // fell through to that fallback's own hardcoded text, which
            // is Unending Onslaught's own flavor line ("every attack
            // strikes twice") -- true for Unending Onslaught (which
            // declares no message of its own at all) but meaningless
            // for Master of Shadows.
            selfTimedField: {
              field: "masterOfShadowsTurnsLeft", turnsByRank: [3, 3],
              message: (turns) => `Master of Shadows falls over you -- for ${turns} round(s), every strike comes from the dark, and the dark will not let you go.`,
            },
            alsoSetsTrueField: "concealed",
          },
        }),
      ],
    }),
  ],
  // Apothecary's Remedies (23 Dec): the first tree in the series that
  // heals rather than damages. Two brand-new generic engine primitives
  // this tree needed and no prior tree did: modifiers.js's heal.outgoing
  // hook (the caster-side mirror of the existing heal.incoming --
  // Steady Hands/Critical Care/Attendant's Instinct/Self-Reliant all
  // read it) and combat.js's healFriendly/cleanseFriendly ability
  // shapes (a tree active that targets a chosen friendly -- self or a
  // named ally via the parser's new "on <ally>" tail -- rather than an
  // enemy, the way every Warrior/Scout active until now has). Quick
  // Hands' cross-node free-action waiver (ability.waivesActionCostIfLearned)
  // and Lingering Salve's regen-over-time (playerBuffs/ally.buffs'
  // new healPctPerTurn key, ticked by tickPlayerBuffs/tickAllyBuffs) are
  // the other two. Everything else routes through those four primitives
  // plus the already-built exclusive-pair mechanism (Tier 2 item 12) --
  // no per-ability engine code.
  apothecary: [
    makeTree({
      id: "remedies",
      name: "Remedies",
      classId: "apothecary",
      kind: "visible",
      nodes: [
        makeNode({
          id: "mending_draught", name: "Mending Draught", tier: 1, maxRank: 3,
          ability: {
            cooldown: 2,
            healFriendly: { pctByRank: [0.15, 0.18, 0.22] },
            // Quick Hands (tier 3, below): once learned, the first cast
            // each fight costs no action -- the limit is tracked under
            // Quick Hands' OWN id (Tier 2 item 7's canUseFreeAction/
            // markFreeActionUsed), not Mending Draught's, since Mending
            // Draught itself has no once-per-fight cap of its own.
            waivesActionCostIfLearned: "quick_hands",
          },
        }),
        makeNode({
          id: "steady_hands", name: "Steady Hands", tier: 1, maxRank: 3,
          modifiers: [{
            hook: "heal.outgoing", order: 50, bucket: null, holders: ["player"],
            value: (ctx) => 1 + 0.05 * Math.min(ctx.holder.learnedNodes.steady_hands || 0, 3),
            notes: "Steady Hands: +5/10/15% to all healing you do, per rank.",
          }],
        }),
        makeNode({
          id: "field_triage", name: "Field Triage", tier: 2, maxRank: 2, prereq: "mending_draught",
          ability: {
            cooldown: 4,
            // Rank 1: cleanse only (healPctByRank[0] === 0, no heal
            // fires). Rank 2 also heals 10% -- same cleanseFriendly
            // shape, just a non-zero entry at that rank.
            cleanseFriendly: { healPctByRank: [0, 0.10] },
          },
        }),
        makeNode({ id: "lingering_salve", name: "Lingering Salve", tier: 2, maxRank: 3, prereq: "steady_hands" }),
        makeNode({
          id: "critical_care", name: "Critical Care", tier: 3, maxRank: 3, prereq: "lingering_salve",
          modifiers: [{
            hook: "heal.outgoing", order: 55, bucket: null, holders: ["player"],
            value: (ctx) => {
              const rank = Math.min(ctx.holder.learnedNodes.critical_care || 0, 3);
              if (rank < 1 || !(ctx.healTargetHpPct < 0.35)) return 1;
              return 1 + [0.15, 0.25, 0.35][rank - 1];
            },
            notes: "Critical Care: +15/25/35% healing (by rank) on a target below 35% Health.",
          }],
        }),
        makeNode({
          id: "attendants_instinct", name: "Attendant's Instinct", tier: 3, maxRank: 1, prereq: "field_triage", exclusiveWith: ["self_reliant"],
          modifiers: [{
            hook: "heal.outgoing", order: 60, bucket: null, holders: ["player"],
            value: (ctx) => ((ctx.holder.learnedNodes.attendants_instinct || 0) > 0 && !ctx.healTargetIsSelf) ? 1.20 : 1,
            notes: "Attendant's Instinct: +20% healing potency on others (never on yourself).",
          }],
        }),
        makeNode({
          id: "self_reliant", name: "Self-Reliant", tier: 3, maxRank: 1, prereq: "field_triage", exclusiveWith: ["attendants_instinct"],
          modifiers: [{
            hook: "heal.outgoing", order: 60, bucket: null, holders: ["player"],
            value: (ctx) => ((ctx.holder.learnedNodes.self_reliant || 0) > 0 && ctx.healTargetIsSelf) ? 1.20 : 1,
            notes: "Self-Reliant: +20% healing potency on yourself (never on others).",
          }],
        }),
        // Quick Hands: a passive with no modifiers array of its own --
        // its sole effect (Mending Draught's action-cost waiver) lives
        // entirely on Mending Draught's own ability.waivesActionCostIfLearned
        // field, read generically by useTreeUtilityAbility (combat.js).
        makeNode({ id: "quick_hands", name: "Quick Hands", tier: 3, maxRank: 1, prereq: "field_triage" }),
        makeNode({
          id: "panacea", name: "Panacea", tier: 4, maxRank: 2, prereq: "critical_care",
          ability: {
            cooldown: 6,
            healFriendly: { pctByRank: [0.20, 0.30], everyFriendly: true, cleanseEach: true },
          },
        }),
      ],
    }),
    // Apothecary's Tonics (23 Dec): the second visible tree, same class.
    // New generic primitives, none hardcoded to one ability: combat.js's
    // buffFriendly ability shape (the stat-buff sibling of Remedies' own
    // healFriendly -- self/named-ally/everyFriendly targeting, shared
    // with partyBuff for Elixir of the Unbroken's party-wide half);
    // modifiers.js's defPctBuff shared buff-key reader (the direct
    // sibling of Kar'Mhal's Rite's own atkPctBuff reader); Quickening
    // Draught's Agility/Speed buff needed NO new reader at all -- it
    // reuses the SAME "agi"/"spd" playerBuffs/ally.buffs keys the
    // legacy Fleet Step/Steady Grip abilities already write and
    // effectivePlayerAgility/effectiveAllyAgility/
    // effectivePlayerSpeedForInitiative already read directly,
    // bypassing the stat.agi/stat.spd modifier hook entirely (that
    // hook is never consulted for those two stats at all); a generic `tonic: true` tag any buffFriendly/
    // partyBuff entry can carry, read by Tempered Blood's own
    // hasTonicBuff scan (combat.js) rather than a fixed list of buff
    // keys, since atkPctBuff/defPctBuff are also written by non-tonic
    // sources (War-Chant/Kar'Mhal's Chosen); tonicTurnsBonus (combat.js),
    // Long Brew's own generic "add N rounds to every tonic-tagged buff"
    // reader, applied at cast time by buffFriendly/partyBuff whenever
    // cfg.tonic is set; combat.js's tempHealthFriendly shape (Bracing
    // Salve), the Temporary-Health sibling of healFriendly, reusing
    // Tier 2 item 5's grantTempHealthBuffer unchanged (one buffer per
    // friendly, the larger applies) plus an inert tonic-tagged marker
    // buff so Tempered Blood still recognizes it as "under a tonic"
    // even though temp Health itself isn't a buffs-bag entry; and
    // buffFriendly's own secondTargetIfNodeRank (Double Dose), a
    // generic cross-node extension in the same spirit as Quick Hands'
    // waivesActionCostIfLearned -- once a declared sibling node reaches
    // its own required rank, the single-target buff also lands on the
    // caster. Rousing Tonic/Fortify reused the SAME ids as the
    // Knowledge-gated APOTHECARY_ABILITIES entries of the same name
    // (tactics.js) when that legacy table still existed -- same
    // precedent as Skirmisher's Feint/Lancer's Disarm reusing a legacy
    // tactic's own id: the tree node won once learned
    // (findAnyClassTreeNode/learnedNodes, already generic), the legacy
    // Knowledge-gated version remained for anyone who hadn't learned
    // the tree node. That legacy table (and its own id overlap with
    // these two nodes) is gone now (24 Dec, second Knowledge-gated-
    // legacy removal pass) -- these ids are purely tree-node ids today,
    // no different from any other node's. No naming collisions (M8 only
    // tracks items/sets/professions/enemy abilities/other tree nodes)
    // and no doc ambiguities needing escalation.
    makeTree({
      id: "tonics",
      name: "Tonics",
      classId: "apothecary",
      kind: "visible",
      nodes: [
        makeNode({
          id: "rousing_tonic", name: "Rousing Tonic", tier: 1, maxRank: 2,
          ability: {
            cooldown: 3,
            buffFriendly: {
              buffKey: "atkPctBuff",
              amountByRank: [0.15, 0.20],
              turns: 3,
              tonic: true,
              // Double Dose (tier 3, below): once its OWN rank 1 is
              // learned, Rousing Tonic also lands on the caster even
              // when cast on a named ally -- tracked under Double
              // Dose's own id, not Rousing Tonic's, same cross-node
              // convention Quick Hands' waivesActionCostIfLearned set.
              secondTargetIfNodeRank: { node: "double_dose", minRank: 1 },
            },
          },
        }),
        // Long Brew: a passive with no modifiers array of its own --
        // its sole effect (every tonic-tagged buffFriendly/partyBuff's
        // own `turns` getting a bonus) lives entirely in combat.js's
        // tonicTurnsBonus, read generically wherever cfg.tonic is set.
        makeNode({ id: "long_brew", name: "Long Brew", tier: 1, maxRank: 2 }),
        makeNode({
          id: "fortify", name: "Fortify", tier: 2, maxRank: 2, prereq: "rousing_tonic",
          ability: {
            cooldown: 3,
            buffFriendly: {
              buffKey: "defPctBuff",
              amountByRank: [0.20, 0.30],
              turns: 3,
              tonic: true,
              // Double Dose's SECOND, later unlock -- its rank 2,
              // not rank 1 (Rousing Tonic needs only rank 1 above).
              secondTargetIfNodeRank: { node: "double_dose", minRank: 2 },
            },
          },
        }),
        makeNode({
          id: "bracing_salve", name: "Bracing Salve", tier: 2, maxRank: 3, prereq: "long_brew",
          ability: {
            cooldown: 4,
            tempHealthFriendly: { pctByRank: [0.12, 0.16, 0.20] },
          },
        }),
        // Tempered Blood: a passive with no ability of its own, and no
        // inline modifiers array either -- its reader needs the
        // PLAYER's own rank regardless of which holder (self or ally)
        // is taking the hit, so it's registered standalone in
        // modifiers.js (tree:tonics:tempered_blood) off ctx.state
        // rather than ctx.holder.learnedNodes, the same reason Bleed
        // Exploitation's own entry already reads ctx.state.
        makeNode({ id: "tempered_blood", name: "Tempered Blood", tier: 3, maxRank: 3, prereq: "bracing_salve" }),
        makeNode({
          id: "quickening_draught", name: "Quickening Draught", tier: 3, maxRank: 2, prereq: "fortify",
          ability: {
            cooldown: 4,
            buffFriendly: {
              // "agi"/"spd" are the SAME playerBuffs/ally.buffs keys
              // the legacy Fleet Step/Steady Grip Apothecary abilities
              // (removed 24 Dec, along with the rest of that legacy
              // kit) used to write, and that
              // effectivePlayerAgility/effectiveAllyAgility/
              // effectivePlayerSpeedForInitiative already read directly
              // -- no new engine primitive needed, unlike atkPctBuff/
              // defPctBuff (which DO need the stat.atk/stat.def hook).
              buffKey: "agi",
              amountByRank: [10, 15],
              turns: 3,
              tonic: true,
              // Cast on yourself only: a SECOND, separate flat buff
              // (Speed, not Agility) riding the same cast -- allies
              // have no Speed-based turn order in this engine (the
              // doc's own stated reason), so this never applies to
              // the ally-targeted half of a cast.
              selfOnlyExtra: { buffKey: "spd", amountByRank: [5, 8] },
            },
          },
        }),
        // Double Dose: a passive with no ability/modifiers of its own
        // -- its entire effect lives on Rousing Tonic's and Fortify's
        // own secondTargetIfNodeRank fields above, same bare-node
        // convention Quick Hands (Remedies) already established.
        makeNode({ id: "double_dose", name: "Double Dose", tier: 3, maxRank: 2, prereq: "fortify" }),
        makeNode({
          id: "elixir_of_the_unbroken", name: "Elixir of the Unbroken", tier: 4, maxRank: 2, prereq: "double_dose",
          ability: {
            cooldown: 6,
            partyBuff: {
              buffKey: "atkPctBuff",
              selfPctByRank: [0.15, 0.20],
              allyPctByRank: [0.15, 0.20],
              turns: 3,
              tonic: true,
              secondary: { buffKey: "defPctBuff", selfPctByRank: [0.20, 0.30], allyPctByRank: [0.20, 0.30] },
              message: (selfPct, allyPct, turns) => `Elixir of the Unbroken surges through the party -- everyone's Attack and Defense rise for ${turns} round(s).`,
            },
          },
        }),
      ],
    }),
    // Toxins (23 Dec). Flagged to Tyler and decided explicitly before
    // any of this tree's damage-dealing actives were written: the doc
    // has vials scale off Magic, but no tree active built so far could
    // reach the damage pipeline's Magic-scaling branch at all (it's
    // gated on state.flags.isMage, which Apothecary never sets) --
    // Tyler chose to add a generic engine primitive over scaling these
    // off Attack instead. Three new generic primitives landed for this
    // tree (all declared-field, all byte-identical for every existing
    // action that doesn't declare them):
    //  - action.forcesSpellBranch / action.magicPctByRank
    //    (pipeline.js's rollPlayerDamageCoreForPipeline, + its splash
    //    sibling action.splashMagicPctByRank, resolver.js) -- let a
    //    declared action take the Magic-scaling formula regardless of
    //    class, scaled by rank the same way atkPctByRank already is.
    //  - action.elementChoice (useTreeAbility, combat.js;
    //    matchTreeAbilityVerb's own rest-parsing, parser.js) -- "<name>
    //    as <element>" lets the player pick one of a declared
    //    vocabulary at cast time, read by Reagent Flask. A bare cast
    //    with no match falls back to the vocabulary's own default.
    //  - onHitChanceEffect's statusIdFromPendingElementChoice (reads
    //    the above), extraStatusIdMinRank (an extra status gated to a
    //    rank, for "rank 2 also applies X"), extraStatusTurnsByRank (a
    //    rank-scaled duration for that extra status) -- actions.js.
    // Binding Resin/Sleeping Draught/Tainted Cloud: the doc gives no
    // damage number at all for these three (pure control actions), but
    // this engine's own universal floor (every player hit deals at
    // least 1, Math.max(1, ...) in both pipeline branches, unconditional
    // for every action ever built in this series) means a literal zero
    // isn't achievable either way -- declared here as an explicit 0%
    // scaling (atkPctByRank/splashAtkPctByRank: [0, 0]), making that
    // universal 1-damage floor the entire, incidental damage output, a
    // flavor-only chip hit never meant to matter. Compound Toxicity's
    // "different status of yours" is read generically off
    // appliedBy === "player" (the enemy status system's own real
    // ownership field, enemystatus.js) -- any player-applied status on
    // the target counts, not a hardcoded Toxins-only list, matching the
    // doc's literal text. Drowsy -> Asleep (Sleeping Draught) and
    // Chilled -> Frozen both already escalate automatically via the
    // pre-existing escalatesAt/escalatesTo mechanism (enemystatus.js) --
    // no new code needed for that half of the doc at all.
    {
      id: "toxins",
      name: "Toxins",
      classId: "apothecary",
      kind: "visible",
      nodes: [
        makeNode({
          id: "venom_vial", name: "Venom Vial", tier: 1, maxRank: 2,
          ability: {
            cooldown: 2,
            action: {
              name: "Venom Vial", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore", forcesSpellBranch: true, damageType: "poison",
              magicPctByRank: [0.90, 1.10],
              onHitChanceEffect: { chance: 1, hookName: "inflictStatusOnHit", statusId: "venom" },
              missLine: (state, creature) => [`Your vial shatters wide -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You hurl a vial of caustic venom at ${withThe(creature.name, false)}.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "strong_brew", name: "Strong Brew", tier: 1, maxRank: 3,
          modifiers: [{
            hook: "calculateDamage.outgoing", order: 46, bucket: "conditional", holders: ["player"],
            value: (ctx) => {
              const rank = ctx.holder.learnedNodes.strong_brew || 0;
              if (!rank) return 0;
              const vialActionIds = ["venom_vial", "reagent_flask", "tainted_cloud", "plague_draught"];
              if (!vialActionIds.includes(ctx.holder.combat.player.actionIdInFlight)) return 0;
              return [0.05, 0.10, 0.15][Math.min(rank, 3) - 1];
            },
            notes: "Strong Brew: +5/10/15% damage on Venom Vial/Reagent Flask/Tainted Cloud/Plague Draught specifically (actionIdInFlight), not on every hit.",
          }],
        }),
        makeNode({
          id: "reagent_flask", name: "Reagent Flask", tier: 2, maxRank: 2, prereq: "venom_vial",
          ability: {
            cooldown: 3,
            action: {
              name: "Reagent Flask", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore", forcesSpellBranch: true, damageType: "fromElementChoice",
              magicPctByRank: [1.0, 1.2],
              elementChoice: {
                vocabulary: {
                  acid: { statusId: "corrosion", damageType: "acid" },
                  frost: { statusId: "chilled", damageType: "frost" },
                  lightning: { statusId: "shocked", damageType: "lightning" },
                },
                default: "acid",
              },
              onHitChanceEffect: { chance: 1, hookName: "inflictStatusOnHit", statusIdFromPendingElementChoice: true },
              missLine: (state, creature) => [`Your flask shatters wide -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You hurl a volatile reagent flask at ${withThe(creature.name, false)}.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "binding_resin", name: "Binding Resin", tier: 2, maxRank: 2, prereq: "strong_brew",
          ability: {
            cooldown: 4,
            action: {
              name: "Binding Resin", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore",
              // No damage number in the doc -- see this tree's own
              // header note on the universal 1-damage floor.
              atkPctByRank: [0, 0],
              onHitChanceEffect: {
                chance: 1, hookName: "inflictStatusOnHit", statusId: "rooted", turnsByRank: [1, 2],
                extraStatusId: "slowed", extraStatusTurnsByRank: [1, 2],
              },
              missLine: (state, creature) => [`Your resin splashes wide -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You fling a glob of sticky binding resin at ${withThe(creature.name, false)}'s feet.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "sleeping_draught", name: "Sleeping Draught", tier: 3, maxRank: 2, prereq: "reagent_flask",
          ability: {
            cooldown: 5,
            action: {
              name: "Sleeping Draught", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore",
              // No damage number in the doc -- see this tree's own
              // header note on the universal 1-damage floor. Drowsy ->
              // Asleep is the pre-existing escalatesAt/escalatesTo
              // mechanism (enemystatus.js), not new code.
              atkPctByRank: [0, 0],
              onHitChanceEffect: {
                chance: 1, hookName: "inflictStatusOnHit", statusId: "drowsy",
                // Rank 2 "also -10 Accuracy": reuses the existing
                // Disoriented status (acc:-10, spd:-5) as the closest
                // real precedent rather than inventing a bare
                // accuracy-only status for one rank of one node --
                // flagged here as a judgment call, not escalated (low
                // stakes, doc gives no reason to need spd:-5 absent).
                extraStatusId: "disoriented", extraStatusIdMinRank: 2,
              },
              missLine: (state, creature) => [`Your draught splashes wide -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You splash a sleeping draught across ${withThe(creature.name, false)}.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "tainted_cloud", name: "Tainted Cloud", tier: 3, maxRank: 2, prereq: "binding_resin",
          ability: {
            cooldown: 4,
            action: {
              name: "Tainted Cloud", actorKinds: ["player"], actionType: "attack", targeting: "packSplash",
              toHit: "roll", formula: "playerCore",
              // Front-row only (doc: "every front-row enemy"), same
              // splashFrontRowOnly shape Sweep already established. No
              // damage number in the doc -- see this tree's own header
              // note on the universal 1-damage floor.
              atkPctByRank: [0, 0],
              splashAtkPctByRank: [0, 0],
              splashFrontRowOnly: true,
              onHitChanceEffect: {
                chance: 1, hookName: "inflictStatusOnHit", statusId: "venom",
                // Rank 2 "also Disoriented 1 round" -- extraStatusTurnsByRank
                // forces 1 round at whichever rank actually triggers it
                // (gated to rank 2 by extraStatusIdMinRank), rather than
                // Disoriented's own table default (2 rounds).
                extraStatusId: "disoriented", extraStatusIdMinRank: 2, extraStatusTurnsByRank: [1, 1],
              },
              missLine: (state, creature) => [`Your cloud disperses wide -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You shatter a vial into a billowing cloud of tainted vapor across the enemy line.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "compound_toxicity", name: "Compound Toxicity", tier: 3, maxRank: 3, prereq: "reagent_flask",
          modifiers: [{
            hook: "calculateDamage.outgoing", order: 49, bucket: "conditional", holders: ["player"],
            value: (ctx) => {
              const rank = ctx.holder.learnedNodes.compound_toxicity || 0;
              if (!rank) return 0;
              const slot = activeEnemySlot(ctx.holder.combat);
              const bag = (slot && slot.statuses) || {};
              const distinct = Math.min(3, Object.keys(bag).filter((id) => bag[id].appliedBy === "player").length);
              return distinct * [0.05, 0.08, 0.10][Math.min(rank, 3) - 1];
            },
            notes: "Compound Toxicity: +5/8/10% damage per different status YOU'VE applied to the target (appliedBy === 'player', the enemy status system's own real ownership field), capped at 3 -- generic, not a hardcoded Toxins-only status list, matching the doc's literal 'different status of yours' text.",
          }],
        }),
        makeNode({
          id: "plague_draught", name: "Plague Draught", tier: 4, maxRank: 2, prereq: "compound_toxicity",
          ability: {
            cooldown: 6,
            action: {
              name: "Plague Draught", actorKinds: ["player"], actionType: "attack", targeting: "packSplash",
              toHit: "roll", formula: "playerCore", forcesSpellBranch: true, damageType: "poison",
              // Unrestricted packSplash (doc: "target's whole row") --
              // same shape Volley already established, hitting every
              // alive enemy. The primary alone takes the big Poison
              // hit; splash targets take none (splashMagicPctByRank:
              // [0, 0], same "0% + universal floor" convention as this
              // tree's control-only actives) but share the SAME
              // onHitChanceEffect (Venom + Corrosion), applied per
              // target exactly like Sweep's Off Balance already is.
              magicPctByRank: [1.5, 1.8],
              splashMagicPctByRank: [0, 0],
              onHitChanceEffect: { chance: 1, hookName: "inflictStatusOnHit", statusId: "venom", extraStatusId: "corrosion" },
              missLine: (state, creature) => [`Your draught shatters wide -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You hurl a plague draught into the enemy line, a sickly cloud of venom and corrosion spreading outward.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
      ],
    },
    // Deepfire Alchemy (23 Dec): Apothecary's secret 4th tree -- bombs
    // that build Volatility and spend it in one blast. Same
    // kind:"secret"/unlock:{type:"discovery"} convention as Warrior's
    // Kar'Mhal's Rite and Scout's The Predator's Way (js/engine/
    // abilitytrees.js already handles the rest generically, step 3) --
    // no new engine code for this tree's OWN secrecy. The doc's own
    // row table has 7 entries, not 8 (confirmed by counting it
    // directly): Velth Charge, Volatility, Athek Pot, Valdrek Charge,
    // Packed Powder, Skrel, Gethak Unbound. maxRank sums to exactly 16
    // (2+3+2+2+3+2+2), matching "16 points to master, not 18" exactly;
    // tiers 1-3 alone sum to exactly 14 (2+3+2+2+3+2), matching "the
    // capstone is reachable at exactly 14" exactly -- both fall out of
    // TREE_TIER_GATES' own generic tier-4-needs-14 rule, this file's
    // header, once the nodes below are declared with these tiers/
    // maxRanks; nothing hardcodes "14" or "16" anywhere. Discovery
    // itself (the Deepfire Order, per the doc) is "Narrative to
    // author" -- not yet written anywhere, so nothing calls
    // markTreeDiscovered for this tree id yet; flagged to Tyler rather
    // than guessed at, same as Kar'Mhal's Rite's own discovery gap.
    //
    // New generic engine primitives this tree needed (all declared-
    // field or narrowly-scoped, byte-identical for every action/hook
    // that doesn't opt in):
    //  - action.bomb (useTreeAbility, combat.js) -- "each bomb you
    //    throw adds a Volatility stack" (gainCounter, Tier 2 item 6's
    //    own per-fight-counter primitive, built with this tree
    //    explicitly in mind -- see its own header comment). Velth
    //    Charge/Athek Pot/Valdrek Charge only; Gethak Unbound is
    //    deliberately excluded (see its own spendsVolatility note
    //    below) so it doesn't also gain (then immediately spend) a
    //    stack from its own cast.
    //  - action.packedPowderSplashEligible (Velth Charge only) +
    //    combat.player.packedPowderFraction (useTreeAbility stash) +
    //    pipeline.js's chooseTargets widened packSplash gate +
    //    resolver.js's resolvePlayerSplashTargets derived splash pct --
    //    Packed Powder's own "each bomb also hits the other enemies in
    //    the target's row" passive. Athek Pot/Valdrek Charge/Gethak
    //    Unbound already hit a row or the whole field, so this flag is
    //    never declared on them -- there's no "other enemies" left for
    //    it to add.
    //  - action.spendsVolatility (Gethak Unbound only) +
    //    combat.player.pendingGethakUnboundBonusPct -- "spends all
    //    Volatility: every enemy takes 80% plus 15%/20% per stack
    //    spent", spent ONCE before the cast (not re-read per packSplash
    //    target) into a frozen one-shot multiplier, same shape as
    //    Marksman's own pendingCritChanceMultiplier.
    //  - mitigateAndApplyHitOnPlayer's new, optional damageType param
    //    (combat.js) + calculateIncomingDamage's ctx (now carries
    //    damageType, where before only the OUTGOING hook did) -- Skrel
    //    needs "15/30% less Fire damage" from REAL enemy attacks, not
    //    just its own Volatility self-burn (handled separately, inline,
    //    below); flagged to Tyler via AskUserQuestion before touching
    //    this shared pipeline (3 call sites: pipeline.js's main
    //    enemy-attack path, re-deriving the real type the same way
    //    playerLastHitType's own DAMAGE_TYPES_V2 branch already does a
    //    few lines later; pipeline.js's riposte reaction and combat.js's
    //    flee free-hit, both always "physical" by definition, no
    //    re-derivation needed) -- he chose to add it generically rather
    //    than scope Skrel to the self-burn alone.
    makeTree({
      id: "deepfire_alchemy",
      name: "Deepfire Alchemy",
      classId: "apothecary",
      kind: "secret",
      unlock: { type: "discovery" },
      // Tyler's call (AskUserQuestion, 23 Dec): only tier 3 needs
      // overriding -- tier 2's own gate (3) is already satisfied by
      // tier 1 alone (5 points), and tier 4's gate (14) matches this
      // tree's own tiers 1-3 total exactly, no override needed there.
      tierGates: { 3: 7 },
      nodes: [
        makeNode({
          id: "velth_charge", name: "Velth Charge", tier: 1, maxRank: 2,
          ability: {
            cooldown: 2,
            action: {
              name: "Velth Charge", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore", forcesSpellBranch: true, damageType: "fire",
              bomb: true, packedPowderSplashEligible: true,
              magicPctByRank: [1.00, 1.20],
              onHitChanceEffect: { chance: 1, hookName: "inflictStatusOnHit", statusId: "burning" },
              missLine: (state, creature) => [`Your charge flares out wide -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You hurl a velth charge at ${withThe(creature.name, false)}, fire blooming on impact.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "volatility", name: "Volatility", tier: 1, maxRank: 3,
          modifiers: [{
            hook: "calculateDamage.outgoing", order: 46, bucket: "stacking", holders: ["player"],
            value: (ctx) => {
              const rank = ctx.holder.learnedNodes.volatility || 0;
              if (!rank) return 0;
              const bombActionIds = ["velth_charge", "athek_pot", "valdrek_charge"];
              if (!bombActionIds.includes(ctx.holder.combat.player.actionIdInFlight)) return 0;
              const stacks = ctx.holder.combat.player.deepfireVolatilityStacks || 0;
              return stacks * [0.02, 0.03, 0.04][Math.min(rank, 3) - 1];
            },
            notes: "Volatility: +2/3/4% bomb damage per stack (by rank), scoped to this tree's own bomb actives (actionIdInFlight) -- Gethak Unbound deliberately excluded (its own, separate per-stack-spent bonus lives on its own node; stacking both would double-dip the same resource on the same cast). The stack itself is gained (and the at-5 self-burn applied) in useTreeAbility, before this hook ever runs.",
          }],
        }),
        makeNode({
          id: "athek_pot", name: "Athek Pot", tier: 2, maxRank: 2, prereq: "velth_charge",
          ability: {
            cooldown: 4,
            action: {
              name: "Athek Pot", actorKinds: ["player"], actionType: "attack", targeting: "packSplash",
              toHit: "roll", formula: "playerCore",
              bomb: true,
              // No damage number in the doc (pure control, like
              // Toxins' own Binding Resin/Sleeping Draught/Tainted
              // Cloud) -- the universal 1-damage floor is the entire,
              // incidental output. "Every enemy in a row" reuses
              // Tainted Cloud's own precedent for that exact doc
              // phrasing: splashFrontRowOnly (the only "a row" concept
              // this engine implements), not "every enemy" unrestricted.
              atkPctByRank: [0, 0],
              splashAtkPctByRank: [0, 0],
              splashFrontRowOnly: true,
              onHitChanceEffect: { chance: 1, hookName: "inflictStatusOnHit", statusId: "obscured", turnsByRank: [1, 2] },
              missLine: (state, creature) => [`Your smoke pot shatters wide -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You lob a smoke pot into the enemy line, a choking haze rolling outward.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "valdrek_charge", name: "Valdrek Charge", tier: 3, maxRank: 2, prereq: "athek_pot",
          ability: {
            cooldown: 5,
            action: {
              name: "Valdrek Charge", actorKinds: ["player"], actionType: "attack", targeting: "packSplash",
              toHit: "roll", formula: "playerCore", forcesSpellBranch: true, damageType: "fire",
              bomb: true,
              // Unrestricted packSplash -- no splashFrontRowOnly, same
              // "every enemy, same % for primary and splash" shape as
              // Volley (doc: "every enemy takes 70%/85%", not a reduced
              // splash amount).
              magicPctByRank: [0.70, 0.85],
              splashMagicPctByRank: [0.70, 0.85],
              onHitChanceEffect: { chance: 1, hookName: "inflictStatusOnHit", statusId: "burning" },
              missLine: (state, creature) => [`Your charge flares out wide -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You hurl a valdrek charge into the enemy line, molten fire spreading outward.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "packed_powder", name: "Packed Powder", tier: 3, maxRank: 3, prereq: "volatility",
          // Packed Powder: no modifiers/ability of its own -- its entire
          // effect lives on Velth Charge's own packedPowderSplashEligible
          // field, read generically by pipeline.js's chooseTargets and
          // resolver.js's resolvePlayerSplashTargets (see this tree's
          // own header note). Bare-node convention, same as Remedies'
          // Quick Hands/Tonics' Double Dose.
        }),
        makeNode({
          id: "skrel", name: "Skrel", tier: 3, maxRank: 2, prereq: "volatility",
          modifiers: [{
            hook: "calculateDamage.incoming", order: 57, bucket: "incomingMitigation", holders: ["player"],
            value: (ctx) => {
              const rank = ctx.holder.learnedNodes.skrel || 0;
              if (!rank || ctx.damageType !== "fire") return 1;
              return 1 - [0.15, 0.30][Math.min(rank, 2) - 1];
            },
            notes: "Skrel: 15/30% less Fire damage taken, by rank -- real enemy Fire attacks only (ctx.damageType, new plumbing this tree needed, see this tree's own header note). The 'including your own Volatility burn' half of the doc is handled separately, inline in useTreeAbility's own self-burn code -- a self-inflicted cost (Red Tithe's own Health cost is the precedent) that no OTHER incoming-mitigation effect here is meant to touch, so it bypasses this generic chain entirely rather than risk Shield Wall/Hold Fast/etc. also reducing it.",
          }],
        }),
        makeNode({
          id: "gethak_unbound", name: "Gethak Unbound", tier: 4, maxRank: 2, prereq: "valdrek_charge",
          ability: {
            cooldown: 6,
            action: {
              name: "Gethak Unbound", actorKinds: ["player"], actionType: "attack", targeting: "packSplash",
              toHit: "roll", formula: "playerCore", forcesSpellBranch: true, damageType: "fire",
              spendsVolatility: true,
              // Base 80% for every enemy; the "+15/20% per stack spent"
              // half is this node's own calculateDamage.outgoing entry
              // below, reading the frozen pendingGethakUnboundBonusPct
              // useTreeAbility stashes right before this cast.
              magicPctByRank: [0.80, 0.80],
              splashMagicPctByRank: [0.80, 0.80],
              onHitChanceEffect: { chance: 1, hookName: "inflictStatusOnHit", statusId: "stagger" },
              missLine: (state, creature) => [`Your blast goes wide -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You unleash everything at once -- a roaring blast of unbound fire tearing through the enemy line.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
          modifiers: [{
            // Tyler's call (AskUserQuestion, 23 Dec): "burst", not
            // "stacking" -- the "stacking" bucket's shared cap (0.75)
            // would silently clip rank 2's own max (100% at 5 stacks)
            // down to 75%, erasing the doc's own stated 155%/180%
            // split at 5 stacks (both ranks would cap out at 155%).
            // "burst" (cap 1.50) comfortably covers the full 100% with
            // room to spare, and fits a capstone's own "dump everything
            // into one big hit" shape better than "stacking" (several
            // SMALLER compounding sources, like Volatility's own
            // +2/3/4%-per-stack entry, which stays well under 75% even
            // at its own max).
            hook: "calculateDamage.outgoing", order: 47, bucket: "burst", holders: ["player"],
            value: (ctx) => {
              if (ctx.holder.combat.player.actionIdInFlight !== "gethak_unbound") return 0;
              return ctx.holder.combat.player.pendingGethakUnboundBonusPct || 0;
            },
            notes: "Gethak Unbound: +15/20% per stack of Volatility spent (by rank), read from the frozen one-shot pendingGethakUnboundBonusPct useTreeAbility stashes right before this cast (spending Volatility ONCE, not re-read per packSplash target). Bucket: burst, not stacking -- see this entry's own inline note on why.",
          }],
        }),
      ],
    }),
    // Plague Doctor (24 Dec, Apothecary's first advanced tree): "the one
    // who carries both the sickness and the cure" -- Contagion (spreads
    // your statuses) and Leechcraft (turns poison damage into healing).
    // Root unlocked by EITHER Toxins or Remedies at 8 points
    // (unlock.baseTrees, the doc's own "8 points in Toxins or
    // Remedies"); each fork then needs its OWN specific 8 points (doc:
    // "Contagion (8 points in Toxins)" / "Leechcraft (8 points in
    // Remedies)"), the exact crossTreePrereq shape Juggernaut's own
    // Ironclad/Colossus established. About 10 points to master (root's
    // own 3 plus one fork's own 7) -- matches the doc's stated budget
    // exactly. tierGates omits an explicit tier:2 entry, same as
    // Juggernaut -- the default (TREE_TIER_GATES[2] = 3) is already
    // exactly Root's own max (bitter_cure 2 + weakened_host 1), so no
    // override is needed there; only tier 3/4 are overridden, verified
    // by hand per fork BEFORE writing this tree's own ledger tests (the
    // Riftwalker lesson, 24 Dec: canLearnNode's fork-exclusivity lock
    // was silently inert until that same day's fix, so an unreachable
    // gate on a real tree would have gone completely unnoticed) --
    // Contagion's own ceiling before tier 3 is root(3)+spreading_
    // sickness(2)+festering(2)=7, Leechcraft's is root(3)+leech_
    // draught(2)+bloodletting(1)=6 -- the smaller of the two, 6, is the
    // gate; before tier 4, Contagion is 7+purge(1)=8 and Leechcraft is
    // 6+transfusion(2)=8 -- equal, so 8 is exact for both.
    makeTree({
      id: "plague_doctor",
      name: "Plague Doctor",
      classId: "apothecary",
      kind: "advanced",
      unlock: { type: "advanced", storyFlag: "plague_doctor_awakening", baseTrees: ["toxins", "remedies"], basePoints: 8 },
      tierGates: { 3: 6, 4: 8 },
      nodes: [
        // Root. Bitter Cure moves only GENERAL statuses (STATUS_EFFECTS'
        // new `general` flag, enemyabilities.js) -- "Bleeding, Pinned,
        // Chilled," the doc's own three examples, as opposed to ones
        // built for a single enemy ability (sunder_armor_r1, creeping_
        // dread, ...). moveStatusToEnemy is Tier 2 item 1's own
        // primitive, built with this exact ability named in its header.
        makeNode({
          id: "bitter_cure", name: "Bitter Cure", tier: 1, maxRank: 2,
          ability: { cooldown: 3, moveStatusToEnemy: { countByRank: [1, 2], generalOnly: true } },
        }),
        // Weakened Host: see its own tree:apothecary:weakened_host
        // modifier (modifiers.js) for why this is calculateDamage.
        // incoming/holders:["enemy"] rather than Compound Toxicity's own
        // calculateDamage.outgoing/holders:["player"] shape, despite the
        // nearly identical "count your own statuses on the target" core.
        makeNode({ id: "weakened_host", name: "Weakened Host", tier: 1, maxRank: 1 }),
        // Contagion fork (8 points in Toxins).
        makeNode({
          id: "spreading_sickness", name: "Spreading Sickness", tier: 2, maxRank: 2, prereq: "bitter_cure",
          crossTreePrereq: { treeId: "toxins", points: 8 }, fork: "contagion",
        }),
        // Festering needs no modifiers of its own -- wired generically
        // into inflictStatusOnHit's one real call site (actions.js,
        // reading state.learnedNodes.festering directly), the same
        // "one touch point for every on-hit status" the Festering-first
        // design made possible, covering Venom Vial/Tainted Cloud/
        // Plague Draught's own Venom and Reagent Flask's own Corrosion
        // with no changes to any of their own node data. maxStacksOverride
        // is enemystatus.js's own new opts field (applyEnemyStatus),
        // added specifically for this.
        makeNode({
          id: "festering", name: "Festering", tier: 2, maxRank: 2, prereq: "bitter_cure",
          crossTreePrereq: { treeId: "toxins", points: 8 }, fork: "contagion",
        }),
        makeNode({
          id: "purge", name: "Purge", tier: 3, maxRank: 1, prereq: "spreading_sickness", fork: "contagion",
          ability: {
            cooldown: 4,
            action: {
              name: "Purge", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore", forcesSpellBranch: true, damageType: "poison",
              // useTreeAbility's own pre-cast block (combat.js) cleanses
              // every friendly here, unconditionally (never gated on
              // this hit landing), and freezes the per-status damage
              // bonus into pendingPurgeBonusPct -- base magicPctByRank
              // is 0 because EVERY point of this hit's damage comes from
              // that frozen bonus, not a flat rank-indexed base.
              // Bug fix (2 Jan 2027), Bug 55: addsStashedMagicPctBonus
              // (Wildcasting's Overflow already established this exact
              // primitive, pipeline.js's own isSpell branch -- "fold
              // directly into magicPct, not a bonus layered on via a
              // separate outgoing modifier") folds pendingPurgeBonusPct
              // straight into magicPct (0 + 0.5 per status). The old
              // calculateDamage.outgoing "burst"-bucket entry below used
              // to multiply the fully-mitigated edmg by (1 + bonus%) --
              // harmless on its own, but multiplying a base of literally
              // 0 Magic-scaled power always gives 0 regardless of the
              // bonus, so Purge dealt only the Math.max(1, ...) floor.
              cleansesAllFriendliesForPurge: true,
              magicPctByRank: [0],
              addsStashedMagicPctBonus: "pendingPurgeBonusPct",
              missLine: (state, creature) => [`Your purge lashes out and finds nothing -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You wrench every sickness from your own side and hurl it as burning poison at ${withThe(creature.name, false)}.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        // Pandemic (capstone). copyStatusOntoEnemy is Tier 2 item 1's
        // own primitive, named for this exact ability in its header.
        makeNode({
          id: "pandemic", name: "Pandemic", tier: 4, maxRank: 2, prereq: "purge", fork: "contagion",
          ability: { cooldown: 6, copyStatusesToOtherEnemies: { durationScaleByRank: [0.5, 0.75] } },
        }),
        // Leechcraft fork (8 points in Remedies).
        makeNode({
          id: "leech_draught", name: "Leech Draught", tier: 2, maxRank: 2, prereq: "bitter_cure",
          crossTreePrereq: { treeId: "remedies", points: 8 }, fork: "leechcraft",
        }),
        makeNode({
          id: "bloodletting", name: "Bloodletting", tier: 2, maxRank: 1, prereq: "bitter_cure",
          crossTreePrereq: { treeId: "remedies", points: 8 }, fork: "leechcraft",
        }),
        makeNode({
          id: "transfusion", name: "Transfusion", tier: 3, maxRank: 2, prereq: "leech_draught", fork: "leechcraft",
          ability: {
            cooldown: 4,
            selfHealthCostThenHealFriendly: { costPct: 0.10, healPctByRank: [0.20, 0.30] },
          },
        }),
        // Black Remedy (capstone). The attack half is a plain rank-
        // indexed Poison hit; only the split-heal side effect needs its
        // own registry entry (tree:apothecary:black_remedy_heal_split,
        // modifiers.js).
        makeNode({
          id: "black_remedy", name: "Black Remedy", tier: 4, maxRank: 2, prereq: "transfusion", fork: "leechcraft",
          ability: {
            cooldown: 6,
            action: {
              name: "Black Remedy", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore", forcesSpellBranch: true, damageType: "poison",
              magicPctByRank: [1.20, 1.50],
              missLine: (state, creature) => [`Your dark remedy finds nothing but air -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You pour every poison you carry into ${withThe(creature.name, false)} -- the sickness curdling into a cure for everyone else.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
      ],
    }),
    // Elementist (24 Dec, Apothecary's second advanced tree): "Fire
    // stays with Deepfire Alchemy" (the doc's own words) -- Water/
    // Earth/Air/Frost/Lightning/Acid are the only six leaf types this
    // tree ever deals in (ELEMENTIST_ELEMENTS, modifiers.js). Two
    // forks, Reactant (combining elements into reactions) and Infuser
    // (putting elements on the party's weapons), same ~10-point,
    // {3:X, 4:Y} sparse tierGates shape Old Magic/Riftwalker already
    // established. Root totals exactly 3 (attuned_reagents maxRank1 +
    // catalyst_vial maxRank2), matching the DEFAULT tier-2 gate (3) --
    // no override needed there, same reason Old Magic's own root
    // (also 3) needed none. Reachability checked PER FORK the same way
    // the canLearnNode fork-lock fix (e0a215c) required for Riftwalker:
    // Reactant's own tier-2 nodes (elemental_reaction maxRank2 +
    // unstable_compound maxRank1 = 3) plus root (3) = 6 before tier 3;
    // + chain_reaction's own maxRank2 = 8 before tier 4. Infuser's own
    // tier-2 nodes (infuse_weapon maxRank2 + resonance maxRank1 = 3)
    // plus root (3) = 6 before tier 3; + elemental_ward's own maxRank2
    // = 8 before tier 4 -- identical ceiling on both forks, so one
    // {3:6, 4:8} override covers both exactly, with no fork left short
    // the way Riftwalker's own asymmetric 6/5 ceiling was.
    makeTree({
      id: "elementist",
      name: "Elementist",
      classId: "apothecary",
      kind: "advanced",
      unlock: { type: "advanced", storyFlag: "elementist_awakening", baseTrees: ["toxins", "tonics"], basePoints: 8 },
      tierGates: { 3: 6, 4: 8 },
      nodes: [
        // Attuned Reagents: "scale off Magic instead of Attack" needs no
        // modifier of its own -- every Elementist attack action below
        // declares forcesSpellBranch/magicPctByRank directly, the exact
        // convention every other Apothecary vial (Toxins' own Venom
        // Vial/Reagent Flask) already uses regardless of whether this
        // node is even learned; the doc's own phrasing describes the
        // tree's baseline shape, not a conditional switch. Only the
        // "+5% elemental damage" half is this node's own real modifier
        // (tree:elementist:attuned_reagents_dmg, modifiers.js).
        makeNode({ id: "attuned_reagents", name: "Attuned Reagents", tier: 1, maxRank: 1, fork: null }),
        makeNode({
          id: "catalyst_vial", name: "Catalyst Vial", tier: 1, maxRank: 2, fork: null,
          ability: {
            cooldown: 2,
            action: {
              name: "Catalyst Vial", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore", forcesSpellBranch: true, damageType: "fromElementChoice",
              magicPctByRank: [0.70, 0.85],
              elementChoice: {
                vocabulary: {
                  water: { statusId: "drenched", damageType: "water" },
                  earth: { statusId: "crushed", damageType: "earth" },
                  air: { statusId: "unsteady", damageType: "air" },
                },
                default: "water",
              },
              onHitChanceEffect: { chance: 1, hookName: "inflictStatusOnHit", statusIdFromPendingElementChoice: true, turnsByRank: [1, 1] },
              missLine: (state, creature) => [`Your vial shatters wide -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You hurl a catalyst vial, elemental energy churning inside, at ${withThe(creature.name, false)}.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        // ---- Reactant (8 points in Toxins) ----
        // Elemental Reaction's own two modifiers (the +20/30% bonus and
        // the consume+combo+Chain Reaction behavior) are registered
        // directly in modifiers.js (tree:elementist:elemental_reaction_bonus/
        // _consume) rather than inline here -- the consume half needs
        // registerBehavior, which inline node.modifiers can reference by
        // name but not declare, and keeping both halves together in one
        // file (alongside the shared elementistReactiveStatusId helper
        // and ELEMENTIST_ELEMENTS roster both halves read) was clearer
        // than splitting the pure half here and the behavior half there.
        makeNode({ id: "elemental_reaction", name: "Elemental Reaction", tier: 2, maxRank: 2, prereq: "catalyst_vial", crossTreePrereq: { treeId: "toxins", points: 8 }, fork: "reactant" }),
        // Chain Reaction is a bare node too -- its own splash entirely
        // lives inside elementalReactionConsume (modifiers.js), gated on
        // this node's own learnedNodes.chain_reaction rank, since it's
        // Elemental Reaction's own trigger that it rides, not a
        // separate one of its own.
        makeNode({ id: "chain_reaction", name: "Chain Reaction", tier: 3, maxRank: 2, prereq: "elemental_reaction", fork: "reactant" }),
        makeNode({
          id: "unstable_compound", name: "Unstable Compound", tier: 2, maxRank: 1, prereq: "catalyst_vial", crossTreePrereq: { treeId: "toxins", points: 8 }, fork: "reactant",
          ability: {
            cooldown: 4,
            action: {
              name: "Unstable Compound", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore", forcesSpellBranch: true, damageType: "water",
              magicPctByRank: [0.40],
              // "Applies two different elemental statuses" -- no "your
              // pick" in the doc for this one (unlike Infuse Weapon),
              // so read as a fixed pair rather than a second elementChoice
              // slot: Drenched (matching this hit's own Water damageType)
              // plus Crushed, a judgment call flagged here rather than
              // guessed into a bespoke two-slot chooser.
              onHitChanceEffect: { chance: 1, hookName: "inflictStatusOnHit", statusId: "drenched", turnsByRank: [1], extraStatusId: "crushed", extraStatusTurnsByRank: [1] },
              missLine: (state, creature) => [`Your compound splashes wide -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You hurl an unstable compound at ${withThe(creature.name, false)} -- it detonates in a churn of mismatched elements.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        // Cataclysm (capstone): see triggersElementistReactionOnEveryMarked's
        // own dispatch (combat.js, applyTreeUtilityAbilityEffect) -- a
        // utility ability (no roll, no single target), same shape
        // inflictOnEnemyRow/dispelEnemy already use for an all-enemies
        // utility active.
        makeNode({
          id: "cataclysm", name: "Cataclysm", tier: 4, maxRank: 2, prereq: "chain_reaction", fork: "reactant",
          ability: { cooldown: 6, triggersElementistReactionOnEveryMarked: { pctByRank: [0.25, 0.40] } },
        }),
        // ---- Infuser (8 points in Tonics) ----
        makeNode({
          id: "infuse_weapon", name: "Infuse Weapon", tier: 2, maxRank: 2, prereq: "attuned_reagents", crossTreePrereq: { treeId: "tonics", points: 8 }, fork: "infuser",
          ability: {
            cooldown: 3,
            infuseElementFriendly: {
              pctByRank: [0.05, 0.08], turns: 2,
              elementChoice: { vocabulary: ["frost", "lightning", "water", "acid", "earth", "air"], default: "water" },
            },
          },
        }),
        makeNode({
          id: "elemental_ward", name: "Elemental Ward", tier: 3, maxRank: 2, prereq: "infuse_weapon", fork: "infuser",
          ability: {
            cooldown: 4,
            elementalWardFriendlyChoice: {
              pctByRank: [0.15, 0.25], turns: 2,
              elementChoice: { vocabulary: ["fire", "frost", "lightning", "water", "acid", "earth", "air"], default: "fire" },
            },
          },
        }),
        // Resonance's own modifier (tree:elementist:resonance,
        // modifiers.js) reads infusedElement off whichever friendly is
        // holding it -- bare node here, same "effect lives on a generic
        // registry entry, node stays bare" convention Deepened Element/
        // Quick Hands already established.
        makeNode({ id: "resonance", name: "Resonance", tier: 2, maxRank: 1, prereq: "attuned_reagents", crossTreePrereq: { treeId: "tonics", points: 8 }, fork: "infuser" }),
        makeNode({
          id: "elemental_communion", name: "Elemental Communion", tier: 4, maxRank: 2, prereq: "elemental_ward", fork: "infuser",
          ability: {
            cooldown: 6,
            infuseElementParty: {
              pctByRank: [0.08, 0.12], turns: 2,
              elementChoice: {
                vocabulary: { water: "drenched", earth: "crushed", air: "unsteady", frost: "chilled", lightning: "shocked", acid: "corrosion" },
                default: "water",
              },
            },
          },
        }),
      ],
    }),
  ],
  // Mage class trees (23 Dec): every spell takes the caster's own
  // currently-active element (state.activeElement, switchActiveElement)
  // and carries that element's rider via action.appliesRiderChance
  // (pipeline.js) -- damageType: "fromActiveElement" is the sentinel
  // reading state.activeElement directly (pipeline.js's own spellDType
  // resolution), the same declared-data convention as Reagent Flask's
  // "fromElementChoice". No forcesSpellBranch needed anywhere here --
  // state.flags.isMage && state.primaryElement already reaches the
  // native Magic-scaling branch for every one of this class's own
  // actions (that field exists specifically so OTHER classes can borrow
  // the branch).
  mage: [
    makeTree({
      id: "evocation",
      name: "Evocation",
      classId: "mage",
      kind: "visible",
      nodes: [
        makeNode({
          id: "evokers_lance", name: "Evoker's Lance", tier: 1, maxRank: 3,
          ability: {
            cooldown: 2,
            action: {
              name: "Evoker's Lance", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore", damageType: "fromActiveElement",
              magicPctByRank: [1.30, 1.40, 1.50],
              appliesRiderChance: 1,
              missLine: (state, creature) => [`Your spell goes wide — ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [ELEMENTS[state.activeElement].verb(withThe(creature.name, false)) + "."],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "channeling", name: "Channeling", tier: 1, maxRank: 3,
          modifiers: [{
            hook: "calculateDamage.outgoing", order: 45, bucket: "stacking", holders: ["player"],
            value: (ctx) => {
              const rank = ctx.holder.learnedNodes.channeling || 0;
              if (!rank || !ctx.isSpell) return 0;
              return [0, 0.05, 0.10, 0.15][Math.min(rank, 3)];
            },
            notes: "Channeling: +5/10/15% spell damage, by rank. Gated on ctx.isSpell so it never touches a Mage's own (rare) physical-branch hits.",
          }],
        }),
        makeNode({
          id: "elemental_burst", name: "Elemental Burst", tier: 2, maxRank: 2, prereq: "evokers_lance",
          ability: {
            cooldown: 4,
            action: {
              name: "Elemental Burst", actorKinds: ["player"], actionType: "attack", targeting: "packSplash", splashSameRowOnly: true,
              toHit: "roll", formula: "playerCore", damageType: "fromActiveElement",
              magicPctByRank: [0.70, 0.85], splashMagicPctByRank: [0.70, 0.85],
              appliesRiderChance: 0.5,
              // Deepened Element rank 2 (below): "Elemental Burst's rider
              // always applies" -- a cross-node override read generically,
              // same shape as Strong Brew's own actionIdInFlight read.
              appliesRiderChanceOverrideIfNodeRank: { node: "deepened_element", minRank: 2, chance: 1 },
              missLine: (state, creature) => [`Your spell goes wide — ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state) => [`You release a burst of raw ${ELEMENTS[state.activeElement].name} across the row.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "deepened_element", name: "Deepened Element", tier: 2, maxRank: 2, prereq: "channeling",
          // Bare node: rank 1's "riders last 1 round longer" lives in
          // resolveRiderDuration (combat.js, reads learnedNodes.deepened_element
          // > 0 generically for every rider-applying action); rank 2's
          // "Elemental Burst's rider always applies" lives on elemental_burst's
          // own action field above. Same "effect lives elsewhere, node stays
          // bare" convention as Quick Hands/Double Dose.
        }),
        makeNode({
          id: "elemental_barrage", name: "Elemental Barrage", tier: 3, maxRank: 2, prereq: "elemental_burst",
          ability: {
            cooldown: 4,
            action: {
              name: "Elemental Barrage", actorKinds: ["player"], actionType: "attack", targeting: "randomBolts", boltCount: 3,
              toHit: "roll", formula: "playerCore", damageType: "fromActiveElement",
              magicPctByRank: [0.50, 0.60], splashMagicPctByRank: [0.50, 0.60],
              appliesRiderChance: 0.3,
              missLine: (state, creature) => [`Your spell goes wide — ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state) => [`You loose a scattering of ${ELEMENTS[state.activeElement].name} bolts.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "exploit_attunement", name: "Exploit Attunement", tier: 3, maxRank: 3, prereq: "deepened_element",
          modifiers: [{
            hook: "calculateDamage.outgoing", order: 48, bucket: "conditional", holders: ["player"],
            value: (ctx) => {
              const rank = ctx.holder.learnedNodes.exploit_attunement || 0;
              if (!rank) return 0;
              const dType = elementKeyToDamageType(ctx.holder.activeElement);
              if (!(ctx.creature && ctx.creature.dmgTags && ctx.creature.dmgTags[dType] === "weak")) return 0;
              return [0, 0.10, 0.15, 0.20][Math.min(rank, 3)];
            },
            notes: "Exploit Attunement: +10/15/20% damage against enemies weak to your active element, by rank. Reuses dmgTagMultiplier's own weak/resist tagging (damagetypes.js) via ctx.creature.dmgTags, no new primitive.",
          }],
        }),
        makeNode({
          id: "attunement_mastery", name: "Attunement Mastery", tier: 3, maxRank: 1, prereq: "deepened_element",
          modifiers: [{
            hook: "calculateDamage.incoming", order: 57, bucket: "incomingMitigation", holders: ["player"],
            value: (ctx) => {
              if (!(ctx.holder.learnedNodes && ctx.holder.learnedNodes.attunement_mastery > 0)) return 1;
              const dType = elementKeyToDamageType(ctx.holder.activeElement);
              return ctx.damageType === dType ? 0.75 : 1;
            },
            notes: "Attunement Mastery: take 25% less damage from your own active element. calculateDamage.incoming entries return a multiplier directly (1 = no change), not an additive bonus -- matches effect:calming_presence's own convention.",
          }],
        }),
        makeNode({
          id: "elemental_apex", name: "Elemental Apex", tier: 4, maxRank: 2, prereq: "elemental_barrage",
          ability: {
            cooldown: 6,
            action: {
              name: "Elemental Apex", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore", damageType: "fromActiveElement",
              magicPctByRank: [2.50, 3.00],
              appliesRiderChance: 1,
              riderDurationMultiplier: 2,
              missLine: (state, creature) => [`Your spell goes wide — ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => ["You pour everything you have into a single, overwhelming strike — " + ELEMENTS[state.activeElement].verb(withThe(creature.name, false)) + "."],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
      ],
    }),
    // Warding (23 Dec): 18 points, 8 nodes, 5 actives. Barriers are
    // temporary Health buffers (Tier 2 item 5's own tempHealthFriendly,
    // Tonics' Bracing Salve precedent) -- "one per friendly, larger
    // applies" is grantTempHealthBuffer's own Math.max-merge, already
    // correct unchanged. Boss flags for Binding Glyph's Root and
    // Dispel: confirmed NEITHER needs a new check here --
    // applyEnemyStatus (enemystatus.js) already caps "rooted" to 1
    // round against a boss/world_boss generically (CONTROL_RESIST_
    // SHORT_STATUSES), and isBossKitAbilityProtected's own header
    // comment (combat.js) states an ORDINARY boss self-buff IS
    // dispellable -- nothing here special-cases a boss either way.
    makeTree({
      id: "warding",
      name: "Warding",
      classId: "mage",
      kind: "visible",
      nodes: [
        makeNode({
          id: "ward", name: "Ward", tier: 1, maxRank: 3,
          ability: {
            cooldown: 3,
            tempHealthFriendly: { pctByRank: [0.12, 0.15, 0.18] },
          },
        }),
        makeNode({
          id: "steady_will", name: "Steady Will", tier: 1, maxRank: 3,
          // Bare node: "your barriers are 10/20/30% stronger" lives in
          // barrierStrengthMultiplier (combat.js), read by name inside
          // the shared tempHealthFriendly/tempHealthParty branches --
          // same "effect lives elsewhere, node stays bare" convention
          // as Deepened Element/Quick Hands.
        }),
        makeNode({
          id: "elemental_skin", name: "Elemental Skin", tier: 2, maxRank: 2, prereq: "ward",
          ability: {
            cooldown: 4,
            buffFriendly: { buffKey: "defPctBuff", amountByRank: [0.15, 0.25], turns: 3 },
            elementalWardFriendly: { pctByRank: [0.25, 0.25], turns: 3 },
          },
          // The OLD Stoneskin self-buff, moved here per the doc. Defense
          // half reuses defPctBuff's own shared reader (modifiers.js,
          // Fortify's precedent) -- doesn't stack with other +% Defense
          // for free, via that key's existing Math.max-merge in
          // buffFriendly's own dispatch (combat.js). Elemental half is
          // genuinely new: gated on the buff-bag's own stashed
          // damageType (set at cast time from the caster's
          // activeElement), not source.kind:"passive" -- same "is the
          // buff currently active" gate as Hold Fast's own entry.
          modifiers: [{
            source: { kind: "always" },
            hook: "calculateDamage.incoming", order: 58, bucket: "incomingMitigation", holders: ["player", "ally"],
            value: (ctx) => {
              const bag = ctx.role === "ally" ? (ctx.holder.buffs || {}) : ((ctx.holder.combat && ctx.holder.combat.player.playerBuffs) || {});
              const entry = bag.elementalWardPct;
              if (!entry || ctx.damageType !== entry.damageType) return 1;
              return 1 - entry.amount;
            },
            notes: "Elemental Skin: the warded friendly takes 25% less damage from the caster's active element while the buff is up.",
          }],
        }),
        makeNode({
          id: "binding_glyph", name: "Binding Glyph", tier: 2, maxRank: 2, prereq: "steady_will",
          ability: {
            cooldown: 4,
            action: {
              name: "Binding Glyph", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore", damageType: "fromActiveElement",
              magicPctByRank: [0.60, 0.60],
              appliesRiderChance: 1,
              onHitChanceEffect: { chance: 1, hookName: "inflictStatusOnHit", statusId: "rooted", turnsByRank: [1, 2] },
              missLine: (state, creature) => [`Your glyph fizzles — ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`A binding glyph of ${ELEMENTS[state.activeElement].name} locks around ${withThe(creature.name, false)}.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "retaliating_ward", name: "Retaliating Ward", tier: 3, maxRank: 3, prereq: "elemental_skin",
          // Bare node: "when a barrier you placed breaks, the attacker
          // takes 40/60/80% Magic damage in your element" lives in
          // triggerRetaliatingWardIfBarrierBroke (combat.js), called
          // from applyAndReact's own enemy-actor branch (pipeline.js) --
          // see that function's own header for its deliberate, narrow
          // scope (the two main enemy-attack paths only, not the flee-
          // hit/riposte-counter edge cases).
        }),
        makeNode({
          id: "dispel", name: "Dispel", tier: 3, maxRank: 2, prereq: "binding_glyph",
          ability: {
            cooldown: 5,
            dispelEnemy: true,
          },
        }),
        makeNode({
          id: "warded_mind", name: "Warded Mind", tier: 3, maxRank: 1, prereq: "binding_glyph",
          immuneTo: ["disoriented", "intimidated"],
        }),
        makeNode({
          id: "sanctum", name: "Sanctum", tier: 4, maxRank: 2, prereq: "retaliating_ward",
          ability: {
            cooldown: 6,
            // Tyler, 26 Dec Player Abilities memo: 15/20% -> 10/13% max
            // Health temp buffer. One of the 3 abilities carrying most
            // of Mage's boss/world_boss lead; without it, boss 89.9% ->
            // 80.4%, world_boss 90.0% -> 83.3%. 10/13% is the memo's own
            // suggested ballpark, not yet independently re-measured at
            // this exact value beyond this file's own buffer-size
            // assertion -- flag to Tyler if the next milestone rerun
            // wants it nudged further. The "10% less damage for 2
            // rounds" buff just below is untouched -- the memo's own
            // breakdown targets the temp-Health buffer specifically,
            // not that half.
            tempHealthParty: { pctByRank: [0.10, 0.13] },
            // "takes 10% less damage for 2 rounds" reuses
            // incomingDmgReductionPct (modifiers.js, Hold Fast's own
            // entry) unchanged -- that key's own comment explicitly
            // invites this reuse, and it's already calculateDamage.
            // incoming/bucket:incomingMitigation, so it lands in the
            // existing 60% mitigation cap per the doc.
            partyBuff: { selfPctByRank: [0.10, 0.10], allyPctByRank: [0.10, 0.10], turns: 2 },
          },
        }),
      ],
    }),
    makeTree({
      id: "kabal_discipline",
      name: "Kabal Discipline",
      classId: "mage",
      kind: "visible",
      nodes: [
        makeNode({
          id: "kabal_training", name: "Kabal Training", tier: 1, maxRank: 3,
          // Replaces the OLD level-15 Mage "boost" choice (+6 Magic at
          // max rank) entirely, not alongside it -- see state.js's own
          // retirement comment on the removed pendingLevel15Choice
          // trigger. flatStatBonusByRank is read generically by
          // treeFlatStatBonus (state.js's recomputeStats).
          flatStatBonusByRank: { stat: "magic", amountByRank: [2, 4, 6] },
        }),
        makeNode({
          id: "focused_mind", name: "Focused Mind", tier: 1, maxRank: 1,
          modifiers: [{
            hook: "rollToHit.attacker", order: 10, bucket: "conditional", holders: ["player"],
            value: (ctx) => (ctx.holder.learnedNodes.focused_mind && ctx.holder.flags.isMage && ctx.holder.primaryElement) ? 3 : 0,
            // Tyler, 26 Dec (Player Abilities memo): +10 -> +3. 1
            // Accuracy is worth ~3% hit chance at a typical ~50% hit
            // rate, so +10 was worth roughly 60% more hits for a single
            // tier-1 point -- measured as one of the 3 abilities
            // carrying most of Mage's boss/world_boss lead (without it:
            // 88.8% -> 85.6% boss, 94.8% -> 90.5% world_boss). +3
            // measured in place of +10: 86.4%/90.8%.
            notes: "Focused Mind: +3 Accuracy with spells (was +10, Tyler 26 Dec). Gated on isMage+primaryElement -- the same condition calculateDamagePlayerActor's own isSpell variable reaches the native Magic-scaling branch through -- since rollToHit.attacker's own ctx (pipeline.js's rollToHitPlayerActor) doesn't carry a per-action isSpell flag to read instead. In practice this never fires for a non-Mage, and only for a Mage who's chosen an element.",
          }],
        }),
        makeNode({
          id: "practiced_forms", name: "Practiced Forms", tier: 2, maxRank: 2, prereq: "kabal_training",
          // Bare node: "spells with cooldown 5+ (rank 1) or 4+ (rank 2)
          // recharge 1 round faster, capstones excluded" lives in
          // practicedFormsExtraDecrement (combat.js), read generically
          // inside beginTurn's own per-key cooldown-decrement loop --
          // harmless/0 for every key that isn't one of this player's
          // own learned tree nodes.
        }),
        makeNode({
          id: "counterspell", name: "Counterspell", tier: 2, maxRank: 2, prereq: "focused_mind",
          ability: {
            // "5-round cooldown at rank 1 / 4-round at rank 2" -- the
            // same cooldownByRank convention resolver.js's
            // usePlayerAction already used for a roll-based action,
            // ported to a utility one via resolveTreeUtilityAbilityCooldown
            // (combat.js).
            cooldownByRank: [5, 4],
            // "This round, the next enemy ability aimed at your party
            // is cancelled; basic attacks aren't." Arms
            // combat.player.counterspellArmed (applyTreeUtilityAbilityEffect,
            // combat.js), consumed by resolveEnemySingleTargetAttempt's
            // own check (combat.js) -- the single shared choke point
            // every enemy ability, ordinary AND boss-named alike,
            // already funnels through before either target-kind
            // resolver runs, same reaction-hook reuse as Lancer's Set
            // the Spear (resolveEnemyAttackOnPlayer, pipeline.js) the
            // doc points at. Boss flag: a boss's own pending
            // signature/windup ability is protected from cancellation
            // (same isControlResistant + bossState.pendingWindup check
            // raiseEnemyAbilityCooldown's own header documents as the
            // real convention); an ordinary boss ability still isn't.
            counterspellArm: true,
          },
        }),
        makeNode({
          id: "trained_penetration", name: "Trained Penetration", tier: 2, maxRank: 2, prereq: "kabal_training",
          modifiers: [{
            hook: "calculateDamage.tags", order: 50, bucket: "conditional", holders: ["player"],
            value: (ctx) => {
              const rank = ctx.holder.learnedNodes.trained_penetration || 0;
              if (!rank || ctx.tag !== "resist") return null;
              const lessPct = [0.25, 0.50][Math.min(rank, 2) - 1];
              return 0.5 + 0.5 * lessPct;
            },
            notes: "Trained Penetration: enemies resistant to your element resist 25/50% less (0.625/0.75 instead of the base 0.5 'resist' multiplier from DAMAGE_TAG_MULTIPLIER). calculateDamage.tags is a direct-override hook (dmgTagMultiplierForAttacker reads the first entry whose result is a number), not summed through a bucket cap -- bucket here is a label only, same convention as the Fragmenta 6pc set's own tagValueOverride entry.",
          }],
        }),
        makeNode({
          id: "twin_attunement", name: "Twin Attunement", tier: 3, maxRank: 1, prereq: "counterspell",
          // Bare node: "opens a second element with no new attunement
          // weakness" is grantsSecondaryElementChoice (read by
          // learnNode, engine/abilitytrees.js), which only sets
          // state.secondaryElement -- it never touches primaryElement
          // or the weakness/attunement tables that key off it alone,
          // the one mechanically load-bearing part of this node per
          // the doc's own footnote. cmdTrain/cmdChoose (parser.js)
          // surface and resolve the one-time element pick.
          grantsSecondaryElementChoice: true,
        }),
        makeNode({
          id: "twinned_cast", name: "Twinned Cast", tier: 3, maxRank: 2, prereq: "twin_attunement",
          ability: {
            cooldown: 5,
            action: {
              name: "Twinned Cast", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore", damageType: "fromActiveElement",
              // "Two hits at 70/85% Magic, one in each element, each
              // with its own rider" (Tyler, 26 Dec Player Abilities
              // memo: was 90/110% -- one of the 3 abilities carrying
              // most of Mage's boss/world_boss lead; without it, boss
              // 88.8% -> 83.9%, world_boss 94.8% -> 87.0%. 70/85% is the
              // memo's own suggested ballpark, not yet independently
              // re-measured at this exact value beyond this file's own
              // damage-scaling assertion -- flag to Tyler if the next
              // milestone rerun wants it nudged further) -- a genuinely
              // different shape from the single-roll flow below
              // (resolveTwinElementAttack, resolver.js), same "early
              // special branch" precedent as Storm of Steel's own
              // randomSpreadHits, just always on the SAME target rather
              // than independently re-random.
              twinElementAttack: { magicPctByRank: [0.70, 0.85] },
              appliesRiderChance: 1,
              missLine: (state, creature) => [`Your twin bolts go wide — ${withThe(creature.name, false)} isn't where you expected.`],
              // Bug fix (2 Jan 2027), Bug 79: Twin Attunement
              // (grantsSecondaryElementChoice) only OPENS the second
              // element slot -- state.secondaryElement itself stays
              // null until the player actually types "choose
              // <element>" (cmdChoose, parser.js), and Twinned Cast's
              // own prereq chain only requires Twin Attunement
              // LEARNED, not the choice already made. This line's
              // direct ELEMENTS[state.secondaryElement].name read
              // crashed the instant Twinned Cast was cast in that
              // window -- exactly the crash elementDisplayName's own
              // header comment (elements.js) already warned every
              // other ELEMENTS[...].name read about. Falls back to
              // primaryElement, same convention
              // resolveTwinElementAttack (resolver.js) already uses
              // for the cast's own real damage when secondaryElement
              // is unset.
              flavorLine: (state, creature) => [`Bolts of ${elementDisplayName(state.primaryElement)} and ${elementDisplayName(state.secondaryElement || state.primaryElement)} converge on ${withThe(creature.name, false)}.`],
              onHitEffectsForm: "gated",
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "kabal_composure", name: "Kabal Composure", tier: 3, maxRank: 3, prereq: "trained_penetration",
          modifiers: [{
            hook: "calculateDamage.outgoing", order: 47, bucket: "conditional", holders: ["player"],
            value: (ctx) => {
              const rank = ctx.holder.learnedNodes.kabal_composure || 0;
              if (!rank || !ctx.isSpell || !(ctx.holder.health > ctx.holder.maxHealth * 0.5)) return 0;
              return [0, 0.04, 0.07, 0.10][Math.min(rank, 3)];
            },
            notes: "Kabal Composure: +4/7/10% spell damage while above 50% Health. Gated on ctx.isSpell, same convention as Channeling (Evocation).",
          }],
        }),
        makeNode({
          id: "hand_of_the_kabal", name: "Hand of the Kabal", tier: 4, maxRank: 2, prereq: "twinned_cast",
          ability: {
            cooldown: 6,
            // "For 3 rounds your spells apply both elements' riders and
            // deal +15/25% more." The timed window itself (3 rounds,
            // flat regardless of rank) is the same selfTimedField
            // convention Unending Onslaught/Untouchable already use;
            // the guaranteed-second-rider half lives in pipeline.js's
            // appliesRiderChance dispatch, reading handOfTheKabalTurnsLeft
            // directly, same as the +damage modifier below.
            selfTimedField: {
              field: "handOfTheKabalTurnsLeft", turns: 3,
              message: (turns, rank) => `Both elements blaze through your hands — for ${turns} round(s), every spell carries both riders and deals ${[15, 25][Math.min(rank, 2) - 1]}% more damage.`,
            },
          },
          modifiers: [{
            hook: "calculateDamage.outgoing", order: 48, bucket: "conditional", holders: ["player"],
            value: (ctx) => {
              const rank = ctx.holder.learnedNodes.hand_of_the_kabal || 0;
              if (!rank || !ctx.isSpell || !(ctx.holder.combat.player.handOfTheKabalTurnsLeft > 0)) return 0;
              return [0, 0.15, 0.25][Math.min(rank, 2)];
            },
            notes: "Hand of the Kabal: for 3 rounds, your spells deal +15/25% more damage.",
          }],
        }),
      ],
    }),
    // Offerendi, the Path of Faith (24 Dec): Mage's secret 4th tree.
    // Every spell here deals Divine damage regardless of the caster's
    // own active element -- damageType: "divine" directly, not the
    // "fromActiveElement" sentinel Evocation's own spells use -- and
    // carries no rider (Divine has none, same as every other
    // non-starting attunement in ATTUNEMENT_TAG_PAIRS, damagetypes.js).
    // 16 points to master (3+2+2+2+2+2+1+2), no tierGates override
    // needed: tier 3's default gate (8) and tier 4's (14) already
    // match the doc's own "tier 3 at 8 points, capstone at 14" exactly.
    makeTree({
      id: "offerendi",
      name: "Offerendi, the Path of Faith",
      classId: "mage",
      kind: "secret",
      unlock: { type: "discovery" },
      // attunementAtTier (new, generic tree-level field, makeTree below):
      // once `tier` points are spent in THIS tree, state.primaryElement
      // becomes `element` -- "reaching tier 3 changes the caster's
      // attunement to Divine (resist Divine, weak to Spirit)," read by
      // learnNode off the EXISTING ATTUNEMENT_TAG_PAIRS.divine entry
      // (damagetypes.js) already committed in anticipation of exactly
      // this ("a later system that grants [divine] as state.primaryElement
      // reads this same table") -- no new resist/weak table needed.
      // state.activeElement (which element spells/riders draw from) is
      // untouched either way, per the doc's own "riders and active
      // element unchanged." respecAbilityTrees restores the original
      // element the same way it already undoes Twin Attunement's own
      // secondaryElement grant.
      attunementAtTier: { tier: 3, element: "divine" },
      nodes: [
        makeNode({
          id: "offering", name: "Offering", tier: 1, maxRank: 3,
          ability: {
            cooldown: 2,
            action: {
              name: "Offering", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore", damageType: "divine",
              magicPctByRank: [0.90, 1.05, 1.20],
              missLine: (state, creature) => [`Your offering goes unanswered — ${withThe(creature.name, false)} isn't touched.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`A shard of pale light falls upon ${withThe(creature.name, false)}.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        // Fervor: the SAME "reroll and keep the higher of two rolls"
        // shape as Arcane Convergence (modifiers.js, gear) on the real
        // calculateDamage.baseRoll hook that entry's own header already
        // built for exactly this kind of reuse -- rank 2 rerolls twice
        // (keeps the best of three), rather than a second, parallel
        // mechanic. Bare passive (no ability/modifiers field here,
        // the_blooding/bow_training convention): its own standalone
        // "always"-sourced registry entry lives in modifiers.js.
        makeNode({ id: "fervor", name: "Fervor", tier: 1, maxRank: 2 }),
        makeNode({
          id: "duress", name: "Duress", tier: 2, maxRank: 2, prereq: "fervor",
          modifiers: [{
            hook: "calculateDamage.outgoing", order: 46, bucket: "conditional", holders: ["player"],
            value: (ctx) => {
              const rank = ctx.holder.learnedNodes.duress || 0;
              if (!rank) return 0;
              const pct = ctx.holder.health / ctx.holder.maxHealth;
              if (pct <= 0.25) return rank >= 2 ? 0.20 : 0.12;
              if (pct <= 0.50) return rank >= 2 ? 0.10 : 0.06;
              return 0;
            },
            notes: "Duress: +6/10% spell damage below 50% Health, +12/20% below 25% (rank 1/2) -- live off state.health/maxHealth, same threshold-read shape as calculateDamage.baseRoll's own belowPct checks elsewhere in modifiers.js, just two stacked thresholds instead of one.",
          }],
        }),
        makeNode({
          id: "benediction", name: "Benediction", tier: 2, maxRank: 2, prereq: "offering",
          ability: {
            cooldown: 4,
            // Same cleanseFriendly shape Field Triage (Remedies) already
            // established -- heal+cleanse in one cast, just non-zero at
            // BOTH ranks (Field Triage's own rank 1 is cleanse-only;
            // Benediction is "heal+cleanse" at its core from rank 1).
            cleanseFriendly: { healPctByRank: [0.15, 0.25] },
          },
        }),
        makeNode({
          id: "judgment", name: "Judgment", tier: 3, maxRank: 2, prereq: "duress",
          ability: {
            cooldown: 5,
            action: {
              name: "Judgment", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore", damageType: "divine",
              magicPctByRank: [1.10, 1.30],
              // missingHealthMagicPctPerTenth (new, generic action-level
              // field, pipeline.js's isSpell branch): "+X% Magic per 10%
              // of max Health missing," read right alongside
              // magicPctByRank itself -- same missing-health-tenths
              // shape The Blooding (modifiers.js) established for a
              // live OUTGOING multiplier, folded into magicPct here
              // instead since Judgment's whole number is what scales,
              // not a bonus layered on top of an unrelated hit.
              missingHealthMagicPctPerTenth: [0.06, 0.09],
              missLine: (state, creature) => [`Your judgment falls short — ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`Judgment descends on ${withThe(creature.name, false)}.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "overreach", name: "Overreach", tier: 3, maxRank: 2, prereq: "benediction",
          ability: {
            cooldown: 4,
            // selfHarmChanceThenNextAttackBuff (new, generic node-ability
            // field, combat.js): Red Tithe's own selfHealthCostThenNextAttackBuff
            // sibling -- the SAME pendingNextAttackBuff slot (now consumed
            // by pipeline.js's isSpell branch too, not just the physical
            // one), but the self-harm is a CHANCE rather than a
            // guaranteed cost, per the doc's "a self-harm chance." No
            // forceDamageType: whichever spell this buffs already
            // carries its own damage type.
            selfHarmChanceThenNextAttackBuff: { chancePct: 0.35, costPct: 0.15, pctByRank: [0.40, 0.60] },
          },
        }),
        // Martyr's Resolve: "once per fight a lethal hit leaves you at 1
        // Health" -- the real, generalized Tier 2 item 5 primitive
        // (checkDeathPrevention's own cheatDeath runHook dispatch,
        // combat.js), the SAME shared per-fight floor
        // (combat.player.cheatDeathFloorUsed) Elder Bark/Last Stand/
        // Between Worlds/Avatar of Fate/Avatar of Devotion's followup
        // already share -- no second, redundant used-flag of its own.
        // Bare passive, standalone "always"-sourced cheatDeath entry in
        // modifiers.js (the_blooding/bow_training convention), 1 rank
        // per the doc.
        makeNode({ id: "martyrs_resolve", name: "Martyr's Resolve", tier: 3, maxRank: 1, prereq: "benediction" }),
        makeNode({
          id: "answered_prayer", name: "Answered Prayer", tier: 4, maxRank: 2, prereq: "judgment",
          ability: {
            cooldown: 7,
            action: {
              name: "Answered Prayer", actorKinds: ["player"], actionType: "attack", targeting: "packSplash",
              toHit: "roll", formula: "playerCore", damageType: "divine",
              magicPctByRank: [1.70, 2.00], splashMagicPctByRank: [1.70, 2.00],
              // doublesBelowCasterHpPct (new, generic action-level
              // field, pipeline.js's isSpell branch): "doubled below 25%
              // Health" -- a discrete doubling at a fixed threshold,
              // unlike Judgment's smooth per-tenth scaling just above,
              // so it's its own field rather than reusing
              // missingHealthMagicPctPerTenth. Generic by name/shape in
              // case a future heal-side primitive wants the same
              // threshold -- nothing else reads it today.
              doublesBelowCasterHpPct: 0.25,
              missLine: (state, creature) => [`Your prayer goes unanswered — ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`Divine light erupts across the battlefield, falling hardest on ${withThe(creature.name, false)}.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
            // Doc ambiguity, flagged rather than guessed (see this
            // commit's own message / the coordinator's final report):
            // the doc describes Answered Prayer as BOTH "area Divine
            // damage" AND "party heal" in one capstone cast. Every
            // node's ability dispatches through EXACTLY ONE of the
            // attack path (usePlayerAction/resolver.js) or the utility
            // path (useTreeUtilityAbility) -- useTreeAbility's own
            // dispatch (combat.js) is a strict if(node.ability.action)
            // .../else branch, not a combinable both. Built here as the
            // attack half only (matching every OTHER class's own
            // capstone being a damage/attack node -- Elemental Apex,
            // Hand of the Kabal); the party-heal half is NOT built,
            // since bolting a party-wide heal onto an attack node would
            // need a new generic "this attack also fires a utility
            // effect" dispatch primitive that doesn't exist today, and
            // this tree's own ground rules ask new primitives to be
            // checked, not assumed.
          },
        }),
      ],
    }),
    // Spellblade (24 Dec, advanced): "a Mage who fights with a
    // weapon" -- Root(3) + Bladecaller(7) + Aegis(7) = 10 nodes, same
    // {3:6, 4:8} sparse tierGates shape every ~10-point advanced tree
    // uses, verified per fork before writing a single test (the
    // Riftwalker lesson, e0a215c's own header): Bladecaller's own
    // ceiling through tier 2 is root(3)+arc_edge(2)+flicker_step(1)=6,
    // Aegis's is root(3)+self_ward(2)+warded_strikes(2)=7 -- smaller
    // is 6, so tier 3 is reachable by both; through tier 3,
    // Bladecaller is 6+storm_of_blades(2)=8, Aegis is 7+unbroken_focus(1)=8
    // -- both exactly 8, so tier 4 is reachable by both with zero
    // spare room (consistent with "about 10 points" covering a FULL
    // single-fork climb, same as every prior advanced tree).
    makeTree({
      id: "spellblade",
      name: "Spellblade",
      classId: "mage",
      kind: "advanced",
      unlock: { type: "advanced", storyFlag: "spellblade_awakening", baseTrees: ["evocation", "warding"], basePoints: 8 },
      tierGates: { 3: 6, 4: 8 },
      nodes: [
        // Spellstrike: "your Magic basic attack also adds 75% of your
        // weapon's Attack" -- bare node, read by rollPlayerDamageCoreForPipeline's
        // isSpell branch (pipeline.js) via basic_attack's own generic
        // secondaryAtkPctByRankOfNode field (js/data/actions.js), not a
        // hardcoded action.id check in pipeline.js itself (P4).
        makeNode({ id: "spellstrike", name: "Spellstrike", tier: 1, maxRank: 1, fork: null }),
        makeNode({
          id: "blade_channel", name: "Blade Channel", tier: 1, maxRank: 2, fork: null,
          ability: {
            cooldown: 3,
            action: {
              name: "Blade Channel", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore", damageType: "fromActiveElement",
              // "100% Attack plus 80/100% Magic" -- magicPctByRank is
              // the spell-branch half, secondaryAtkPctByRank (new,
              // generic, this tree's own field -- see pipeline.js's
              // header on it) is the weapon-Attack half, both folded
              // into the SAME blended "magic" total before the +-2
              // variance roll.
              magicPctByRank: [0.80, 1.00],
              secondaryAtkPctByRank: [1.0, 1.0],
              // Warded Strikes (Aegis): "Blade Channel gives you a
              // barrier equal to 20/30% of the damage it deals" -- the
              // pctByRank here is indexed by WARDED STRIKES' own rank,
              // not Blade Channel's (see pipeline.js's own header on
              // this field), so it's declared once on Blade Channel's
              // action regardless of whether Warded Strikes is ever
              // learned -- a no-op (otherRank 0) until it is.
              selfBarrierPctOfDamageDealtByRankOfNode: { node: "warded_strikes", pctByRank: [0.20, 0.30] },
              appliesRiderChance: 1,
              missLine: (state, creature) => [`Your blade goes wide — ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`Steel and ${ELEMENTS[state.activeElement].name} meet as you drive the blow home against ${withThe(creature.name, false)}.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        // Bladecaller (8 points in Evocation): offense.
        makeNode({
          id: "arc_edge", name: "Arc Edge", tier: 2, maxRank: 2, prereq: "blade_channel", fork: "bladecaller",
          crossTreePrereq: { treeId: "evocation", points: 8 },
          // Bare node: "basic attacks have a 15/25% chance to apply
          // your rider" lives in the appliesRiderChance dispatch
          // (pipeline.js), read via basic_attack's own generic
          // appliesRiderChanceByRankOfNode field (js/data/actions.js,
          // naming this node), since basic_attack itself never declares
          // a base chance for any class.
        }),
        makeNode({
          id: "flicker_step", name: "Flicker Step", tier: 2, maxRank: 1, prereq: "blade_channel", fork: "bladecaller",
          crossTreePrereq: { treeId: "evocation", points: 8 },
          // Bare node: "+15 Agility for 1 round after Blade Channel"
          // lives in useTreeAbility's own post-cast section (combat.js),
          // keyed on nodeId === "blade_channel" -- same "a specific
          // OTHER ability resolving triggers a side-buff" shape as
          // Slipstream's Blur.
        }),
        makeNode({
          id: "storm_of_blades", name: "Storm of Blades", tier: 3, maxRank: 2, prereq: "arc_edge", fork: "bladecaller",
          crossTreePrereq: { treeId: "evocation", points: 8 },
          ability: {
            cooldown: 4,
            action: {
              // "Every front-row enemy" read as "every enemy in the
              // target's row" -- the same packSplash+splashSameRowOnly
              // convention Elemental Burst/Wild Surge/Athek Pot already
              // use for "every enemy in a row," not a target-independent
              // literal front row (no such targeting mode exists in the
              // engine today). Flagged as an interpretation, not
              // guessed silently.
              name: "Storm of Blades", actorKinds: ["player"], actionType: "attack", targeting: "packSplash", splashSameRowOnly: true,
              toHit: "roll", formula: "playerCore", damageType: "fromActiveElement",
              magicPctByRank: [0.70, 0.85], splashMagicPctByRank: [0.70, 0.85],
              secondaryAtkPctByRank: [1.0, 1.0],
              missLine: (state, creature) => [`Your blade goes wide — ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state) => [`You carve a storm of ${ELEMENTS[state.activeElement].name}-touched steel across the row.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "elemental_avatar", name: "Elemental Avatar", tier: 4, maxRank: 2, prereq: "storm_of_blades", fork: "bladecaller",
          crossTreePrereq: { treeId: "evocation", points: 8 },
          ability: {
            cooldown: 6,
            // "For 3 rounds, your basic attacks always apply your
            // rider and deal +20/30% more" -- the timed window itself
            // is the same selfTimedField convention Hand of the
            // Kabal/Unbound already use; the guaranteed-rider half
            // lives in the appliesRiderChance dispatch (pipeline.js),
            // read via basic_attack's own generic
            // appliesRiderChanceGuaranteedWhileField (both naming
            // elementalAvatarTurnsLeft); the damage bonus is applied
            // directly in pipeline.js rather than via a
            // calculateDamage.outgoing modifier, since that bucket's
            // ctx never carries the action object -- see
            // damageBonusPctByRankOfNodeWhileField's own header
            // (js/data/actions.js) for why this bonus specifically
            // needs it (basic attacks only, not every spell), and why
            // neither of these fields is a P4 action-identity check
            // (both are data read off basic_attack's own action def,
            // not a branch on action.id inside pipeline.js itself).
            selfTimedField: {
              field: "elementalAvatarTurnsLeft", turns: 3,
              message: (turns, rank) => `Your blade becomes an extension of the ${["", "primary", "primary"][Math.min(rank, 2)]} element — for ${turns} round(s), every basic attack carries your rider and deals ${[20, 30][Math.min(rank, 2) - 1]}% more damage.`,
            },
          },
        }),
        // Aegis (8 points in Warding): a warded melee tank.
        makeNode({
          id: "self_ward", name: "Self-Ward", tier: 2, maxRank: 2, prereq: "blade_channel", fork: "aegis",
          crossTreePrereq: { treeId: "warding", points: 8 },
          // Bare node: "you start every fight with a barrier of
          // 10/15% of your max Health" lives in
          // maybeApplySelfWardAtFightStart (combat.js), the same
          // fight-start hook-point shape as Thaun's Shadow/Tripwire.
        }),
        makeNode({
          id: "warded_strikes", name: "Warded Strikes", tier: 2, maxRank: 2, prereq: "blade_channel", fork: "aegis",
          crossTreePrereq: { treeId: "warding", points: 8 },
          // Bare node: its own effect is declared statically on Blade
          // Channel's own action (selfBarrierPctOfDamageDealtByRankOfNode),
          // read generically by this node's OWN rank in pipeline.js --
          // see Blade Channel's own comment on that field.
        }),
        makeNode({
          id: "unbroken_focus", name: "Unbroken Focus", tier: 3, maxRank: 1, prereq: "self_ward", fork: "aegis",
          crossTreePrereq: { treeId: "warding", points: 8 },
          modifiers: [{
            hook: "calculateDamage.outgoing", order: 49, bucket: "conditional", holders: ["player"],
            value: (ctx) => {
              // ctx.holder === state for a player context (every other
              // modifier's own construction confirms this), but the
              // REAL one-buffer tempHealth value every absorption call
              // actually reads/writes lives at state.combat.player.tempHealth
              // (consumeTempHealthBuffer/grantTempHealthBuffer's own
              // call sites, combat.js), NOT state.tempHealth itself --
              // found and fixed before committing, caught by a direct
              // manual test that set state.tempHealth and got a false
              // pass until cross-checked against the real absorption
              // path's own holder.
              const rank = ctx.holder.learnedNodes.unbroken_focus || 0;
              if (!rank || !ctx.isSpell || !(ctx.holder.combat && ctx.holder.combat.player.tempHealth > 0)) return 0;
              return 0.10;
            },
            notes: "Unbroken Focus: +10% spell damage while you have a barrier (combat.player.tempHealth > 0).",
          }],
        }),
        makeNode({
          id: "bastion_of_the_rivers", name: "Bastion of the Rivers", tier: 4, maxRank: 2, prereq: "unbroken_focus", fork: "aegis",
          crossTreePrereq: { treeId: "warding", points: 8 },
          ability: {
            cooldown: 6,
            // "Enemies' single-target attacks are drawn to you" is the
            // existing taunt primitive (Bulwark's Challenge), scope
            // "all" every rank (not "single", unlike Challenge's own
            // scopeByRank) since the doc names no single-target
            // exception. "You regain a barrier... each round" is the
            // new grantsRecurringSelfBarrier field (combat.js) --
            // grants the first barrier immediately, then re-grants it
            // every round for the same duration via tickPlayerBuffs'
            // new barrierPctPerTurn key.
            taunt: { turns: 3, scopeByRank: ["all", "all"] },
            grantsRecurringSelfBarrier: { turns: 3, pctByRank: [0.10, 0.15] },
          },
        }),
      ],
    }),
    // Summoner (24 Dec, advanced): "Magical summons from the bestiary,"
    // the Mage's THIRD advanced tree (the lore's own exception to
    // "about 2 per class"). Shares the player-summon system built for
    // the Bruise's Necromancer (summons.js -- createSummon/
    // livingSummonsForOwner/destroySummon/the formation-position
    // machinery, all reused verbatim; constructs skip only the
    // "needs a corpse" gating Raise Sul-Keth has, since they're a
    // plain once-per-fight cast, not a raise-from-a-kill).
    //
    // Root shape, resolved rather than guessed: every OTHER advanced
    // tree splits into two forks at tier 2, below a SHARED tier-1 root
    // both forks can reach. Summoner's own root is different -- "the
    // path is chosen at the root through an exclusive pair" -- so
    // summon_construct/bind_familiars themselves carry `fork` (not
    // null, unlike every other tree's own Root nodes), and
    // canLearnNode's own generic fork-exclusivity lock (fixed 24 Dec,
    // e0a215c -- "every node in this tree on a different fork than
    // this one") already does exactly what "taking one locks the other
    // and its fork" asks for, with zero new code: taking
    // summon_construct (fork: "constructs") blocks bind_familiars
    // (fork: "familiars") the same way it blocks every other
    // Constructs-fork node's opposite number. The OTHER exclusive-pair
    // primitive this engagement already has (exclusiveWith/
    // canTakeExclusiveNode, used by Apothecary's Attendant's Instinct/
    // Self-Reliant) is a same-TIER sibling lock, a different shape --
    // not needed here at all. Binding Sigil stays `fork: null` (the
    // one node both paths genuinely share), matching every other
    // advanced tree's own shared-Root convention.
    //
    // Points: Binding Sigil(1) + either root active(2) = 3 (matches
    // Berserker's own root total, so tier 2's gate stays the default
    // 3, no override needed); each fork's own 3 non-capstone nodes
    // total 5 (2+1+2 for Constructs, 1+2+2 for Familiars) + a 2-point
    // capstone = 10 points per path total, matching the doc's own "10
    // points per path" exactly. tierGates: {3:6, 4:8} -- 6 is root(3)
    // + each fork's own cheaper tier-2 node pair (Constructs:
    // reinforced_carvings 2 + standing_guard 1 = 3; Familiars:
    // shared_sight 1 + deepened_bond 2 = 3; either way 3+3=6), 8 is
    // that same total plus either fork's own single tier-3 node (2),
    // so both forks clear both gates on their own points alone, the
    // same per-fork reachability check Riftwalker's own correction
    // (e0a215c) established.
    //
    // Doc ambiguities, flagged rather than guessed:
    // - Binding Sigil's own described effect ("creations fight outside
    //   the party cap and act after you; if you fall, they fall") is
    //   already unconditional, built-in summons.js behavior for EVERY
    //   summon (the party-cap exclusion, resolveSummonActions' own
    //   after-the-owner timing, fallOwnerSummons) -- there's no
    //   existing toggle point to gate any of that behind a learned
    //   node, and retrofitting one for a single flavor passive is out
    //   of this tree's own scope. Built as a bare, structural gate
    //   node instead (spend 1 point to open either root active below
    //   it) -- its own in-fiction description matches what summoning
    //   already does regardless, rather than literally changing
    //   anything.
    // - "Resummon 5 rounds after it's destroyed" (Construct) only
    //   fires for a construct destroyed IN COMBAT (triggerConstruct-
    //   ResummonTimerIfConstructFell, combat.js) -- not one lost
    //   because its owner fell, and never "also calls a second
    //   construct" again (Twin Sentinels' own +1 count is read only at
    //   the actual CAST, summonConstructForPlayer's dispatch branch,
    //   combat.js) -- a resummon replaces exactly the one body that
    //   was lost. If no formation position is free when the timer
    //   expires, the resummon is simply dropped (createSummon's own
    //   universal "no room" behavior), not retried.
    // - "A fallen familiar returns next fight" (Familiar) is read as
    //   "dying mid-fight doesn't shrink your own count for NEXT time
    //   you cast Bind Familiars" (i.e. nothing is permanently lost) --
    //   not as new persistent cross-fight character state, which
    //   nothing else in this engine has; summonFamiliarsForPlayer
    //   always recomputes the full count fresh off the CURRENT learned
    //   ranks every time it's cast.
    // - "Very high Agility" (Familiar) has no number in the doc --
    //   summons.js's own SUMMON_KIND_FACTORS.familiar.agi is already
    //   2.0x the owner's current Agility (set before this tree existed,
    //   per that table's own header), read here unchanged rather than
    //   introducing a second, tree-specific multiplier.
    makeTree({
      id: "summoner",
      name: "Summoner",
      classId: "mage",
      kind: "advanced",
      unlock: { type: "advanced", storyFlag: "summoner_awakening", baseTrees: ["kabal_discipline", "warding"], basePoints: 8 },
      tierGates: { 3: 6, 4: 8 },
      nodes: [
        // Bare structural gate -- see this tree's own header comment on
        // why its described effect needs no code of its own.
        makeNode({ id: "binding_sigil", name: "Binding Sigil", tier: 1, maxRank: 1 }),
        makeNode({
          id: "summon_construct", name: "Summon Construct", tier: 1, maxRank: 2, prereq: "binding_sigil", fork: "constructs",
          ability: { oncePerFight: true, summonConstructForPlayer: true },
        }),
        makeNode({
          id: "bind_familiars", name: "Bind Familiars", tier: 1, maxRank: 2, prereq: "binding_sigil", fork: "familiars",
          ability: { oncePerFight: true, summonFamiliarsForPlayer: true },
        }),
        makeNode({
          id: "reinforced_carvings", name: "Reinforced Carvings", tier: 2, maxRank: 2, prereq: "summon_construct", fork: "constructs",
          crossTreePrereq: { treeId: "warding", points: 8 },
          modifiers: [{
            // Bug fix (2 Jan 2027), Bug 96: registerClassTreeModifiers
            // (below, this file) defaults every tree-node entry's source
            // to {kind:"passive", id: node.id}, which sourceActiveOn
            // (modifiers.js) checks via holder.passives.includes(id) --
            // only ever true for the PLAYER (state.passives, synced by
            // learnNode), never for an ally/summon holder, which has no
            // passives array of its own. With holders including "ally",
            // this entry's own value function (below) never even ran for
            // a construct. Elemental Skin's own dual-holder entry
            // (above) is the precedent: source:"always" bypasses that
            // gate entirely, since the real "is this learned, at what
            // rank" check already happens inside value() via
            // ctx.state.learnedNodes.
            source: { kind: "always" },
            hook: "calculateDamage.incoming", order: 59, bucket: "incomingMitigation", holders: ["ally"],
            value: (ctx) => {
              if (!ctx.holder.summon || ctx.holder.summonKind !== "construct" || ctx.holder.owner !== "player") return 1;
              const rank = (ctx.state.learnedNodes && ctx.state.learnedNodes.reinforced_carvings) || 0;
              if (!rank) return 1;
              return 1 - [0.10, 0.20][Math.min(rank, 2) - 1];
            },
            notes: "Reinforced Carvings: your constructs take 10/20% less damage -- Sigil Bone's own exact dual-holder calculateDamage.incoming shape (Necromancer), scoped to summonKind === \"construct\" instead of \"skeleton\". The 'repair 5% Health each round' half is a separate per-round tick (tickConstructRegen, summons.js), flat regardless of rank -- the doc gives only one number for it, unlike the damage reduction's own 10/20.",
          }],
        }),
        // Standing Guard: bare node, read directly by
        // applyStandingGuardRedirect/lowestHealthFriendlyForStandingGuard
        // (combat.js) -- see those functions' own header for how this
        // redirects an incoming single-target attack without touching
        // pickEnemyAttackTarget's own weighted-draw math or its single
        // Math.random() call.
        makeNode({ id: "standing_guard", name: "Standing Guard", tier: 2, maxRank: 1, prereq: "summon_construct", fork: "constructs", crossTreePrereq: { treeId: "warding", points: 8 } }),
        // Elemental Carvings: bare node, read directly by
        // resolveOneSummonAction (summons.js) -- see that function's
        // own header for the damage-type-always/rider-by-chance split
        // and why it reuses Elementist's infusedElement bag for the
        // former but applyActiveElementRider (the player's own real
        // rider hooks) for the latter.
        makeNode({ id: "elemental_carvings", name: "Elemental Carvings", tier: 3, maxRank: 2, prereq: "reinforced_carvings", fork: "constructs", crossTreePrereq: { treeId: "warding", points: 8 } }),
        // Twin Sentinels (capstone): bare node, read directly by
        // summonConstructForPlayer's own dispatch (combat.js, the
        // count) and constructStatsForRank (combat.js, rank 2's own
        // +20% max Health, applied to every construct including a
        // later resummon -- see that function's own header).
        makeNode({ id: "twin_sentinels", name: "Twin Sentinels", tier: 4, maxRank: 2, prereq: "elemental_carvings", fork: "constructs", crossTreePrereq: { treeId: "warding", points: 8 } }),
        makeNode({
          id: "shared_sight", name: "Shared Sight", tier: 2, maxRank: 1, prereq: "bind_familiars", fork: "familiars",
          crossTreePrereq: { treeId: "evocation", points: 8 },
          modifiers: [{
            hook: "rollToHit.attacker", order: 11, bucket: "conditional", holders: ["player"],
            value: (ctx) => (ctx.holder.learnedNodes.shared_sight > 0) ? 10 : 0,
            notes: "Shared Sight: +10 Accuracy, unconditional (not spell-gated the way Focused Mind's own rollToHit.attacker entry is -- \"seeing through their eyes\" isn't tied to casting). order 11, one past Focused Mind's own 10 -- both are flat adds, so order between them never actually matters, kept monotonic for a future reader regardless.",
          }],
        }),
        makeNode({
          id: "deepened_bond", name: "Deepened Bond", tier: 2, maxRank: 2, prereq: "bind_familiars", fork: "familiars",
          crossTreePrereq: { treeId: "evocation", points: 8 },
          // Bare node: summonFamiliarsForPlayer (combat.js) reads this
          // rank directly at CAST time to pick 20/25/30% Magic for the
          // familiar's own per-round Attack -- snapshotted once, the
          // same "stats are fixed at summon time" convention every
          // other summon stat already follows (summons.js's own
          // header), not re-read live every round.
        }),
        makeNode({
          id: "breath_that_remains", name: "Breath That Remains", tier: 3, maxRank: 2, prereq: "deepened_bond", fork: "familiars",
          crossTreePrereq: { treeId: "evocation", points: 8 },
          // Bare node: read directly by resolveOneSummonAction
          // (summons.js) -- a familiar hit has a 25/50% chance to
          // apply Chilled, the SAME real STATUS_EFFECTS entry the
          // Mage's own Frost rider uses.
        }),
        makeNode({
          id: "swarm_of_echoes", name: "Swarm of Echoes", tier: 4, maxRank: 2, prereq: "breath_that_remains", fork: "familiars",
          crossTreePrereq: { treeId: "evocation", points: 8 },
          modifiers: [{
            // Bug fix (2 Jan 2027), Bug 96: see Reinforced Carvings' own
            // identical fix/comment (above, constructs fork) -- same
            // holders:["ally"] entry, same default source:{kind:"passive"}
            // that can never match an ally/summon holder's own
            // (nonexistent) passives array.
            source: { kind: "always" },
            hook: "calculateDamage.outgoing", order: 47, bucket: "conditional", holders: ["ally"],
            value: (ctx) => {
              if (!ctx.holder.summon || ctx.holder.summonKind !== "familiar" || ctx.holder.owner !== "player") return 0;
              const rank = (ctx.state.learnedNodes && ctx.state.learnedNodes.swarm_of_echoes) || 0;
              return rank >= 2 ? 0.25 : 0;
            },
            notes: "Swarm of Echoes rank 2: familiars deal +25%. Rank 1's own '+1 familiar' (the capstone's first half) is read directly by summonFamiliarsForPlayer (combat.js) at cast time, not here -- this entry is only the rank-2 damage bonus. ctx.state.learnedNodes read directly (Sigil Bone's own precedent) since a familiar summon has no learnedNodes of its own.",
          }],
        }),
      ],
    }),
    // Kabal Inquisitor (24 Dec, Mage advanced): "the Kabal's hand
    // against other mages" -- Nullifier (defense against magic) and
    // Spellbreaker (offense against casters) forks. "Metaphysical
    // damage" (Null Field/Mage Hunter) reuses DAMAGE_TYPE_FAMILIES.metaphysical
    // verbatim (damagetypes.js: force/spatial/spirit/necrotic/divine) --
    // the doc's own word already names an existing family exactly, no
    // new classification needed. Both forks are symmetric: root (Suppress
    // maxRank2 + Kabal Writ maxRank1 = 3) + 4 points at tier 2 (two
    // maxRank2 nodes each) + 1 at tier 3 + 2 at tier 4 (capstone) = 10
    // either way. tierGates computed per-fork per the fork-lock fix's
    // own lesson (Riftwalker, e0a215c): {2:3 (root fully spent), 3:7
    // (root+tier2), 4:8 (root+tier2+tier3)} -- reachable by EITHER fork
    // alone since both tie exactly.
    makeTree({
      id: "kabal_inquisitor",
      name: "Kabal Inquisitor",
      classId: "mage",
      kind: "advanced",
      unlock: { type: "advanced", storyFlag: "kabal_inquisitor_awakening", baseTrees: ["kabal_discipline", "warding"], basePoints: 8 },
      tierGates: { 2: 3, 3: 7, 4: 8 },
      nodes: [
        // Suppress: an attack action (usePlayerAction path), not a tree
        // utility ability -- same dispatch shape as Improvised Rune/
        // Binding Glyph. Doc ambiguity, flagged rather than guessed: the
        // doc doesn't explicitly say Suppress applies the caster's
        // element rider (unlike Evocation/Warding's own actives, which
        // say so explicitly for every active). Read as an ordinary
        // elemental spell per the Mage's own base ground rule ("every
        // spell uses the active element and carries its rider" --
        // Element riders table, Mage doc) since nothing here says
        // otherwise, rather than assuming a silent exception.
        makeNode({
          id: "suppress", name: "Suppress", tier: 1, maxRank: 2, fork: null,
          ability: {
            cooldown: 4,
            action: {
              name: "Suppress", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore", damageType: "fromActiveElement",
              magicPctByRank: [0.70, 0.70],
              appliesRiderChance: 1,
              // "the target's ability cooldowns go up by 1/2 rounds" --
              // raiseTargetCooldownsOnHit (new, actions.js's own
              // PIPELINE_HOOKS) loops the target's own creature.actives
              // and raises each via raiseEnemyAbilityCooldown (combat.js)
              // -- a no-op for a beast with no actives, matching the
              // doc's own "most situational... against beasts" callout.
              onHitChanceEffect: { chance: 1, hookName: "raiseTargetCooldownsOnHit", raiseByRank: [1, 2] },
              missLine: (state, creature) => [`Your suppression fizzles -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`A binding word of power settles over ${withThe(creature.name, false)}, smothering its next casting.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "kabal_writ", name: "Kabal Writ", tier: 1, maxRank: 1, fork: null,
          modifiers: [{
            hook: "calculateDamage.outgoing", order: 48, bucket: "conditional", holders: ["player"],
            value: (ctx) => {
              const rank = ctx.holder.learnedNodes.kabal_writ || 0;
              if (!rank || !ctx.creature) return 0;
              const slot = enemySlotForCreature(ctx.state, ctx.creature);
              if (!slot || !slot.priorAbilityUseFlags || !Object.keys(slot.priorAbilityUseFlags).length) return 0;
              return 0.10;
            },
            notes: "Kabal Writ: +10% damage against enemies that have used an ability this fight. priorAbilityUseFlags (combat.js's resolveEnemyActiveAbility) is already set true for every ability a creature successfully selects and is never cleared for this purpose (Final Exchange's own requiresPriorAbilityUse is the only consumer that clears a single key) -- any non-empty bag means 'has cast at least one ability this fight.'",
          }],
        }),
        makeNode({
          id: "null_field", name: "Null Field", tier: 2, maxRank: 2, fork: "nullifier", prereq: "kabal_writ",
          crossTreePrereq: { treeId: "warding", points: 8 },
          ability: {
            cooldown: 5,
            partyBuff: { buffKey: "nullFieldReductionPct", turns: 2, selfPctByRank: [0.15, 0.25], allyPctByRank: [0.15, 0.25] },
          },
          modifiers: [{
            // Bug fix (2 Jan 2027), Bug 78: no explicit `source` here
            // left registerClassTreeModifiers' own default in place --
            // {kind: "passive", id: "null_field"}, which sourceActiveOn
            // checks via holder.passives.includes("null_field"). That's
            // true for the player (the caster, who actually learned the
            // node) but never true for an ally/companion's OWN passives
            // array -- they never learned Null Field themselves, so
            // modifiersForHook filtered this entry out entirely before
            // `value` ever ran, for every ally target despite `holders`
            // already including "ally". Elemental Skin's own identical
            // dual-holder entry (just above) already overrides this
            // with source:{kind:"always"} for exactly this reason --
            // this entry just never got the same override.
            source: { kind: "always" },
            hook: "calculateDamage.incoming", order: 59, bucket: "incomingMitigation", holders: ["player", "ally"],
            value: (ctx) => {
              const bag = ctx.role === "ally" ? (ctx.holder.buffs || {}) : ((ctx.holder.combat && ctx.holder.combat.player.playerBuffs) || {});
              const entry = bag.nullFieldReductionPct;
              if (!entry) return 1;
              const family = damageFamily(ctx.damageType);
              if (family !== "elemental" && family !== "metaphysical") return 1;
              return 1 - entry.amount;
            },
            notes: "Null Field: for 2 rounds, friendlies take 15/25% less elemental/metaphysical damage. 'Metaphysical' reuses DAMAGE_TYPE_FAMILIES.metaphysical verbatim -- the doc's own word already names this existing family. applyPartyBuffKey (combat.js, Kar'Mhal's Rite's War-Chant precedent) writes the same amount to self and every ally via a custom buffKey; this entry's own bag-read mirrors Elemental Skin's dual-holder convention (Warding) exactly.",
          }],
        }),
        makeNode({
          id: "siphon_ward", name: "Siphon Ward", tier: 2, maxRank: 2, fork: "nullifier", prereq: "kabal_writ",
          crossTreePrereq: { treeId: "warding", points: 8 },
          // Bare node: "when Dispel removes a buff, gain a barrier" is
          // read directly off state.learnedNodes.siphon_ward inside
          // Dispel's own dispatch (useTreeUtilityAbility, combat.js's
          // a.dispelEnemy branch) -- see that site's own comment for the
          // "once per cast, not per buff removed" interpretation.
        }),
        makeNode({
          id: "insulated", name: "Insulated", tier: 3, maxRank: 1, fork: "nullifier", prereq: "null_field", immuneTo: ["shocked", "chilled"],
        }),
        makeNode({
          id: "edict_of_silence", name: "Edict of Silence", tier: 4, maxRank: 2, fork: "nullifier", prereq: "insulated",
          ability: {
            cooldown: 6,
            raiseAllEnemyCooldownsByRank: [1, 2],
          },
        }),
        makeNode({
          id: "reflective_counter", name: "Reflective Counter", tier: 2, maxRank: 2, fork: "spellbreaker", prereq: "kabal_writ",
          crossTreePrereq: { treeId: "kabal_discipline", points: 8 },
          // Bare node: "when Counterspell cancels an ability, its user
          // takes 50/80% of that ability's damage" is dispatched inline
          // inside resolveEnemySingleTargetAttempt's own counterspellArmed
          // branch (combat.js) via resolveReflectiveCounter (pipeline.js).
          // Doc ambiguity, flagged: the cancellation fires before any
          // target/hit roll exists for the cancelled ability, so "that
          // ability's damage" is read as its own raw/nominal power
          // (effectiveEnemyAtk + abilityPower, combat.js -- the same
          // pre-mitigation calc actions.js's own ally-target enemy-
          // ability branch already uses), not a mitigated number against
          // a specific defender.
        }),
        makeNode({
          id: "mage_hunter", name: "Mage Hunter", tier: 2, maxRank: 2, fork: "spellbreaker", prereq: "kabal_writ",
          crossTreePrereq: { treeId: "kabal_discipline", points: 8 },
          modifiers: [{
            hook: "calculateDamage.outgoing", order: 48, bucket: "conditional", holders: ["player"],
            value: (ctx) => {
              const rank = ctx.holder.learnedNodes.mage_hunter || 0;
              if (!rank || !ctx.creature) return 0;
              if (!creatureHasElementalOrMetaphysicalAbility(ctx.creature)) return 0;
              return [0, 0.10, 0.20][Math.min(rank, 2)];
            },
            notes: "Mage Hunter: +10/20% damage against enemies whose abilities deal elemental or metaphysical damage. Same 'metaphysical' reading as Null Field's. creatureHasElementalOrMetaphysicalAbility (new, enemyabilities.js) checks the creature's own creature.actives for any ability whose damageType falls in either family -- false for a beast with no actives, matching the doc's own 'most situational... against beasts' callout.",
          }],
        }),
        makeNode({
          id: "quickened_counter", name: "Quickened Counter", tier: 3, maxRank: 1, fork: "spellbreaker", prereq: "reflective_counter",
          // Bare node: "Counterspell's cooldown is 1 round shorter" is
          // read directly off state.learnedNodes.quickened_counter inside
          // resolveTreeUtilityAbilityCooldown (combat.js) -- a flat -1 on
          // top of Counterspell's own per-rank cooldownByRank.
        }),
        makeNode({
          id: "unmaking", name: "Unmaking", tier: 4, maxRank: 2, fork: "spellbreaker", prereq: "quickened_counter",
          ability: {
            cooldown: 6,
            action: {
              name: "Unmaking", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              toHit: "roll", formula: "playerCore", damageType: "fromActiveElement",
              magicPctByRank: [2.00, 2.40],
              appliesRiderChance: 1,
              unmakingConditionalBonus: true,
              onHitChanceEffect: { chance: 1, hookName: "raiseTargetCooldownIfAny" },
              missLine: (state, creature) => [`Your unmaking unravels early -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You speak ${withThe(creature.name, false)}'s undoing, and the air itself seems to agree.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
          modifiers: [{
            hook: "calculateDamage.outgoing", order: 49, bucket: "conditional", holders: ["player"],
            value: (ctx) => {
              if (!(ctx.action && ctx.action.unmakingConditionalBonus) || !ctx.creature) return 0;
              const slot = enemySlotForCreature(ctx.state, ctx.creature);
              const anyOnCooldown = slot && slot.abilityCooldowns && (ctx.creature.actives || []).some((id) => slot.abilityCooldowns[id] > 0);
              return anyOnCooldown ? 0.50 : 0;
            },
            notes: "Unmaking: +50% damage if the target has an ability on cooldown. Scoped to Unmaking's own cast only via ctx.action.unmakingConditionalBonus (same action-level marker convention as Berserker's ctx.action.spendsRage) so this never leaks onto any other player attack. The companion '+2 cooldown' raise (same predicate, read independently since this fires post-damage) lives in raiseTargetCooldownIfAny (actions.js) -- picks the ability with the LEAST remaining cooldown among the target's actives (closest to being available again, so the most worth delaying further), the doc naming only 'an ability' with no stated tie-break; flagged as an interpretation.",
          }],
        }),
      ],
    }),
  ],
  // Bruise class trees (24 Dec): shares the Mage's element riders and
  // active-element switch (classes.js's own isMage: true for Bruise)
  // but none of the Mage's own trees. Prereq/tier shape below mirrors
  // Evocation's own 2/2/3/1 split across tiers 1-4 (18 points total).
  bruise: [
    makeTree({
      id: "wildcasting",
      name: "Wildcasting",
      classId: "bruise",
      kind: "visible",
      nodes: [
        makeNode({
          id: "raw_bolt", name: "Raw Bolt", tier: 1, maxRank: 3,
          ability: {
            cooldown: 2,
            action: {
              name: "Raw Bolt", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              // Bug fix (2 Jan 2027), Bug 89: every Bruise tree-ability
              // action lacked a delivery field entirely, so it fell
              // through as undefined where backRowMeleeOutgoingMultiplier/
              // coverIncomingMitigation (formation.js) check === "melee"
              // -- the one gate Rend the Veil's bypass and Grounding
              // Rift's reduction both key off. Tyler's own ruling:
              // Bruise is a melee-channeled hybrid caster (not a true
              // ranged spellcaster like Mage, which already declares
              // delivery: "spell" on its own basic attack), so its own
              // spells now participate in those same melee-gated
              // mechanics like any other attack, exactly as the doc's
              // "every attack"/"enemies you've hit" wording implies.
              delivery: "melee",
              toHit: "roll", formula: "playerCore", damageType: "fromActiveElement",
              magicPctByRank: [1.20, 1.30, 1.40],
              appliesRiderChance: 1,
              addsWildcastingStrain: 1,
              missLine: (state, creature) => [`Your bolt goes wide — ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [ELEMENTS[state.activeElement].verb(withThe(creature.name, false)) + "."],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "untamed", name: "Untamed", tier: 1, maxRank: 3,
          modifiers: [{
            hook: "calculateDamage.outgoing", order: 46, bucket: "stacking", holders: ["player"],
            value: (ctx) => {
              const rank = ctx.holder.learnedNodes.untamed || 0;
              if (!rank || !ctx.isSpell || !ctx.holder.combat) return 0;
              const strain = currentWildcastingStrain(ctx.holder);
              return strain * [0.04, 0.06, 0.08][Math.min(rank, 3) - 1];
            },
            notes: "Untamed: each point of current Strain adds +4/6/8% spell damage, by rank (the doc's own '+20/30/40% at 5' is the illustrative value at Strain's default cap -- read live and uncapped by this node itself, so Ragged Conduit's own raised cap naturally scales it further; a judgment call, not an ambiguity worth escalating, same category as Volatility's own per-stack reading). Same stacking-bucket shape as Volatility's own live-counter-scaling entry above, mirrored deliberately.",
          }],
        }),
        makeNode({
          id: "wild_surge", name: "Wild Surge", tier: 2, maxRank: 2, prereq: "raw_bolt",
          ability: {
            cooldown: 4,
            action: {
              name: "Wild Surge", actorKinds: ["player"], actionType: "attack", targeting: "packSplash", splashSameRowOnly: true,
              delivery: "melee", // Bug fix (2 Jan 2027), Bug 89: see Raw Bolt's own comment above
              toHit: "roll", formula: "playerCore", damageType: "fromActiveElement",
              magicPctByRank: [0.70, 0.85], splashMagicPctByRank: [0.70, 0.85],
              appliesRiderChance: 1,
              addsWildcastingStrain: 2,
              missLine: (state, creature) => [`Your surge goes wide — ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state) => [`Raw ${ELEMENTS[state.activeElement].name} tears loose across the row, half out of your control.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "hard_lessons", name: "Hard Lessons", tier: 2, maxRank: 2, prereq: "untamed",
          modifiers: [{
            hook: "calculateDamage.incoming", order: 57, bucket: "incomingMitigation", holders: ["player"],
            value: (ctx) => {
              const rank = ctx.holder.learnedNodes.hard_lessons || 0;
              if (!rank || !ctx.holder.combat || !ctx.holder.combat.player.mustSkipNextAction) return 1;
              return 1 - [0.15, 0.30][Math.min(rank, 2) - 1];
            },
            notes: "Hard Lessons: while Exhausted (mustSkipNextAction true -- the same flag Exhaustion's own skip-next-action primitive sets, not a second redundant 'isExhausted' field), take 15/30% less damage, by rank. calculateDamage.incoming entries return a multiplier directly (1 = no change), same convention as Attunement Mastery's own entry.",
          }],
        }),
        makeNode({
          id: "overflow", name: "Overflow", tier: 3, maxRank: 2, prereq: "wild_surge",
          ability: {
            cooldown: 5,
            action: {
              name: "Overflow", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              delivery: "melee", // Bug fix (2 Jan 2027), Bug 89: see Raw Bolt's own comment above
              toHit: "roll", formula: "playerCore", damageType: "fromActiveElement",
              // Base 60% for both ranks; the "+30/40% per Strain spent"
              // half is this cast's own frozen addsStashedMagicPctBonus
              // (useTreeAbility stashes pendingOverflowMagicPctBonus
              // right before this resolves -- see that site's own
              // comment). spendsWildcastingStrain deliberately excludes
              // this from addsWildcastingStrain's own gain path: "spends
              // all Strain without Exhausting you" means this cast adds
              // none of its own.
              magicPctByRank: [0.60, 0.60],
              addsStashedMagicPctBonus: "pendingOverflowMagicPctBonus",
              spendsWildcastingStrain: true,
              appliesRiderChance: 1,
              missLine: (state, creature) => [`Overflow slips from your grasp — ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state) => [`Every scrap of raw ${ELEMENTS[state.activeElement].name} you're holding pours out at once.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "ragged_conduit", name: "Ragged Conduit", tier: 3, maxRank: 2, prereq: "hard_lessons",
          // Bare node: "Exhaustion triggers at 6/7 Strain instead of 5"
          // lives in wildcastingStrainCap (combat.js), which reads
          // learnedNodes.ragged_conduit directly and generically --
          // same "effect lives elsewhere, node stays bare" convention
          // as Deepened Element/Quick Hands.
        }),
        makeNode({
          id: "scattershot", name: "Scattershot", tier: 3, maxRank: 2, prereq: "wild_surge",
          ability: {
            cooldown: 4,
            action: {
              name: "Scattershot", actorKinds: ["player"], actionType: "attack", targeting: "randomBolts", boltCountRange: [3, 5],
              delivery: "melee", // Bug fix (2 Jan 2027), Bug 89: see Raw Bolt's own comment above
              toHit: "roll", formula: "playerCore", damageType: "fromActiveElement",
              magicPctByRank: [0.40, 0.50], splashMagicPctByRank: [0.40, 0.50],
              appliesRiderChance: 0.25,
              addsWildcastingStrain: 1,
              missLine: (state, creature) => [`Your bolts scatter wide — ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state) => [`A wild spray of ${ELEMENTS[state.activeElement].name} bolts leaps from your hands.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "unbound", name: "Unbound", tier: 4, maxRank: 2, prereq: "overflow",
          ability: {
            cooldown: 6,
            // "For 2/3 rounds, Strain has no cap and can't Exhaust you.
            // When it ends, you're Exhausted and Strain resets." The
            // window itself is the same selfTimedField convention
            // Unending Onslaught/Hand of the Kabal already use
            // (turnsByRank, since the duration scales by rank); the
            // expiry side effect lives in beginTurn's own
            // unboundTurnsLeft decrement (combat.js), mirroring
            // avatarOfKnowledgeTurns' own decrement-with-expiry-effect
            // shape. This cast deliberately omits addsWildcastingStrain
            // -- a capstone that temporarily frees you from the cap
            // shouldn't also be feeding the same counter it's disabling.
            selfTimedField: {
              field: "unboundTurnsLeft", turnsByRank: [2, 3],
              message: (turns) => `Your magic spills past every limit — for ${turns} round(s), Strain cannot cap or Exhaust you.`,
            },
          },
        }),
      ],
    }),
    // Slipstream (24 Dec), Bruise's 2nd visible tree. Built on
    // js/engine/formation.js's own Formation/Ambush spec v0.2 step 5
    // position-movement primitives (moveOrSwapPosition/getUnitPosition/
    // oppositeRowPosition), already built and tested anticipating this
    // exact tree by name -- see combat.js's own performPlayerRowChange,
    // the one choke point every row-change source here routes through.
    makeTree({
      id: "slipstream",
      name: "Slipstream",
      classId: "bruise",
      kind: "visible",
      nodes: [
        makeNode({
          id: "quickstep", name: "Quickstep", tier: 1, maxRank: 3,
          // Bare node: "+2/4/6 Speed" lives in flatStatBonusByRank,
          // read generically by treeFlatStatBonus (engine/state.js,
          // now folded into this.speed the same way Kabal Training's
          // own +Magic already is) -- same "effect lives elsewhere,
          // node stays bare" convention Ragged Conduit/Deepened Element
          // use.
          flatStatBonusByRank: { stat: "speed", amountByRank: [2, 4, 6] },
        }),
        makeNode({
          id: "slip", name: "Slip", tier: 1, maxRank: 2, prereq: "quickstep",
          ability: {
            cooldown: 2,
            // Both of Slip's own effects are generic, declared fields,
            // not an action -- this is a utility ability (useTreeUtilityAbility),
            // not an attack. changesRow routes through
            // performPlayerRowChange (combat.js); nextIncomingAttackAccDebuffByRank
            // sets pendingSlipAccDebuffPts, consumed by
            // tree:slipstream:slip_acc_debuff (modifiers.js) the moment
            // the next single-target enemy attack on the player rolls.
            changesRow: true,
            nextIncomingAttackAccDebuffByRank: [25, 35],
          },
        }),
        makeNode({
          id: "fleetfoot_escape", name: "Fleetfoot Escape", tier: 2, maxRank: 2, prereq: "slip",
          // Bare node: "+20/35% chance to flee" lives in
          // fleeChanceBonus (combat.js), read directly by
          // learnedNodes.fleetfoot_escape -- attemptFlee isn't a
          // calculateDamage/stat dispatch, so there's no generic hook
          // to register against; same bare-and-read-elsewhere shape as
          // Quickstep/Blur/Hard to Pin on this same tree.
        }),
        makeNode({
          id: "passing_strike", name: "Passing Strike", tier: 2, maxRank: 3, prereq: "slip",
          ability: {
            cooldown: 3,
            action: {
              name: "Passing Strike", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              delivery: "melee", // Bug fix (2 Jan 2027), Bug 89: see Raw Bolt's own comment above (abilitytrees.js, Wildcasting's raw_bolt)
              toHit: "roll", formula: "playerCore", damageType: "fromActiveElement",
              magicPctByRank: [0.90, 1.00, 1.10],
              appliesRiderChance: 1,
              // "Change rows and cast... as one action" -- the row
              // change itself happens in useTreeAbility's own dispatch,
              // before usePlayerAction resolves the cast (see that
              // site's own comment, combat.js), not declared here.
              changesRow: true,
              missLine: (state, creature) => [`You reposition, but your strike goes wide — ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You slide to the other row and ${ELEMENTS[state.activeElement].verb(withThe(creature.name, false))}.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "first_move", name: "First Move", tier: 3, maxRank: 2, prereq: "fleetfoot_escape",
          // Rank 1's "always act first in round 1" is bare -- lives in
          // buildInitiativeOrder's own firstMoveActsFirst check
          // (combat.js), since actsFirst is conditional on round 1, not
          // just on being learned, which doesn't fit hasModifier's
          // presence-only contract. Rank 2's own "+10% damage that
          // round" is a real, generic calculateDamage.outgoing entry,
          // reading the same actionCounter === 1 condition
          // independently.
          modifiers: [{
            hook: "calculateDamage.outgoing", order: 49, bucket: "conditional", holders: ["player"],
            value: (ctx) => {
              const rank = ctx.holder.learnedNodes.first_move || 0;
              if (rank < 2 || !ctx.holder.combat || ctx.holder.combat.player.actionCounter !== 1) return 0;
              return 0.10;
            },
            notes: "First Move rank 2: +10% damage in round 1 only (actionCounter === 1, the same idiom buildInitiativeOrder's own firstMoveActsFirst check uses) -- independent of whether this specific cast is the one that actually acted first; the doc ties the bonus to the ROUND, not to the act-first effect's own trigger.",
          }],
        }),
        makeNode({
          id: "hard_to_pin", name: "Hard to Pin", tier: 3, maxRank: 1, prereq: "passing_strike", immuneTo: ["rooted", "slowed", "pinned"],
          // Bare node: immuneTo is read generically by learnNode/
          // respecAbilityTrees (engine/abilitytrees.js), the same
          // established convention Unstoppable/Steadfast/Iron Nerve/
          // Hawk's Eye already use.
        }),
        makeNode({
          id: "blur", name: "Blur", tier: 3, maxRank: 3, prereq: "first_move",
          // Bare node: "+10/15/20 Agility for 1 round after you change
          // rows" lives in performPlayerRowChange (combat.js), the one
          // choke point every row-change source calls -- a direct write
          // into playerBuffs.agi, the SAME buff-bag key Evocation's Air
          // rider already uses (Math.max-merged), not a new modifier.
        }),
        makeNode({
          id: "gone_in_the_mist", name: "Gone in the Mist", tier: 4, maxRank: 2, prereq: "blur",
          ability: {
            cooldown: 6,
            // "Concealed for 1/2 rounds (attacking doesn't break it),
            // and you can change rows for free each turn." The window
            // itself is the selfTimedField convention every other
            // capstone here uses; alsoSetsTrueField holds
            // combat.player.concealed true for its duration (cleared on
            // expiry, beginTurn) -- the real Tier 2 item 2 Concealed
            // state, reused exactly, not reimplemented. "Attacking
            // doesn't break it" needs no extra code: the only two
            // things that ever clear .concealed today (a taunt;
            // Aunel's own pendingNextAttackBuff-consumption sites) are
            // both gated on something this cast never sets. The free
            // row change is parser.js's own "shift" verb
            // (useShift, combat.js), gated on goneInTheMistTurnsLeft >
            // 0 -- NOT Slip made free, since Slip's own 2-round
            // cooldown would still block a repeat cast regardless of
            // whether its OWN resolver skipped the turn cost (see
            // useShift's own header for why).
            selfTimedField: {
              field: "goneInTheMistTurnsLeft", turnsByRank: [1, 2],
              message: (turns) => `The mist closes around you -- for ${turns} round(s), you're Concealed, and the ground shifts freely beneath you.`,
            },
            alsoSetsTrueField: "concealed",
          },
        }),
      ],
    }),
    // Hedgecraft (24 Dec), Bruise's 3rd and final visible tree. "Ties
    // the other trees together": Old Tricks reads into Wildcasting's
    // own gainWildcastingStrain (combat.js), Borrowed Element reuses
    // Twin Attunement's grantsSecondaryElementChoice verbatim.
    makeTree({
      id: "hedgecraft",
      name: "Hedgecraft",
      classId: "bruise",
      kind: "visible",
      nodes: [
        makeNode({
          id: "hedge_mending", name: "Hedge Mending", tier: 1, maxRank: 2,
          ability: {
            cooldown: 3,
            // selfOnly (24 Dec, new generic field): "yourself only" --
            // useTreeUtilityAbility's own ally-resolution ("on <name>")
            // is gated on this before it ever parses targetArg for a
            // healFriendly/tempHealthFriendly node, so a player can't
            // redirect this one the way Remedies' own Mending Draught
            // allows. Jury-Rigged Ward (below) is this tree's other
            // user -- the doc's own reasoning: "keep the Bruise a
            // loner and clear of Remedies and Warding."
            selfOnly: true,
            healFriendly: { pctByRank: [0.12, 0.18] },
          },
        }),
        makeNode({
          id: "flash", name: "Flash", tier: 1, maxRank: 2,
          ability: {
            cooldown: 3,
            // inflictOnEnemy (24 Dec, new generic field): a pure
            // status-only utility active with no damage roll at all --
            // genuinely missing until now (every existing attack-shaped
            // inflict rides a damage hit; every existing utility-shaped
            // effect in applyTreeUtilityAbilityEffect is a buff/heal/
            // cleanse/dispel, none a hostile status). Routes through
            // applyEnemyStatus (enemystatus.js), "the one function
            // every enemy-side status application goes through" per
            // its own header -- immunity/boss control resistance are
            // both automatic, no Flash-specific carve-out.
            inflictOnEnemy: { status: "disoriented", turnsByRank: [1, 2] },
          },
        }),
        makeNode({
          id: "purloin", name: "Purloin", tier: 2, maxRank: 2, prereq: "flash",
          ability: {
            cooldown: 4,
            // purloinEnemy (24 Dec, new generic field): "steal one/two
            // ACTIVE self-buffs from an enemy onto yourself." Reuses
            // removeEnemySelfBuff verbatim (Warding's Dispel/Kabal
            // Discipline precedent) rather than a new "copy" primitive
            // -- the doc's own verb is "steal," i.e. the enemy loses
            // it, matching Dispel exactly, just redirected onto the
            // player instead of discarded. Filtered to amount > 0:
            // enemy.selfBuffs also carries an enemy's own SELF-debuffs
            // (Reckless Charge's -Defense, etc., applyEnemySelfModifier's
            // own comment) through the identical array -- stealing one
            // of those would hand the player a debuff, not a buff.
            // Judgment call, not escalated: "one/two" buffs with no
            // stated ordering preference reads as "repeat the single-
            // steal process N times," each pass taking whichever
            // qualifying entry removeEnemySelfBuff's own default
            // (no filterFn beyond the amount check) returns.
            purloinEnemy: { countByRank: [1, 2] },
          },
        }),
        makeNode({
          id: "jury_rigged_ward", name: "Jury-Rigged Ward", tier: 2, maxRank: 2, prereq: "hedge_mending",
          ability: {
            cooldown: 4,
            // selfOnly: see hedge_mending's own comment. No Steady
            // Will-equivalent scaling exists for Bruise and none is
            // added -- a flat grant, "one per friendly, larger
            // applies" already baked into tempHealthFriendly/
            // consumeTempHealthBuffer's own one-buffer-rule semantics.
            selfOnly: true,
            tempHealthFriendly: { pctByRank: [0.10, 0.15] },
          },
        }),
        makeNode({
          id: "scrapper", name: "Scrapper", tier: 2, maxRank: 2, prereq: "hedge_mending",
          modifiers: [{
            hook: "calculateDamage.outgoing", order: 46, bucket: "stacking", holders: ["player"],
            // Scrapper: "+10/20% basic attack damage" -- gated on
            // ctx.action.id === "basic_attack" (getActionDef's own
            // registry id, playerAttack's own `Object.assign({},
            // getActionDef("basic_attack"), ...)`), NOT on ctx.isSpell
            // being false: Hedgecraft/Wildcasting/Slipstream have no
            // physical (non-spell, non-basic) player actives today, but
            // a future one would wrongly get this bonus under an
            // isSpell-only gate. action is newly threaded into the
            // isSpell:false calculateOutgoingMultiplier call's own ctx
            // (pipeline.js) for exactly this read -- a plain object-
            // literal addition, not a new dispatch path.
            value: (ctx) => {
              const rank = ctx.holder.learnedNodes.scrapper || 0;
              if (!rank || !ctx.action || ctx.action.id !== "basic_attack") return null;
              return [0.10, 0.20][Math.min(rank, 2) - 1];
            },
            notes: "Scrapper: +10/20% basic attack damage only, read off ctx.action.id === 'basic_attack' (new, threaded through pipeline.js's own non-spell outgoing-multiplier ctx). stacking bucket, same convention every other flat outgoing-damage-pct passive in this engagement uses.",
          }],
        }),
        makeNode({
          id: "borrowed_element", name: "Borrowed Element", tier: 3, maxRank: 1, prereq: "scrapper",
          // Bare node: "opens a second element (no new attunement)" is
          // grantsSecondaryElementChoice verbatim -- the SAME generic
          // field/flag the Mage's Twin Attunement (tree:kabal_discipline:
          // twin_attunement) already uses, reused rather than
          // duplicated. Already mechanically "no new attunement" by
          // construction: it only ever writes state.secondaryElement,
          // never touching primaryElement or the resist/weak tables.
          // Shares pendingTwinAttunementChoice and the sim's own
          // auto-resolve for it (tools/sim/sim_common.js, commit
          // 0c6fef4) -- no further sim work needed for Borrowed Element
          // because of this reuse.
          grantsSecondaryElementChoice: true,
        }),
        makeNode({
          id: "old_tricks", name: "Old Tricks", tier: 3, maxRank: 2, prereq: "purloin",
          // Bare node: "the first time (rank 1) or first two times
          // (rank 2) you'd become Exhausted each fight, you don't;
          // Strain still resets" lives inside gainWildcastingStrain
          // itself (combat.js), read by learnedNodes.old_tricks the
          // same by-rank lookup Ragged Conduit's own cap-raise already
          // uses in that same function -- no Hedgecraft-side call site,
          // since this modifies WILDCASTING's mechanism, not something
          // Old Tricks itself ever triggers.
        }),
        makeNode({
          id: "patchwork_casting", name: "Patchwork Casting", tier: 3, maxRank: 3, prereq: "jury_rigged_ward",
          modifiers: [{
            hook: "calculateDamage.outgoing", order: 47, bucket: "stacking", holders: ["player"],
            // Patchwork Casting: "+10/15/20% on your next spell after
            // you switch your active element." lastElementSwitchRound
            // === actionCounter is switchActiveElement's own documented
            // signal for "did the player switch for THIS cast?" (combat.js,
            // written specifically anticipating this node by name) --
            // self-expiring with no separate flag, since actionCounter
            // moves on the following cast. isSpell-gated: a switch
            // immediately followed by a basic attack (no element
            // involved) doesn't consume or benefit from it.
            value: (ctx) => {
              const rank = ctx.holder.learnedNodes.patchwork_casting || 0;
              if (!rank || !ctx.isSpell) return null;
              const p = ctx.holder.combat && ctx.holder.combat.player;
              if (!p || p.lastElementSwitchRound !== p.actionCounter) return null;
              return [0.10, 0.15, 0.20][Math.min(rank, 3) - 1];
            },
            notes: "Patchwork Casting: +10/15/20% on the first spell cast after switching active element, read off lastElementSwitchRound === actionCounter (switchActiveElement's own pre-built signal, combat.js). stacking bucket, same convention as Untamed/Scrapper.",
          }],
        }),
        makeNode({
          id: "turn_the_tables", name: "Turn the Tables", tier: 4, maxRank: 2, prereq: "patchwork_casting",
          ability: {
            cooldown: 6,
            // Doc-sanctioned scope decision, not escalated (see the
            // doc's own words: "under watch... its usefulness is
            // judged in the playtest... Fallback if it's too costly:
            // steal every self-buff from every enemy at once"): built
            // as the DAMAGE-ONLY replay of the last enemy ability used
            // against the party this fight, at 60/80% power -- any
            // non-damage side effect the original ability also had
            // (inflict/bonusVsStatus/healOnHitPct/...) is NOT
            // replayed. Full-fidelity replay of an arbitrary enemy
            // ability's COMPLETE effect set would need new per-ability
            // engine code (a second resolver matching every one of
            // resolveEnemyActiveAbility's own fields), crossing this
            // engagement's own "no new per-ability engine code" rule;
            // this keeps the capstone inside existing primitives
            // (addsStashedMagicPctBonus, the fromElementChoice-style
            // damageType sentinel chain) at the cost of the non-damage
            // half of "casts it back." Flagged plainly in this commit
            // for Tyler's own playtest judgment, per the doc's explicit
            // invitation to adjust.
            action: {
              name: "Turn the Tables", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              delivery: "melee", // Bug fix (2 Jan 2027), Bug 89: see Raw Bolt's own comment above (abilitytrees.js, Wildcasting's raw_bolt)
              toHit: "roll", formula: "playerCore", damageType: "fromLastTurnedAbility",
              // Base magicPctByRank stays 0 -- the real number comes
              // entirely from the stash below (turnsTheTables reads
              // the captured ability's own dmgMult, which this node's
              // static data has no way to know ahead of time).
              magicPctByRank: [0, 0],
              addsStashedMagicPctBonus: "pendingTurnTheTablesMagicPctBonus",
              turnsTheTables: { magicPctByRank: [0.60, 0.80] },
              missLine: (state, creature) => [`Your stolen gambit goes wide — ${withThe(creature.name, false)} isn't where you expected.`],
              flavorLine: (state, creature) => [`You hurl ${withThe(creature.name, false)}'s own trick back at it.`],
              onHitEffectsForm: "gated",
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
      ],
    }),
    // Necromancer (24 Dec, secret): "raising the dead under the
    // bestiary's rules." unlock/attunementAtTier/kind copied verbatim
    // from Offerendi's own precedent (makeTree, abilitytrees.js) --
    // same discovery-unlock shape, same tier-3 attunement-switch
    // mechanism (ATTUNEMENT_ONLY_ELEMENTS.necrotic, elements.js, and
    // damagetypes.js's own pre-built necrotic/divine resist-weak pair),
    // same respec restoration path. No element rider (fixed Necrotic
    // damage, never state.activeElement-derived) -- the one structural
    // difference from every Wildcasting/Kabal Discipline spell, closer
    // to Toxins' own fixed-damage-type actives.
    makeTree({
      id: "necromancer",
      name: "Necromancer",
      classId: "bruise",
      kind: "secret",
      unlock: { type: "discovery" },
      attunementAtTier: { tier: 3, element: "necrotic" },
      nodes: [
        makeNode({
          id: "withering_touch", name: "Withering Touch", tier: 1, maxRank: 2,
          ability: {
            cooldown: 2,
            action: {
              name: "Withering Touch", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              delivery: "melee", // Bug fix (2 Jan 2027), Bug 89: see Raw Bolt's own comment above (abilitytrees.js, Wildcasting's raw_bolt)
              toHit: "roll", formula: "playerCore", damageType: "necrotic",
              magicPctByRank: [1.10, 1.30],
              onHitChanceEffect: { chance: 1, hookName: "inflictStatusOnHit", statusId: "blight" },
              missLine: (state, creature) => [`Your withering grip finds nothing but air -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`Your hand withers with grave-cold rot as you press it against ${withThe(creature.name, false)}.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({
          id: "grave_learning", name: "Grave Learning", tier: 1, maxRank: 3,
          modifiers: [{
            hook: "calculateDamage.outgoing", order: 46, bucket: "conditional", holders: ["player"],
            value: (ctx) => {
              const rank = ctx.holder.learnedNodes.grave_learning || 0;
              if (!rank || ctx.damageType !== "necrotic") return 0;
              return [0.05, 0.10, 0.15][Math.min(rank, 3) - 1];
            },
            notes: "Grave Learning: +5/10/15% Necrotic damage, gated on ctx.damageType (the hit's resolved damage type, same field tagValueOverride/dmgTagMultiplierForAttacker already read) rather than any action id list -- applies to Withering Touch and Rot alike, and to anything else Necrotic a future tree touch might add.",
          }],
        }),
        makeNode({
          id: "raise_sul_keth", name: "Raise Sul-Keth", tier: 2, maxRank: 2, prereq: "withering_touch",
          ability: {
            oncePerFight: true,
            raiseSkeletonFromCorpse: { healthPctByRank: [0.40, 0.55], atkPctByRank: [0.30, 0.40] },
          },
        }),
        makeNode({
          id: "old_ways", name: "Old Ways", tier: 2, maxRank: 2, prereq: "grave_learning",
          modifiers: [{
            hook: "calculateDamage.tags", order: 51, bucket: "conditional", holders: ["player"],
            value: (ctx) => {
              const rank = ctx.holder.learnedNodes.old_ways || 0;
              if (!rank || ctx.tag !== "resist" || ctx.damageType !== "necrotic") return null;
              const lessPct = [0.20, 0.40][Math.min(rank, 2) - 1];
              return 0.5 + 0.5 * lessPct;
            },
            notes: "Old Ways: your Necrotic damage ignores 20/40% of Necrotic resistance -- Trained Penetration's own exact mechanism (Kabal Discipline), scoped to ctx.damageType === \"necrotic\" instead of \"your element\" (necrotic is never state.activeElement-derived, so this can't reuse that node's own 'whatever element I'm casting' framing). order 51 (one past Trained Penetration's own 50) since calculateDamage.tags' dispatcher reads the FIRST matching numeric entry -- both are damageType-exclusive so order between them never actually matters, but keeping each tree's own tags entries monotonic avoids surprising a future reader.",
          }],
        }),
        makeNode({
          id: "sigil_bone", name: "Sigil Bone", tier: 3, maxRank: 2, prereq: "raise_sul_keth",
          modifiers: [{
            // Bug fix (2 Jan 2027), Bug 96: see Reinforced Carvings' own
            // identical fix/comment above -- same holders:["ally"]
            // entry, same default source:{kind:"passive"} that can
            // never match an ally/summon holder's own (nonexistent)
            // passives array.
            source: { kind: "always" },
            hook: "calculateDamage.incoming", order: 58, bucket: "incomingMitigation", holders: ["ally"],
            value: (ctx) => {
              if (!ctx.holder.summon || ctx.holder.summonKind !== "skeleton" || ctx.holder.owner !== "player") return 1;
              const rank = (ctx.state.learnedNodes && ctx.state.learnedNodes.sigil_bone) || 0;
              if (!rank) return 1;
              return 1 - [0.15, 0.25][Math.min(rank, 2) - 1];
            },
            notes: "Sigil Bone: your skeletons take 15/25% less damage. holders:[\"ally\"] only (a skeleton is a state.party entry, never the player) -- Elemental Skin's own dual-holder incoming-mitigation entry is the precedent for ctx.holder being the raw ally/summon record here, with ctx.state.learnedNodes read directly since a summon has no learnedNodes of its own.",
          }],
        }),
        makeNode({
          id: "rot", name: "Rot", tier: 3, maxRank: 2, prereq: "old_ways",
          ability: {
            cooldown: 4,
            inflictOnEnemyRow: { statusesByRank: [["blight"], ["blight", "corpse_rot"]] },
          },
        }),
        makeNode({
          id: "bone_burst", name: "Bone Burst", tier: 3, maxRank: 1, prereq: "sigil_bone",
          // Bare node: triggerBoneBurstIfSkeletonFell (combat.js,
          // destroySummon's own hook point) reads state.learnedNodes.
          // bone_burst directly -- Old Tricks' (Hedgecraft) own "bare
          // node, no ability/modifiers field at all" precedent.
        }),
        makeNode({
          id: "ossuary", name: "Ossuary", tier: 4, maxRank: 2, prereq: "bone_burst",
          ability: {
            cooldown: 6,
            raiseSkeletonsFromAllCorpses: { maxCount: 3, expiresInRounds: 3, healthPctByRank: [0.50, 0.70], atkPctByRank: [0.50, 0.70] },
          },
        }),
      ],
    }),
    // Old Magic (24 Dec, advanced): "the Bruise who never fully stopped
    // being a Mage" -- a hybrid tree pulling actual elemental casting
    // back into a melee-first kit. Root(2) + Echoes(4) + Scholar's
    // Grip(4) = 10 nodes, same {3:7, 4:8} sparse tierGates override
    // Berserker's own first advanced tree established for a ~10-point
    // tree with a tier-4 capstone.
    makeTree({
      id: "old_magic",
      name: "Old Magic",
      classId: "bruise",
      kind: "advanced",
      unlock: { type: "advanced", storyFlag: "old_magic_awakening", baseTrees: ["wildcasting", "hedgecraft"], basePoints: 8 },
      tierGates: { 3: 7, 4: 8 },
      nodes: [
        // Flicker of the Old Ways: the 15% chance + resolveOldMagicElementalProc
        // dispatch itself lives in pipeline.js's calculateDamagePlayerActor
        // (gated on action.damageType !== "fromActiveElement" -- every
        // melee/physical hit, not just the basic attack specifically,
        // since Scholar's Grip's own Improvised Rune is ALSO a melee-
        // type action this should be able to proc off of in principle;
        // bare node, same "no ability/modifiers field, read by id
        // elsewhere" precedent Old Tricks/Bone Burst already use).
        makeNode({ id: "flicker_of_the_old_ways", name: "Flicker of the Old Ways", tier: 1, maxRank: 1 }),
        makeNode({ id: "latent_reservoir", name: "Latent Reservoir", tier: 1, maxRank: 2 }),
        // Recollection: a TREE UTILITY ability (useTreeUtilityAbility/
        // applyTreeUtilityAbilityEffect), not a normal attack action --
        // its own damage depends on state.combat.player.lastElementalAbilityUsed,
        // read fresh at cast time, which a static action object (evaluated
        // once when this file loads) can't express the way Turn the
        // Tables' own fromLastTurnedAbility sentinel reads a single
        // stashed NUMBER, not a full replayed hit. "No cost" is read as
        // "no Strain/resource cost" (addsWildcastingStrain simply has
        // nothing to omit here), NOT a free action -- it still consumes
        // the player's own turn and rolls a normal cooldown, the same
        // reading every other cooldown-gated active in this series gets
        // by default; flagged as the doc's own wording could also mean
        // "doesn't use your turn," which would need ability.freeAction
        // instead.
        makeNode({
          id: "recollection", name: "Recollection", tier: 2, maxRank: 2, prereq: "flicker_of_the_old_ways", fork: "echoes",
          crossTreePrereq: { treeId: "wildcasting", points: 8 },
          ability: { cooldown: 4, recollectsLastElementalAbility: { pctByRank: [0.60, 0.75] } },
        }),
        makeNode({
          id: "twin_casting", name: "Twin Casting", tier: 2, maxRank: 2, prereq: "flicker_of_the_old_ways", fork: "echoes",
          crossTreePrereq: { treeId: "wildcasting", points: 8 },
        }),
        makeNode({
          id: "arcane_bleed", name: "Arcane Bleed", tier: 2, maxRank: 2, prereq: "flicker_of_the_old_ways", fork: "echoes",
          crossTreePrereq: { treeId: "wildcasting", points: 8 },
        }),
        // Grand Recollection (capstone): "recast your last THREE
        // DISTINCT element-dealing abilities, each at 50% effect" --
        // reads lastElementalAbilitiesUsed's own history list (up to
        // 3 entries, already deduped by name at write time) rather
        // than a single stashed ability; a fight where fewer than 3
        // distinct elemental abilities have landed yet simply replays
        // however many the history actually holds (0-2), same
        // "resolves safely, just for less" posture Turn the Tables'
        // own "nothing captured yet" case already established --
        // flagged rather than treating a short history as an error.
        makeNode({
          id: "grand_recollection", name: "Grand Recollection", tier: 4, maxRank: 1, prereq: "recollection", fork: "echoes",
          ability: { cooldown: 6, recollectsLastThreeElementalAbilities: { pct: 0.50 } },
        }),
        makeNode({
          id: "battle_scholar", name: "Battle Scholar", tier: 2, maxRank: 2, prereq: "latent_reservoir", fork: "scholars_grip",
          crossTreePrereq: { treeId: "hedgecraft", points: 8 },
        }),
        makeNode({
          id: "improvised_rune", name: "Improvised Rune", tier: 2, maxRank: 2, prereq: "latent_reservoir", fork: "scholars_grip",
          crossTreePrereq: { treeId: "hedgecraft", points: 8 },
          ability: {
            cooldown: 3,
            action: {
              name: "Improvised Rune", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              delivery: "melee", // Bug fix (2 Jan 2027), Bug 89: see Raw Bolt's own comment above (abilitytrees.js, Wildcasting's raw_bolt)
              toHit: "roll", formula: "playerCore", damageType: "physical",
              atkPctByRank: [1.0, 1.0],
              oldMagicRunePctByRank: [0.50, 0.70],
              missLine: (state, creature) => [`You scrawl at the air, but the rune never catches -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You carve a hasty rune into your weapon's edge and strike ${withThe(creature.name, false)}.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        makeNode({ id: "waste_not", name: "Waste Not", tier: 3, maxRank: 2, prereq: "improvised_rune", fork: "scholars_grip" }),
        makeNode({ id: "unified_theory", name: "Unified Theory", tier: 4, maxRank: 2, prereq: "waste_not", fork: "scholars_grip" }),
      ],
    }),
    // Riftwalker (24 Dec, Bruise's second advanced tree): a positioning/
    // mobility tree built on top of Slipstream (Severance fork) and
    // Hedgecraft (Anchor Breaker fork), same unlock shape Juggernaut
    // already established -- advanced:OR-gated at the tree level
    // (baseTrees: either Slipstream or Hedgecraft at 8 points unlocks
    // the tree), AND-gated per branch (crossTreePrereq on each branch's
    // own tier-2 pair, pointing at ONE specific base tree per branch,
    // not the OR). tierGates {3:7, 4:8}, the standard ~10-point shape.
    makeTree({
      id: "riftwalker",
      name: "Riftwalker",
      classId: "bruise",
      kind: "advanced",
      unlock: { type: "advanced", storyFlag: "riftwalker_awakening", baseTrees: ["slipstream", "hedgecraft"], basePoints: 8 },
      // Tier 2's own default gate (TREE_TIER_GATES, abilitytrees.js) is
      // 3 points, but this tree's tier 1 is only step_between(1) +
      // untouchable_footing(1) = 2 -- both doc-specified as single,
      // flat-value nodes with no stated second rank, unlike Old Magic's
      // own tier 1 (flicker_of_the_old_ways(1) + latent_reservoir(2) =
      // 3, clearing the default with no override needed). Overridden
      // down to 2 here rather than inventing a fictional rank-2 effect
      // for either node just to hit the default -- a structural fix,
      // not an ability-text one.
      //
      // Tier 3/4 gates corrected from 7/8 to 5/6 (24 Dec, alongside the
      // canLearnNode fork-lock fix, this file's own header comment):
      // 7/8 assumed a player could mix points across BOTH forks to
      // clear a gate (root 2 + a few points from each side), which
      // canLearnNode's fork-lock -- once actually enforced, see that
      // fix -- makes impossible. Checked per-fork, maxing root + every
      // reachable tier-2 node WITHIN ONE fork tops out at 6 points for
      // Severance (root 2 + rift_strike 2 + momentary_absence 2) and 5
      // for Anchor Breaker (root 2 + severing_cut 1 + grounding_rift 2)
      // -- a 7-point tier-3 gate was unreachable by EITHER fork alone.
      // 5 is the smaller fork's own ceiling, so both forks can always
      // clear tier 3 with room to spare in Severance's case. Tier 4 at
      // 6 is the same reasoning one tier up (Anchor Breaker's own
      // total through tier 3 -- root 2 + tier2 3 + echo_of_elsewhere 1
      // -- is exactly 6; Severance reaches 8, comfortably above it).
      tierGates: { 2: 2, 3: 5, 4: 6 },
      nodes: [
        // Step Between: "swap positions with any ally instantly, free
        // action." Pure reuse of moveOrSwapPosition (formation.js) --
        // it already swaps the mover with WHOEVER occupies the target
        // position, ally included, via its own occupant lookup -- so
        // this needs zero new position-math, just resolving the named
        // ally and routing through applyTreeUtilityAbilityEffect's own
        // a.stepBetween branch (combat.js). Cooldown 2, same as Slip's
        // own closest-comparable free position-change utility -- the
        // doc's own "free action" wording says nothing about a
        // cooldown either way, flagged as an assumption rather than
        // guessed silently as "none."
        // Both tier-1 nodes are the doc's own shared "Root" branch --
        // available regardless of which fork a point eventually
        // commits to, the same fork:null convention every other
        // advanced tree's own Root nodes already use (Berserker's
        // Rising Rage/Frenzy, Juggernaut's Iron Hide/Immovable, etc.).
        // Previously mistagged fork:"severance"/"anchor_breaker" --
        // harmless while canLearnNode's own fork-lock was silently
        // broken (see that function's own header, this file), but
        // would have locked a player out of the OTHER root node the
        // moment either was learned once that bug was fixed. Found
        // and fixed alongside that fix (24 Dec).
        makeNode({
          id: "step_between", name: "Step Between", tier: 1, maxRank: 1, fork: null,
          ability: { cooldown: 2, freeAction: true, stepBetween: true },
        }),
        // Untouchable Footing: "+10% Dodge while in the back row." A
        // single flat value, no stated rank progression (maxRank 1) --
        // live-read off combat.player.position every time stat.dodgeChance
        // is aggregated, same tree:riftwalker:untouchable_footing entry
        // (modifiers.js).
        makeNode({ id: "untouchable_footing", name: "Untouchable Footing", tier: 1, maxRank: 1, fork: null }),
        // Rift Strike: "blink behind the target and strike for 150%/175%
        // Attack; cannot be countered." atkPctByRank is the standard
        // "this active deals X% Attack as its own hit" field (Bull
        // Rush's own precedent); cannotBeCountered merges onto
        // pendingNextAttackBuff (combat.js's useTreeAbility, right
        // before the cast resolves) -- the SAME slot Predator's Way's
        // Aunel already writes, this engine's only two
        // enemy-counters-the-player mechanisms (riposteCounterOnPlayer/
        // arenaRiposteCounterOnPlayer) both read. Inherits whatever
        // limitation already exists there for Aunel, rather than a new,
        // separate mechanism -- flagged in this tree's own commit
        // message, not fixed here (pre-existing Scout code, out of
        // scope for this tree).
        makeNode({
          id: "rift_strike", name: "Rift Strike", tier: 2, maxRank: 2, prereq: "step_between", fork: "severance",
          crossTreePrereq: { treeId: "slipstream", points: 8 },
          ability: {
            cooldown: 4,
            action: {
              name: "Rift Strike", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              delivery: "melee", // Bug fix (2 Jan 2027), Bug 89: see Raw Bolt's own comment above (abilitytrees.js, Wildcasting's raw_bolt)
              toHit: "roll", formula: "playerCore", damageType: "physical",
              atkPctByRank: [1.5, 1.75],
              cannotBeCountered: true,
              missLine: (state, creature) => [`You blink -- and land nowhere near ${withThe(creature.name, false)}.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You blink behind ${withThe(creature.name, false)} and strike from where they never see you coming.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        // Momentary Absence: "20%/35% chance to avoid any single attack
        // entirely." Pure reuse of rollToHit.defender's own 'miss'
        // phase (blockFlatChance, the same primitive Guided Footsteps/
        // Blessing of Freedom already use) -- zero new primitive code,
        // see tree:riftwalker:momentary_absence_r1/_r2 (modifiers.js).
        makeNode({
          id: "momentary_absence", name: "Momentary Absence", tier: 2, maxRank: 2, prereq: "step_between", fork: "severance",
          crossTreePrereq: { treeId: "slipstream", points: 8 },
        }),
        // Parting Shot: "whenever you change row or position, your
        // next attack gains +15%/25% crit chance." Trigger lives in
        // combat.js's notifyPlayerPositionChanged, called from BOTH
        // performPlayerRowChange (every existing row-change source:
        // Slip, Passing Strike, Gone in the Mist) and Step Between's
        // own handler -- the doc's own trigger is "row OR position,"
        // not "Slip specifically." Reader/consumer: tree:riftwalker:
        // parting_shot (modifiers.js, stat.critChance).
        makeNode({ id: "parting_shot", name: "Parting Shot", tier: 3, maxRank: 2, prereq: "rift_strike", fork: "severance" }),
        // Unbound Step (capstone): "this round, act twice, ignoring row
        // and position restrictions entirely." Genuinely new engine
        // territory -- nothing in this engine grants a second action in
        // the same round today (confirmed via exhaustive grep for
        // extraAction/actAgain/secondAction/bonusAction/turnTaken = false,
        // all zero matches). unboundStepPendingExtraAction
        // short-circuits resolveSpeedInitiative's entire round-boundary
        // body (combat.js) for the FIRST of the two actions only, so
        // the round genuinely hasn't ended and the player is simply
        // prompted again; the SAME flag doubles as the "ignores
        // position restrictions" bypass for backRowMeleeOutgoingMultiplier
        // (formation.js) for that one round. Doc ambiguity, flagged
        // rather than guessed: rank 1 and rank 2's own effect text is
        // IDENTICAL ("act twice...") with no stated numeric difference
        // between ranks -- same convention Master of Shadows
        // (Nightblade) already established for an identical-text
        // rank 1/2 capstone, so maxRank 2 is kept for consistency with
        // that precedent, not because a mechanical difference was found.
        makeNode({
          id: "unbound_step", name: "Unbound Step", tier: 4, maxRank: 2, prereq: "parting_shot", fork: "severance",
          ability: { cooldown: 5, unboundStep: true },
        }),
        // Severing Cut: "deals Hedgecraft-type damage and strips one
        // buff from the target. Active, no cooldown." "Hedgecraft-type
        // damage" is read as physical (Hedgecraft's own basic kit is a
        // melee/improvised-weapon tree, no other damage type is ever
        // attributed to it) -- flagged as an interpretation rather than
        // a literal engine damage-type name, since the doc doesn't
        // define the term. onHitChanceEffect/PIPELINE_HOOKS is Bull
        // Rush's own exact precedent for bolting an unconditional
        // on-hit effect onto a damage-dealing action; the hook itself
        // (riftwalkerSeveringCut, actions.js) calls removeEnemySelfBuff
        // (combat.js, the same primitive Mage's Dispel node already
        // uses) directly -- no new registry modifier needed. No
        // cooldown field at all, per the doc's own "no cooldown."
        makeNode({
          id: "severing_cut", name: "Severing Cut", tier: 2, maxRank: 1, fork: "anchor_breaker",
          prereq: "untouchable_footing",
          crossTreePrereq: { treeId: "hedgecraft", points: 8 },
          ability: {
            action: {
              name: "Severing Cut", actorKinds: ["player"], actionType: "attack", targeting: "singleEnemy",
              delivery: "melee", // Bug fix (2 Jan 2027), Bug 89: see Raw Bolt's own comment above (abilitytrees.js, Wildcasting's raw_bolt)
              toHit: "roll", formula: "playerCore", damageType: "physical",
              atkPctByRank: [1.0, 1.0],
              onHitChanceEffect: { chance: 1, hookName: "riftwalkerSeveringCut" },
              missLine: (state, creature) => [`Your cut goes wide -- ${withThe(creature.name, false)} isn't where you expected.`, ...riposteCounterOnPlayer(state, creature)],
              missProvokesRiposte: true,
              flavorLine: (state, creature) => [`You carve a severing cut across ${withThe(creature.name, false)}.`],
              onHitEffectsForm: "gated",
              arenaRiposte: true,
              runsLowHealthChecks: true,
              followupForm: "gated",
            },
          },
        }),
        // Grounding Rift: "enemies you've hit this fight have their own
        // position-based bonuses reduced 20%/35%." Confirmed NOT a
        // no-op against coverIncomingMitigation (formation.js) -- the
        // one real enemy-side position bonus in this engine, applied
        // at pipeline.js's own rollPlayerDamageCoreForPipeline (see
        // that function's own comment for the multiplicative reduction
        // and the on-hit marker it sets on the enemy slot).
        makeNode({
          id: "grounding_rift", name: "Grounding Rift", tier: 2, maxRank: 2, fork: "anchor_breaker",
          prereq: "untouchable_footing",
          crossTreePrereq: { treeId: "hedgecraft", points: 8 },
        }),
        // Echo of Elsewhere: "when you dodge, a phantom copy retaliates
        // for 30% of your Attack." Wires the first real dispatch of
        // applyAndReact.onMiss (declared in MOD_HOOKS, modifiers.js,
        // never fired before this tree) from resolveEnemyAttackOnPlayer's
        // own miss branch (pipeline.js) -- deliberately NOT
        // applyAndReact.onZeroDamage/onEvade (both scoped only to the
        // player's own retaliation-after-attacking chain, unrelated to
        // a regular incoming miss) -- plus reflectDamageToAttacker
        // (Tier 2 item 10's own primitive) for the actual counter-hit.
        makeNode({ id: "echo_of_elsewhere", name: "Echo of Elsewhere", tier: 3, maxRank: 1, prereq: "grounding_rift", fork: "anchor_breaker" }),
        // Rend the Veil (capstone): "for 3 rounds, every attack ignores
        // row and position restrictions entirely." The standard
        // selfTimedField shape (Brace for Impact's own precedent) --
        // rendTheVeilTurns is read directly by backRowMeleeOutgoingMultiplier's
        // own new bypass (formation.js), confirmed NOT a no-op: this
        // penalty is the ONLY restriction anywhere that blocks or
        // penalizes a player's own attack by row/position (confirmed
        // via exhaustive grep -- no other player-side row/position
        // restriction exists in the engine), so bypassing it fully
        // satisfies the doc's wording, mirroring Lancer's own Long
        // Reach precedent exactly (same function, same shape, just
        // without Long Reach's own weapon-category restriction).
        makeNode({
          id: "rend_the_veil", name: "Rend the Veil", tier: 4, maxRank: 1, prereq: "echo_of_elsewhere", fork: "anchor_breaker",
          ability: { cooldown: 6, selfTimedField: { field: "rendTheVeilTurns", turns: 3, message: () => "The veil between positions tears open -- for a moment, where you stand no longer matters." } },
        }),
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
// Finds a node by id across every tree for a class, without needing
// to already know which tree it's in -- referenceKnows (tools/sim/
// sim_common.js) uses this to tell a tree-granted ability apart from
// the knowledgeReq-gated ones it already checks.
function findClassTreeNode(classId, nodeId) {
  for (const tree of getClassTrees(classId)) {
    const node = tree.nodes.find((n) => n.id === nodeId);
    if (node) return node;
  }
  return null;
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

// Bulwark (23 Dec): getActionDef (js/data/actions.js) needs to resolve
// a tree-granted active by id alone -- it has no classId in scope (an
// action id is just a string key), the same way
// ELEMENT_ABILITIES is looked up today. Node ids
// are unique across every class already (the naming audit, M8, would
// catch a same-id node before this could ever see two candidates), so
// a flat scan is safe -- this never returns more than one match in
// practice.
function findAnyClassTreeNode(nodeId) {
  for (const { node } of allClassTreeNodes()) {
    if (node.id === nodeId) return node;
  }
  return null;
}

// Berserker's Frenzy (24 Dec): "no abilities from other trees" needs to
// know which TREE a learned node belongs to, not just the node itself
// -- findAnyClassTreeNode's own loop widened one step further rather
// than duplicated, same generic "search every class tree's node list"
// shape.
function findTreeIdForNode(nodeId) {
  for (const { tree, node } of allClassTreeNodes()) {
    if (node.id === nodeId) return tree.id;
  }
  return null;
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
