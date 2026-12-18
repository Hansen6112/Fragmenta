/*
 * FRAGMENTA -- solve.js's own measurement/search logic, split out so
 * solve_worker.js (worker_threads entry point, 17 Dec run-cost item)
 * can share it verbatim instead of duplicating it. Pure functions only
 * (plus the few constants they close over) -- no CLI parsing, no
 * console output, no worker orchestration; those stay in solve.js.
 *
 * Only change from solve.js's own prior inline versions: SEED,
 * N_SEARCH, N_CONFIRM, MAX_ITER were module-level constants read by
 * closure (derived from solve.js's own process.argv, which a worker
 * thread doesn't share) -- now explicit parameters, threaded through
 * from whichever caller has them (solve.js's own main(), or
 * solve_worker.js's workerData). Every formula, every default, every
 * call shape is otherwise byte-identical to solve.js before this split
 * -- confirmed by the determinism check in combat_rebuild_phase4_notes.md's
 * run-cost section (same seed, same anchors, same result object).
 */
const { cellSeed } = require("../sim/sim_common");

// Same P4-1 win-rate bands balance_gate.js gates on -- this solver only
// drives off the win-rate band (the direct lever power-scaling moves);
// the Mercenary/Companion death ceilings are measured and reported at
// the final scale for visibility, not used to steer the search (a
// power-scale change moves win rate directly, but ally deaths are a
// function of the Fading/injury mechanics, which this lever doesn't
// touch at all).
const WIN_BANDS = {
  normal: { winMin: 0.92, winMax: 0.98 },
  elite: { winMin: 0.75, winMax: 0.90 },
  boss: { winMin: 0.50, winMax: 0.75 },
  world_boss: { winMin: 0.25, winMax: 0.50 },
};
// §4 (14 Dec): "Spread > 15 points marks a class-balance flag."
const CLASS_BALANCE_FLAG_SPREAD = 0.15;
// Spec: world bosses stay below 90% against Build C (the strongest
// legal party, sim_common.js's buildC -- 17 Dec handoff, item 3) --
// checked against the Build C ceiling pass's own median win rate,
// never against the expected-gear one that drives the search.
const WORLD_BOSS_CEILING = 0.90;

// 17 Dec write-up correction, item 1: which class is highest/lowest,
// generated from the actual table instead of hand-written prose that
// has drifted from it three times in a row.
function summarizeClasses(perClass) {
  const entries = Object.entries(perClass).filter(([, v]) => v != null).sort((a, b) => a[1] - b[1]);
  if (!entries.length) return { highest: null, lowest: null, line: "no class data" };
  const lowest = entries[0], highest = entries[entries.length - 1];
  const pct = (v) => (v * 100).toFixed(0) + "%";
  const line = lowest[0] === highest[0]
    ? `${highest[0]} only (${pct(highest[1])})`
    : `${highest[0]} highest (${pct(highest[1])}), ${lowest[0]} lowest (${pct(lowest[1])})`;
  return { highest: { cls: highest[0], rate: highest[1] }, lowest: { cls: lowest[0], rate: lowest[1] }, line };
}

// 17 Dec write-up correction, item 1: "the solver targets the median
// class... a miss means the median isn't in band yet. If the miss is
// inside the sample noise (about +/-7-10 points at n=50), report it as
// 'in band within noise', not as a failure." A plain binomial-
// proportion standard-error half-width (worst case p=0.5: sqrt(0.25/n)
// is ~7.1pts at n=50) scaled up slightly (x1.4, ~9.9pts at n=50) to sit
// inside the stated 7-10pt range rather than at its floor, and scales
// sanely to other --nConfirm values instead of hardcoding one n.
function sampleNoiseAt(n) {
  return 1.4 * Math.sqrt(0.25 / n);
}

// Same median-of-own-levelRange-or-flat-rarity-band convention
// boss_sweep.js's/balance_gate.js's own levelFor already uses.
function levelFor(sb, id) {
  const t = sb.BESTIARY[id];
  if (t.levelRange) return Math.round((t.levelRange[0] + t.levelRange[1]) / 2);
  const SPAWN_RARITIES = sb.G("SPAWN_RARITIES");
  const r = SPAWN_RARITIES[t.spawnRarity || "common"];
  return Math.round((r.levelMin + Math.min(r.levelMax, 25)) / 2);
}

