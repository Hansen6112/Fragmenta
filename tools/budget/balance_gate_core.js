/*
 * FRAGMENTA -- balance_gate.js's own per-(anchor,class) cell runner and
 * bucket-folding helpers, split out (17 Dec run-cost item) so
 * balance_gate_worker.js (worker_threads entry point) can share them
 * verbatim instead of duplicating them. Pure/sandbox-driven functions
 * only -- no CLI parsing, no console output, no worker orchestration;
 * those stay in balance_gate.js.
 *
 * newBucket/foldFight/summarizeBucket/GATE_TABLE/WIN_TOLERANCE/
 * FLOOR_MIN_WIN/WORLD_BOSS_CEILING/levelFor/eligibleAnchors/gateVerdict
 * are byte-identical bodies to balance_gate.js's own prior inline
 * versions (confirmed by the determinism check in
 * combat_rebuild_phase4_notes.md's run-cost section: same seed, same
 * anchors, same summary/cells/floorViolations/worldBossCeiling/
 * heatedMist payload before and after this split).
 *
 * runAnchorClassCell/runHeatedMistCell are NEW (there was no single
 * function boundary around "one cell's worth of fights" before --
 * main()'s own for-loop body did this work inline, writing straight
 * into the GLOBAL partyBuckets/soloBuckets). Splitting them out is
 * what makes a cell a unit of work a worker can run standalone: each
 * one builds its own LOCAL bucket-by-encounterClass maps (exactly what
 * main()'s own partyCellByClass/soloCellByClass already were) instead
 * of writing into a shared global, and returns them for the caller to
 * fold into the real global buckets -- see mergeBucketInto below for
 * why that fold is exact, not approximate.
 */
const { cellSeed } = require("../sim/sim_common");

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
// (the real strongest legal party, sim_common.js's own buildC) -- same
// threshold solve.js's own ceiling pass uses.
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

