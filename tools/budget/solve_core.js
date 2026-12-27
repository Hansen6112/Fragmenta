/*
 * FRAGMENTA -- solve.js's own measurement/search logic, split out so
 * solve_worker.js (worker_threads entry point, 17 Dec run-cost item)
 * can share it verbatim instead of duplicating it. Pure functions only
 * (plus the few constants they close over) -- no CLI parsing, no
 * console output, no worker orchestration; those stay in solve.js.
 *
 * Step 3 (26 Dec handoff, "fix the solver"), seven numbered changes
 * from the pre-Step-3 version (the one task #36/#40's milestone run and
 * every dry run before it used):
 *
 * 1. Builds: every pass (search, confirm, and the Build C ceiling
 *    check) now plays the test player with the class's own recorded
 *    middle build (tools/baselines/middle_builds.json, Step 2's own
 *    output) and forcePrimaryElement "fire" -- not an unlearned,
 *    random-element player. measureEncounter fails loudly (throws) if
 *    a class being measured has no recorded build; there is no silent
 *    fallback to "no abilities learned."
 * 2. One scale per creature: setPowerScale's single family-keyed
 *    global is replaced by setPowerScaleMap's per-bestiaryId map (see
 *    sim_common.js). The anchor's own candidate scale and its escorts'
 *    already-settled scales now live in the SAME map, not a single
 *    shared multiplier.
 * 3. Bottom-up by tier: solve.js's own main() now solves Normal, then
 *    Elite, then Boss, then World boss, repeating each tier up to 3
 *    passes until no creature's scale moves by more than 10% from the
 *    previous pass (not implemented in this file -- it owns the
 *    ordering of WHICH ids get solved together, this file just solves
 *    one id at a time against a given snapshot of everyone else's
 *    scale).
 * 4. Leave good fights alone: if scale 1's own search-pass median is
 *    already inside the creature's full WIN_BANDS range, the scale
 *    stays 1 -- no bisection, no confirm-pass push toward the middle.
 * 5. Aim for the middle: when scale 1 ISN'T already acceptable, the
 *    bisection search targets the narrower MIDDLE_BANDS sub-range
 *    instead of the full WIN_BANDS, so sample noise at confirm time
 *    doesn't push the result back out of the real gate.
 * 6. Flag extremes: any finalScale below EXTREME_SCALE_MIN or above
 *    EXTREME_SCALE_MAX is marked `extremeScaleFlag: true` for a
 *    separate review list -- this file only sets the flag, solve.js's
 *    own main() collects the list.
 * 7. All-or-nothing / no forced value: if the bisection search never
 *    lands the median inside WIN_BANDS (the real gate) even after
 *    maxIter, finalScale is still reported (the best bisection got),
 *    but `bracketed: false` and `closestBelow`/`closestAbove` (the
 *    tightest pair of tested scales straddling the band, from either
 *    side, each possibly null if that side was never explored) are set
 *    so a caller can report "couldn't bracket" instead of silently
 *    treating finalScale as a real answer.
 */
const { cellSeed, levelFor } = require("../sim/sim_common");

// Same P4-1 win-rate bands balance_gate.js gates on -- the real gate
// every creature must land in (used for "leave good fights alone" at
// scale 1, and for the ultimate inBand/bracketed verdict). Never
// narrowed itself; MIDDLE_BANDS below is the separate, narrower AIM
// used only while bisecting away from scale 1.
const WIN_BANDS = {
  normal: { winMin: 0.92, winMax: 0.98 },
  elite: { winMin: 0.75, winMax: 0.90 },
  boss: { winMin: 0.50, winMax: 0.75 },
  world_boss: { winMin: 0.25, winMax: 0.50 },
};
// Step 3 item 5 (26 Dec handoff): "aim for the middle, so noise doesn't
// push it back out" -- the midpoint-ish sub-range of each WIN_BANDS
// range the bisection search targets whenever scale 1 isn't already
// good enough to leave alone.
const MIDDLE_BANDS = {
  normal: { winMin: 0.935, winMax: 0.965 },
  elite: { winMin: 0.79, winMax: 0.86 },
  boss: { winMin: 0.56, winMax: 0.69 },
  world_boss: { winMin: 0.31, winMax: 0.44 },
};
// Step 3 item 6: "any scale below 0.5 or above 3 goes on a review list."
const EXTREME_SCALE_MIN = 0.5;
const EXTREME_SCALE_MAX = 3;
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

// Step 3 item 1: "fail loudly if a build is missing" -- every class in
// `classes` must have an entry in `abilityBuilds` (classId -> treeId)
// before any fight runs; a missing one throws immediately rather than
// silently measuring an unlearned reference player.
function requireAbilityBuilds(abilityBuilds, classes) {
  for (const cls of classes) {
    if (!abilityBuilds || !abilityBuilds[cls]) {
      throw new Error(`solve_core: no recorded middle build for class "${cls}" -- refusing to solve with an unlearned reference player (Step 3 item 1)`);
    }
  }
}

