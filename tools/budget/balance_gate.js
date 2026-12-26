#!/usr/bin/env node
/*
 * FRAGMENTA -- balance_gate.js (Phase 4 Step 4b: the gate harness, P4-4 +
 * P4-7, per fragmenta-combat-phase4-spec_1.md v0.4 §3 step 4b).
 *
 *   node tools/budget/balance_gate.js --n 150 [--out <file.json>] [--anchors id1,id2] [--classes warrior,scout] [--seed 4242] [--coverMitigation 0.30] [--primaryElement fire] [--abilityBuild warrior:bulwark] [--orderSensitivity]
 *
 * --coverMitigation (18 Dec, Tyler's own milestone-run request): sets
 * COVER_INCOMING_MITIGATION (engine/formation.js) in every worker's own
 * sandbox via setCoverIncomingMitigationOverride, mirroring
 * boss_sweep.js's own flag of the same name -- so the milestone run can
 * compare the real 0.30 value against 0.20/0.15 side by side on the
 * gate's own cells too. Default unset -- the setter is never called,
 * so the gate keeps today's real 0.30 behavior unless this flag is
 * passed explicitly.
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
 *
 * 17 Dec handoff, item 6 (run-cost item): newBucket/foldFight/
 * summarizeBucket/gateVerdict/levelFor/eligibleAnchors/the GATE_TABLE
 * constants, plus the per-(anchor,class) cell runner and the Heated
 * Mist cell runner, moved to balance_gate_core.js (byte-identical
 * bodies) so balance_gate_worker.js can share them. main() now runs
 * every (anchor, class) cell -- and every Heated Mist class slice --
 * in parallel via worker_threads, one task per cell, mirroring
 * boss_sweep.js's/solve.js's own worker split: each worker builds its
 * own sandbox and folds its own fights into LOCAL bucket-by-
 * encounterClass maps (exactly what main()'s own per-cell
 * partyCellByClass/soloCellByClass always were), and the main thread
 * merges every task's buckets into the real global partyBuckets/
 * soloBuckets via mergeBucketInto -- a pure sum/max fold, provably
 * identical to folding every fight sequentially into one bucket
 * regardless of how fights are grouped into tasks (see
 * balance_gate_core.js's own comment on mergeBucketInto). Tasks are
 * reassembled in the ORIGINAL (anchor, class) order before anything
 * is printed or written, so the report and --out JSON are
 * byte-identical to the old sequential run's own output, same
 * determinism check solve.js's own split used (combat_rebuild_phase4_notes.md's
 * run-cost section).
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { Worker } = require("worker_threads");
const { buildSandbox, pickSeed } = require("../sim/sim_common");
const {
  GATE_TABLE, WORLD_BOSS_CEILING, FLOOR_MIN_WIN,
  levelFor, eligibleAnchors, newBucket, foldFight, mergeBucketInto, summarizeBucket, gateVerdict,
} = require("./balance_gate_core");

// Formation/Ambush spec v0.2 step 6: the two ambush states the spec
// asks the gate to report (not gate) for Normal and Elite dangerClass
// anchors. "none" isn't here -- that's what every existing cell above
// already measures (sim_common.js's own blanket default), so it needs
// no extra pass.
const AMBUSH_INFO_STATES = ["party", "enemy"];

const args = process.argv.slice(2);
const argVal = (flag, def) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : def; };
const N = Number(argVal("--n", 150));
const OUT = argVal("--out", null);
const ANCHORS_FILTER = argVal("--anchors", null); // comma list, for a quick smoke run
const CLASSES_FILTER = argVal("--classes", null); // comma list
const SEED = argVal("--seed", null) != null ? Number(argVal("--seed", null)) >>> 0 : pickSeed();
const COVER_MITIGATION = argVal("--coverMitigation", null) != null ? Number(argVal("--coverMitigation", null)) : null;
// Summons and traps spec v0.2 (22 Dec), Part 3 step 5: "balance_gate
// ceiling scenario (d) runs Twin Sentinels and Ossuary builds once
// the trees exist." Comma list of sim_common.js's own BUILD_VARIANTS
// names; omitted, runAnchorClassCell's own default keeps today's
// exact single-"buildC" ceiling check -- same "off unless a caller
// opts in" shape as --coverMitigation just above.
const BUILD_VARIANTS_ARG = argVal("--buildVariants", null);
const BUILD_VARIANTS = BUILD_VARIANTS_ARG ? BUILD_VARIANTS_ARG.split(",").map((s) => s.trim()) : null;
// Warrior class trees (23 Dec), reference-build wiring: --abilityBuild
// classId:treeId[,classId:treeId...] -- one of sim_common.js's own
// referenceAbilityBuildSpecs entries per class, applied to that
// class's own sensible-reference-player fights in every cell
// (runAnchorClassCell's new abilityBuilds param). Omitted (every
// existing invocation of this file), ABILITY_BUILDS stays null and
// runAnchorClassCell's own default (undefined) keeps today's
// byte-identical behavior for every class.
const ABILITY_BUILD_ARG = argVal("--abilityBuild", null);
const ABILITY_BUILDS = ABILITY_BUILD_ARG
  ? Object.fromEntries(ABILITY_BUILD_ARG.split(",").map((pair) => pair.trim().split(":")))
  : null;
// --primaryElement (task #36, the real milestone run): a single
// ELEMENTS_FOR_SIM id (e.g. "fire"), forced onto every mage/bruise
// fight in this run via sim_common.js's own makePlayer/
// runFightSensible forcePrimaryElement param -- same "off unless a
// caller opts in" shape as --coverMitigation/--abilityBuild above.
// Omitted (every existing invocation), PRIMARY_ELEMENT stays null and
// every call keeps today's byte-identical random-per-fight pick.
const PRIMARY_ELEMENT = argVal("--primaryElement", null);
// --orderSensitivity (task #42, Tyler's 26 Dec follow-up to the
// Interpose balance check): report-only, requires --abilityBuild. For
// each named class:tree, reruns that class's own cells (same anchors/
// n/seed as the main gate, so only the ability-priority ORDER differs)
// under 4 policy orderings -- sensibleClassAction's own "primaryFirst"
// (today's real default once a primary tree is set), "offTreeFirst"
// (the same partition, deliberately inverted), "reversed" (raw
// REFERENCE_POLICY order, reversed, ignoring the partition), and
// "basicOnly" (no ability ever fires -- the floor the other three are
// measured against). "No wider AI work now" -- this compares existing
// orderings, it doesn't search for a better one; a boolean, no value.
const ORDER_SENSITIVITY = args.includes("--orderSensitivity");
const ORDER_SENSITIVITY_MODES = ["primaryFirst", "offTreeFirst", "reversed", "basicOnly"];
console.error(`seed: ${SEED}`);

const HEATED_MIST_ANCHOR = "ancientSkrelDrak";

function runWorker(tasks, policyOrderMode) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, "balance_gate_worker.js"), {
      workerData: { tasks, n: N, seed: SEED, coverMitigation: COVER_MITIGATION, buildVariants: BUILD_VARIANTS, abilityBuilds: ABILITY_BUILDS, forcePrimaryElement: PRIMARY_ELEMENT, policyOrderMode },
    });
    worker.on("message", resolve);
    worker.on("error", reject);
  });
}

// --orderSensitivity's own dispatch: same worker-pool/chunking shape
// main() uses for the real gate cells, just for a smaller task list
// (one class's worth of "cell" tasks, no heatedMist/ambush) run once
// per policyOrderMode, and folded down to party-only per-encounterClass
// win rates -- report only, nothing here feeds GATE_TABLE/gateVerdict.
async function runOrderSensitivityCells(tasks, policyOrderMode) {
  const numWorkers = Math.max(1, Math.min(os.cpus().length, tasks.length || 1));
  const chunks = Array.from({ length: numWorkers }, () => []);
  tasks.forEach((t, i) => chunks[i % numWorkers].push(t));
  const nonEmptyChunks = chunks.filter((c) => c.length);
  const workerMaps = nonEmptyChunks.length ? await Promise.all(nonEmptyChunks.map((c) => runWorker(c, policyOrderMode))) : [];
  const merged = Object.assign({}, ...workerMaps);
  const partyBuckets = {};
  for (const t of tasks) {
    const r = merged[t.key];
    if (!r) continue;
    for (const [ec, b] of Object.entries(r.partyCellByClass)) {
      (partyBuckets[ec] = partyBuckets[ec] || newBucket());
      mergeBucketInto(partyBuckets[ec], b);
    }
  }
  const winRates = {};
  for (const ec of Object.keys(GATE_TABLE)) {
    const s = summarizeBucket(partyBuckets[ec]);
    winRates[ec] = s ? s.winRate : null;
  }
  return winRates;
}

async function main() {
  const sb = buildSandbox(true);
  const anchors = eligibleAnchors(sb, ANCHORS_FILTER);
  const classes = CLASSES_FILTER ? CLASSES_FILTER.split(",").map((s) => s.trim()) : sb.CLASS_IDS;

  // 17 Dec handoff, item 3: which anchors are world_boss, known
  // statically from the Codex (not from how any individual fight
  // happened to spawn) -- same set main() always computed, just read
  // once up front so the task list can request each one's own Build C
  // ceiling pass without a second lookup per task.
  const worldBossAnchors = new Set(anchors.filter((id) => sb.BESTIARY[id].dangerClass === "world_boss"));
  const heatedMistL = levelFor(sb, HEATED_MIST_ANCHOR);
  // Formation/Ambush spec v0.2 step 6: "Normal and Elite" means these
  // anchors' own STATIC dangerClass (the Codex field), same lookup
  // worldBossAnchors above already uses -- not a per-fight measured
  // encounterClass, which can vary fight to fight.
  const ambushDangerClasses = { normal: [], elite: [] };
  for (const id of anchors) {
    const dc = sb.BESTIARY[id].dangerClass || "normal";
    if (ambushDangerClasses[dc]) ambushDangerClasses[dc].push(id);
  }

  // Task list, built in the exact anchor-major/class-minor order the
  // old sequential main() visited -- the one thing the final merge
  // depends on to reproduce `cells`'s own order byte-for-byte,
  // regardless of which worker computes which task or which one
  // finishes first.
  const tasks = [];
  for (const id of anchors) {
    const L = levelFor(sb, id);
    for (const cls of classes) {
      tasks.push({ type: "cell", key: `${id}:${cls}`, anchorId: id, cls, L, isWorldBoss: worldBossAnchors.has(id) });
    }
  }
  for (const cls of classes) {
    tasks.push({ type: "heatedMist", key: `heatedMist:${cls}`, anchorId: HEATED_MIST_ANCHOR, cls, L: heatedMistL });
  }
  // Formation/Ambush spec v0.2 step 6: one task per (anchor, class,
  // ambushState) for every Normal/Elite-dangerClass anchor -- folded
  // below into 4 buckets (one per dangerClass x ambushState pair), not
  // split further by anchor or class, matching the spec's own "cells
  // for Normal and Elite" framing.
  for (const dc of Object.keys(ambushDangerClasses)) {
    for (const id of ambushDangerClasses[dc]) {
      const L = levelFor(sb, id);
      for (const cls of classes) {
        for (const ambushState of AMBUSH_INFO_STATES) {
          tasks.push({ type: "ambush", key: `ambush:${dc}:${ambushState}:${id}:${cls}`, anchorId: id, cls, L, dangerClass: dc, ambushState });
        }
      }
    }
  }

  // One worker per core (capped to the number of tasks there actually
  // are), each given a contiguous slice -- same chunking shape
  // boss_sweep.js's/solve.js's own main() already uses; which slice a
  // worker gets doesn't matter since every task's own RNG stream is
  // seeded from (SEED, its own key), a pure function of that key alone.
  const numWorkers = Math.max(1, Math.min(os.cpus().length, tasks.length || 1));
  const chunks = Array.from({ length: numWorkers }, () => []);
  tasks.forEach((t, i) => chunks[i % numWorkers].push(t));
  const nonEmptyChunks = chunks.filter((c) => c.length);
  const workerMaps = nonEmptyChunks.length ? await Promise.all(nonEmptyChunks.map(runWorker)) : [];
  const merged = Object.assign({}, ...workerMaps);

  const partyBuckets = {}; // encounterClass -> bucket (what's gated)
  const soloBuckets = {}; // encounterClass -> bucket (reported, never gated)
  const cells = [];
  const floorViolations = [];
  // 17 Dec handoff, item 3: id -> { L, perClass: {cls: winRate} } for
  // every world_boss-dangerClass anchor.
  const worldBossCeilingByAnchor = {};
  for (const id of worldBossAnchors) worldBossCeilingByAnchor[id] = { L: levelFor(sb, id), perClass: {}, perClassByVariant: {} };

  let heatedMistBurningSum = 0, heatedMistTotalSum = 0, heatedMistFights = 0, heatedMistKillingBlows = 0, heatedMistFades = 0;
  // Formation/Ambush spec v0.2 step 6: "dangerClass:ambushState" -> bucket
  // (e.g. "normal:party", "elite:enemy") -- report only, except the
  // spec's own exception for "enemy ambushes", checked the same way
  // floorViolations already checks runAnchorClassCell's partyWinRate.
  const ambushInfoBuckets = {};
  const ambushEnemyFloorViolations = [];

  // Reassemble by walking `tasks` in its ORIGINAL order (not completion
  // order, not Object.keys(merged) order) -- this is what actually
  // guarantees `cells`'s own order, and every running sum below, match
  // the old sequential version byte-for-byte.
  for (const t of tasks) {
    const r = merged[t.key];
    if (t.type === "heatedMist") {
      heatedMistFights += r.fights;
      heatedMistBurningSum += r.burningSum;
      heatedMistTotalSum += r.totalSum;
      heatedMistKillingBlows += r.killingBlows;
      heatedMistFades += r.fades;
      continue;
    }
    if (t.type === "ambush") {
      const key = `${t.dangerClass}:${t.ambushState}`;
      (ambushInfoBuckets[key] = ambushInfoBuckets[key] || newBucket());
      mergeBucketInto(ambushInfoBuckets[key], r.bucket);
      if (t.ambushState === "enemy" && r.winRate != null && r.winRate < FLOOR_MIN_WIN) {
        ambushEnemyFloorViolations.push({ anchor: t.anchorId, cls: t.cls, L: t.L, dangerClass: t.dangerClass, winRate: r.winRate });
      }
      continue;
    }
    for (const [ec, b] of Object.entries(r.partyCellByClass)) {
      (partyBuckets[ec] = partyBuckets[ec] || newBucket());
      mergeBucketInto(partyBuckets[ec], b);
    }
    for (const [ec, b] of Object.entries(r.soloCellByClass)) {
      (soloBuckets[ec] = soloBuckets[ec] || newBucket());
      mergeBucketInto(soloBuckets[ec], b);
    }
    cells.push(r.cellEntry);
    if (r.partyWinRate != null && r.partyWinRate < FLOOR_MIN_WIN) {
      floorViolations.push({ anchor: t.anchorId, cls: t.cls, L: t.L, partyWinRate: r.partyWinRate });
    }
    if (t.isWorldBoss) {
      worldBossCeilingByAnchor[t.anchorId].perClass[t.cls] = r.buildCCeilingWinRate;
      // Step 5: always carries at least {buildC: <rate>} (the same
      // number perClass[cls] already holds, under its own name) and,
      // with --buildVariants naming more, each extra variant's own
      // rate too -- reported ALONGSIDE perClass, never replacing it,
      // so every existing consumer of perClass (the median/ceilingFlag
      // below included) sees the exact same buildC-only numbers as
      // before this change.
      if (r.buildCeilingWinRateByVariant) worldBossCeilingByAnchor[t.anchorId].perClassByVariant[t.cls] = r.buildCeilingWinRateByVariant;
    }
  }

  // --orderSensitivity (task #42): needs --abilityBuild to mean
  // anything -- without a primary tree there's no partition to vary.
  // Scoped to just the class(es) named there, same anchors/n/seed as
  // the real gate above, so only the ability-priority order differs
  // between modes.
  let orderSensitivity = null;
  if (ORDER_SENSITIVITY) {
    if (!ABILITY_BUILDS) {
      console.log("\n--orderSensitivity: skipped -- needs --abilityBuild classId:treeId to name which class's ordering to compare.");
    } else {
      const osClasses = Object.keys(ABILITY_BUILDS);
      const osTasks = [];
      for (const id of anchors) {
        const L = levelFor(sb, id);
        for (const cls of osClasses) {
          osTasks.push({ type: "cell", key: `${id}:${cls}`, anchorId: id, cls, L, isWorldBoss: worldBossAnchors.has(id) });
        }
      }
      orderSensitivity = {};
      console.log(`\n--orderSensitivity: ${osClasses.join(",")}, ${ORDER_SENSITIVITY_MODES.length} orderings, same ${anchors.length} anchors/n=${N}/seed=${SEED} as above (report only, not gated):`);
      for (const mode of ORDER_SENSITIVITY_MODES) {
        const winRates = await runOrderSensitivityCells(osTasks, mode);
        orderSensitivity[mode] = winRates;
        const line = Object.keys(GATE_TABLE).map((ec) => `${ec}=${winRates[ec] == null ? "n/a" : (winRates[ec] * 100).toFixed(1) + "%"}`).join("  ");
        console.log(`  ${mode.padEnd(14)} ${line}`);
      }
    }
  }

  const worldBossCeilingReport = Object.entries(worldBossCeilingByAnchor).map(([id, { L, perClass, perClassByVariant }]) => {
    const rates = Object.values(perClass).filter((v) => v != null).sort((a, b) => a - b);
    const med = rates.length ? rates[Math.floor((rates.length - 1) / 2)] : null;
    return { anchor: id, L, perClass, perClassByVariant, median: med, ceilingFlag: med != null && med >= WORLD_BOSS_CEILING };
  });

  // 17 Dec handoff, item 4: Heated Mist's own damage share + killing-
  // blow/fade rate, report only -- see sim_common.js's own header
  // comment.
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

  // Formation/Ambush spec v0.2 step 6: summarizeBucket per
  // (dangerClass, ambushState) pair, report only -- never passed
  // through gateVerdict/GATE_TABLE, these aren't gated bands.
  const ambushInfo = {};
  for (const dc of Object.keys(ambushDangerClasses)) {
    ambushInfo[dc] = {};
    for (const ambushState of AMBUSH_INFO_STATES) {
      ambushInfo[dc][ambushState] = summarizeBucket(ambushInfoBuckets[`${dc}:${ambushState}`]);
    }
  }

  const payload = {
    generatedAt: new Date().toISOString(), n: N, seed: SEED, coverMitigation: COVER_MITIGATION,
    abilityBuilds: ABILITY_BUILDS, primaryElement: PRIMARY_ELEMENT,
    anchorsConsidered: anchors.length, classes,
    summary, floorViolations, cells, worldBossCeiling: worldBossCeilingReport, heatedMist: heatedMistReport,
    ambushInfo, ambushEnemyFloorViolations, orderSensitivity,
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

  // Formation/Ambush spec v0.2 step 6: "party ambushes"/"enemy ambushes"
  // cells for Normal and Elite, report only -- except the "enemy
  // ambushes" cell must still clear the P4-7 floor (the spec's own
  // exception), checked separately below since it isn't part of the
  // normal GATE_TABLE loop above.
  console.log("");
  for (const dc of Object.keys(ambushInfo)) {
    for (const ambushState of AMBUSH_INFO_STATES) {
      const s = ambushInfo[dc][ambushState];
      const label = `${dc} ambush:${ambushState}`;
      if (!s) { console.log(`${label.padEnd(24)}  (no fights spawned)`); continue; }
      console.log(`${label.padEnd(24)}  win=${(s.winRate * 100).toFixed(1)}%  n=${s.n}  -- report only, no gate${ambushState === "enemy" ? ` (still must clear the ${(FLOOR_MIN_WIN * 100).toFixed(0)}% floor)` : ""}`);
    }
  }
  console.log(`P4-7 floor, 'enemy ambushes' cells (must stay >= ${(FLOOR_MIN_WIN * 100).toFixed(0)}% per the spec's own exception): ${ambushEnemyFloorViolations.length} violation(s)`);
  if (ambushEnemyFloorViolations.length) {
    for (const v of ambushEnemyFloorViolations.slice(0, 20)) console.log(`  ${v.anchor} (${v.cls}, L${v.L}, ${v.dangerClass}): ${(v.winRate * 100).toFixed(1)}%`);
    if (ambushEnemyFloorViolations.length > 20) console.log(`  ... and ${ambushEnemyFloorViolations.length - 20} more`);
  }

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
// Re-exported from balance_gate_core.js (17 Dec run-cost item moved
// their bodies there), not redefined here, so there is exactly one
// copy of each.
module.exports = require("./balance_gate_core");