// §4: "The scale applies to the anchor creature, and to pack/squad
// members of the same `group` together" -- same familyKey shape
// sim_common.js's own setPowerScale now expects (template.group ||
// bestiaryId), computed here from the ANCHOR's own template specifically
// (every eligible packmate shares that exact group string, by
// poolmatesFor's own faction+group matching rule).
function familyKeyFor(sb, id) {
  const t = sb.BESTIARY[id];
  return t.group || id;
}

function eligibleAnchors(sb, anchorsFilter) {
  let ids = Object.entries(sb.BESTIARY)
    .filter(([, t]) => !t.scriptedOnly && !t.friendly && !t.special && !t.statsAreFinal && WIN_BANDS[t.dangerClass || "normal"])
    .map(([id]) => id);
  if (anchorsFilter) {
    const want = new Set(anchorsFilter.split(",").map((s) => s.trim()));
    ids = ids.filter((id) => want.has(id));
  }
  return ids;
}

function median(sortedAsc) {
  if (!sortedAsc.length) return null;
  const mid = Math.floor((sortedAsc.length - 1) / 2);
  return sortedAsc[mid];
}

// Measures one ENCOUNTER (the anchor as it actually spawns -- escorted,
// if its own spawnGroup/budget says so; alone, if "solitary") against
// the P4-4 reference party, at one power scale applied to the anchor's
// whole family, for every class -- the per-class win rates (plus pooled
// ally-death stats at this scale, for reporting only) that drive the
// search.
// gearMode "expected" (default) is what P4-4's own targets are set
// against (sim_common.js's gearExpected) -- "better gear is meant to
// beat the target, not define it." gearMode "best" (gearFor,
// best-in-tier) is never passed to this function by the search/
// bisection itself -- kept only for tools/tests/phase4_4c_solver_power_scale_ledger.js's
// own direct assertion that it exists and calls gearFor. gearMode
// "buildC" (sim_common.js's buildC -- 17 Dec handoff, item 3) is what
// solveEncounter's own ceiling-check pass actually runs now: the
// spec's real "strongest legal party" (P4-4), not gearFor's raw-stat
// picks. Reported but never drives convergence either way.
function measureEncounter(sb, id, familyKey, L, scale, n, tag, classes, gearMode, seed) {
  sb.setPowerScale(familyKey, scale);
  const useBuildC = gearMode === "buildC";
  const gearFn = gearMode === "best" ? (lvl, primary) => sb.gearFor(lvl, primary) : (lvl, primary) => sb.gearExpected(lvl, primary);
  const perClass = {};
  let compWF = 0, mercWF = 0, nWonOrFled = 0, compLost = 0, mercLost = 0, nLost = 0;
  let sawLight = 0, sawTotal = 0;
  for (const cls of classes) {
    sb.seedRandom(cellSeed(seed, `${id}:${cls}:${tag}`));
    let wins = 0, total = 0;
    for (let i = 0; i < n; i++) {
      const r = useBuildC
        ? sb.runFightSensible({ cls, L, spawn: id, spawnMode: "asSpawned", maxRounds: 100, useBuildC: true })
        : sb.runFightSensible({ cls, L, spawn: id, party: true, spawnMode: "asSpawned", maxRounds: 100, gearFn });
      if (!r) continue;
      total++;
      sawTotal++;
      if (r.encounterWasLight) sawLight++;
      if (r.won) wins++;
      if (!r.diedThisFight) { nWonOrFled++; compWF += r.companionDeaths; mercWF += r.mercenaryDeaths; }
      else { nLost++; compLost += r.companionDeaths; mercLost += r.mercenaryDeaths; }
    }
    perClass[cls] = total ? wins / total : null;
  }
  sb.setPowerScale(null, 1);
  const rates = Object.values(perClass).filter((v) => v != null).sort((a, b) => a - b);
  return {
    perClass,
    median: median(rates),
    min: rates.length ? rates[0] : null,
    max: rates.length ? rates[rates.length - 1] : null,
    spread: rates.length ? rates[rates.length - 1] - rates[0] : null,
    lightFraction: sawTotal ? sawLight / sawTotal : null,
    companionDeathsPerFightWonOrFled: nWonOrFled ? compWF / nWonOrFled : null,
    mercenaryDeathsPerFightWonOrFled: nWonOrFled ? mercWF / nWonOrFled : null,
    companionDeathsPerFightLost: nLost ? compLost / nLost : null,
    mercenaryDeathsPerFightLost: nLost ? mercLost / nLost : null,
  };
}

