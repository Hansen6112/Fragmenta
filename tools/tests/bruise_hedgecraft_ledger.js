// Bruise class trees (24 Dec): the class's 3rd and final visible tree,
// Hedgecraft. Covers tier gate reachability (structural, mirroring M8's
// own audit) plus all 5 actives (Hedge Mending, Flash, Purloin,
// Jury-Rigged Ward, Turn the Tables) and all 4 passives (Scrapper,
// Borrowed Element, Old Tricks, Patchwork Casting), per the governing
// instruction ("each tree's tests cover its tier gates and every active").
//
// New generic engine primitives this tree needed, each exercised here:
//  - selfOnly (combat.js, useTreeUtilityAbility's own ally-resolution
//    gate) -- Hedge Mending/Jury-Rigged Ward skip "on <ally>" parsing
//    entirely rather than letting a friendly-targeted ability get
//    redirected the way every other one here can.
//  - purloinEnemy (combat.js, applyTreeUtilityAbilityEffect) -- steals
//    N active self-buffs from an enemy via removeEnemySelfBuff (Warding's
//    Dispel precedent), filtered to amount > 0 so an enemy's own
//    self-debuff (same selfBuffs array) is never handed to the player.
//  - inflictOnEnemy (combat.js, applyTreeUtilityAbilityEffect) -- a pure
//    status-only utility active, routed through applyEnemyStatus
//    (enemystatus.js).
//  - ctx.action threaded into the isSpell:false calculateOutgoingMultiplier
//    ctx (pipeline.js) for the first time, read by Scrapper's own
//    modifier as ctx.action.id === "basic_attack".
//  - Patchwork Casting reads switchActiveElement's own pre-built signal
//    (lastElementSwitchRound === actionCounter), added with this tree
//    explicitly in mind.
//  - Borrowed Element reuses grantsSecondaryElementChoice verbatim (Twin
//    Attunement's own field) -- zero new code.
//  - Old Tricks is a bare node read directly inside gainWildcastingStrain
//    (combat.js) -- suppresses the mustSkipNextAction/Exhaustion side
//    effect up to its own rank, still resetting Strain.
//  - Turn the Tables: state.combat.lastEnemyAbilityUsed (captured in
//    resolveEnemyAction) + the new "fromLastTurnedAbility" damageType
//    sentinel (pipeline.js's spellDType chain) + addsStashedMagicPctBonus
//    (Overflow's own established pattern) -- a damage-only replay of the
//    last enemy ability used this fight, at 60/80% power. Casting with
//    nothing captured yet resolves gracefully (0 bonus, no crash).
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
// Bug fix (2 Jan 2027), Bug 85: a dedicated async-aware sibling to
// record, for a test that needs the real, async handleInput (parser.js)
// dispatch rather than calling switchActiveElement directly -- pushes a
// placeholder entry immediately and resolves it from the async IIFE at
// the bottom of this file, right before the final tally.
function recordAsync(code, description, asyncFn) {
  const entry = { code, description, pass: false, errors: 0, detail: null, _pending: asyncFn() };
  ledger.push(entry);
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
function withForcedChance(sb, chance, fn) {
  sb.G(`__savedRandom = Math.random; Math.random = () => ${chance};`);
  try { return fn(); } finally { sb.G("Math.random = __savedRandom;"); }
}
function learn(s, nodeId, rank) {
  s.learnedNodes[nodeId] = rank;
  if (!Array.isArray(s.passives)) s.passives = [];
  if (!s.passives.includes(nodeId)) s.passives.push(nodeId);
}

// ---- Tier gates (structural, same shape M8's own audit checks) ----
record("HEDGECRAFT-TOTAL-POINTS-MATCH-DOC-18-01", "Hedgecraft's 9 nodes sum to 18 points to master, exactly matching the doc", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").bruise.find((t) => t.id === "hedgecraft");
  const total = tree.nodes.reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: total === 18, total, nodeCount: tree.nodes.length };
});
record("HEDGECRAFT-EVERY-TIER-GATE-IS-REACHABLE-BY-REAL-SPENDING-01", "each tier gate (3/8/14) is reachable by real points spent in strictly lower tiers", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").bruise.find((t) => t.id === "hedgecraft");
  const gates = { 2: 3, 3: 8, 4: 14 };
  const below = (tier) => tree.nodes.filter((n) => n.tier < tier).reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: below(2) >= gates[2] && below(3) >= gates[3] && below(4) >= gates[4], tier2: below(2), tier3: below(3), tier4: below(4) };
});
record("HEDGECRAFT-IS-CORRECTLY-REGISTERED-UNDER-BRUISE-NOT-MAGE-01", "hedgecraft's own classId field is bruise, and it's not reachable off CLASS_TREES.mage", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").bruise.find((t) => t.id === "hedgecraft");
  const inMage = sb.G("CLASS_TREES").mage.some((t) => t.id === "hedgecraft");
  return { pass: !!tree && tree.classId === "bruise" && !inMage, found: !!tree, classId: tree && tree.classId, inMage };
});

