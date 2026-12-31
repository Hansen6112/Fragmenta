#!/usr/bin/env node
/*
 * FRAGMENTA -- armor weight candidate generator. Same workflow as
 * generate_weapon_category_candidates.js (that file's own header):
 * for Juggernaut's Iron Hide (isWearingHeavyArmor, equipment.js) and
 * Skirmisher's Light Step/Sidestep (isWearingLightArmor), every chest
 * ITEM_DEFS entry needs an `armorWeight` of "light" or "heavy" --
 * tracked as Open in tools/items_dependencies.md ("not guessed at
 * here with invented data" -- Items/Tyler to review before load).
 *
 * This script only WRITES the CSV -- nothing in items.js changes
 * here. See load_armor_weight_content.js for the loader, which reads
 * this CSV back once reviewed (mirrors load_weapon_categories.js's
 * own idempotent-patch pattern).
 *
 *   node tools/generate_armor_weight_candidates.js
 *
 * Confidence is "high" for an unambiguous keyword match, "medium" for
 * a plausible but reviewable default, "low" for anything this script
 * couldn't place with any real signal (defaults to "" -- unresolved).
 */
const fs = require("fs");
const path = require("path");
const { buildSandbox } = require("./sim/sim_common");

const ROOT = path.join(__dirname, "..");
const OUT_DIR = path.join(ROOT, "armor-weight-candidates");
const OUT_FILE = path.join(OUT_DIR, "chests.csv");

// Ordered rules: first match wins. Checked against the item's own
// name, lowercased. "heavy" = rigid metal/scale construction a
// Juggernaut would wear; "light" = cloth/leather a Skirmisher would
// wear. Mail sits in the middle of real armor taxonomy but this
// engine only has two buckets -- mail is classed "heavy" here (it's
// still metal, still rigid-ish, and every mail item in this catalog
// already carries def-heavy bonuses matching the other heavy pieces,
// not the lighter def profile of the leather/cloth items beside it).
const RULES = [
  [/\b(plate|plated|platemail|breastplate|chestplate|cuirass|lamellar|harness)s?\b/, "heavy", "high", "matched a rigid-plate armor keyword"],
  [/\b(mail|ringmail|chainmail|scale|scaled|scalemail)\b/, "heavy", "high", "matched a mail/scale armor keyword"],
  [/\b(carapace|shell|ironclad|ironbound|forge\s?apron|forged|ashforged)\b/, "heavy", "medium", "matched a rigid/metal-construction keyword -- please review"],
  [/\b(robe|robes|wrap|vestment|vestments|silk|shroud|raiment)s?\b/, "light", "high", "matched a cloth/robe armor keyword"],
  [/\b(leather|leathers|hide|hides|jerkin|vest|tunic|gambeson|coat|wrap)s?\b/, "light", "high", "matched a leather/cloth armor keyword"],
  [/\b(cloak|mantle|cape)s?\b/, "light", "medium", "matched a cloth outerwear keyword -- please review (chest, not the cloak slot)"],
  [/\b(barkweave|leafweave|reed[\s-]?woven|bark|woven)\b/, "light", "medium", "matched a woven/organic-material keyword -- please review"],
  [/\bweave\b/, "light", "medium", "matched 'weave' -- please review"],
];

function classify(name) {
  const lower = name.toLowerCase();
  for (const [re, weight, confidence, reason] of RULES) {
    if (re.test(lower)) return { weight, confidence, reason };
  }
  return { weight: "", confidence: "low", reason: "no keyword matched -- please review by hand" };
}

function csvField(v) {
  const s = String(v == null ? "" : v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function main() {
  const sb = buildSandbox(true);
  const ITEM_DEFS = sb.G("ITEM_DEFS");
  const rows = [];
  for (const [name, def] of Object.entries(ITEM_DEFS)) {
    if (def.slot !== "chest") continue;
    const { weight, confidence, reason } = classify(name);
    rows.push({ item: name, tier: def.tier != null ? def.tier : def.rarity, proposed: weight || "(unresolved)", confidence, reason });
  }
  rows.sort((a, b) => a.item.localeCompare(b.item));

  const header = ["item", "tier", "proposed", "confidence", "reason"];
  const lines = [header.join(",")];
  for (const r of rows) lines.push(header.map((h) => csvField(r[h])).join(","));

  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_FILE, lines.join("\n") + "\n");

  const byConfidence = { high: 0, medium: 0, low: 0 };
  for (const r of rows) byConfidence[r.confidence] = (byConfidence[r.confidence] || 0) + 1;
  const byWeight = {};
  for (const r of rows) byWeight[r.proposed] = (byWeight[r.proposed] || 0) + 1;
  console.log(`wrote ${OUT_FILE} (${rows.length} chest items)`);
  console.log(`confidence: ${JSON.stringify(byConfidence)}`);
  console.log(`by proposed weight: ${JSON.stringify(byWeight, null, 2)}`);
}

main();
