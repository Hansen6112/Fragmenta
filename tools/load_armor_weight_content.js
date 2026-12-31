#!/usr/bin/env node
/*
 * Loads the reviewed armor-weight-candidates/chests.csv onto ITEM_DEFS,
 * the same idempotent-patch pattern as load_weapon_categories.js. Every
 * chest item with a "high" or "medium" confidence proposal gets
 * `armorWeight` ("light" or "heavy") -- the 36 "low"/unresolved rows
 * (ambiguous by name alone -- generic names like "Commander Armor",
 * "Veteran Legion Armor V1/V2/V3", "blood oak brigandine") are left
 * untagged on purpose (31 Dec 2026, Tyler): neither Iron Hide's nor
 * Light Step/Sidestep's bonus applies to those specific items, same as
 * every chest item's status quo today, until someone reviews them by
 * hand. This unblocks the bug (both bonuses now have real matching
 * gear) without inventing a classification for gear nobody has
 * reviewed.
 *
 * Usage: node tools/load_armor_weight_content.js
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const CSV_PATH = path.join(ROOT, "armor-weight-candidates/chests.csv");
const ITEMS_PATH = path.join(ROOT, "js/data/items.js");

function parseCSV(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else { inQuotes = false; }
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); field = ""; rows.push(row); row = []; }
    else if (c === "\r") { /* skip */ }
    else field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  if (rows.length && rows[rows.length - 1].every((f) => f === "")) rows.pop();
  const header = rows[0];
  return rows.slice(1).map((r) => {
    const obj = {};
    header.forEach((h, i) => (obj[h] = r[i] !== undefined ? r[i] : ""));
    return obj;
  });
}

function q(v) {
  return JSON.stringify(v);
}

function main() {
  const rows = parseCSV(fs.readFileSync(CSV_PATH, "utf8"));
  const lines = fs.readFileSync(ITEMS_PATH, "utf8").split("\n");
  let loaded = 0;
  let skippedUnresolved = 0;
  const notFound = [];

  for (const row of rows) {
    const item = row.item;
    if (!item) continue;
    if (row.confidence !== "high" && row.confidence !== "medium") { skippedUnresolved++; continue; }
    const weight = row.proposed;
    if (weight !== "light" && weight !== "heavy") { skippedUnresolved++; continue; }
    const quotedKeyLine = `  ${q(item)}: {`;
    const bareKeyLine = /^[A-Za-z_$][\w$]*$/.test(item) ? `  ${item}: {` : null;
    let idx = lines.findIndex((l) => l.startsWith(quotedKeyLine));
    if (idx < 0 && bareKeyLine) idx = lines.findIndex((l) => l.startsWith(bareKeyLine));
    if (idx < 0) { notFound.push(item); continue; }
    if (/\barmorWeight:/.test(lines[idx])) continue; // already loaded (rerun)
    lines[idx] = lines[idx].replace(/\{/, `{ armorWeight: ${q(weight)},`);
    loaded++;
  }

  fs.writeFileSync(ITEMS_PATH, lines.join("\n"));
  console.log(`loaded armorWeight onto ${loaded} item(s); ${skippedUnresolved} unresolved row(s) left untagged`);
  if (notFound.length) console.log("NOT FOUND in ITEM_DEFS:", notFound);
}

main();
