#!/usr/bin/env node
/*
 * FRAGMENTA -- Phase 4 Step 4 pilot report (26 Dec handoff + Tyler's
 * same-day follow-up additions). Reads the --out JSON a Step-4-shaped
 * `solve.js` run already wrote (this script does NOT run any fights
 * itself for the main mid-level solve -- that's solve.js's own job)
 * and adds the reporting the handoff's Step 4 and Tyler's four
 * additions ask for, none of which solve.js's own per-anchor print
 * loop produces:
 *
 *   node tools/budget/pilot_step4_report.js <solve-out.json> [--endN 300] [--out <report.md>]
 *
 * 1. Handoff Step 4: "Check the ends of the range too (lo and
 *    min(hi,28), party capped at 25). Report any end outside the
 *    approved range, don't solve for it." -- this script runs TWO
 *    extra measureEncounter confirm passes per anchor (one at its own
 *    levelRange[0], one at min(levelRange[1], LEVEL_CAP+3)), at the
 *    FINAL scale solve.js already found (plus every other pilot
 *    anchor's own final scale, read from the same scale map, so an
 *    escort at an end-level check is scaled the same as everywhere
 *    else) -- and reports whether each end's median lands inside
 *    WIN_BANDS[dangerClass], WITHOUT adjusting anything.
 * 2. Tyler's addition 2: "report each class's average win rate across
 *    the pilot's elites, bosses and world bosses, plus the best-to-
 *    worst gap per enemy. Do not change any class." -- pure reporting
 *    off the already-solved finalConfirm.perClass numbers; no solver
 *    change by class.
 * 3. Tyler's addition 3: "If no scale lands an enemy in range, report
 *    the closest scales on each side and flag it. Don't force a
 *    value." -- solve_core.js's own `bracketed`/`closestAbove`/
 *    `closestBelow` fields (Step 3 item 7) already carry this; this
 *    script just surfaces them in their own report section.
 * 4. Tyler's addition 4: "alongside average win rates, always show how
 *    many enemies are too hard, on target, too easy" -- a plain
 *    histogram of finalConfirm.median vs. the real WIN_BANDS gate.
 *
 * Nothing here writes to js/data/bestiary.js or any other production
 * file -- same "proposed scale, never shipped" discipline the solver
 * itself follows.
 */
const fs = require("fs");
const path = require("path");
const { buildSandbox } = require("../sim/sim_common");
const { measureEncounter, WIN_BANDS, levelFor, eligibleAnchors } = require("./solve_core");

const args = process.argv.slice(2);
const SOLVE_OUT = args[0];
if (!SOLVE_OUT || SOLVE_OUT.startsWith("--")) {
  console.error("usage: node tools/budget/pilot_step4_report.js <solve-out.json> [--endN 300] [--out <report.md>]");
  process.exit(1);
}
const argVal = (flag, def) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : def; };
const END_N = Number(argVal("--endN", 300));
const OUT_MD = argVal("--out", null);
const MIDDLE_BUILDS_FILE = path.join(__dirname, "..", "baselines", "middle_builds.json");

const solveOut = JSON.parse(fs.readFileSync(SOLVE_OUT, "utf8"));
const abilityBuilds = solveOut.abilityBuilds || JSON.parse(fs.readFileSync(MIDDLE_BUILDS_FILE, "utf8"));
const seed = solveOut.seed;
const results = solveOut.results;

const sb = buildSandbox(true);
sb.setSpawnMode("asSpawned");
const classes = sb.CLASS_IDS;

// Every pilot anchor's own final scale, so an end-level check on one
// anchor sees every OTHER pilot anchor at its own settled scale too
// (same "escorts use their current scale from the map" rule the main
// solve itself follows) -- never fed back into solve.js's own output.
const scaleMap = {};
for (const r of results) if (!r.nonCombatOutlier) scaleMap[r.id] = r.finalScale;

function pct(v) { return v == null ? "?" : (v * 100).toFixed(1) + "%"; }

console.error(`loaded ${results.length} results from ${SOLVE_OUT}`);

// ---- 1. Both-ends check ----
const meetableCeiling = sb.G("LEVEL_CAP") + 3; // 28
const endChecks = [];
for (const r of results) {
  if (r.nonCombatOutlier) continue;
  const t = sb.BESTIARY[r.id];
  const levelRange = t.levelRange;
  if (!levelRange) { endChecks.push({ id: r.id, skipped: "no levelRange on this creature" }); continue; }
  const lo = levelRange[0];
  const hi = Math.min(levelRange[1], meetableCeiling);
  const band = WIN_BANDS[r.dangerClass];
  const ends = [];
  const uniqueLevels = lo === hi ? [lo] : [lo, hi];
  for (const L of uniqueLevels) {
    const m = measureEncounter(sb, r.id, L, scaleMap, END_N, `pilot-end-L${L}`, classes, abilityBuilds, "expected", seed);
    const inBand = m.median != null && m.median >= band.winMin && m.median <= band.winMax;
    ends.push({ L, end: L === lo ? "lo" : "hi", median: m.median, perClass: m.perClass, inBand });
  }
  endChecks.push({ id: r.id, levelRange, meetableHi: hi, dangerClass: r.dangerClass, band, ends });
}

