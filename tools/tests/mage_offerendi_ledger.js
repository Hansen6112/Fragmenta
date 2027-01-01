// Mage class trees (24 Dec): the class's secret 4th tree, Offerendi,
// the Path of Faith. Covers tier gate reachability (structural, same
// shape every other tree's own audit checks) plus all 5 actives
// (Offering, Benediction, Judgment, Overreach, Answered Prayer) and
// all 3 passives (Fervor, Duress, Martyr's Resolve), per the governing
// instruction ("each tree's tests cover its tier gates and every
// active").
//
// New generic engine primitives this tree needed, each exercised here:
//  - tree.attunementAtTier (new tree-level field, makeTree/abilitytrees.js)
//    + learnNode's own branch (engine/abilitytrees.js): once `tier`
//    points are spent in this tree, state.primaryElement becomes
//    `element`, stashed in state.flags.attunementOverride for
//    respecAbilityTrees to restore -- "reaching tier 3 changes the
//    caster's attunement to Divine." Reads the EXISTING
//    ATTUNEMENT_TAG_PAIRS.divine entry (damagetypes.js), committed in
//    an earlier tree in anticipation of exactly this; no new resist/
//    weak table needed. state.activeElement is untouched either way.
//  - action.missingHealthMagicPctPerTenth / action.doublesBelowCasterHpPct
//    (new, generic action-level fields, pipeline.js's isSpell branch):
//    Judgment's smooth per-tenth scaling and Answered Prayer's discrete
//    "doubled below 25% Health," both folded into magicPct the same
//    place magicPctByRank itself is read.
//  - pendingNextAttackBuff's own "pct" half, now ALSO consumed by the
//    isSpell branch (pipeline.js) -- previously only the physical
//    branch read it (Red Tithe, a Warrior ability, never reaches
//    isSpell), a safe no-op for every existing caster until Overreach
//    became the first SPELL-side writer.
//  - ability.selfHarmChanceThenNextAttackBuff (new, generic node-ability
//    field, combat.js): Red Tithe's own selfHealthCostThenNextAttackBuff
//    sibling, but the self-harm is a CHANCE, not a guaranteed cost.
//  - tree:offerendi:martyrs_resolve (modifiers.js): the first PLAYER
//    ability-tree node on the real cheatDeath chain (every other entry
//    there is gear/sets) -- no used-flag of its own, rides the Tier 2
//    item 5 shared per-fight floor.
//  - tree:offerendi:fervor (modifiers.js): the real calculateDamage.baseRoll
//    hook, same "reroll and keep the higher" shape as Arcane
//    Convergence (gear), just on a player ability-tree node and
//    rank-scaled (rank 2 rerolls twice).
//
// Doc ambiguity (flagged, not guessed -- see this tree's own commit
// message for the full reasoning): Answered Prayer is built as its
// "area Divine damage" half only. The doc also describes a "party
// heal" half, but useTreeAbility's own dispatch (combat.js) is a
// strict if(node.ability.action)/else between the attack path and the
// utility path -- no existing primitive lets one node fire both, and
// this tree's own ground rules ask a new primitive to be checked, not
// assumed. Not tested here since it isn't built.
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
  s.health = 1000; s.maxHealth = 1000;
  sb.G("activeEnemySlot")(s.combat).hp = 100000;
  sb.G("activeEnemySlot")(s.combat).maxHp = 100000;
  return s;
}
function addEnemy(sb, s, position) {
  const template = sb.G("BESTIARY").stoneback_beetle;
  const creature2 = sb.G("buildFightCreature")(template, 20, template.dangerClass, "stoneback_beetle");
  const record2 = sb.G("buildSummonedEnemyRecord")("stoneback_beetle", creature2, "test", false, null, true);
  s.combat.enemies.push(record2);
  record2.position = position;
  record2.hp = 100000;
  record2.maxHp = 100000;
  return record2;
}
function withForcedMiss(sb, fn) {
  sb.G("__savedRandom = Math.random; Math.random = () => 0.999;");
  try { return fn(); } finally { sb.G("Math.random = __savedRandom;"); }
}
function withForcedHit(sb, fn) {
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => true;");
  try { return fn(); } finally { sb.G("attackConnects = __savedAttackConnects;"); }
}
function withForcedChance(sb, chance, fn) {
  sb.G(`__savedRandom = Math.random; Math.random = () => ${chance};`);
  try { return fn(); } finally { sb.G("Math.random = __savedRandom;"); }
}
function withRandomSequence(sb, sequence, fn) {
  sb.G(`__savedRandom = Math.random; __seq = ${JSON.stringify(sequence)}; __seqI = 0; Math.random = () => __seq[Math.min(__seqI++, __seq.length - 1)];`);
  try { return fn(); } finally { sb.G("Math.random = __savedRandom;"); }
}
// learnNode (engine/abilitytrees.js) is the only thing that pushes a
// node's id onto state.passives (read by sourceActiveOn's "passive"
// case, modifiers.js) -- this file's own learn() helper mirrors that
// side effect directly, same convention mage_warding_ledger.js/
// mage_kabal_discipline_ledger.js already use.
function learn(s, nodeId, rank) {
  s.learnedNodes[nodeId] = rank;
  if (!Array.isArray(s.passives)) s.passives = [];
  if (!s.passives.includes(nodeId)) s.passives.push(nodeId);
}