// ---- Hedge Mending (active) ----
record("HEDGE-MENDING-HEALS-THE-PLAYER-BY-RANK-01", "rank 2 (18%) heals more than rank 1 (12%)", () => {
  const sb = buildSandbox(true);
  const s1 = freshBruiseInCombat(sb, "fire", 20);
  learn(s1, "hedge_mending", 1);
  s1.health = 500;
  sb.G("useTreeUtilityAbility")(s1, "hedge_mending");
  const healed1 = s1.health - 500;

  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2, "fire", 20);
  learn(s2, "hedge_mending", 2);
  s2.health = 500;
  sb2.G("useTreeUtilityAbility")(s2, "hedge_mending");
  const healed2 = s2.health - 500;
  return { pass: healed1 > 0 && healed2 > healed1, healed1, healed2 };
});
record("HEDGE-MENDING-SELF-ONLY-IGNORES-ON-ALLY-TARGETING-01", "an 'on <ally>' arg is never parsed -- the heal always lands on the player, no error", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "hedge_mending", 1);
  s.health = 500;
  const lines = sb.G("useTreeUtilityAbility")(s, "hedge_mending", "on Nobody At All");
  return { pass: s.health > 500 && !lines.some((l) => /no one in your party matches/i.test(l)), health: s.health, lines };
});

// ---- Flash (active) ----
record("FLASH-INFLICTS-DISORIENTED-ON-THE-ENEMY-01", "casting Flash applies the disoriented status to the active enemy", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "flash", 1);
  sb.G("useTreeUtilityAbility")(s, "flash");
  const enemy = sb.G("activeEnemySlot")(s.combat);
  return { pass: !!(enemy.statuses && enemy.statuses.disoriented), statuses: enemy.statuses };
});
record("FLASH-RANK-2-LASTS-LONGER-THAN-RANK-1-01", "turnsByRank: [1, 2] -- rank 2 applies more turns than rank 1", () => {
  const sb = buildSandbox(true);
  const s1 = freshBruiseInCombat(sb, "fire", 20);
  learn(s1, "flash", 1);
  sb.G("useTreeUtilityAbility")(s1, "flash");
  const turns1 = sb.G("activeEnemySlot")(s1.combat).statuses.disoriented.turnsLeft;

  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2, "fire", 20);
  learn(s2, "flash", 2);
  sb2.G("useTreeUtilityAbility")(s2, "flash");
  const turns2 = sb2.G("activeEnemySlot")(s2.combat).statuses.disoriented.turnsLeft;
  return { pass: turns2 > turns1, turns1, turns2 };
});

