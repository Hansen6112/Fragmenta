// Scout's Hunt Master (24 Dec, advanced): "turns the whole fight into a
// hunt." Covers the advanced-tree unlock (baseTrees: Marksman OR
// Lancer), the custom tierGates (2/5/7, lower than Berserker/
// Juggernaut's 3/7/8, since Hunt Master's Root only totals 2 points and
// each of its own forks must independently reach every gate on its own
// nodes alone, the same promise Juggernaut's Ironclad/Colossus make),
// crossTreePrereq gating
// Trapper on real points in Marksman specifically and Pack Leader on
// Lancer specifically, and all 10 nodes: Hunter's Mark, Pack Instinct,
// Snare Shot, Kill Zone, Relentless Tracking, Apex Hunter,
// Pre-Planned Strike, Alpha's Resolve, Seize the Opening, Run Them
// Down.
//
// New generic engine primitives this tree needed, each exercised here:
//  - combat.player.huntersMarkTargetIndex -- an INDEX into combat.enemies
//    (not a creature reference), the Marked target's identity surviving
//    the player's own target-switching.
//  - rollToHitPlayerActor's/critMultiplier's own guaranteed-hit/
//    guaranteed-crit bypass (Run Them Down) -- hitChance itself is
//    hard-clamped to [0.10, 0.90] (no existing stat stacking can ever
//    guarantee a hit), so this needed a real override check, not a big
//    accuracy bonus.
//  - rollPlayerDamageCoreForPipeline's own current-hp floor-save (Apex
//    Predator, pipeline.js) -- a floor on the RESULTING health value,
//    not a damage-value ceiling the way every existing calculateDamage.cap
//    member (Immovable/Unyielding Wall/Perfect Fleshcraft) is, since it
//    needs the target's live hp, not just maxHp.
//  - relentless_tracking_r1/_r2 (js/data/enemyabilities.js) -- a
//    stacking enemy Defense debuff whose per-stack magnitude differs
//    by the player's own rank, needing two status ids since
//    enemyStatusPctStatTotal multiplies one static value by stacks.
//  - packInstinctBonusPct (combat.player) -- Seize the Opening's own
//    permanent-for-the-fight extension, read directly by Pack
//    Instinct's own modifier rather than a second competing entry.
//  - Pre-Planned Strike's damage-redirect reading (not the free-action
//    primitive) -- see this tree's own doc-ambiguity comment,
//    js/data/abilitytrees.js, for why.
//  - Alpha's Resolve writes directly into the existing shared
//    playerBuffs.defPctBuff key (Brace for Impact/Tonics' Fortify's own
//    reader) from a NEW applyAndReact.onHitTaken (ally side) reaction.
//
// Renamed by Tyler, 24 Dec (the standing naming-collision rule's other
// resolution path -- rename rather than exempt): this tree's own
// "Apex Predator", "Coordinated Strike", and "Press the Advantage"
// each collided by name with a pre-existing enemy ability of the same
// name (js/data/enemyabilities.js, unchanged) -- now "Apex Hunter",
// "Pre-Planned Strike", and "Seize the Opening" respectively. ids
// (apex_predator/coordinated_strike/press_the_advantage) are untouched,
// only the display `name` field moved, so every id-keyed reference
// below (learn/useTreeAbility/runHookEntry calls) needed no change.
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

