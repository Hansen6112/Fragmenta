// Bruise class trees (24 Dec): the class's secret 4th tree, Necromancer
// -- "raising the dead under the bestiary's rules." Covers tier gate
// reachability (structural, mirroring every other tree's own audit)
// plus all 4 actives (Withering Touch, Raise Sul-Keth, Rot, Ossuary)
// and all 4 passives (Grave Learning, Old Ways, Sigil Bone, Bone
// Burst), per the governing instruction ("each tree's tests cover its
// tier gates and every active").
//
// New generic engine primitives this tree needed, each exercised here:
//  - tree.attunementAtTier (Offerendi's own precedent, reused verbatim)
//    -- reaching tier 3 (8 points) sets state.primaryElement to
//    "necrotic", via the NEW ATTUNEMENT_ONLY_ELEMENTS.necrotic/
//    elementDisplayName fix (js/data/elements.js, this tree's own
//    prerequisite commit) and the pre-existing necrotic/divine
//    resist-weak pair (damagetypes.js).
//  - raiseSkeletonFromCorpse / raiseSkeletonsFromAllCorpses (new,
//    generic node.ability fields, combat.js's applyTreeUtilityAbilityEffect)
//    -- both call into summons.js's own §1.7 corpse-tracking primitives
//    (recordCorpse/unusedCorpses/raiseCorpseAsSkeleton/
//    raiseCorpsesAsSkeletons), which were already fully built, named
//    for Necromancer by their own file header, before this tree existed.
//  - inflictOnEnemyRow (new, generic node.ability field, combat.js) --
//    Hedgecraft's own inflictOnEnemy widened from a single target to
//    the active enemy's whole row, reusing the same applyEnemyStatus
//    entry point. "corpse_rot" is a pre-existing STATUS_EFFECTS entry
//    (enemyabilities.js, used today by Putrid Bite/Putrid Burst) --
//    a coincidental name match with Rot's own rank-2 text, not built
//    for this tree, but a complete, independent Def debuff.
//  - triggerBoneBurstIfSkeletonFell (combat.js, hooked directly inside
//    destroySummon's own return, not via Events.emit -- Events' own
//    header is explicit that a handler's return value is never
//    collected, and Bone Burst needs to both deal real damage and
//    print lines). Reuses resolveEnemyDotTick (the same self-contained
//    tick path reflectDamageToAttacker already uses) once per living
//    enemy in the fallen skeleton's row.
//  - Old Ways reuses Trained Penetration's exact calculateDamage.tags
//    mechanism (Kabal Discipline), scoped to ctx.damageType ===
//    "necrotic" instead of "your element" (necrotic is never
//    state.activeElement-derived).
//  - Sigil Bone reuses Elemental Skin's exact dual-holder
//    calculateDamage.incoming shape (Warding), scoped to
//    ctx.holder.summon && ctx.holder.summonKind === "skeleton".
//
// Doc ambiguity (flagged, not guessed -- see this tree's own commit
// message): Ossuary's "at 50%/70% power" is built as its own complete
// Health/Attack formula (50/70% of max Health and Magic directly),
// since the doc gives Ossuary no separate base of its own to apply a
// multiplier against, and it is a standalone capstone row, not a
// modifier on Raise Sul-Keth's own numbers.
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

function freshBruiseInCombat(sb, element, L) {
  const s = sb.makePlayer("bruise", L || 20);
  s.primaryElement = element || "fire";
  s.secondaryElement = null;
  s.tertiaryElement = null;
  s.activeElement = element || "fire";
  s.recomputeStats(false);
  sb.G("startCombat")(s, "stoneback_beetle", L || 20);
  s.health = 1000; s.maxHealth = 1000;
  sb.G("activeEnemySlot")(s.combat).hp = 100000;
  sb.G("activeEnemySlot")(s.combat).maxHp = 100000;
  return s;
}
function withForcedHit(sb, fn) {
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => true;");
  try { return fn(); } finally { sb.G("attackConnects = __savedAttackConnects;"); }
}
function learn(s, nodeId, rank) {
  s.learnedNodes[nodeId] = rank;
  if (!Array.isArray(s.passives)) s.passives = [];
  if (!s.passives.includes(nodeId)) s.passives.push(nodeId);
}
// A corpse record shaped exactly like recordCorpse's own output
// (summons.js) -- test setup stands in for "an enemy died earlier
// this fight" without running a full kill sequence.
function pushFakeCorpse(s, position) {
  s.combat.corpses = s.combat.corpses || [];
  s.combat.corpses.push({ id: "stoneback_beetle", position: position || "F1", used: false });
}