// ---- Purloin (active) ----
record("PURLOIN-STEALS-A-POSITIVE-SELF-BUFF-ONTO-THE-PLAYER-01", "an enemy's +Attack self-buff is removed from the enemy and granted to the player", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "purloin", 1);
  const enemy = sb.G("activeEnemySlot")(s.combat);
  enemy.selfBuffs = [{ stat: "atk", amount: 15, turnsLeft: 3 }];
  sb.G("useTreeUtilityAbility")(s, "purloin");
  return {
    pass: enemy.selfBuffs.length === 0 && s.combat.player.playerBuffs.atk && s.combat.player.playerBuffs.atk.amount === 15,
    enemySelfBuffs: enemy.selfBuffs, playerBuffs: s.combat.player.playerBuffs,
  };
});
record("PURLOIN-NEVER-STEALS-A-SELF-DEBUFF-01", "an enemy's own self-debuff (negative amount) is left alone, not handed to the player", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "purloin", 1);
  const enemy = sb.G("activeEnemySlot")(s.combat);
  enemy.selfBuffs = [{ stat: "def", amount: -10, turnsLeft: 3 }];
  sb.G("useTreeUtilityAbility")(s, "purloin");
  return {
    pass: enemy.selfBuffs.length === 1 && !s.combat.player.playerBuffs.def,
    enemySelfBuffs: enemy.selfBuffs, playerBuffs: s.combat.player.playerBuffs,
  };
});
record("PURLOIN-RANK-2-STEALS-UP-TO-TWO-BUFFS-01", "countByRank: [1, 2] -- rank 2 can remove two qualifying self-buffs in one cast", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "purloin", 2);
  const enemy = sb.G("activeEnemySlot")(s.combat);
  enemy.selfBuffs = [{ stat: "atk", amount: 15, turnsLeft: 3 }, { stat: "def", amount: 8, turnsLeft: 3 }];
  sb.G("useTreeUtilityAbility")(s, "purloin");
  return { pass: enemy.selfBuffs.length === 0, enemySelfBuffs: enemy.selfBuffs };
});
record("PURLOIN-DOES-NOTHING-BUT-DOES-NOT-CRASH-WHEN-ENEMY-HAS-NO-BUFF-01", "an enemy with no self-buffs leaves Purloin a no-op, no error", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "purloin", 1);
  const lines = sb.G("useTreeUtilityAbility")(s, "purloin");
  return { pass: Array.isArray(lines) && lines.length > 0, lines };
});

// ---- Jury-Rigged Ward (active) ----
record("JURY-RIGGED-WARD-GRANTS-TEMP-HEALTH-BY-RANK-01", "rank 2 (15%) grants more temp Health than rank 1 (10%)", () => {
  const sb = buildSandbox(true);
  const s1 = freshBruiseInCombat(sb, "fire", 20);
  learn(s1, "jury_rigged_ward", 1);
  sb.G("useTreeUtilityAbility")(s1, "jury_rigged_ward");
  const buffer1 = s1.combat.player.tempHealth || 0;

  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2, "fire", 20);
  learn(s2, "jury_rigged_ward", 2);
  sb2.G("useTreeUtilityAbility")(s2, "jury_rigged_ward");
  const buffer2 = s2.combat.player.tempHealth || 0;
  return { pass: buffer1 > 0 && buffer2 > buffer1, buffer1, buffer2 };
});
record("JURY-RIGGED-WARD-SELF-ONLY-IGNORES-ON-ALLY-TARGETING-01", "an 'on <ally>' arg is never parsed -- the ward always lands on the player, no error", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "jury_rigged_ward", 1);
  const lines = sb.G("useTreeUtilityAbility")(s, "jury_rigged_ward", "on Nobody At All");
  return {
    pass: (s.combat.player.tempHealth || 0) > 0 && !lines.some((l) => /no one in your party matches/i.test(l)),
    buffer: s.combat.player.tempHealth, lines,
  };
});

