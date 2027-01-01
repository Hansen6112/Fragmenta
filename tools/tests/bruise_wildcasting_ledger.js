// Bruise class trees (24 Dec): the class's 1st visible tree, Wildcasting.
// Covers tier gate reachability (structural, mirroring M8's own audit)
// plus all 5 actives (Raw Bolt, Wild Surge, Overflow, Scattershot,
// Unbound) and all 3 passives (Untamed, Hard Lessons, Ragged Conduit),
// per the governing instruction ("each tree's tests cover its tier
// gates and every active").
//
// New generic engine primitives this tree needed, each exercised here:
//  - gainWildcastingStrain/currentWildcastingStrain/wildcastingStrainCap
//    (combat.js, alongside Tier 2 item 6's own gainCounter family) --
//    Strain's own live counter: lazy decay (compared against
//    combat.player.actionCounter), a dynamic cap (5, +1/2 with Ragged
//    Conduit, Infinity while Unbound), and the atCap -> Exhaustion
//    trigger.
//  - mustSkipNextAction + resolveSkippedPlayerAction (combat.js) +
//    parser.js's own gating check (mirroring state.playerDowned's
//    exact shape) -- Tier 2 item 6's own flagged future primitive
//    ("the lose-next-action effect built for the Juggernaut's Bull
//    Rush"), built here since Juggernaut doesn't exist yet. Exercised
//    directly against resolveSkippedPlayerAction/gainWildcastingStrain
//    rather than through the async parser.js layer, same as every
//    other ledger file in this series tests engine functions directly
//    rather than the parser's own dispatch.
//  - action.addsWildcastingStrain / action.spendsWildcastingStrain
//    (useTreeAbility, combat.js) -- the declared per-cast Strain
//    gain/spend fields.
//  - action.addsStashedMagicPctBonus (pipeline.js) -- Overflow's own
//    "+30/40% per Strain spent," folded directly into magicPct (same
//    shape as Offerendi's Judgment, not a calculateDamage.outgoing
//    modifier, since the range exceeds every bucket's own cap).
//  - action.boltCountRange (chooseTargets, pipeline.js) -- Scattershot's
//    "3-5 bolts," a random COUNT rather than Elemental Barrage's fixed
//    boltCount: 3.
//  - selfTimedField's own turnsByRank (Unbound) plus a new
//    decrement-with-expiry-side-effect block in beginTurn (combat.js),
//    mirroring avatarOfKnowledgeTurns' own shape.
const { buildSandbox } = require("./plain_sandbox.js");

const ledger = [];
// Bug fix (2 Jan 2027), Bug 84: a dedicated async-aware sibling to
// record (below), for the one test that needs the real, async
// handleInput (parser.js) dispatch rather than a direct, synchronous
// engine-function call. Every other test in this file stays on the
// plain synchronous record -- this just pushes a placeholder entry
// immediately and resolves it from the async IIFE at the bottom of
// this file, right before the final tally, so ordering/printing stays
// identical to every other ledger file in this series.
function recordAsync(code, description, asyncFn) {
  const entry = { code, description, pass: false, errors: 0, detail: null, _pending: asyncFn() };
  ledger.push(entry);
}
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
function withForcedHit(sb, fn) {
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => true;");
  try { return fn(); } finally { sb.G("attackConnects = __savedAttackConnects;"); }
}
function withForcedChance(sb, chance, fn) {
  sb.G(`__savedRandom = Math.random; Math.random = () => ${chance};`);
  try { return fn(); } finally { sb.G("Math.random = __savedRandom;"); }
}
// learnNode (engine/abilitytrees.js) is the only thing that pushes a
// node's id onto state.passives in real play; this helper mirrors that
// one side effect directly, same convention every other class-tree
// ledger file in this series uses.
function learn(s, nodeId, rank) {
  s.learnedNodes[nodeId] = rank;
  if (!Array.isArray(s.passives)) s.passives = [];
  if (!s.passives.includes(nodeId)) s.passives.push(nodeId);
}

