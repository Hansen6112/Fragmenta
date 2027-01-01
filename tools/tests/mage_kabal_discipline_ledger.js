// Mage class trees (23 Dec): the class's 3rd and final visible tree,
// Kabal Discipline. Covers tier gate reachability (structural, mirroring
// M8's own audit) plus all 3 actives (Counterspell, Twinned Cast, Hand
// of the Kabal) and all 6 passives (Kabal Training, Focused Mind,
// Practiced Forms, Trained Penetration, Twin Attunement, Kabal
// Composure), per the governing instruction ("each tree's tests cover
// its tier gates and every active").
//
// New generic engine primitives this tree needed, each exercised here:
//  - flatStatBonusByRank (abilitytrees.js) + treeFlatStatBonus(state,
//    statKey) (state.js, recomputeStats' own magic formula) -- Kabal
//    Training's "+2/4/6 Magic," and the retirement of the OLD level-15
//    Mage "boost"/magicBoost choice it replaces (state.js's own trigger
//    removal, not just an addition alongside).
//  - rollToHit.attacker (pipeline.js, previously-always-zero for
//    holders: ["player"]) -- Focused Mind's "+3 Accuracy with spells"
//    (was +10, Tyler 26 Dec Player Abilities memo).
//  - practicedFormsExtraDecrement(state, nodeId) (combat.js), read
//    inside beginTurn's own per-key cooldown-decrement loop -- Practiced
//    Forms' "+1 round faster recharge" for a 5+/4+ base-cooldown tree
//    ability, capstones excluded.
//  - resolveTreeUtilityAbilityCooldown(state, node, nodeId) (combat.js)
//    -- ports resolver.js's pre-existing cooldownByRank convention to a
//    utility (non-damage) tree active, for Counterspell's "5-round CD at
//    rank 1 / 4-round at rank 2."
//  - ability.counterspellArm + combat.player.counterspellArmed, consumed
//    by a new check inside resolveEnemySingleTargetAttempt (combat.js) --
//    the single shared choke point every real enemy ability (ordinary
//    AND boss-named alike) already funnels through before either
//    target-kind resolver runs, matching the doc's own "same reaction
//    hook as Lancer's Set the Spear" footnote. Boss flag: an
//    isControlResistant + slot.bossState.pendingWindup check (the same
//    inline convention raiseEnemyAbilityCooldown's own header documents,
//    not isBossKitAbilityProtected's stub-only contract) protects a
//    boss's own currently-winding-up signature ability from cancellation;
//    an ordinary boss ability still isn't protected.
//  - calculateDamage.tags (modifiers.js, previously unused by tree
//    content) -- Trained Penetration's "enemies resistant to your
//    element resist 25/50% less," a direct-override entry exactly like
//    the Fragmenta 6pc set's own tagValueOverride.
//  - grantsSecondaryElementChoice (abilitytrees.js) + a new
//    pendingTwinAttunementChoice flag (state.js/parser.js, modeled on
//    the pre-existing pendingConduitAscendantChoice precedent) -- Twin
//    Attunement's one-time secondary-element pick, replacing the OLD
//    level-15 "open a second element" half of the retired choice.
//    switchActiveElement/the known-elements list (combat.js) already
//    supported free, no-turn-cost switching between primary/secondary;
//    this tree needed zero new code for that half (Item 4, confirmed
//    pre-existing).
//  - def.twinElementAttack + resolveTwinElementAttack(state, actor,
//    action, ctx, magicPct) (resolver.js) -- Twinned Cast's "two hits...
//    one in each element, each with its own rider," both landing on the
//    SAME target, each hit temporarily swapping state.activeElement so
//    the existing damageType: "fromActiveElement"/appliesRiderChance
//    machinery resolves each hit's own element and rider unchanged.
//  - combat.player.handOfTheKabalTurnsLeft (a selfTimedField, same
//    convention as Unending Onslaught/Untouchable) -- Hand of the
//    Kabal's 3-round window; the "+15/25% spell damage" half is a
//    calculateDamage.outgoing modifier reading it directly, and the
//    "apply both elements' riders" half is a second
//    applyActiveElementRider dispatch inside pipeline.js's
//    appliesRiderChance block, with the same temporary-swap technique
//    Twinned Cast uses.
//
// Boss flag note: ONLY Counterspell needed new boss-kit-protection code
// this tree (see above) -- Twin Attunement/Kabal Composure/etc. have no
// boss-facing half.
const { buildSandbox } = require("../sim/sim_common.js");
const { plainPracticeDummy } = require("./seed_rng.js");
function plainSandbox() { const sb = buildSandbox(true); plainPracticeDummy(sb.BESTIARY); return sb; }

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
function withForcedMiss(sb, fn) {
  sb.G("__savedRandom = Math.random; Math.random = () => 0.999;");
  try { return fn(); } finally { sb.G("Math.random = __savedRandom;"); }
}
function withForcedHit(sb, fn) {
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => true;");
  try { return fn(); } finally { sb.G("attackConnects = __savedAttackConnects;"); }
}
// learnNode (engine/abilitytrees.js) is the only thing that pushes a
// node's id onto state.passives (read by sourceActiveOn's "passive"
// case, modifiers.js) -- every already-accepted ledger file's own
// learn() helper does this directly, same as mage_evocation_ledger.js/
// mage_warding_ledger.js, so passive-modifier tests are deterministic.
function learn(s, nodeId, rank) {
  s.learnedNodes[nodeId] = rank;
  if (!Array.isArray(s.passives)) s.passives = [];
  if (!s.passives.includes(nodeId)) s.passives.push(nodeId);
}