function freshScoutInCombat(sb, L) {
  const s = sb.makePlayer("scout", L || 20);
  s.recomputeStats(false);
  sb.G("startCombat")(s, "stoneback_beetle", L || 20);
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
function withFixedRandom(sb, value, fn) {
  sb.G(`__savedRandom = Math.random; Math.random = () => ${value};`);
  try { return fn(); } finally { sb.G("Math.random = __savedRandom;"); }
}
function spendPointsInTree(sb, s, treeId, amount) {
  const tree = sb.G("getTreeById")("scout", treeId);
  let spent = 0;
  for (const node of tree.nodes) {
    if (spent >= amount) break;
    const give = Math.min(node.maxRank || 1, amount - spent);
    s.learnedNodes[node.id] = give;
    spent += give;
  }
  return spent;
}
function unlockHuntMaster(sb, s, baseTree, basePoints) {
  sb.G("setAdvancedStoryFlag")(s, "hunt_master_awakening");
  spendPointsInTree(sb, s, baseTree, basePoints);
}

// ---- Tier gates / tree-level unlock ----
record("HUNT-MASTER-LOCKED-WITHOUT-STORY-FLAG-EVEN-WITH-BASE-POINTS-01", "isAdvancedTreeUnlocked stays false without the story flag, regardless of base-tree points", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("scout", 25);
  spendPointsInTree(sb, s, "marksman", 8);
  const tree = sb.G("CLASS_TREES").scout.find((t) => t.id === "hunt_master");
  return { pass: sb.G("isAdvancedTreeUnlocked")(s, "scout", tree) === false };
});
record("HUNT-MASTER-UNLOCKS-VIA-EITHER-MARKSMAN-OR-LANCER-01", "8 points in Marksman OR Lancer (plus the story flag) both satisfy tree.unlock.baseTrees", () => {
  const sb = buildSandbox(true);
  const s1 = sb.makePlayer("scout", 25);
  unlockHuntMaster(sb, s1, "marksman", 8);
  const tree = sb.G("CLASS_TREES").scout.find((t) => t.id === "hunt_master");
  const viaMarksman = sb.G("isAdvancedTreeUnlocked")(s1, "scout", tree);

  const sb2 = buildSandbox(true);
  const s2 = sb2.makePlayer("scout", 25);
  unlockHuntMaster(sb2, s2, "lancer", 8);
  const viaLancer = sb2.G("isAdvancedTreeUnlocked")(s2, "scout", tree);
  return { pass: viaMarksman === true && viaLancer === true, viaMarksman, viaLancer };
});
record("HUNT-MASTER-TIER-GATES-REACHABLE-BY-REAL-SPENDING-01", "tier 2/3/4 (2/5/7) are all reachable using only the Trapper fork's own nodes, with no Pack Leader points at all", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("scout", 25);
  s.abilityPoints = 20;
  unlockHuntMaster(sb, s, "marksman", 8);
  sb.G("learnNode")(s, "scout", "hunt_master", "hunters_mark"); // 1 spent
  const tier2BeforeEnough = sb.G("treeTiersOpen")(s, "scout", "hunt_master").includes(2);
  sb.G("learnNode")(s, "scout", "hunt_master", "pack_instinct"); // 2 spent -- clears tier 2
  const tier2Open = sb.G("treeTiersOpen")(s, "scout", "hunt_master").includes(2);
  sb.G("learnNode")(s, "scout", "hunt_master", "snare_shot"); // 3 spent
  const r3 = sb.G("learnNode")(s, "scout", "hunt_master", "relentless_tracking"); // 5 needed -- expect fail at 3
  sb.G("learnNode")(s, "scout", "hunt_master", "kill_zone");
  sb.G("learnNode")(s, "scout", "hunt_master", "kill_zone"); // 5 spent -- clears tier 3
  const tier3Open = sb.G("treeTiersOpen")(s, "scout", "hunt_master").includes(3);
  sb.G("learnNode")(s, "scout", "hunt_master", "relentless_tracking");
  sb.G("learnNode")(s, "scout", "hunt_master", "relentless_tracking"); // 7 spent -- clears tier 4
  const tier4Open = sb.G("treeTiersOpen")(s, "scout", "hunt_master").includes(4);
  return {
    pass: !tier2BeforeEnough && tier2Open && r3.ok === false && tier3Open && tier4Open,
    tier2BeforeEnough, tier2Open, r3, tier3Open, tier4Open,
  };
});
record("HUNT-MASTER-TRAPPER-NEEDS-MARKSMAN-SPECIFICALLY-01", "crossTreePrereq refuses Snare Shot via Lancer points even though the tree itself unlocked through Lancer", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("scout", 25);
  s.abilityPoints = 20;
  unlockHuntMaster(sb, s, "lancer", 8); // unlocks the whole tree, but gives 0 points in Marksman
  sb.G("learnNode")(s, "scout", "hunt_master", "hunters_mark");
  sb.G("learnNode")(s, "scout", "hunt_master", "pack_instinct");
  const beforeMarksman = sb.G("learnNode")(s, "scout", "hunt_master", "snare_shot");
  spendPointsInTree(sb, s, "marksman", 8);
  const afterMarksman = sb.G("learnNode")(s, "scout", "hunt_master", "snare_shot");
  return { pass: beforeMarksman.ok === false && afterMarksman.ok === true, beforeMarksman, afterMarksman };
});
record("HUNT-MASTER-PACK-LEADER-NEEDS-LANCER-SPECIFICALLY-01", "crossTreePrereq refuses Pre-Planned Strike via Marksman points even though the tree itself unlocked through Marksman", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("scout", 25);
  s.abilityPoints = 20;
  unlockHuntMaster(sb, s, "marksman", 8);
  sb.G("learnNode")(s, "scout", "hunt_master", "hunters_mark");
  sb.G("learnNode")(s, "scout", "hunt_master", "pack_instinct");
  const beforeLancer = sb.G("learnNode")(s, "scout", "hunt_master", "coordinated_strike");
  spendPointsInTree(sb, s, "lancer", 8);
  const afterLancer = sb.G("learnNode")(s, "scout", "hunt_master", "coordinated_strike");
  return { pass: beforeLancer.ok === false && afterLancer.ok === true, beforeLancer, afterLancer };
});

// ---- Hunter's Mark ----
record("HUNTERS-MARK-SETS-THE-TARGET-INDEX-TO-THE-CURRENT-ACTIVE-ENEMY-01", "casting stores combat.activeIndex into huntersMarkTargetIndex", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "hunters_mark", 1);
  sb.G("useTreeAbility")(s, "hunters_mark");
  return { pass: s.combat.player.huntersMarkTargetIndex === s.combat.activeIndex, idx: s.combat.player.huntersMarkTargetIndex, active: s.combat.activeIndex };
});
record("HUNTERS-MARK-ACC-AND-CRIT-BONUS-ONLY-APPLY-TO-THE-MARKED-ENEMY-01", "rollToHit.attacker (+10) and stat.critChance (+0.10) both read 0 once the active index no longer matches the marked index", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "hunters_mark", 1);
  sb.G("useTreeAbility")(s, "hunters_mark");
  const accMarked = sb.G("sumNumeric")(sb.G("runHook")("rollToHit.attacker", s, "player", { state: s, holder: s, role: "player" }));
  s.combat.player.huntersMarkTargetIndex = 99; // no longer matches activeIndex (0)
  const accUnmarked = sb.G("sumNumeric")(sb.G("runHook")("rollToHit.attacker", s, "player", { state: s, holder: s, role: "player" }));
  const critUnmarked = sb.G("sumNumeric")(sb.G("runHook")("stat.critChance", s, "player", { state: s, holder: s, role: "player" }));
  s.combat.player.huntersMarkTargetIndex = s.combat.activeIndex;
  const critMarked = sb.G("sumNumeric")(sb.G("runHook")("stat.critChance", s, "player", { state: s, holder: s, role: "player" }));
  return { pass: accMarked >= 10 && accUnmarked === 0 && critMarked >= 0.10 && critUnmarked === 0, accMarked, accUnmarked, critMarked, critUnmarked };
});