// ---- Tier gates (structural, same shape M8's own audit checks) ----
record("WILDCASTING-TOTAL-POINTS-MATCH-DOC-18-01", "Wildcasting's 8 nodes sum to 18 points to master, exactly matching the doc", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").bruise.find((t) => t.id === "wildcasting");
  const total = tree.nodes.reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: total === 18, total, nodeCount: tree.nodes.length };
});
record("WILDCASTING-EVERY-TIER-GATE-IS-REACHABLE-BY-REAL-SPENDING-01", "each tier gate (3/8/14) is reachable by real points spent in strictly lower tiers", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").bruise.find((t) => t.id === "wildcasting");
  const gates = { 2: 3, 3: 8, 4: 14 };
  const below = (tier) => tree.nodes.filter((n) => n.tier < tier).reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: below(2) >= gates[2] && below(3) >= gates[3] && below(4) >= gates[4], tier2: below(2), tier3: below(3), tier4: below(4) };
});

// ---- Raw Bolt (active) ----
record("RAW-BOLT-DEALS-MAGIC-SCALING-DAMAGE-BY-RANK-01", "rank 3 (140% Magic) deals more direct damage than rank 1 (120% Magic)", () => {
  const sb = buildSandbox(true);
  const s1 = freshBruiseInCombat(sb, "fire", 20);
  learn(s1, "raw_bolt", 1);
  const before1 = sb.G("activeEnemySlot")(s1.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s1, "raw_bolt"));
  const dmg1 = before1 - sb.G("activeEnemySlot")(s1.combat).hp;

  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2, "fire", 20);
  learn(s2, "raw_bolt", 3);
  const before2 = sb2.G("activeEnemySlot")(s2.combat).hp;
  withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "raw_bolt"));
  const dmg2 = before2 - sb2.G("activeEnemySlot")(s2.combat).hp;
  return { pass: dmg1 > 0 && dmg2 > dmg1, dmg1, dmg2 };
});
record("RAW-BOLT-ALWAYS-APPLIES-THE-ACTIVE-ELEMENTS-RIDER-01", "appliesRiderChance: 1 means the active element's own rider lands every cast -- here Fire's Burning", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "raw_bolt", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "raw_bolt"));
  const enemy = sb.G("activeEnemySlot")(s.combat);
  return { pass: !!(enemy.statuses && enemy.statuses.burning), statuses: enemy.statuses };
});
record("RAW-BOLT-ADDS-1-STRAIN-PER-CAST-01", "casting Raw Bolt raises combat.player.wildcastingStrain by exactly 1", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "raw_bolt", 1);
  const before = s.combat.player.wildcastingStrain || 0;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "raw_bolt"));
  return { pass: s.combat.player.wildcastingStrain === before + 1, before, after: s.combat.player.wildcastingStrain };
});

