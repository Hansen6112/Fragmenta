#!/usr/bin/env node
/*
 * FRAGMENTA -- plus3_run.js (Damage Types Step 4 reconstruction; see
 * sim_common.js's own header). Dregnar Ashvein + Arbitarius Commander,
 * 5 classes, 3 gear tiers, legal full party (player+Kessa+Hadrian+1
 * merc) -- task #56's own documented roster/party.
 *
 * Dregnar is fought via startCombat(state, "dregnar_ashvein", 30) per
 * his own BESTIARY entry's testing-note comment (no levelRange of his
 * own -- special:true, scripted). Arbitarius Commander's levelRange is
 * [28,30], center 29.
 *
 * "3 gear tiers": undocumented beyond the name in every surviving doc
 * (see sim_common.js's gearForTierOffset comment) -- reconstructed as
 * one level-band below / at-level / one level-band above the target's
 * own gear tier. Flagged as a reconstruction judgment call, not an
 * assertion of the original's own tier definitions.
 *
 * R1 measurement re-do (28 Nov, Tyler's own request item 2): --r1 on|off
 * toggles COMBAT_UNIFY.R1 (default off, unchanged from before this
 * flag existed) -- a SEPARATE switch from --switch, which has always
 * meant DAMAGE_TYPES_V2 here, not R1. --gear tiers|expected selects
 * between GEAR_TIERS' own 3-tier raw-stat-best sweep (default,
 * unchanged) and gearExpected (sim_common.js/tools/expectedgear.js) --
 * the median-scoring item per slot, so set/effect gear (what R1/R2/R3
 * actually touch) has a real chance to show up, instead of the
 * raw-stat-best picker that never once selects it. In --gear expected
 * mode GEAR_TIERS collapses to a single "expected" tier (no
 * offset-based sweep -- gearExpected has no tier-offset concept of its
 * own, it just reads the target's own natural gearTier(L)).
 *
 *   node plus3_run.js --switch off|on --r1 off|on --gear tiers|expected --n 1000 --out <file.json>
 */
const fs = require("fs");
const { buildSandbox, cellSeed, pickSeed } = require("./sim_common");

const args = process.argv.slice(2);
const argVal = (flag, def) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : def; };
const SWITCH = argVal("--switch", "off");
const R1 = argVal("--r1", "off");
const R2 = argVal("--r2", "off");
const R3 = argVal("--r3", "off");
const GEAR_MODE = argVal("--gear", "tiers");
const N = Number(argVal("--n", 200));
const OUT = argVal("--out", null);
// See boss_sweep.js's own comment on SEED/cellSeed -- same convention,
// one master seed per run, one derived sub-seed per cell, both recorded.
const SEED = argVal("--seed", null) != null ? Number(argVal("--seed", null)) >>> 0 : pickSeed();
console.error(`seed: ${SEED}`);

const TARGETS = [
  { key: "dregnar_ashvein", spawn: "dregnar_ashvein", L: 30 },
  { key: "arbitarius_commander", spawn: "arbitarius_commander", L: 29 },
];
const GEAR_TIERS = [
  { key: "undergeared", offset: -1 },
  { key: "normal", offset: 0 },
  { key: "overgeared", offset: 1 },
];
// --gear expected: a single "expected" tier, gearExpected's own median
// pick at the target's natural gearTier(L) -- no offset sweep, since
// gearExpected doesn't have an offset concept (see sim_common.js).
const GEAR_TIERS_EXPECTED = [{ key: "expected", offset: null }];