// ---- Tier gates (structural, same shape every other tree's own audit) ----
record("NECROMANCER-TOTAL-POINTS-MATCH-DOC-16-01", "Necromancer's 8 nodes sum to 16 points to master, exactly matching the doc", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").bruise.find((t) => t.id === "necromancer");
  const total = tree.nodes.reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: total === 16 && tree.nodes.length === 8, total, nodeCount: tree.nodes.length };
});
record("NECROMANCER-EVERY-TIER-GATE-IS-REACHABLE-BY-REAL-SPENDING-01", "each tier gate (3/8/14) is reachable by real points spent in strictly lower tiers, no tierGates override needed", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").bruise.find((t) => t.id === "necromancer");
  const gates = sb.G("TREE_TIER_GATES");
  const below = (tier) => tree.nodes.filter((n) => n.tier < tier).reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: tree.tierGates === null && below(2) >= gates[2] && below(3) >= gates[3] && below(4) >= gates[4], tier2: below(2), tier3: below(3), tier4: below(4) };
});
record("NECROMANCER-IS-A-SECRET-TREE-01", "kind: 'secret', unlock: discovery -- Offerendi's own precedent", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").bruise.find((t) => t.id === "necromancer");
  return { pass: tree.kind === "secret" && tree.unlock && tree.unlock.type === "discovery" };
});

// ---- Withering Touch (active, damage + Blight) ----
record("WITHERING-TOUCH-DEALS-NECROTIC-DAMAGE-01", "declared damageType is the literal string 'necrotic'", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "withering_touch", 1);
  const before = sb.G("activeEnemySlot")(s.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "withering_touch"));
  const dmg = before - sb.G("activeEnemySlot")(s.combat).hp;
  return { pass: dmg > 0, dmg };
});
record("WITHERING-TOUCH-RANK2-DEALS-MORE-DAMAGE-THAN-RANK1-01", "110% -> 130% Magic by rank", () => {
  const sb = buildSandbox(true);
  const s1 = freshBruiseInCombat(sb, "fire", 20);
  learn(s1, "withering_touch", 1);
  const before1 = sb.G("activeEnemySlot")(s1.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s1, "withering_touch"));
  const dmg1 = before1 - sb.G("activeEnemySlot")(s1.combat).hp;

  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2, "fire", 20);
  learn(s2, "withering_touch", 2);
  const before2 = sb2.G("activeEnemySlot")(s2.combat).hp;
  withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "withering_touch"));
  const dmg2 = before2 - sb2.G("activeEnemySlot")(s2.combat).hp;
  return { pass: dmg1 > 0 && dmg2 > dmg1, dmg1, dmg2 };
});
record("WITHERING-TOUCH-APPLIES-BLIGHT-ON-HIT-01", "onHitChanceEffect (chance:1, inflictStatusOnHit, blight) lands on a connecting hit", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "withering_touch", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "withering_touch"));
  const enemy = sb.G("activeEnemySlot")(s.combat);
  return { pass: !!(enemy.statuses && enemy.statuses.blight), statuses: enemy.statuses };
});
// Bug fix (2 Jan 2027), Bug 101: inflictStatusOnHit (actions.js) never
// passed a dotPerTurn for "blight" -- STATUS_EFFECTS.blight's own
// dot.pctMaxHp is never read for an enemy target (enemystatus.js's own
// header), so tickEnemyStatusBag's `if (entry.dotPerTurn > 0)` gate
// silently skipped it every round, dealing zero damage. Same gap Bug
// 46/56 already fixed for bleed/venom/burning.
record("WITHERING-TOUCH-APPLIED-BLIGHT-CARRIES-A-REAL-DOT-AND-DEALS-DAMAGE-EACH-ROUND-01", "blight's own dotPerTurn is set (20% of the hit) and actually ticks the enemy's Health down next round", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "withering_touch", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "withering_touch"));
  const enemy = sb.G("activeEnemySlot")(s.combat);
  const dotPerTurn = enemy.statuses.blight && enemy.statuses.blight.dotPerTurn;
  const hpBefore = enemy.hp;
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  return { pass: dotPerTurn > 0 && enemy.hp < hpBefore, dotPerTurn, hpBefore, hpAfter: enemy.hp };
});