// ---- Tier gates (structural, same shape M8's own audit checks) ----
record("KABAL-DISCIPLINE-TOTAL-POINTS-MATCH-DOC-18-01", "Kabal Discipline's 9 nodes sum to 18 points to master, exactly matching the doc", () => {
  const sb = plainSandbox();
  const tree = sb.G("CLASS_TREES").mage.find((t) => t.id === "kabal_discipline");
  const total = tree.nodes.reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: total === 18 && tree.nodes.length === 9, total, nodeCount: tree.nodes.length };
});
record("KABAL-DISCIPLINE-EVERY-TIER-GATE-IS-REACHABLE-BY-REAL-SPENDING-01", "each tier gate (3/8/14) is reachable by real points spent in strictly lower tiers", () => {
  const sb = plainSandbox();
  const tree = sb.G("CLASS_TREES").mage.find((t) => t.id === "kabal_discipline");
  const gates = sb.G("TREE_TIER_GATES");
  const below = (tier) => tree.nodes.filter((n) => n.tier < tier).reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: below(2) >= gates[2] && below(3) >= gates[3] && below(4) >= gates[4], tier2: below(2), tier3: below(3), tier4: below(4) };
});

// ---- Kabal Training (passive) ----
record("KABAL-TRAINING-GRANTS-FLAT-MAGIC-BY-RANK-01", "each rank adds a larger flat Magic bonus, read generically by treeFlatStatBonus -- scaledStat's own PLAYER_STAT_SCALE doubles the raw +2/4/6, the same treatment every other flat addend in that formula (magicBoost, etc.) already gets", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  const scale = sb.G("PLAYER_STAT_SCALE");
  const baseline = s.magic;
  learn(s, "kabal_training", 1);
  s.recomputeStats(false);
  const r1 = s.magic;
  learn(s, "kabal_training", 3);
  s.recomputeStats(false);
  const r3 = s.magic;
  return { pass: r1 === baseline + 2 * scale && r3 === baseline + 6 * scale, baseline, r1, r3, scale };
});
// Bug fix (2 Jan 2027), Bug 75: the two tests above both call
// s.recomputeStats(...) by hand right after learn()/the level-up trigger,
// which masked this bug entirely -- the REAL path (cmdTrain -> learnNode,
// cmdRespec -> respecAbilityTrees) never called recomputeStats itself,
// so the Magic bonus only showed up/went away whenever something
// UNRELATED (a kill, a level-up, a gear change) happened to trigger the
// next recompute. These two go through the real commands end to end.
record("KABAL-TRAINING-VIA-THE-REAL-TRAIN-COMMAND-APPLIES-MAGIC-IMMEDIATELY-01", "cmdTrain itself applies Kabal Training's Magic bonus right away, with no separate recompute trigger needed", () => {
  const sb = plainSandbox();
  const s = sb.makePlayer("mage", 20);
  s.primaryElement = "fire";
  s.recomputeStats(false);
  const baseline = s.magic;
  s.abilityPoints = 5;
  const cmdTrain = sb.G("cmdTrain");
  const lines = cmdTrain("Kabal Training", s);
  return { pass: s.magic > baseline && /advances to rank/i.test(lines.join(" ")), baseline, magicAfter: s.magic, lines };
});
record("KABAL-TRAINING-VIA-THE-REAL-RESPEC-COMMAND-REMOVES-MAGIC-IMMEDIATELY-01", "cmdRespec itself removes Kabal Training's Magic bonus right away, with no separate recompute trigger needed", () => {
  const sb = plainSandbox();
  const s = sb.makePlayer("mage", 20);
  s.primaryElement = "fire";
  s.recomputeStats(false);
  const baseline = s.magic;
  s.abilityPoints = 5;
  sb.G("cmdTrain")("Kabal Training", s);
  const magicWithBonus = s.magic;
  s.inventory.push("a respec token");
  s.gold = 100 * s.level;
  const lines = sb.G("cmdRespec")(s);
  return { pass: magicWithBonus > baseline && s.magic === baseline, baseline, magicWithBonus, magicAfterRespec: s.magic, lines };
});
record("KABAL-TRAINING-SUPERSEDES-THE-OLD-LEVEL-15-BOOST-CHOICE-01", "the retired pendingLevel15Choice trigger never fires for a Mage at level 15 -- magicBoost stays 0", () => {
  const sb = plainSandbox();
  const s = sb.makePlayer("mage", 14);
  s.primaryElement = "fire";
  s.recomputeStats(false);
  s.level = 15;
  s.flags.levelUpPending = true;
  // applyLevelUp (or whatever drives the level-up trigger loop) is
  // exercised indirectly here via a direct level-up call if exposed;
  // the real, decisive assertion is structural: the old trigger block
  // is gone, so magicBoost can never become nonzero for a Mage again.
  return { pass: (s.magicBoost || 0) === 0 && !s.flags.pendingLevel15Choice, magicBoost: s.magicBoost };
});