// ---- Pack Instinct ----
// Bug fix (2 Jan 2027), Bug 42: this test used to assert value() === 1.10
// -- the FULL ratio -- but calculateOutgoingMultiplier's own dispatch
// (modifiers.js) adds the 1 itself for a "conditional" bucket entry
// (`factor = 1 + v`), the same convention set:Drake Hunter:6/
// set:Bonecaller:6 already follow by subtracting 1 off their own
// multiplier function before returning. value() must return the bare
// 0.10 delta; asserting 1.10 here was itself pinning the doubling bug
// (1 + 1.10 = 2.10) rather than catching it.
record("PACK-INSTINCT-ADDS-10-PCT-ATTACK-ONLY-WHILE-AN-ALLY-IS-ALIVE-01", "the registered entry's own when() gates on a living ally, and its value() reads the bare 0.10 delta (plus any Seize the Opening extension) -- calculateOutgoingMultiplier's own dispatch adds the 1", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "pack_instinct", 1);
  const entry = sb.G("MODIFIERS")["tree:scout:pack_instinct"];
  const ctx = { state: s, holder: s, role: "player" };
  s.party = [{ name: "Ally", alive: true, health: 10, maxHealth: 10 }];
  const withAlly = entry.when(ctx) ? entry.value(ctx) : 1;
  s.party = [];
  const soloGated = entry.when(ctx);
  return { pass: withAlly === 0.10 && soloGated === false, withAlly, soloGated };
});
// Bug fix (2 Jan 2027), Bug 42: end-to-end proof, through the real
// dispatcher (calculateOutgoingMultiplier), not a direct read of
// entry.value() -- confirms the ACTUAL applied multiplier on a real
// basic attack is 1.10 (the intended +10%), not 2.10 (what "return the
// full ratio" produced once the dispatcher's own `1 +` landed on it).
record("PACK-INSTINCT-REAL-DAMAGE-MULTIPLIER-IS-1-10-NOT-2-10-01", "a forced-hit basic attack with Pack Instinct learned and a living ally deals exactly 10% more than the same attack without it, at a fixed random roll so crit/variance can't mask the ratio", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  s.atk = 1000;
  s.recruitAlly("kessa");
  const creature = sb.G("activeEnemySlot")(s.combat).creatureObj;
  const without = withFixedRandom(sb, 0.5, () => withForcedHit(sb, () => sb.G("rollPlayerDamage")(s, creature, null)));
  learn(s, "pack_instinct", 1);
  const withNode = withFixedRandom(sb, 0.5, () => withForcedHit(sb, () => sb.G("rollPlayerDamage")(s, creature, null)));
  const ratio = withNode / without;
  return { pass: Math.abs(ratio - 1.10) < 0.02, without, withNode, ratio };
});

// ---- Snare Shot ----
record("SNARE-SHOT-ROOTS-THE-TARGET-AND-DEALS-DAMAGE-01", "a successful cast inflicts the generic 'rooted' status for 2 rounds and reduces enemy hp", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  unlockHuntMaster(sb, s, "marksman", 8);
  learn(s, "hunters_mark", 1);
  learn(s, "pack_instinct", 1);
  learn(s, "snare_shot", 1);
  const before = sb.G("activeEnemySlot")(s.combat).hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "snare_shot"));
  const slot = sb.G("activeEnemySlot")(s.combat);
  return { pass: sb.G("enemyHasStatus")(slot, "rooted") === true && slot.hp < before, hasRooted: sb.G("enemyHasStatus")(slot, "rooted"), dealt: before - slot.hp };
});

// ---- Kill Zone ----
// Bug fix (2 Jan 2027), Bug 42: this test used to assert value() === 1.25
// -- the FULL ratio -- but calculateOutgoingMultiplier's own dispatch
// (modifiers.js) adds the 1 itself for a "conditional" bucket entry.
// value() must return the bare 0.25 delta; asserting 1.25 here was
// itself pinning the doubling bug (1 + 1.25 = 2.25).
record("KILL-ZONE-ADDS-15-OR-25-PCT-DAMAGE-VS-ROOTED-STAGGERED-OR-SLOWED-01", "the node-embedded modifier's value() reads the bare 0.25 delta at rank 2 only once the active enemy carries one of the three statuses -- calculateOutgoingMultiplier's own dispatch adds the 1", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "kill_zone", 2);
  const entry = sb.G("MODIFIERS")["tree:scout:hunt_master:kill_zone:0"];
  const ctx = { state: s, holder: s, role: "player" };
  const before = entry.when(ctx);
  const slot = sb.G("activeEnemySlot")(s.combat);
  sb.G("applyEnemyStatus")(slot, "slowed", { turns: 2, appliedBy: "player" });
  const after = entry.when(ctx);
  const value = entry.value(ctx);
  return { pass: before === false && after === true && value === 0.25, before, after, value };
});
// Bug fix (2 Jan 2027), Bug 42: end-to-end proof through the real
// dispatcher, same reasoning as Pack Instinct's own sibling test above.
record("KILL-ZONE-REAL-DAMAGE-MULTIPLIER-IS-1-25-NOT-2-25-01", "a forced-hit basic attack against a Slowed enemy, with Kill Zone rank 2 learned, deals exactly 25% more than the same attack without it", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  s.atk = 1000;
  const slot = sb.G("activeEnemySlot")(s.combat);
  sb.G("applyEnemyStatus")(slot, "slowed", { turns: 5, appliedBy: "player" });
  const creature = slot.creatureObj;
  const without = withFixedRandom(sb, 0.5, () => withForcedHit(sb, () => sb.G("rollPlayerDamage")(s, creature, null)));
  learn(s, "kill_zone", 2);
  const withNode = withFixedRandom(sb, 0.5, () => withForcedHit(sb, () => sb.G("rollPlayerDamage")(s, creature, null)));
  const ratio = withNode / without;
  return { pass: Math.abs(ratio - 1.25) < 0.02, without, withNode, ratio };
});

