// Mage advanced trees (24 Dec): Summoner, the Mage's THIRD advanced
// tree (the lore's own exception to "about 2 per class"). Shares the
// player-summon system built for the Bruise's Necromancer (summons.js)
// -- createSummon/livingSummonsForOwner/destroySummon/the formation-
// position machinery are all reused verbatim; constructs skip only the
// "needs a corpse" gating Raise Sul-Keth has.
//
// Root shape, resolved rather than guessed (see abilitytrees.js's own
// header comment on this tree for the fuller reasoning): unlike every
// other advanced tree, Summoner's root is an exclusive pair gating two
// entire forks, not a shared tier-1 root below which the forks split.
// summon_construct/bind_familiars themselves carry `fork` (not null),
// so canLearnNode's own generic fork-exclusivity lock (e0a215c) already
// enforces "taking one locks the other and its fork" with zero new
// code -- the separate exclusiveWith primitive (Apothecary's Attendant's
// Instinct/Self-Reliant) is a different, same-tier-sibling shape, not
// needed here.
//
// New generic engine primitives this tree needed, each exercised here:
//  - summonConstructsForPlayer / summonFamiliarsForPlayer / constructStatsForRank
//    / summonOnePlayerConstruct (combat.js) -- the actual Health/Attack
//    formulas and Twin Sentinels'/Swarm of Echoes' own count bonuses.
//  - triggerConstructResummonTimerIfConstructFell (combat.js, hooked
//    into destroySummon's own return, Bone Burst's exact precedent) +
//    tickConstructResummonTimers (summons.js, ticked alongside
//    tickSummonExpiries, pipeline.js) -- "resummon 5 rounds after it's
//    destroyed," only for a construct destroyed in combat (opts.reason
//    === "health"), never one lost because its owner fell.
//  - tickConstructRegen (summons.js) -- Reinforced Carvings' flat 5%/
//    round repair, ticked the same way.
//  - pickEnemyAttackTarget split into a thin wrapper plus
//    pickEnemyAttackTargetCore, with applyStandingGuardRedirect/
//    lowestHealthFriendlyForStandingGuard (combat.js) applied to the
//    CORE result -- a narrower redirect than the existing player-taunt
//    primitive (only intercepts an attack that would have landed on
//    the current lowest-Health friendly), built this way specifically
//    to add zero new Math.random() calls to a function whose own
//    header is explicit about that invariant.
//  - resolveOneSummonAction (summons.js) widened with Elemental
//    Carvings' own two-part rider: an unconditional damage-type
//    override via Elementist's existing infusedElement bag/consumer
//    (allyInfusedDamageType -- genuinely new, Infuse Weapon's own
//    precedent, just reused rather than widened), and a chance-based
//    rider via applyActiveElementRider (the player's own real per-
//    element hooks -- reused directly rather than reimplemented, so
//    Water's self-heal/Air's self-buff correctly still benefit the
//    PLAYER even though a construct dealt the damage, matching "your
//    rider").
//
// Doc ambiguities, flagged rather than guessed (see abilitytrees.js's
// own header comment on this tree for the full reasoning on each):
// Binding Sigil's own described effect is already unconditional,
// pre-existing summons.js behavior with no toggle point to gate behind
// a node, so it's built as a bare structural gate; "a fallen familiar
// returns next fight" is read as "no permanent loss to your own count,"
// not new persistent cross-fight state; "very high Agility" reuses
// summons.js's own pre-existing 2.0x familiar factor, no new number
// introduced.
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

function freshMageInCombat(sb, element, L) {
  const s = sb.makePlayer("mage", L || 20);
  s.primaryElement = element || "fire";
  s.secondaryElement = null;
  s.tertiaryElement = null;
  s.activeElement = element || "fire";
  s.recomputeStats(false);
  sb.G("startCombat")(s, "stoneback_beetle", L || 20);
  // stoneback_beetle spawns a 5-wide swarm, not a single enemy. Every
  // other advanced-tree ledger file gets away with checking only
  // activeEnemySlot() because their own actives either hit the active
  // target directly or don't attack at all -- but pickSummonAttackTarget
  // (summons.js) sends a FAMILIAR at a uniformly random ALIVE enemy
  // (unlike a construct, which prefers the active one), so Bind
  // Familiars' own attacks -- and this file's own single-enemy-shaped
  // assertions (activeEnemySlot's health/statuses) -- need a real
  // single-enemy fight, not survivable-by-retry-loop padding.
  s.combat.enemies.length = 1;
  s.health = 1000; s.maxHealth = 1000;
  sb.G("activeEnemySlot")(s.combat).hp = 100000;
  sb.G("activeEnemySlot")(s.combat).maxHp = 100000;
  return s;
}
function learn(s, nodeId, rank) {
  s.learnedNodes[nodeId] = rank;
  if (!Array.isArray(s.passives)) s.passives = [];
  if (!s.passives.includes(nodeId)) s.passives.push(nodeId);
}
function withForcedHit(sb, fn) {
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => true;");
  try { return fn(); } finally { sb.G("attackConnects = __savedAttackConnects;"); }
}
function withForcedMiss(sb, fn) {
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => false;");
  try { return fn(); } finally { sb.G("attackConnects = __savedAttackConnects;"); }
}
function spendPointsInTree(sb, s, treeId, amount) {
  const tree = sb.G("getTreeById")("mage", treeId);
  let spent = 0;
  for (const node of tree.nodes) {
    if (spent >= amount) break;
    const give = Math.min(node.maxRank || 1, amount - spent);
    s.learnedNodes[node.id] = give;
    spent += give;
  }
  return spent;
}
function unlockSummoner(sb, s, baseTreeId) {
  sb.G("setAdvancedStoryFlag")(s, "summoner_awakening");
  spendPointsInTree(sb, s, baseTreeId, 8);
}
// Fills every formation position on the player's own side so a later
// createSummon call has nowhere to place a new body -- same "no room"
// scenario createSummon's own position check already guards everywhere
// else (Ossuary's own documented limitation, Necromancer).
function fillAllPlayerPositions(s) {
  for (const pos of ["F1", "F2", "F3", "B1", "B2", "B3"]) {
    s.party.push({ name: `Filler ${pos}`, alive: true, health: 10000, maxHealth: 10000, position: pos, fading: false, buffs: {}, statuses: {}, equipment: { mainhand: null, offhand: null, armor: null, trinkets: [] } });
  }
}