// ---- Tier gates (structural, same shape every other tree's own audit) ----
record("OFFERENDI-TOTAL-POINTS-MATCH-DOC-16-01", "Offerendi's 8 nodes sum to 16 points to master, exactly matching the doc", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").mage.find((t) => t.id === "offerendi");
  const total = tree.nodes.reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: total === 16 && tree.nodes.length === 8, total, nodeCount: tree.nodes.length };
});
record("OFFERENDI-EVERY-TIER-GATE-IS-REACHABLE-BY-REAL-SPENDING-01", "each tier gate (3/8/14) is reachable by real points spent in strictly lower tiers, no tierGates override needed", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").mage.find((t) => t.id === "offerendi");
  const gates = sb.G("TREE_TIER_GATES");
  const below = (tier) => tree.nodes.filter((n) => n.tier < tier).reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: tree.tierGates === null && below(2) >= gates[2] && below(3) >= gates[3] && below(4) >= gates[4], tier2: below(2), tier3: below(3), tier4: below(4) };
});
record("OFFERENDI-IS-A-SECRET-TREE-01", "kind: 'secret', unlock: discovery -- same shape Deepfire Alchemy already established", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").mage.find((t) => t.id === "offerendi");
  return { pass: tree.kind === "secret" && tree.unlock && tree.unlock.type === "discovery" };
});

// ---- Offering (active, basic Divine attack) ----
record("OFFERING-RESOLVES-TO-DIVINE-REGARDLESS-OF-ACTIVE-ELEMENT-01", "Offering's declared damageType is the literal string 'divine', which resolveDamageType returns unconditionally ahead of any weapon/creature fallback", () => {
  const sb = buildSandbox(true);
  const node = sb.G("findAnyClassTreeNode")("offering");
  const action = node.ability.action;
  const resolveDamageType = sb.G("resolveDamageType");
  const resolved1 = resolveDamageType(action, "fire", "lightning", "lightning");
  const resolved2 = resolveDamageType(action, "acid", "acid", "acid");
  return { pass: resolved1 === "divine" && resolved2 === "divine", resolved1, resolved2 };
});
record("OFFERING-DEALS-MAGIC-SCALING-DAMAGE-BY-RANK-01", "rank 3 (120% Magic) deals more direct damage than rank 1 (90% Magic)", () => {
  const sb = buildSandbox(true);
  const s1 = freshMageInCombat(sb, "lightning", 20);
  learn(s1, "offering", 1);
  const before1 = sb.G("activeEnemySlot")(s1.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s1, "offering"));
  const dmg1 = before1 - sb.G("activeEnemySlot")(s1.combat).hp;

  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2, "lightning", 20);
  learn(s2, "offering", 3);
  const before2 = sb2.G("activeEnemySlot")(s2.combat).hp;
  withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "offering"));
  const dmg2 = before2 - sb2.G("activeEnemySlot")(s2.combat).hp;
  return { pass: dmg1 > 0 && dmg2 > dmg1, dmg1, dmg2 };
});

