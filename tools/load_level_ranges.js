#!/usr/bin/env node
/*
 * load_level_ranges.js -- loads levelRange into BESTIARY from
 * level_ranges_candidates.csv (233 creatures, Tyler still reviewing --
 * 17 Dec handoff, "work while the ability trees are pending", item 5).
 * Patches js/data/bestiary.js's source text in place, same technique
 * tools/load_damage_types_content.js already uses for the exact same
 * file, rather than writing the whole object graph back out (keeps
 * every existing comment/field order/formatting untouched).
 *
 * DON'T RUN --apply UNTIL TYLER APPROVES THE CSV. This file exists so
 * that approval becomes a one-commit load, not a scramble to write the
 * loader after the fact.
 *
 * Skips, and reports separately in the dry-run diff:
 *   - any creature that already has a levelRange (the 87 faction
 *     humanoids with an approved range today, or a second run of this
 *     same script -- idempotent, same "field already present, leave
 *     it alone" rule load_damage_types_content.js's own fields use).
 *   - scripted creatures (BESTIARY's own scriptedOnly flag) -- fixed
 *     set-piece stats, never spawned/scaled by level at all.
 *   - any CSV row whose id has no matching BESTIARY entry (a typo or
 *     a stale row, not something to guess at).
 *   - any row whose own lo/hi look invalid (lo > hi, or lo below 1).
 *
 * The CSV's exact column names aren't settled (Tyler is still
 * reviewing the file) -- this accepts a handful of reasonable header
 * spellings for the id and the two level columns (case-insensitive,
 * HEADER_ALIASES below) and fails loudly, listing the headers it
 * actually found, if none match -- a one-line alias addition once the
 * real file's exact columns are known, not a silent guess at the data.
 *
 * Dry run by default: prints the diff (every row that WOULD be
 * written, every skip and why, every unmatched row) and writes
 * nothing. Pass --apply to actually patch js/data/bestiary.js.
 *
 *   node tools/load_level_ranges.js --csv <path> [--apply] [--bestiary <path>]
 *
 * The audit rule itself (auditLevelRanges below) is written and
 * tested here, but deliberately NOT wired into tools/audit.js's own
 * live checks yet -- same reasoning the 15 Dec faction+group CSV used
 * ("No audit check added yet -- deferred until the load lands, same
 * reasoning as weaponCategory... every pack/squad creature would fail
 * it today", a9ad5f9). Today, most of the ~144 creatures this loader
 * will eventually cover still have no levelRange at all (the
 * SPAWN_RARITIES stopgap, js/data/creaturetags.js's own
 * levelRangeForCreature) -- adding the check to the live audit now
 * would fail on every one of them, which isn't a content bug, just a
 * load that hasn't happened yet. Wire it into tools/audit.js's own
 * "level-range" section (near SPAWN_RARITY_UNLOCK_LEVEL_TABLE) in the
 * SAME commit as the real --apply run, once Tyler approves the CSV.
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");

// Reads BESTIARY from the exact file this run will also write to --
// NOT via tools/sim/sim_common.js's buildSandbox(), which always loads
// js/data/bestiary.js from ITS OWN hardcoded ROOT path regardless of
// --bestiary. Using that here would read one file (the real one) while
// writing another (whatever --bestiary points at), silently breaking
// idempotency and the skip-already-approved rule for any caller that
// overrides --bestiary (this script's own test fixture included).
// bestiary.js is pure data (`const BESTIARY = {...}`, no calls out to
// any other js/ file at module scope), so a minimal vm eval of just
// this one file is enough -- no need for the full engine sandbox.
function readBestiary(bestiaryPath) {
  const src = fs.readFileSync(bestiaryPath, "utf8");
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(src + "\n;this.BESTIARY = BESTIARY;", ctx, { filename: bestiaryPath });
  return ctx.BESTIARY;
}

const args = process.argv.slice(2);
const argVal = (flag, def) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : def; };
const CSV_PATH = argVal("--csv", null);
const APPLY = args.includes("--apply");
const BESTIARY_PATH = argVal("--bestiary", path.join(ROOT, "js/data/bestiary.js"));

const HEADER_ALIASES = {
  id: ["id", "creature", "creature_id", "creatureid", "bestiary_id", "bestiaryid"],
  lo: ["lo", "low", "min", "levelrangelo", "level_min", "levelmin", "level_lo", "levellow", "levelrange_lo"],
  hi: ["hi", "high", "max", "levelrangehi", "level_max", "levelmax", "level_hi", "levelhigh", "levelrange_hi"],
  // 18 Dec: Tyler's real level_ranges_candidates.csv (233 rows) has no
  // separate lo/hi columns at all -- one combined "lo-hi" column
  // instead (its own proposed_range, e.g. "1-30"). Tried only if lo/hi
  // aren't both found (see loadCsvRows below).
  range: ["range", "level_range", "levelrange", "proposed_range", "proposedrange", "proposed_level_range"],
};

// Same hand-rolled CSV parser as tools/load_damage_types_content.js
// (handles quoted fields with embedded commas/quotes) -- kept as its
// own copy rather than a shared module, matching that file's own
// precedent of a small per-script parser rather than growing a new
// shared dependency for one function.
function parseCSV(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n") {
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else if (c === "\r") {
      // skip
    } else {
      field += c;
    }
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  if (rows.length && rows[rows.length - 1].every((f) => f === "")) rows.pop();
  const header = rows[0] || [];
  return { header, rows: rows.slice(1) };
}

function findHeaderIndex(header, aliases) {
  const lower = header.map((h) => h.toLowerCase().trim());
  for (const a of aliases) {
    const idx = lower.indexOf(a);
    if (idx >= 0) return idx;
  }
  return -1;
}

// Splits a combined "lo-hi" cell (e.g. "1-30") into its two numbers.
// Anything else (a scripted creature's own "(scripted)" marker, a
// blank cell, stray text) returns nulls -- computeDiff's own
// scriptedOnly check runs BEFORE it ever looks at lo/hi, so a
// scripted row's unparseable range never reaches the invalid-number
// check; any other row that fails to parse correctly lands in
// computeDiff's own "invalid" bucket instead, same as a bad separate-
// column value would.
function splitRange(raw) {
  const m = /^\s*(\d+)\s*-\s*(\d+)\s*$/.exec(raw || "");
  return m ? { lo: m[1], hi: m[2] } : { lo: "", hi: "" };
}

function loadCsvRows(csvText) {
  const { header, rows } = parseCSV(csvText);
  const idIdx = findHeaderIndex(header, HEADER_ALIASES.id);
  const loIdx = findHeaderIndex(header, HEADER_ALIASES.lo);
  const hiIdx = findHeaderIndex(header, HEADER_ALIASES.hi);
  if (idIdx >= 0 && loIdx >= 0 && hiIdx >= 0) {
    return rows.map((r) => ({ id: (r[idIdx] || "").trim(), lo: (r[loIdx] || "").trim(), hi: (r[hiIdx] || "").trim() })).filter((r) => r.id);
  }
  const rangeIdx = findHeaderIndex(header, HEADER_ALIASES.range);
  if (idIdx >= 0 && rangeIdx >= 0) {
    return rows.map((r) => ({ id: (r[idIdx] || "").trim(), ...splitRange(r[rangeIdx]) })).filter((r) => r.id);
  }
  throw new Error(
    `load_level_ranges: couldn't find a usable set of columns in the CSV header (need id + either lo/hi or one combined range column).\n` +
    `  header found: ${JSON.stringify(header)}\n` +
    `  id matched: ${idIdx >= 0 ? header[idIdx] : "NONE"}, lo matched: ${loIdx >= 0 ? header[loIdx] : "NONE"}, hi matched: ${hiIdx >= 0 ? header[hiIdx] : "NONE"}, range matched: ${rangeIdx >= 0 ? header[rangeIdx] : "NONE"}\n` +
    `  add the real column name to HEADER_ALIASES above once Tyler's exact CSV format is known.`
  );
}

// Classifies every CSV row against the real BESTIARY (read via the
// normal sandboxed require path -- tools/sim/sim_common.js's own
// buildSandbox, read-only here, just for the skip rules) into
// exactly one bucket. Never mutates anything.
function computeDiff(bestiary, csvRows) {
  const toApply = [], skippedApproved = [], skippedScripted = [], notFound = [], invalid = [];
  for (const row of csvRows) {
    const t = bestiary[row.id];
    if (!t) { notFound.push(row); continue; }
    if (t.scriptedOnly) { skippedScripted.push(row); continue; }
    if (t.levelRange) { skippedApproved.push(row); continue; }
    const lo = Number(row.lo), hi = Number(row.hi);
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo < 1 || lo > hi) { invalid.push(row); continue; }
    toApply.push({ id: row.id, lo, hi });
  }
  return { toApply, skippedApproved, skippedScripted, notFound, invalid };
}

// Patches js/data/bestiary.js's SOURCE TEXT in place -- same technique
// tools/load_damage_types_content.js's own loadCreatures uses on this
// exact file: find the entry's own `  id: {` opening line, splice the
// new field in right after it (the simplest stable anchor, regardless
// of what other fields that entry does or doesn't have).
function applyToBestiarySource(bestiaryPath, toApply) {
  const lines = fs.readFileSync(bestiaryPath, "utf8").split("\n");
  const notFoundInSource = [];
  for (const { id, lo, hi } of toApply) {
    const keyLine = `  ${id}: {`;
    const startIdx = lines.findIndex((l) => l === keyLine);
    if (startIdx < 0) { notFoundInSource.push(id); continue; }
    lines.splice(startIdx + 1, 0, `    levelRange: [${lo}, ${hi}],`);
  }
  if (notFoundInSource.length) {
    throw new Error(`load_level_ranges: computeDiff approved these ids but their exact "  id: {" opening line wasn't found in the source text (formatting drift?): ${notFoundInSource.join(", ")}`);
  }
  fs.writeFileSync(bestiaryPath, lines.join("\n"));
}

// Item 5's own audit rule: "every non-scripted creature has a
// levelRange, and its lower bound is at or above its rarity's unlock
// level." A DIFFERENT, new invariant from tools/audit.js's existing
// "level-range" check (which only looks at entries that ALREADY have
// a levelRange, and only checks the UPPER bound reaches the unlock
// level at all -- "could never spawn" -- never the lower bound, and
// never that a levelRange exists in the first place). levelBandExempt
// creatures are skipped here too, same reasoning the existing check's
// own skip already documents: "hand-placed only -- never randomly
// rolled, so the unlock-eligibility window doesn't apply."
// unlockLevelTable: pass js/data/creaturetags.js's own
// SPAWN_RARITY_UNLOCK_LEVEL (common:1, uncommon:6, rare:11, epic:16,
// unique:21) -- not hardcoded here, so this stays correct if that
// table's own values ever move.
function auditLevelRanges(bestiary, unlockLevelTable) {
  const errors = [];
  for (const [id, c] of Object.entries(bestiary)) {
    if (c.scriptedOnly || c.levelBandExempt) continue;
    if (!c.levelRange) { errors.push(`${id}: missing levelRange`); continue; }
    const [lo] = c.levelRange;
    const unlock = c.unlockLevel ?? unlockLevelTable[c.spawnRarity] ?? unlockLevelTable.common;
    if (lo < unlock) errors.push(`${id}.levelRange ${JSON.stringify(c.levelRange)}'s own lower bound (${lo}) is below its spawnRarity "${c.spawnRarity || "common"}"'s unlock level (${unlock})`);
  }
  return errors;
}

function main() {
  if (!CSV_PATH) {
    console.error("usage: node tools/load_level_ranges.js --csv <path> [--apply] [--bestiary <path>]");
    process.exit(1);
  }
  const bestiary = readBestiary(BESTIARY_PATH);
  const csvRows = loadCsvRows(fs.readFileSync(CSV_PATH, "utf8"));
  const diff = computeDiff(bestiary, csvRows);

  console.log(`${csvRows.length} CSV row(s) read from ${CSV_PATH}`);
  console.log(`  ${diff.toApply.length} to ${APPLY ? "apply" : "apply (dry run -- pass --apply to write)"}`);
  console.log(`  ${diff.skippedApproved.length} skipped (already has an approved levelRange)`);
  console.log(`  ${diff.skippedScripted.length} skipped (scriptedOnly)`);
  console.log(`  ${diff.notFound.length} not found in BESTIARY`);
  console.log(`  ${diff.invalid.length} invalid (lo/hi not both numbers, lo < 1, or lo > hi)`);

  if (diff.toApply.length) {
    console.log("\nto " + (APPLY ? "apply" : "apply:"));
    for (const r of diff.toApply.slice(0, 50)) console.log(`  ${r.id}: levelRange = [${r.lo}, ${r.hi}]`);
    if (diff.toApply.length > 50) console.log(`  ... and ${diff.toApply.length - 50} more`);
  }
  if (diff.notFound.length) {
    console.log("\nnot found in BESTIARY (typo, or a stale CSV row):");
    for (const r of diff.notFound.slice(0, 20)) console.log(`  ${r.id}`);
    if (diff.notFound.length > 20) console.log(`  ... and ${diff.notFound.length - 20} more`);
  }
  if (diff.invalid.length) {
    console.log("\ninvalid rows:");
    for (const r of diff.invalid.slice(0, 20)) console.log(`  ${r.id}: lo=${JSON.stringify(r.lo)} hi=${JSON.stringify(r.hi)}`);
    if (diff.invalid.length > 20) console.log(`  ... and ${diff.invalid.length - 20} more`);
  }

  if (APPLY) {
    if (!diff.toApply.length) { console.log("\nnothing to apply."); return; }
    applyToBestiarySource(BESTIARY_PATH, diff.toApply);
    console.log(`\nwrote ${diff.toApply.length} levelRange field(s) to ${BESTIARY_PATH}`);
  } else {
    console.log("\nDRY RUN -- nothing written. Pass --apply to write.");
  }
}

if (require.main === module) main();

// Exported for tools/tests/phase4_level_range_loader_ledger.js (17 Dec
// handoff, item 5) -- a synthetic CSV fixture, since the real
// level_ranges_candidates.csv doesn't exist in this environment yet
// (Tyler is still reviewing it).
module.exports = { parseCSV, loadCsvRows, computeDiff, applyToBestiarySource, readBestiary, auditLevelRanges, splitRange, HEADER_ALIASES };