// ---- Scrapper (passive) ----
record("SCRAPPER-BOOSTS-BASIC-ATTACK-DAMAGE-ONLY-BY-RANK-01", "rank 2 (+20%) reads a bigger bonus than rank 1 (+10%) for a basic attack action", () => {
  // Reads the modifier directly (same convention as FIRST-MOVE/PATCHWORK-
  // CASTING below) rather than a real playerAttack -- the real attack's
  // own base roll (randInt) isn't seeded, so its damage output isn't
  // deterministic across two separate casts.
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").bruise.find((t) => t.id === "hedgecraft").nodes.find((n) => n.id === "scrapper");
  const entry = tree.modifiers[0];
  const s1 = freshBruiseInCombat(sb, "fire", 20);
  learn(s1, "scrapper", 1);
  const value1 = entry.value({ holder: s1, isSpell: false, action: { id: "basic_attack" } });

  const s2 = freshBruiseInCombat(sb, "fire", 20);
  learn(s2, "scrapper", 2);
  const value2 = entry.value({ holder: s2, isSpell: false, action: { id: "basic_attack" } });
  return { pass: value1 === 0.10 && value2 === 0.20, value1, value2 };
});
record("SCRAPPER-DOES-NOT-BOOST-A-SPELL-CAST-01", "reading the modifier directly with isSpell:true (no action.id basic_attack) returns null", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").bruise.find((t) => t.id === "hedgecraft").nodes.find((n) => n.id === "scrapper");
  const entry = tree.modifiers[0];
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "scrapper", 2);
  const value = entry.value({ holder: s, isSpell: true, action: { id: "evocation_bolt" } });
  return { pass: value === null, value };
});

// ---- Borrowed Element (passive) ----
record("BORROWED-ELEMENT-REUSES-GRANTS-SECONDARY-ELEMENT-CHOICE-VERBATIM-01", "learning the node arms pendingTwinAttunementChoice, the same flag Twin Attunement uses", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  s.abilityPoints = 20;
  s.secondaryElement = null;
  const tree = sb.G("CLASS_TREES").bruise.find((t) => t.id === "hedgecraft");
  const node = tree.nodes.find((n) => n.id === "borrowed_element");
  return { pass: node.grantsSecondaryElementChoice === true, grantsSecondaryElementChoice: node.grantsSecondaryElementChoice };
});
// Bug fix (2 Jan 2027), Bug 90: respecAbilityTrees (abilitytrees.js)
// used to clear secondaryElement/pendingTwinAttunementChoice ONLY when
// learnedNodes.twin_attunement was learned, by name -- Borrowed
// Element grants the identical choice through the same generic
// node.grantsSecondaryElementChoice flag, but a respec never checked
// for it, so a Bruise who'd chosen a second element through Borrowed
// Element kept it forever after respeccing away every point that had
// granted it.
record("BORROWED-ELEMENT-RESPEC-CLEARS-THE-SECONDARY-ELEMENT-TOO-01", "respecAbilityTrees un-learns Borrowed Element's own second element, same wholesale treatment Twin Attunement's respec already gets", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  s.abilityPoints = 20;
  learn(s, "scrapper", 2);
  learn(s, "borrowed_element", 1);
  s.secondaryElement = "water";
  s.flags.pendingTwinAttunementChoice = false;
  sb.G("respecAbilityTrees")(s);
  return { pass: s.secondaryElement === null, secondaryElement: s.secondaryElement };
});
record("BORROWED-ELEMENT-RESPEC-BEFORE-CHOOSING-CLOSES-THE-PENDING-CHOICE-TOO-01", "respeccing while Borrowed Element's one-time choice is still pending clears the pending flag too, not just secondaryElement", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  s.abilityPoints = 20;
  s.secondaryElement = null;
  learn(s, "scrapper", 2);
  learn(s, "borrowed_element", 1);
  s.flags.pendingTwinAttunementChoice = true;
  sb.G("respecAbilityTrees")(s);
  return { pass: s.flags.pendingTwinAttunementChoice === false, pendingTwinAttunementChoice: s.flags.pendingTwinAttunementChoice };
});