// ---- Fervor (passive, baseRoll reroll advantage) ----
record("FERVOR-RANK1-REROLLS-ONCE-01", "rank 1 rerolls once -- a single low roll followed by a single high roll keeps the high one", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "fervor", 1);
  const result = withRandomSequence(sb, [0.0, 0.999], () => sb.G("calculateBaseRollAdvantage")(s, "player", { holder: s, role: "player", base: 1, magic: 50 }));
  return { pass: result === 48, result }; // only the FIRST sequence value (0.0 -> 48) is ever consumed; base=1 loses to it
});
record("FERVOR-RANK2-REROLLS-TWICE-KEEPS-BEST-OF-THREE-01", "rank 2 rerolls twice -- a low first roll followed by a high second roll proves a genuine SECOND independent roll happened", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "fervor", 2);
  const result = withRandomSequence(sb, [0.0, 0.999], () => sb.G("calculateBaseRollAdvantage")(s, "player", { holder: s, role: "player", base: 1, magic: 50 }));
  return { pass: result === 52, result }; // first reroll (0.0) -> 48, second reroll (0.999) -> 52, kept as the new max
});
record("FERVOR-UNLEARNED-NEVER-REROLLS-01", "with fervor at rank 0, the hook is a no-op -- the original base wins even against a roll that would otherwise beat it", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  const result = withForcedChance(sb, 0.999, () => sb.G("calculateBaseRollAdvantage")(s, "player", { holder: s, role: "player", base: 999, magic: 50 }));
  return { pass: result === 999, result };
});

// ---- Duress (passive, below-50%/25% Health damage scaling) ----
record("DURESS-ABOVE-50-PERCENT-HEALTH-GRANTS-NOTHING-01", "no bonus while above 50% Health, any rank", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  s.maxHealth = 100; s.health = 60;
  learn(s, "duress", 2);
  const out = sb.G("calculateOutgoingMultiplier")(s, "player", { state: s, holder: s, role: "player", creature: { magic: 0, element: null }, isSpell: true });
  return { pass: !(out.byKey["tree:mage:offerendi:duress:0"] > 1), bonus: out.byKey["tree:mage:offerendi:duress:0"] };
});
record("DURESS-BELOW-50-PERCENT-GRANTS-RANK-SCALED-BONUS-01", "rank 2's +10% below 50% Health is larger than rank 1's +6%", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  s.maxHealth = 100; s.health = 40;
  const ctx = { state: s, holder: s, role: "player", creature: { magic: 0, element: null }, isSpell: true };
  learn(s, "duress", 1);
  const rank1 = sb.G("calculateOutgoingMultiplier")(s, "player", ctx).byKey["tree:mage:offerendi:duress:0"];
  learn(s, "duress", 2);
  const rank2 = sb.G("calculateOutgoingMultiplier")(s, "player", ctx).byKey["tree:mage:offerendi:duress:0"];
  return { pass: Math.abs(rank1 - 1.06) < 1e-9 && Math.abs(rank2 - 1.10) < 1e-9, rank1, rank2 };
});
record("DURESS-BELOW-25-PERCENT-GRANTS-THE-LARGER-TIER-01", "below 25% Health, rank 2's bonus jumps to +20% -- a bigger step than the 50% tier's own +10%", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  s.maxHealth = 100; s.health = 10;
  learn(s, "duress", 2);
  const out = sb.G("calculateOutgoingMultiplier")(s, "player", { state: s, holder: s, role: "player", creature: { magic: 0, element: null }, isSpell: true });
  return { pass: Math.abs(out.byKey["tree:mage:offerendi:duress:0"] - 1.20) < 1e-9, bonus: out.byKey["tree:mage:offerendi:duress:0"] };
});

// ---- Benediction (active, heal+cleanse) ----
record("BENEDICTION-HEALS-AND-CLEANSES-AT-RANK-1-01", "rank 1 clears every playerStatuses entry AND heals for 15% of max Health -- unlike Field Triage's own cleanse-only rank 1, Benediction heals from rank 1", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  s.combat.player.playerStatuses.bleed = { name: "Bleed", turnsLeft: 3, stacks: 1 };
  s.health = 1;
  learn(s, "benediction", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "benediction"));
  return { pass: Object.keys(s.combat.player.playerStatuses).length === 0 && s.health === 1 + Math.round(s.maxHealth * 0.15), statuses: s.combat.player.playerStatuses, health: s.health };
});
record("BENEDICTION-RANK2-HEALS-MORE-THAN-RANK1-01", "rank 2 (25%) heals for more than rank 1 (15%)", () => {
  const sb = buildSandbox(true);
  const s1 = freshMageInCombat(sb, "fire", 20);
  s1.health = 1;
  learn(s1, "benediction", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s1, "benediction"));
  const healed1 = s1.health;

  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2, "fire", 20);
  s2.health = 1;
  learn(s2, "benediction", 2);
  withForcedMiss(sb2, () => sb2.G("useTreeAbility")(s2, "benediction"));
  const healed2 = s2.health;
  return { pass: healed2 > healed1, healed1, healed2 };
});

