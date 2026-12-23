#!/usr/bin/env node
/*
 * Ability Trees Engine Build List, Tier 1 item 3 ("Weapon, armor and
 * shield tags"): loads the reviewed weapon-category-candidates/
 * weapons.csv onto ITEM_DEFS, the same idempotent-patch pattern as
 * tools/load_damage_types_content.js. Every mainhand/offhand item gets
 * `weaponCategory` (one of WEAPON_CATEGORIES from data/equipment.js) --
 * nothing else changes.
 *
 * The CSV (generated 14 Dec by generate_weapon_category_candidates.js,
 * never loaded) is ~84% "high" confidence -- an unambiguous keyword
 * match -- and those rows are taken as-is. The remaining "medium"/"low"
 * rows (86 of 524) were hand-reviewed for this load (23 Dec) against
 * each item's damageType/bonuses/set and any existing comment, and are
 * resolved here as OVERRIDES on top of the CSV's own proposal. Two
 * notes for Tyler:
 *
 *   - The generator's offhand rules fold "ward"/"disc"/"guard"-named
 *     items into "shield" by default (medium confidence). The Warrior
 *     doc's own engine-dependency note calls out "ward discs" as a
 *     THIRD category mixed in with shields and quivers, implying they
 *     should NOT grant Bulwark's "needs shield" bonuses. This load
 *     keeps the established generator default (shield) since no
 *     separate offhand category exists in the reviewed vocabulary --
 *     flagging for a decision on whether ward/focus-named offhand gear
 *     should be carved out as its own non-shield category.
 *   - "Weighted Arena Net" and "Sailor's Hook" fit no offhand category
 *     well (no def, so not a shield; not literally a blade). Loaded as
 *     "dagger" (the closest existing bucket: a handheld offhand combat
 *     item) -- flagged as an odd fit.
 *   - "Akharu Riding Harness" / "Filhari Harness Guard" are an odd slot
 *     for a riding harness; paired with "Filhari Elephant Goad" they
 *     read as a themed mount-handling set. Loaded as "shield" (def-only
 *     stat profile) -- flagged in case they're meant for a future Rider
 *     equipment slot instead.
 *
 * Usage: node tools/load_weapon_categories.js
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const CSV_PATH = path.join(ROOT, "weapon-category-candidates/weapons.csv");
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

// Hand-reviewed overrides for medium/low confidence rows (23 Dec), keyed
// by item name exactly as it appears in ITEM_DEFS.
const OVERRIDES = {
  // Explicit existing comment in items.js: "Ashquench is two-handed...
  // occupies mainhand only; offhand stays empty."
  Ashquench: "two_handed",
  // Glued compound words the generator's regex couldn't see across
  // (e.g. "vineknife" has no word boundary before "knife").
  "a vineknife": "dagger",
  "Duskfang Veilknife": "dagger",
  "Sahrimori Veilknife": "dagger",
  "Nightglass Fang": "dagger",
  // Zero-atk, pure-Magic mainhand items read as caster implements, not
  // physical weapons -- a book/lantern/loom held like a focus.
  "Codex of Infinite Horizons": "wand_focus",
  Epochkeeper: "wand_focus",
  "Lantern of Quiet Passage": "wand_focus",
  "Loom of Destinies": "wand_focus",
  "River's End": "wand_focus",
  Tidecaller: "wand_focus",
  // Zero-atk, pure-Magic, but "Branch" reads closer to a staff than a
  // wand/orb/tome.
  "Dawnbloom Branch": "staff",
  // Offhand items with no def (not a shield) and no blade word the
  // generator's offhand ruleset catches -- closest existing bucket.
  "Sailor's Hook": "dagger",
  "Weighted Arena Net": "dagger",
  // "Heartward" is glued ("Heart" + "ward"), missed by \bward\b; applies
  // the same shield default the generator gives unglued "ward" names.
  "Heartward Embrace": "shield",
  // Pure-def or def-dominant offhand items with no keyword the generator's
  // offhand ruleset catches (abstract name, or "guard"/"ward" glued with
  // no word boundary, e.g. "Silverguard") -- same shield default the
  // generator gives an unglued "shield"/"guard"/"ward" synonym.
  "Iron Promise": "shield",
  "Mirror of Rivers": "shield",
  "Veil of the Ferryman": "shield",
  "Threadkeeper's Spindle": "shield",
  "Wayfinder's Compass": "shield",
  "Shell of the Deep": "shield",
  "Chronal Dial": "shield",
  "Veteran's Silverguard": "shield",
  // Riding harness, not a hand-held shield shape -- flagged to Tyler,
  // see the header comment. Def-only stat profile (same as an ordinary
  // shield), so defaulted here rather than left untagged.
  "Akharu Riding Harness": "shield",
};
// Remaining low-confidence "(not a weapon)" mainhand rows: no shape
// signal beyond an abstract name, no two-handed qualifier anywhere in
// the name -- default to one_handed, the same default the generator
// itself uses for an ambiguous bladed/blunt weapon.
const ONE_HANDED_DEFAULT = [
  "a vaeloris thornblade", "Ashmaker", "Black Horizon", "Contract Marshal's Warblade",
  "Crownsplitter", "Dawnpiercer", "Eclipse", "Emberfall", "Galecaller",
  "Leviathan's Folly", "Night Requiem", "Oathbreaker", "Scourge of the Sandroads",
  "Seven Sorrows", "Sovereign", "Whisper of Ash", "Widow's Lament", "Winter's Bite",
  "Worldrender",
];
for (const name of ONE_HANDED_DEFAULT) OVERRIDES[name] = "one_handed";

function q(v) {
  return JSON.stringify(v);
}

function main() {
  const rows = parseCSV(fs.readFileSync(CSV_PATH, "utf8"));
  const lines = fs.readFileSync(ITEMS_PATH, "utf8").split("\n");
  let loaded = 0;
  let skippedAmmo = 0;
  const notFound = [];
  const stillUnresolved = [];

  for (const row of rows) {
    const item = row.item;
    if (!item) continue;
    const proposed = OVERRIDES[item] || row.proposed;
    if (proposed === "(not a weapon)") {
      if (row.slot === "mainhand") { stillUnresolved.push(item); continue; }
      skippedAmmo++;
      continue; // offhand ammo (quivers) -- no weaponCategory field at all
    }
    const quotedKeyLine = `  ${q(item)}: {`;
    const bareKeyLine = /^[A-Za-z_$][\w$]*$/.test(item) ? `  ${item}: {` : null;
    let idx = lines.findIndex((l) => l.startsWith(quotedKeyLine));
    if (idx < 0 && bareKeyLine) idx = lines.findIndex((l) => l.startsWith(bareKeyLine));
    if (idx < 0) { notFound.push(item); continue; }
    if (/\bweaponCategory:/.test(lines[idx])) continue; // already loaded (rerun)
    lines[idx] = lines[idx].replace(/\{/, `{ weaponCategory: ${q(proposed)},`);
    loaded++;
  }

  fs.writeFileSync(ITEMS_PATH, lines.join("\n"));
  console.log(`loaded weaponCategory onto ${loaded} item(s); ${skippedAmmo} offhand ammo item(s) skipped (no field)`);
  if (notFound.length) console.log("NOT FOUND in ITEM_DEFS:", notFound);
  if (stillUnresolved.length) console.log("UNRESOLVED mainhand rows (need an override):", stillUnresolved);
}

main();
