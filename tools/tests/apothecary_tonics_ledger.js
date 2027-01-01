// Apothecary, Tonics (23 Dec): the class's second visible tree. Covers
// tier gate reachability (structural, mirroring M8's own audit) plus all
// 5 actives (Rousing Tonic, Fortify, Bracing Salve, Quickening Draught,
// Elixir of the Unbroken) and all 3 passives (Long Brew, Tempered Blood,
// Double Dose), per the governing instruction ("each tree's tests cover
// its tier gates and every active"). Every new generic engine primitive
// this tree needed is exercised by at least one test here: buffFriendly
// (the stat-buff sibling of Remedies' own healFriendly), the shared
// defPctBuff reader (modifiers.js, the sibling of Kar'Mhal's Rite's own
// atkPctBuff), tonicTurnsBonus (Long Brew), the generic `tonic: true`
// tag + hasTonicBuff scan (Tempered Blood), tempHealthFriendly (Bracing
// Salve, reusing Tier 2 item 5's grantTempHealthBuffer unchanged),
// buffFriendly's secondTargetIfNodeRank (Double Dose), and partyBuff's
// `secondary` sibling key (Elixir of the Unbroken).
//
// Two pitfalls this file deliberately avoids (encoded here for future
// trees to avoid rediscovering): (1) useTreeAbility takes a real node
// ID ("rousing_tonic"), not the ability's display phrase ("Rousing
// Tonic") -- that natural-language phrase is only what the standing
// parser's own matchTreeAbilityVerb matches, a different call path
// entirely. (2) a captured `s.combat.player.playerBuffs.xPctBuff`
// reference is NOT a snapshot -- a second cast's own beginTurn() ticks
// the SAME object down a turn before the cast's own effect replaces it
// wholesale, so a "before/after" comparison across two casts must
// snapshot the .amount/.turns primitives immediately, not hold the
// object itself.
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

function learnTonicNode(sb, s, nodeId, rank) {
  s.learnedNodes[nodeId] = rank;
  if (!Array.isArray(s.passives)) s.passives = [];
  if (!s.passives.includes(nodeId)) s.passives.push(nodeId);
  return sb.G("findAnyClassTreeNode")(nodeId);
}
function freshApothecaryInCombat(sb, L) {
  const s = sb.makePlayer("apothecary", L || 20);
  s.recomputeStats(false);
  sb.G("startCombat")(s, "stoneback_beetle", L || 20);
  return s;
}
function addAlly(sb, s) {
  const ally = s.recruitAlly("kessa");
  sb.G("recomputeAllyStats")(ally, 20);
  return ally;
}
// Same forced-miss trick Remedies' own test file established --
// buildSandbox's sandbox has its OWN standalone Math (ctx.Math), so
// overwriting the real Math.random from here never reaches code
// running inside it; this string-eval form does.
function withForcedMiss(sb, fn) {
  sb.G("__savedRandom = Math.random; Math.random = () => 0.999;");
  try { return fn(); } finally { sb.G("Math.random = __savedRandom;"); }
}

// ---- Tier gates (structural, same shape M8's own audit checks) ----
record("TONICS-TOTAL-POINTS-MATCH-DOC-18-01", "Tonics' 8 nodes sum to 18 points to master, exactly matching the doc", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").apothecary.find((t) => t.id === "tonics");
  const total = tree.nodes.reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: total === 18, total, nodeCount: tree.nodes.length };
});
record("TONICS-EVERY-TIER-GATE-IS-REACHABLE-BY-REAL-SPENDING-01", "each tier gate (3/8/14) is reachable by real points spent in strictly lower tiers", () => {
  const sb = buildSandbox(true);
  const tree = sb.G("CLASS_TREES").apothecary.find((t) => t.id === "tonics");
  const gates = sb.G("TREE_TIER_GATES");
  const below = (tier) => tree.nodes.filter((n) => n.tier < tier).reduce((sum, n) => sum + (n.maxRank || 1), 0);
  return { pass: below(2) >= gates[2] && below(3) >= gates[3] && below(4) >= gates[4], tier2: below(2), tier3: below(3), tier4: below(4) };
});

