#!/usr/bin/env node
/*
 * FRAGMENTA -- balance_gate.js (Phase 4 Step 4b: the gate harness, P4-4 +
 * P4-7, per fragmenta-combat-phase4-spec_1.md v0.4 §3 step 4b).
 *
 *   node tools/budget/balance_gate.js --n 150 [--out <file.json>] [--anchors id1,id2] [--classes warrior,scout] [--seed 4242]
 *
 * "The gate measures encounters as they spawn at each level, per P4-1."
 * -- P4-1's win-rate/death targets are keyed by ENCOUNTER CLASS (the
 * strongest member's danger class in the roster that actually spawns),
 * not by a fixed anchor-level pairing: the real, unmodified
 * rollEncounterGroup (setSpawnMode("asSpawned"), this file's default)
 * can occasionally roll a pack whose escort outranks its own anchor, so
 * a "Normal" anchor's own fights are binned into whichever encounterClass
 * each individual fight actually turned out to be, not a class assumed
 * from the anchor alone. Every (anchor, class) cell's own raw fights are
 * still kept too (the --out JSON's own `cells` array) for tracing a
 * specific anchor back to its own numbers.
 *
 * Per anchor: P4-4's reference party (player + Kessa + Hadrian + one
 * generic Mercenary at 72.5% quality -- sim_common.js's buildLegalParty)
 * is what's GATED against P4-1/P4-7; solo is run and reported alongside
 * (same n) but never gated, same "solo is reported, but isn't gated"
 * rule the spec's own step-4b text states. Both use the P4-9 "sensible
 * reference player" (runFightSensible), not a basic-attack-only loop --
 * today's only other harnesses (boss_sweep.js/plus3_run.js) deliberately
 * use nothing smarter than a basic attack (sim_common.js's own header
 * comment), which is exactly what P4-9 says needs fixing for a gate that
 * means anything.
 *
 * Death-with-retreat (P4-9's own closing paragraph): for every Boss and
 * World-boss encounterClass bucket, reports what fraction of fights
 * attempted a flee at all, and what fraction of ALL fights in that
 * bucket ended in a real, permanent death after having tried to flee
 * (deathWithRetreat) -- Tyler sets its own limit once these first
 * numbers are in; this harness only reports the number, never gates on
 * it.
 *
 * Gear (Tyler's 15 Dec correction, a gap in his own 14 Dec handoff):
 * P4-4 sets its targets against the EXPECTED-gear profile
 * (sim_common.js's gearExpected), not the best-in-tier one (gearFor) --
 * "better gear is meant to beat the target, not define it." Both calls
 * below now pass gearFn: gearExpected explicitly, same as boss_sweep.js
 * already does for its own "expected" gearMode cells.
 *
 * 17 Dec handoff, item 3: for every world_boss-dangerClass anchor
 * (known statically from the Codex, not from how a fight actually
 * spawned), an extra pass runs the same (anchor, class, L) cell
 * through Build C (sim_common.js's buildC -- the spec's own "strongest
 * legal party", P4-4) and reports its win rate alongside the normal
 * expected-gear gate line, flagged if >=90% (the spec's own world-boss
 * ceiling rule) -- same discipline as tools/budget/solve.js's own
 * ceiling pass. Report only, never gated: this doesn't feed the P4-1
 * win-rate/death gate at all.
 */
const fs = require("fs");
const path = require("path");
const { buildSandbox, pickSeed, cellSeed } = require("../sim/sim_common");

const args = process.argv.slice(2);
const argVal = (flag, def) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : def; };
const N = Number(argVal("--n", 150));
const OUT = argVal("--out", null);
const ANCHORS_FILTER = argVal("--anchors", null); // comma list, for a quick smoke run
const CLASSES_FILTER = argVal("--classes", null); // comma list
const SEED = argVal("--seed", null) != null ? Number(argVal("--seed", null)) >>> 0 : pickSeed();
console.error(`seed: ${SEED}`);

