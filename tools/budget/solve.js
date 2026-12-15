#!/usr/bin/env node
/*
 * FRAGMENTA -- solve.js (Phase 4 Step 4c: the enemy power solver, per
 * fragmenta-combat-phase4-spec_1.md v0.4 §4 "4a. Enemy power budget" and
 * §6 step 4c).
 *
 *   node tools/budget/solve.js --anchors id1,id2,... [--nSearch 300] [--nConfirm 1000] [--maxIter 10] [--seed 4242] [--out <file.json>]
 *
 * "Each creature's stats are solved: keep the creature's shape from the
 * Codex (archetype, ratios between its stats, abilities, tags, its boss
 * kit), and scale its overall power until its cell lands in its danger
 * class's band (P4-1) against the reference party (P4-4)." "Power" here
 * is hp/atk/def specifically, never Speed/Accuracy/Agility -- those are
 * deliberately excluded from Danger Class scaling by design
 * (js/data/creaturetags.js's own computeCreatureStats header), so
 * scaling them too would change the creature's shape, not just its
 * power. The solver's own lever (sim_common.js's setPowerScale) is a
 * harness-only hook that multiplies ONLY hp/atk/def post-computation,
 * for exactly the one creature under test, never touching js/.
 *
 * "Run the cell at n=300, scale the power, repeat until it's in band,
 * then confirm at n=1000." This creature is measured ALONE (no escort)
 * against P4-4's full reference party -- the encounter-threat-budget
 * side of mixed packs is step 4d's own separate mechanism, not this
 * one. "All five classes. A cell passes only if every class is in its
 * band" (P4-4) -- so the search below drives off the WORST class at
 * each candidate scale (the slowest class to fall in band is the real
 * constraint a single creature stat has to satisfy), and if the classes
 * disagree at every scale tried (one class still too easy while another
 * is already too hard), the creature is flagged a classAsymmetric
 * outlier rather than forced toward a number that satisfies no one --
 * matching the plan's own "90% of creatures pass; the rest are declared
 * outliers" escape valve.
 *
 * THIS IS A DRY RUN, NOT A SHIP: per §6's own step-4c row, "solver built
 * and dry-run against today's player (a 'where are we' report, not
 * shipped)" -- the final solver run waits for the player side (skill
 * trees, the Knowledge removal, class-driven stats), per the sequencing
 * table. Nothing here writes to js/data/bestiary.js or any other
 * production file; the output is a proposed-scale diff for Tyler to
 * review, same as the spec's own "Output: proposed stats per creature,
 * as a diff for review."
 */
const fs = require("fs");
const { buildSandbox, pickSeed, cellSeed } = require("../sim/sim_common");

const args = process.argv.slice(2);
const argVal = (flag, def) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : def; };
const ANCHORS_FILTER = argVal("--anchors", null);
// Spec default is 300/1000 for a real production run; the dry run here
// defaults lower so a representative pass finishes in a reasonable time
// -- pass --nSearch 300 --nConfirm 1000 for the spec's own real numbers.
const N_SEARCH = Number(argVal("--nSearch", 60));
const N_CONFIRM = Number(argVal("--nConfirm", 150));
const MAX_ITER = Number(argVal("--maxIter", 8));
const OUT = argVal("--out", null);
const SEED = argVal("--seed", null) != null ? Number(argVal("--seed", null)) >>> 0 : pickSeed();
console.error(`seed: ${SEED}`);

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

// Same median-of-own-levelRange-or-flat-rarity-band convention
// boss_sweep.js's/balance_gate.js's own levelFor already uses.
function levelFor(sb, id) {
  const t = sb.BESTIARY[id];
  if (t.levelRange) return Math.round((t.levelRange[0] + t.levelRange[1]) / 2);
  const SPAWN_RARITIES = sb.G("SPAWN_RARITIES");
  const r = SPAWN_RARITIES[t.spawnRarity || "common"];
  return Math.round((r.levelMin + Math.min(r.levelMax, 25)) / 2);
}

function eligibleAnchors(sb) {
  let ids = Object.entries(sb.BESTIARY)
    .filter(([, t]) => !t.scriptedOnly && !t.friendly && !t.special && !t.statsAreFinal && WIN_BANDS[t.dangerClass || "normal"])
    .map(([id]) => id);
  if (ANCHORS_FILTER) {
    const want = new Set(ANCHORS_FILTER.split(",").map((s) => s.trim()));
    ids = ids.filter((id) => want.has(id));
  }
  return ids;
}

