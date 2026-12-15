#!/usr/bin/env node
/*
 * FRAGMENTA -- weapon category candidate generator (Phase 4 Step 4
 * spec v0.4, §5 "Weapon categories", 15 Dec handoff): for Player
 * Abilities' weapon-conditional ability trees, every mainhand/offhand
 * weapon needs a `weaponCategory`: one_handed, two_handed, polearm,
 * bow, crossbow, dagger, staff, wand_focus, shield (offhand), thrown.
 *
 * Same workflow as the Damage Types content load (tools/
 * load_damage_types_content.js's own header): a script proposes
 * candidates from the item's own name (and, for mainhand, its existing
 * damageType) into a CSV under weapon-category-candidates/, for Tyler
 * and Player Abilities to review BEFORE anything is loaded onto
 * ITEM_DEFS. This script only WRITES the CSV -- nothing in items.js
 * changes here, and no loader exists yet (that's the next step, once
 * the CSV comes back reviewed, mirroring load_damage_types_content.js's
 * own idempotent-patch pattern).
 *
 *   node tools/generate_weapon_category_candidates.js
 *
 * Confidence is "high" for an unambiguous keyword match, "medium" for
 * a plausible but reviewable default (a bare "hammer"/"pick" with no
 * two-handed qualifier, for instance), "low" for anything this script
 * couldn't place with any real signal.
 */
const fs = require("fs");
const path = require("path");
const { buildSandbox } = require("./sim/sim_common");

const ROOT = path.join(__dirname, "..");
const OUT_DIR = path.join(ROOT, "weapon-category-candidates");
const OUT_FILE = path.join(OUT_DIR, "weapons.csv");

// Ordered rulesets: first match wins. Each entry is [regex, category, confidence, reason].
// Checked against the item's own name, lowercased.
const MAINHAND_RULES = [
  [/crankbow|crossbow/, "crossbow", "high", "matched a crossbow keyword"],
  [/\b(long\s?bow|recurve|war\s?bow|hunting\s?bow|short\s?bow)\b/, "bow", "high", "matched a bow variant"],
  [/\bbows?\b/, "bow", "high", "matched 'bow'"],
  [/\b(spear|pike|lance|halberd|glaive|pole\s?ar?m|pole\s?axe|billhook|trident|harpoon|scythe)s?\b/, "polearm", "high", "matched a polearm/reach-weapon keyword"],
  [/\b(dagger|knife|shiv)s?\b/, "dagger", "high", "matched a dagger/knife keyword"],
  [/warstaff|\b(staff|rod)s?\b/, "staff", "high", "matched 'staff'/'rod'"],
  [/\b(wand|focus|orb|tome|scepter|cane)s?\b/, "wand_focus", "high", "matched a caster-implement keyword"],
  [/\b(javelin|chakram|throwing|thrown|net)s?\b/, "thrown", "high", "matched a thrown-weapon keyword"],
  [/\b(great\s?sword|great\s?axe|claymore|zweihander|two[\s-]?handed|maul|war\s?hammer|great\s?hammer|polehammer|flail|crusher)s?\b/, "two_handed", "high", "matched a two-handed weapon keyword"],
  [/\b(sword|blade|saber|sabre|gladius|cutlass|khopesh|scimitar|rapier|spatha|longsword|shamshir|cleaver|falchion|edge)s?\b/, "one_handed", "high", "matched a one-handed bladed weapon keyword"],
  [/\b(axe|hatchet)s?\b/, "one_handed", "high", "matched 'axe'/'hatchet'"],
  [/\b(mace|club|pick|whip|shieldhammer|mallet|baton)s?\b/, "one_handed", "medium", "matched a one-handed blunt weapon keyword (no two-handed qualifier)"],
  [/\bhammer(s)?\b/, "one_handed", "medium", "bare 'hammer', no 'war'/'great' qualifier -- plausible one-handed default, please review"],
  [/\b(fang|hook|gaff|goad|chisel)\b/, "one_handed", "low", "improvised/flavor-named weapon, no clear shape keyword -- please review"],
];

const OFFHAND_RULES = [
  [/\b(quiver|arrows?|bolts?|ammo)\b/, "", "high", "ammunition, not a weapon -- no weaponCategory applies"],
  [/\b(dagger|knife|shiv|parrying|sidearm|secondary\s?blade)\b/, "dagger", "high", "offhand blade (dual-wield/parrying) keyword"],
  [/\b(shield|buckler|bulwark|targe|aegis|scutum|kite|round\s?shield|tower\s?shield|greatshield)s?\b/, "shield", "high", "matched a shield keyword"],
  [/\b(ward|guard|wall|bastion|disc)s?\b/, "shield", "medium", "matched a plausible shield synonym, please review"],
  [/\b(wand|focus|orb|tome)s?\b/, "wand_focus", "medium", "offhand caster-implement keyword -- please review (wand_focus is usually mainhand)"],
];

function classify(name, slot, damageType) {
  const lower = name.toLowerCase();
  const rules = slot === "mainhand" ? MAINHAND_RULES : OFFHAND_RULES;
  for (const [re, category, confidence, reason] of rules) {
    if (re.test(lower)) return { category, confidence, reason };
  }
  return { category: "", confidence: "low", reason: "no keyword matched -- please review by hand" };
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
    if (def.slot !== "mainhand" && def.slot !== "offhand") continue;
    const { category, confidence, reason } = classify(name, def.slot, def.damageType);
    rows.push({ item: name, slot: def.slot, tier: def.tier != null ? def.tier : def.rarity, proposed: category || "(not a weapon)", confidence, reason });
  }
  rows.sort((a, b) => (a.slot === b.slot ? a.item.localeCompare(b.item) : a.slot.localeCompare(b.slot)));

  const header = ["item", "slot", "tier", "proposed", "confidence", "reason"];
  const lines = [header.join(",")];
  for (const r of rows) lines.push(header.map((h) => csvField(r[h])).join(","));

  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_FILE, lines.join("\n") + "\n");

  const byConfidence = { high: 0, medium: 0, low: 0 };
  for (const r of rows) byConfidence[r.confidence] = (byConfidence[r.confidence] || 0) + 1;
  const byCategory = {};
  for (const r of rows) byCategory[r.proposed] = (byCategory[r.proposed] || 0) + 1;
  console.log(`wrote ${OUT_FILE} (${rows.length} rows: ${rows.filter((r) => r.slot === "mainhand").length} mainhand, ${rows.filter((r) => r.slot === "offhand").length} offhand)`);
  console.log(`confidence: ${JSON.stringify(byConfidence)}`);
  console.log(`by proposed category: ${JSON.stringify(byCategory, null, 2)}`);
}

main();