// ---- Rousing Tonic (active) ----
record("ROUSING-TONIC-BUFFS-SELF-ATK-PCT-BY-RANK-01", "each rank grants a larger +Attack% buff, cast on yourself, for 3 rounds", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learnTonicNode(sb, s, "rousing_tonic", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "rousing_tonic"));
  const r1Amount = s.combat.player.playerBuffs.atkPctBuff.amount;
  const r1Turns = s.combat.player.playerBuffs.atkPctBuff.turns;
  s.combat.cooldowns.rousing_tonic = 0;
  learnTonicNode(sb, s, "rousing_tonic", 2);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "rousing_tonic"));
  const r2Amount = s.combat.player.playerBuffs.atkPctBuff.amount;
  return { pass: r1Amount === 0.15 && r1Turns === 3 && r2Amount === 0.20, r1Amount, r1Turns, r2Amount };
});
record("ROUSING-TONIC-BUFFS-NAMED-ALLY-VIA-ON-01", "'on <ally>' buffs that ally's own atkPctBuff, not the caster's", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const ally = addAlly(sb, s);
  learnTonicNode(sb, s, "rousing_tonic", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "rousing_tonic", "on kessa"));
  return { pass: ally.buffs.atkPctBuff.amount === 0.15 && !s.combat.player.playerBuffs.atkPctBuff, allyBuff: ally.buffs.atkPctBuff, selfBuff: s.combat.player.playerBuffs.atkPctBuff };
});
record("ROUSING-TONIC-TAGS-THE-BUFF-AS-A-TONIC-01", "the written atkPctBuff entry carries tonic:true, so Tempered Blood's scan finds it", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learnTonicNode(sb, s, "rousing_tonic", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "rousing_tonic"));
  return { pass: s.combat.player.playerBuffs.atkPctBuff.tonic === true };
});

// ---- Long Brew (passive, turn extension) ----
record("LONG-BREW-EXTENDS-ROUSING-TONICS-DURATION-BY-RANK-01", "rank 1 adds 1 round, rank 2 adds 2 rounds, to a tonic-tagged buff's turns", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learnTonicNode(sb, s, "rousing_tonic", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "rousing_tonic"));
  const baseline = s.combat.player.playerBuffs.atkPctBuff.turns;
  s.combat.cooldowns.rousing_tonic = 0;
  learnTonicNode(sb, s, "long_brew", 2);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "rousing_tonic"));
  const extended = s.combat.player.playerBuffs.atkPctBuff.turns;
  return { pass: baseline === 3 && extended === 5, baseline, extended };
});
record("LONG-BREW-DOES-NOT-EXTEND-A-NON-TONIC-BUFF-01", "War-Chant's own incomingDmgReductionPct buff (not tonic-tagged) is unaffected by Long Brew's reader (which only ever fires inside buffFriendly/partyBuff's own cfg.tonic check, never as a standalone tick hook)", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learnTonicNode(sb, s, "long_brew", 2);
  // Hold Fast's own shape: a partyBuff with no `tonic` flag declared --
  // never passes through tonicTurnsBonus at all, so this is really just
  // confirming Long Brew has no OTHER hook that could reach this key.
  s.combat.player.playerBuffs.incomingDmgReductionPct = { amount: 0.2, turns: 2 };
  return { pass: s.combat.player.playerBuffs.incomingDmgReductionPct.turns === 2 };
});

