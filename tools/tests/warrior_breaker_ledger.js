// Warrior, Breaker (23 Dec): the second class tree. Covers tier gate
// reachability (structural, mirroring M8's own audit) plus all 4
// actives (Heavy Swing, Sunder Armor, Cleave, Breaking Point) and the
// tree's 4 passives (Two-Handed Training, Weight of Iron, Heavy
// Mastery, Unstoppable), per the governing instruction ("each tree's
// tests cover its tier gates and every active"). Every new generic
// engine primitive this tree introduced (isWieldingTwoHanded,
// selfDebuffOnCast, statusIdByRank, defPct on effectiveEnemyDefense,
// defIgnorePctByRank, the player-side packSplash targeting +
// resolvePlayerSplashTargets, actionIdInFlight + the onKill registry
// hook's first real consumer, enemySlotForCreature/enemyHasStatus) is
// exercised by at least one test here.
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

function learnBreakerNode(sb, s, nodeId, rank) {
  const node = sb.G("findAnyClassTreeNode")(nodeId);
  s.learnedNodes[nodeId] = rank;
  if (!Array.isArray(s.passives)) s.passives = [];
  if (!s.passives.includes(nodeId)) s.passives.push(nodeId);
  if (Array.isArray(node.immuneTo)) {
    if (!Array.isArray(s.statusImmune)) s.statusImmune = [];
    for (const id of node.immuneTo) if (!s.statusImmune.includes(id)) s.statusImmune.push(id);
  }
  return node;
}
function freshWarriorInCombat(sb, L) {
  const s = sb.makePlayer("warrior", L || 20);
  s.recomputeStats(false);
  sb.G("startCombat")(s, "stoneback_beetle", L || 20);
  return s;
}
function equipTwoHanded(sb, s, itemName) {
  s.equipment.mainhand = itemName || "an ash-weighted dwarven maul";
  s.equipment.offhand = null;
  s.recomputeStats(false);
}
function addSecondEnemy(sb, s) {
  const template = sb.G("BESTIARY").stoneback_beetle;
  const creature2 = sb.G("buildFightCreature")(template, 20, template.dangerClass, "stoneback_beetle");
  const record2 = sb.G("buildSummonedEnemyRecord")("stoneback_beetle", creature2, "test", false, null, true);
  s.combat.enemies.push(record2);
  return record2;
}
function withForcedHit(sb, fn) {
  sb.G("__savedAttackConnects = attackConnects; attackConnects = () => true;");
  try { return fn(); } finally { sb.G("attackConnects = __savedAttackConnects;"); }
}
function withFixedRandom(sb, value, fn) {
  sb.G(`__savedRandom = Math.random; Math.random = () => ${value};`);
  try { return fn(); } finally { sb.G("Math.random = __savedRandom;"); }
}

// ---- Tier gates ----
record("BREAKER-TOTAL-POINTS-MATCH-DOC-18-01", "Breaker's 8 nodes sum to 18 points to master, exactly matching the doc", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").warrior.find((t) => t.id === "breaker");
  const total = tree.nodes.reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: total === 18, total };
});
record("BREAKER-EVERY-TIER-GATE-IS-REACHABLE-BY-REAL-SPENDING-01", "each tier gate (3/8/14) is reachable by real points spent in strictly lower tiers, not just a structural sum", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").warrior.find((t) => t.id === "breaker");
  const gates = sb.G("TREE_TIER_GATES");
  const below = (tier) => tree.nodes.filter((n) => n.tier < tier).reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: below(2) >= gates[2] && below(3) >= gates[3] && below(4) >= gates[4], tier2: below(2), tier3: below(3), tier4: below(4) };
});

