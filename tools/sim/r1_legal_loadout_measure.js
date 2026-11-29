#!/usr/bin/env node
/*
 * FRAGMENTA -- r1_legal_loadout_measure.js (R1 measurement re-do, 28
 * Nov, Tyler's own correction).
 *
 * r1_forced_measure.js's own "full R1" run forced Kessa to simultaneously
 * carry 11 Regalia 6pc Avatar sets + Legion 8 + Queen Carapace 6 + 15
 * standalone effects -- over 100 set pieces on an 11-slot fighter
 * (EQUIP_SLOT_CAPACITY sums to exactly 11: 9 single slots + trinkets'
 * own 2). Not decision-grade: no real build can ever look like that, so
 * the measured deltas say nothing about what a player will actually
 * see. This script re-measures with 3 LEGAL ally loadouts instead, each
 * built from real ITEM_DEFS entries assigned to real, non-colliding
 * slots (validated below, at startup, not just by hand) -- Kessa
 * literally wears this gear via kessa.equipment[slot] = item, then
 * recomputeAllyStats, no hasSetTier/hasEffect monkeypatching at all.
 *
 * Three builds (each exactly 11 items, one per slot, trinkets' own 2):
 *
 *   A) "Avatar of War bruiser" -- one Regalia 6pc + a 4pc set + one
 *      effect item, per Tyler's own suggestion (a). Regalia of the
 *      Crimson Vanguard:6 (mainhand/offhand/chest/rings/gloves/trinkets)
 *      -- Avatar of War, Blessing of Valor(2pc), Commanding Presence
 *      (4pc), Executioner threshold upgrade, all cumulative -- plus
 *      Legion:4 in the remaining helmet/boots/necklace/cloak, plus
 *      Hunter's Instinct (The Black Feather) in the 2nd trinket slot.
 *
 *   B) "Queen Carapace tank" -- a full defensive set (b): Queen
 *      Carapace:6 (mainhand/offhand/helmet/chest/gloves/boots) --
 *      Carapace Adaptation's permanent Defense stack -- plus 5 single,
 *      unrelated effect items filling every remaining slot (Work
 *      Refines, Calming Presence, Lasting Foundation, Rally the Line,
 *      a Legion necklace), none of which hit a second tier of their own
 *      set (each is the only piece of its own set in this build).
 *
 *   C) "Offensive mix" (c): no single set's full 6pc tier at all --
 *      Foreseen Strike/Every Choice Matters/Guided Footsteps (3 Woven
 *      Thread pieces, Blessing of Guidance's 2pc only), Hunter's
 *      Instinct, Temporal Echo, Rooted Resolve, Calming Presence,
 *      Lasting Foundation, plus 2 Crimson Vanguard pieces (chest +
 *      trinket) that happen to clear Blessing of Valor's 2pc threshold
 *      as a side effect, not the design goal.
 *
 * Two targets: Dregnar Ashvein (undergeared) and, as of 29 Nov, Tyler's
 * own replacement for Arbitarius Commander -- see TARGETS below.
 *
 * 29 Nov (Tyler's review of the first re-measurement): two changes --
 * (1) the comparison is now R1+R3 ON together vs. both OFF (not R1
 * alone -- "re-run the legal-loadout measurement with R1 + R3 on
 * together"), since R1 was accepted in principle and R3 (bucketed
 * combination) is now built; (2) Arbitarius Commander is replaced as
 * the second target -- its own ~0% win rate (see TARGETS' own comment
 * below) left no headroom to measure anything, so Tyler asked for a
 * boss_sweep cell with a genuine 30-70% win rate as-spawned instead.
 *
 *   node r1_legal_loadout_measure.js --n 1000 --seed 777 --out <file.json>
 */
const fs = require("fs");
const { buildSandbox, cellSeed, pickSeed } = require("./sim_common");

const args = process.argv.slice(2);
const argVal = (flag, def) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : def; };
const N = Number(argVal("--n", 1000));
const OUT = argVal("--out", null);
const TARGET_FILTER = argVal("--target", null); // run just one target's own key, for parallel background launches
const SEED = argVal("--seed", null) != null ? Number(argVal("--seed", null)) >>> 0 : pickSeed();
console.error(`seed: ${SEED}`);