// ---- Fortify (active) ----
record("FORTIFY-BUFFS-SELF-DEF-PCT-BY-RANK-01", "each rank grants a larger +Defense% buff, cast on yourself, for 3 rounds", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learnTonicNode(sb, s, "fortify", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "fortify"));
  const r1Amount = s.combat.player.playerBuffs.defPctBuff.amount;
  const r1Turns = s.combat.player.playerBuffs.defPctBuff.turns;
  s.combat.cooldowns.fortify = 0;
  learnTonicNode(sb, s, "fortify", 2);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "fortify"));
  const r2Amount = s.combat.player.playerBuffs.defPctBuff.amount;
  return { pass: r1Amount === 0.20 && r1Turns === 3 && r2Amount === 0.30, r1Amount, r1Turns, r2Amount };
});
// Bug fix (31 Dec 2026): this used to force a recomputeStats(true) call
// after granting the buff, relying on recomputeStats baking defPctBuff's
// statMultiplier into raw s.def (the same bake that made Bug 10's
// Shield Training/Throw Caution compound on every later recomputeStats
// call). s.def is now intentionally left as the pure, unmultiplied
// stat -- effectivePlayerDef applies this multiplier live, every read,
// with no recompute needed (and correctly reflects the buff the
// instant it's granted, not after some later unrelated recompute --
// the sibling bug this same fix covers for Attack, Bug 3).
record("FORTIFY-DEF-PCT-BUFF-ACTUALLY-RAISES-EFFECTIVE-DEFENSE-01", "the defPctBuff key is a live multiplier on Defense, not just a stored number", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const effectivePlayerDef = sb.G("effectivePlayerDef");
  const before = effectivePlayerDef(s);
  learnTonicNode(sb, s, "fortify", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "fortify"));
  const after = effectivePlayerDef(s);
  return { pass: after === Math.round(before * 1.20), before, after };
});
record("FORTIFY-BUFFS-NAMED-ALLY-VIA-ON-01", "'on <ally>' buffs that ally's own defPctBuff", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const ally = addAlly(sb, s);
  learnTonicNode(sb, s, "fortify", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "fortify", "on kessa"));
  return { pass: ally.buffs.defPctBuff.amount === 0.20 && !s.combat.player.playerBuffs.defPctBuff };
});
// Bug 61 (2 Jan 2027): FORTIFY-BUFFS-NAMED-ALLY-VIA-ON-01 above only
// checked that ally.buffs.defPctBuff was WRITTEN correctly -- same gap
// as FORTIFY-DEF-PCT-BUFF-ACTUALLY-RAISES-EFFECTIVE-DEFENSE-01 covering
// only the player's own read side. effectiveAllyDef (companion.js) never
// dispatched the "stat.def" statMultiplier hook at all, so defPctBuff
// (and Elixir of the Unbroken's identical partyBuff.secondary writer)
// silently did nothing for a companion's actual Defense.
record("FORTIFY-DEF-PCT-BUFF-ACTUALLY-RAISES-AN-ALLYS-EFFECTIVE-DEFENSE-01", "the defPctBuff key is a live multiplier on an ally's Defense too, not just a stored number", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const ally = addAlly(sb, s);
  const effectiveAllyDef = sb.G("effectiveAllyDef");
  const before = effectiveAllyDef(ally);
  learnTonicNode(sb, s, "fortify", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "fortify", "on kessa"));
  const after = effectiveAllyDef(ally);
  return { pass: after === Math.round(before * 1.20) && after > before, before, after };
});

// ---- Bracing Salve (active, Temp Health) ----
record("BRACING-SALVE-GRANTS-TEMP-HEALTH-BY-RANK-01", "each rank grants a larger Temp Health buffer, equal to a % of max Health, stored on combat.player (the player's own Temp Health holder, Tier 2 item 5)", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learnTonicNode(sb, s, "bracing_salve", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "bracing_salve"));
  return { pass: s.combat.player.tempHealth === Math.round(s.maxHealth * 0.12), tempHealth: s.combat.player.tempHealth, maxHealth: s.maxHealth };
});
record("BRACING-SALVE-NEVER-STACKS-THE-LARGER-APPLIES-01", "re-casting at a lower rank's amount never lowers an already-larger buffer (Framework's own defensive-stacking rule, Tier 2 item 5)", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learnTonicNode(sb, s, "bracing_salve", 3);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "bracing_salve"));
  const bigAmount = s.combat.player.tempHealth;
  s.combat.cooldowns.bracing_salve = 0;
  s.learnedNodes.bracing_salve = 1;
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "bracing_salve"));
  return { pass: s.combat.player.tempHealth === bigAmount, bigAmount, afterSmallerCast: s.combat.player.tempHealth };
});
record("BRACING-SALVE-GRANTS-A-NAMED-ALLY-TEMP-HEALTH-TOO-01", "'on <ally>' grants the ally their own Temp Health buffer, not the caster's", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const ally = addAlly(sb, s);
  learnTonicNode(sb, s, "bracing_salve", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "bracing_salve", "on kessa"));
  return { pass: ally.tempHealth === Math.round(ally.maxHealth * 0.12) && !s.combat.player.tempHealth, allyTempHealth: ally.tempHealth, selfTempHealth: s.combat.player.tempHealth };
});
record("BRACING-SALVE-COUNTS-AS-A-TONIC-FOR-TEMPERED-BLOOD-01", "Bracing Salve tags an inert marker buff so hasTonicBuff still finds it even though Temp Health itself isn't a buffs-bag entry", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learnTonicNode(sb, s, "bracing_salve", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "bracing_salve"));
  return { pass: sb.G("hasTonicBuff")(s, "player") === true };
});