// ---- Untamed (passive) ----
record("UNTAMED-BOOSTS-SPELL-DAMAGE-BY-CURRENT-STRAIN-01", "casting at 3 existing Strain deals more damage than at 0 Strain, with Untamed learned", () => {
  const sb = buildSandbox(true);
  const s1 = freshBruiseInCombat(sb, "fire", 20);
  learn(s1, "raw_bolt", 1);
  learn(s1, "untamed", 3);
  const before1 = sb.G("activeEnemySlot")(s1.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s1, "raw_bolt"));
  const dmg1 = before1 - sb.G("activeEnemySlot")(s1.combat).hp;

  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2, "fire", 20);
  learn(s2, "raw_bolt", 1);
  learn(s2, "untamed", 3);
  s2.combat.player.wildcastingStrain = 3;
  s2.combat.player.wildcastingStrainLastRound = s2.combat.player.actionCounter;
  const before2 = sb2.G("activeEnemySlot")(s2.combat).hp;
  withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "raw_bolt"));
  const dmg2 = before2 - sb2.G("activeEnemySlot")(s2.combat).hp;
  return { pass: dmg2 > dmg1, dmg1, dmg2 };
});
record("UNTAMED-DOES-NOTHING-UNLEARNED-01", "with Untamed at rank 0, existing Strain has no effect on spell damage", () => {
  // Forces the ±2 variance roll to the same drawn value on both sides
  // (0.5 chance, same as every other chance-gated roll elsewhere in
  // this file) so the only remaining variable is Untamed's own
  // Strain-scaling read.
  const sb = buildSandbox(true);
  const s1 = freshBruiseInCombat(sb, "fire", 20);
  learn(s1, "raw_bolt", 1);
  const before1 = sb.G("activeEnemySlot")(s1.combat).hp;
  withForcedHit(sb, () => withForcedChance(sb, 0.5, () => sb.G("useTreeAbility")(s1, "raw_bolt")));
  const dmg1 = before1 - sb.G("activeEnemySlot")(s1.combat).hp;

  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2, "fire", 20);
  learn(s2, "raw_bolt", 1);
  s2.combat.player.wildcastingStrain = 4;
  s2.combat.player.wildcastingStrainLastRound = s2.combat.player.actionCounter;
  const before2 = sb2.G("activeEnemySlot")(s2.combat).hp;
  withForcedHit(sb2, () => withForcedChance(sb2, 0.5, () => sb2.G("useTreeAbility")(s2, "raw_bolt")));
  const dmg2 = before2 - sb2.G("activeEnemySlot")(s2.combat).hp;
  return { pass: dmg1 === dmg2, dmg1, dmg2 };
});
// Bug fix (2 Jan 2027), Bug 83: gainWildcastingStrain's own stamp ran
// BEFORE beginTurn's actionCounter increment (same action, just earlier
// in useTreeAbility's pre-cast block) -- so Untamed's own damage
// modifier, reading currentWildcastingStrain during THIS SAME cast's
// damage resolution (which happens after beginTurn runs), saw the
// just-gained Strain as exactly 1 round old and decayed it straight
// back to 0 before ever applying the bonus. Starting from 0 existing
// Strain isolates this -- the ONLY Strain in play for this cast is the
// 1 point Raw Bolt's own cast just added.
record("UNTAMED-SEES-THIS-SAME-CASTS-OWN-FRESH-STRAIN-GAIN-NOT-DECAYED-BACK-TO-ZERO-01", "casting Raw Bolt from 0 existing Strain with Untamed learned still deals more damage than the same cast with Untamed unlearned -- the 1 Strain this very cast adds must count for its own damage roll", () => {
  const sb = buildSandbox(true);
  const s1 = freshBruiseInCombat(sb, "fire", 20);
  learn(s1, "raw_bolt", 1);
  learn(s1, "untamed", 3);
  const before1 = sb.G("activeEnemySlot")(s1.combat).hp;
  withForcedHit(sb, () => withForcedChance(sb, 0.5, () => sb.G("useTreeAbility")(s1, "raw_bolt")));
  const dmg1 = before1 - sb.G("activeEnemySlot")(s1.combat).hp;

  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2, "fire", 20);
  learn(s2, "raw_bolt", 1);
  const before2 = sb2.G("activeEnemySlot")(s2.combat).hp;
  withForcedHit(sb2, () => withForcedChance(sb2, 0.5, () => sb2.G("useTreeAbility")(s2, "raw_bolt")));
  const dmg2 = before2 - sb2.G("activeEnemySlot")(s2.combat).hp;
  return { pass: dmg1 > dmg2, dmg1, dmg2 };
});

// ---- Wild Surge (active) ----
record("WILD-SURGE-HITS-EVERY-ENEMY-IN-THE-TARGETS-ROW-NOT-OTHER-ROWS-01", "a 2nd same-row enemy takes damage, a 3rd different-row enemy does not", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "wild_surge", 1);
  const target = sb.G("activeEnemySlot")(s.combat);
  target.position = "front";
  const sameRow = addEnemy(sb, s, "back");
  const otherRow = addEnemy(sb, s, "front");
  // addEnemy's own BESTIARY template already matches the primary
  // target's position field shape -- pin sameRow/otherRow explicitly
  // so the row match is unambiguous regardless of default position.
  sameRow.position = target.position;
  otherRow.position = target.position === "front" ? "back" : "front";
  const beforeSame = sameRow.hp, beforeOther = otherRow.hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "wild_surge"));
  return { pass: sameRow.hp < beforeSame && otherRow.hp === beforeOther, sameRowDmg: beforeSame - sameRow.hp, otherRowDmg: beforeOther - otherRow.hp };
});
record("WILD-SURGE-ADDS-2-STRAIN-PER-CAST-01", "casting Wild Surge raises Strain by exactly 2, not the default 1", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "wild_surge", 1);
  const before = s.combat.player.wildcastingStrain || 0;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "wild_surge"));
  return { pass: s.combat.player.wildcastingStrain === before + 2, before, after: s.combat.player.wildcastingStrain };
});