// "Mid-level boss" turned out not to exist in this content as a real
// difficulty tier, not just a naming choice -- checked directly, not
// assumed. legacyScaledCreature (combat.js:5584, the intrinsic hp/atk
// doubling that makes Dregnar/Arbitarius genuinely threatening to a
// full 4-member party) only ever applies to a creature whose BESTIARY
// entry sets `special: true` -- and exactly two creatures in the whole
// bestiary have that flag: kabal_enforcer (a deliberately weak, low-
// level story encounter, hp 20/atk 6) and dregnar_ashvein himself.
// Every other "boss"/"world_boss"-dangerClass creature (diamond_tail,
// ironTusk, druith, maur_rau, ...) gets ONLY the ordinary per-level
// stat scaling every normal creature gets -- dangerClassMultiplier
// (data/creaturetags.js:321) feeds gold rewards only, never combat
// stats. Confirmed directly: ironTusk and diamond_tail at L15, even
// pushed to gearForTierOffset's own floor-clamped worst gear (offset
// -3, no different from -1 once clamped), still won 30/30 for every
// class tried -- a full party with any Phase-1-era allies simply
// overwhelms a single UNESCORTED non-special enemy regardless of level
// or gear (100% loss for the enemy, every time) -- a real finding, kept
// here for Phase 4's own eventual per-enemy power budget per Tyler's
// 29 Nov instruction ("keep the finding... noted for Phase 4"), NOT
// something this script needs to work around by fabricating a
// substitute "mid-level" difficulty that doesn't exist.
//
// Arbitarius Commander (used in the first re-measurement, same
// special-tier-equivalent target plus3_run.js already established) was
// itself a weak second target for a DIFFERENT reason, Tyler's own 29
// Nov finding: its ~0% win rate at every gear tier (confirmed in
// tools/baselines/r1a_plus3_baseline_dtoff.json, 0.1%-9.2% even
// overgeared) leaves essentially no headroom for ANY build/switch
// combination to move -- not an escort problem, a floor problem.
// Replaced per his own instruction: pick a boss_sweep cell with a
// genuine 30-70% win rate AS SPAWNED (with its natural escort/
// packmates, not unescorted-solo) instead. bandit_warlord qualifies
// directly against tools/baselines/r1_expected_gear_bosssweep_off_n1000.json
// (dangerClass:"boss", levelRange [26,30] -- same range as Dregnar's
// own L30, not a lower-tier stand-in): every one of the 5 classes lands
// at 58-67% win rate as-spawned under median/typical gear, a real
// contested fight with real headroom in both directions.
// spawnMode matters here: Dregnar is special:true and fought ALONE (no
// escort needed -- legacyScaledCreature's own intrinsic doubling is
// what makes him threatening solo, the established plus3_run.js
// convention). bandit_warlord is an ordinary boss -- its own 30-70%
// win-rate finding (above) was measured AS SPAWNED, with its natural
// escort/packmates; fighting him unescorted would collapse straight
// into the "single unescorted non-special boss is a 100% loss" finding
// this same comment block preserves, not a real mid-difficulty fight.
const TARGETS = [
  { key: "dregnar_ashvein_undergeared", spawn: "dregnar_ashvein", L: 30, spawnMode: "alone", gearFn: (sb) => (L, primary) => sb.gearForTierOffset(L, primary, -1) },
  { key: "bandit_warlord_undergeared", spawn: "bandit_warlord", L: 28, spawnMode: "asSpawned", gearFn: (sb) => (L, primary) => sb.gearForTierOffset(L, primary, -1) },
];