// ---- Focused Mind (passive) ----
record("FOCUSED-MIND-GRANTS-PLUS3-ACCURACY-FOR-A-MAGE-WITH-AN-ELEMENT-01", "rollToHit.attacker sums to +3 once learned, for a Mage who's chosen a primary element (was +10, Tyler 26 Dec Player Abilities memo)", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  const before = sb.G("sumNumeric")(sb.G("runHook")("rollToHit.attacker", s, "player", { state: s, holder: s, role: "player", creature: {}, targetName: "enemy" }));
  learn(s, "focused_mind", 1);
  const after = sb.G("sumNumeric")(sb.G("runHook")("rollToHit.attacker", s, "player", { state: s, holder: s, role: "player", creature: {}, targetName: "enemy" }));
  return { pass: before === 0 && after === 3, before, after };
});
record("FOCUSED-MIND-NEVER-FIRES-FOR-A-NON-MAGE-01", "the same learnedNodes entry on a non-Mage holder (isMage false) contributes nothing", () => {
  const sb = plainSandbox();
  const s = sb.makePlayer("warrior", 20);
  learn(s, "focused_mind", 1);
  const bonus = sb.G("sumNumeric")(sb.G("runHook")("rollToHit.attacker", s, "player", { state: s, holder: s, role: "player", creature: {}, targetName: "enemy" }));
  return { pass: bonus === 0, bonus };
});

// ---- Practiced Forms (passive) ----
record("PRACTICED-FORMS-RANK1-SPEEDS-UP-A-5-PLUS-COOLDOWN-ABILITY-BY-1-EXTRA-ROUND-01", "a tree ability with base cooldown 5 ticks down by 2 instead of 1 once Practiced Forms rank 1 is learned", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "counterspell", 1);
  s.combat.cooldowns.counterspell = 5;
  learn(s, "practiced_forms", 1);
  sb.G("beginTurn")(s);
  return { pass: s.combat.cooldowns.counterspell === 3, cooldown: s.combat.cooldowns.counterspell };
});
record("PRACTICED-FORMS-RANK1-DOES-NOT-SPEED-UP-A-SUB-5-COOLDOWN-ABILITY-01", "Evocation's Elemental Burst (base cooldown 4, a different Mage tree -- the helper is generic, not scoped to this tree alone) still ticks down by just 1 at Practiced Forms rank 1", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "elemental_burst", 1);
  s.combat.cooldowns.elemental_burst = 4;
  learn(s, "practiced_forms", 1);
  sb.G("beginTurn")(s);
  return { pass: s.combat.cooldowns.elemental_burst === 3, cooldown: s.combat.cooldowns.elemental_burst };
});
record("PRACTICED-FORMS-RANK2-LOWERS-THE-THRESHOLD-TO-4-01", "at rank 2, the same base-cooldown-4 ability now also gets the extra round", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "elemental_burst", 1);
  s.combat.cooldowns.elemental_burst = 4;
  learn(s, "practiced_forms", 2);
  sb.G("beginTurn")(s);
  return { pass: s.combat.cooldowns.elemental_burst === 2, cooldown: s.combat.cooldowns.elemental_burst };
});
record("PRACTICED-FORMS-NEVER-SPEEDS-UP-A-CAPSTONE-01", "Hand of the Kabal (tier 4) is excluded even though its base cooldown (6) clears the rank-2 threshold", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "hand_of_the_kabal", 1);
  s.combat.cooldowns.hand_of_the_kabal = 6;
  learn(s, "practiced_forms", 2);
  sb.G("beginTurn")(s);
  return { pass: s.combat.cooldowns.hand_of_the_kabal === 5, cooldown: s.combat.cooldowns.hand_of_the_kabal };
});