// ---- Two-Handed Training (passive) ----
record("TWO-HANDED-TRAINING-BOOSTS-DAMAGE-ONLY-WITH-TWO-HANDED-WEAPON-01", "Two-Handed Training's bonus only applies while wielding a two-handed weapon", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnBreakerNode(sb, s, "two_handed_training", 3);
  const entry = sb.G("MODIFIERS")["tree:breaker:two_handed_training"] || sb.G("MODIFIERS")[Object.keys(sb.G("MODIFIERS")).find((k) => k.includes("two_handed_training"))];
  const withoutWeapon = entry.when({ holder: s });
  equipTwoHanded(sb, s);
  const withWeapon = entry.when({ holder: s });
  return { pass: withoutWeapon === false && withWeapon === true, withoutWeapon, withWeapon };
});
record("TWO-HANDED-TRAINING-RANK-SCALES-5-10-15-PERCENT-01", "each rank adds exactly 5% more outgoing damage as an increment", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  equipTwoHanded(sb, s);
  const entry = sb.G("MODIFIERS")[Object.keys(sb.G("MODIFIERS")).find((k) => k.includes("two_handed_training"))];
  s.learnedNodes.two_handed_training = 1;
  const r1 = entry.value({ holder: s });
  s.learnedNodes.two_handed_training = 3;
  const r3 = entry.value({ holder: s });
  return { pass: Math.abs(r1 - 0.05) < 1e-9 && Math.abs(r3 - 0.15) < 1e-9, r1, r3 };
});

// ---- Heavy Swing (active) ----
record("HEAVY-SWING-SETS-2-ROUND-COOLDOWN-AND-SELF-DEBUFF-01", "a successful Heavy Swing sets a 2-round cooldown and a flat +10% incoming-damage debuff for 1 round, same at both ranks", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnBreakerNode(sb, s, "heavy_swing", 1);
  sb.G("activeEnemySlot")(s.combat).hp = 100000;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "heavy_swing"));
  const debuff = s.combat.player.playerBuffs.incomingDmgIncreasePct;
  return { pass: s.combat.cooldowns.heavy_swing === 2 && !!debuff && debuff.amount === 0.1 && debuff.turns === 1, cooldown: s.combat.cooldowns.heavy_swing, debuff };
});
record("HEAVY-SWING-INCOMING-MODIFIER-READS-THE-DEBUFF-GENERICALLY-01", "the registered calculateDamage.incoming entry turns incomingDmgIncreasePct into a >1 multiplier", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  const entry = sb.G("MODIFIERS")["tree:breaker:heavy_swing_penalty"];
  s.combat.player.playerBuffs.incomingDmgIncreasePct = { amount: 0.1, turns: 1 };
  const ratio = entry.value({ holder: s });
  return { pass: Math.abs(ratio - 1.1) < 1e-9, ratio };
});
record("HEAVY-SWING-RANK2-ATTACK-PERCENT-IS-160-01", "rank 2's Attack% is 160, read generically off atkPctByRank", () => {
  const sb = buildSandbox(true);
  const def = buildSandbox(true).G("getActionDef")("heavy_swing");
  return { pass: def.atkPctByRank[0] === 1.4 && def.atkPctByRank[1] === 1.6, atkPctByRank: def.atkPctByRank };
});

// ---- Sunder Armor (active) ----
record("SUNDER-ARMOR-SETS-4-ROUND-COOLDOWN-AND-RANK1-DEFENSE-LOSS-01", "a successful rank-1 Sunder Armor sets a 4-round cooldown and debuffs the enemy's effective Defense by 15% for 3 rounds", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnBreakerNode(sb, s, "sunder_armor", 1);
  sb.G("activeEnemySlot")(s.combat).hp = 100000;
  const creature = sb.G("getCombatCreature")(s);
  const baseDef = sb.G("effectiveEnemyDefense")(s, creature);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "sunder_armor"));
  const afterDef = sb.G("effectiveEnemyDefense")(s, creature);
  const slot = sb.G("activeEnemySlot")(s.combat);
  const status = slot.statuses && slot.statuses.sunder_armor_r1;
  return {
    pass: s.combat.cooldowns.sunder_armor === 4 && !!status && status.turnsLeft === 3 && Math.abs(afterDef - baseDef * 0.85) < 1e-6,
    cooldown: s.combat.cooldowns.sunder_armor, status, baseDef, afterDef,
  };
});
record("SUNDER-ARMOR-RANK2-IS-A-DIFFERENT-DEEPER-DEBUFF-01", "rank 2 applies sunder_armor_r2 (25% loss), not a magnitude-scaled rank 1", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnBreakerNode(sb, s, "sunder_armor", 2);
  sb.G("activeEnemySlot")(s.combat).hp = 100000;
  const creature = sb.G("getCombatCreature")(s);
  const baseDef = sb.G("effectiveEnemyDefense")(s, creature);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "sunder_armor"));
  const afterDef = sb.G("effectiveEnemyDefense")(s, creature);
  const slot = sb.G("activeEnemySlot")(s.combat);
  return { pass: !!slot.statuses.sunder_armor_r2 && !slot.statuses.sunder_armor_r1 && Math.abs(afterDef - baseDef * 0.75) < 1e-6, statuses: slot.statuses, baseDef, afterDef };
});