// Measures one creature, alone, against the P4-4 reference party, at one
// power scale, for every class -- the per-class win rates (plus pooled
// ally-death stats at this scale, for reporting only) that drive the
// search.
function measureAllClasses(sb, id, L, scale, n, tag, classes) {
  sb.setPowerScale(id, scale);
  const perClass = {};
  let compWF = 0, mercWF = 0, nWonOrFled = 0, compLost = 0, mercLost = 0, nLost = 0;
  for (const cls of classes) {
    sb.seedRandom(cellSeed(SEED, `${id}:${cls}:${tag}`));
    let wins = 0, total = 0;
    for (let i = 0; i < n; i++) {
      const r = sb.runFightSensible({ cls, L, spawn: id, party: true, spawnMode: "alone", maxRounds: 100 });
      if (!r) continue;
      total++;
      if (r.won) wins++;
      if (!r.diedThisFight) { nWonOrFled++; compWF += r.companionDeaths; mercWF += r.mercenaryDeaths; }
      else { nLost++; compLost += r.companionDeaths; mercLost += r.mercenaryDeaths; }
    }
    perClass[cls] = total ? wins / total : null;
  }
  sb.setPowerScale(null, 1);
  const rates = Object.values(perClass).filter((v) => v != null);
  return {
    perClass,
    minWinRate: rates.length ? Math.min(...rates) : null,
    maxWinRate: rates.length ? Math.max(...rates) : null,
    companionDeathsPerFightWonOrFled: nWonOrFled ? compWF / nWonOrFled : null,
    mercenaryDeathsPerFightWonOrFled: nWonOrFled ? mercWF / nWonOrFled : null,
    companionDeathsPerFightLost: nLost ? compLost / nLost : null,
    mercenaryDeathsPerFightLost: nLost ? mercLost / nLost : null,
  };
}

// The search itself: an expanding bracket (double/halve scale until the
// band is straddled) followed by geometric-mean bisection, same shape as
// any monotonic root-find -- power scale moves win rate in one direction
// (more power, lower win rate), so this converges quickly in practice.
// Stops early, flagged classAsymmetric, if the classes themselves
// disagree about which direction to move at the same scale (see header).
function solveCreature(sb, id, cls_all, L, band) {
  const history = [];
  let iter = 0;
  function measure(scale, tag) {
    const m = measureAllClasses(sb, id, L, scale, N_SEARCH, tag, cls_all);
    history.push({ iter, scale, ...m });
    return m;
  }
  let scale = 1;
  let m = measure(scale, `iter${iter}`);
  if (m.minWinRate < band.winMin && m.maxWinRate > band.winMax) {
    return finish(sb, id, cls_all, L, band, history, scale, m, true, iter);
  }
  let lo = scale, hi = scale;
  if (m.maxWinRate > band.winMax) {
    // At least the easiest class is still above band -- scale up until
    // even the easiest class drops into or below band, or classes split.
    while (m.maxWinRate > band.winMax && iter < MAX_ITER) {
      iter++;
      hi *= 2;
      m = measure(hi, `iter${iter}`);
      if (m.minWinRate < band.winMin) break; // classes now split in opposite directions
    }
    lo = hi / 2;
  } else if (m.minWinRate < band.winMin) {
    while (m.minWinRate < band.winMin && iter < MAX_ITER) {
      iter++;
      lo /= 2;
      m = measure(lo, `iter${iter}`);
      if (m.maxWinRate > band.winMax) break;
    }
    hi = lo * 2;
  }
  let bestScale = history[history.length - 1].scale;
  let best = history[history.length - 1];
  let inBand = best.minWinRate >= band.winMin && best.maxWinRate <= band.winMax;
  let asymmetric = best.minWinRate < band.winMin && best.maxWinRate > band.winMax;
  while (!inBand && !asymmetric && iter < MAX_ITER && Math.abs(hi - lo) > 1e-6) {
    iter++;
    const mid = Math.sqrt(lo * hi);
    m = measure(mid, `iter${iter}`);
    if (m.minWinRate < band.winMin && m.maxWinRate > band.winMax) { asymmetric = true; best = m; bestScale = mid; break; }
    if (m.maxWinRate > band.winMax) lo = mid;
    else if (m.minWinRate < band.winMin) hi = mid;
    else { best = m; bestScale = mid; inBand = true; break; }
    best = m; bestScale = mid;
  }
  return finish(sb, id, cls_all, L, band, history, bestScale, best, asymmetric, iter);
}

