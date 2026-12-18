#!/usr/bin/env node
/*
 * FRAGMENTA — Formation spec v0.1 step 2: enemy delivery candidates
 *
 *   node tools/generate_enemy_delivery_candidates.js   # writes the CSV, prints a summary
 *
 * Proposes a melee/ranged/spell `delivery` for every BESTIARY creature's
 * own basic attack, from archetype, equipment, and attackType — exactly
 * the three signals the spec names. A CANDIDATE list for the Codex to
 * confirm; nothing here is loaded into bestiary.js. Until the Codex
 * confirms it, every creature keeps its step-1/2 default (melee) via
 * engine/formation.js's enemyBasicAttackDelivery.
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");

// Same stub-DOM sandbox tools/audit.js uses: every script index.html
// lists, in order, into one vm context with a fake document/localStorage
// (main.js and the engine files reach for both at load time).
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

const PHYSICAL_ATTACK_TYPES = new Set(["piercing", "slashing", "blunt"]);
const RANGED_WEAPON_PATTERN = /\bbows?\b|crossbow|sling/i;
const SPELL_WEAPON_PATTERN = /\bstaffs?\b|\bstaves\b|\bwands?\b|tome|grimoire|orb\b/i;

// Returns { delivery, reason } -- `reason` names which signal decided
// it, for the Codex to spot-check quickly rather than re-deriving each
// guess from scratch.
function classify(creature) {
  const mainhand = (creature.equipment && creature.equipment.mainhand) || "";
  if (RANGED_WEAPON_PATTERN.test(mainhand)) return { delivery: "ranged", reason: `mainhand "${mainhand}"` };
  if (SPELL_WEAPON_PATTERN.test(mainhand)) return { delivery: "spell", reason: `mainhand "${mainhand}"` };

  if (creature.archetype === "artillery") return { delivery: "ranged", reason: "archetype:artillery" };
  if (creature.archetype === "controller") return { delivery: "spell", reason: "archetype:controller" };
  if (creature.archetype === "summoner") return { delivery: "spell", reason: "archetype:summoner" };

  // "fromCreature" (data/damagetypes.js) means this creature's basic
  // attack resolves to whichever element it spawned with -- a generic
  // Elemental, not a literal attack-type name -- so it gets its own
  // clearer reason string rather than looking like any other
  // attackType match.
  if (creature.attackType === "fromCreature") {
    return { delivery: "spell", reason: "attackType:fromCreature (elemental being, resolves per spawn)" };
  }
  if (creature.attackType && !PHYSICAL_ATTACK_TYPES.has(creature.attackType)) {
    return { delivery: "spell", reason: `attackType:${creature.attackType}` };
  }

  return { delivery: "melee", reason: "default (no ranged/spell signal)" };
}

function toCsvField(s) {
  const str = String(s);
  return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

const rows = Object.entries(BESTIARY).map(([id, creature]) => {
  const { delivery, reason } = classify(creature);
  return {
    id, name: creature.name || id, archetype: creature.archetype || "", attackType: creature.attackType || "",
    mainhand: (creature.equipment && creature.equipment.mainhand) || "", delivery, reason,
  };
});

const csvPath = path.join(ROOT, "tools", "enemy_delivery_candidates.csv");
const header = "id,name,archetype,attackType,mainhand,delivery,reason";
fs.writeFileSync(csvPath, [header, ...rows.map((r) => [r.id, r.name, r.archetype, r.attackType, r.mainhand, r.delivery, r.reason].map(toCsvField).join(","))].join("\n") + "\n");

const counts = {};
rows.forEach((r) => { counts[r.delivery] = (counts[r.delivery] || 0) + 1; });
console.log(`Wrote ${rows.length} candidate rows to ${path.relative(ROOT, csvPath)}`);
console.log("By delivery:", counts);
console.log(`\nNon-melee candidates (${rows.length - (counts.melee || 0)}):`);
rows.filter((r) => r.delivery !== "melee").forEach((r) => console.log(`  ${r.id} (${r.name}): ${r.delivery} -- ${r.reason}`));