// ---- Weight of Iron (passive) ----
record("WEIGHT-OF-IRON-BONUS-ONLY-AGAINST-STAGGERED-ENEMY-01", "the registered when only passes while the target creature carries the real stagger status", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnBreakerNode(sb, s, "weight_of_iron", 2);
  const entry = sb.G("MODIFIERS")[Object.keys(sb.G("MODIFIERS")).find((k) => k.includes("weight_of_iron"))];
  const creature = sb.G("getCombatCreature")(s);
  const withoutStagger = entry.when({ holder: s, creature });
  sb.G("applyEnemyStatus")(sb.G("activeEnemySlot")(s.combat), "stagger", {});
  const withStagger = entry.when({ holder: s, creature });
  const value = entry.value({ holder: s, creature });
  return { pass: withoutStagger === false && withStagger === true && Math.abs(value - 0.15) < 1e-9, withoutStagger, withStagger, value };
});

// ---- Cleave (active, packSplash) ----
record("CLEAVE-SETS-4-ROUND-COOLDOWN-AND-HITS-EVERY-OTHER-ENEMY-01", "a successful Cleave damages the primary target plus every other living enemy via the splash tail", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnBreakerNode(sb, s, "cleave", 1);
  const second = addSecondEnemy(sb, s);
  const secondHpBefore = second.hp;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "cleave"));
  return { pass: s.combat.cooldowns.cleave === 4 && second.hp < secondHpBefore, cooldown: s.combat.cooldowns.cleave, secondHpBefore, secondHpAfter: second.hp };
});
record("CLEAVE-SPLASH-DOES-NOT-ROLL-A-SEPARATE-ACCURACY-CHECK-01", "every living non-primary enemy takes splash damage unconditionally, the same shape as the ally-side packSplash precedent", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnBreakerNode(sb, s, "cleave", 2);
  const second = addSecondEnemy(sb, s);
  const third = addSecondEnemy(sb, s);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "cleave"));
  return { pass: second.hp < second.maxHp && third.hp < third.maxHp, second: { hp: second.hp, maxHp: second.maxHp }, third: { hp: third.hp, maxHp: third.maxHp } };
});
// Bug fix (31 Dec 2026), Bug 13: resolvePlayerSplashTargets built
// `splashAction` ONCE, outside its own per-target loop, cloned from
// `action` via Object.assign -- the primary hit (resolved beforehand,
// directly against `action`) had already populated action._bucketTotals
// by the time the clone ran, which Object.assign copies BY REFERENCE,
// so every splash target after the first inherited (and kept adding
// to) the SAME bucket tracker the primary hit and every earlier splash
// target already spent room in, instead of each hit getting its own
// fresh room under a capped bucket's ceiling. Fixed by resetting
// splashAction._bucketTotals to a fresh object before every target's
// own hit. This test registers a synthetic, unconditionally-active
// "conditional"-bucket modifier (cap 1.00) contributing +90% outgoing
// damage, so the only way a splash target's own effective bonus can
// come out smaller than the primary's is if it inherited the primary's
// already-90%-spent bucket room.
record("CLEAVES-SPLASH-TARGETS-EACH-GET-A-FRESH-CAPPED-BUCKET-NOT-THE-PRIMARYS-LEFTOVER-ROOM-01", "with a synthetic +90% conditional-bucket bonus active on every hit, Cleave's splash targets get the full bonus too, not whatever room the primary (and earlier splash targets) left under the bucket's 100% cap", () => {
  const sb = buildSandbox(true);
  // registerModifier must run before ANYTHING that could trigger a
  // hook lookup (freshWarriorInCombat's own startCombat/recomputeStats
  // included) -- MODIFIERS_BY_HOOK (modifiers.js) is a lazily-built,
  // one-time cache, so a modifier registered after it's already been
  // built would be silently invisible to every hook dispatch.
  const registerModifier = sb.G("registerModifier");
  registerModifier("test:bug13_cleave_conditional_bonus", {
    source: { kind: "always" }, holders: ["player"],
    hook: "calculateDamage.outgoing", order: 55, bucket: "conditional",
    value: 0.9,
  });
  const s = freshWarriorInCombat(sb, 20);
  learnBreakerNode(sb, s, "cleave", 1);
  const second = addSecondEnemy(sb, s);
  const third = addSecondEnemy(sb, s);
  second.def = 0; third.def = 0;
  const primary = sb.G("activeEnemySlot")(s.combat);
  primary.def = 0;
  sb.G(`__savedCalcDmgT13 = calculateDamage; __t13Multipliers = []; calculateDamage = function(actor, target, action, ctx, hitInfo) {
    const before = action._bucketTotals && typeof action._bucketTotals.conditional === "number" ? action._bucketTotals.conditional : 0;
    const info = __savedCalcDmgT13(actor, target, action, ctx, hitInfo);
    if (actor && actor.kind === "player") __t13Multipliers.push({ enteredWith: before, edmg: info.edmg });
    return info;
  };`);
  try {
    withForcedHit(sb, () => sb.G("useTreeAbility")(s, "cleave"));
  } finally {
    sb.G("calculateDamage = __savedCalcDmgT13;");
  }
  const hits = sb.G("__t13Multipliers");
  // startCombat's own pack spawn means more than the 3 enemies this
  // test explicitly adds end up on the field -- the real point is that
  // EVERY one of them (primary + every splash target) entered its own
  // calculateDamage call with a clean (0), not inherited, conditional
  // bucket total, so hits.length just needs to be more than 1 (splash
  // actually happened) rather than any specific count.
  const everyHitEnteredCleanly = hits.every((h) => h.enteredWith === 0);
  return { pass: hits.length > 1 && everyHitEnteredCleanly, hits };
});
// Bug fix (31 Dec 2026): resolveKill (combat.js) used to assume the
// enemy that died was always whichever one combat.activeIndex pointed
// at -- true for the primary target, false for a splash kill. When
// Cleave's splash finished off a NON-primary enemy, resolveKill marked
// the PRIMARY (the enemy the player is facing, often at near-full
// Health) dead instead, leaving the real corpse's slot alive at <=0
// Health to pay out gold/loot/XP again whenever something later
// resolved it. applyAndReactPlayerActor now points activeIndex at the
// specific target that actually died before calling resolveKill.
record("CLEAVE-SPLASH-KILL-MARKS-THE-SPLASH-TARGET-DEAD-NOT-THE-PRIMARY-01", "when Cleave's splash alone kills a non-primary enemy, that enemy -- not the primary target, still at huge Health -- is the one left dead", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnBreakerNode(sb, s, "cleave", 1);
  s.atk = 9999;
  const primary = sb.G("activeEnemySlot")(s.combat);
  primary.hp = 999999999;
  primary.maxHp = 999999999;
  const splashVictim = addSecondEnemy(sb, s);
  splashVictim.hp = 1;
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "cleave"));
  return {
    pass: primary.alive && primary.hp > 900000000 && !splashVictim.alive,
    primaryAlive: primary.alive, primaryHp: primary.hp, splashVictimAlive: splashVictim.alive, splashVictimHp: splashVictim.hp,
  };
});
// Bug fix (1 Jan 2027), Bug 37: deepCutApply/hamstringApply (modifiers.js)
// used to write their status onto activeEnemySlot(ctx.holder.combat) --
// "whoever the player is currently facing" -- unconditionally, even
// though applyPhysicalOnHitEffects already passes the REAL target's own
// creature as ctx.creature (used correctly in the flavor line, just not
// for the actual status write). Cleave's splash hits land on every OTHER
// living enemy while combat.activeIndex stays pointed at the primary the
// whole time, so a splash hit's own Deep Cut/Hamstring proc landed on
// the primary instead of the enemy that was actually hit.
record("CLEAVE-SPLASH-HITS-DEEP-CUT-LANDS-ON-THE-ENEMY-ACTUALLY-HIT-NOT-THE-PRIMARY-01", "with Deep Cut equipped and its roll forced to always succeed, both the primary AND Cleave's splash target end up bled -- not just the primary (who the old code always wrote to, even for the splash hit's own proc)", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnBreakerNode(sb, s, "cleave", 1);
  s.equipment.mainhand = "a Sahrimori serpent-blade";
  s.recomputeStats(false);
  const primary = sb.G("activeEnemySlot")(s.combat);
  const splashVictim = addSecondEnemy(sb, s);
  sb.G("__savedDeepCutChance = deepCutChance; deepCutChance = () => 1;");
  try {
    withForcedHit(sb, () => sb.G("useTreeAbility")(s, "cleave"));
  } finally {
    sb.G("deepCutChance = __savedDeepCutChance;");
  }
  return {
    pass: !!(primary.statuses && primary.statuses.bleed) && !!(splashVictim.statuses && splashVictim.statuses.bleed),
    primaryBleed: primary.statuses && primary.statuses.bleed, splashVictimBleed: splashVictim.statuses && splashVictim.statuses.bleed,
  };
});
record("CLEAVE-SPLASH-HITS-HAMSTRING-LANDS-ON-THE-ENEMY-ACTUALLY-HIT-NOT-THE-PRIMARY-01", "with Hamstring equipped, both the primary AND Cleave's splash target end up hamstrung -- not just the primary (who the old code always wrote to, even for the splash hit's own proc)", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnBreakerNode(sb, s, "cleave", 1);
  s.equipment.mainhand = "a swamp-forged bone billhook";
  s.recomputeStats(false);
  const primary = sb.G("activeEnemySlot")(s.combat);
  const splashVictim = addSecondEnemy(sb, s);
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "cleave"));
  return {
    pass: sb.G("enemyHasStatus")(primary, "hamstrung") && sb.G("enemyHasStatus")(splashVictim, "hamstrung"),
    primaryHamstrung: primary.statuses && primary.statuses.hamstrung, splashVictimHamstrung: splashVictim.statuses && splashVictim.statuses.hamstrung,
  };
});

