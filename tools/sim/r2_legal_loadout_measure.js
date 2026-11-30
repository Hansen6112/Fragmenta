#!/usr/bin/env node
/*
 * FRAGMENTA -- r2_legal_loadout_measure.js (29 Nov, Tyler's own
 * instruction: "measure R2 the same way as R1 (legal loadouts on
 * enemies plus the standard harness), and any cell over 10 points
 * comes back").
 *
 * Mirrors r1_legal_loadout_measure.js's own discipline exactly, just on
 * the other holder: the SAME 3 legal builds (A/B/C -- real ITEM_DEFS
 * entries, one per slot, validated against EQUIP_SLOT_CAPACITY, no
 * hasEffect/hasSetTier monkeypatching) are equipped onto the TARGET
 * ENEMY itself instead of Kessa, via creature.equipment[slot] = item --
 * the same live-read property hasEffect/hasSetTier already consult for
 * any holder, confirmed directly (buildFightCreature already sets a
 * real creature.equipment object; no "recompute" step exists or is
 * needed for an enemy's RAW stats, since R2 only governs whether
 * EFFECT/SET registry entries dispatch for an enemy holder, not the
 * raw atk/def numbers a .bonuses sum would feed -- those already apply
 * to any enemy's auto-generated gear today, R2 or not, so swapping the
 * enemy's gear for a chosen legal loadout affects both the "before"
 * and "after" half of each cell identically and cancels out of the
 * delta).
 *
 * R1 and R3 stay OFF throughout -- isolates R2's own effect, the same
 * discipline R1's own measurement used (R2/R3 off while R1 was
 * toggled).
 *
 * Only the ANCHOR enemy (combat.enemies[0], the boss itself) gets the
 * chosen loadout; any escort (bandit_warlord's own as-spawned packmates)
 * keeps its ordinary auto-generated gear, same "one specific fighter,
 * not the whole roster" scope R1's own test used (only Kessa, not
 * Hadrian/the merc too).
 *
 *   node r2_legal_loadout_measure.js --n 1000 --seed 777 --out <file.json>
 */
const fs = require("fs");
const { buildSandbox, cellSeed, pickSeed } = require("./sim_common");

const args = process.argv.slice(2);
const argVal = (flag, def) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : def; };
const N = Number(argVal("--n", 1000));
const OUT = argVal("--out", null);
const TARGET_FILTER = argVal("--target", null);
const SEED = argVal("--seed", null) != null ? Number(argVal("--seed", null)) >>> 0 : pickSeed();
console.error(`seed: ${SEED}`);

// Same two targets r1_legal_loadout_measure.js settled on (29 Nov) --
// see that file's own header for why ("no genuine mid-level boss
// exists" / Arbitarius' own floor problem / bandit_warlord's 30-70%
// as-spawned band).
const TARGETS = [
  { key: "dregnar_ashvein_undergeared", spawn: "dregnar_ashvein", L: 30, spawnMode: "alone", gearFn: (sb) => (L, primary) => sb.gearForTierOffset(L, primary, -1) },
  { key: "bandit_warlord_undergeared", spawn: "bandit_warlord", L: 28, spawnMode: "asSpawned", gearFn: (sb) => (L, primary) => sb.gearForTierOffset(L, primary, -1) },
];

// The EXACT 3 builds r1_legal_loadout_measure.js uses -- same real
// items, same slots, same validation. Reused rather than re-designed:
// they already carry a realistic mix of R2a's own widened effects
// (Dragonslayer/Bleed Exploitation/Hunter's Instinct/Temporal Echo/
// Blessing of Valor/Commanding Presence/Foreseen Strike) and R2b's own
// widened incoming-mitigation/heal entries (Legion:4, Calming Presence,
// the Queen Carapace/defensive pieces), so putting them on the enemy
// instead of the ally exercises both halves of this session's R2
// build with no new design work.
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

function equipEnemyLoadout(enemyCreature, loadout) {
  enemyCreature.equipment = enemyCreature.equipment || {};
  for (const [slot, val] of Object.entries(loadout)) {
    enemyCreature.equipment[slot] = Array.isArray(val) ? val.slice() : val;
  }
}

function runCell(sb, cls, target, buildName, r2On, seed) {
  sb.seedRandom(seed);
  const COMBAT_UNIFY = sb.G("COMBAT_UNIFY");
  COMBAT_UNIFY.R1 = false;
  COMBAT_UNIFY.R2 = r2On;
  COMBAT_UNIFY.R3 = false;
  const loadout = buildName ? BUILDS[buildName] : null;
  const gearFn = target.gearFn(sb);
  let wins = 0, allyDeaths = 0, n = 0, roundsSum = 0, playerHpSum = 0, allyHpSum = 0, allyHpCells = 0;
  for (let i = 0; i < N; i++) {
    const r = sb.runFight({
      cls, L: target.L, spawn: target.spawn, party: true, spawnMode: target.spawnMode || "alone", gearFn,
      afterCombatStart: loadout ? (s) => { equipEnemyLoadout(s.combat.enemies[0].creatureObj, loadout); } : undefined,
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
  const sb = buildSandbox(false);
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
    for (const [buildName] of [...Object.entries(BUILDS), ["baseline_no_enemy_gear_swap", null]]) {
      results[target.key][buildName] = {};
      console.log(`\n-- ${target.key} / ${buildName} --`);
      for (const cls of CLASS_IDS) {
        const seed = cellSeed(SEED, `r2:${target.key}:${buildName}:${cls}`);
        const before = runCell(sb, cls, target, buildName === "baseline_no_enemy_gear_swap" ? null : buildName, false, seed);
        const after = runCell(sb, cls, target, buildName === "baseline_no_enemy_gear_swap" ? null : buildName, true, seed);
        const wrDeltaPoints = before.winRate != null && after.winRate != null ? (after.winRate - before.winRate) * 100 : null;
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