// ---- 2. Class averages + per-enemy gap, elites/bosses/world_bosses only ----
const gapTiers = ["elite", "boss", "world_boss"];
const classSums = {}, classCounts = {};
for (const cls of classes) { classSums[cls] = 0; classCounts[cls] = 0; }
const perEnemyGap = [];
for (const r of results) {
  if (r.nonCombatOutlier || !gapTiers.includes(r.dangerClass)) continue;
  const pc = r.finalConfirm.perClass;
  for (const cls of classes) {
    if (pc[cls] != null) { classSums[cls] += pc[cls]; classCounts[cls]++; }
  }
  const vals = Object.values(pc).filter((v) => v != null);
  const gap = vals.length ? Math.max(...vals) - Math.min(...vals) : null;
  perEnemyGap.push({ id: r.id, dangerClass: r.dangerClass, perClass: pc, gap });
}
const classAverages = {};
for (const cls of classes) classAverages[cls] = classCounts[cls] ? classSums[cls] / classCounts[cls] : null;
perEnemyGap.sort((a, b) => (b.gap || 0) - (a.gap || 0));

// ---- 3. All-or-nothing / not-bracketed ----
const notBracketed = results.filter((r) => !r.nonCombatOutlier && !r.bracketed);

// ---- 4. Too hard / on target / too easy histogram ----
const histogram = { tooHard: [], onTarget: [], tooEasy: [], unmeasured: [] };
for (const r of results) {
  if (r.nonCombatOutlier) { histogram.unmeasured.push(r.id); continue; }
  const band = WIN_BANDS[r.dangerClass];
  const med = r.finalConfirm.median;
  if (med == null) histogram.unmeasured.push(r.id);
  else if (med < band.winMin) histogram.tooHard.push(r.id);
  else if (med > band.winMax) histogram.tooEasy.push(r.id);
  else histogram.onTarget.push(r.id);
}

// ---- Markdown report ----
let md = "# Phase 4 Step 4: pilot report\n\n";
md += `Solved from ${path.relative(process.cwd(), SOLVE_OUT)} -- n_search=${solveOut.nSearch}, n_confirm=${solveOut.nConfirm}, maxIter=${solveOut.maxIter}, seed=${seed}.\n`;
md += `Builds: ${classes.map((c) => `${c}:${abilityBuilds[c]}`).join(", ")} (forcePrimaryElement fire).\n`;
md += `Both-ends check run at n=${END_N} per end (party capped at LEVEL_CAP, enemy at the levelRange's own lo / min(hi, ${meetableCeiling})).\n\n`;

md += "## Per-enemy results (scale, median win rate before/after, Build C ceiling for world bosses)\n\n";
md += "| id | danger class | L (mid) | scale1 median (before) | final scale | confirm median (after) | gate | spread | Build C ceiling |\n|---|---|---|---|---|---|---|---|---|\n";
for (const r of results) {
  if (r.nonCombatOutlier) { md += `| ${r.id} | ${r.dangerClass} | L${r.L} | -- | -- | -- | NON-COMBAT OUTLIER | -- | -- |\n`; continue; }
  const gate = r.leftAlone ? "LEFT ALONE" : (!r.bracketed ? "NOT BRACKETED" : (r.inBandFull ? "IN BAND" : "IN BAND (noise)"));
  md += `| ${r.id} | ${r.dangerClass} | L${r.L} | ${pct(r.scale1.median)} | ${r.finalScale.toFixed(2)} | ${pct(r.finalConfirm.median)} | ${gate} | ${r.finalConfirm.spread != null ? (r.finalConfirm.spread * 100).toFixed(0) + "pt" : "?"} | ${r.dangerClass === "world_boss" ? pct(r.buildCConfirm.median) : "--"} |\n`;
}