// ---- Judgment (active, scales with missing Health) ----
record("JUDGMENT-RESOLVES-TO-DIVINE-01", "Judgment's declared damageType is also the literal string 'divine'", () => {
  const sb = buildSandbox(true);
  const node = sb.G("findAnyClassTreeNode")("judgment");
  const resolved = sb.G("resolveDamageType")(node.ability.action, "fire", "fire", "fire");
  return { pass: resolved === "divine", resolved };
});
record("JUDGMENT-DEALS-MORE-DAMAGE-THE-LOWER-YOUR-OWN-HEALTH-01", "missingHealthMagicPctPerTenth folds a live missing-Health bonus into magicPct -- casting at 5% Health deals more than casting at full Health", () => {
  const sb = buildSandbox(true);
  const s1 = freshMageInCombat(sb, "fire", 20);
  learn(s1, "judgment", 1);
  const before1 = sb.G("activeEnemySlot")(s1.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s1, "judgment"));
  const dmgFull = before1 - sb.G("activeEnemySlot")(s1.combat).hp;

  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2, "fire", 20);
  learn(s2, "judgment", 1);
  s2.health = Math.round(s2.maxHealth * 0.05);
  const before2 = sb2.G("activeEnemySlot")(s2.combat).hp;
  withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "judgment"));
  const dmgLow = before2 - sb2.G("activeEnemySlot")(s2.combat).hp;
  return { pass: dmgLow > dmgFull, dmgFull, dmgLow };
});
record("JUDGMENT-RANK2-SCALES-FASTER-WITH-MISSING-HEALTH-THAN-RANK1-01", "rank 2's own per-tenth bonus (9%) outpaces rank 1's (6%) at the same missing-Health amount", () => {
  const sb = buildSandbox(true);
  const s1 = freshMageInCombat(sb, "fire", 20);
  learn(s1, "judgment", 1);
  s1.health = Math.round(s1.maxHealth * 0.05);
  const before1 = sb.G("activeEnemySlot")(s1.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s1, "judgment"));
  const dmgRank1 = before1 - sb.G("activeEnemySlot")(s1.combat).hp;

  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2, "fire", 20);
  learn(s2, "judgment", 2);
  s2.health = Math.round(s2.maxHealth * 0.05);
  const before2 = sb2.G("activeEnemySlot")(s2.combat).hp;
  withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "judgment"));
  const dmgRank2 = before2 - sb2.G("activeEnemySlot")(s2.combat).hp;
  return { pass: dmgRank2 > dmgRank1, dmgRank1, dmgRank2 };
});