const BUILDS = {
  A_regalia_plus_4pc_plus_effect: {
    mainhand: "Warfather's Edge", offhand: "Bulwark of Champions", chest: "Armor of the First Legion",
    rings: "Ring of Conquest", gloves: "Gauntlets of the Unyielding",
    helmet: "a legion strategist's helm", boots: "legion relay boots",
    necklace: "a legion honor chain", cloak: "a legion field command cloak",
    trinkets: ["General's Standard", "The Black Feather"],
  },
  B_queen_carapace_plus_effects: {
    mainhand: "a serrated carapace blade", offhand: "a layered carapace shield",
    helmet: "a queen carapace helm", chest: "layered carapace armor",
    gloves: "chitin claw gloves", boots: "hive walker boots",
    rings: "Ring of Endless Labor", necklace: "a legion honor chain",
    cloak: "Cloak of Gentle Light",
    trinkets: ["Keystone of Endurance", "General's Standard"],
  },
  C_offensive_mix: {
    mainhand: "Loom of Destinies", offhand: "Verdant Aegis",
    helmet: "Warden's Vigil", chest: "Armor of the First Legion",
    gloves: "Voidwoven Gloves", boots: "Boots of the Hidden Path",
    rings: "Ring of Unbroken Consequence", necklace: "a legion honor chain",
    cloak: "Cloak of Gentle Light",
    trinkets: ["General's Standard", "Keystone of Endurance"],
  },
};

// Validates every build against the REAL ITEM_DEFS/EQUIP_SLOT_CAPACITY
// the sandbox itself loaded -- not a hand-checked assumption. Throws
// loudly (same discipline item 3 of Tyler's own request asks
// r1_forced_measure.js to use) rather than silently running an illegal
// loadout.
function validateLoadout(sb, name, loadout) {
  const ITEM_DEFS = sb.G("ITEM_DEFS");
  const EQUIP_SLOT_CAPACITY = sb.G("EQUIP_SLOT_CAPACITY");
  let totalItems = 0;
  for (const [slot, val] of Object.entries(loadout)) {
    if (!EQUIP_SLOT_CAPACITY || !(slot in EQUIP_SLOT_CAPACITY)) throw new Error(`${name}: "${slot}" is not a real equip slot`);
    const items = Array.isArray(val) ? val : [val];
    const cap = EQUIP_SLOT_CAPACITY[slot];
    if (items.length > cap) throw new Error(`${name}: slot "${slot}" given ${items.length} items but capacity is ${cap}`);
    for (const item of items) {
      totalItems++;
      const def = ITEM_DEFS[item];
      if (!def) throw new Error(`${name}: item "${item}" does not exist in ITEM_DEFS`);
      if (def.slot !== slot) throw new Error(`${name}: item "${item}" belongs in slot "${def.slot}", not "${slot}"`);
    }
  }
  const totalSlots = Object.values(EQUIP_SLOT_CAPACITY).reduce((a, b) => a + b, 0);
  if (totalItems > totalSlots) throw new Error(`${name}: ${totalItems} items given but only ${totalSlots} real slots exist`);
  return totalItems;
}

function equipLoadout(sb, kessa, L, loadout) {
  for (const [slot, val] of Object.entries(loadout)) {
    if (slot === "trinkets") kessa.equipment.trinkets = val.slice();
    else kessa.equipment[slot] = val;
  }
  sb.G("recomputeAllyStats")(kessa, L);
}

function runCell(sb, cls, target, buildName, r1On, r3On, seed) {
  sb.seedRandom(seed);
  const COMBAT_UNIFY = sb.G("COMBAT_UNIFY");
  COMBAT_UNIFY.R1 = r1On;
  COMBAT_UNIFY.R3 = r3On;
  const loadout = buildName ? BUILDS[buildName] : null;
  const gearFn = target.gearFn(sb);
  let wins = 0, allyDeaths = 0, n = 0, roundsSum = 0, playerHpSum = 0, allyHpSum = 0, allyHpCells = 0;
  for (let i = 0; i < N; i++) {
    const r = sb.runFight({
      cls, L: target.L, spawn: target.spawn, party: true, spawnMode: target.spawnMode || "alone", gearFn,
      afterParty: loadout ? (s) => {
        const kessa = s.party.find((a) => a.defId === "kessa");
        equipLoadout(sb, kessa, target.L, loadout);
      } : undefined,
    });
    if (!r) continue;
    n++;
    wins += r.won ? 1 : 0;
    allyDeaths += r.allyDeaths;
    roundsSum += r.rounds;
    playerHpSum += r.playerHpFrac;
    if (r.allyHpFrac != null) { allyHpSum += r.allyHpFrac; allyHpCells++; }
  }
  return {
    n, winRate: n ? wins / n : null, allyDeathsPerFight: n ? allyDeaths / n : null,
    meanRounds: n ? roundsSum / n : null,
    meanPlayerHpPct: n ? (playerHpSum / n) * 100 : null,
    meanAllyHpPct: allyHpCells ? (allyHpSum / allyHpCells) * 100 : null,
  };
}