// P4-1's own table (danger-class win-rate band + per-fight death ceilings,
// measured on won-or-fled fights -- a loss outside a dungeon is game
// over, so a lost fight's own deaths don't count toward these targets,
// same convention Phase 4a's own §5 measurement split by outcome
// (52dce53)). P4-4's own "±5pt tolerance" pads the win-rate band on
// both ends before a cell is judged a real miss, not a sampling wobble.
const GATE_TABLE = {
  normal: { winMin: 0.92, winMax: 0.98, mercMax: 0.02, compMax: 0.005 },
  elite: { winMin: 0.75, winMax: 0.90, mercMax: 0.05, compMax: 0.01 },
  boss: { winMin: 0.50, winMax: 0.75, mercMax: 0.15, compMax: 0.03 },
  world_boss: { winMin: 0.25, winMax: 0.50, mercMax: 0.30, compMax: 0.05 },
};
const WIN_TOLERANCE = 0.05; // P4-4
const FLOOR_MIN_WIN = 0.10; // P4-7: no fight (cell) ever 0%, floor >=10%
// 17 Dec handoff, item 3: world bosses stay below 90% against Build C
// (the real strongest legal party) -- same threshold solve.js's own
// ceiling pass uses.
const WORLD_BOSS_CEILING = 0.90;

// Same median-of-own-levelRange-or-flat-rarity-band convention
// boss_sweep.js's own levelFor already uses, for "a representative
// level" to fight this anchor at -- duplicated here rather than shared,
// matching that file's own precedent of a small per-harness helper
// rather than growing sim_common.js's own surface for a 4-line formula.
function levelFor(sb, id) {
  const t = sb.BESTIARY[id];
  if (t.levelRange) return Math.round((t.levelRange[0] + t.levelRange[1]) / 2);
  const SPAWN_RARITIES = sb.G("SPAWN_RARITIES");
  const r = SPAWN_RARITIES[t.spawnRarity || "common"];
  return Math.round((r.levelMin + Math.min(r.levelMax, 25)) / 2);
}

function eligibleAnchors(sb) {
  let ids = Object.entries(sb.BESTIARY)
    .filter(([, t]) => !t.scriptedOnly && !t.friendly && !t.special && !t.statsAreFinal)
    .map(([id]) => id);
  if (ANCHORS_FILTER) {
    const want = new Set(ANCHORS_FILTER.split(",").map((s) => s.trim()));
    ids = ids.filter((id) => want.has(id));
  }
  return ids;
}

function newBucket() {
  return {
    n: 0, wins: 0,
    nWonOrFled: 0, companionDeathsWonOrFled: 0, mercenaryDeathsWonOrFled: 0,
    nLost: 0, companionDeathsLost: 0, mercenaryDeathsLost: 0,
    resolveLostSum: 0, roundsSum: 0, playerHpSum: 0, allyHpSum: 0, allyHpN: 0,
    injuryGroups: {}, fledAttempted: 0, deathWithRetreat: 0,
    // 17 Dec handoff, item 4: status-attribution counters (prep for 4e,
    // report only -- see sim_common.js's own header comment for exactly
    // what each field means and how it's read).
    shockedApplications: 0, shockedRoundsLost: 0, healingSum: 0, healingMax: 0,
  };
}