// ---- Overreach (active, next-spell multiplier with a self-harm chance) ----
record("OVERREACH-GUARANTEED-HARM-WHEN-CHANCE-ROLLS-BELOW-THRESHOLD-01", "a forced-low roll (below 35%) pays the self-harm Health cost", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  s.health = 1000; s.maxHealth = 1000;
  learn(s, "overreach", 1);
  withForcedChance(sb, 0.0, () => sb.G("useTreeAbility")(s, "overreach"));
  return { pass: s.health < 1000 && !!s.combat.player.pendingNextAttackBuff, health: s.health, buff: s.combat.player.pendingNextAttackBuff };
});
record("OVERREACH-NO-HARM-WHEN-CHANCE-ROLLS-ABOVE-THRESHOLD-01", "a forced-high roll (above 35%) skips the self-harm cost but still grants the buff", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  s.health = 1000; s.maxHealth = 1000;
  learn(s, "overreach", 1);
  withForcedChance(sb, 0.999, () => sb.G("useTreeAbility")(s, "overreach"));
  return { pass: s.health === 1000 && !!s.combat.player.pendingNextAttackBuff, health: s.health, buff: s.combat.player.pendingNextAttackBuff };
});
record("OVERREACH-BUFF-HAS-NO-FORCEDAMAGETYPE-01", "unlike Red Tithe, Overreach's own pendingNextAttackBuff never forces a damage type -- the buffed spell keeps its own", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "overreach", 1);
  withForcedChance(sb, 0.999, () => sb.G("useTreeAbility")(s, "overreach"));
  return { pass: s.combat.player.pendingNextAttackBuff.forceDamageType === undefined, buff: s.combat.player.pendingNextAttackBuff };
});
record("OVERREACH-BUFF-BOOSTS-THE-VERY-NEXT-SPELLS-DAMAGE-01", "pendingNextAttackBuff's pct half, now ALSO consumed by the isSpell branch -- a buffed Offering hits harder than an unbuffed one", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "offering", 1);
  const before1 = sb.G("activeEnemySlot")(s.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "offering"));
  const dmgUnbuffed = before1 - sb.G("activeEnemySlot")(s.combat).hp;

  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2, "fire", 20);
  learn(s2, "offering", 1);
  s2.combat.player.pendingNextAttackBuff = { pct: 0.5 };
  const before2 = sb2.G("activeEnemySlot")(s2.combat).hp;
  withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "offering"));
  const dmgBuffed = before2 - sb2.G("activeEnemySlot")(s2.combat).hp;
  return { pass: dmgBuffed > dmgUnbuffed && s2.combat.player.pendingNextAttackBuff === null, dmgUnbuffed, dmgBuffed };
});

// ---- Martyr's Resolve (passive, once-per-fight survive-at-1) ----
record("MARTYRS-RESOLVE-SAVES-FROM-A-LETHAL-HIT-AT-1-HEALTH-01", "the real checkDeathPrevention/cheatDeath dispatch -- a lethal hit instead leaves the player at 1 Health and spends the shared floor", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "martyrs_resolve", 1);
  s.health = -5;
  const msg = sb.G("checkDeathPrevention")(s);
  return { pass: !!msg && s.health === 1 && s.combat.player.cheatDeathFloorUsed === true, msg, health: s.health };
});
record("MARTYRS-RESOLVE-RESPECTS-THE-SHARED-PER-FIGHT-FLOOR-01", "Tier 2 item 5's floor is per combatant across ALL sources -- an already-spent floor blocks Martyr's Resolve too, same as it blocks a second gear save", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "martyrs_resolve", 1);
  s.combat.player.cheatDeathFloorUsed = true;
  s.health = -5;
  const msg = sb.G("checkDeathPrevention")(s);
  return { pass: msg === null, msg };
});
record("MARTYRS-RESOLVE-UNLEARNED-NEVER-SAVES-01", "with the node unlearned, checkDeathPrevention finds no save to make", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  s.health = -5;
  const msg = sb.G("checkDeathPrevention")(s);
  return { pass: msg === null, msg };
});