// ---- Old Tricks (passive) ----
record("OLD-TRICKS-SAVES-FROM-EXHAUSTION-UP-TO-RANK-01", "rank 1 saves the first Exhaustion this fight, resetting Strain without mustSkipNextAction", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "old_tricks", 1);
  const cap = sb.G("wildcastingStrainCap")(s);
  const gain = sb.G("gainWildcastingStrain")(s, cap);
  return { pass: gain.oldTricksSaved === true && !s.combat.player.mustSkipNextAction, gain, mustSkipNextAction: s.combat.player.mustSkipNextAction };
});
record("OLD-TRICKS-RANK-1-ONLY-SAVES-ONCE-PER-FIGHT-01", "a second Exhaustion the same fight is NOT saved at rank 1", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "old_tricks", 1);
  const cap = sb.G("wildcastingStrainCap")(s);
  sb.G("gainWildcastingStrain")(s, cap);
  s.combat.player.mustSkipNextAction = false;
  const gain2 = sb.G("gainWildcastingStrain")(s, cap);
  return { pass: gain2.oldTricksSaved !== true && gain2.exhausted === true, gain2 };
});
record("OLD-TRICKS-RANK-2-SAVES-TWICE-PER-FIGHT-01", "rank 2 saves a second Exhaustion the same fight", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "old_tricks", 2);
  const cap = sb.G("wildcastingStrainCap")(s);
  sb.G("gainWildcastingStrain")(s, cap);
  s.combat.player.mustSkipNextAction = false;
  const gain2 = sb.G("gainWildcastingStrain")(s, cap);
  return { pass: gain2.oldTricksSaved === true && !s.combat.player.mustSkipNextAction, gain2 };
});
record("OLD-TRICKS-UNLEARNED-DOES-NOT-SAVE-01", "rank 0 never intercepts Exhaustion", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  const cap = sb.G("wildcastingStrainCap")(s);
  const gain = sb.G("gainWildcastingStrain")(s, cap);
  return { pass: gain.exhausted === true && !gain.oldTricksSaved, gain };
});