// The search itself: an expanding bracket (double/halve scale until the
// band is straddled by the MEDIAN class) followed by geometric-mean
// bisection -- a plain monotonic root-find on one number now (median
// win rate vs. scale), since §4's "solve to the median" retires the
// first cut's classAsymmetric handling entirely.
// `opts`: { nSearch, nConfirm, maxIter, seed } -- solve.js's own former
// module-level N_SEARCH/N_CONFIRM/MAX_ITER/SEED constants, now threaded
// through explicitly so a worker (its own argv, not solve.js's) gets
// the same values via workerData instead of a shared closure.
function solveEncounter(sb, id, familyKey, cls_all, L, band, dangerClass, opts) {
  const { nSearch, nConfirm, maxIter, seed } = opts;
  const history = [];
  let iter = 0;
  function measure(scale, tag) {
    const m = measureEncounter(sb, id, familyKey, L, scale, nSearch, tag, cls_all, "expected", seed);
    history.push({ iter, scale, ...m });
    return m;
  }
  let scale = 1;
  let m = measure(scale, `iter${iter}`);
  let lo = scale, hi = scale;
  if (m.median > band.winMax) {
    while (m.median > band.winMax && iter < maxIter) { iter++; hi *= 2; m = measure(hi, `iter${iter}`); }
    lo = hi / 2;
  } else if (m.median < band.winMin) {
    while (m.median < band.winMin && iter < maxIter) { iter++; lo /= 2; m = measure(lo, `iter${iter}`); }
    hi = lo * 2;
  }
  let bestScale = history[history.length - 1].scale;
  let best = history[history.length - 1];
  let inBand = best.median != null && best.median >= band.winMin && best.median <= band.winMax;
  while (!inBand && iter < maxIter && Math.abs(hi - lo) > 1e-6) {
    iter++;
    const mid = Math.sqrt(lo * hi);
    m = measure(mid, `iter${iter}`);
    if (m.median > band.winMax) lo = mid;
    else if (m.median < band.winMin) hi = mid;
    else { best = m; bestScale = mid; inBand = true; break; }
    best = m; bestScale = mid;
  }
  const confirm = measureEncounter(sb, id, familyKey, L, bestScale, nConfirm, "confirm", cls_all, "expected", seed);
  const inBandConfirm = confirm.median != null && confirm.median >= band.winMin && confirm.median <= band.winMax;
  const noise = sampleNoiseAt(nConfirm);
  const inBandWithinNoise = !inBandConfirm && confirm.median != null &&
    confirm.median >= band.winMin - noise && confirm.median <= band.winMax + noise;
  const classBalanceFlag = confirm.spread != null && confirm.spread > CLASS_BALANCE_FLAG_SPREAD;
  const classSummary = confirm.perClass ? summarizeClasses(confirm.perClass) : null;
  // Ceiling check only, at the scale the EXPECTED-gear pass above
  // settled on -- never fed back into the search. Spec's own rule:
  // world bosses stay below 90% against Build C, the real strongest
  // legal party (item 3, 17 Dec handoff).
  const buildCConfirm = measureEncounter(sb, id, familyKey, L, bestScale, nConfirm, "confirm-buildc", cls_all, "buildC", seed);
  const worldBossCeilingFlag = dangerClass === "world_boss" && buildCConfirm.median != null && buildCConfirm.median >= WORLD_BOSS_CEILING;
  return {
    id, familyKey, L, band, iterations: iter,
    scale1: history[0], finalScale: bestScale, finalSearch: best, finalConfirm: confirm, buildCConfirm,
    inBandConfirm, inBandWithinNoise, classBalanceFlag, classSummary, worldBossCeilingFlag, history,
  };
}

module.exports = {
  WIN_BANDS, CLASS_BALANCE_FLAG_SPREAD, WORLD_BOSS_CEILING,
  summarizeClasses, sampleNoiseAt, levelFor, familyKeyFor, eligibleAnchors, median,
  measureEncounter, solveEncounter,
};