// ---- Answered Prayer (capstone, area Divine damage) ----
record("ANSWERED-PRAYER-HITS-EVERY-ENEMY-01", "packSplash with no row restriction -- every living enemy besides the primary takes damage too", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "answered_prayer", 1);
  s.combat.enemies.length = 1;
  s.combat.enemies[0].position = "F1";
  s.combat.enemies[0].hp = 100000;
  const second = addEnemy(sb, s, "F2");
  const third = addEnemy(sb, s, "B1");
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "answered_prayer"));
  return { pass: second.hp < 100000 && third.hp < 100000, secondHp: second.hp, thirdHp: third.hp };
});
record("ANSWERED-PRAYER-RESOLVES-TO-DIVINE-01", "Answered Prayer's declared damageType is also the literal string 'divine'", () => {
  const sb = buildSandbox(true);
  const node = sb.G("findAnyClassTreeNode")("answered_prayer");
  const resolved = sb.G("resolveDamageType")(node.ability.action, "water", "water", "water");
  return { pass: resolved === "divine", resolved };
});
record("ANSWERED-PRAYER-DOUBLES-MAGICPCT-BELOW-25-PERCENT-HEALTH-01", "doublesBelowCasterHpPct: 0.25 -- casting below 25% Health deals MORE than double a full-Health cast. Pinned to a single enemy (the default stoneback_beetle encounter is a group that Answered Prayer one-shots, so a group-wide before/after read would measure cascading kills across DIFFERENT creatures) AND a fixed high Math.random (0.999) for BOTH casts, so the +-2 variance roll and the crit chance roll are identical and non-critical in each run. The final-damage ratio is intentionally NOT pinned near exactly 2x: mitigate()'s own curve (power^2/(power+d), combat.js) is convex against a fixed enemy Defense, so doubling raw magicPct going in yields something north of double coming out the other side for any enemy with nonzero effective Defense -- this is an existing, correct engine property (true of ANY ability that doubles its own power against this same curve, not special to Offerendi), so the bound only checks 'strictly more than double,' not a tight multiple.", () => {
  const sb = buildSandbox(true);
  const s1 = freshMageInCombat(sb, "fire", 20);
  s1.combat.enemies.length = 1;
  s1.combat.enemies[0].hp = 100000; s1.combat.enemies[0].maxHp = 100000;
  learn(s1, "answered_prayer", 1);
  const before1 = sb.G("activeEnemySlot")(s1.combat).hp;
  withForcedHit(sb, () => withForcedChance(sb, 0.999, () => sb.G("useTreeAbility")(s1, "answered_prayer")));
  const dmgFull = before1 - sb.G("activeEnemySlot")(s1.combat).hp;

  const sb2 = buildSandbox(true);
  const s2 = freshMageInCombat(sb2, "fire", 20);
  s2.combat.enemies.length = 1;
  s2.combat.enemies[0].hp = 100000; s2.combat.enemies[0].maxHp = 100000;
  learn(s2, "answered_prayer", 1);
  s2.health = Math.round(s2.maxHealth * 0.10);
  const before2 = sb2.G("activeEnemySlot")(s2.combat).hp;
  withForcedHit(sb2, () => withForcedChance(sb2, 0.999, () => sb2.G("useTreeAbility")(s2, "answered_prayer")));
  const dmgLow = before2 - sb2.G("activeEnemySlot")(s2.combat).hp;
  const ratio = dmgLow / dmgFull;
  return { pass: ratio > 2.0, dmgFull, dmgLow, ratio };
});