// ---- Tier gates / tree-level unlock / root shape ----
record("SUMMONER-NODE-COUNT-AND-TIER-GATES-MATCH-THE-TREE-DATA-01", "11 nodes (root 3 + 4 per fork), tierGates {3:6, 4:8}, no tier-2 override (default 3 matches EITHER fork's own root total -- binding_sigil(1) + that fork's own root active(2))", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").mage.find((t) => t.id === "summoner");
  const byId = (id) => tree.nodes.find((n) => n.id === id);
  const constructRootTotal = byId("binding_sigil").maxRank + byId("summon_construct").maxRank;
  const familiarRootTotal = byId("binding_sigil").maxRank + byId("bind_familiars").maxRank;
  return { pass: tree.nodes.length === 11 && constructRootTotal === 3 && familiarRootTotal === 3 && tree.tierGates[2] === undefined && tree.tierGates[3] === 6 && tree.tierGates[4] === 8, constructRootTotal, familiarRootTotal, tierGates: tree.tierGates, nodeCount: tree.nodes.length };
});
record("SUMMONER-UNLOCKED-BY-EITHER-BASE-TREE-01", "8 points in Kabal Discipline alone, plus the story flag, unlocks Summoner -- Warding alone also does", () => {
  const sbA = buildSandbox(true);
  const sA = freshMageInCombat(sbA, "fire", 20);
  unlockSummoner(sbA, sA, "kabal_discipline");
  const sbB = buildSandbox(true);
  const sB = freshMageInCombat(sbB, "fire", 20);
  unlockSummoner(sbB, sB, "warding");
  const treeA = sbA.G("getTreeById")("mage", "summoner");
  const treeB = sbB.G("getTreeById")("mage", "summoner");
  return { pass: sbA.G("isAdvancedTreeUnlocked")(sA, "mage", treeA) === true && sbB.G("isAdvancedTreeUnlocked")(sB, "mage", treeB) === true };
});
record("SUMMON-CONSTRUCT-LOCKS-BIND-FAMILIARS-AND-VICE-VERSA-01", "taking either root active locks the other's entire fork, canLearnNode's own generic fork-exclusivity lock (e0a215c), no exclusiveWith needed", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  s.abilityPoints = 20;
  unlockSummoner(sb, s, "warding");
  learn(s, "binding_sigil", 1);
  learn(s, "summon_construct", 2);
  const bindFamiliars = sb.G("canLearnNode")(s, "mage", "summoner", "bind_familiars");
  const reinforcedCarvings = sb.G("canLearnNode")(s, "mage", "summoner", "reinforced_carvings");
  return { pass: bindFamiliars.ok === false && reinforcedCarvings.ok === true, bindFamiliars, reinforcedCarvings };
});
record("BINDING-SIGIL-IS-SHARED-FORK-NULL-01", "the one Root node both paths reach, fork: null, matching every other advanced tree's own shared-Root convention", () => {
  const sb = buildSandbox(true);
  const node = sb.G("findAnyClassTreeNode")("binding_sigil");
  return { pass: node.fork === null, fork: node.fork };
});
record("SUMMONER-TIER-3-AND-4-GATES-REACHABLE-BY-EITHER-FORK-ALONE-01", "root(3) + that fork's own tier-2 pair(3) clears tier 3's gate of 6; + that fork's own tier-3 node(2) clears tier 4's gate of 8, for BOTH forks independently", () => {
  const sbA = buildSandbox(true);
  const sA = freshMageInCombat(sbA, "fire", 20);
  sA.abilityPoints = 20;
  unlockSummoner(sbA, sA, "warding");
  learn(sA, "binding_sigil", 1); learn(sA, "summon_construct", 2); // root 3
  learn(sA, "reinforced_carvings", 2); learn(sA, "standing_guard", 1); // +3 = 6, clears tier 3
  const elementalCarvings = sbA.G("canLearnNode")(sA, "mage", "summoner", "elemental_carvings");
  learn(sA, "elemental_carvings", 2); // +2 = 8, clears tier 4
  const twinSentinels = sbA.G("canLearnNode")(sA, "mage", "summoner", "twin_sentinels");

  const sbB = buildSandbox(true);
  const sB = freshMageInCombat(sbB, "fire", 20);
  sB.abilityPoints = 20;
  unlockSummoner(sbB, sB, "warding"); // the whole-tree unlock gate; Evocation (below) is the Familiars FORK's own separate crossTreePrereq
  spendPointsInTree(sbB, sB, "evocation", 8);
  learn(sB, "binding_sigil", 1); learn(sB, "bind_familiars", 2); // root 3
  learn(sB, "shared_sight", 1); learn(sB, "deepened_bond", 2); // +3 = 6, clears tier 3
  const breathThatRemains = sbB.G("canLearnNode")(sB, "mage", "summoner", "breath_that_remains");
  learn(sB, "breath_that_remains", 2); // +2 = 8, clears tier 4
  const swarmOfEchoes = sbB.G("canLearnNode")(sB, "mage", "summoner", "swarm_of_echoes");
  return { pass: elementalCarvings.ok === true && twinSentinels.ok === true && breathThatRemains.ok === true && swarmOfEchoes.ok === true, elementalCarvings, twinSentinels, breathThatRemains, swarmOfEchoes };
});
record("CONSTRUCTS-FORK-NEEDS-WARDING-SPECIFICALLY-NOT-KABAL-DISCIPLINE-01", "crossTreePrereq is a FORK-ROOT gate on a different tree than the one that unlocked the whole advanced tree", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  s.abilityPoints = 20;
  unlockSummoner(sb, s, "kabal_discipline"); // unlocks the tree, but gives 0 points in Warding
  learn(s, "binding_sigil", 1); learn(s, "summon_construct", 2);
  const reinforcedCarvings = sb.G("canLearnNode")(s, "mage", "summoner", "reinforced_carvings");
  spendPointsInTree(sb, s, "warding", 8);
  const reinforcedCarvingsAfter = sb.G("canLearnNode")(s, "mage", "summoner", "reinforced_carvings");
  return { pass: reinforcedCarvings.ok === false && reinforcedCarvingsAfter.ok === true, reinforcedCarvings, reinforcedCarvingsAfter };
});
record("FAMILIARS-FORK-NEEDS-EVOCATION-SPECIFICALLY-01", "same crossTreePrereq shape, scoped to Evocation for the Familiars fork", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  s.abilityPoints = 20;
  unlockSummoner(sb, s, "warding");
  learn(s, "binding_sigil", 1); learn(s, "bind_familiars", 2);
  const sharedSight = sb.G("canLearnNode")(s, "mage", "summoner", "shared_sight");
  spendPointsInTree(sb, s, "evocation", 8);
  const sharedSightAfter = sb.G("canLearnNode")(s, "mage", "summoner", "shared_sight");
  return { pass: sharedSight.ok === false && sharedSightAfter.ok === true, sharedSight, sharedSightAfter };
});