// Bug fix (2 Jan 2027), Bug 41: Pack Instinct's own `when`
// (aliveAllies(ctx.state)...) and Kill Zone's own `when`
// (ctx.state.combat...) are both re-evaluated by EVERY player-role call
// of calculateLateOutgoingMultiplier, not just the group each belongs
// to -- modifiersForHook's own `when` pass runs before the late-group
// filter narrows anything. Every one of those call sites (a basic
// attack's own openingReach check in pipeline.js; Riposte/Countercut/
// Set the Spear in actions.js) built its ctx with `holder` but no
// `state`, so simply having either node learned turned any qualifying
// hit into a crash. These go through the REAL dispatch (usePlayerAction/
// resolveRiposteCounterPlayer/resolveCountercutCounterPlayer/
// resolveSetTheSpearCounter), not a direct call to either registry
// entry, so they exercise the actual ctx these functions build --
// record()'s own try/catch turns a crash into a failing `errors>0`
// entry, which is the signal under test here.
record("PACK-INSTINCT-DOES-NOT-CRASH-A-REAL-BASIC-ATTACK-01", "with Pack Instinct learned and a living ally (satisfying its own when()), a forced-hit basic attack runs through calculateLateOutgoingMultiplier's openingReach group without throwing", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "pack_instinct", 1);
  s.recruitAlly("kessa");
  const before = sb.G("activeEnemySlot")(s.combat).hp;
  withForcedHit(sb, () => sb.G("usePlayerAction")(s, "basic_attack"));
  const after = sb.G("activeEnemySlot")(s.combat).hp;
  return { pass: after < before, before, after };
});
record("KILL-ZONE-DOES-NOT-CRASH-A-REAL-BASIC-ATTACK-01", "with Kill Zone learned, a forced-hit basic attack runs through calculateLateOutgoingMultiplier's openingReach group without throwing, even against an enemy with none of Rooted/Staggered/Slowed (when() reads ctx.state.combat before it ever checks the statuses)", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "kill_zone", 2);
  const before = sb.G("activeEnemySlot")(s.combat).hp;
  withForcedHit(sb, () => sb.G("usePlayerAction")(s, "basic_attack"));
  const after = sb.G("activeEnemySlot")(s.combat).hp;
  return { pass: after < before, before, after };
});
record("KILL-ZONE-DOES-NOT-CRASH-A-REAL-RIPOSTE-COUNTERCUT-OR-SET-THE-SPEAR-01", "the same ctx.state gap reached through the three free-strike orchestrators named in the bug report, not just a basic attack", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "kill_zone", 2);
  const creature = sb.G("activeEnemySlot")(s.combat).creatureObj;
  const before = sb.G("activeEnemySlot")(s.combat).hp;
  withForcedHit(sb, () => sb.G("resolveRiposteCounterPlayer")(s, creature));
  withForcedHit(sb, () => sb.G("resolveCountercutCounterPlayer")(s, creature, 0.5));
  withForcedHit(sb, () => sb.G("resolveSetTheSpearCounter")(s, creature, 0.5));
  const after = sb.G("activeEnemySlot")(s.combat).hp;
  return { pass: after < before, before, after };
});

// ---- Relentless Tracking ----
record("RELENTLESS-TRACKING-STACKS-A-DEFENSE-DEBUFF-ON-CRITS-VS-THE-MARKED-TARGET-ONLY-01", "a crit against the Marked enemy stacks relentless_tracking_r1 (capped at 3); a crit against an unmarked enemy does nothing", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "hunters_mark", 1);
  learn(s, "relentless_tracking", 1);
  sb.G("useTreeAbility")(s, "hunters_mark");
  const slot = sb.G("activeEnemySlot")(s.combat);
  for (let i = 0; i < 5; i++) {
    sb.G("runHookEntry")("tree:scout:relentless_tracking", s, "player", { state: s, holder: s, role: "player", isCrit: true, creature: slot.creatureObj });
  }
  const stacksAtMarked = (slot.statuses.relentless_tracking_r1 || {}).stacks || 0;

  const sb2 = buildSandbox(true);
  const s2 = freshScoutInCombat(sb2);
  learn(s2, "hunters_mark", 1);
  learn(s2, "relentless_tracking", 1);
  const slot2 = sb2.G("activeEnemySlot")(s2.combat); // never Marked -- huntersMarkTargetIndex stays null
  sb2.G("runHookEntry")("tree:scout:relentless_tracking", s2, "player", { state: s2, holder: s2, role: "player", isCrit: true, creature: slot2.creatureObj });
  const stacksUnmarked = (slot2.statuses.relentless_tracking_r1 || {}).stacks || 0;
  return { pass: stacksAtMarked === 3 && stacksUnmarked === 0, stacksAtMarked, stacksUnmarked };
});