// ---- Tier 3: the Divine attunement swap ----
function spendIntoOfferendi(sb, s, nodeIds) {
  sb.G("discoverTree")(s, "offerendi");
  for (const id of nodeIds) {
    const result = sb.G("learnNode")(s, "mage", "offerendi", id);
    if (!result.ok) throw new Error(`learnNode(${id}) failed: ${result.reason}`);
  }
}
record("TIER3-REACHED-SWAPS-PRIMARY-ELEMENT-TO-DIVINE-ACTIVE-ELEMENT-UNCHANGED-01", "crossing the tier-3 gate (8 points) via real learnNode calls sets state.primaryElement to divine and stashes the original -- state.activeElement (riders) stays exactly as it was", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "lightning", 20);
  s.abilityPoints = 20;
  // offering x3 + fervor x2 + duress x2 + benediction's 1st point = 8, crossing the tier-3 gate
  spendIntoOfferendi(sb, s, ["offering", "offering", "offering", "fervor", "fervor", "duress", "duress", "benediction"]);
  return {
    pass: s.primaryElement === "divine" && s.activeElement === "lightning" && s.flags.attunementOverride && s.flags.attunementOverride.originalElement === "lightning",
    primaryElement: s.primaryElement, activeElement: s.activeElement, override: s.flags.attunementOverride,
  };
});
record("DIVINE-ATTUNEMENT-GRANTS-RESIST-DIVINE-WEAK-SPIRIT-01", "the swapped primaryElement reads the EXISTING ATTUNEMENT_TAG_PAIRS.divine entry, not a new table", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "earth", 20);
  s.abilityPoints = 20;
  spendIntoOfferendi(sb, s, ["offering", "offering", "offering", "fervor", "fervor", "duress", "duress", "benediction"]);
  const tags = sb.G("playerAttunementDmgTags")(s);
  return { pass: tags.divine === "resist" && tags.spirit === "weak", tags };
});
record("RESPEC-RESTORES-THE-ORIGINAL-ELEMENT-AFTER-DIVINE-ATTUNEMENT-01", "respecAbilityTrees undoes the swap the same wholesale way it already undoes Twin Attunement's own secondaryElement grant", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "water", 20);
  s.abilityPoints = 20;
  spendIntoOfferendi(sb, s, ["offering", "offering", "offering", "fervor", "fervor", "duress", "duress", "benediction"]);
  sb.G("respecAbilityTrees")(s);
  return { pass: s.primaryElement === "water" && !s.flags.attunementOverride, primaryElement: s.primaryElement, override: s.flags.attunementOverride };
});
// Bug fix (2 Jan 2027), Bug 69: useElementAbility's own gate (pipeline.js)
// only ever checked elementKey against primaryElement/secondaryElement/
// tertiaryElement -- once the tier-3 swap above overwrites primaryElement
// with "divine", the player's real starting element (stashed at
// attunementOverride.originalElement) no longer matched any of the three,
// so casting it ("lightning" here) was refused with "You haven't opened
// yourself to Lightning" even though the player never stopped having it.
// availableActionNames/buildCombatMenu (combat.js) had the identical gap
// for the menu/action list, fixed the same way.
record("DIVINE-ATTUNEMENT-DOES-NOT-BLOCK-CASTING-THE-REAL-STARTING-ELEMENT-01", "after the tier-3 swap to divine, casting the original starting element's own signature ability still works", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "lightning", 20);
  s.abilityPoints = 20;
  spendIntoOfferendi(sb, s, ["offering", "offering", "offering", "fervor", "fervor", "duress", "duress", "benediction"]);
  const lines = sb.G("useElementAbility")(s, "lightning");
  return { pass: !lines.some((l) => l.includes("haven't opened yourself")), primaryElement: s.primaryElement, lines };
});
record("DIVINE-ATTUNEMENT-STARTING-ELEMENT-STILL-LISTED-IN-AVAILABLE-ACTIONS-01", "after the tier-3 swap, availableActionNames still includes the original starting element's ability name", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "lightning", 20);
  s.abilityPoints = 20;
  spendIntoOfferendi(sb, s, ["offering", "offering", "offering", "fervor", "fervor", "duress", "duress", "benediction"]);
  const names = sb.G("availableActionNames")(s);
  const expected = sb.G("ELEMENT_ABILITIES").lightning.name.toLowerCase();
  return { pass: names.includes(expected), expected, names };
});
// Bug fix (2 Jan 2027), Bug 110: switchActiveElement's own `known`
// list only ever checked primaryElement/secondaryElement/
// tertiaryElement -- the same gap useElementAbility's gate had before
// Bug 69, just never fixed here. Once the tier-3 swap overwrites
// primaryElement with "divine", switching TO the real secondary
// element still worked (it's still a real entry in `known`), but
// switching BACK to the real starting element ("lightning," stashed
// at attunementOverride.originalElement) always refused with "You
// haven't opened yourself to Lightning" -- the switch to the second
// element could never be undone.
record("SWITCH-ACTIVE-ELEMENT-BACK-TO-THE-ORIGINAL-ELEMENT-AFTER-DIVINE-ATTUNEMENT-01", "after the tier-3 swap, switching to the real secondary element and then back to the real starting element both succeed", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "lightning", 20);
  s.secondaryElement = "frost";
  s.abilityPoints = 20;
  spendIntoOfferendi(sb, s, ["offering", "offering", "offering", "fervor", "fervor", "duress", "duress", "benediction"]);
  const toSecond = sb.G("switchActiveElement")(s, "frost");
  const switchedToSecond = toSecond.ok && s.activeElement === "frost";
  s.combat.player.lastElementSwitchRound = -999; // a second switch within the same round is refused by design; not what this test is about
  const backToOriginal = sb.G("switchActiveElement")(s, "lightning");
  return {
    pass: switchedToSecond && backToOriginal.ok && s.activeElement === "lightning",
    toSecond, switchedToSecond, backToOriginal, activeElement: s.activeElement,
  };
});
// Bug fix (2 Jan 2027), Bug 80: getSynergy's River Harmony branch (The
// Ouroboros Loop, data/synergy.js) can pair the current cast with
// primaryElement even when it's "divine" (this file's own attunement
// swap above) -- a real entry in `known`, just not in ELEMENTS (same
// non-castable attunement key elements.js's own elementDisplayName
// header comment already flags). With no curated SYNERGY_COMBOS entry
// for "divine"+<anything>, this fell through to genericSynergy, whose
// direct ELEMENTS[elementA].name read crashed instead of falling back
// via elementDisplayName, same fix shape as Bug 79's Twinned Cast
// flavorLine.
record("GETSYNERGY-WITH-DIVINE-ATTUNEMENT-PLUS-OUROBOROS-LOOP-DOES-NOT-CRASH-01", "casting the real secondary element, with primaryElement swapped to divine and The Ouroboros Loop equipped, resolves a generic synergy instead of throwing", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "frost", 20);
  s.abilityPoints = 20;
  spendIntoOfferendi(sb, s, ["offering", "offering", "offering", "fervor", "fervor", "duress", "duress", "benediction"]);
  s.secondaryElement = "water"; // a real, castable second element alongside the swapped-to-divine primary
  s.equipment.rings = "The Ouroboros Loop"; // effects: ["river_harmony"]
  s.combat.player.lastElementUsed = null; // first cast this fight -- forces River Harmony's own "pair with whichever other known element exists" branch
  let synergy;
  try {
    synergy = sb.G("getSynergy")(s, "water");
  } catch (e) {
    return { pass: false, error: e.message };
  }
  return { pass: synergy !== null && typeof synergy.message === "function" && typeof synergy.message() === "string", synergy: synergy && { name: synergy.name, dmgMultiplier: synergy.dmgMultiplier, message: synergy.message() } };
});