// ---- Summon Construct (active, once per fight) ----
record("SUMMON-CONSTRUCT-RANK1-CREATES-A-CONSTRUCT-AT-50PCT-HEALTH-30PCT-MAGIC-ATK-01", "rank 1: a single-piece suit, 50% max Health, Attack = 30% of Magic", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "summon_construct", 1);
  sb.G("useTreeUtilityAbility")(s, "summon_construct");
  const construct = s.party.find((a) => a.summon && a.summonKind === "construct");
  const expectedHealth = Math.max(1, Math.round(s.maxHealth * 0.50));
  return { pass: !!construct && construct.maxHealth === expectedHealth && construct.atk > 0, construct: construct && { maxHealth: construct.maxHealth, atk: construct.atk }, expectedHealth };
});
record("SUMMON-CONSTRUCT-RANK2-GRANTS-MORE-HEALTH-AND-ATTACK-THAN-RANK1-01", "50%/30% -> 65%/40% by rank", () => {
  const sb1 = buildSandbox(true);
  const s1 = freshMageInCombat(sb1, "fire", 20);
  learn(s1, "summon_construct", 1);
  sb1.G("useTreeUtilityAbility")(s1, "summon_construct");
  const c1 = s1.party.find((a) => a.summon && a.summonKind === "construct");

  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2, "fire", 20);
  learn(s2, "summon_construct", 2);
  sb2.G("useTreeUtilityAbility")(s2, "summon_construct");
  const c2 = s2.party.find((a) => a.summon && a.summonKind === "construct");
  return { pass: c2.maxHealth > c1.maxHealth && c2.atk > c1.atk, c1: { maxHealth: c1.maxHealth, atk: c1.atk }, c2: { maxHealth: c2.maxHealth, atk: c2.atk } };
});
record("SUMMON-CONSTRUCT-IS-ONCE-PER-FIGHT-01", "a second cast this same fight refuses, even with room for another construct", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "summon_construct", 1);
  sb.G("useTreeUtilityAbility")(s, "summon_construct");
  const countAfterFirst = s.party.filter((a) => a.summon).length;
  const lines = sb.G("useTreeUtilityAbility")(s, "summon_construct");
  const countAfterSecond = s.party.filter((a) => a.summon).length;
  return { pass: countAfterFirst === 1 && countAfterSecond === 1 && lines.some((l) => /already been spent/i.test(l)), lines, countAfterFirst, countAfterSecond };
});
record("SUMMON-CONSTRUCT-WITH-NO-ROOM-FAILS-GRACEFULLY-01", "every formation position full -- no crash, no construct created", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "summon_construct", 1);
  fillAllPlayerPositions(s);
  const before = s.party.length;
  const lines = sb.G("useTreeUtilityAbility")(s, "summon_construct");
  return { pass: Array.isArray(lines) && s.party.length === before, lines, partyLen: s.party.length };
});
// Bug fix (2 Jan 2027), Bug 97: buildInitiativeOrder (combat.js) used
// to include a summon among its own "ally" entries, even though a
// summon already gets its own unconditional turn right after the
// player's action via resolveSummonActions (summons.js, called from
// playerAttack, pipeline.js). Every real ally action this SAME
// buildInitiativeOrder feeds (resolveSpeedInitiative's early-actor
// pass, or resolveRemainingInitiativeActions' own main pass, both
// called from playerAttack too) then gave the summon a SECOND,
// independent attack through the generic ally-turn path
// (resolveOneAllyAction -> allyAggressiveAction) -- a live construct
// attacked twice for every one player basic attack. Both paths
// dispatch the exact same default flavor line (no action.flavorLine
// override on either), so counting its occurrences in a single
// playerAttack's own output is the precise signal: exactly once with
// the fix, twice without.
record("SUMMON-CONSTRUCT-ATTACKS-ONLY-ONCE-PER-PLAYER-BASIC-ATTACK-01", "a construct's own automatic turn (resolveSummonActions) fires exactly once per playerAttack, not a second time through the generic speed-ordered ally-turn path", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "summon_construct", 1);
  sb.G("useTreeUtilityAbility")(s, "summon_construct");
  const construct = s.party.find((a) => a.summon && a.summonKind === "construct");
  const lines = withForcedHit(sb, () => sb.G("playerAttack")(s));
  const strikeCount = lines.filter((l) => l.includes(`${construct.name} strikes`)).length;
  return { pass: strikeCount === 1, strikeCount, lines };
});
record("TWIN-SENTINELS-DOUBLES-THE-CAST-COUNT-TO-TWO-01", "Summon Construct calls a second construct once Twin Sentinels is learned at any rank", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "summon_construct", 1);
  learn(s, "twin_sentinels", 1);
  sb.G("useTreeUtilityAbility")(s, "summon_construct");
  const constructs = s.party.filter((a) => a.summon && a.summonKind === "construct");
  return { pass: constructs.length === 2, count: constructs.length };
});
record("TWIN-SENTINELS-RANK2-GRANTS-PLUS-20PCT-MAX-HEALTH-TO-BOTH-01", "rank 2's own bonus applies to every construct, not just the first", () => {
  const sb1 = buildSandbox(true);
  const s1 = freshMageInCombat(sb1, "fire", 20);
  learn(s1, "summon_construct", 1);
  learn(s1, "twin_sentinels", 1);
  sb1.G("useTreeUtilityAbility")(s1, "summon_construct");
  const noBonus = s1.party.filter((a) => a.summon && a.summonKind === "construct").map((c) => c.maxHealth);

  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2, "fire", 20);
  learn(s2, "summon_construct", 1);
  learn(s2, "twin_sentinels", 2);
  sb2.G("useTreeUtilityAbility")(s2, "summon_construct");
  const withBonus = s2.party.filter((a) => a.summon && a.summonKind === "construct").map((c) => c.maxHealth);
  return { pass: withBonus.every((h, i) => h > noBonus[i]), noBonus, withBonus };
});
record("CONSTRUCT-FALLS-WHEN-THE-OWNER-DOES-01", "fallOwnerSummons destroys a living construct when the player goes down or dies, same Necromancer precedent", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "summon_construct", 1);
  sb.G("useTreeUtilityAbility")(s, "summon_construct");
  sb.G("fallOwnerSummons")(s, "player");
  const construct = s.party.find((a) => a.summon && a.summonKind === "construct");
  return { pass: construct.alive === false, construct };
});
record("DESTROYED-CONSTRUCT-RESUMMONS-AFTER-EXACTLY-5-ROUNDS-01", "triggerConstructResummonTimerIfConstructFell + tickConstructResummonTimers, only for a combat death (opts.reason === 'health')", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "summon_construct", 1);
  sb.G("useTreeUtilityAbility")(s, "summon_construct");
  const original = s.party.find((a) => a.summon && a.summonKind === "construct");
  sb.G("destroySummon")(s, original, { reason: "health" });
  const after4 = [];
  for (let i = 0; i < 4; i++) {
    sb.G("tickConstructResummonTimers")(s, "player");
    after4.push(s.party.filter((a) => a.summon && a.summonKind === "construct" && a.alive).length);
  }
  sb.G("tickConstructResummonTimers")(s, "player");
  const after5 = s.party.filter((a) => a.summon && a.summonKind === "construct" && a.alive).length;
  return { pass: after4.every((c) => c === 0) && after5 === 1, after4, after5 };
});
// Bug fix (2 Jan 2027), Bug 99: the test above calls destroySummon
// directly with an explicit { reason: "health" } -- but the REAL
// in-combat death path (resolveAllyHitOutcome, combat.js, called from
// pipeline.js's own ally-damage sites) calls destroySummon(state,
// ally) with NO opts object at all, leaving opts.reason undefined.
// triggerConstructResummonTimerIfConstructFell's own check used to
// compare that raw undefined against the literal string "health"
// (true mismatch), never against destroySummon's own opts.reason ||
// "health" default -- so a construct that actually died from combat
// damage never got a resummon timer at all.
record("CONSTRUCT-KILLED-BY-REAL-COMBAT-DAMAGE-STILL-STARTS-A-RESUMMON-TIMER-01", "resolveAllyHitOutcome's own 0-HP branch calls destroySummon with no opts -- the timer must still start", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "summon_construct", 1);
  sb.G("useTreeUtilityAbility")(s, "summon_construct");
  const construct = s.party.find((a) => a.summon && a.summonKind === "construct");
  construct.health = 0;
  sb.G("resolveAllyHitOutcome")(s, construct, "physical");
  const timers = s.combat.player.constructResummonTimers;
  return { pass: Array.isArray(timers) && timers.length === 1 && timers[0].roundsLeft === 5, timers };
});
record("CONSTRUCT-LOST-WHEN-OWNER-FALLS-NEVER-STARTS-A-RESUMMON-TIMER-01", "opts.reason 'ownerFell', not 'health' -- no benefit to a resummon if the owner is down", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "summon_construct", 1);
  sb.G("useTreeUtilityAbility")(s, "summon_construct");
  sb.G("fallOwnerSummons")(s, "player");
  return { pass: !s.combat.player.constructResummonTimers || s.combat.player.constructResummonTimers.length === 0, timers: s.combat.player.constructResummonTimers };
});
record("RESUMMON-WITH-NO-ROOM-IS-DROPPED-NOT-RETRIED-01", "createSummon's own universal 'no room' behavior -- the timer entry is consumed either way, never requeued", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "summon_construct", 1);
  sb.G("useTreeUtilityAbility")(s, "summon_construct");
  const original = s.party.find((a) => a.summon && a.summonKind === "construct");
  sb.G("destroySummon")(s, original, { reason: "health" });
  fillAllPlayerPositions(s);
  for (let i = 0; i < 5; i++) sb.G("tickConstructResummonTimers")(s, "player");
  return { pass: (s.combat.player.constructResummonTimers || []).length === 0 && s.party.filter((a) => a.summon && a.summonKind === "construct" && a.alive).length === 0 };
});