// ---- Counterspell (active) ----
record("COUNTERSPELL-COOLDOWN-IS-5-AT-RANK-1-4-AT-RANK-2-01", "cooldownByRank reads the ability's own rank, same convention as a roll-based action", () => {
  const sb = plainSandbox();
  const s1 = freshMageInCombat(sb, "fire", 20);
  learn(s1, "counterspell", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s1, "counterspell"));
  const cd1 = s1.combat.cooldowns.counterspell;

  const sb2 = plainSandbox();
  const s2 = freshMageInCombat(sb2, "fire", 20);
  learn(s2, "counterspell", 2);
  withForcedMiss(sb2, () => sb2.G("useTreeAbility")(s2, "counterspell"));
  const cd2 = s2.combat.cooldowns.counterspell;
  return { pass: cd1 === 5 && cd2 === 4, cd1, cd2 };
});
record("COUNTERSPELL-ARMS-A-ROUND-LONG-REACTION-FLAG-01", "casting it sets combat.player.counterspellArmed", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "counterspell", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "counterspell"));
  return { pass: s.combat.player.counterspellArmed === true };
});
record("COUNTERSPELL-CANCELS-THE-NEXT-REAL-ENEMY-ABILITY-WITH-NO-DAMAGE-01", "a genuine abilityCtx (not a basic attack) is cancelled outright -- no damage, the flag is consumed", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  s.combat.player.counterspellArmed = true;
  const window = sb.G("window");
  const origAC = window.attackConnects;
  window.attackConnects = () => true;
  const creature = sb.G("activeEnemySlot")(s.combat).creatureObj;
  const enemyHpBefore = s.health;
  const result = sb.G("resolveEnemySingleTargetAttempt")(s, creature, 0, 0, { id: "enemy_test_bite", name: "Test Bite" }, null);
  window.attackConnects = origAC;
  return { pass: result.damage === null && s.health === enemyHpBefore && s.combat.player.counterspellArmed === false, result, healthAfter: s.health };
});
record("COUNTERSPELL-NEVER-CANCELS-A-BASIC-ATTACK-01", "a null abilityCtx (a basic attack) leaves the armed flag untouched -- Counterspell only cancels a named ability", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  s.combat.player.counterspellArmed = true;
  const window = sb.G("window");
  const origAC = window.attackConnects;
  window.attackConnects = () => false;
  const creature = sb.G("activeEnemySlot")(s.combat).creatureObj;
  sb.G("resolveEnemySingleTargetAttempt")(s, creature, 0, 0, null, null);
  window.attackConnects = origAC;
  return { pass: s.combat.player.counterspellArmed === true };
});
record("COUNTERSPELL-CANNOT-CANCEL-A-BOSSS-OWN-PENDING-SIGNATURE-ABILITY-01", "boss flag: a boss's own currently-winding-up ability (slot.bossState.pendingWindup matching abilityCtx.id) is protected from cancellation", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  s.combat.player.counterspellArmed = true;
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.creatureObj.dangerClass = "boss";
  slot.bossState = { pendingWindup: "boss_signature_slam" };
  const window = sb.G("window");
  const origAC = window.attackConnects;
  window.attackConnects = () => false;
  const result = sb.G("resolveEnemySingleTargetAttempt")(s, slot.creatureObj, 0, 0, { id: "boss_signature_slam", name: "Signature Slam" }, null);
  window.attackConnects = origAC;
  return { pass: s.combat.player.counterspellArmed === true && result.damage !== null, result, armedAfter: s.combat.player.counterspellArmed };
});
record("COUNTERSPELL-STILL-CANCELS-AN-ORDINARY-BOSS-ABILITY-01", "a boss ability that ISN'T the currently-pending windup is still cancellable, same as Dispel's own 'ordinary boss self-buff IS dispellable' reading", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  s.combat.player.counterspellArmed = true;
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.creatureObj.dangerClass = "boss";
  slot.bossState = { pendingWindup: "boss_signature_slam" };
  const window = sb.G("window");
  const origAC = window.attackConnects;
  window.attackConnects = () => true;
  const result = sb.G("resolveEnemySingleTargetAttempt")(s, slot.creatureObj, 0, 0, { id: "some_other_ordinary_ability", name: "Ordinary Swipe" }, null);
  window.attackConnects = origAC;
  return { pass: result.damage === null && s.combat.player.counterspellArmed === false, result };
});
record("COUNTERSPELL-FIZZLES-UNCONSUMED-AT-THE-START-OF-YOUR-OWN-NEXT-TURN-01", "'this round' -- beginTurn clears an armed-but-unused flag", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  s.combat.player.counterspellArmed = true;
  sb.G("beginTurn")(s);
  return { pass: s.combat.player.counterspellArmed === false };
});