record("BELOW-TIER3-NEVER-SWAPS-THE-ELEMENT-01", "spending fewer than 8 points in Offerendi never touches primaryElement", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "acid", 20);
  s.abilityPoints = 20;
  spendIntoOfferendi(sb, s, ["offering", "offering", "offering", "fervor"]);
  return { pass: s.primaryElement === "acid" && !s.flags.attunementOverride, primaryElement: s.primaryElement };
});

// Bug fix (2 Jan 2027), Bug 77: SYNERGY_COMBOS' three stun combos
// (lightning+water Electrocute, force+transportation Displacement Slam,
// force+lightning Thunderclap) all wrote state.combat.enemyStunned =
// true, a field nothing in the engine ever reads -- the real stun
// primitive every other stun source uses is tryApplyEnemyStun
// (combat.js), which writes the genuine statuses.stunned entry. These
// three combos never stunned anything. Goes through the real
// useElementAbility end to end, not a synthetic getSynergy() call, so
// it also exercises pipeline.js's own extraEffect call site. The
// status is granted for 1 turn and this SAME call's own enemy
// retaliation consumes it (same as every other 1-turn stun), so the
// real, decisive assertion is the "is still reeling and doesn't
// attack" line (combat.js) actually appearing in THIS round's own
// returned lines, not the already-expired statuses.stunned object
// afterward.
record("LIGHTNING-WATER-ELECTROCUTE-SYNERGY-ACTUALLY-STUNS-THE-ENEMY-01", "casting Lightning right after Water, with both known, applies the real stun -- the enemy skips its own attack this round", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "lightning", 20);
  s.secondaryElement = "water";
  s.combat.player.lastElementUsed = "water";
  const lines = withForcedHit(sb, () => sb.G("useElementAbility")(s, "lightning"));
  return { pass: lines.some((l) => /reeling and doesn't attack/i.test(l)), lines };
});
record("FORCE-LIGHTNING-THUNDERCLAP-SYNERGY-ACTUALLY-STUNS-THE-ENEMY-01", "casting Force right after Lightning applies the real stun -- the enemy skips its own attack this round", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "force", 20);
  s.secondaryElement = "lightning";
  s.combat.player.lastElementUsed = "lightning";
  const lines = withForcedHit(sb, () => sb.G("useElementAbility")(s, "force"));
  return { pass: lines.some((l) => /reeling and doesn't attack/i.test(l)), lines };
});
record("FORCE-TRANSPORTATION-DISPLACEMENT-SLAM-SYNERGY-ACTUALLY-STUNS-THE-ENEMY-01", "casting Transportation right after Force applies the real stun -- the enemy skips its own attack this round", () => {
  const sb = buildSandbox(true);
  const s = freshMageInCombat(sb, "transportation", 20);
  s.secondaryElement = "force";
  s.combat.player.lastElementUsed = "force";
  const lines = withForcedHit(sb, () => sb.G("useElementAbility")(s, "transportation"));
  return { pass: lines.some((l) => /reeling and doesn't attack/i.test(l)), lines };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