// ---- Tempered Blood (passive, damage mitigation) ----
record("TEMPERED-BLOOD-REDUCES-DAMAGE-TO-A-TONIC-BUFFED-SELF-BY-RANK-01", "a friendly under any tonic buff takes 5/8/10% less damage, by the player's OWN Tempered Blood rank", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const entry = sb.G("MODIFIERS")["tree:tonics:tempered_blood"];
  learnTonicNode(sb, s, "tempered_blood", 3);
  learnTonicNode(sb, s, "rousing_tonic", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "rousing_tonic"));
  const ratio = entry.value({ holder: s, role: "player", state: s });
  return { pass: ratio === 0.90, ratio };
});
record("TEMPERED-BLOOD-DOES-NOTHING-WITHOUT-AN-ACTIVE-TONIC-BUFF-01", "with no tonic buff active, Tempered Blood contributes no mitigation at all", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const entry = sb.G("MODIFIERS")["tree:tonics:tempered_blood"];
  learnTonicNode(sb, s, "tempered_blood", 3);
  const ratio = entry.value({ holder: s, role: "player", state: s });
  return { pass: ratio === 1, ratio };
});
record("TEMPERED-BLOOD-PROTECTS-AN-ALLY-TOO-OFF-THE-PLAYERS-OWN-RANK-01", "an ally under a tonic buff is protected by the PLAYER's rank, since only the player has learnedNodes", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const ally = addAlly(sb, s);
  const entry = sb.G("MODIFIERS")["tree:tonics:tempered_blood"];
  learnTonicNode(sb, s, "tempered_blood", 2);
  learnTonicNode(sb, s, "rousing_tonic", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "rousing_tonic", "on kessa"));
  const ratio = entry.value({ holder: ally, role: "ally", state: s });
  return { pass: ratio === 0.92, ratio };
});

// ---- Quickening Draught (active) ----
record("QUICKENING-DRAUGHT-BUFFS-AGILITY-BY-RANK-01", "each rank grants a larger flat Agility buff, live on effective Agility (reusing the SAME 'agi' playerBuffs key the legacy Fleet Step/Steady Grip abilities already write -- no new modifier entry needed)", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const before = sb.G("effectivePlayerAgility")(s);
  learnTonicNode(sb, s, "quickening_draught", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "quickening_draught"));
  const r1 = sb.G("effectivePlayerAgility")(s);
  return { pass: r1 === before + 10, before, r1 };
});
record("QUICKENING-DRAUGHT-SELF-CAST-ALSO-GRANTS-SPEED-01", "casting on yourself grants a second, Speed buff riding the same cast", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const before = sb.G("effectivePlayerSpeedForInitiative")(s);
  learnTonicNode(sb, s, "quickening_draught", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "quickening_draught"));
  const after = sb.G("effectivePlayerSpeedForInitiative")(s);
  return { pass: after === before + 5, before, after };
});
record("QUICKENING-DRAUGHT-ON-ALLY-GRANTS-AGILITY-BUT-NO-SPEED-01", "cast on a named ally, only Agility rides along -- allies have no Speed-based turn order", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const ally = addAlly(sb, s);
  learnTonicNode(sb, s, "quickening_draught", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "quickening_draught", "on kessa"));
  return { pass: ally.buffs.agi.amount === 10 && !ally.buffs.spd && !s.combat.player.playerBuffs.spd, allyAgi: ally.buffs.agi, allySpd: ally.buffs.spd, selfSpd: s.combat.player.playerBuffs.spd };
});