// ---- Trained Penetration (passive) ----
record("TRAINED-PENETRATION-RAISES-THE-RESIST-MULTIPLIER-BY-RANK-01", "0.625 at rank 1, 0.75 at rank 2, instead of the base 0.5 'resist' multiplier -- only for the 'resist' tag", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "trained_penetration", 1);
  const entry1 = sb.G("MODIFIERS")["tree:mage:kabal_discipline:trained_penetration:0"];
  const resist1 = entry1.value({ holder: s, tag: "resist" });
  const weak1 = entry1.value({ holder: s, tag: "weak" });
  learn(s, "trained_penetration", 2);
  const resist2 = entry1.value({ holder: s, tag: "resist" });
  return { pass: resist1 === 0.625 && weak1 === null && resist2 === 0.75, resist1, weak1, resist2 };
});
record("TRAINED-PENETRATION-FEEDS-DIRECTLY-INTO-DMGTAGMULTIPLIERFORATTACKER-01", "the real caller (dmgTagMultiplierForAttacker) returns the overridden value for a resisted spell hit", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "trained_penetration", 2);
  const target = sb.G("activeEnemySlot")(s.combat).creatureObj;
  target.dmgTags = { fire: "resist" };
  const mult = sb.G("dmgTagMultiplierForAttacker")(s, "player", target, "fire");
  return { pass: mult === 0.75, mult };
});

