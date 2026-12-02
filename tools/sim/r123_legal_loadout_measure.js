#!/usr/bin/env node
/*
 * FRAGMENTA -- r123_legal_loadout_measure.js (Phase 2 closing
 * measurement, 1 Dec, Tyler's own instruction item 4: "the closing
 * measurement with R1 + R2 + R3 all on together: legal loadouts
 * (allies and enemies) and the standard harness. Any cell over 10
 * points goes to Tyler.").
 *
 * Mirrors r1_legal_loadout_measure.js's and r2_legal_loadout_measure.js's
 * own discipline exactly, combined: the SAME 3 legal builds (A/B/C --
 * real ITEM_DEFS entries, one per slot, validated against
 * EQUIP_SLOT_CAPACITY, no hasEffect/hasSetTier monkeypatching) are
 * equipped onto BOTH Kessa (the ally, via afterParty) AND the target
 * enemy itself (via afterCombatStart) in the SAME fight -- r1's own
 * hook and r2's own hook compose with no new plumbing, confirmed
 * directly in sim_common.js's runFight (both opts are independent,
 * already both wired into the same function). R1, R2 and R3 were each
 * already measured alone (r1_legal_loadout_measure.js,
 * r2_legal_loadout_measure.js, r3_forced_stack_measure.js) -- this is
 * the one new comparison Tyler actually asked for: all three ON
 * together vs. all three OFF, not any one in isolation.
 *
 * Same two targets the R1/R2 measurements settled on (see
 * r1_legal_loadout_measure.js's own header for the full "no genuine
 * mid-level boss exists" reasoning) -- unchanged here, reused as-is.
 *
 *   node r123_legal_loadout_measure.js --n 1000 --seed 777 --out <file.json>
 */
const fs = require("fs");
const { buildSandbox, cellSeed, pickSeed } = require("./sim_common");

const args = process.argv.slice(2);
const argVal = (flag, def) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : def; };
const N = Number(argVal("--n", 1000));
const OUT = argVal("--out", null);
const TARGET_FILTER = argVal("--target", null);
// 1 Dec (Tyler's own correction): DAMAGE_TYPES_V2 has been the live
// configuration since 13 Nov -- this script used to hardcode
// buildSandbox(false) (switch off), same mistake r1/r2's own scripts
// made, so every r123 measurement was run against a configuration
// nobody actually plays. --switch on|off, default off to match
// boss_sweep.js/plus3_run.js's own existing CLI convention -- callers
// measuring the real game pass --switch on explicitly.
const SWITCH = argVal("--switch", "off");
// 2 Dec (Tyler's own instruction, Phase 4 notes): the "strongest legal
// ally build" number needs the SAME 3 builds on Kessa alone, with
// Dregnar/bandit_warlord left in their own real gear -- not the
// both-holders scenario this script's own header already flags as
// "never happens in play" (Tyler's 1 Dec ruling on the Dregnar
// finding). --ally-only skips the afterCombatStart (enemy-equip) hook
// below entirely; the ally-equip half is unchanged.
const ALLY_ONLY = args.includes("--ally-only");
const SEED = argVal("--seed", null) != null ? Number(argVal("--seed", null)) >>> 0 : pickSeed();
console.error(`seed: ${SEED}`);

const TARGETS = [
  { key: "dregnar_ashvein_undergeared", spawn: "dregnar_ashvein", L: 30, spawnMode: "alone", gearFn: (sb) => (L, primary) => sb.gearForTierOffset(L, primary, -1) },
  { key: "bandit_warlord_undergeared", spawn: "bandit_warlord", L: 28, spawnMode: "asSpawned", gearFn: (sb) => (L, primary) => sb.gearForTierOffset(L, primary, -1) },
];

// The exact 3 builds r1/r2's own measurements use -- see
// r1_legal_loadout_measure.js's own header for the full per-build
// rationale. Reused unchanged: putting the SAME build on both holders
// at once exercises R1's ally-widening and R2's enemy-widening against
// each other in the one place they can actually interact (a shared
// fight), not just side by side.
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

function equipAllyLoadout(sb, kessa, L, loadout) {
  for (const [slot, val] of Object.entries(loadout)) {
    if (slot === "trinkets") kessa.equipment.trinkets = val.slice();
    else kessa.equipment[slot] = val;
  }
  sb.G("recomputeAllyStats")(kessa, L);
}