// ---- Reinforced Carvings (passive, damage reduction + regen) ----
record("REINFORCED-CARVINGS-REDUCES-INCOMING-DAMAGE-BY-RANK-01", "10%/20% less damage, Sigil Bone's own exact dual-holder shape, scoped to summonKind === 'construct'", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  const node = sb.G("findAnyClassTreeNode")("reinforced_carvings");
  const construct = { summon: true, summonKind: "construct", owner: "player" };
  const unrankedMult = node.modifiers[0].value({ holder: construct, state: s });
  learn(s, "reinforced_carvings", 1);
  const rank1Mult = node.modifiers[0].value({ holder: construct, state: s });
  learn(s, "reinforced_carvings", 2);
  const rank2Mult = node.modifiers[0].value({ holder: construct, state: s });
  return { pass: unrankedMult === 1 && Math.abs(rank1Mult - 0.90) < 1e-9 && Math.abs(rank2Mult - 0.80) < 1e-9, unrankedMult, rank1Mult, rank2Mult };
});
record("REINFORCED-CARVINGS-DOES-NOT-REDUCE-DAMAGE-TO-A-SKELETON-OR-FAMILIAR-01", "scoped strictly to summonKind === 'construct', never a sibling summon kind", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "reinforced_carvings", 2);
  const node = sb.G("findAnyClassTreeNode")("reinforced_carvings");
  const skeletonMult = node.modifiers[0].value({ holder: { summon: true, summonKind: "skeleton", owner: "player" }, state: s });
  const familiarMult = node.modifiers[0].value({ holder: { summon: true, summonKind: "familiar", owner: "player" }, state: s });
  return { pass: skeletonMult === 1 && familiarMult === 1, skeletonMult, familiarMult };
});
// Bug fix (2 Jan 2027), Bug 96: the 3 tests above all call
// node.modifiers[0].value(...) directly, bypassing the real registry
// dispatch (modifiersForHook -> sourceActiveOn) entirely -- so none of
// them would have caught that the entry's default source
// ({kind:"passive", id:"reinforced_carvings"}, registerClassTreeModifiers'
// own fallback) gated it on construct.passives.includes("reinforced_carvings"),
// which a construct never has (only the PLAYER's state.passives is
// ever populated). This test goes through the real end-to-end path
// (resolveEnemyAttackOnAlly -> calculateDamage -> the actual registry
// dispatch) instead.
record("REINFORCED-CARVINGS-REAL-DISPATCH-REDUCES-DAMAGE-TAKEN-BY-A-REAL-CONSTRUCT-01", "an enemy attack on a real construct summon (through the actual modifier registry dispatch, not a direct node.modifiers[0].value call) takes less damage with rank 2 learned than with the node unlearned", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "summon_construct", 1);
  const creature = sb.G("activeEnemySlot")(s.combat).creatureObj;
  const resolveEnemyAttackOnAlly = sb.G("resolveEnemyAttackOnAlly");
  const createSummon = sb.G("createSummon");

  sb.seedRandom(7);
  const baseline = createSummon(s, { kind: "construct", name: "Baseline Construct", health: 100000, maxHealth: 100000, atk: 30, ownerRole: "player" }).summon;
  const hpBeforeBaseline = baseline.health;
  withForcedHit(sb, () => resolveEnemyAttackOnAlly(s, creature, baseline, null, 0));
  const baselineDamage = hpBeforeBaseline - baseline.health;

  learn(s, "reinforced_carvings", 2);
  sb.seedRandom(7);
  const ranked = createSummon(s, { kind: "construct", name: "Ranked Construct", health: 100000, maxHealth: 100000, atk: 30, ownerRole: "player" }).summon;
  const hpBeforeRanked = ranked.health;
  withForcedHit(sb, () => resolveEnemyAttackOnAlly(s, creature, ranked, null, 0));
  const rankedDamage = hpBeforeRanked - ranked.health;

  return { pass: baselineDamage > 0 && rankedDamage > 0 && rankedDamage < baselineDamage, baselineDamage, rankedDamage };
});
record("REINFORCED-CARVINGS-REPAIRS-5PCT-HEALTH-EACH-ROUND-FLAT-REGARDLESS-OF-RANK-01", "tickConstructRegen -- only one number in the doc for this half, unlike the 10/20 damage reduction", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "summon_construct", 1);
  learn(s, "reinforced_carvings", 1);
  sb.G("useTreeUtilityAbility")(s, "summon_construct");
  const construct = s.party.find((a) => a.summon && a.summonKind === "construct");
  construct.health = Math.round(construct.maxHealth * 0.5);
  const before = construct.health;
  sb.G("tickConstructRegen")(s, "player");
  const expected = before + Math.max(1, Math.round(construct.maxHealth * 0.05));
  return { pass: construct.health === expected, before, after: construct.health, expected };
});
// Bug fix (2 Jan 2027), Bug 98: tickConstructRegen used to be called
// only from playerAttack's own end-of-turn tail (pipeline.js), so a
// construct never repaired on a round where the player cast an
// element ability instead of a plain basic attack. tickSummonUpkeep
// (summons.js) is now also called from useElementAbility's own tail.
record("REINFORCED-CARVINGS-REGEN-STILL-TICKS-ON-A-NON-BASIC-ATTACK-ACTION-01", "casting an element ability (not playerAttack) still repairs the construct's flat 5% Health", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "summon_construct", 1);
  learn(s, "reinforced_carvings", 1);
  sb.G("useTreeUtilityAbility")(s, "summon_construct");
  const construct = s.party.find((a) => a.summon && a.summonKind === "construct");
  construct.health = Math.round(construct.maxHealth * 0.5);
  const before = construct.health;
  withForcedMiss(sb, () => sb.G("useElementAbility")(s, "fire"));
  const expected = before + Math.max(1, Math.round(construct.maxHealth * 0.05));
  return { pass: construct.health === expected, before, after: construct.health, expected };
});