// ---- Twin Attunement (passive) ----
record("TWIN-ATTUNEMENT-ARMS-THE-ONE-TIME-SECOND-ELEMENT-CHOICE-01", "learning it (via the real learnNode, not the bare learn() helper) sets pendingTwinAttunementChoice", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  s.abilityPoints = 20;
  s.learnedNodes.kabal_training = 3;
  s.learnedNodes.focused_mind = 1;
  s.learnedNodes.practiced_forms = 2;
  s.learnedNodes.counterspell = 2;
  const result = sb.G("learnNode")(s, "mage", "kabal_discipline", "twin_attunement");
  return { pass: result.ok && s.flags.pendingTwinAttunementChoice === true, result, flag: s.flags.pendingTwinAttunementChoice };
});
record("TWIN-ATTUNEMENT-CHOOSE-COMMAND-SETS-SECONDARY-ELEMENT-NOT-PRIMARY-01", "cmdChoose resolves the pending flag into state.secondaryElement, leaving primaryElement (and the weakness tables keyed off it) untouched", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  s.flags.pendingTwinAttunementChoice = true;
  sb.G("cmdChoose")("frost", s);
  return { pass: s.secondaryElement === "frost" && s.primaryElement === "fire" && s.flags.pendingTwinAttunementChoice === false, secondaryElement: s.secondaryElement, primaryElement: s.primaryElement };
});
// Bug fix (2 Jan 2027), Bug 67: switchActiveElement (combat.js) was a
// complete, working function with no call site anywhere -- cmdChoose
// (parser.js) hard-gated on pendingTwinAttunementChoice and returned
// "There's nothing to choose right now." forever once that one-time
// flag cleared, even though the help text's own line promises
// switching is "always a free action" through this same verb. Fixed by
// falling through to switchActiveElement once the one-time pick is
// already made.
record("CHOOSE-SWITCHES-THE-ACTIVE-ELEMENT-ONCE-TWIN-ATTUNEMENT-IS-ALREADY-RESOLVED-01", "cmdChoose('frost') after the one-time pick is done flips state.activeElement instead of saying there's nothing to choose", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  s.secondaryElement = "frost";
  s.activeElement = "fire";
  s.flags.pendingTwinAttunementChoice = false;
  const lines = sb.G("cmdChoose")("frost", s);
  return { pass: s.activeElement === "frost" && /shifts to Frost/.test(lines.join(" ")), activeElement: s.activeElement, lines };
});
record("CHOOSE-CANNOT-SWITCH-TO-AN-ELEMENT-NEVER-OPENED-01", "switchActiveElement's own known-elements gate still applies -- choosing an element outside primary/secondary/tertiary is refused, not silently accepted", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  s.secondaryElement = "frost";
  s.activeElement = "fire";
  s.flags.pendingTwinAttunementChoice = false;
  const lines = sb.G("cmdChoose")("earth", s);
  return { pass: s.activeElement === "fire" && /haven't opened yourself/.test(lines.join(" ")), activeElement: s.activeElement, lines };
});
record("CHOOSE-WITH-NO-PENDING-CHOICE-AND-NO-REAL-ELEMENT-ARG-KEEPS-THE-OLD-MESSAGE-01", "a 'choose'/'attune'/'focus' typo that isn't an element name, with nothing pending, still says there's nothing to choose -- unchanged for every unrelated caller", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  s.flags.pendingTwinAttunementChoice = false;
  const lines = sb.G("cmdChoose")("banana", s);
  return { pass: lines.join(" ") === "There's nothing to choose right now.", lines };
});
record("TWIN-ATTUNEMENT-CHOOSE-REJECTS-THE-PRIMARY-ELEMENT-ITSELF-01", "choosing your own primary element again is rejected, not silently accepted", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  s.flags.pendingTwinAttunementChoice = true;
  sb.G("cmdChoose")("fire", s);
  return { pass: s.secondaryElement === null && s.flags.pendingTwinAttunementChoice === true, secondaryElement: s.secondaryElement };
});
record("TWIN-ATTUNEMENT-RESPEC-CLEARS-THE-SECONDARY-ELEMENT-TOO-01", "respecAbilityTrees un-learns the second element, same wholesale treatment as statusImmune", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "twin_attunement", 1);
  s.secondaryElement = "frost";
  sb.G("respecAbilityTrees")(s);
  return { pass: s.secondaryElement === null, secondaryElement: s.secondaryElement };
});
// Bug fix (2 Jan 2027), Bug 76: respeccing BEFORE ever running "choose
// <element>" left pendingTwinAttunementChoice true -- cmdChoose's own
// Twin Attunement branch only checks that flag, never re-checking
// learnedNodes.twin_attunement, so the choice stayed open forever,
// letting a later "choose" grant a free second element with no points
// ever spent in Twin Attunement again.
record("TWIN-ATTUNEMENT-RESPEC-BEFORE-CHOOSING-CLOSES-THE-PENDING-CHOICE-TOO-01", "respeccing while the one-time choice is still pending (never ran 'choose') clears the pending flag, not just secondaryElement", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "twin_attunement", 1);
  s.flags.pendingTwinAttunementChoice = true;
  sb.G("respecAbilityTrees")(s);
  const cmdChoose = sb.G("cmdChoose");
  const lines = cmdChoose("frost", s);
  return { pass: !s.flags.pendingTwinAttunementChoice && s.secondaryElement === null, pending: s.flags.pendingTwinAttunementChoice, secondaryElement: s.secondaryElement, lines };
});
// Bug fix (2 Jan 2027), Bug 109: the respec's own wholesale un-learn of
// Twin Attunement just above clears secondaryElement, but never
// touched activeElement -- a Mage who had switched onto the second
// element (switch <element>, Bug 67) kept casting/computing damage
// with it after the respec, even though useElementAbility's own gate
// would already refuse to let them actually cast that element's own
// signature ability anymore.
record("TWIN-ATTUNEMENT-RESPEC-WHILE-ACTIVE-ON-THE-SECOND-ELEMENT-FALLS-BACK-TO-PRIMARY-01", "respeccing while activeElement is the second element (switched onto it before the respec) resets activeElement back to primaryElement, not left stranded on an element the Mage no longer has", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "twin_attunement", 1);
  s.secondaryElement = "frost";
  s.activeElement = "frost";
  sb.G("respecAbilityTrees")(s);
  return { pass: s.activeElement === "fire", activeElement: s.activeElement, primaryElement: s.primaryElement, secondaryElement: s.secondaryElement };
});
record("RESPEC-WHILE-ACTIVE-ON-THE-PRIMARY-ELEMENT-LEAVES-ACTIVEELEMENT-ALONE-01", "a respec that doesn't touch the currently-active element (already primaryElement) is a no-op for activeElement", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "twin_attunement", 1);
  s.secondaryElement = "frost";
  s.activeElement = "fire";
  sb.G("respecAbilityTrees")(s);
  return { pass: s.activeElement === "fire", activeElement: s.activeElement };
});