// Bug fix (2 Jan 2027), Bug 47: the test above only checks the bag
// entry's own `stacks` field reaches 3 -- enemyStatusStatTotalImpl's pct
// branch (enemystatus.js) used to ignore `entry.stacks` entirely for a
// percentage debuff, so effectiveEnemyDefense only ever applied ONE
// stack's -5% no matter how many had actually accumulated. This checks
// the real Defense value scales with stack count instead.
record("RELENTLESS-TRACKING-EACH-STACK-ACTUALLY-LOWERS-DEFENSE-01", "effectiveEnemyDefense drops by 5% of base Defense per stack of relentless_tracking_r1, not just a flat -5% regardless of stack count", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "hunters_mark", 1);
  learn(s, "relentless_tracking", 1);
  sb.G("useTreeAbility")(s, "hunters_mark");
  const slot = sb.G("activeEnemySlot")(s.combat);
  const creature = slot.creatureObj;
  const baseDef = sb.G("effectiveEnemyDefense")(s, creature);
  sb.G("runHookEntry")("tree:scout:relentless_tracking", s, "player", { state: s, holder: s, role: "player", isCrit: true, creature });
  const defAt1Stack = sb.G("effectiveEnemyDefense")(s, creature);
  sb.G("runHookEntry")("tree:scout:relentless_tracking", s, "player", { state: s, holder: s, role: "player", isCrit: true, creature });
  sb.G("runHookEntry")("tree:scout:relentless_tracking", s, "player", { state: s, holder: s, role: "player", isCrit: true, creature });
  const defAt3Stacks = sb.G("effectiveEnemyDefense")(s, creature);
  const stacks = (slot.statuses.relentless_tracking_r1 || {}).stacks || 0;
  const expectedAt3Stacks = baseDef * 0.85;
  return {
    pass: stacks === 3 && defAt1Stack < baseDef && defAt3Stacks < defAt1Stack && Math.abs(defAt3Stacks - expectedAt3Stacks) < 1e-6,
    baseDef, defAt1Stack, defAt3Stacks, stacks, expectedAt3Stacks,
  };
});
record("RELENTLESS-TRACKING-RANK-2-USES-THE-8-PCT-STATUS-ID-01", "rank 2 inflicts relentless_tracking_r2, not _r1", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "hunters_mark", 1);
  learn(s, "relentless_tracking", 2);
  sb.G("useTreeAbility")(s, "hunters_mark");
  const slot = sb.G("activeEnemySlot")(s.combat);
  sb.G("runHookEntry")("tree:scout:relentless_tracking", s, "player", { state: s, holder: s, role: "player", isCrit: true, creature: slot.creatureObj });
  return { pass: !!slot.statuses.relentless_tracking_r2 && !slot.statuses.relentless_tracking_r1, statuses: Object.keys(slot.statuses) };
});

// ---- Apex Hunter ----
record("APEX-PREDATOR-FLOORS-THE-MARKED-TARGET-AT-20-PCT-ONCE-PER-FIGHT-AT-RANK-1-01", "a basic attack that would drop the Marked target below 20% instead leaves it at exactly 20%, once", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  s.atk = 100000; // force the hit to massively overkill the floor
  learn(s, "hunters_mark", 1);
  learn(s, "apex_predator", 1);
  sb.G("useTreeAbility")(s, "hunters_mark");
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.hp = 1000; slot.maxHp = 1000;
  withForcedHit(sb, () => sb.G("usePlayerAction")(s, "basic_attack"));
  return { pass: slot.hp === 200 && s.combat.player.apexPredatorUsedThisFight === 1, hp: slot.hp, uses: s.combat.player.apexPredatorUsedThisFight };
});
record("APEX-PREDATOR-DOES-NOT-SAVE-TWICE-AT-RANK-1-01", "a second overkill hit this same fight goes through normally once the one save is spent", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  s.atk = 100000;
  learn(s, "hunters_mark", 1);
  learn(s, "apex_predator", 1);
  sb.G("useTreeAbility")(s, "hunters_mark");
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.hp = 1000; slot.maxHp = 1000;
  withForcedHit(sb, () => sb.G("usePlayerAction")(s, "basic_attack")); // consumes the rank-1 save, lands at 200
  slot.hp = 1000; // refill so a second overkill would floor again if a save were still available
  withForcedHit(sb, () => sb.G("usePlayerAction")(s, "basic_attack"));
  return { pass: slot.hp <= 0, hp: slot.hp, uses: s.combat.player.apexPredatorUsedThisFight };
});
record("APEX-PREDATOR-RANK-2-ALLOWS-A-SECOND-SAVE-THIS-FIGHT-01", "rank 2 raises the once-per-fight cap to twice, same precedent as Iron Mountain's own by-rank use count", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  s.atk = 100000;
  learn(s, "hunters_mark", 1);
  learn(s, "apex_predator", 2);
  sb.G("useTreeAbility")(s, "hunters_mark");
  const slot = sb.G("activeEnemySlot")(s.combat);
  slot.hp = 1000; slot.maxHp = 1000;
  withForcedHit(sb, () => sb.G("usePlayerAction")(s, "basic_attack"));
  slot.hp = 1000;
  withForcedHit(sb, () => sb.G("usePlayerAction")(s, "basic_attack"));
  return { pass: slot.hp === 200 && s.combat.player.apexPredatorUsedThisFight === 2, hp: slot.hp, uses: s.combat.player.apexPredatorUsedThisFight };
});
// Bug fix (2 Jan 2027), Bug 51: this used to gate on
// state.combat.activeIndex === huntersMarkTargetIndex and then read
// activeEnemySlot for the floor -- correct for a single-target hit,
// but Volley/Sweep/Impaler (packSplash actions) call
// rollPlayerDamageCoreForPipeline once per enemy actually hit, each
// against its OWN real target, while activeIndex stays pinned to
// whichever enemy the player happens to be facing throughout the
// whole splash. Marks a SECOND enemy (not the one faced) then throws
// Volley while still facing the first -- the floor-save must follow
// the real per-hit target, landing on the Marked enemy specifically,
// not on whichever enemy is merely faced.
record("APEX-PREDATOR-FLOORS-THE-REAL-MARKED-ENEMY-IN-A-VOLLEY-SPLASH-EVEN-WHEN-ITS-NOT-THE-FACED-ONE-01", "Volley hits two enemies; the Marked one (not the faced one) floors at 20%, the faced-but-unmarked one takes the same splash hit with no floor", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  s.atk = 100000; // force overkill-sized splash damage relative to the small maxHp below
  const template = sb.G("BESTIARY").stoneback_beetle;
  const creature2 = sb.G("buildFightCreature")(template, 20, template.dangerClass, "stoneback_beetle");
  const record2 = sb.G("buildSummonedEnemyRecord")("stoneback_beetle", creature2, "test", false, null, true);
  s.combat.enemies.push(record2);
  // freshScoutInCombat's own stoneback_beetle encounter is already a
  // multi-enemy pack (startCombat, combat.js) -- record2 lands at
  // whatever the NEXT free index actually is, not index 1 (a prior
  // draft of this test assumed a 1-enemy fight and wrongly marked one
  // of the pack's own other members instead of record2). combat.enemies
  // .indexOf(record2) is the real index, the same one Volley's own
  // splash dispatch (chooseTargets, pipeline.js) hands to
  // makeEnemyCombatant for this exact object.
  const markedIdx = s.combat.enemies.indexOf(record2);
  const facedSlot = s.combat.enemies[0];
  // Small maxHp (not 1000) so even Volley's own real, unmitigated
  // splash roll against a level-20 stoneback_beetle -- tens of damage,
  // nowhere near s.atk's own 100000 -- still lands well below the 20%
  // floor; a too-large maxHp here would never dip under the floor at
  // all and this test would pass for the wrong reason (no floor ever
  // attempted) on a splash-damage formula this bug isn't about.
  facedSlot.hp = 25; facedSlot.maxHp = 50;
  record2.hp = 25; record2.maxHp = 50;
  learn(s, "hunters_mark", 1);
  learn(s, "apex_predator", 1);
  learn(s, "volley", 1);
  s.combat.activeIndex = markedIdx; // face record2 while marking it
  sb.G("useTreeAbility")(s, "hunters_mark"); // huntersMarkTargetIndex = markedIdx
  s.combat.activeIndex = 0; // now facing the FIRST (unmarked) enemy when Volley is thrown
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "volley"));
  return {
    pass: record2.hp === 10 && facedSlot.hp < 10,
    markedEnemyHp: record2.hp, facedUnmarkedEnemyHp: facedSlot.hp,
  };
});

