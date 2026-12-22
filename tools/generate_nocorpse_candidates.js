#!/usr/bin/env node
/*
 * FRAGMENTA — Player summons and traps spec v0.2, Part 3 step 3: noCorpse
 * candidate tags
 *
 *   node tools/generate_nocorpse_candidates.js   # writes the CSV, prints a summary
 *
 * The spec's own words (§1.7): "Constructs, spirits and other bodiless
 * creatures (no flesh or bone) leave no corpse. A per-creature
 * noCorpse: true covers these. The coder proposes candidates from tags
 * (construct, elemental, spirit); the Codex confirms them." A CANDIDATE
 * list only -- nothing here sets .noCorpse on any BESTIARY entry. Until
 * the Codex confirms it, every creature's death leaves a corpse record
 * (engine/combat.js's resolveKill), since nothing reads .noCorpse yet
 * either way -- this generator and combat.js's own check are both
 * dormant until the Codex loads this data.
 *
 * Same stub-DOM sandbox tools/generate_ambusher_candidates.js/
 * generate_enemy_delivery_candidates.js already use for this exact
 * purpose (load the real engine + BESTIARY, read it, don't touch it).
 *
 * Candidate signal, since BESTIARY has no single "body type" field:
 *   - faction === "construct" (an exact, existing field -- golems and
 *     the like already carry it);
 *   - the creature's own display name containing a bodiless-flavor
 *     word (Elemental, Spirit, Wraith, Specter/Spectre, Phantom, Ghost,
 *     Revenant, Wisp, Golem -- the last also catches a construct whose
 *     faction isn't tagged "construct" for some other reason).
 * Both signals are reported in `reason`; the Codex's own judgment is
 * still the deciding word, same as the ambusher generator's own
 * precedent -- undead (skeletons, zombies) are deliberately NOT
 * name-matched here, since they still have a body to raise even though
 * they're already dead, and "undead" as a faction is not, by itself, a
 * bodiless signal.
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");

const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
function el() {
  return {
    style: {}, dataset: {}, children: [], hidden: true, value: "", textContent: "", innerHTML: "",
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    appendChild(c) { return c; }, append() {}, prepend() {}, remove() {}, addEventListener() {}, setAttribute() {},
    getAttribute() { return null; }, querySelector() { return el(); }, querySelectorAll() { return []; }, focus() {},
    scrollIntoView() {}, replaceChildren() {}, closest() { return null; },
  };
}
const ctx = {
  console, JSON, Date, setTimeout: () => 0, clearTimeout() {},
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  document: { getElementById: () => el(), createElement: () => el(), querySelector: () => el(), querySelectorAll: () => [], addEventListener() {}, body: el() },
  addEventListener() {},
};
ctx.window = ctx;
vm.createContext(ctx);
for (const s of scripts) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, s), "utf8"), ctx, { filename: s });
}
const BESTIARY = vm.runInContext("BESTIARY", ctx);

const BODILESS_NAME_PATTERN = /\b(elemental|spirit|wraith|specter|spectre|phantom|ghost|revenant|wisp|golem)\b/i;

function toCsvField(s) {
  const str = String(s);
  return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

const rows = Object.entries(BESTIARY).map(([id, creature]) => {
  const name = creature.name || id;
  const factionMatch = creature.faction === "construct";
  const nameMatch = BODILESS_NAME_PATTERN.test(name);
  const candidate = factionMatch || nameMatch;
  const reasons = [];
  if (factionMatch) reasons.push("faction:construct");
  if (nameMatch) reasons.push(`name:${name.match(BODILESS_NAME_PATTERN)[0].toLowerCase()}`);
  return {
    id, name,
    faction: creature.faction || "",
    archetype: creature.archetype || "",
    dangerClass: creature.dangerClass || "",
    candidate,
    reason: reasons.join("+"),
  };
});

const csvPath = path.join(ROOT, "tools", "nocorpse_candidates.csv");
const header = "id,name,faction,archetype,dangerClass,candidate,reason";
fs.writeFileSync(
  csvPath,
  [header, ...rows.map((r) => [r.id, r.name, r.faction, r.archetype, r.dangerClass, r.candidate, r.reason].map(toCsvField).join(","))].join("\n") + "\n"
);

const candidates = rows.filter((r) => r.candidate);
const byFaction = {};
candidates.forEach((r) => { byFaction[r.faction || "(none)"] = (byFaction[r.faction || "(none)"] || 0) + 1; });
console.log(`Wrote ${rows.length} rows (${candidates.length} candidates) to ${path.relative(ROOT, csvPath)}`);
console.log("Candidates by faction:", byFaction);
console.log(`\nCandidates (${candidates.length}):`);
candidates.forEach((r) => console.log(`  ${r.id} (${r.name}): ${r.reason}, faction:${r.faction || "(none)"}, dangerClass:${r.dangerClass || "(none)"}`));