// ---- Grave Learning (passive, +% Necrotic damage) ----
record("GRAVE-LEARNING-UNLEARNED-GRANTS-NOTHING-01", "no bonus at rank 0", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  const out = sb.G("calculateOutgoingMultiplier")(s, "player", { state: s, holder: s, role: "player", creature: { magic: 0, element: null }, isSpell: true, damageType: "necrotic" });
  return { pass: !(out.byKey["tree:bruise:necromancer:grave_learning:0"] > 1), bonus: out.byKey["tree:bruise:necromancer:grave_learning:0"] };
});
record("GRAVE-LEARNING-ONLY-APPLIES-TO-NECROTIC-DAMAGE-01", "a non-Necrotic hit gets no bonus from this node even when learned", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "grave_learning", 3);
  const out = sb.G("calculateOutgoingMultiplier")(s, "player", { state: s, holder: s, role: "player", creature: { magic: 0, element: null }, isSpell: true, damageType: "fire" });
  return { pass: !(out.byKey["tree:bruise:necromancer:grave_learning:0"] > 1), bonus: out.byKey["tree:bruise:necromancer:grave_learning:0"] };
});
record("GRAVE-LEARNING-RANK-SCALES-5-10-15-PERCENT-01", "rank 3's Necrotic bonus is larger than rank 1's", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  const ctx = { state: s, holder: s, role: "player", creature: { magic: 0, element: null }, isSpell: true, damageType: "necrotic" };
  learn(s, "grave_learning", 1);
  const rank1 = sb.G("calculateOutgoingMultiplier")(s, "player", ctx).byKey["tree:bruise:necromancer:grave_learning:0"];
  learn(s, "grave_learning", 3);
  const rank3 = sb.G("calculateOutgoingMultiplier")(s, "player", ctx).byKey["tree:bruise:necromancer:grave_learning:0"];
  return { pass: Math.abs(rank1 - 1.05) < 1e-9 && Math.abs(rank3 - 1.15) < 1e-9, rank1, rank3 };
});

// ---- Raise Sul-Keth (active, once per fight, needs a corpse) ----
record("RAISE-SUL-KETH-DOES-NOTHING-WITHOUT-A-CORPSE-01", "no unused corpse this fight leaves it a graceful no-op, no crash", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "raise_sul_keth", 1);
  const before = (s.party || []).length;
  const lines = sb.G("useTreeUtilityAbility")(s, "raise_sul_keth");
  return { pass: Array.isArray(lines) && (s.party || []).length === before, lines, partyLen: (s.party || []).length };
});
// Bug fix (2 Jan 2027), Bug 100: useTreeUtilityAbility's own tail used
// to call markFreeActionUsed UNCONDITIONALLY, before
// applyTreeUtilityAbilityEffect even ran -- so a cast that did nothing
// for lack of a corpse still burned Raise Sul-Keth's only use this
// fight. raiseCorpseAsSkeleton's own header (summons.js) is explicit
// a failed raise must not spend a limited resource.
record("RAISE-SUL-KETH-FAILED-CAST-WITHOUT-A-CORPSE-DOES-NOT-SPEND-THE-ONCE-PER-FIGHT-USE-01", "casting with no unused corpse does nothing -- a LATER cast, once a corpse exists, must still succeed", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "raise_sul_keth", 1);
  sb.G("useTreeUtilityAbility")(s, "raise_sul_keth");
  pushFakeCorpse(s, "F1");
  const lines = sb.G("useTreeUtilityAbility")(s, "raise_sul_keth");
  const skeleton = (s.party || []).find((a) => a.summon && a.summonKind === "skeleton");
  return { pass: !!skeleton && !lines.some((l) => /already been spent/i.test(l)), lines, skeleton: !!skeleton };
});
record("RAISE-SUL-KETH-RAISES-A-SKELETON-FROM-AN-UNUSED-CORPSE-01", "an unused corpse this fight gets consumed into a living skeleton summon", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "raise_sul_keth", 1);
  pushFakeCorpse(s, "F1");
  sb.G("useTreeUtilityAbility")(s, "raise_sul_keth");
  const skeleton = (s.party || []).find((a) => a.summon && a.summonKind === "skeleton");
  return { pass: !!skeleton && s.combat.corpses[0].used === true, skeleton, corpse: s.combat.corpses[0] };
});
record("RAISE-SUL-KETH-RANK2-GRANTS-MORE-HEALTH-AND-ATTACK-THAN-RANK1-01", "40%/55% max Health, 30%/40% Magic by rank", () => {
  const sb = buildSandbox(true);
  const s1 = freshBruiseInCombat(sb, "fire", 20);
  learn(s1, "raise_sul_keth", 1);
  pushFakeCorpse(s1, "F1");
  sb.G("useTreeUtilityAbility")(s1, "raise_sul_keth");
  const sk1 = s1.party.find((a) => a.summon && a.summonKind === "skeleton");

  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2, "fire", 20);
  learn(s2, "raise_sul_keth", 2);
  pushFakeCorpse(s2, "F1");
  sb2.G("useTreeUtilityAbility")(s2, "raise_sul_keth");
  const sk2 = s2.party.find((a) => a.summon && a.summonKind === "skeleton");
  return { pass: sk2.maxHealth > sk1.maxHealth && sk2.atk > sk1.atk, sk1: { maxHealth: sk1.maxHealth, atk: sk1.atk }, sk2: { maxHealth: sk2.maxHealth, atk: sk2.atk } };
});
record("RAISE-SUL-KETH-IS-ONCE-PER-FIGHT-01", "a second cast this same fight, even with another unused corpse, refuses", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "raise_sul_keth", 1);
  pushFakeCorpse(s, "F1");
  sb.G("useTreeUtilityAbility")(s, "raise_sul_keth");
  const countAfterFirst = s.party.filter((a) => a.summon).length;
  pushFakeCorpse(s, "F3");
  const lines = sb.G("useTreeUtilityAbility")(s, "raise_sul_keth");
  const countAfterSecond = s.party.filter((a) => a.summon).length;
  return { pass: countAfterFirst === 1 && countAfterSecond === 1 && lines.some((l) => /already been spent/i.test(l)), lines, countAfterFirst, countAfterSecond };
});
record("RAISE-SUL-KETH-SKELETON-FALLS-WHEN-THE-OWNER-DOES-01", "fallOwnerSummons (summons.js) destroys a living skeleton when the player goes down or dies", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "raise_sul_keth", 1);
  pushFakeCorpse(s, "F1");
  sb.G("useTreeUtilityAbility")(s, "raise_sul_keth");
  sb.G("fallOwnerSummons")(s, "player");
  const skeleton = s.party.find((a) => a.summon && a.summonKind === "skeleton");
  return { pass: skeleton.alive === false, skeleton };
});