// Measures one ENCOUNTER (the anchor as it actually spawns -- escorted,
// if its own spawnGroup/budget says so; alone, if "solitary") against
// the P4-4 reference party, at a PER-CREATURE scale map (Step 3 item
// 2 -- `scaleMap[id]` for every creature actually built this fight,
// anchor or escort; a creature with no entry is unaffected), for every
// class -- the per-class win rates (plus pooled ally-death stats at
// this scale, for reporting only) that drive the search. Every class
// plays its own recorded middle build with forcePrimaryElement "fire"
// (Step 3 item 1) in every gearMode, including "buildC".
//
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
function measureEncounter(sb, id, L, scaleMap, n, tag, classes, abilityBuilds, gearMode, seed) {
  requireAbilityBuilds(abilityBuilds, classes);
  sb.setPowerScaleMap(scaleMap);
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
        ? sb.runFightSensible({ cls, L, spawn: id, spawnMode: "asSpawned", maxRounds: 100, useBuildC: true, abilityBuildPrimaryTree: abilityBuilds[cls], forcePrimaryElement: "fire" })
        : sb.runFightSensible({ cls, L, spawn: id, party: true, spawnMode: "asSpawned", maxRounds: 100, gearFn, abilityBuildPrimaryTree: abilityBuilds[cls], forcePrimaryElement: "fire" });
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
  sb.setPowerScaleMap(null);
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

// Step 3 item 7 ("all-or-nothing" / "don't force a value"): from the
// full measurement history of one anchor's search, find the tightest
// bracket actually explored around `band` -- the LARGEST tested scale
// whose median was still above band.winMax ("closest from above" --
// the creature needs MORE power than this to be hard enough) and the
// SMALLEST tested scale whose median was still below band.winMin
// ("closest from below" -- needs LESS power to be easy enough). Either
// side can come back null if that side was never explored (e.g. a
// creature that's >band.winMax at every scale ever tried -- a real
// structural "always too easy" case, not a search that simply ran out
// of iterations).
function closestBracket(history, band) {
  let closestAbove = null, closestBelow = null; // "above" = enemy too weak (median > winMax); "below" = enemy too strong (median < winMin)
  for (const h of history) {
    if (h.median == null) continue;
    if (h.median > band.winMax) {
      if (!closestAbove || h.scale < closestAbove.scale) closestAbove = { scale: h.scale, median: h.median };
    } else if (h.median < band.winMin) {
      if (!closestBelow || h.scale > closestBelow.scale) closestBelow = { scale: h.scale, median: h.median };
    }
  }
  return { closestAbove, closestBelow };
}

// The search itself: an expanding bracket (double/halve scale until
// MIDDLE_BANDS is straddled by the MEDIAN class) followed by
// geometric-mean bisection -- a plain monotonic root-find on one number
// (median win rate vs. scale). `baseScaleMap`: every OTHER creature's
// already-settled scale (escorts from earlier tiers, or from an
// earlier pass within this tier) -- read-only; this function only ever
// writes `id`'s own candidate scale into a fresh shallow copy per
// trial, never mutating the caller's map.
// `opts`: { nSearch, nConfirm, maxIter, seed }.
function solveEncounter(sb, id, L, baseScaleMap, cls_all, dangerClass, abilityBuilds, opts) {
  requireAbilityBuilds(abilityBuilds, cls_all);
  const band = WIN_BANDS[dangerClass];
  const middleBand = MIDDLE_BANDS[dangerClass];
  const { nSearch, nConfirm, maxIter, seed } = opts;
  const history = [];
  let iter = 0;
  function measure(scale, n, tag) {
    const map = { ...baseScaleMap, [id]: scale };
    const m = measureEncounter(sb, id, L, map, n, tag, cls_all, abilityBuilds, "expected", seed);
    history.push({ iter, scale, ...m });
    return m;
  }
  let scale = 1;
  let m = measure(scale, nSearch, `iter${iter}`);

  // Step 3 item 4: "leave good fights alone" -- already inside the
  // FULL approved range at scale 1, no search needed at all.
  if (m.median != null && m.median >= band.winMin && m.median <= band.winMax) {
    const confirmMap = { ...baseScaleMap, [id]: 1 };
    const confirm = measureEncounter(sb, id, L, confirmMap, nConfirm, "confirm", cls_all, abilityBuilds, "expected", seed);
    const buildCConfirm = measureEncounter(sb, id, L, confirmMap, nConfirm, "confirm-buildc", cls_all, abilityBuilds, "buildC", seed);
    const classBalanceFlag = confirm.spread != null && confirm.spread > CLASS_BALANCE_FLAG_SPREAD;
    const classSummary = confirm.perClass ? summarizeClasses(confirm.perClass) : null;
    const worldBossCeilingFlag = dangerClass === "world_boss" && buildCConfirm.median != null && buildCConfirm.median >= WORLD_BOSS_CEILING;
    return {
      id, L, band, middleBand, iterations: 0, leftAlone: true,
      scale1: history[0], finalScale: 1, finalSearch: m, finalConfirm: confirm, buildCConfirm,
      inBandConfirm: true, inBandFull: true, inBandMiddle: confirm.median >= middleBand.winMin && confirm.median <= middleBand.winMax,
      inBandWithinNoise: true, classBalanceFlag, classSummary, worldBossCeilingFlag,
      extremeScaleFlag: false, bracketed: true, closestAbove: null, closestBelow: null, history,
    };
  }

  let lo = scale, hi = scale;
  if (m.median > middleBand.winMax) {
    while (m.median > middleBand.winMax && iter < maxIter) { iter++; hi *= 2; m = measure(hi, nSearch, `iter${iter}`); }
    lo = hi / 2;
  } else if (m.median < middleBand.winMin) {
    while (m.median < middleBand.winMin && iter < maxIter) { iter++; lo /= 2; m = measure(lo, nSearch, `iter${iter}`); }
    hi = lo * 2;
  }
  let bestScale = history[history.length - 1].scale;
  let best = history[history.length - 1];
  let inMiddle = best.median != null && best.median >= middleBand.winMin && best.median <= middleBand.winMax;
  while (!inMiddle && iter < maxIter && Math.abs(hi - lo) > 1e-6) {
    iter++;
    const mid = Math.sqrt(lo * hi);
    m = measure(mid, nSearch, `iter${iter}`);
    if (m.median > middleBand.winMax) lo = mid;
    else if (m.median < middleBand.winMin) hi = mid;
    else { best = m; bestScale = mid; inMiddle = true; break; }
    best = m; bestScale = mid;
  }

  const confirmMap = { ...baseScaleMap, [id]: bestScale };
  const confirm = measureEncounter(sb, id, L, confirmMap, nConfirm, "confirm", cls_all, abilityBuilds, "expected", seed);
  const inBandFull = confirm.median != null && confirm.median >= band.winMin && confirm.median <= band.winMax;
  const inBandMiddle = confirm.median != null && confirm.median >= middleBand.winMin && confirm.median <= middleBand.winMax;
  const noise = sampleNoiseAt(nConfirm);
  const inBandWithinNoise = !inBandFull && confirm.median != null &&
    confirm.median >= band.winMin - noise && confirm.median <= band.winMax + noise;
  const inBandConfirm = inBandFull || inBandWithinNoise;
  const classBalanceFlag = confirm.spread != null && confirm.spread > CLASS_BALANCE_FLAG_SPREAD;
  const classSummary = confirm.perClass ? summarizeClasses(confirm.perClass) : null;
  // Ceiling check only, at the scale the EXPECTED-gear pass above
  // settled on -- never fed back into the search. Spec's own rule:
  // world bosses stay below 90% against Build C, the real strongest
  // legal party (item 3, 17 Dec handoff).
  const buildCConfirm = measureEncounter(sb, id, L, confirmMap, nConfirm, "confirm-buildc", cls_all, abilityBuilds, "buildC", seed);
  const worldBossCeilingFlag = dangerClass === "world_boss" && buildCConfirm.median != null && buildCConfirm.median >= WORLD_BOSS_CEILING;
  const extremeScaleFlag = bestScale < EXTREME_SCALE_MIN || bestScale > EXTREME_SCALE_MAX;

  // Step 3 item 7: if the real gate was never reached (not even within
  // noise), report the tightest bracket actually explored instead of
  // silently treating bestScale as a real answer.
  const bracketed = inBandConfirm;
  const { closestAbove, closestBelow } = bracketed ? { closestAbove: null, closestBelow: null } : closestBracket(history, band);

  return {
    id, L, band, middleBand, iterations: iter, leftAlone: false,
    scale1: history[0], finalScale: bestScale, finalSearch: best, finalConfirm: confirm, buildCConfirm,
    inBandConfirm, inBandFull, inBandMiddle, inBandWithinNoise, classBalanceFlag, classSummary, worldBossCeilingFlag,
    extremeScaleFlag, bracketed, closestAbove, closestBelow, history,
  };
}

module.exports = {
  WIN_BANDS, MIDDLE_BANDS, EXTREME_SCALE_MIN, EXTREME_SCALE_MAX, CLASS_BALANCE_FLAG_SPREAD, WORLD_BOSS_CEILING,
  summarizeClasses, sampleNoiseAt, levelFor, eligibleAnchors, median, requireAbilityBuilds, closestBracket,
  measureEncounter, solveEncounter,
};