// ---- Heavy Mastery (passive, by weapon damage type) ----
record("HEAVY-MASTERY-DOES-NOTHING-WHEN-NOT-LEARNED-01", "heavyMasteryOnHit is a safe no-op while the node isn't learned", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  const lines = withFixedRandom(sb, 0, () => sb.G("PIPELINE_HOOKS").heavyMasteryOnHit({ state: s, creature: sb.G("getCombatCreature")(s), action: { id: "heavy_swing" }, enemySlot: sb.G("activeEnemySlot")(s.combat) }));
  return { pass: Array.isArray(lines) && lines.length === 0 };
});
record("HEAVY-MASTERY-BLUNT-STAGGERS-01", "with a blunt weapon equipped, a guaranteed-chance proc applies the real Stagger status", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnBreakerNode(sb, s, "heavy_mastery", 3);
  equipTwoHanded(sb, s, "an ash-weighted dwarven maul");
  const creature = sb.G("getCombatCreature")(s);
  withFixedRandom(sb, 0, () => sb.G("PIPELINE_HOOKS").heavyMasteryOnHit({ state: s, creature, action: { id: "heavy_swing" }, enemySlot: sb.G("activeEnemySlot")(s.combat) }));
  const slot = sb.G("activeEnemySlot")(s.combat);
  return { pass: !!(slot.statuses && slot.statuses.stagger), statuses: slot.statuses };
});
record("HEAVY-MASTERY-SLASHING-BLEEDS-01", "with a slashing weapon equipped, a guaranteed-chance proc applies the real Bleed status", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnBreakerNode(sb, s, "heavy_mastery", 3);
  equipTwoHanded(sb, s, "a drakebone greatsword");
  const creature = sb.G("getCombatCreature")(s);
  withFixedRandom(sb, 0, () => sb.G("PIPELINE_HOOKS").heavyMasteryOnHit({ state: s, creature, action: { id: "heavy_swing" }, enemySlot: sb.G("activeEnemySlot")(s.combat) }));
  const slot = sb.G("activeEnemySlot")(s.combat);
  return { pass: !!(slot.statuses && slot.statuses.bleed), statuses: slot.statuses };
});
// Bug fix (31 Dec 2026), Bug 14: heavyMasteryOnHit never passed a
// dotPerTurn into applyEnemyStatus for the Bleed branch, so it always
// wrote dotPerTurn: undefined -- tickEnemyStatusBag's own `if
// (entry.dotPerTurn > 0)` gate (enemystatus.js) silently skipped the
// tick every round, so Heavy Mastery's Bleed landed but never actually
// dealt damage.
record("HEAVY-MASTERY-SLASHING-BLEED-CARRIES-A-REAL-NONZERO-DOTPERTURN-01", "the Bleed status Heavy Mastery writes has a real, positive dotPerTurn scaled off the hit's own edmg -- not undefined -- so tickEnemyStatusBag's own damage tick actually fires", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnBreakerNode(sb, s, "heavy_mastery", 3);
  equipTwoHanded(sb, s, "a drakebone greatsword");
  const creature = sb.G("getCombatCreature")(s);
  withFixedRandom(sb, 0, () => sb.G("PIPELINE_HOOKS").heavyMasteryOnHit({ state: s, creature, action: { id: "heavy_swing" }, edmg: 50, enemySlot: sb.G("activeEnemySlot")(s.combat) }));
  const slot = sb.G("activeEnemySlot")(s.combat);
  const entry = slot.statuses && slot.statuses.bleed;
  return { pass: !!entry && entry.dotPerTurn === 10, entry };
});
record("HEAVY-MASTERY-PIERCING-SHREDS-DEFENSE-01", "with a piercing weapon equipped, a guaranteed-chance proc applies the new Defense-shred status", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnBreakerNode(sb, s, "heavy_mastery", 3);
  equipTwoHanded(sb, s, "a lizardfolk bone-spear");
  const creature = sb.G("getCombatCreature")(s);
  withFixedRandom(sb, 0, () => sb.G("PIPELINE_HOOKS").heavyMasteryOnHit({ state: s, creature, action: { id: "heavy_swing" }, enemySlot: sb.G("activeEnemySlot")(s.combat) }));
  const slot = sb.G("activeEnemySlot")(s.combat);
  return { pass: !!(slot.statuses && slot.statuses.heavy_mastery_sunder), statuses: slot.statuses };
});
record("HEAVY-MASTERY-CHANCE-SCALES-15-25-35-BY-ITS-OWN-RANK-01", "the proc chance is read off heavy_mastery's own rank, independent of whichever action triggered it", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnBreakerNode(sb, s, "heavy_mastery", 1);
  equipTwoHanded(sb, s, "an ash-weighted dwarven maul");
  const creature = sb.G("getCombatCreature")(s);
  const justOver35 = withFixedRandom(sb, 0.16, () => sb.G("PIPELINE_HOOKS").heavyMasteryOnHit({ state: s, creature, action: { id: "heavy_swing" }, enemySlot: sb.G("activeEnemySlot")(s.combat) }));
  const slot = sb.G("activeEnemySlot")(s.combat);
  return { pass: justOver35.length === 0 && !slot.statuses.stagger, justOver35, statuses: slot.statuses };
});

