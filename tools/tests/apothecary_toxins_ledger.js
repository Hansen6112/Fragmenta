// Apothecary, Toxins (23 Dec): the class's 3rd visible tree. Covers
// tier gate reachability (structural, mirroring M8's own audit) plus all
// 6 actives (Venom Vial, Reagent Flask, Binding Resin, Sleeping Draught,
// Tainted Cloud, Plague Draught) and both passives (Strong Brew,
// Compound Toxicity), per the governing instruction ("each tree's tests
// cover its tier gates and every active").
//
// New generic engine primitives this tree needed, each exercised here:
//  - action.forcesSpellBranch / action.magicPctByRank (+ its splash
//    sibling action.splashMagicPctByRank) -- pipeline.js/resolver.js --
//    lets a declared action take the damage pipeline's Magic-scaling
//    formula regardless of class (Apothecary is isMage:false, so it
//    never reached that branch before). Decided explicitly with Tyler
//    (AskUserQuestion) rather than scaling Toxins off Attack instead.
//  - action.elementChoice + matchTreeAbilityVerb's widened rest-parsing
//    (combat.js/parser.js) -- "<name> as <element>" lets the player pick
//    one of a declared vocabulary at cast time (Reagent Flask).
//  - onHitChanceEffect's statusIdFromPendingElementChoice,
//    extraStatusIdMinRank, extraStatusTurnsByRank (actions.js).
//
// Also fixes a real, pre-existing engine bug this tree's own tests
// caught (Tainted Cloud's venom stacks showing 2 from one cast):
// chooseTargets' packSplash branches (pipeline.js, both the player and
// ally paths) excluded the primary target from its own splash set by
// comparing `e !== ctx.target.store`, but ctx.target.store is always a
// fresh wrapper object (resolver.js's enemySlot shim / resolveHadrianActiveDamage's
// own makeEnemyCombatant call) that's never === the real per-enemy
// record even when it's the same enemy -- so the primary silently
// slipped back into its own splash set and got hit TWICE by every
// player-side packSplash action ever built (Sweep, Volley, Pyre of
// Valor, not just Toxins' own Tainted Cloud/Plague Draught). Fixed by
// comparing e.creatureObj (the one field actually shared between the
// shim and the real record) instead. No existing test caught this
// before because every existing packSplash action's own effect is
// either non-stackable (Off Balance) or only checked for a nonzero/
// zero HP delta, never an exact magnitude -- this halves Sweep/Volley/
// Pyre of Valor's real damage to whichever enemy is currently active,
// flagged to Tyler, not something this tree's own tests re-verify
// (that's scout_lancer_ledger.js/warrior_karmhals_rite_ledger.js's job,
// both re-run clean after the fix).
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

function freshApothecaryInCombat(sb, L) {
  const s = sb.makePlayer("apothecary", L || 20);
  s.recomputeStats(false);
  sb.G("startCombat")(s, "stoneback_beetle", L || 20);
  // Padded so a forced hit never kills mid-assertion, and so the player
  // survives the Stoneback Beetle's own counter-hits across repeated
  // casts within one test (no enemy turn ever actually elapses here --
  // every cast in this file is a same-round player action).
  s.health = 1000; s.maxHealth = 1000;
  sb.G("activeEnemySlot")(s.combat).hp = 100000;
  return s;
}
function addEnemy(sb, s, position) {
  const template = sb.G("BESTIARY").stoneback_beetle;
  const creature2 = sb.G("buildFightCreature")(template, 20, template.dangerClass, "stoneback_beetle");
  const record2 = sb.G("buildSummonedEnemyRecord")("stoneback_beetle", creature2, "test", false, null, true);
  s.combat.enemies.push(record2);
  record2.position = position;
  record2.hp = 100000;
  return record2;
}
function withForcedHit(sb, fn) {
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => true;");
  try { return fn(); } finally { sb.G("attackConnects = __savedAttackConnects;"); }
}

// ---- Tier gates (structural, same shape M8's own audit checks) ----
record("TOXINS-TOTAL-POINTS-MATCH-DOC-18-01", "Toxins' 8 nodes sum to 18 points to master, exactly matching the doc", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").apothecary.find((t) => t.id === "toxins");
  const total = tree.nodes.reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: total === 18, total, nodeCount: tree.nodes.length };
});
record("TOXINS-EVERY-TIER-GATE-IS-REACHABLE-BY-REAL-SPENDING-01", "each tier gate (3/8/14) is reachable by real points spent in strictly lower tiers", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").apothecary.find((t) => t.id === "toxins");
  const gates = sb.G("TREE_TIER_GATES");
  const below = (tier) => tree.nodes.filter((n) => n.tier < tier).reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: below(2) >= gates[2] && below(3) >= gates[3] && below(4) >= gates[4], tier2: below(2), tier3: below(3), tier4: below(4) };
});

