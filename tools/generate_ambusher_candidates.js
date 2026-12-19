#!/usr/bin/env node
/*
 * FRAGMENTA — Formation/Ambush spec v0.2 step 6: ambusher tag candidates
 *
 *   node tools/generate_ambusher_candidates.js   # writes the CSV, prints a summary
 *
 * The spec's own words: "ambusher tag: generate a candidate CSV
 * (archetype assassin/skirmisher, plus faction) for the Codex; don't
 * load it until confirmed." A CANDIDATE list only -- nothing here sets
 * .ambusher on any BESTIARY entry. Until the Codex confirms it, every
 * creature keeps engine/ambush.js's own default (isAmbusher is false
 * for everything, so ambush.beAmbushedChance stays at the 5% baseline
 * for every encounter, never the 15% ambusher-tagged rate).
 *
 * Candidate signal is archetype alone (assassin/skirmisher -- the
 * spec's own two named archetypes: a stealthy striker and a mobile
 * harrier, the two combat shapes that plausibly lurk and strike
 * first). faction is reported alongside for the Codex's own judgment
 * call, not used to decide candidacy here -- nothing in the spec says
 * a faction should be included or excluded, and a faction like
 * "construct" (golems, etc.) might reasonably veto an archetype match
 * on inspection even though this generator doesn't guess at that.
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");

// Same stub-DOM sandbox tools/generate_enemy_delivery_candidates.js
// already uses for this exact purpose.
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

const AMBUSHER_ARCHETYPES = new Set(["assassin", "skirmisher"]);

function toCsvField(s) {
  const str = String(s);
  return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

const rows = Object.entries(BESTIARY).map(([id, creature]) => {
  const candidate = AMBUSHER_ARCHETYPES.has(creature.archetype);
  return {
    id, name: creature.name || id,
    archetype: creature.archetype || "",
    faction: creature.faction || "",
    dangerClass: creature.dangerClass || "",
    spawnGroup: creature.spawnGroup || "",
    candidate,
    reason: candidate ? `archetype:${creature.archetype}` : "",
  };
});

const csvPath = path.join(ROOT, "tools", "ambusher_candidates.csv");
const header = "id,name,archetype,faction,dangerClass,spawnGroup,candidate,reason";
fs.writeFileSync(
  csvPath,
  [header, ...rows.map((r) => [r.id, r.name, r.archetype, r.faction, r.dangerClass, r.spawnGroup, r.candidate, r.reason].map(toCsvField).join(","))].join("\n") + "\n"
);

const candidates = rows.filter((r) => r.candidate);
const byFaction = {};
candidates.forEach((r) => { byFaction[r.faction || "(none)"] = (byFaction[r.faction || "(none)"] || 0) + 1; });
console.log(`Wrote ${rows.length} rows (${candidates.length} candidates) to ${path.relative(ROOT, csvPath)}`);
console.log("Candidates by faction:", byFaction);
console.log(`\nCandidates (${candidates.length}):`);
candidates.forEach((r) => console.log(`  ${r.id} (${r.name}): ${r.archetype}, faction:${r.faction || "(none)"}, dangerClass:${r.dangerClass || "(none)"}${r.dangerClass === "world_boss" ? "  -- note: world bosses never ambush regardless of this tag (spec limit)" : ""}`));