function eligibleAnchors(sb, anchorsFilter) {
  let ids = Object.entries(sb.BESTIARY)
    .filter(([, t]) => !t.scriptedOnly && !t.friendly && !t.special && !t.statsAreFinal)
    .map(([id]) => id);
  if (anchorsFilter) {
    const want = new Set(anchorsFilter.split(",").map((s) => s.trim()));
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

// Field-wise merge of a bucket a worker folded FROM ITS OWN FIGHTS into
// the shared global bucket a whole encounterClass accumulates across
// every anchor/class. Every field above is a running sum except
// healingMax (a running max) -- both operations are associative and
// commutative, so folding N partial sums/maxes (one per worker task)
// gives EXACTLY the same number folding every individual fight
// sequentially into one bucket would, regardless of how fights are
// grouped into tasks or what order those tasks finish in. (injuryGroups
// is a per-key sum of the same shape, just nested one level.)
function mergeBucketInto(target, source) {
  target.n += source.n;
  target.wins += source.wins;
  target.nWonOrFled += source.nWonOrFled;
  target.companionDeathsWonOrFled += source.companionDeathsWonOrFled;
  target.mercenaryDeathsWonOrFled += source.mercenaryDeathsWonOrFled;
  target.nLost += source.nLost;
  target.companionDeathsLost += source.companionDeathsLost;
  target.mercenaryDeathsLost += source.mercenaryDeathsLost;
  target.resolveLostSum += source.resolveLostSum;
  target.roundsSum += source.roundsSum;
  target.playerHpSum += source.playerHpSum;
  target.allyHpSum += source.allyHpSum;
  target.allyHpN += source.allyHpN;
  for (const [g, c] of Object.entries(source.injuryGroups)) target.injuryGroups[g] = (target.injuryGroups[g] || 0) + c;
  target.fledAttempted += source.fledAttempted;
  target.deathWithRetreat += source.deathWithRetreat;
  target.shockedApplications += source.shockedApplications;
  target.shockedRoundsLost += source.shockedRoundsLost;
  target.healingSum += source.healingSum;
  target.healingMax = Math.max(target.healingMax, source.healingMax);
}

function summarizeBucket(b) {
  // Bugfix (Tyler, 18 Dec): a narrow --anchors/--classes filter --
  // exactly what a routine rerun of only the changed creatures looks
  // like -- can leave some GATE_TABLE encounterClass (or ambushInfo
  // dangerClass/ambushState) bucket completely untouched: partyBuckets[ec]/
  // soloBuckets[ec]/ambushInfoBuckets[key] are only created lazily, as
  // fights actually land in them (mergeBucketInto's own callers, below),
  // so an ec no filtered fight ever reaches stays `undefined`, not an
  // empty newBucket(). `!b.n` alone crashed on that `undefined` case --
  // `!b` first treats "never touched" the same as "touched but empty,"
  // which are the same thing for reporting purposes (zero fights
  // either way).
  if (!b || !b.n) return null;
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

// One (anchor, class) cell -- byte-identical fight-by-fight logic to
// main()'s own former inline for-loop body, just writing into LOCAL
// partyCellByClass/soloCellByClass maps (what main() already built
// per cell, just thrown away after folding into the globals) instead
// of a shared partyBuckets/soloBuckets global a worker can't see. The
// caller (balance_gate.js's own main(), or balance_gate_worker.js)
// folds partyCellByClass/soloCellByClass into the real global buckets
// via mergeBucketInto, per encounterClass.
// Summons and traps spec v0.2 (22 Dec), Part 3 step 5: "balance_gate
// ceiling scenario (d) runs Twin Sentinels and Ossuary builds once
// the trees exist" -- infrastructure only. buildVariants defaults to
// the exact single-variant behavior this function always had
// (["buildC"]), so every existing caller/report is byte-identical
// unless it opts in. sim_common.js's BUILD_VARIANTS registry already
// has "twinSentinels"/"ossuary" entries (both delegating to buildC
// today, since there's no real Mage Summoner/Bruise Necromancer gear
// to differentiate them with yet) -- passing buildVariants:
// ["buildC", "twinSentinels", "ossuary"] here is already enough to run
// all three ceiling checks; swapping in each one's real loadout once
// its tree lands is a change to just that one build function.
// Warrior class trees (23 Dec), reference-build wiring: abilityBuilds
// is an optional {classId: primaryTreeId} map (balance_gate.js's own
// --abilityBuild classId:treeId flag) -- when this cell's own cls has
// an entry, every runFightSensible call below (party, solo, and the
// world-boss ceiling pass) is given that class's real reference
// ability build to learn, so the gate's "sensible reference player"
// actually uses the new tree actives instead of basic-attacking
// through them. Omitted (every existing caller), abilityBuilds[cls] is
// undefined and runFightSensible's own default (no build applied)
// keeps today's byte-identical behavior.
function runAnchorClassCell(sb, id, cls, L, isWorldBoss, n, seed, buildVariants, abilityBuilds, forcePrimaryElement, policyOrderMode) {
  const abilityBuildPrimaryTree = abilityBuilds && abilityBuilds[cls];
  sb.seedRandom(cellSeed(seed, `${id}:${cls}`));
  const partyCellByClass = {}, soloCellByClass = {};
  let partyWins = 0;
  for (let i = 0; i < n; i++) {
    const rp = sb.runFightSensible({ cls, L, spawn: id, party: true, spawnMode: "asSpawned", maxRounds: 100, gearFn: (lvl, primary, treeId) => sb.gearExpected(lvl, primary, treeId), abilityBuildPrimaryTree, forcePrimaryElement, policyOrderMode });
    if (rp) {
      const ec = rp.encounterClass || "normal";
      (partyCellByClass[ec] = partyCellByClass[ec] || newBucket());
      foldFight(partyCellByClass[ec], rp);
      if (rp.won) partyWins++;
    }
    const rs = sb.runFightSensible({ cls, L, spawn: id, party: false, spawnMode: "asSpawned", maxRounds: 100, gearFn: (lvl, primary, treeId) => sb.gearExpected(lvl, primary, treeId), abilityBuildPrimaryTree, forcePrimaryElement, policyOrderMode });
    if (rs) {
      const ec = rs.encounterClass || "normal";
      (soloCellByClass[ec] = soloCellByClass[ec] || newBucket());
      foldFight(soloCellByClass[ec], rs);
    }
  }
  const partyWinRate = n ? partyWins / n : null;
  const cellEntry = {
    anchor: id, cls, L,
    party: Object.fromEntries(Object.entries(partyCellByClass).map(([ec, b]) => [ec, summarizeBucket(b)])),
    solo: Object.fromEntries(Object.entries(soloCellByClass).map(([ec, b]) => [ec, summarizeBucket(b)])),
  };
  let buildCCeilingWinRate = null;
  let buildCeilingWinRateByVariant = null;
  if (isWorldBoss) {
    const variants = buildVariants && buildVariants.length ? buildVariants : ["buildC"];
    buildCeilingWinRateByVariant = {};
    for (const variant of variants) {
      // "buildc-ceiling" (lowercase) is the exact pre-existing seed
      // suffix for the buildC variant -- preserved verbatim so the
      // default single-variant call (no buildVariants passed) reruns
      // the identical seed stream, byte-identical numbers, as before
      // this change. Only a NEW variant name gets a new suffix.
      const seedSuffix = variant === "buildC" ? "buildc-ceiling" : `${variant}-ceiling`;
      sb.seedRandom(cellSeed(seed, `${id}:${cls}:${seedSuffix}`));
      let wins = 0, total = 0;
      for (let i = 0; i < n; i++) {
        const r = sb.runFightSensible({ cls, L, spawn: id, spawnMode: "asSpawned", maxRounds: 100, buildVariant: variant, forcePrimaryElement });
        if (!r) continue;
        total++;
        if (r.won) wins++;
      }
      buildCeilingWinRateByVariant[variant] = total ? wins / total : null;
    }
    // buildCCeilingWinRate stays the "buildC" variant's own number,
    // under its original name, for every existing caller/report that
    // reads this field and expects exactly today's single-variant
    // result (same seed stream as before too, since "buildc-ceiling"
    // is still the cellSeed suffix the buildC variant gets above).
    buildCCeilingWinRate = buildCeilingWinRateByVariant.buildC != null ? buildCeilingWinRateByVariant.buildC : null;
  }
  return { partyCellByClass, soloCellByClass, cellEntry, partyWinRate, buildCCeilingWinRate, buildCeilingWinRateByVariant };
}

// Formation/Ambush spec v0.2 step 6: "the solver and gate measure
// 'neither surprised'" already holds for runAnchorClassCell above with
// NO change needed -- it calls runFightSensible without an `ambush`
// option, and sim_common.js's own buildSandbox now defaults every
// sandbox to setForcedAmbushState("none") at construction (protecting
// every pre-existing frozen/seeded ledger from this feature's
// Math.random() consumption). This function is the spec's OTHER
// requirement: "report 'party ambushes' and 'enemy ambushes' cells for
// Normal and Elite as information" -- one bucket per (dangerClass,
// ambushState) pair, folded across every anchor of that STATIC
// dangerClass (known from the Codex, same as worldBossAnchors in
// balance_gate.js) and every class. Never run through gateVerdict/
// GATE_TABLE (these aren't gated bands) -- the one exception the spec
// itself names, "the 'enemy ambushes' cell must still clear the 10%
// floor," is FLOOR_MIN_WIN, checked by the caller against this
// function's own winRate the same way floorViolations already checks
// runAnchorClassCell's partyWinRate.
function runAmbushInformationalCell(sb, id, cls, L, n, seed, ambushState, forcePrimaryElement) {
  sb.seedRandom(cellSeed(seed, `${id}:${cls}:ambush:${ambushState}`));
  const bucket = newBucket();
  let wins = 0, fights = 0;
  for (let i = 0; i < n; i++) {
    const r = sb.runFightSensible({ cls, L, spawn: id, party: true, spawnMode: "asSpawned", maxRounds: 100, gearFn: (lvl, primary) => sb.gearExpected(lvl, primary), ambush: ambushState, forcePrimaryElement });
    if (!r) continue;
    fights++;
    foldFight(bucket, r);
    if (r.won) wins++;
  }
  return { bucket, winRate: fights ? wins / fights : null };
}

// 17 Dec handoff, item 4: Heated Mist's own damage share + killing-
// blow/fade rate, one class's worth of fights -- byte-identical body to
// main()'s own former inline per-class loop, just scoped to one class
// per call so it's a worker-sized unit of work like the anchor/class
// cells above.
function runHeatedMistCell(sb, anchorId, cls, L, n, seed, forcePrimaryElement) {
  sb.seedRandom(cellSeed(seed, `${anchorId}:${cls}:heated-mist`));
  let burningSum = 0, totalSum = 0, fights = 0, killingBlows = 0, fades = 0;
  for (let i = 0; i < n; i++) {
    const r = sb.runFightSensible({ cls, L, spawn: anchorId, forceVariant: "heated_mist", spawnMode: "alone", maxRounds: 100, gearFn: (lvl, primary) => sb.gearExpected(lvl, primary), forcePrimaryElement });
    if (!r) continue;
    fights++;
    burningSum += r.statusCounters.burningDamage;
    totalSum += r.statusCounters.totalIncomingDamage;
    if (r.statusCounters.burningKillingBlow) killingBlows++;
    if (r.statusCounters.burningFade) fades++;
  }
  return { fights, burningSum, totalSum, killingBlows, fades };
}

module.exports = {
  GATE_TABLE, WIN_TOLERANCE, FLOOR_MIN_WIN, WORLD_BOSS_CEILING,
  levelFor, eligibleAnchors, newBucket, foldFight, mergeBucketInto, summarizeBucket, gateVerdict,
  runAnchorClassCell, runHeatedMistCell, runAmbushInformationalCell,
};