// ---- Venom Vial (active) ----
record("VENOM-VIAL-DEALS-MAGIC-SCALING-DAMAGE-BY-RANK-01", "rank 2 (110% Magic) deals more direct damage than rank 1 (90% Magic) -- confirms forcesSpellBranch/magicPctByRank actually route through the Magic formula, not Attack", () => {
  const sb = buildSandbox(true);
  const s1 = freshApothecaryInCombat(sb, 20);
  s1.learnedNodes.venom_vial = 1;
  const before1 = sb.G("activeEnemySlot")(s1.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s1, "venom_vial"));
  const dmg1 = before1 - sb.G("activeEnemySlot")(s1.combat).hp;

  const sb2 = buildSandbox(true);
  const s2 = freshApothecaryInCombat(sb2, 20);
  s2.learnedNodes.venom_vial = 2;
  const before2 = sb2.G("activeEnemySlot")(s2.combat).hp;
  withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "venom_vial"));
  const dmg2 = before2 - sb2.G("activeEnemySlot")(s2.combat).hp;
  return { pass: dmg1 > 0 && dmg2 > dmg1, dmg1, dmg2 };
});
record("VENOM-VIAL-APPLIES-VENOM-STATUS-TO-THE-ENEMY-01", "the inflictStatusOnHit hook puts the real \"venom\" status onto the enemy", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.learnedNodes.venom_vial = 1;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "venom_vial"));
  const enemy = sb.G("activeEnemySlot")(s.combat);
  return { pass: !!(enemy.statuses && enemy.statuses.venom), statuses: enemy.statuses };
});
// Bug fix (2 Jan 2027), Bug 56: the test above only checks that Venom
// LANDS -- inflictStatusOnHit used to apply it with no dotPerTurn at
// all (same gap Bug 46 already found and fixed for Thoren's own Bleed,
// scout_predators_way_ledger.js), so it landed and then silently ticked
// for 0 every round. This checks the bag entry's own dotPerTurn
// directly, and that a real tick actually deals damage.
record("VENOM-VIAL-VENOM-HAS-A-REAL-DOTPERTURN-AND-ACTUALLY-TICKS-01", "Venom Vial's own Venom carries a nonzero dotPerTurn (20% of the hit that applied it), and a real tick deals damage from it", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.learnedNodes.venom_vial = 1;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "venom_vial"));
  const enemySlot = sb.G("activeEnemySlot")(s.combat);
  const dotPerTurn = enemySlot.statuses.venom && enemySlot.statuses.venom.dotPerTurn;
  const beforeTick = enemySlot.hp;
  sb.G("tickEnemyStatusBag")(s, enemySlot, s.combat.enemies.indexOf(enemySlot), 0);
  const afterTick = enemySlot.hp;
  return { pass: dotPerTurn > 0 && afterTick < beforeTick, dotPerTurn, beforeTick, afterTick };
});

// ---- Strong Brew (passive) ----
record("STRONG-BREW-BOOSTS-ONLY-TOXINS-VIAL-ACTIONS-BY-RANK-01", "+5/10/15% damage when actionIdInFlight is a Toxins vial action, zero on basic_attack or with no action in flight", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.learnedNodes.strong_brew = 3;
  const mod = sb.G("MODIFIERS")["tree:apothecary:toxins:strong_brew:0"];
  const none = mod.value({ holder: s });
  s.combat.player.actionIdInFlight = "venom_vial";
  const onVial = mod.value({ holder: s });
  s.combat.player.actionIdInFlight = "plague_draught";
  const onPlague = mod.value({ holder: s });
  s.combat.player.actionIdInFlight = "basic_attack";
  const onBasic = mod.value({ holder: s });
  return { pass: none === 0 && Math.abs(onVial - 0.15) < 1e-9 && Math.abs(onPlague - 0.15) < 1e-9 && onBasic === 0, none, onVial, onPlague, onBasic };
});