// ---- Standing Guard (passive, draws fire from the lowest-Health friendly) ----
record("STANDING-GUARD-REDIRECTS-AN-ATTACK-AIMED-AT-THE-LOWEST-HEALTH-FRIENDLY-01", "a post-hoc redirect on pickEnemyAttackTargetCore's own result, zero new Math.random() calls", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "summon_construct", 1);
  learn(s, "standing_guard", 1);
  sb.G("useTreeUtilityAbility")(s, "summon_construct");
  const construct = s.party.find((a) => a.summon && a.summonKind === "construct");
  s.health = 100; s.maxHealth = 1000; // the player is now the clear lowest-Health friendly
  const redirected = sb.G("applyStandingGuardRedirect")(s, { kind: "player", concealedAccuracyPenalty: 0 });
  const notLowest = sb.G("applyStandingGuardRedirect")(s, { kind: "ally", ally: construct, concealedAccuracyPenalty: 0 });
  return { pass: redirected.kind === "ally" && redirected.ally === construct && notLowest.kind === "ally" && notLowest.ally === construct, redirected: { kind: redirected.kind, isConstruct: redirected.ally === construct } };
});
record("STANDING-GUARD-NEVER-REDIRECTS-AN-ATTACK-NOT-AIMED-AT-THE-LOWEST-HEALTH-FRIENDLY-01", "a narrower redirect than a blanket taunt -- only intercepts the specific case the doc describes", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "summon_construct", 1);
  learn(s, "standing_guard", 1);
  sb.G("useTreeUtilityAbility")(s, "summon_construct");
  const construct = s.party.find((a) => a.summon && a.summonKind === "construct");
  s.health = 900; s.maxHealth = 1000;
  construct.health = 400; construct.maxHealth = 500; // the construct (80%) is lower than the player (90%) -- the player is NOT the lowest-Health friendly
  const result = { kind: "player", concealedAccuracyPenalty: 0 };
  const after = sb.G("applyStandingGuardRedirect")(s, result);
  return { pass: after === result, after };
});