md += "\n## Both-ends check (lo and min(hi,28), party capped at 25) -- reported only, not solved for\n\n";
md += "| id | levelRange | lo median | lo in range? | hi (meetable) median | hi in range? |\n|---|---|---|---|---|---|\n";
const outOfRangeEnds = [];
for (const e of endChecks) {
  if (e.skipped) { md += `| ${e.id} | -- | -- | -- | -- | skipped: ${e.skipped} |\n`; continue; }
  const loEnd = e.ends.find((x) => x.end === "lo");
  const hiEnd = e.ends.find((x) => x.end === "hi") || loEnd; // lo===hi collapses to one entry
  md += `| ${e.id} | [${e.levelRange[0]}, ${e.levelRange[1]}]${e.levelRange[1] > e.meetableHi ? ` (capped ${e.meetableHi})` : ""} | ${pct(loEnd.median)} | ${loEnd.inBand ? "yes" : "**NO**"} | ${pct(hiEnd.median)} | ${hiEnd.inBand ? "yes" : "**NO**"} |\n`;
  if (!loEnd.inBand) outOfRangeEnds.push({ id: e.id, end: "lo", L: loEnd.L, median: loEnd.median, band: e.band });
  if (hiEnd !== loEnd && !hiEnd.inBand) outOfRangeEnds.push({ id: e.id, end: "hi", L: hiEnd.L, median: hiEnd.median, band: e.band });
}
if (outOfRangeEnds.length) {
  md += `\n${outOfRangeEnds.length} end(s) outside the approved range (reported, not solved for):\n\n`;
  for (const o of outOfRangeEnds) md += `- **${o.id}** (${o.end} end, L${o.L}): median ${pct(o.median)}, approved range ${pct(o.band.winMin)}-${pct(o.band.winMax)}\n`;
} else {
  md += "\nEvery end checked landed inside its approved range.\n";
}

md += "\n## Class averages across the pilot's elites, bosses and world bosses (final scale; no class changed)\n\n";
md += "| class | average win rate (n=" + gapTiers.map((t) => perEnemyGap.filter((e) => e.dangerClass === t).length).reduce((a, b) => a + b, 0) + " enemies) |\n|---|---|\n";
for (const cls of classes) md += `| ${cls} | ${pct(classAverages[cls])} |\n`;

md += "\n### Best-to-worst class gap per enemy (elite/boss/world_boss only, worst gap first)\n\n";
md += "| id | danger class | best class | worst class | gap |\n|---|---|---|---|---|\n";
for (const e of perEnemyGap) {
  const entries = Object.entries(e.perClass).filter(([, v]) => v != null).sort((a, b) => b[1] - a[1]);
  const best = entries[0], worst = entries[entries.length - 1];
  md += `| ${e.id} | ${e.dangerClass} | ${best[0]} (${pct(best[1])}) | ${worst[0]} (${pct(worst[1])}) | ${e.gap != null ? (e.gap * 100).toFixed(0) + "pt" : "?"} |\n`;
}

md += "\n## All-or-nothing fights (no scale tested landed the real gate -- not forced)\n\n";
if (notBracketed.length) {
  md += "| id | danger class | closest above-band (too easy) | closest below-band (too hard) |\n|---|---|---|---|\n";
  for (const r of notBracketed) {
    const a = r.closestAbove ? `scale ${r.closestAbove.scale.toFixed(2)} (${pct(r.closestAbove.median)})` : "none explored";
    const b = r.closestBelow ? `scale ${r.closestBelow.scale.toFixed(2)} (${pct(r.closestBelow.median)})` : "none explored";
    md += `| ${r.id} | ${r.dangerClass} | ${a} | ${b} |\n`;
  }
} else {
  md += "None -- every pilot enemy's search bracketed its approved range (possibly within sample noise).\n";
}

md += `\n## Too hard / on target / too easy (final confirm median vs. the real gate, all ${results.length} pilot enemies)\n\n`;
md += `| too hard (${histogram.tooHard.length}) | on target (${histogram.onTarget.length}) | too easy (${histogram.tooEasy.length}) | unmeasured (${histogram.unmeasured.length}) |\n|---|---|---|---|\n`;
md += `| ${histogram.tooHard.join(", ") || "--"} | ${histogram.onTarget.join(", ") || "--"} | ${histogram.tooEasy.join(", ") || "--"} | ${histogram.unmeasured.join(", ") || "--"} |\n`;

md += "\n## Companion/mercenary deaths vs. limits, extreme-scale flags\n\n";
md += "| id | comp deaths/fight (won or fled) | merc deaths/fight (won or fled) | extreme scale? |\n|---|---|---|---|\n";
for (const r of results) {
  if (r.nonCombatOutlier) continue;
  md += `| ${r.id} | ${r.finalConfirm.companionDeathsPerFightWonOrFled != null ? r.finalConfirm.companionDeathsPerFightWonOrFled.toFixed(3) : "?"} | ${r.finalConfirm.mercenaryDeathsPerFightWonOrFled != null ? r.finalConfirm.mercenaryDeathsPerFightWonOrFled.toFixed(3) : "?"} | ${r.extremeScaleFlag ? "**YES** (scale " + r.finalScale.toFixed(2) + ")" : "no"} |\n`;
}

if (OUT_MD) {
  fs.writeFileSync(OUT_MD, md);
  console.error(`wrote ${OUT_MD}`);
} else {
  console.log(md);
}