// ---- Reagent Flask (active, element choice) ----
record("REAGENT-FLASK-BARE-CAST-DEFAULTS-TO-ACID-CORROSION-01", "no \"as <element>\" tail falls back to elementChoice.default (acid), applying Corrosion", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.learnedNodes.reagent_flask = 1;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "reagent_flask"));
  const enemy = sb.G("activeEnemySlot")(s.combat);
  return { pass: !!(enemy.statuses && enemy.statuses.corrosion) && !enemy.statuses.chilled && !enemy.statuses.shocked, statuses: enemy.statuses };
});
record("REAGENT-FLASK-AS-FROST-APPLIES-CHILLED-01", "\"reagent flask as frost\" picks the frost entry in elementChoice.vocabulary, applying Chilled instead", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.learnedNodes.reagent_flask = 1;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "reagent_flask", "as frost"));
  const enemy = sb.G("activeEnemySlot")(s.combat);
  return { pass: !!(enemy.statuses && enemy.statuses.chilled) && !enemy.statuses.corrosion, statuses: enemy.statuses };
});
record("REAGENT-FLASK-AS-LIGHTNING-APPLIES-SHOCKED-01", "\"reagent flask as lightning\" picks the lightning entry, applying Shocked", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.learnedNodes.reagent_flask = 1;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "reagent_flask", "as lightning"));
  const enemy = sb.G("activeEnemySlot")(s.combat);
  return { pass: !!(enemy.statuses && enemy.statuses.shocked), statuses: enemy.statuses };
});
record("REAGENT-FLASK-DAMAGE-SCALES-WITH-MAGIC-BY-RANK-01", "rank 2 (120% Magic) deals more direct damage than rank 1 (100% Magic)", () => {
  const sb = buildSandbox(true);
  const s1 = freshApothecaryInCombat(sb, 20);
  s1.learnedNodes.reagent_flask = 1;
  const before1 = sb.G("activeEnemySlot")(s1.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s1, "reagent_flask"));
  const dmg1 = before1 - sb.G("activeEnemySlot")(s1.combat).hp;

  const sb2 = buildSandbox(true);
  const s2 = freshApothecaryInCombat(sb2, 20);
  s2.learnedNodes.reagent_flask = 2;
  const before2 = sb2.G("activeEnemySlot")(s2.combat).hp;
  withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "reagent_flask"));
  const dmg2 = before2 - sb2.G("activeEnemySlot")(s2.combat).hp;
  return { pass: dmg1 > 0 && dmg2 > dmg1, dmg1, dmg2 };
});

// ---- Binding Resin (active) ----
record("BINDING-RESIN-RANK-1-APPLIES-ROOTED-AND-SLOWED-FOR-1-ROUND-01", "rank 1 applies both Rooted and Slowed, turnsByRank/extraStatusTurnsByRank both resolving to 1 round", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.learnedNodes.binding_resin = 1;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "binding_resin"));
  const enemy = sb.G("activeEnemySlot")(s.combat);
  const rooted = enemy.statuses && enemy.statuses.rooted;
  const slowed = enemy.statuses && enemy.statuses.slowed;
  return { pass: !!rooted && rooted.turnsLeft === 1 && !!slowed && slowed.turnsLeft === 1, rooted, slowed };
});
record("BINDING-RESIN-RANK-2-EXTENDS-BOTH-TO-2-ROUNDS-01", "rank 2 raises both statuses' duration to 2 rounds together", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.learnedNodes.binding_resin = 2;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "binding_resin"));
  const enemy = sb.G("activeEnemySlot")(s.combat);
  const rooted = enemy.statuses && enemy.statuses.rooted;
  const slowed = enemy.statuses && enemy.statuses.slowed;
  return { pass: !!rooted && rooted.turnsLeft === 2 && !!slowed && slowed.turnsLeft === 2, rooted, slowed };
});