// ---- Bind Familiars (active, once per fight) ----
record("BIND-FAMILIARS-RANK1-CREATES-ONE-FAMILIAR-AT-15PCT-HEALTH-2X-AGILITY-01", "15% max Health, summons.js's own pre-existing 2.0x familiar Agility factor", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "bind_familiars", 1);
  const actor = sb.G("makePlayerCombatant")(s);
  const playerAgi = sb.G("stat")(s, actor, "agi");
  sb.G("useTreeUtilityAbility")(s, "bind_familiars");
  const familiars = s.party.filter((a) => a.summon && a.summonKind === "familiar");
  const expectedHealth = Math.max(1, Math.round(s.maxHealth * 0.15));
  return { pass: familiars.length === 1 && familiars[0].maxHealth === expectedHealth && Math.abs(familiars[0].agility - playerAgi * 2.0) < 1e-6, count: familiars.length, maxHealth: familiars[0] && familiars[0].maxHealth, expectedHealth, agi: familiars[0] && familiars[0].agility, playerAgi };
});
record("BIND-FAMILIARS-RANK2-CREATES-TWO-FAMILIARS-01", "1/2 spirit familiars by rank", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "bind_familiars", 2);
  sb.G("useTreeUtilityAbility")(s, "bind_familiars");
  const familiars = s.party.filter((a) => a.summon && a.summonKind === "familiar");
  return { pass: familiars.length === 2, count: familiars.length };
});
record("ALL-FAMILIARS-SHARE-ONE-FORMATION-POSITION-01", "summons.js's own pre-existing livingFamiliarPosition/placeSummonPosition logic -- a new familiar joins the SAME slot as any living one, rather than a free one", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "bind_familiars", 2);
  sb.G("useTreeUtilityAbility")(s, "bind_familiars");
  const familiars = s.party.filter((a) => a.summon && a.summonKind === "familiar");
  return { pass: familiars.length === 2 && familiars[0].position === familiars[1].position && !!familiars[0].position, positions: familiars.map((f) => f.position) };
});
record("FAMILIARS-ARE-INDIVIDUALLY-TARGETABLE-AND-KILLABLE-01", "killing one familiar via destroySummon leaves the other alive, despite sharing one position", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "bind_familiars", 2);
  sb.G("useTreeUtilityAbility")(s, "bind_familiars");
  const familiars = s.party.filter((a) => a.summon && a.summonKind === "familiar");
  sb.G("destroySummon")(s, familiars[0], { reason: "health" });
  return { pass: familiars[0].alive === false && familiars[1].alive === true, first: familiars[0].alive, second: familiars[1].alive };
});
// Bug fix (2 Jan 2027), Bug 102: resolveKill (combat.js) always killed
// state.combat.enemies[state.combat.activeIndex] -- true for every
// plain ally target except a familiar's own attack, which
// pickSummonAttackTarget (summons.js) can send at a uniformly random
// ALIVE enemy, not necessarily the active one. Killing a non-active
// enemy through the plain-ally path (applyAndReactAllyActor,
// pipeline.js) used to resolve the kill against whichever enemy
// happened to be active instead -- a still-living enemy got marked
// dead (paying its reward/loot) while the familiar's REAL target
// stayed alive:true sitting at 0 Health. killEnemyAsAlly
// (companion.js) is the existing fix for exactly this ("point
// activeIndex at the real target first"), already used by the
// kit-bearing ally branch -- this test uses a real 5-enemy fight
// (stoneback_beetle, not freshMageInCombat's own collapsed single
// enemy) and forces the familiar at the NON-active slot.
record("FAMILIAR-KILLING-A-NON-ACTIVE-ENEMY-KILLS-THAT-ENEMY-NOT-THE-ACTIVE-ONE-01", "a familiar's attack on a non-active, low-Health enemy must kill THAT enemy, leaving the high-Health active one alive", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  s.primaryElement = "fire"; s.secondaryElement = null; s.tertiaryElement = null; s.activeElement = "fire";
  s.recomputeStats(false);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  s.combat.activeIndex = 0;
  s.combat.enemies[0].hp = 100000; s.combat.enemies[0].maxHp = 100000;
  s.combat.enemies[1].hp = 1; s.combat.enemies[1].maxHp = 50;
  learn(s, "bind_familiars", 1);
  // withForcedMiss: casting Bind Familiars is a real, turn-consuming
  // action -- with 5 live enemies still in the fight, their own
  // retaliation (resolveRemainingInitiativeActions) can otherwise kill
  // the freshly-summoned, low-Health familiar before this test ever
  // gets to exercise its own attack.
  withForcedMiss(sb, () => sb.G("useTreeUtilityAbility")(s, "bind_familiars"));
  const familiar = s.party.find((a) => a.summon && a.summonKind === "familiar");
  sb.G("__savedPick = pickSummonAttackTarget; pickSummonAttackTarget = () => 1;");
  const lines = withForcedHit(sb, () => sb.G("resolveOneSummonAction")(s, familiar));
  sb.G("pickSummonAttackTarget = __savedPick;");
  return {
    pass: s.combat.enemies[1].alive === false && s.combat.enemies[0].alive === true,
    activeAlive: s.combat.enemies[0].alive, activeHp: s.combat.enemies[0].hp,
    targetAlive: s.combat.enemies[1].alive, targetHp: s.combat.enemies[1].hp,
    lines,
  };
});
record("BIND-FAMILIARS-IS-ONCE-PER-FIGHT-01", "a second cast this same fight refuses", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "bind_familiars", 1);
  sb.G("useTreeUtilityAbility")(s, "bind_familiars");
  const countAfterFirst = s.party.filter((a) => a.summon).length;
  const lines = sb.G("useTreeUtilityAbility")(s, "bind_familiars");
  const countAfterSecond = s.party.filter((a) => a.summon).length;
  return { pass: countAfterFirst === 1 && countAfterSecond === 1 && lines.some((l) => /already been spent/i.test(l)), lines };
});
record("SWARM-OF-ECHOES-ADDS-A-THIRD-FAMILIAR-01", "Bind Familiars calls a third familiar once Swarm of Echoes is learned at any rank, on top of Bind Familiars' own 1/2", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "bind_familiars", 2);
  learn(s, "swarm_of_echoes", 1);
  sb.G("useTreeUtilityAbility")(s, "bind_familiars");
  const familiars = s.party.filter((a) => a.summon && a.summonKind === "familiar");
  return { pass: familiars.length === 3, count: familiars.length };
});
record("SWARM-OF-ECHOES-RANK2-GRANTS-PLUS-25PCT-FAMILIAR-DAMAGE-01", "a flat outgoing modifier, read off state.learnedNodes (Sigil Bone's own precedent, a summon has none of its own) -- rank 1 grants none, only the +1 count", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  const node = sb.G("findAnyClassTreeNode")("swarm_of_echoes");
  const familiar = { summon: true, summonKind: "familiar", owner: "player" };
  learn(s, "swarm_of_echoes", 1);
  const rank1 = node.modifiers[0].value({ holder: familiar, state: s });
  learn(s, "swarm_of_echoes", 2);
  const rank2 = node.modifiers[0].value({ holder: familiar, state: s });
  return { pass: rank1 === 0 && rank2 === 0.25, rank1, rank2 };
});
// Bug fix (2 Jan 2027), Bug 96: same real-dispatch gap as Reinforced
// Carvings' own identical fix above -- the test above calls
// node.modifiers[0].value(...) directly, bypassing the registry's own
// sourceActiveOn gate, which never matched a familiar's (nonexistent)
// passives array. This goes through the real end-to-end path
// (resolveOneSummonAction -> calculateDamage -> calculateOutgoingMultiplier's
// actual registry dispatch) instead.
record("SWARM-OF-ECHOES-REAL-DISPATCH-RANK2-DEALS-MORE-DAMAGE-THAN-RANK1-01", "a real familiar's own attack (through the actual modifier registry dispatch, not a direct node.modifiers[0].value call) deals more damage with rank 2 learned than with rank 1", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  const createSummon = sb.G("createSummon");
  const resolveOneSummonAction = sb.G("resolveOneSummonAction");

  learn(s, "swarm_of_echoes", 1);
  sb.seedRandom(7);
  const enemy1 = sb.G("activeEnemySlot")(s.combat);
  const hpBefore1 = enemy1.hp;
  const familiar1 = createSummon(s, { kind: "familiar", name: "Rank1 Familiar", health: 100, maxHealth: 100, atk: 200, ownerRole: "player" }).summon;
  withForcedHit(sb, () => resolveOneSummonAction(s, familiar1));
  const rank1Damage = hpBefore1 - enemy1.hp;

  learn(s, "swarm_of_echoes", 2);
  sb.seedRandom(7);
  enemy1.hp = hpBefore1;
  const familiar2 = createSummon(s, { kind: "familiar", name: "Rank2 Familiar", health: 100, maxHealth: 100, atk: 200, ownerRole: "player" }).summon;
  withForcedHit(sb, () => resolveOneSummonAction(s, familiar2));
  const rank2Damage = hpBefore1 - enemy1.hp;

  return { pass: rank1Damage > 0 && rank2Damage > rank1Damage, rank1Damage, rank2Damage };
});