// ---- Pre-Planned Strike ----
record("COORDINATED-STRIKE-STASHES-A-BONUS-SIZED-OFF-THE-FIRST-ALLYS-ATTACK-01", "rank 1 (50%) stashes half the chosen ally's own Attack stat; the stash is read once then cleared", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "pack_instinct", 1);
  learn(s, "coordinated_strike", 1);
  s.party = [{ name: "Ally", alive: true, health: 10000, maxHealth: 10000, atk: 40, buffs: [], statuses: {}, equipment: {} }]; // high Health: this cast's own resolution can let the enemy act, and a 10/10 ally was observed to die to it intermittently (phase1 flake precedent)
  sb.G("useTreeAbility")(s, "coordinated_strike");
  const stashed = s.combat.player.pendingCoordinatedStrikeBonusDmg;
  const out = sb.G("sumNumeric")(sb.G("runHook")("calculateDamage.outgoingFlatBonus", s, "player", { state: s, holder: s, role: "player" }));
  const clearedAfter = s.combat.player.pendingCoordinatedStrikeBonusDmg;
  return { pass: stashed === 20 && out === 20 && clearedAfter === 0, stashed, out, clearedAfter };
});
record("COORDINATED-STRIKE-NO-OP-WHEN-SOLO-01", "with no living ally, the cast reports nothing to call on rather than crashing", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "pack_instinct", 1);
  learn(s, "coordinated_strike", 1);
  s.party = [];
  const lines = sb.G("useTreeAbility")(s, "coordinated_strike");
  return { pass: Array.isArray(lines) && lines.length > 0 && (s.combat.player.pendingCoordinatedStrikeBonusDmg || 0) === 0, lines };
});

// ---- Alpha's Resolve ----
record("ALPHAS-RESOLVE-GRANTS-15-PCT-DEFENSE-WHEN-AN-ALLY-DROPS-BELOW-30-PCT-HEALTH-01", "the onHitTaken reaction writes playerBuffs.defPctBuff for 2 rounds once a damaged ally's health ratio is under 0.30", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "alphas_resolve", 1);
  const ally = { name: "Ally", alive: true, health: 25, maxHealth: 100 };
  sb.G("runHookEntry")("tree:scout:alphas_resolve", ally, "ally", { state: s, holder: ally, role: "ally" });
  return { pass: !!s.combat.player.playerBuffs.defPctBuff && s.combat.player.playerBuffs.defPctBuff.amount === 0.15 && s.combat.player.playerBuffs.defPctBuff.turns === 2, buff: s.combat.player.playerBuffs.defPctBuff };
});
record("ALPHAS-RESOLVE-DOES-NOT-FIRE-ABOVE-THE-30-PCT-THRESHOLD-01", "an ally still above 30% Health never writes the buff", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "alphas_resolve", 1);
  const ally = { name: "Ally", alive: true, health: 50, maxHealth: 100 };
  sb.G("runHookEntry")("tree:scout:alphas_resolve", ally, "ally", { state: s, holder: ally, role: "ally" });
  return { pass: !s.combat.player.playerBuffs.defPctBuff };
});