// ---- Hard Lessons (passive) ----
record("HARD-LESSONS-REDUCES-INCOMING-DAMAGE-WHILE-EXHAUSTED-BY-RANK-01", "rank 2 (30% less) mitigates more than rank 1 (15% less) while mustSkipNextAction is true", () => {
  const sb = buildSandbox(true);
  const s1 = freshBruiseInCombat(sb, "fire", 20);
  learn(s1, "hard_lessons", 1);
  s1.combat.player.mustSkipNextAction = true;
  const hpBefore1 = s1.health;
  sb.G("mitigateAndApplyHitOnPlayer")(s1, 100, "physical");
  const taken1 = hpBefore1 - s1.health;

  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2, "fire", 20);
  learn(s2, "hard_lessons", 2);
  s2.combat.player.mustSkipNextAction = true;
  const hpBefore2 = s2.health;
  sb2.G("mitigateAndApplyHitOnPlayer")(s2, 100, "physical");
  const taken2 = hpBefore2 - s2.health;
  return { pass: taken1 < 100 && taken2 < taken1, taken1, taken2 };
});
// Bug fix (2 Jan 2027), Bug 84: parser.js's own mustSkipNextAction
// intercept (handleInput) used to clear the flag BEFORE calling
// resolveSkippedPlayerAction, which immediately runs beginTurn -- the
// very round the player is actually unable to act and Hard Lessons'
// mitigation is supposed to cover. Drives the REAL async handleInput
// dispatch (recordAsync, above) rather than calling an engine function
// directly, since the fix lives in handleInput's own call ordering. A
// self-inflicted DoT tick (tickPlayerStatuses, ticked inside that same
// beginTurn call) is a deterministic, toHit:"none" hit through the
// exact same calculateDamage.incoming pipeline Hard Lessons hooks, so
// this needs no forced hit-roll or RNG pinning.
recordAsync("HARD-LESSONS-STILL-APPLIES-DURING-THE-SKIPPED-ROUNDS-OWN-RESOLUTION-01", "handleInput's real Exhaustion dispatch still lets Hard Lessons mitigate that same round's own self-DoT tick -- rank 2 (30% less) takes less damage than rank 0 on the same skipped round", async () => {
  const sb = buildSandbox(true);
  const s1 = freshBruiseInCombat(sb, "fire", 20);
  s1.combat.player.mustSkipNextAction = true;
  s1.combat.player.playerStatuses.burning = { name: "Burning", debuff: {}, dot: { pctMaxHp: 0.10 }, turnsLeft: 2, stacks: 1 };
  const hpBefore1 = s1.health;
  await sb.G("handleInput")("attack", s1);
  const takenUnlearned = hpBefore1 - s1.health;

  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2, "fire", 20);
  learn(s2, "hard_lessons", 2);
  s2.combat.player.mustSkipNextAction = true;
  s2.combat.player.playerStatuses.burning = { name: "Burning", debuff: {}, dot: { pctMaxHp: 0.10 }, turnsLeft: 2, stacks: 1 };
  const hpBefore2 = s2.health;
  await sb2.G("handleInput")("attack", s2);
  const takenLearned = hpBefore2 - s2.health;
  return { pass: takenLearned > 0 && takenLearned < takenUnlearned, takenLearned, takenUnlearned };
});
record("HARD-LESSONS-DOES-NOTHING-WHILE-NOT-EXHAUSTED-01", "with mustSkipNextAction false, Hard Lessons has no effect", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "hard_lessons", 2);
  s.combat.player.mustSkipNextAction = false;
  const hpBefore = s.health;
  sb.G("mitigateAndApplyHitOnPlayer")(s, 100, "physical");
  const taken = hpBefore - s.health;
  return { pass: taken === 100, taken };
});