function foldFight(bucket, r) {
  bucket.n++;
  if (r.won) bucket.wins++;
  if (r.fledAttempted) bucket.fledAttempted++;
  if (r.deathWithRetreat) bucket.deathWithRetreat++;
  // Phase 4a §5 convention: a loss outside a dungeon is game over, so its
  // own ally deaths don't count toward the per-fight targets -- split the
  // same way sim_common.js's own runCell (via tools/sim/plus3_run.js /
  // boss_sweep.js) already does. "Won or fled" = anything that isn't a
  // true, permanent defeat (r.diedThisFight) -- a successful flee counts
  // as neither a win nor a loss for THIS split, but still isn't a death,
  // so it folds into the "won or fled" side, matching the spec's own
  // "won or fled" framing (a fled fight cost no ally their life either).
  if (!r.diedThisFight) {
    bucket.nWonOrFled++;
    bucket.companionDeathsWonOrFled += r.companionDeaths;
    bucket.mercenaryDeathsWonOrFled += r.mercenaryDeaths;
  } else {
    bucket.nLost++;
    bucket.companionDeathsLost += r.companionDeaths;
    bucket.mercenaryDeathsLost += r.mercenaryDeaths;
  }
  bucket.resolveLostSum += r.resolveLost;
  bucket.roundsSum += r.rounds;
  bucket.playerHpSum += r.playerHpFrac;
  if (r.allyHpFrac != null) { bucket.allyHpSum += r.allyHpFrac; bucket.allyHpN++; }
  for (const [g, c] of Object.entries(r.injuryGroups || {})) bucket.injuryGroups[g] = (bucket.injuryGroups[g] || 0) + c;
  for (const [g, c] of Object.entries(r.allyInjuryGroups || {})) bucket.injuryGroups[g] = (bucket.injuryGroups[g] || 0) + c;
  const sc = r.statusCounters;
  if (sc) {
    bucket.shockedApplications += sc.shockedApplications;
    bucket.shockedRoundsLost += sc.shockedRoundsLost;
    bucket.healingSum += sc.healingTotal;
    bucket.healingMax = Math.max(bucket.healingMax, sc.healingMax);
  }
}

function summarizeBucket(b) {
  if (!b.n) return null;
  return {
    n: b.n,
    winRate: b.wins / b.n,
    companionDeathsPerFightWonOrFled: b.nWonOrFled ? b.companionDeathsWonOrFled / b.nWonOrFled : null,
    mercenaryDeathsPerFightWonOrFled: b.nWonOrFled ? b.mercenaryDeathsWonOrFled / b.nWonOrFled : null,
    companionDeathsPerFightLost: b.nLost ? b.companionDeathsLost / b.nLost : null,
    mercenaryDeathsPerFightLost: b.nLost ? b.mercenaryDeathsLost / b.nLost : null,
    nWonOrFled: b.nWonOrFled, nLost: b.nLost,
    resolveLostPerFight: b.resolveLostSum / b.n,
    roundsAvg: b.roundsSum / b.n,
    playerHpFracAvg: b.playerHpSum / b.n,
    allyHpFracAvg: b.allyHpN ? b.allyHpSum / b.allyHpN : null,
    injuryGroups: b.injuryGroups,
    fledAttemptedRate: b.fledAttempted / b.n,
    deathWithRetreatRate: b.deathWithRetreat / b.n,
    // 17 Dec handoff, item 4 -- see sim_common.js's own header comment.
    shockedApplicationsPerFight: b.shockedApplications / b.n,
    shockedRoundsLostPerFight: b.shockedRoundsLost / b.n,
    healingPerFight: b.healingSum / b.n,
    largestSingleHeal: b.healingMax,
  };
}

function gateVerdict(encounterClass, summary) {
  const target = GATE_TABLE[encounterClass];
  if (!target || !summary) return null;
  const winLow = target.winMin - WIN_TOLERANCE, winHigh = target.winMax + WIN_TOLERANCE;
  const winOk = summary.winRate >= winLow && summary.winRate <= winHigh;
  const mercOk = summary.mercenaryDeathsPerFightWonOrFled == null || summary.mercenaryDeathsPerFightWonOrFled <= target.mercMax;
  const compOk = summary.companionDeathsPerFightWonOrFled == null || summary.companionDeathsPerFightWonOrFled <= target.compMax;
  return { pass: winOk && mercOk && compOk, winOk, mercOk, compOk, target, winLow, winHigh };
}