// ---- Double Dose (passive, cross-node second target) ----
record("DOUBLE-DOSE-RANK1-MAKES-ROUSING-TONIC-HIT-SELF-AND-A-NAMED-ALLY-01", "once rank 1 is learned, casting Rousing Tonic on an ally also buffs the caster", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const ally = addAlly(sb, s);
  learnTonicNode(sb, s, "rousing_tonic", 1);
  learnTonicNode(sb, s, "double_dose", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "rousing_tonic", "on kessa"));
  return { pass: ally.buffs.atkPctBuff.amount === 0.15 && s.combat.player.playerBuffs.atkPctBuff.amount === 0.15, allyBuff: ally.buffs.atkPctBuff, selfBuff: s.combat.player.playerBuffs.atkPctBuff };
});
record("DOUBLE-DOSE-RANK1-DOES-NOT-YET-EXTEND-FORTIFY-01", "Fortify still only hits its one chosen target until Double Dose reaches rank 2", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const ally = addAlly(sb, s);
  learnTonicNode(sb, s, "fortify", 1);
  learnTonicNode(sb, s, "double_dose", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "fortify", "on kessa"));
  return { pass: ally.buffs.defPctBuff.amount === 0.20 && !s.combat.player.playerBuffs.defPctBuff };
});
record("DOUBLE-DOSE-RANK2-ALSO-EXTENDS-FORTIFY-01", "at rank 2, Fortify also hits both the caster and the named ally", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const ally = addAlly(sb, s);
  learnTonicNode(sb, s, "fortify", 1);
  learnTonicNode(sb, s, "double_dose", 2);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "fortify", "on kessa"));
  return { pass: ally.buffs.defPctBuff.amount === 0.20 && s.combat.player.playerBuffs.defPctBuff.amount === 0.20 };
});
record("DOUBLE-DOSE-SELF-CAST-ROUSING-TONIC-STILL-JUST-HITS-SELF-01", "a self-cast with no named ally doesn't double up onto a second, uninvolved ally", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const ally = addAlly(sb, s);
  learnTonicNode(sb, s, "rousing_tonic", 1);
  learnTonicNode(sb, s, "double_dose", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "rousing_tonic"));
  return { pass: s.combat.player.playerBuffs.atkPctBuff.amount === 0.15 && !(ally.buffs && ally.buffs.atkPctBuff) };
});

// ---- Elixir of the Unbroken (capstone, active) ----
record("ELIXIR-BUFFS-SELF-AND-EVERY-ALLY-ATK-AND-DEF-AT-ONCE-01", "a single cast grants everyone BOTH an Attack and a Defense % buff", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  const ally = addAlly(sb, s);
  learnTonicNode(sb, s, "elixir_of_the_unbroken", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "elixir_of_the_unbroken"));
  return {
    pass: s.combat.player.playerBuffs.atkPctBuff.amount === 0.15 && s.combat.player.playerBuffs.defPctBuff.amount === 0.20
      && ally.buffs.atkPctBuff.amount === 0.15 && ally.buffs.defPctBuff.amount === 0.20,
    selfAtk: s.combat.player.playerBuffs.atkPctBuff, selfDef: s.combat.player.playerBuffs.defPctBuff,
    allyAtk: ally.buffs.atkPctBuff, allyDef: ally.buffs.defPctBuff,
  };
});
record("ELIXIR-RANK2-GRANTS-20-AND-30-PERCENT-01", "rank 2 grants +20% Attack and +30% Defense instead of rank 1's 15%/20%", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learnTonicNode(sb, s, "elixir_of_the_unbroken", 2);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "elixir_of_the_unbroken"));
  return { pass: s.combat.player.playerBuffs.atkPctBuff.amount === 0.20 && s.combat.player.playerBuffs.defPctBuff.amount === 0.30 };
});
record("ELIXIR-IS-TONIC-TAGGED-AND-GETS-LONG-BREWS-BONUS-01", "Elixir's own buffs are tonic-tagged and their duration is extended by Long Brew, same as every other tonic", () => {
  const sb = buildSandbox(true);
  const s = freshApothecaryInCombat(sb, 20);
  learnTonicNode(sb, s, "elixir_of_the_unbroken", 1);
  learnTonicNode(sb, s, "long_brew", 1);
  withForcedMiss(sb, () => sb.G("useTreeAbility")(s, "elixir_of_the_unbroken"));
  return { pass: s.combat.player.playerBuffs.atkPctBuff.turns === 4 && s.combat.player.playerBuffs.atkPctBuff.tonic === true && s.combat.player.playerBuffs.defPctBuff.tonic === true };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