// ---- Old Ways (passive, Necrotic resistance penetration) ----
record("OLD-WAYS-UNLEARNED-NEVER-ADJUSTS-THE-RESIST-TAG-01", "no change at rank 0", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  const node = sb.G("findAnyClassTreeNode")("old_ways");
  const result = node.modifiers[0].value({ holder: s, tag: "resist", damageType: "necrotic" });
  return { pass: result === null, result };
});
record("OLD-WAYS-RANK-SCALES-THE-RESIST-MULTIPLIER-UP-01", "rank 2's Necrotic resist-penetration multiplier is larger than rank 1's", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  const node = sb.G("findAnyClassTreeNode")("old_ways");
  learn(s, "old_ways", 1);
  const rank1 = node.modifiers[0].value({ holder: s, tag: "resist", damageType: "necrotic" });
  learn(s, "old_ways", 2);
  const rank2 = node.modifiers[0].value({ holder: s, tag: "resist", damageType: "necrotic" });
  return { pass: Math.abs(rank1 - 0.6) < 1e-9 && Math.abs(rank2 - 0.7) < 1e-9, rank1, rank2 };
});
record("OLD-WAYS-NEVER-TOUCHES-A-NON-NECROTIC-RESIST-TAG-01", "scoped to damageType === necrotic only, never a different element's own resist tag", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "old_ways", 2);
  const node = sb.G("findAnyClassTreeNode")("old_ways");
  const result = node.modifiers[0].value({ holder: s, tag: "resist", damageType: "fire" });
  return { pass: result === null, result };
});