// ---- Seize the Opening ----
record("PRESS-THE-ADVANTAGE-PERMANENTLY-EXTENDS-PACK-INSTINCTS-BONUS-01", "hitting an already Rooted enemy adds +5%/+8% to packInstinctBonusPct, read directly by Pack Instinct's own modifier", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "pack_instinct", 1);
  learn(s, "press_the_advantage", 1);
  const slot = sb.G("activeEnemySlot")(s.combat);
  sb.G("applyEnemyStatus")(slot, "rooted", { turns: 2, appliedBy: "player" });
  sb.G("runHookEntry")("tree:scout:press_the_advantage", s, "player", { state: s, holder: s, role: "player", creature: slot.creatureObj });
  return { pass: s.combat.player.packInstinctBonusPct === 0.05, bonus: s.combat.player.packInstinctBonusPct };
});
record("PRESS-THE-ADVANTAGE-NEVER-FIRES-AGAINST-AN-UNAFFLICTED-ENEMY-01", "an enemy with none of the three statuses leaves packInstinctBonusPct untouched", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "pack_instinct", 1);
  learn(s, "press_the_advantage", 1);
  const slot = sb.G("activeEnemySlot")(s.combat);
  sb.G("runHookEntry")("tree:scout:press_the_advantage", s, "player", { state: s, holder: s, role: "player", creature: slot.creatureObj });
  return { pass: (s.combat.player.packInstinctBonusPct || 0) === 0 };
});