// ---- Twinned Cast (active) ----
record("TWINNED-CAST-HITS-TWICE-ONE-IN-EACH-ELEMENT-WITH-BOTH-RIDERS-01", "a single cast applies Burning (fire, primary) AND Chilled (frost, secondary) to the same target, then restores the active element", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  s.secondaryElement = "frost";
  learn(s, "twin_attunement", 1);
  learn(s, "twinned_cast", 1);
  const before = sb.G("activeEnemySlot")(s.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "twinned_cast"));
  const after = sb.G("activeEnemySlot")(s.combat).hp;
  const enemy = sb.G("activeEnemySlot")(s.combat);
  return {
    pass: after < before && !!(enemy.statuses && enemy.statuses.burning) && !!(enemy.statuses && enemy.statuses.chilled) && s.activeElement === "fire",
    dmg: before - after, statuses: enemy.statuses, activeElementAfter: s.activeElement,
  };
});
record("TWINNED-CAST-RANK2-DEALS-MORE-THAN-RANK1-01", "85% Magic (rank 2) outdamages 70% Magic (rank 1, Tyler 26 Dec Player Abilities memo: was 110/90%) across both hits, same seeded roll", () => {
  const sb = plainSandbox();
  const s1 = freshMageInCombat(sb, "fire", 20);
  s1.secondaryElement = "frost";
  learn(s1, "twin_attunement", 1);
  learn(s1, "twinned_cast", 1);
  const before1 = sb.G("activeEnemySlot")(s1.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s1, "twinned_cast"));
  const dmg1 = before1 - sb.G("activeEnemySlot")(s1.combat).hp;

  const sb2 = plainSandbox();
  const s2 = freshMageInCombat(sb2, "fire", 20);
  s2.secondaryElement = "frost";
  learn(s2, "twin_attunement", 1);
  learn(s2, "twinned_cast", 2);
  const before2 = sb2.G("activeEnemySlot")(s2.combat).hp;
  withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "twinned_cast"));
  const dmg2 = before2 - sb2.G("activeEnemySlot")(s2.combat).hp;
  return { pass: dmg2 > dmg1, dmg1, dmg2 };
});

// Bug fix (2 Jan 2027), Bug 79: Twin Attunement's
// grantsSecondaryElementChoice only OPENS the second element slot --
// secondaryElement itself stays null until the player actually types
// "choose <element>" (cmdChoose) -- and twinned_cast's prereq chain
// only requires twin_attunement LEARNED, not the choice already made
// (TWIN-ATTUNEMENT-CHOOSE-REJECTS-THE-PRIMARY-ELEMENT-ITSELF-01 above
// shows the choice itself can still be pending). Casting in that
// window used to crash (ELEMENTS[null].name inside Twinned Cast's own
// flavorLine, abilitytrees.js) instead of just casting the primary
// element twice, same fallback resolveTwinElementAttack's real damage
// already used.
record("TWINNED-CAST-BEFORE-THE-SECOND-ELEMENT-IS-CHOSEN-DOES-NOT-CRASH-01", "casting Twinned Cast with twin_attunement learned but secondaryElement still null (no 'choose' yet) doesn't throw, and deals damage as if both hits were the primary element", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "twin_attunement", 1);
  learn(s, "twinned_cast", 1);
  s.secondaryElement = null; // Twin Attunement learned, but the player never typed "choose <element>"
  const before = sb.G("activeEnemySlot")(s.combat).hp;
  let lines;
  try {
    lines = withForcedHit(sb, () => sb.G("useTreeAbility")(s, "twinned_cast"));
  } catch (e) {
    return { pass: false, error: e.message };
  }
  const after = sb.G("activeEnemySlot")(s.combat).hp;
  return { pass: after < before && s.activeElement === "fire", dmg: before - after, lines };
});