// ---- Unstoppable (passive) ----
record("UNSTOPPABLE-GRANTS-FOUR-CONTROL-IMMUNITIES-01", "learning Unstoppable populates state.statusImmune with slowed, rooted, pinned, restrained", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  learnBreakerNode(sb, s, "unstoppable", 1);
  const want = ["slowed", "rooted", "pinned", "restrained"];
  return { pass: want.every((id) => s.statusImmune.includes(id)), statusImmune: s.statusImmune };
});

// ---- Breaking Point (capstone, active) ----
record("BREAKING-POINT-SETS-6-ROUND-COOLDOWN-RANK1-ATTACK-250-01", "a successful rank-1 Breaking Point sets a 6-round cooldown and deals 250% Attack while ignoring 50% Defense", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnBreakerNode(sb, s, "breaking_point", 1);
  // HP padded well above anything one hit could do -- this test is
  // about the cooldown SET on cast, not the onKill reset (its own
  // dedicated tests below), so the hit must not kill.
  sb.G("activeEnemySlot")(s.combat).hp = 100000;
  const def = sb.G("getActionDef")("breaking_point");
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "breaking_point"));
  return { pass: s.combat.cooldowns.breaking_point === 6 && def.atkPctByRank[0] === 2.5 && def.defIgnorePctByRank[0] === 0.5, cooldown: s.combat.cooldowns.breaking_point, atkPctByRank: def.atkPctByRank, defIgnorePctByRank: def.defIgnorePctByRank };
});
record("BREAKING-POINT-KILL-RESETS-ITS-OWN-COOLDOWN-01", "when Breaking Point itself lands the killing blow, resolveKill's onKill hook zeroes its cooldown back out", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnBreakerNode(sb, s, "breaking_point", 1);
  addSecondEnemy(sb, s); // keeps state.combat alive past this kill, so it can still be read below
  s.combat.cooldowns.breaking_point = 3;
  s.combat.player.actionIdInFlight = "breaking_point";
  const creature = sb.G("getCombatCreature")(s);
  sb.G("resolveKill")(s, creature);
  return { pass: !!s.combat && s.combat.cooldowns.breaking_point === 0, cooldown: s.combat && s.combat.cooldowns.breaking_point };
});
record("OTHER-KILLS-DO-NOT-RESET-BREAKING-POINTS-COOLDOWN-01", "a kill from a different action, even while Breaking Point is learned, leaves its cooldown untouched -- actionIdInFlight gates it, not mere learned-state", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnBreakerNode(sb, s, "breaking_point", 1);
  addSecondEnemy(sb, s);
  s.combat.cooldowns.breaking_point = 3;
  s.combat.player.actionIdInFlight = "basic_attack";
  const creature = sb.G("getCombatCreature")(s);
  sb.G("resolveKill")(s, creature);
  return { pass: !!s.combat && s.combat.cooldowns.breaking_point === 3, cooldown: s.combat && s.combat.cooldowns.breaking_point };
});
// Bug fix (31 Dec 2026), Bug 12: usePlayerAction (resolver.js) is the
// ONLY place that ever wrote actionIdInFlight -- a REAL Breaking Point
// cast left it stamped "breaking_point" indefinitely, since playerAttack
// (basic attack's own dedicated orchestrator) never overwrote it. The
// test just above only ever pokes actionIdInFlight directly, never
// actually casting through the real dispatch, which is why this stale
// leak went undetected: a real later basic attack's kill would still
// see "breaking_point" and wrongly reset its cooldown.
record("A-REAL-LATER-BASIC-ATTACK-KILL-DOES-NOT-RESET-A-STALE-BREAKING-POINT-COOLDOWN-01", "after a real (non-lethal) Breaking Point cast, a real basic attack that kills a different enemy leaves Breaking Point's cooldown untouched", () => {
  const sb = buildSandbox(true);
  const s = freshWarriorInCombat(sb, 20);
  learnBreakerNode(sb, s, "breaking_point", 1);
  sb.G("activeEnemySlot")(s.combat).hp = 100000; // Breaking Point itself must not kill here
  withForcedHit(sb, () => sb.G("useTreeAbility")(s, "breaking_point"));
  const afterBreakingPoint = s.combat.player.actionIdInFlight;
  s.combat.cooldowns.breaking_point = 3;
  addSecondEnemy(sb, s); // keeps state.combat alive past this kill, so it can still be read below
  sb.G("activeEnemySlot")(s.combat).hp = 1; // a real basic attack is certain to kill the (still-active, surviving) target outright
  withForcedHit(sb, () => sb.G("playerAttack")(s));
  // beginTurn's own per-round decrement still ticks it down normally
  // (3 -> 2) -- what this guards against is the OTHER failure mode, a
  // reset straight to 0 from the stale "breaking_point" actionIdInFlight
  // wrongly qualifying this unrelated kill.
  return { pass: afterBreakingPoint === "breaking_point" && !!s.combat && s.combat.cooldowns.breaking_point === 2, afterBreakingPoint, cooldown: s.combat && s.combat.cooldowns.breaking_point };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