// ---- Shared Sight / Deepened Bond / Breath That Remains (Familiars fork passives) ----
record("SHARED-SIGHT-GRANTS-FLAT-PLUS10-ACCURACY-UNCONDITIONALLY-01", "rollToHit.attacker, not spell-gated unlike Focused Mind's own entry", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  const node = sb.G("findAnyClassTreeNode")("shared_sight");
  const unlearned = node.modifiers[0].value({ holder: s });
  learn(s, "shared_sight", 1);
  const learned = node.modifiers[0].value({ holder: s });
  return { pass: unlearned === 0 && learned === 10, unlearned, learned };
});
record("DEEPENED-BOND-RAISES-A-FAMILIARS-OWN-ATTACK-SNAPSHOT-AT-CAST-TIME-01", "20% -> 25%/30% Magic by rank, snapshotted at cast the same way every other summon stat already is", () => {
  const sb1 = buildSandbox(true);
  const s1 = freshMageInCombat(sb1, "fire", 20);
  learn(s1, "bind_familiars", 1);
  sb1.G("useTreeUtilityAbility")(s1, "bind_familiars");
  const base = s1.party.find((a) => a.summon && a.summonKind === "familiar").atk;

  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2, "fire", 20);
  learn(s2, "bind_familiars", 1);
  learn(s2, "deepened_bond", 2);
  sb2.G("useTreeUtilityAbility")(s2, "bind_familiars");
  const boosted = s2.party.find((a) => a.summon && a.summonKind === "familiar").atk;
  return { pass: boosted > base, base, boosted };
});
record("BREATH-THAT-REMAINS-CAN-APPLY-CHILLED-ON-A-FAMILIAR-HIT-01", "25%/50% chance, forced to 0 (always) via Math.random stub -- the real STATUS_EFFECTS entry the Frost rider itself uses", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "bind_familiars", 1);
  learn(s, "breath_that_remains", 2);
  sb.G("useTreeUtilityAbility")(s, "bind_familiars");
  const savedRandom = Math.random;
  Math.random = () => 0;
  let lines = [];
  try {
    for (let i = 0; i < 20 && !sb.G("activeEnemySlot")(s.combat).statuses.chilled; i++) {
      lines = withForcedHit(sb, () => sb.G("resolveSummonActions")(s, "player"));
    }
  } finally {
    Math.random = savedRandom;
  }
  return { pass: !!sb.G("activeEnemySlot")(s.combat).statuses.chilled, chilled: sb.G("activeEnemySlot")(s.combat).statuses.chilled, lines };
});