// ---- Sleeping Draught (active) ----
record("SLEEPING-DRAUGHT-APPLIES-DROWSY-01", "a fresh cast applies the real \"drowsy\" status to the enemy", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.learnedNodes.sleeping_draught = 1;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "sleeping_draught"));
  const enemy = sb.G("activeEnemySlot")(s.combat);
  return { pass: !!(enemy.statuses && enemy.statuses.drowsy), statuses: enemy.statuses };
});
// Bug fix (2 Jan 2027), Bug 58: this used to check enemy.statuses.asleep
// is truthy right after the second cast's whole round resolves -- true
// before this bug's fix (Asleep did nothing, so it just sat there), but
// FALSE now that Asleep has real teeth: the SAME round's own enemy-turn
// resolution (later in this exact useTreeAbility call, after the cast
// that escalated it) finds the enemy Asleep, skips its action, and
// consumeEnemySleepCharge deletes the status as part of that skip --
// so by the time this line reads enemy.statuses, Asleep has already
// been spent. That's the fix working, not a regression: checked here
// via the skip's own printed line instead, which only appears if the
// escalation (Drowsy -> Asleep) and the new skip-and-consume mechanic
// both actually fired.
record("SLEEPING-DRAUGHT-ALREADY-DROWSY-ESCALATES-TO-ASLEEP-01", "casting it again on an already-Drowsy enemy escalates to Asleep, via the pre-existing escalatesAt/escalatesTo mechanism -- no new code needed for the escalation itself -- and that Asleep then skips the enemy's own turn later the SAME round, consuming it", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.learnedNodes.sleeping_draught = 1;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "sleeping_draught"));
  s.combat.cooldowns = {}; // clear the 5-round cooldown so the SAME-round recast actually fires, isolating the escalation itself
  const lines = withForcedHit(sb, () => sb.G("useTreeAbility")(s, "sleeping_draught"));
  const enemy = sb.G("activeEnemySlot")(s.combat);
  return { pass: /fast asleep/.test(lines.join(" ")) && !enemy.statuses.drowsy && !enemy.statuses.asleep, lines, statusesAfter: enemy.statuses };
});
// Bug fix (2 Jan 2027), Bug 58: the escalation above only proves the
// STATUS SWAP happens -- Asleep itself used to carry no real effect
// (debuff: {}), so the swap alone made the enemy strictly better off
// (Drowsy's own spd/acc penalty simply vanished). These two prove
// Asleep now actually does something: skips the enemy's whole next
// action (consumeEnemySleepCharge, enemystatus.js, wired into
// resolveEnemyAction the same way Stunned already is) and guarantees a
// crit against it (critMultiplier/peekPlayerCritChance, combat.js).
record("ASLEEP-SKIPS-THE-ENEMYS-WHOLE-NEXT-ACTION-01", "an enemy with the real \"asleep\" status does not attack at all, and the status is consumed by that one skipped action", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const enemySlot = sb.G("activeEnemySlot")(s.combat);
  const creature = enemySlot.creatureObj;
  enemySlot.statuses.asleep = { turnsLeft: 1, stacks: 1, appliedBy: "player" };
  const result = sb.G("resolveEnemyAction")(s, creature, 2, 0);
  return {
    pass: result.damage === 0 && !enemySlot.statuses.asleep && /fast asleep/.test(result.lines.join(" ")),
    result, statusesAfter: enemySlot.statuses,
  };
});
record("ASLEEP-GUARANTEES-A-CRIT-AGAINST-THAT-ENEMY-01", "both critMultiplier and peekPlayerCritChance treat an Asleep real target as a guaranteed crit, the same guaranteed-crit shape Run Them Down already uses", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const enemySlot = sb.G("activeEnemySlot")(s.combat);
  enemySlot.statuses.asleep = { turnsLeft: 1, stacks: 1, appliedBy: "player" };
  const mult = sb.G("critMultiplier")(s, false, 0);
  const chance = sb.G("peekPlayerCritChance")(s, false, 0);
  delete enemySlot.statuses.asleep;
  const multAwake = sb.G("critMultiplier")(s, false, 0);
  return { pass: mult > 1 && chance === 1 && multAwake === 1, mult, chance, multAwake };
});
// Bug fix (2 Jan 2027), Bug 106: the enemy's own turn always resolves
// (and consumes "asleep") before the player's next attack, so the
// guaranteed crit above never had a real turn where it actually fires
// in play -- sureCritPending (enemystatus.js/combat.js) is the marker
// that survives the turn-skip so the player's actual next hit still
// gets it, consumed exactly once.
record("ASLEEP-GUARANTEED-CRIT-SURVIVES-THE-ENEMYS-OWN-SKIPPED-TURN-01", "after the enemy's turn is resolved (consuming the live asleep status), the player's next hit against it still reads a guaranteed crit via sureCritPending -- and that guarantee is gone for the hit after that", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const enemySlot = sb.G("activeEnemySlot")(s.combat);
  const creature = enemySlot.creatureObj;
  enemySlot.statuses.asleep = { turnsLeft: 1, stacks: 1, appliedBy: "player" };
  const enemyTurn = sb.G("resolveEnemyAction")(s, creature, 2, 0);
  const firstHitMult = sb.G("critMultiplier")(s, false, 0);
  const secondHitMult = sb.G("critMultiplier")(s, false, 0);
  return {
    pass: enemyTurn.damage === 0 && !enemySlot.statuses.asleep && firstHitMult > 1 && secondHitMult === 1,
    enemyTurn, firstHitMult, secondHitMult, sureCritPendingAfterFirstHit: enemySlot.sureCritPending,
  };
});
record("ASLEEP-GUARANTEED-CRIT-VIA-PEEKPLAYERCRITCHANCE-ALSO-SURVIVES-THE-SKIPPED-TURN-01", "peekPlayerCritChance (Weak Point's early-decide path) reads and consumes the same sureCritPending marker, independent of critMultiplier's own path", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const enemySlot = sb.G("activeEnemySlot")(s.combat);
  const creature = enemySlot.creatureObj;
  enemySlot.statuses.asleep = { turnsLeft: 1, stacks: 1, appliedBy: "player" };
  sb.G("resolveEnemyAction")(s, creature, 2, 0);
  const firstPeek = sb.G("peekPlayerCritChance")(s, false, 0);
  const secondPeek = sb.G("peekPlayerCritChance")(s, false, 0);
  return { pass: firstPeek === 1 && secondPeek !== 1, firstPeek, secondPeek };
});
record("SLEEPING-DRAUGHT-RANK-1-DOES-NOT-APPLY-DISORIENTED-01", "extraStatusIdMinRank:2 keeps the extra -10 Accuracy effect off at rank 1", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.learnedNodes.sleeping_draught = 1;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "sleeping_draught"));
  const enemy = sb.G("activeEnemySlot")(s.combat);
  return { pass: !enemy.statuses.disoriented, statuses: enemy.statuses };
});
record("SLEEPING-DRAUGHT-RANK-2-ALSO-APPLIES-DISORIENTED-01", "rank 2 adds Disoriented (reused for the doc's \"-10 Accuracy\") alongside Drowsy", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.learnedNodes.sleeping_draught = 2;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "sleeping_draught"));
  const enemy = sb.G("activeEnemySlot")(s.combat);
  return { pass: !!enemy.statuses.drowsy && !!enemy.statuses.disoriented, statuses: enemy.statuses };
});