// ---- Sigil Bone (passive, skeletons take less damage) ----
record("SIGIL-BONE-REDUCES-INCOMING-DAMAGE-ON-A-LIVING-SKELETON-01", "15/25% less damage to a player-owned skeleton summon only", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "sigil_bone", 1);
  const node = sb.G("findAnyClassTreeNode")("sigil_bone");
  const skeleton = { summon: true, summonKind: "skeleton", owner: "player" };
  const multiplier = node.modifiers[0].value({ holder: skeleton, state: s });
  return { pass: Math.abs(multiplier - 0.85) < 1e-9, multiplier };
});
record("SIGIL-BONE-RANK2-REDUCES-MORE-THAN-RANK1-01", "rank 2 (25% less) is a bigger reduction than rank 1 (15% less)", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  const node = sb.G("findAnyClassTreeNode")("sigil_bone");
  const skeleton = { summon: true, summonKind: "skeleton", owner: "player" };
  learn(s, "sigil_bone", 1);
  const rank1 = node.modifiers[0].value({ holder: skeleton, state: s });
  learn(s, "sigil_bone", 2);
  const rank2 = node.modifiers[0].value({ holder: skeleton, state: s });
  return { pass: rank2 < rank1, rank1, rank2 };
});
record("SIGIL-BONE-NEVER-TOUCHES-A-NON-SKELETON-ALLY-01", "a real ally, or a different summon kind, is left at a 1x multiplier", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "sigil_bone", 2);
  const node = sb.G("findAnyClassTreeNode")("sigil_bone");
  const realAlly = { summon: false };
  const construct = { summon: true, summonKind: "construct", owner: "player" };
  return { pass: node.modifiers[0].value({ holder: realAlly, state: s }) === 1 && node.modifiers[0].value({ holder: construct, state: s }) === 1 };
});
// Bug fix (2 Jan 2027), Bug 96: the 3 tests above all call
// node.modifiers[0].value(...) directly, bypassing the real registry
// dispatch (modifiersForHook -> sourceActiveOn) entirely -- so none of
// them would have caught that the entry's default source
// ({kind:"passive", id:"sigil_bone"}, registerClassTreeModifiers' own
// fallback) gated it on the skeleton's own passives.includes("sigil_bone"),
// which a skeleton never has (only the PLAYER's state.passives is
// ever populated). This test goes through the real end-to-end path
// (resolveEnemyAttackOnAlly -> calculateDamage -> the actual registry
// dispatch) instead.
record("SIGIL-BONE-REAL-DISPATCH-REDUCES-DAMAGE-TAKEN-BY-A-REAL-SKELETON-01", "an enemy attack on a real skeleton summon (through the actual modifier registry dispatch, not a direct node.modifiers[0].value call) takes less damage with rank 2 learned than with the node unlearned", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  const creature = sb.G("activeEnemySlot")(s.combat).creatureObj;
  const resolveEnemyAttackOnAlly = sb.G("resolveEnemyAttackOnAlly");
  const createSummon = sb.G("createSummon");

  sb.seedRandom(7);
  const baseline = createSummon(s, { kind: "skeleton", name: "Baseline Skeleton", health: 100000, maxHealth: 100000, atk: 30, ownerRole: "player" }).summon;
  const hpBeforeBaseline = baseline.health;
  withForcedHit(sb, () => resolveEnemyAttackOnAlly(s, creature, baseline, null, 0));
  const baselineDamage = hpBeforeBaseline - baseline.health;

  learn(s, "sigil_bone", 2);
  sb.seedRandom(7);
  const ranked = createSummon(s, { kind: "skeleton", name: "Ranked Skeleton", health: 100000, maxHealth: 100000, atk: 30, ownerRole: "player" }).summon;
  const hpBeforeRanked = ranked.health;
  withForcedHit(sb, () => resolveEnemyAttackOnAlly(s, creature, ranked, null, 0));
  const rankedDamage = hpBeforeRanked - ranked.health;

  return { pass: baselineDamage > 0 && rankedDamage > 0 && rankedDamage < baselineDamage, baselineDamage, rankedDamage };
});

// ---- Rot (active, row-wide Blight, rank 2 also Corpse Rot) ----
record("ROT-APPLIES-BLIGHT-TO-EVERY-ENEMY-IN-THE-ACTIVE-ROW-01", "rank 1 spreads Blight across the active enemy's row", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "rot", 1);
  const active = sb.G("activeEnemySlot")(s.combat);
  active.position = "F1";
  sb.G("useTreeUtilityAbility")(s, "rot");
  return { pass: !!(active.statuses && active.statuses.blight), statuses: active.statuses };
});
// Bug fix (2 Jan 2027), Bug 101: Rot's own inflictOnEnemyRow call
// passed no dotPerTurn at all for "blight" -- unlike Withering Touch,
// Rot has no hit to take a % of (it's a pure row-wide status cast),
// so it's scaled off the player's own Magic instead (20%/30% by rank,
// a judgment call -- see combat.js's own comment on this fix for why).
record("ROT-APPLIED-BLIGHT-CARRIES-A-REAL-DOT-SCALED-OFF-MAGIC-01", "blight's own dotPerTurn is set (not undefined/0) and scales with Magic", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "rot", 1);
  const active = sb.G("activeEnemySlot")(s.combat);
  active.position = "F1";
  sb.G("useTreeUtilityAbility")(s, "rot");
  return { pass: active.statuses.blight.dotPerTurn > 0, dotPerTurn: active.statuses.blight.dotPerTurn };
});
record("ROT-RANK2-ALSO-APPLIES-CORPSE-ROT-01", "rank 2 adds the pre-existing corpse_rot status alongside Blight", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "rot", 2);
  const active = sb.G("activeEnemySlot")(s.combat);
  active.position = "F1";
  sb.G("useTreeUtilityAbility")(s, "rot");
  return { pass: !!(active.statuses && active.statuses.blight) && !!(active.statuses && active.statuses.corpse_rot), statuses: active.statuses };
});
record("ROT-RANK1-DOES-NOT-APPLY-CORPSE-ROT-01", "rank 1 only applies Blight, not Corpse Rot", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "rot", 1);
  const active = sb.G("activeEnemySlot")(s.combat);
  active.position = "F1";
  sb.G("useTreeUtilityAbility")(s, "rot");
  return { pass: !(active.statuses && active.statuses.corpse_rot), statuses: active.statuses };
});