async function main() {
  const sb = buildSandbox(true);
  const anchors = eligibleAnchors(sb);
  const classes = CLASSES_FILTER ? CLASSES_FILTER.split(",").map((s) => s.trim()) : sb.CLASS_IDS;

  const partyBuckets = {}; // encounterClass -> bucket (what's gated)
  const soloBuckets = {}; // encounterClass -> bucket (reported, never gated)
  const cells = [];
  const floorViolations = [];
  // 17 Dec handoff, item 3: id -> { L, perClass: {cls: winRate} } for
  // every world_boss-dangerClass anchor (known statically from the
  // Codex, below, not from how any individual fight happened to spawn)
  // -- report only, see the header comment's own item-3 paragraph.
  const worldBossCeilingByAnchor = {};

  for (const id of anchors) {
    const L = levelFor(sb, id);
    const isWorldBoss = sb.BESTIARY[id].dangerClass === "world_boss";
    if (isWorldBoss) worldBossCeilingByAnchor[id] = { L, perClass: {} };
    for (const cls of classes) {
      const key = `${id}:${cls}`;
      sb.seedRandom(cellSeed(SEED, key));
      const partyCellByClass = {}, soloCellByClass = {};
      let partyWins = 0, soloWins = 0;
      for (let i = 0; i < N; i++) {
        const rp = sb.runFightSensible({ cls, L, spawn: id, party: true, spawnMode: "asSpawned", maxRounds: 100, gearFn: (lvl, primary) => sb.gearExpected(lvl, primary) });
        if (rp) {
          const ec = rp.encounterClass || "normal";
          (partyBuckets[ec] = partyBuckets[ec] || newBucket());
          foldFight(partyBuckets[ec], rp);
          (partyCellByClass[ec] = partyCellByClass[ec] || newBucket());
          foldFight(partyCellByClass[ec], rp);
          if (rp.won) partyWins++;
        }
        const rs = sb.runFightSensible({ cls, L, spawn: id, party: false, spawnMode: "asSpawned", maxRounds: 100, gearFn: (lvl, primary) => sb.gearExpected(lvl, primary) });
        if (rs) {
          const ec = rs.encounterClass || "normal";
          (soloBuckets[ec] = soloBuckets[ec] || newBucket());
          foldFight(soloBuckets[ec], rs);
          (soloCellByClass[ec] = soloCellByClass[ec] || newBucket());
          foldFight(soloCellByClass[ec], rs);
          if (rs.won) soloWins++;
        }
      }
      const partyWinRate = N ? partyWins / N : null;
      if (partyWinRate != null && partyWinRate < FLOOR_MIN_WIN) {
        floorViolations.push({ anchor: id, cls, L, partyWinRate });
      }
      cells.push({
        anchor: id, cls, L,
        party: Object.fromEntries(Object.entries(partyCellByClass).map(([ec, b]) => [ec, summarizeBucket(b)])),
        solo: Object.fromEntries(Object.entries(soloCellByClass).map(([ec, b]) => [ec, summarizeBucket(b)])),
      });
      if (isWorldBoss) {
        sb.seedRandom(cellSeed(SEED, `${key}:buildc-ceiling`));
        let buildCWins = 0, buildCTotal = 0;
        for (let i = 0; i < N; i++) {
          const r = sb.runFightSensible({ cls, L, spawn: id, spawnMode: "asSpawned", maxRounds: 100, useBuildC: true });
          if (!r) continue;
          buildCTotal++;
          if (r.won) buildCWins++;
        }
        worldBossCeilingByAnchor[id].perClass[cls] = buildCTotal ? buildCWins / buildCTotal : null;
      }
    }
  }

  const worldBossCeilingReport = Object.entries(worldBossCeilingByAnchor).map(([id, { L, perClass }]) => {
    const rates = Object.values(perClass).filter((v) => v != null).sort((a, b) => a - b);
    const med = rates.length ? rates[Math.floor((rates.length - 1) / 2)] : null;
    return { anchor: id, L, perClass, median: med, ceilingFlag: med != null && med >= WORLD_BOSS_CEILING };
  });

  // 17 Dec handoff, item 4: Heated Mist's own damage share + killing-
  // blow/fade rate. Burning is generic (many sources), and nothing in
  // js/ records which creature inflicted a given status -- so this is
  // the ONLY way to be sure every burning tick in a fight came from
  // Heated Mist and nothing else: pin the variant (forceVariant, same
  // technique boss_sweep.js's own "variant_ancientSkrelDrak_heatedmist"
  // cell already uses) and fight it alone, one anchor, every class.
  // Report only -- see sim_common.js's own header comment.
  const HEATED_MIST_ANCHOR = "ancientSkrelDrak";
  const heatedMistL = levelFor(sb, HEATED_MIST_ANCHOR);
  let heatedMistBurningSum = 0, heatedMistTotalSum = 0, heatedMistFights = 0, heatedMistKillingBlows = 0, heatedMistFades = 0;
  for (const cls of classes) {
    sb.seedRandom(cellSeed(SEED, `${HEATED_MIST_ANCHOR}:${cls}:heated-mist`));
    for (let i = 0; i < N; i++) {
      const r = sb.runFightSensible({ cls, L: heatedMistL, spawn: HEATED_MIST_ANCHOR, forceVariant: "heated_mist", spawnMode: "alone", maxRounds: 100, gearFn: (lvl, primary) => sb.gearExpected(lvl, primary) });
      if (!r) continue;
      heatedMistFights++;
      heatedMistBurningSum += r.statusCounters.burningDamage;
      heatedMistTotalSum += r.statusCounters.totalIncomingDamage;
      if (r.statusCounters.burningKillingBlow) heatedMistKillingBlows++;
      if (r.statusCounters.burningFade) heatedMistFades++;
    }
  }
  const heatedMistReport = {
    anchor: HEATED_MIST_ANCHOR, L: heatedMistL, fights: heatedMistFights,
    damageShare: heatedMistTotalSum > 0 ? heatedMistBurningSum / heatedMistTotalSum : null,
    killingBlowRate: heatedMistFights ? heatedMistKillingBlows / heatedMistFights : null,
    fadeRate: heatedMistFights ? heatedMistFades / heatedMistFights : null,
  };

  const summary = {};
  for (const ec of Object.keys(GATE_TABLE)) {
    const partySummary = summarizeBucket(partyBuckets[ec]);
    const soloSummary = summarizeBucket(soloBuckets[ec]);
    summary[ec] = {
      party: partySummary, solo: soloSummary,
      gate: gateVerdict(ec, partySummary),
    };
  }

  const payload = {
    generatedAt: new Date().toISOString(), n: N, seed: SEED,
    anchorsConsidered: anchors.length, classes,
    summary, floorViolations, cells, worldBossCeiling: worldBossCeilingReport, heatedMist: heatedMistReport,
  };

  console.log(`anchors considered: ${anchors.length}, classes: ${classes.join(", ")}, n per cell: ${N}`);
  console.log("");
  for (const ec of Object.keys(GATE_TABLE)) {
    const row = summary[ec];
    if (!row.party) { console.log(`${ec.padEnd(11)}  (no fights spawned this class)`); continue; }
    const g = row.gate;
    const tag = g.pass ? "PASS" : "FAIL";
    console.log(
      `${ec.padEnd(11)}  ${tag}  win=${(row.party.winRate * 100).toFixed(1)}%` +
      ` (target ${(g.target.winMin * 100).toFixed(0)}-${(g.target.winMax * 100).toFixed(0)}%, ±5)` +
      `  merc/fight=${row.party.mercenaryDeathsPerFightWonOrFled == null ? "n/a" : row.party.mercenaryDeathsPerFightWonOrFled.toFixed(3)} (≤${g.target.mercMax})` +
      `  comp/fight=${row.party.companionDeathsPerFightWonOrFled == null ? "n/a" : row.party.companionDeathsPerFightWonOrFled.toFixed(3)} (≤${g.target.compMax})` +
      `  solo win=${row.solo ? (row.solo.winRate * 100).toFixed(1) + "%" : "n/a"}`
    );
    if (ec === "boss" || ec === "world_boss") {
      console.log(`             death-with-retreat rate: ${(row.party.deathWithRetreatRate * 100).toFixed(1)}% (fled attempted: ${(row.party.fledAttemptedRate * 100).toFixed(1)}%) -- reported only, no gate yet (Tyler sets the limit)`);
    }
    // 17 Dec handoff, item 4: Shocked + healing counters, every
    // dangerClass -- prep for 4e, report only, no gate.
    console.log(`             Shocked: ${row.party.shockedApplicationsPerFight.toFixed(2)} application(s)/fight, ${row.party.shockedRoundsLostPerFight.toFixed(2)} round(s)/fight lost to it (player only -- see sim_common.js's own header comment on why an ally's own Shocked never reduces the ally's own to-hit roll today)`);
    console.log(`             Healing: ${row.party.healingPerFight.toFixed(1)}/fight, largest single heal ${row.party.largestSingleHeal.toFixed(0)}`);
  }
  console.log("");
  console.log(`P4-7 floor (every cell's own party win rate >= ${(FLOOR_MIN_WIN * 100).toFixed(0)}%): ${floorViolations.length} violation(s)`);
  if (floorViolations.length) {
    for (const v of floorViolations.slice(0, 20)) console.log(`  ${v.anchor} (${v.cls}, L${v.L}): ${(v.partyWinRate * 100).toFixed(1)}%`);
    if (floorViolations.length > 20) console.log(`  ... and ${floorViolations.length - 20} more`);
  }

  // 17 Dec handoff, item 3: world_boss Build C ceiling, report only --
  // see the header comment's own item-3 paragraph.
  if (worldBossCeilingReport.length) {
    const flagged = worldBossCeilingReport.filter((r) => r.ceilingFlag);
    console.log("");
    console.log(`Build C ceiling, world_boss anchors (median class win rate against the strongest legal party; flagged if >= ${(WORLD_BOSS_CEILING * 100).toFixed(0)}%, per the spec's own rule -- report only, not gated): ${worldBossCeilingReport.length} anchor(s), ${flagged.length} flagged`);
    for (const r of worldBossCeilingReport) {
      console.log(`  ${r.anchor.padEnd(24)} L${r.L}  median=${r.median != null ? (r.median * 100).toFixed(0) : "?"}%${r.ceilingFlag ? "  *** FLAGGED ***" : ""}`);
    }
  }

  // 17 Dec handoff, item 4: Heated Mist's own damage share + killing-
  // blow/fade rate, report only -- see the header comment's own item-4
  // paragraph and sim_common.js's own header comment.
  console.log("");
  console.log(`Heated Mist (${heatedMistReport.anchor}, L${heatedMistReport.L}, ${heatedMistReport.fights} fights, variant pinned, fought alone): damage share ${heatedMistReport.damageShare != null ? (heatedMistReport.damageShare * 100).toFixed(1) + "%" : "n/a"} of total incoming damage, killing blow in ${heatedMistReport.killingBlowRate != null ? (heatedMistReport.killingBlowRate * 100).toFixed(1) + "%" : "n/a"} of fights, fade in ${heatedMistReport.fadeRate != null ? (heatedMistReport.fadeRate * 100).toFixed(1) + "%" : "n/a"} of fights -- report only, no gate`);

  if (OUT) {
    fs.writeFileSync(OUT, JSON.stringify(payload, null, 2));
    console.log(`\nwrote ${OUT} (${cells.length} cells)`);
  }
}

if (require.main === module) main();

// Exported for tools/tests/phase4_status_attribution_ledger.js's own
// assertion that the gate's aggregation reads sim_common.js's
// statusCounters correctly (17 Dec handoff, item 4) -- nothing else in
// this file needs these outside main()'s own direct calls above.
module.exports = { newBucket, foldFight, summarizeBucket };