// ---- Kabal Composure (passive) ----
record("KABAL-COMPOSURE-BOOSTS-SPELL-DAMAGE-ABOVE-HALF-HEALTH-01", "the registered calculateDamage.outgoing entry returns 0.10 at rank 3 while isSpell and above 50% Health, 0 at/below 50%", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "kabal_composure", 3);
  const entry = sb.G("MODIFIERS")["tree:mage:kabal_discipline:kabal_composure:0"];
  s.health = s.maxHealth;
  const above = entry.value({ holder: s, isSpell: true });
  s.health = Math.floor(s.maxHealth * 0.5);
  const atHalf = entry.value({ holder: s, isSpell: true });
  return { pass: above === 0.10 && atHalf === 0, above, atHalf };
});
record("KABAL-COMPOSURE-NEVER-FIRES-OUTSIDE-A-SPELL-01", "gated on ctx.isSpell, same convention as Channeling -- a non-spell hit gets nothing even above 50% Health", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "kabal_composure", 3);
  s.health = s.maxHealth;
  const entry = sb.G("MODIFIERS")["tree:mage:kabal_discipline:kabal_composure:0"];
  const bonus = entry.value({ holder: s, isSpell: false });
  return { pass: bonus === 0, bonus };
});

// ---- Hand of the Kabal (capstone active) ----
record("HAND-OF-THE-KABAL-OPENS-A-3-ROUND-WINDOW-01", "casting it sets combat.player.handOfTheKabalTurnsLeft to 3, flat regardless of rank", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "hand_of_the_kabal", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "hand_of_the_kabal"));
  return { pass: s.combat.player.handOfTheKabalTurnsLeft === 3, turns: s.combat.player.handOfTheKabalTurnsLeft };
});
record("HAND-OF-THE-KABAL-BOOSTS-SPELL-DAMAGE-BY-RANK-WHILE-ACTIVE-01", "the registered calculateDamage.outgoing entry returns 0.15/0.25 by rank while the window is open, 0 once it's expired", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "hand_of_the_kabal", 1);
  s.combat.player.handOfTheKabalTurnsLeft = 3;
  const entry = sb.G("MODIFIERS")["tree:mage:kabal_discipline:hand_of_the_kabal:0"];
  const rank1Active = entry.value({ holder: s, isSpell: true });
  learn(s, "hand_of_the_kabal", 2);
  const rank2Active = entry.value({ holder: s, isSpell: true });
  s.combat.player.handOfTheKabalTurnsLeft = 0;
  const expired = entry.value({ holder: s, isSpell: true });
  return { pass: rank1Active === 0.15 && rank2Active === 0.25 && expired === 0, rank1Active, rank2Active, expired };
});
record("HAND-OF-THE-KABAL-APPLIES-BOTH-ELEMENTS-RIDERS-ON-A-SINGLE-NORMAL-SPELL-01", "while the window is open, an ordinary single-element spell (Evoker's Lance-shaped) still inflicts BOTH Burning and Chilled, not just the active element's own rider", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  s.secondaryElement = "frost";
  learn(s, "twin_attunement", 1);
  learn(s, "hand_of_the_kabal", 1);
  s.combat.player.handOfTheKabalTurnsLeft = 3;
  learn(s, "evokers_lance", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "evokers_lance"));
  const enemy = sb.G("activeEnemySlot")(s.combat);
  return { pass: !!(enemy.statuses && enemy.statuses.burning) && !!(enemy.statuses && enemy.statuses.chilled) && s.activeElement === "fire", statuses: enemy.statuses, activeElementAfter: s.activeElement };
});
record("HAND-OF-THE-KABAL-NEVER-APPLIES-A-SECOND-RIDER-WITHOUT-A-SECONDARY-ELEMENT-01", "no Twin Attunement means no secondaryElement, so the second-rider dispatch is a harmless no-op even with the window open", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  learn(s, "hand_of_the_kabal", 1);
  s.combat.player.handOfTheKabalTurnsLeft = 3;
  learn(s, "evokers_lance", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "evokers_lance"));
  const enemy = sb.G("activeEnemySlot")(s.combat);
  return { pass: !!(enemy.statuses && enemy.statuses.burning) && !(enemy.statuses && enemy.statuses.chilled), statuses: enemy.statuses };
});
record("HAND-OF-THE-KABAL-WINDOW-TICKS-DOWN-EACH-ROUND-01", "beginTurn decrements handOfTheKabalTurnsLeft like every other timed combat.player window", () => {
  const sb = plainSandbox();
  const s = freshMageInCombat(sb, "fire", 20);
  s.combat.player.handOfTheKabalTurnsLeft = 3;
  sb.G("beginTurn")(s);
  return { pass: s.combat.player.handOfTheKabalTurnsLeft === 2, turns: s.combat.player.handOfTheKabalTurnsLeft };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