function runCell(sb, cls, L, spawn, gearFn, key) {
  const seed = cellSeed(SEED, key);
  sb.seedRandom(seed);
  let wins = 0, allyDeaths = 0, n = 0, roundsSum = 0, playerHpSum = 0, allyHpSum = 0, allyHpCells = 0;
  // Phase 4 4a §5: same companion/mercenary split, Resolve lost, and ally
  // injury tally sim_common.js's own runCell (boss_sweep.js's) carries.
  // Bugfix (12 Dec, Tyler): same split-by-outcome as sim_common.js's own
  // runCell -- a loss outside a dungeon is game over, so those ally
  // deaths don't count toward the problem 4a targets.
  let companionDeaths = 0, mercenaryDeaths = 0, resolveLost = 0;
  let nWonOrFled = 0, companionDeathsWonOrFled = 0, mercenaryDeathsWonOrFled = 0;
  let nLost = 0, companionDeathsLost = 0, mercenaryDeathsLost = 0;
  const injuryTotals = {};
  const allyInjuryTotals = {};
  for (let i = 0; i < N; i++) {
    const r = sb.runFight({ cls, L, spawn, party: true, spawnMode: "alone", gearFn });
    if (!r) continue;
    n++;
    wins += r.won ? 1 : 0;
    allyDeaths += r.allyDeaths;
    companionDeaths += r.companionDeaths || 0;
    mercenaryDeaths += r.mercenaryDeaths || 0;
    resolveLost += r.resolveLost || 0;
    if (r.won) {
      nWonOrFled++;
      companionDeathsWonOrFled += r.companionDeaths || 0;
      mercenaryDeathsWonOrFled += r.mercenaryDeaths || 0;
    } else {
      nLost++;
      companionDeathsLost += r.companionDeaths || 0;
      mercenaryDeathsLost += r.mercenaryDeaths || 0;
    }
    roundsSum += r.rounds;
    playerHpSum += r.playerHpFrac;
    if (r.allyHpFrac != null) { allyHpSum += r.allyHpFrac; allyHpCells++; }
    for (const [g, c] of Object.entries(r.injuryGroups)) injuryTotals[g] = (injuryTotals[g] || 0) + c;
    for (const [g, c] of Object.entries(r.allyInjuryGroups || {})) allyInjuryTotals[g] = (allyInjuryTotals[g] || 0) + c;
  }
  return {
    n, winRate: n ? wins / n : null, allyDeathsPerFight: n ? allyDeaths / n : null, injuryTotals,
    companionDeathsPerFight: n ? companionDeaths / n : null,
    mercenaryDeathsPerFight: n ? mercenaryDeaths / n : null,
    resolveLostPerFight: n ? resolveLost / n : null,
    allyInjuryTotals,
    companionDeathsPerFightWonOrFled: nWonOrFled ? companionDeathsWonOrFled / nWonOrFled : null,
    mercenaryDeathsPerFightWonOrFled: nWonOrFled ? mercenaryDeathsWonOrFled / nWonOrFled : null,
    companionDeathsPerFightLost: nLost ? companionDeathsLost / nLost : null,
    mercenaryDeathsPerFightLost: nLost ? mercenaryDeathsLost / nLost : null,
    nWonOrFled, nLost,
    meanRounds: n ? roundsSum / n : null,
    meanPlayerHpPct: n ? (playerHpSum / n) * 100 : null,
    meanAllyHpPct: allyHpCells ? (allyHpSum / allyHpCells) * 100 : null,
    seed,
  };
}

function main() {
  const sb = buildSandbox(SWITCH === "on");
  sb.G("COMBAT_UNIFY").R1 = R1 === "on";
  sb.G("COMBAT_UNIFY").R2 = R2 === "on";
  sb.G("COMBAT_UNIFY").R3 = R3 === "on";
  const gearTiers = GEAR_MODE === "expected" ? GEAR_TIERS_EXPECTED : GEAR_TIERS;
  const results = {};
  for (const t of TARGETS) {
    for (const tier of gearTiers) {
      const gearFn = GEAR_MODE === "expected" ? (L, primary) => sb.gearExpected(L, primary) : (L, primary) => sb.gearForTierOffset(L, primary, tier.offset);
      for (const cls of sb.CLASS_IDS) {
        const key = `${t.key}:${tier.key}:${cls}`;
        results[key] = runCell(sb, cls, t.L, t.spawn, gearFn, key);
        results[key].L = t.L;
      }
    }
  }
  const payload = { generatedAt: new Date().toISOString(), switch: SWITCH, r1: R1, r2: R2, r3: R3, gearMode: GEAR_MODE, n: N, seed: SEED, results };
  const text = JSON.stringify(payload, null, 2);
  if (OUT) { fs.writeFileSync(OUT, text); console.log(`wrote ${OUT} (${Object.keys(results).length} cells)`); }
  else console.log(text);
}

main();