function main() {
  const sb = buildSandbox(false); // DAMAGE_TYPES_V2 off -- orthogonal to R1, kept fixed to bound scope
  const CLASS_IDS = sb.CLASS_IDS;

  for (const [name, loadout] of Object.entries(BUILDS)) {
    const count = validateLoadout(sb, name, loadout);
    console.log(`${name}: ${count}/11 slots, legal.`);
  }

  const results = {};
  const targets = TARGET_FILTER ? TARGETS.filter((t) => t.key === TARGET_FILTER) : TARGETS;
  if (TARGET_FILTER && !targets.length) throw new Error(`--target ${TARGET_FILTER} matches no TARGETS key`);
  for (const target of targets) {
    results[target.key] = {};
    for (const [buildName] of [...Object.entries(BUILDS), ["baseline_no_kessa_gear", null]]) {
      results[target.key][buildName] = {};
      console.log(`\n-- ${target.key} / ${buildName} --`);
      for (const cls of CLASS_IDS) {
        const seed = cellSeed(SEED, `${target.key}:${buildName}:${cls}`);
        const before = runCell(sb, cls, target, buildName === "baseline_no_kessa_gear" ? null : buildName, false, false, seed);
        const after = runCell(sb, cls, target, buildName === "baseline_no_kessa_gear" ? null : buildName, true, true, seed);
        const wrDeltaPoints = before.winRate != null && after.winRate != null ? (after.winRate - before.winRate) * 100 : null;
        // arbitarius_commander's own established baseline (tools/baselines/
        // r1a_plus3_baseline_dtoff.json) sits at 0.1%-9.2% win rate across
        // ALL 3 of plus3_run's own gear tiers, even overgeared -- a real,
        // pre-existing floor this content has always had, not something
        // this measurement broke. Win rate has almost no headroom to move
        // there regardless of R1, so allyDeathsPerFight/meanAllyHpPct are
        // tracked and flagged the same >10-(absolute-points-equivalent)
        // way too, since R1 is mostly about ally survivability and those
        // two metrics can show a real effect even where win rate can't.
        const allyHpDeltaPts = before.meanAllyHpPct != null && after.meanAllyHpPct != null ? after.meanAllyHpPct - before.meanAllyHpPct : null;
        const allyDeathsDelta = before.allyDeathsPerFight != null && after.allyDeathsPerFight != null ? after.allyDeathsPerFight - before.allyDeathsPerFight : null;
        const secondaryFlagged = (allyHpDeltaPts != null && Math.abs(allyHpDeltaPts) > 10) || (allyDeathsDelta != null && Math.abs(allyDeathsDelta) > 0.5);
        results[target.key][buildName][cls] = { before, after, wrDeltaPoints, allyHpDeltaPts, allyDeathsDelta, flagged: (wrDeltaPoints != null && Math.abs(wrDeltaPoints) > 10) || secondaryFlagged };
        console.log(`  ${cls.padEnd(12)} winRate ${(before.winRate * 100).toFixed(1)}% -> ${(after.winRate * 100).toFixed(1)}%  (delta ${wrDeltaPoints >= 0 ? "+" : ""}${wrDeltaPoints.toFixed(1)} pts)  allyHP% ${before.meanAllyHpPct.toFixed(1)} -> ${after.meanAllyHpPct.toFixed(1)} (${allyHpDeltaPts >= 0 ? "+" : ""}${allyHpDeltaPts.toFixed(1)})  allyDeaths/fight ${before.allyDeathsPerFight.toFixed(2)} -> ${after.allyDeathsPerFight.toFixed(2)}${results[target.key][buildName][cls].flagged ? "  *** FLAGGED ***" : ""}`);
      }
    }
  }

  const payload = { generatedAt: new Date().toISOString(), n: N, seed: SEED, targets: TARGETS.map((t) => ({ key: t.key, spawn: t.spawn, L: t.L })), builds: BUILDS, results };
  if (OUT) { fs.writeFileSync(OUT, JSON.stringify(payload, null, 2)); console.log(`\nwrote ${OUT}`); }
}

main();