// ---- Overflow (active) ----
record("OVERFLOW-SPENDS-ALL-STRAIN-WITHOUT-EXHAUSTING-01", "casting at 4 Strain (one below the default cap) zeroes Strain and never sets mustSkipNextAction", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "overflow", 1);
  s.combat.player.wildcastingStrain = 4;
  s.combat.player.wildcastingStrainLastRound = s.combat.player.actionCounter;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "overflow"));
  return { pass: s.combat.player.wildcastingStrain === 0 && s.combat.player.mustSkipNextAction === false, strain: s.combat.player.wildcastingStrain, exhausted: s.combat.player.mustSkipNextAction };
});
record("OVERFLOW-DAMAGE-SCALES-WITH-STRAIN-SPENT-AND-RANK-01", "more Strain spent, and a higher rank's own per-point bonus, both deal more damage", () => {
  const sb = buildSandbox(true);
  const s1 = freshBruiseInCombat(sb, "fire", 20);
  learn(s1, "overflow", 1);
  s1.combat.player.wildcastingStrain = 1;
  s1.combat.player.wildcastingStrainLastRound = s1.combat.player.actionCounter;
  const before1 = sb.G("activeEnemySlot")(s1.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s1, "overflow"));
  const dmg1 = before1 - sb.G("activeEnemySlot")(s1.combat).hp;

  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2, "fire", 20);
  learn(s2, "overflow", 2);
  s2.combat.player.wildcastingStrain = 4;
  s2.combat.player.wildcastingStrainLastRound = s2.combat.player.actionCounter;
  const before2 = sb2.G("activeEnemySlot")(s2.combat).hp;
  withForcedHit(sb2, () => sb2.G("useTreeAbility")(s2, "overflow"));
  const dmg2 = before2 - sb2.G("activeEnemySlot")(s2.combat).hp;
  return { pass: dmg1 > 0 && dmg2 > dmg1, dmg1, dmg2 };
});

// ---- Ragged Conduit (passive) ----
record("RAGGED-CONDUIT-RAISES-THE-EXHAUSTION-CAP-BY-RANK-01", "rank 1 raises the cap to 6, rank 2 to 7 -- 5 Strain (which exhausts unlearned) no longer does", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "ragged_conduit", 1);
  s.combat.player.wildcastingStrain = 4;
  s.combat.player.wildcastingStrainLastRound = s.combat.player.actionCounter;
  const gain = sb.G("gainWildcastingStrain")(s, 1); // -> 5, cap 6: must not exhaust

  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2, "fire", 20);
  learn(s2, "ragged_conduit", 2);
  s2.combat.player.wildcastingStrain = 5;
  s2.combat.player.wildcastingStrainLastRound = s2.combat.player.actionCounter;
  const gain2 = sb2.G("gainWildcastingStrain")(s2, 1); // -> 6, cap 7: must not exhaust
  return { pass: !gain.exhausted && s.combat.player.wildcastingStrain === 5 && !gain2.exhausted && s2.combat.player.wildcastingStrain === 6, rank1Strain: s.combat.player.wildcastingStrain, rank2Strain: s2.combat.player.wildcastingStrain };
});
record("WITHOUT-RAGGED-CONDUIT-5-STRAIN-STILL-EXHAUSTS-01", "unlearned, the cap stays 5 -- reaching it resets Strain and sets mustSkipNextAction", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  s.combat.player.wildcastingStrain = 4;
  s.combat.player.wildcastingStrainLastRound = s.combat.player.actionCounter;
  const gain = sb.G("gainWildcastingStrain")(s, 1);
  return { pass: gain.exhausted && s.combat.player.wildcastingStrain === 0 && s.combat.player.mustSkipNextAction === true, strain: s.combat.player.wildcastingStrain, exhausted: s.combat.player.mustSkipNextAction };
});