function equipEnemyLoadout(enemyCreature, loadout) {
  enemyCreature.equipment = enemyCreature.equipment || {};
  for (const [slot, val] of Object.entries(loadout)) {
    enemyCreature.equipment[slot] = Array.isArray(val) ? val.slice() : val;
  }
}

function runCell(sb, cls, target, buildName, switchesOn, seed) {
  sb.seedRandom(seed);
  const COMBAT_UNIFY = sb.G("COMBAT_UNIFY");
  COMBAT_UNIFY.R1 = switchesOn;
  COMBAT_UNIFY.R2 = switchesOn;
  COMBAT_UNIFY.R3 = switchesOn;
  const loadout = buildName ? BUILDS[buildName] : null;
  const gearFn = target.gearFn(sb);
  let wins = 0, allyDeaths = 0, n = 0, roundsSum = 0, playerHpSum = 0, allyHpSum = 0, allyHpCells = 0;
  for (let i = 0; i < N; i++) {
    const r = sb.runFight({
      cls, L: target.L, spawn: target.spawn, party: true, spawnMode: target.spawnMode || "alone", gearFn,
      afterParty: loadout ? (s) => {
        const kessa = s.party.find((a) => a.defId === "kessa");
        equipAllyLoadout(sb, kessa, target.L, loadout);
      } : undefined,
      afterCombatStart: loadout && !ALLY_ONLY ? (s) => { equipEnemyLoadout(s.combat.enemies[0].creatureObj, loadout); } : undefined,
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
  const sb = buildSandbox(SWITCH === "on"); // 1 Dec: was hardcoded false -- see SWITCH's own header comment above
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
    for (const [buildName] of [...Object.entries(BUILDS), ["baseline_no_gear_swap", null]]) {
      results[target.key][buildName] = {};
      console.log(`\n-- ${target.key} / ${buildName} --`);
      for (const cls of CLASS_IDS) {
        const seed = cellSeed(SEED, `r123:${target.key}:${buildName}:${cls}`);
        const before = runCell(sb, cls, target, buildName === "baseline_no_gear_swap" ? null : buildName, false, seed);
        const after = runCell(sb, cls, target, buildName === "baseline_no_gear_swap" ? null : buildName, true, seed);
        const wrDeltaPoints = before.winRate != null && after.winRate != null ? (after.winRate - before.winRate) * 100 : null;
        const allyHpDeltaPts = before.meanAllyHpPct != null && after.meanAllyHpPct != null ? after.meanAllyHpPct - before.meanAllyHpPct : null;
        const allyDeathsDelta = before.allyDeathsPerFight != null && after.allyDeathsPerFight != null ? after.allyDeathsPerFight - before.allyDeathsPerFight : null;
        const secondaryFlagged = (allyHpDeltaPts != null && Math.abs(allyHpDeltaPts) > 10) || (allyDeathsDelta != null && Math.abs(allyDeathsDelta) > 0.5);
        results[target.key][buildName][cls] = { before, after, wrDeltaPoints, allyHpDeltaPts, allyDeathsDelta, flagged: (wrDeltaPoints != null && Math.abs(wrDeltaPoints) > 10) || secondaryFlagged };
        console.log(`  ${cls.padEnd(12)} winRate ${(before.winRate * 100).toFixed(1)}% -> ${(after.winRate * 100).toFixed(1)}%  (delta ${wrDeltaPoints >= 0 ? "+" : ""}${wrDeltaPoints.toFixed(1)} pts)  allyHP% ${before.meanAllyHpPct.toFixed(1)} -> ${after.meanAllyHpPct.toFixed(1)} (${allyHpDeltaPts >= 0 ? "+" : ""}${allyHpDeltaPts.toFixed(1)})  allyDeaths/fight ${before.allyDeathsPerFight.toFixed(2)} -> ${after.allyDeathsPerFight.toFixed(2)}${results[target.key][buildName][cls].flagged ? "  *** FLAGGED ***" : ""}`);
      }
    }
  }

  const payload = { generatedAt: new Date().toISOString(), switch: SWITCH, allyOnly: ALLY_ONLY, n: N, seed: SEED, targets: TARGETS.map((t) => ({ key: t.key, spawn: t.spawn, L: t.L })), builds: BUILDS, results };
  if (OUT) { fs.writeFileSync(OUT, JSON.stringify(payload, null, 2)); console.log(`\nwrote ${OUT}`); }
}

main();