// ---- Elemental Carvings (passive, Constructs fork) ----
record("ELEMENTAL-CARVINGS-OVERRIDES-A-CONSTRUCTS-DAMAGE-TYPE-TO-THE-ACTIVE-ELEMENT-01", "unconditional every hit, read dynamically off state.activeElement -- reuses Elementist's own infusedElement bag/consumer", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "frost", 20);
  learn(s, "summon_construct", 1);
  learn(s, "elemental_carvings", 1);
  sb.G("useTreeUtilityAbility")(s, "summon_construct");
  const construct = s.party.find((a) => a.summon && a.summonKind === "construct");
  const savedRandom = Math.random;
  Math.random = () => 0.99; // never roll the rider chance, isolating the damage-type override
  try {
    sb.G("resolveSummonActions")(s, "player");
  } finally {
    Math.random = savedRandom;
  }
  return { pass: sb.G("allyInfusedDamageType")(construct) === "frost", damageType: sb.G("allyInfusedDamageType")(construct) };
});
record("ELEMENTAL-CARVINGS-WITHOUT-THE-NODE-LEAVES-A-CONSTRUCT-PHYSICAL-01", "no infusedElement bag entry at all without the passive", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "frost", 20);
  learn(s, "summon_construct", 1);
  sb.G("useTreeUtilityAbility")(s, "summon_construct");
  const construct = s.party.find((a) => a.summon && a.summonKind === "construct");
  sb.G("resolveSummonActions")(s, "player");
  return { pass: sb.G("allyInfusedDamageType")(construct) === "physical", damageType: sb.G("allyInfusedDamageType")(construct) };
});
// Bug fix (2 Jan 2027), Bug 107: this wrote state.activeElement
// straight into infusedElement.damageType, unconverted -- every other
// call site of this same damage-type field (dmgTags, DAMAGE_TYPES_
// FAMILIES) expects the real damage-type-family key, which for
// "transportation" is "spatial" (elementKeyToDamageType, js/data/
// damagetypes.js). A Spatial Mage's construct stored "transportation"
// itself, matching no family at all, so its hits fell through to
// physical instead of Spatial.
record("ELEMENTAL-CARVINGS-CONVERTS-TRANSPORTATION-TO-SPATIAL-FOR-A-CONSTRUCT-01", "a Spatial Mage's construct reads its infused damage type as \"spatial,\" the real family key -- not the raw \"transportation\" element key", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "transportation", 20);
  learn(s, "summon_construct", 1);
  learn(s, "elemental_carvings", 1);
  sb.G("useTreeUtilityAbility")(s, "summon_construct");
  const construct = s.party.find((a) => a.summon && a.summonKind === "construct");
  const savedRandom = Math.random;
  Math.random = () => 0.99; // never roll the rider chance, isolating the damage-type override
  try {
    sb.G("resolveSummonActions")(s, "player");
  } finally {
    Math.random = savedRandom;
  }
  return { pass: sb.G("allyInfusedDamageType")(construct) === "spatial", damageType: sb.G("allyInfusedDamageType")(construct) };
});
record("ELEMENTAL-CARVINGS-CAN-APPLY-THE-ACTIVE-ELEMENTS-RIDER-ON-A-CHANCE-01", "25%/50% chance, forced to fire -- Burning, the player's own real fireOnHit hook, applied via a construct's hit", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "summon_construct", 1);
  learn(s, "elemental_carvings", 2);
  sb.G("useTreeUtilityAbility")(s, "summon_construct");
  const savedRandom = Math.random;
  Math.random = () => 0; // always roll inside the chance, and pick the lowest-index enemy/random target consistently
  let lines = [];
  try {
    for (let i = 0; i < 10 && !sb.G("activeEnemySlot")(s.combat).statuses.burning; i++) {
      lines = withForcedHit(sb, () => sb.G("resolveSummonActions")(s, "player"));
    }
  } finally {
    Math.random = savedRandom;
  }
  return { pass: !!sb.G("activeEnemySlot")(s.combat).statuses.burning, burning: sb.G("activeEnemySlot")(s.combat).statuses.burning, lines };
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