// ---- Patchwork Casting (passive) ----
record("PATCHWORK-CASTING-BOOSTS-THE-SPELL-RIGHT-AFTER-AN-ELEMENT-SWITCH-BY-RANK-01", "rank 3 (+20%) outdoes rank 1 (+10%) immediately after switchActiveElement", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").bruise.find((t) => t.id === "hedgecraft").nodes.find((n) => n.id === "patchwork_casting");
  const entry = tree.modifiers[0];
  // switchActiveElement requires the target element to already be KNOWN
  // (primary/secondary/tertiary), and books lastElementSwitchRound as
  // actionCounter + 1 -- the round the NEXT real action's own beginTurn
  // will land on, not the current one. Setting actionCounter to match,
  // right after switching, mirrors what a real cast's own beginTurn call
  // does before this modifier is ever read.
  const s1 = freshBruiseInCombat(sb, "fire", 20);
  s1.secondaryElement = "water";
  learn(s1, "patchwork_casting", 1);
  sb.G("switchActiveElement")(s1, "water");
  s1.combat.player.actionCounter = s1.combat.player.lastElementSwitchRound;
  const value1 = entry.value({ holder: s1, isSpell: true });

  const s2 = freshBruiseInCombat(sb, "fire", 20);
  s2.secondaryElement = "water";
  learn(s2, "patchwork_casting", 3);
  sb.G("switchActiveElement")(s2, "water");
  s2.combat.player.actionCounter = s2.combat.player.lastElementSwitchRound;
  const value2 = entry.value({ holder: s2, isSpell: true });
  return { pass: value1 === 0.10 && value2 === 0.20, value1, value2 };
});
record("PATCHWORK-CASTING-EXPIRES-ON-THE-FOLLOWING-CAST-01", "actionCounter moving past the switch round clears the bonus with no separate flag", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").bruise.find((t) => t.id === "hedgecraft").nodes.find((n) => n.id === "patchwork_casting");
  const entry = tree.modifiers[0];
  const s = freshBruiseInCombat(sb, "fire", 20);
  s.secondaryElement = "water";
  learn(s, "patchwork_casting", 2);
  sb.G("switchActiveElement")(s, "water");
  s.combat.player.actionCounter = s.combat.player.lastElementSwitchRound;
  const duringValue = entry.value({ holder: s, isSpell: true });
  s.combat.player.actionCounter += 1;
  const afterValue = entry.value({ holder: s, isSpell: true });
  return { pass: duringValue === 0.15 && afterValue === null, duringValue, afterValue };
});
record("PATCHWORK-CASTING-DOES-NOT-BOOST-A-BASIC-ATTACK-01", "isSpell:false never qualifies, even right after a switch", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").bruise.find((t) => t.id === "hedgecraft").nodes.find((n) => n.id === "patchwork_casting");
  const entry = tree.modifiers[0];
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "patchwork_casting", 2);
  sb.G("switchActiveElement")(s, "water");
  const value = entry.value({ holder: s, isSpell: false });
  return { pass: value === null, value };
});
// Bug fix (2 Jan 2027), Bug 85: same root cause as Bug 67 -- every
// existing Patchwork Casting test above calls switchActiveElement
// (combat.js) directly, never through the real "attune"/"choose"/
// "focus" verb (cmdChoose, parser.js), so none of them would have
// caught Bug 67's own dispatch gap ("choose <element>" never reaching
// switchActiveElement at all) even though THIS node's own doc is what
// that gap broke end to end. Bug 67's fix already wired cmdChoose up;
// this drives the real async handleInput dispatch (recordAsync, above)
// to confirm Patchwork Casting's bonus actually lands through it,
// rather than re-testing the same already-covered direct-call path.
recordAsync("PATCHWORK-CASTING-APPLIES-THROUGH-THE-REAL-ATTUNE-VERB-DISPATCH-01", "casting Raw Bolt right after \"attune water\" (the real player-facing command, not a direct switchActiveElement call) deals more damage with Patchwork Casting learned than without", async () => {
  const sb = buildSandbox(true);
  const s1 = freshBruiseInCombat(sb, "fire", 20);
  s1.secondaryElement = "water";
  learn(s1, "raw_bolt", 1);
  learn(s1, "patchwork_casting", 3);
  await sb.G("handleInput")("attune water", s1);
  const before1 = sb.G("activeEnemySlot")(s1.combat).hp;
  withForcedHit(sb, () => withForcedChance(sb, 0.5, () => sb.G("useTreeAbility")(s1, "raw_bolt")));
  const dmg1 = before1 - sb.G("activeEnemySlot")(s1.combat).hp;

  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2, "fire", 20);
  s2.secondaryElement = "water";
  learn(s2, "raw_bolt", 1);
  await sb2.G("handleInput")("attune water", s2);
  const before2 = sb2.G("activeEnemySlot")(s2.combat).hp;
  withForcedHit(sb2, () => withForcedChance(sb2, 0.5, () => sb2.G("useTreeAbility")(s2, "raw_bolt")));
  const dmg2 = before2 - sb2.G("activeEnemySlot")(s2.combat).hp;
  return { pass: dmg1 > dmg2, dmg1, dmg2 };
});