// ---- Run Them Down ----
record("RUN-THEM-DOWN-OPENS-A-3-ROUND-WINDOW-01", "casting sets runThemDownTurns to 3, decremented plainly by beginTurn", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "hunters_mark", 1);
  learn(s, "run_them_down", 1);
  sb.G("useTreeAbility")(s, "hunters_mark");
  sb.G("useTreeAbility")(s, "run_them_down"); // a utility cast (no attack roll), same as Titan's Stride
  const afterCast = s.combat.player.runThemDownTurns;
  sb.G("beginTurn")(s);
  const afterOneTick = s.combat.player.runThemDownTurns;
  return { pass: afterCast === 3 && afterOneTick === 2, afterCast, afterOneTick };
});
record("RUN-THEM-DOWN-FORCES-A-HIT-AGAINST-THE-MARKED-TARGET-ONLY-01", "rollToHitPlayerActor returns {hit:true} unconditionally vs the Marked target while the window is open, but still rolls normally vs any other target", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "hunters_mark", 1);
  learn(s, "run_them_down", 1);
  sb.G("useTreeAbility")(s, "hunters_mark");
  s.combat.player.runThemDownTurns = 3;
  const slot = sb.G("activeEnemySlot")(s.combat);
  // Real target identity, matching every actual dispatch point's own
  // makeEnemyCombatant(state, slot, index) construction (combatant.js)
  // -- a hand-rolled {store: slot} with no .index would silently pass
  // even the pre-fix code's own activeIndex-based check with a stale
  // target.index === undefined, since `undefined === 0` is false and
  // so is `undefined === 99` below, so this target has to carry its
  // real index the same way the real game always does.
  const target = sb.G("makeEnemyCombatant")(s, slot, s.combat.activeIndex);
  sb.G("__savedMathRandom = Math.random; Math.random = () => 0.999;"); // would normally miss at the floor
  let forcedHit, normalRoll;
  try {
    forcedHit = sb.G("rollToHitPlayerActor")(sb.G("makePlayerCombatant")(s), target, sb.G("PLAYER_ACTION_DEFS").basic_attack, { state: s });
    s.combat.player.huntersMarkTargetIndex = 99; // no longer the Marked target
    normalRoll = sb.G("rollToHitPlayerActor")(sb.G("makePlayerCombatant")(s), target, sb.G("PLAYER_ACTION_DEFS").basic_attack, { state: s });
  } finally {
    sb.G("Math.random = __savedMathRandom;");
  }
  return { pass: forcedHit.hit === true && normalRoll.hit === false, forcedHit, normalRoll };
});
record("RUN-THEM-DOWN-FORCES-A-HIT-AGAINST-THE-MARKED-TARGET-EVEN-WHEN-ITS-NOT-THE-FACED-ONE-01", "a free strike (Riposte/Countercut/Set the Spear) against a Marked enemy the player isn't currently facing still gets the guaranteed hit -- the practical case the faced-enemy check above missed", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  const template = sb.G("BESTIARY").stoneback_beetle;
  const creature2 = sb.G("buildFightCreature")(template, 20, template.dangerClass, "stoneback_beetle");
  const record2 = sb.G("buildSummonedEnemyRecord")("stoneback_beetle", creature2, "test", false, null, true);
  s.combat.enemies.push(record2);
  const markedIdx = s.combat.enemies.indexOf(record2);
  learn(s, "hunters_mark", 1);
  learn(s, "run_them_down", 1);
  s.combat.activeIndex = markedIdx;
  sb.G("useTreeAbility")(s, "hunters_mark"); // huntersMarkTargetIndex = markedIdx
  s.combat.activeIndex = 0; // now FACING a different, unmarked enemy
  s.combat.player.runThemDownTurns = 3;
  const markedTarget = sb.G("makeEnemyCombatant")(s, record2, markedIdx);
  sb.G("__savedMathRandom3 = Math.random; Math.random = () => 0.999;"); // would normally miss at the floor
  let forcedHit;
  try {
    forcedHit = sb.G("rollToHitPlayerActor")(sb.G("makePlayerCombatant")(s), markedTarget, sb.G("PLAYER_ACTION_DEFS").basic_attack, { state: s });
  } finally {
    sb.G("Math.random = __savedMathRandom3;");
  }
  return { pass: forcedHit.hit === true, facedIndex: s.combat.activeIndex, markedIdx, forcedHit };
});
record("RUN-THEM-DOWN-FORCES-A-CRIT-AGAINST-THE-MARKED-TARGET-ONLY-01", "critMultiplier returns the guaranteed-crit multiplier vs the Marked target while the window is open, 1 vs any other target", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "hunters_mark", 1);
  learn(s, "run_them_down", 1);
  sb.G("useTreeAbility")(s, "hunters_mark");
  s.combat.player.runThemDownTurns = 3;
  sb.G("__savedMathRandom2 = Math.random; Math.random = () => 0.999;"); // would normally never crit
  let marked, unmarked;
  try {
    marked = sb.G("critMultiplier")(s, false, s.combat.activeIndex);
    s.combat.player.huntersMarkTargetIndex = 99;
    unmarked = sb.G("critMultiplier")(s, false, s.combat.activeIndex);
  } finally {
    sb.G("Math.random = __savedMathRandom2;");
  }
  return { pass: marked > 1 && unmarked === 1, marked, unmarked };
});
// Bug fix (2 Jan 2027), Bug 65: rollPlayerDamage (combat.js) -- the only
// live caller of which is the three free-strike formulas (actions.js:
// riposteCounterPlayer/countercutCounterPlayer/setTheSpearCounter) --
// never threaded a targetIndex through to its own two
// calculateOutgoingMultiplier calls, so a free strike landing on a
// Marked enemy the player wasn't currently facing fell back to
// combat.activeIndex inside critMultiplier's own gate and missed Run
// Them Down's guaranteed crit, exactly the practical case
// RUN-THEM-DOWN-FORCES-A-HIT-AGAINST-THE-MARKED-TARGET-EVEN-WHEN-ITS-
// NOT-THE-FACED-ONE-01 above already proves for the to-hit side. Fixed
// by adding an optional 4th targetIndex param to rollPlayerDamage,
// threaded into both outgoing-multiplier calls, with each of the three
// free-strike formulas now passing their own real target.index.
record("RUN-THEM-DOWN-FORCES-A-CRIT-ON-A-FREE-STRIKES-OWN-ROLLPLAYERDAMAGE-AGAINST-THE-MARKED-TARGET-EVEN-WHEN-ITS-NOT-THE-FACED-ONE-01", "rollPlayerDamage's own targetIndex (now threaded in from each free strike's real target) guarantees Run Them Down's crit against a Marked enemy that isn't the currently faced one, where omitting it (the old bug's behavior) falls back to combat.activeIndex and misses the guarantee", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  const template = sb.G("BESTIARY").stoneback_beetle;
  const creature2 = sb.G("buildFightCreature")(template, 20, template.dangerClass, "stoneback_beetle");
  const record2 = sb.G("buildSummonedEnemyRecord")("stoneback_beetle", creature2, "test", false, null, true);
  s.combat.enemies.push(record2);
  const markedIdx = s.combat.enemies.indexOf(record2);
  learn(s, "hunters_mark", 1);
  learn(s, "run_them_down", 1);
  s.combat.activeIndex = markedIdx;
  sb.G("useTreeAbility")(s, "hunters_mark"); // huntersMarkTargetIndex = markedIdx
  s.combat.activeIndex = 0; // now FACING a different, unmarked enemy (enemies[0])
  s.combat.player.runThemDownTurns = 3;
  sb.G("__savedMathRandom6 = Math.random; Math.random = () => 0.999;"); // would normally never crit
  let withTargetIndex;
  try {
    withTargetIndex = sb.G("rollPlayerDamage")(s, record2.creatureObj, undefined, markedIdx);
  } finally {
    sb.G("Math.random = __savedMathRandom6;");
  }

  const sb2 = buildSandbox(true);
  const s2 = freshScoutInCombat(sb2);
  const creature2b = sb2.G("buildFightCreature")(template, 20, template.dangerClass, "stoneback_beetle");
  const record2b = sb2.G("buildSummonedEnemyRecord")("stoneback_beetle", creature2b, "test", false, null, true);
  s2.combat.enemies.push(record2b);
  const markedIdx2 = s2.combat.enemies.indexOf(record2b);
  learn(s2, "hunters_mark", 1);
  learn(s2, "run_them_down", 1);
  s2.combat.activeIndex = markedIdx2;
  sb2.G("useTreeAbility")(s2, "hunters_mark");
  s2.combat.activeIndex = 0;
  s2.combat.player.runThemDownTurns = 3;
  sb2.G("__savedMathRandom7 = Math.random; Math.random = () => 0.999;");
  let withoutTargetIndex;
  try {
    withoutTargetIndex = sb2.G("rollPlayerDamage")(s2, record2b.creatureObj); // old shape: no targetIndex, falls back to combat.activeIndex (the unmarked faced enemy)
  } finally {
    sb2.G("Math.random = __savedMathRandom7;");
  }
  return { pass: withTargetIndex > withoutTargetIndex, withTargetIndex, withoutTargetIndex };
});
record("RUN-THEM-DOWN-FORCES-A-CRIT-AGAINST-THE-MARKED-TARGET-EVEN-WHEN-ITS-NOT-THE-FACED-ONE-01", "a Volley/Sweep/Impaler-style splash hit against a Marked enemy that isn't the currently faced one still guarantees the crit -- critMultiplier's own targetIndex param, not combat.activeIndex", () => {
  const sb = buildSandbox(true);
  const s = freshScoutInCombat(sb);
  learn(s, "hunters_mark", 1);
  learn(s, "run_them_down", 1);
  sb.G("useTreeAbility")(s, "hunters_mark"); // huntersMarkTargetIndex = combat.activeIndex (0 here)
  s.combat.player.runThemDownTurns = 3;
  s.combat.activeIndex = 1; // now FACING a different enemy than the Marked one
  sb.G("__savedMathRandom4 = Math.random; Math.random = () => 0.999;"); // would normally never crit
  let onMarked, onFaced;
  try {
    onMarked = sb.G("critMultiplier")(s, false, 0); // this hit's real target is the Marked one (0), even though activeIndex is 1
    onFaced = sb.G("critMultiplier")(s, false, s.combat.activeIndex); // a hit actually landing on the faced, unmarked enemy
  } finally {
    sb.G("Math.random = __savedMathRandom4;");
  }
  return { pass: onMarked > 1 && onFaced === 1, onMarked, onFaced };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