// ---- Tainted Cloud (active, multi-target) ----
record("TAINTED-CLOUD-HITS-FRONT-ROW-ONLY-WITH-VENOM-01", "splashFrontRowOnly restricts Tainted Cloud to F-column enemies -- a back-row enemy stays untouched, and the (fixed) primary-exclusion bug doesn't double-stack the front enemy's own Venom", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.combat.enemies.length = 1;
  s.combat.enemies[0].position = "F1";
  s.combat.enemies[0].hp = 100000;
  const back = addEnemy(sb, s, "B1");
  s.learnedNodes.tainted_cloud = 1;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "tainted_cloud"));
  const front = s.combat.enemies[0];
  return { pass: !!(front.statuses && front.statuses.venom) && front.statuses.venom.stacks === 1 && !back.statuses.venom, frontVenom: front.statuses.venom, backStatuses: back.statuses };
});
record("TAINTED-CLOUD-RANK-1-DOES-NOT-APPLY-DISORIENTED-01", "extraStatusIdMinRank:2 keeps Disoriented off at rank 1", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.learnedNodes.tainted_cloud = 1;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "tainted_cloud"));
  const enemy = sb.G("activeEnemySlot")(s.combat);
  return { pass: !enemy.statuses.disoriented, statuses: enemy.statuses };
});
record("TAINTED-CLOUD-RANK-2-ALSO-APPLIES-DISORIENTED-FOR-1-ROUND-01", "rank 2 adds Disoriented, extraStatusTurnsByRank forcing exactly 1 round (not Disoriented's own 2-round default)", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.learnedNodes.tainted_cloud = 2;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "tainted_cloud"));
  const enemy = sb.G("activeEnemySlot")(s.combat);
  return { pass: !!enemy.statuses.disoriented && enemy.statuses.disoriented.turnsLeft === 1, disoriented: enemy.statuses.disoriented };
});