// ---- Scattershot (active) ----
record("SCATTERSHOT-BOLT-COUNT-SCALES-FROM-BOLTCOUNTRANGE-01", "forcing the random draw low (3 bolts) vs. high (5 bolts) changes total damage dealt -- random bolts land WITH replacement (the doc's own 'random enemies' read literally, same convention Elemental Barrage's own header already established), so this checks total hits landed, not distinct targets", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "scattershot", 1);
  const extra1 = addEnemy(sb, s, "front");
  const extra2 = addEnemy(sb, s, "back");
  const all = [sb.G("activeEnemySlot")(s.combat), extra1, extra2];
  const before = all.map((e) => e.hp);
  withForcedHit(sb, () => withForcedChance(sb, 0, () => sb.G("useTreeAbility")(s, "scattershot")));
  const totalLow = before.reduce((sum, hp, i) => sum + (hp - all[i].hp), 0);

  const sb2 = buildSandbox(true);
  const s2 = freshBruiseInCombat(sb2, "fire", 20);
  learn(s2, "scattershot", 1);
  const extra1b = addEnemy(sb2, s2, "front");
  const extra2b = addEnemy(sb2, s2, "back");
  const all2 = [sb2.G("activeEnemySlot")(s2.combat), extra1b, extra2b];
  const before2 = all2.map((e) => e.hp);
  withForcedHit(sb2, () => withForcedChance(sb2, 0.99, () => sb2.G("useTreeAbility")(s2, "scattershot")));
  const totalHigh = before2.reduce((sum, hp, i) => sum + (hp - all2[i].hp), 0);
  return { pass: totalHigh > totalLow, totalLow, totalHigh };
});
record("SCATTERSHOT-ADDS-1-STRAIN-PER-CAST-01", "casting Scattershot raises Strain by the default 1", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "scattershot", 1);
  const before = s.combat.player.wildcastingStrain || 0;
  withForcedHit(sb, () => withForcedChance(sb, 0.9, () => sb.G("useTreeAbility")(s, "scattershot")));
  return { pass: s.combat.player.wildcastingStrain === before + 1, before, after: s.combat.player.wildcastingStrain };
});

// ---- Unbound (capstone) ----
record("UNBOUND-REMOVES-THE-CAP-FOR-ITS-WINDOW-01", "while unboundTurnsLeft > 0, gaining past 5 Strain doesn't exhaust", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "unbound", 1);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "unbound"));
  s.combat.player.wildcastingStrain = 5;
  s.combat.player.wildcastingStrainLastRound = s.combat.player.actionCounter;
  const gain = sb.G("gainWildcastingStrain")(s, 3);
  return { pass: s.combat.player.unboundTurnsLeft === 2 && !gain.exhausted && s.combat.player.wildcastingStrain === 8, turnsLeft: s.combat.player.unboundTurnsLeft, strain: s.combat.player.wildcastingStrain };
});
record("UNBOUND-RANK-2-LASTS-3-ROUNDS-NOT-2-01", "turnsByRank: [2, 3] -- rank 2 grants 3 rounds", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "unbound", 2);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "unbound"));
  return { pass: s.combat.player.unboundTurnsLeft === 3, turnsLeft: s.combat.player.unboundTurnsLeft };
});
record("UNBOUND-EXPIRY-FORCES-EXHAUSTION-AND-RESETS-STRAIN-01", "when the window naturally ends (beginTurn's own decrement), mustSkipNextAction is set and Strain resets", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  s.combat.player.unboundTurnsLeft = 1;
  s.combat.player.wildcastingStrain = 9;
  sb.G("beginTurn")(s);
  return { pass: s.combat.player.unboundTurnsLeft === 0 && s.combat.player.mustSkipNextAction === true && s.combat.player.wildcastingStrain === 0, turnsLeft: s.combat.player.unboundTurnsLeft, exhausted: s.combat.player.mustSkipNextAction, strain: s.combat.player.wildcastingStrain };
});

// ---- Strain decay ----
record("STRAIN-DECAYS-BY-1-PER-ROUND-WITHOUT-A-WILDCASTING-CAST-01", "currentWildcastingStrain lazily decays by 1 per elapsed actionCounter round", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  s.combat.player.wildcastingStrain = 3;
  s.combat.player.wildcastingStrainLastRound = s.combat.player.actionCounter;
  // Basic attack: not a Wildcasting spell, so it never calls
  // gainWildcastingStrain -- actionCounter still advances via its own
  // beginTurn call, so the next read owes exactly 1 round of decay.
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  const strain = sb.G("currentWildcastingStrain")(s);
  return { pass: strain === 2, strain };
});
record("STRAIN-DOES-NOT-DECAY-ON-A-ROUND-THAT-ADDS-IT-01", "casting a Wildcasting spell the same round it would've decayed nets a gain, not a wash", () => {
  const sb = buildSandbox(true);
  const s = freshBruiseInCombat(sb, "fire", 20);
  learn(s, "raw_bolt", 1);
  s.combat.player.wildcastingStrain = 3;
  s.combat.player.wildcastingStrainLastRound = s.combat.player.actionCounter;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "raw_bolt"));
  return { pass: s.combat.player.wildcastingStrain === 4, strain: s.combat.player.wildcastingStrain };
});

// Bug fix (2 Jan 2027), Bug 84: resolve every recordAsync entry's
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