function finish(sb, id, cls_all, L, band, history, bestScale, best, asymmetric, iter) {
  const confirm = asymmetric ? best : measureAllClasses(sb, id, L, bestScale, N_CONFIRM, "confirm", cls_all);
  const inBandConfirm = confirm.minWinRate != null && confirm.minWinRate >= band.winMin && confirm.maxWinRate <= band.winMax;
  return {
    id, L, band, iterations: iter, classAsymmetric: asymmetric,
    scale1: history[0], finalScale: bestScale, finalSearch: best, finalConfirm: asymmetric ? null : confirm,
    inBandConfirm: asymmetric ? false : inBandConfirm,
    history,
  };
}

async function main() {
  const sb = buildSandbox(true);
  const anchors = eligibleAnchors(sb);
  const classes = sb.CLASS_IDS;
  console.error(`anchors to solve: ${anchors.length}${ANCHORS_FILTER ? " (filtered by --anchors)" : ""}`);

  const results = [];
  for (const id of anchors) {
    const t = sb.BESTIARY[id];
    const band = WIN_BANDS[t.dangerClass || "normal"];
    const L = levelFor(sb, id);
    // A creature with 0 base Attack (mirrorfish, Vaelorn, and others
    // marked "not a combat creature" in their own Codex entry) can never
    // be scaled into band by power alone: "scale its overall power,
    // keep the creature's shape" means a 0 Attack stays 0 Attack at
    // every scale, so its win rate against it is 100% regardless. This
    // is a real, structural outlier, not a search failure -- flagged
    // directly rather than burning the full iteration budget to
    // discover the same thing the Codex already states.
    if ((t.atk || 0) === 0) {
      results.push({ id, L, band, dangerClass: t.dangerClass || "normal", nonCombatOutlier: true, classAsymmetric: false, inBandConfirm: false, iterations: 0 });
      console.log(`${id.padEnd(28)} ${(t.dangerClass || "normal").padEnd(11)} L${L}  [NON-COMBAT OUTLIER -- 0 base Attack by design, never scalable into band]`);
      continue;
    }
    const r = solveCreature(sb, id, classes, L, band);
    results.push({ ...r, dangerClass: t.dangerClass || "normal" });
    const pct = ((r.finalScale - 1) * 100).toFixed(0);
    const tag = r.classAsymmetric ? "ASYMMETRIC" : r.inBandConfirm ? "IN BAND" : "NOT CONVERGED";
    const confirmStr = r.finalConfirm
      ? `  confirm(n=${N_CONFIRM}) win=${(r.finalConfirm.minWinRate * 100).toFixed(0)}-${(r.finalConfirm.maxWinRate * 100).toFixed(0)}%`
      : "";
    console.log(
      `${id.padEnd(28)} ${(t.dangerClass || "normal").padEnd(11)} L${L}  scale1 win=${(r.scale1.minWinRate * 100).toFixed(0)}-${(r.scale1.maxWinRate * 100).toFixed(0)}%` +
      `  -> scale ${r.finalScale.toFixed(2)} (${pct >= 0 ? "+" : ""}${pct}% power)  search(n=${N_SEARCH}) win=${r.finalSearch.minWinRate != null ? (r.finalSearch.minWinRate * 100).toFixed(0) : "?"}-${r.finalSearch.maxWinRate != null ? (r.finalSearch.maxWinRate * 100).toFixed(0) : "?"}%` +
      `${confirmStr}  [${tag}]  (${r.iterations} iter)`
    );
  }

  const inBand = results.filter((r) => r.inBandConfirm).length;
  const nonCombat = results.filter((r) => r.nonCombatOutlier).length;
  const asymmetric = results.filter((r) => r.classAsymmetric).length;
  const notConverged = results.length - inBand - asymmetric - nonCombat;
  console.log("");
  console.log(`${results.length} creatures measured: ${inBand} in band, ${asymmetric} class-asymmetric outliers, ${nonCombat} non-combat outliers (0 base Attack), ${notConverged} not converged within ${MAX_ITER} iterations.`);
  console.log(`(Dry run against today's sensible reference player, per §6 step 4c -- not shipped. n_search=${N_SEARCH}, n_confirm=${N_CONFIRM}; the spec's own real run uses 300/1000.)`);

  if (OUT) {
    fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), seed: SEED, nSearch: N_SEARCH, nConfirm: N_CONFIRM, maxIter: MAX_ITER, results }, null, 2));
    console.log(`\nwrote ${OUT} (${results.length} creatures)`);
  }
}

main();
