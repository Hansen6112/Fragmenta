#!/usr/bin/env node
/*
 * FRAGMENTA — Knowledge removal (item 6b), step 1: inventory
 *
 *   node tools/knowledge_inventory.js   # writes tools/knowledge_inventory.csv, prints a summary
 *
 * Lists every non-comment code reference to the Knowledge stat (bare
 * `knowledge`, `knowledgeReq`, `knowledgeMod`, and every Knowledge-bonus
 * field such as `archiveEternalKnowledgeBonus`), tagged by category A-F
 * from the removal spec's own replacement table, so the removal can be
 * tracked to zero. No behaviour change — this only reads source files.
 *
 * Categorization is a one-time, hand-reviewed table (FILE_RULES below),
 * not re-derived every run: which category a given line belongs to is a
 * question about what the code DOES, not something a regex can answer,
 * and the spec's own categories are fixed by file/mechanism, not by
 * keyword. A line this scan finds with no entry in FILE_RULES is
 * reported as "UNCLASSIFIED" rather than silently guessed at, so a new
 * Knowledge reference added after this inventory was built gets caught,
 * not swallowed into the wrong bucket.
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..");

const CATEGORIES = {
  A: "Profession rank gates (SKL-003/007/008) -- owner: Player Skills",
  B: "Recipe gates -- owner: Player Skills",
  C: "Combat gates and scaling -- owner: Combat (retired by the ability trees)",
  D: "Non-combat checks (dungeon puzzles, job investigation) -- owner: Tyler / dungeon author",
  E: "Race and origin identity -- owner: coder (dropped, no replacement)",
  F: "Gear and set effects -- owner: Items",
  STAT: "The Knowledge stat/growth system itself -- removed last (step 3), no category owner above",
  NARRATIVE: "Not a stat reference at all -- flavor/lore text that happens to contain the word \"knowledge\"",
};
// Categories the spec is actually tracking "to zero" -- STAT is step 3's
// own separate, final removal, and NARRATIVE was never a stat reference,
// so neither counts toward the A-F removal total the audit warning uses.
const TRACKED = ["A", "B", "C", "D", "E", "F"];

// file (relative to repo root) -> { default: category, lines: { lineNumber: category } }
// Reviewed by hand against this commit's source (18 Dec) -- re-review
// whenever a file's Knowledge-related lines actually change, not just
// when line numbers shift from unrelated edits elsewhere in the file
// (this inventory is re-run, not line-diffed, so unrelated shifts don't
// silently mis-tag anything; they just move which line number a known
// reference sits on next run).
const FILE_RULES = {
  "js/data/allies.js": { default: "STAT" },
  "js/data/classes.js": { default: "STAT" },
  "js/data/damagetypes.js": { default: "F" },
  "js/data/dungeons.js": { default: "D" },
  "js/data/effects.js": { default: "F" },
  "js/data/elementabilities.js": { default: "C" },
  "js/data/hadrian.js": { default: "STAT" },
  "js/data/items.js": { default: "STAT" },
  "js/data/lore.js": { default: "NARRATIVE" },
  "js/data/modifiers.js": { default: "F" },
  "js/data/origins.js": { default: "E" },
  "js/data/races.js": { default: "E" },
  "js/data/recipes.js": { default: "B" },
  "js/data/sets.js": { default: "NARRATIVE", lines: { 335: "F" } },
  "js/data/tactics.js": { default: "C" },
  "js/data/world.js": { default: "NARRATIVE" },
  "js/engine/combat.js": {
    default: "F",
    lines: {
      5723: "C", 5733: "C", 5753: "C", 7544: "C", 7643: "C", 7724: "C", // tactic/apothecary/element unlock gates + the Apothecary potency formula
      6019: "STAT", // creatureObj.equipmentKnowledge -- computed, never added to any live stat (combat.js:5980's own comment calls it out as inert)
    },
  },
  "js/engine/combatant.js": { default: "STAT" },
  "js/engine/crafting.js": { default: "B" },
  "js/engine/jobs.js": { default: "D" },
  "js/engine/parser.js": {
    default: "C",
    lines: { 1682: "STAT", 2453: "STAT", 2490: "B" },
  },
  "js/engine/pipeline.js": {
    default: "F",
    lines: { 2088: "C", 2184: "C", 2264: "C", 2387: "C" },
  },
  "js/engine/state.js": {
    default: "STAT",
    lines: { 290: "F", 490: "F", 747: "F" }, // archiveEternalKnowledgeBonus bookkeeping -- Archive Eternal's own tracked bonus, not the core formula
  },
  "js/main.js": { default: "STAT" },
};

const KNOWLEDGE_PATTERN = /\b[a-z_]*knowledge[a-z0-9_]*\b/i;

function walk(dir) {
  let out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out = out.concat(walk(p));
    else if (e.name.endsWith(".js")) out.push(path.relative(ROOT, p));
  }
  return out;
}

// Returns every matching row: { file, line, category, snippet }.
function scanKnowledgeReferences() {
  const rows = [];
  for (const file of walk(path.join(ROOT, "js"))) {
    const src = fs.readFileSync(path.join(ROOT, file), "utf8");
    // Same comment-stripping convention tools/audit.js's own line-scan
    // checks use (M1/M3/M4/B3/B4/P1/P3): block comments removed, then
    // only the part of each line before `//` is scanned -- a `//`
    // inside a string literal would truncate too early, but no current
    // Knowledge-related line has one.
    const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.split("//")[0]);
    const rule = FILE_RULES[file];
    codeOnly.forEach((l, i) => {
      if (!KNOWLEDGE_PATTERN.test(l)) return;
      const lineNo = i + 1;
      const category = rule ? (rule.lines && rule.lines[lineNo]) || rule.default : "UNCLASSIFIED";
      rows.push({ file, line: lineNo, category, snippet: l.trim() });
    });
  }
  return rows;
}

function toCsvField(s) {
  const str = String(s);
  return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

if (require.main === module) {
  const rows = scanKnowledgeReferences();
  const csvPath = path.join(ROOT, "tools", "knowledge_inventory.csv");
  const header = "file,line,category,snippet";
  const lines = [header, ...rows.map((r) => [r.file, r.line, r.category, r.snippet].map(toCsvField).join(","))];
  fs.writeFileSync(csvPath, lines.join("\n") + "\n");

  const counts = {};
  rows.forEach((r) => { counts[r.category] = (counts[r.category] || 0) + 1; });
  const trackedTotal = TRACKED.reduce((n, c) => n + (counts[c] || 0), 0);

  console.log(`Wrote ${rows.length} rows to ${path.relative(ROOT, csvPath)}\n`);
  console.log("By category:");
  for (const c of [...TRACKED, "STAT", "NARRATIVE", "UNCLASSIFIED"]) {
    if (!counts[c] && c !== "UNCLASSIFIED") continue;
    console.log(`  ${c.padEnd(13)} ${String(counts[c] || 0).padStart(3)}  ${CATEGORIES[c] || "(no rule matched this file/line)"}`);
  }
  console.log(`\nTracked toward zero (A-F): ${trackedTotal}`);
  if (counts.UNCLASSIFIED) {
    console.log(`\n${counts.UNCLASSIFIED} UNCLASSIFIED row(s) -- add them to FILE_RULES before relying on this count.`);
  }
}

module.exports = { scanKnowledgeReferences, CATEGORIES, TRACKED };