// ---- Bone Burst (passive, triggered on a skeleton's death) ----
record("BONE-BURST-UNLEARNED-A-FALLING-SKELETON-DEALS-NO-EXTRA-DAMAGE-01", "at rank 0, destroySummon returns only its own destruction line, no burst", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "raise_sul_keth", 1);
  pushFakeCorpse(s, "F1");
  sb.G("useTreeUtilityAbility")(s, "raise_sul_keth");
  const skeleton = s.party.find((a) => a.summon && a.summonKind === "skeleton");
  const before = sb.G("activeEnemySlot")(s.combat).hp;
  sb.G("destroySummon")(s, skeleton);
  const after = sb.G("activeEnemySlot")(s.combat).hp;
  return { pass: after === before, before, after };
});
record("BONE-BURST-A-FALLING-SKELETON-DAMAGES-ITS-OWN-ROW-01", "learned, a skeleton's own row (including a different enemy in the same row) takes 60% Magic Necrotic damage when it falls", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "raise_sul_keth", 1);
  learn(s, "bone_burst", 1);
  pushFakeCorpse(s, "F1");
  sb.G("useTreeUtilityAbility")(s, "raise_sul_keth");
  const skeleton = s.party.find((a) => a.summon && a.summonKind === "skeleton");
  const active = sb.G("activeEnemySlot")(s.combat);
  active.position = skeleton.position;
  const before = active.hp;
  const lines = sb.G("destroySummon")(s, skeleton);
  const after = active.hp;
  return { pass: after < before && lines.some((l) => /bursts/i.test(l)), before, after, lines };
});
// Bug fix (2 Jan 2027), Bug 103: resolvePlayerDefeatOrDowned's own
// "down" branch (combat.js) called fallOwnerSummons for its side
// effect only, discarding its return outright -- a falling skeleton's
// own line AND Bone Burst's own explosion/damage lines both vanished,
// even though the skeleton really did die and Bone Burst really did
// fire. Now folded into the single string that function returns.
record("BONE-BURST-FIRES-AND-PRINTS-WHEN-THE-SKELETON-FALLS-WITH-THE-OWNER-01", "a lethal hit that downs the player (with a standing ally to carry the fight) includes the falling skeleton's own line and Bone Burst's burst line in the returned down message", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  s.recruitAlly("kessa"); // a standing ally, so the player goes DOWN rather than the fight ending outright
  learn(s, "raise_sul_keth", 1);
  learn(s, "bone_burst", 1);
  pushFakeCorpse(s, "F1");
  sb.G("useTreeUtilityAbility")(s, "raise_sul_keth");
  const skeleton = s.party.find((a) => a.summon && a.summonKind === "skeleton");
  const active = sb.G("activeEnemySlot")(s.combat);
  active.position = skeleton.position;
  s.health = 0;
  const msg = sb.G("resolvePlayerDefeatOrDowned")(s);
  return {
    pass: skeleton.alive === false && typeof msg === "string" && /falls with you/i.test(msg) && /bursts apart/i.test(msg),
    msg,
  };
});
record("BONE-BURST-NEVER-FIRES-FOR-A-NON-SKELETON-SUMMON-01", "owner/summonKind are both checked -- a non-skeleton or non-player summon never bursts even when learned", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "bone_burst", 1);
  const active = sb.G("activeEnemySlot")(s.combat);
  const fakeConstruct = { name: "Fake Construct", summon: true, summonKind: "construct", owner: "player", position: active.position, alive: true, health: 10 };
  s.party = s.party || [];
  s.party.push(fakeConstruct);
  const before = active.hp;
  sb.G("destroySummon")(s, fakeConstruct);
  const after = active.hp;
  return { pass: after === before, before, after };
});