// ---- Compound Toxicity (passive) ----
record("COMPOUND-TOXICITY-SCALES-WITH-DISTINCT-PLAYER-APPLIED-STATUSES-CAPPED-AT-3-01", "+5/8/10% per different status appliedBy===\"player\" on the target, capped at 3, ignoring a non-player-applied status entirely", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("apothecary", 20);
  s.recomputeStats(false);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  s.learnedNodes.compound_toxicity = 2;
  const slot = sb.G("activeEnemySlot")(s.combat);
  const mod = sb.G("MODIFIERS")["tree:apothecary:toxins:compound_toxicity:0"];
  const zero = mod.value({ holder: s });
  slot.statuses = { venom: { appliedBy: "player" } };
  const one = mod.value({ holder: s });
  slot.statuses = { venom: { appliedBy: "player" }, corrosion: { appliedBy: "player" } };
  const two = mod.value({ holder: s });
  slot.statuses = { venom: { appliedBy: "player" }, corrosion: { appliedBy: "player" }, rooted: { appliedBy: "player" }, drowsy: { appliedBy: "player" } };
  const fourCappedAtThree = mod.value({ holder: s });
  slot.statuses = { venom: { appliedBy: "player" }, corrosion: { appliedBy: "enemy" } };
  const mixedOwnership = mod.value({ holder: s });
  return {
    pass: zero === 0 && Math.abs(one - 0.08) < 1e-9 && Math.abs(two - 0.16) < 1e-9 && Math.abs(fourCappedAtThree - 0.24) < 1e-9 && Math.abs(mixedOwnership - 0.08) < 1e-9,
    zero, one, two, fourCappedAtThree, mixedOwnership,
  };
});

// ---- Plague Draught (capstone, multi-target) ----
record("PLAGUE-DRAUGHT-PRIMARY-TAKES-THE-BIG-POISON-HIT-SPLASH-DOES-NOT-01", "magicPctByRank (150%) hits the primary for real damage; splashMagicPctByRank:[0,0] leaves every other enemy at just the universal 1-damage floor", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.combat.enemies.length = 1;
  s.combat.enemies[0].position = "F1";
  s.combat.enemies[0].hp = 100000;
  const splash = addEnemy(sb, s, "B1");
  s.learnedNodes.plague_draught = 1;
  const before1 = s.combat.enemies[0].hp, before2 = splash.hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "plague_draught"));
  const dmg1 = before1 - s.combat.enemies[0].hp, dmg2 = before2 - splash.hp;
  return { pass: dmg1 > 10 && dmg2 <= 2, dmg1, dmg2 };
});
record("PLAGUE-DRAUGHT-APPLIES-VENOM-AND-CORROSION-TO-THE-WHOLE-ROW-01", "both the primary and the splash target get Venom + Corrosion, from the SAME onHitChanceEffect applied per target (same mechanism Sweep's Off Balance already proved)", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  s.combat.enemies.length = 1;
  s.combat.enemies[0].position = "F1";
  s.combat.enemies[0].hp = 100000;
  const splash = addEnemy(sb, s, "B1");
  s.learnedNodes.plague_draught = 1;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "plague_draught"));
  const primary = s.combat.enemies[0];
  return {
    pass: !!primary.statuses.venom && !!primary.statuses.corrosion && !!splash.statuses.venom && !!splash.statuses.corrosion,
    primaryStatuses: primary.statuses, splashStatuses: splash.statuses,
  };
});
record("PLAGUE-DRAUGHT-RANK-2-DEALS-MORE-DAMAGE-TO-THE-PRIMARY-01", "180% Magic (rank 2) deals more than 150% (rank 1)", () => {
  const sb = buildSandbox(true);
  const s1 = freshApothecaryInCombat(sb, 20);
  s1.learnedNodes.plague_draught = 1;
  const before1 = sb.G("activeEnemySlot")(s1.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s1, "plague_draught"));
  const dmg1 = before1 - sb.G("activeEnemySlot")(s1.combat).hp;

  const sb2 = buildSandbox(true);
  const s2 = freshApothecaryInCombat(sb2, 20);
  s2.learnedNodes.plague_draught = 2;
  const before2 = sb2.G("activeEnemySlot")(s2.combat).hp;
  withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "plague_draught"));
  const dmg2 = before2 - sb2.G("activeEnemySlot")(s2.combat).hp;
  return { pass: dmg1 > 0 && dmg2 > dmg1, dmg1, dmg2 };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