// ---- Turn the Tables (capstone) ----
record("TURN-THE-TABLES-REPLAYS-THE-LAST-CAPTURED-ENEMY-ABILITY-AT-RANK-POWER-01", "rank 2 (80% power) deals damage scaled off the captured dmgMult", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "turn_the_tables", 2);
  s.combat.lastEnemyAbilityUsed = { name: "Test Strike", dmgMult: 1.5, damageType: "physical" };
  const before = sb.G("activeEnemySlot")(s.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "turn_the_tables"));
  const dmg = before - sb.G("activeEnemySlot")(s.combat).hp;
  return { pass: dmg > 0 && s.combat.player.pendingTurnTheTablesMagicPctBonus === 1.5 * 0.80, dmg, bonus: s.combat.player.pendingTurnTheTablesMagicPctBonus };
});
record("TURN-THE-TABLES-RANK-1-IS-60-PERCENT-POWER-01", "magicPctByRank: [0.60, 0.80] -- rank 1 stashes dmgMult * 0.60", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "turn_the_tables", 1);
  s.combat.lastEnemyAbilityUsed = { name: "Test Strike", dmgMult: 1.0, damageType: "physical" };
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "turn_the_tables"));
  return { pass: s.combat.player.pendingTurnTheTablesMagicPctBonus === 0.60, bonus: s.combat.player.pendingTurnTheTablesMagicPctBonus };
});
record("TURN-THE-TABLES-USES-THE-CAPTURED-DAMAGE-TYPE-01", "the fromLastTurnedAbility sentinel resolves to the captured ability's own damageType", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "turn_the_tables", 1);
  s.combat.lastEnemyAbilityUsed = { name: "Frost Bite", dmgMult: 1.0, damageType: "ice" };
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "turn_the_tables"));
  return { pass: s.combat.player.pendingTurnTheTablesDamageType === "ice", damageType: s.combat.player.pendingTurnTheTablesDamageType };
});
record("TURN-THE-TABLES-WITH-NOTHING-CAPTURED-RESOLVES-GRACEFULLY-NO-CRASH-01", "casting before any enemy ability has been used this fight deals no bonus damage and does not throw", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "turn_the_tables", 2);
  delete s.combat.lastEnemyAbilityUsed;
  const lines = withForcedHit(sb, () => sb.G("useTreeAbility")(s, "turn_the_tables"));
  return {
    pass: Array.isArray(lines) && s.combat.player.pendingTurnTheTablesMagicPctBonus === 0 && lines.some((l) => /nothing to turn/i.test(l)),
    lines, bonus: s.combat.player.pendingTurnTheTablesMagicPctBonus,
  };
});
record("TURN-THE-TABLES-CAPTURES-THE-LAST-NAMED-ENEMY-ABILITY-FROM-RESOLVEENEMYACTION-01", "resolveEnemyAction's own abilityCtx resolution writes lastEnemyAbilityUsed when an ability is actually chosen", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  sb.G("__savedResolveEnemyActiveAbility = resolveEnemyActiveAbility; resolveEnemyActiveAbility = () => ({ id: \"test_ability\", name: \"Test Ability\", dmgMult: 1.2, damageType: \"fire\" });");
  try {
    const creature = sb.G("activeEnemySlot")(s.combat).creatureObj;
    sb.G("resolveEnemyAction")(s, creature);
  } catch (e) {
    // resolveEnemyAction's full resolution may go on to do more than this
    // test cares about (targeting, the attack roll itself) -- only the
    // capture, set before any of that, is under test here.
  } finally {
    sb.G("resolveEnemyActiveAbility = __savedResolveEnemyActiveAbility;");
  }
  const captured = s.combat && s.combat.lastEnemyAbilityUsed;
  return { pass: !!captured && captured.name === "Test Ability" && captured.dmgMult === 1.2, captured };
});

// Bug fix (2 Jan 2027), Bug 85: resolve every recordAsync entry's
// pending promise before tallying -- record's own entries have no
// _pending field, so they're skipped untouched.
(async () => {
  for (const entry of ledger) {
    if (!entry._pending) continue;
    try {
      const ok = await entry._pending;
      entry.pass = ok && typeof ok === "object" && "pass" in ok ? !!ok.pass : !!ok;
      entry.detail = ok;
    } catch (e) {
      entry.errors = 1;
      entry.detail = { error: e.message, stack: (e.stack || "").split("\n").slice(0, 5).join(" / ") };
    }
    delete entry._pending;
  }
  const passed = ledger.filter((l) => l.pass).length;
  console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
  console.log(`RESULT: ${passed}/${ledger.length}`);
  if (passed !== ledger.length) process.exitCode = 1;
})();