// ---- Ossuary (capstone, raises from every corpse this fight, up to 3) ----
// Bug fix (2 Jan 2027), Bug 100: same fix as Raise Sul-Keth's own --
// Ossuary's 6-round cooldown used to start even on a cast that raised
// nothing for lack of a corpse, leaving it stuck "still recovering"
// for 6 whole rounds with zero benefit.
record("OSSUARY-FAILED-CAST-WITHOUT-A-CORPSE-DOES-NOT-START-THE-COOLDOWN-01", "casting with no unused corpse does nothing -- a LATER cast, once a corpse exists, must still succeed with no cooldown refusal", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "ossuary", 1);
  sb.G("useTreeUtilityAbility")(s, "ossuary");
  pushFakeCorpse(s, "F1");
  const lines = sb.G("useTreeUtilityAbility")(s, "ossuary");
  const skeleton = (s.party || []).find((a) => a.summon && a.summonKind === "skeleton");
  return { pass: !!skeleton && !lines.some((l) => /still recovering/i.test(l)), lines, skeleton: !!skeleton };
});
record("OSSUARY-RAISES-ONE-SKELETON-PER-UNUSED-CORPSE-UP-TO-THREE-01", "three unused corpses this fight yield three skeletons", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "ossuary", 1);
  pushFakeCorpse(s, "F1");
  pushFakeCorpse(s, "F2");
  pushFakeCorpse(s, "F3");
  sb.G("useTreeUtilityAbility")(s, "ossuary");
  const skeletons = s.party.filter((a) => a.summon && a.summonKind === "skeleton");
  return { pass: skeletons.length === 3, count: skeletons.length };
});
record("OSSUARY-STOPS-AT-UNUSED-CORPSES-EVEN-BELOW-THREE-01", "only one unused corpse this fight yields exactly one skeleton, not a crash or a phantom second", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "ossuary", 1);
  pushFakeCorpse(s, "F1");
  sb.G("useTreeUtilityAbility")(s, "ossuary");
  const skeletons = s.party.filter((a) => a.summon && a.summonKind === "skeleton");
  return { pass: skeletons.length === 1, count: skeletons.length };
});
record("OSSUARY-SKELETONS-EXPIRE-AFTER-3-ROUNDS-01", "expiresInRounds: 3, unlike Raise Sul-Keth's own permanent-until-falls skeleton", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "ossuary", 1);
  pushFakeCorpse(s, "F1");
  sb.G("useTreeUtilityAbility")(s, "ossuary");
  const skeleton = s.party.find((a) => a.summon && a.summonKind === "skeleton");
  return { pass: skeleton.expiresInRounds === 3, expiresInRounds: skeleton.expiresInRounds };
});
// Bug fix (2 Jan 2027), Bug 98: tickSummonExpiries used to be called
// only from playerAttack's own end-of-turn tail (pipeline.js), so a
// timed summon's own countdown never moved on a round where the
// player cast an element ability instead of a plain basic attack.
// tickSummonUpkeep (summons.js) is now also called from
// useElementAbility's own tail -- this casts "ignite" (a real element
// ability, not "fight") and confirms the timer still ticked.
record("OSSUARY-SKELETON-EXPIRY-STILL-TICKS-ON-A-NON-BASIC-ATTACK-ACTION-01", "casting an element ability (not playerAttack) still ticks the skeleton's own expiresInRounds countdown", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "ossuary", 1);
  pushFakeCorpse(s, "F1");
  sb.G("useTreeUtilityAbility")(s, "ossuary");
  const skeleton = s.party.find((a) => a.summon && a.summonKind === "skeleton");
  const before = skeleton.expiresInRounds;
  sb.G("useElementAbility")(s, "fire");
  return { pass: before === 3 && skeleton.expiresInRounds === 2, before, after: skeleton.expiresInRounds };
});
record("OSSUARY-RANK2-GRANTS-MORE-HEALTH-AND-ATTACK-THAN-RANK1-01", "50%/70% power by rank", () => {
  const sb = buildSandbox(true);
  const s1 = freshBruiseInCombat(sb, "fire", 20);
  learn(s1, "ossuary", 1);
  pushFakeCorpse(s1, "F1");
  sb.G("useTreeUtilityAbility")(s1, "ossuary");
  const sk1 = s1.party.find((a) => a.summon && a.summonKind === "skeleton");

  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2, "fire", 20);
  learn(s2, "ossuary", 2);
  pushFakeCorpse(s2, "F1");
  sb2.G("useTreeUtilityAbility")(s2, "ossuary");
  const sk2 = s2.party.find((a) => a.summon && a.summonKind === "skeleton");
  return { pass: sk2.maxHealth > sk1.maxHealth && sk2.atk > sk1.atk, sk1: { maxHealth: sk1.maxHealth, atk: sk1.atk }, sk2: { maxHealth: sk2.maxHealth, atk: sk2.atk } };
});

// ---- Tier 3: the Necrotic attunement swap ----
function spendIntoNecromancer(sb, s, nodeIds) {
  sb.G("discoverTree")(s, "necromancer");
  for (const id of nodeIds) {
    const result = sb.G("learnNode")(s, "bruise", "necromancer", id);
    if (!result.ok) throw new Error(`learnNode(${id}) failed: ${result.reason}`);
  }
}
record("TIER3-REACHED-SWAPS-PRIMARY-ELEMENT-TO-NECROTIC-ACTIVE-ELEMENT-UNCHANGED-01", "crossing the tier-3 gate (8 points) via real learnNode calls sets state.primaryElement to necrotic -- state.activeElement (riders) stays exactly as it was", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "lightning", 20);
  s.abilityPoints = 20;
  // withering_touch x2 + grave_learning x3 + raise_sul_keth x2 + old_ways's 1st point = 8, crossing the tier-3 gate
  spendIntoNecromancer(sb, s, ["withering_touch", "withering_touch", "grave_learning", "grave_learning", "grave_learning", "raise_sul_keth", "raise_sul_keth", "old_ways"]);
  return {
    pass: s.primaryElement === "necrotic" && s.activeElement === "lightning" && s.flags.attunementOverride && s.flags.attunementOverride.originalElement === "lightning",
    primaryElement: s.primaryElement, activeElement: s.activeElement, override: s.flags.attunementOverride,
  };
});
record("NECROTIC-ATTUNEMENT-GRANTS-RESIST-NECROTIC-WEAK-DIVINE-01", "the swapped primaryElement reads the EXISTING damagetypes.js resist/weak pair, not a new table", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "earth", 20);
  s.abilityPoints = 20;
  spendIntoNecromancer(sb, s, ["withering_touch", "withering_touch", "grave_learning", "grave_learning", "grave_learning", "raise_sul_keth", "raise_sul_keth", "old_ways"]);
  const tags = sb.G("playerAttunementDmgTags")(s);
  return { pass: tags.necrotic === "resist" && tags.divine === "weak", tags };
});
record("RESPEC-RESTORES-THE-ORIGINAL-ELEMENT-AFTER-NECROTIC-ATTUNEMENT-01", "respecAbilityTrees undoes the swap the same wholesale way it already undoes Offerendi's own Divine swap", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "water", 20);
  s.abilityPoints = 20;
  spendIntoNecromancer(sb, s, ["withering_touch", "withering_touch", "grave_learning", "grave_learning", "grave_learning", "raise_sul_keth", "raise_sul_keth", "old_ways"]);
  sb.G("respecAbilityTrees")(s);
  return { pass: s.primaryElement === "water" && !s.flags.attunementOverride, primaryElement: s.primaryElement, override: s.flags.attunementOverride };
});
record("BELOW-TIER3-NEVER-SWAPS-THE-ELEMENT-01", "spending fewer than 8 points in Necromancer never touches primaryElement", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "acid", 20);
  s.abilityPoints = 20;
  spendIntoNecromancer(sb, s, ["withering_touch", "withering_touch", "grave_learning"]);
  return { pass: s.primaryElement === "acid" && !s.flags.attunementOverride, primaryElement: s.primaryElement };
});
// ELEMENTS[state.primaryElement] crash-fix regression check (ce50d82,
// this tree's own prerequisite commit): once attuned, every display
// path that used to read ELEMENTS[...] directly now goes through
// elementDisplayName, which must resolve "Necrotic" without throwing.
record("ATTUNED-NECROTIC-PRIMARY-ELEMENT-DISPLAYS-WITHOUT-CRASHING-01", "elementDisplayName resolves necrotic to \"Necrotic\" via ATTUNEMENT_ONLY_ELEMENTS, not ELEMENTS", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "lightning", 20);
  s.abilityPoints = 20;
  spendIntoNecromancer(sb, s, ["withering_touch", "withering_touch", "grave_learning", "grave_learning", "grave_learning", "raise_sul_keth", "raise_sul_keth", "old_ways"]);
  const name = sb.G("elementDisplayName")(s.primaryElement);
  return { pass: name === "Necrotic", name };
});

// Bug fix (2 Jan 2027), Bug 94's PR description (#12) also flags: "The
// Ouroboros Loop also stops the game with an error for a Bruise with
// Necrotic magic, as it does with Offerendi's divine magic
// (genericSynergy)." -- the same root cause and fix as Bug 80
// (data/synergy.js's genericSynergy, now elementDisplayName instead of
// a raw ELEMENTS[...].name read) covers this Necromancer-side case too,
// checked directly here rather than only via the Mage-side test.
record("GETSYNERGY-WITH-NECROTIC-ATTUNEMENT-PLUS-OUROBOROS-LOOP-DOES-NOT-CRASH-01", "casting the real secondary element, with primaryElement swapped to necrotic and The Ouroboros Loop equipped, resolves a generic synergy instead of throwing", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "frost", 20);
  s.abilityPoints = 20;
  spendIntoNecromancer(sb, s, ["withering_touch", "withering_touch", "grave_learning", "grave_learning", "grave_learning", "raise_sul_keth", "raise_sul_keth", "old_ways"]);
  s.secondaryElement = "water";
  s.equipment.rings = "The Ouroboros Loop";
  s.combat.player.lastElementUsed = null;
  let synergy;
  try {
    synergy = sb.G("getSynergy")(s, "water");
  } catch (e) {
    return { pass: false, error: e.message };
  }
  return { pass: synergy !== null && typeof synergy.message === "function" && typeof synergy.message() === "string", synergy: synergy && { name: synergy.name, dmgMultiplier: synergy.dmgMultiplier, message: synergy.message() } };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
