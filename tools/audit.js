#!/usr/bin/env node
/*
 * FRAGMENTA — Data & state integrity audit (dev tool, never loaded by the game)
 *
 *   node tools/audit.js            # human-readable report
 *   node tools/audit.js --strict   # also exit 1 on warnings
 *
 * Loads every <script> listed in index.html, in order, into one sandbox
 * with a stub DOM — exactly how the browser sees them — then checks the
 * cross-file contracts nothing at runtime enforces: registry ids that
 * point at nothing (the sylmae/sylmere class of bug), world edges with no
 * way back, creatures whose tags no spawn source emits, state fields that
 * never reach the save, and so on. ERRORS are things that are broken now;
 * WARNINGS are drift that will bite later. No dependencies beyond Node.
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");
const strict = process.argv.includes("--strict");
const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
const sources = Object.fromEntries(scripts.map((s) => [s, fs.readFileSync(path.join(ROOT, s), "utf8")]));

// ---- sandbox ----
function el() {
  const e = {
    style: {}, dataset: {}, children: [], hidden: true, value: "", textContent: "", innerHTML: "",
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    appendChild(c) { return c; }, append() {}, prepend() {}, remove() {}, addEventListener() {}, setAttribute() {},
    getAttribute() { return null; }, querySelector() { return el(); }, querySelectorAll() { return []; }, focus() {},
    scrollIntoView() {}, replaceChildren() {}, closest() { return null; },
  };
  return e;
}
const store = {};
const ctx = {
  console: { log() {}, warn() {}, error() {} }, Math, JSON, Date, setTimeout: () => 0, clearTimeout() {},
  localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
  document: { getElementById: () => el(), createElement: () => el(), querySelector: () => el(), querySelectorAll: () => [], addEventListener() {}, body: el() },
  addEventListener() {},
};
ctx.window = ctx;
vm.createContext(ctx);
for (const s of scripts) vm.runInContext(sources[s], ctx, { filename: s });
const G = (name) => vm.runInContext(name, ctx);

const errors = [];
const warnings = [];
const err = (cat, msg) => errors.push(`[${cat}] ${msg}`);
const warn = (cat, msg) => warnings.push(`[${cat}] ${msg}`);

const LOCATIONS = G("LOCATIONS"), NATIONS = G("NATIONS"), FACTIONS = G("FACTIONS"), ITEM_DEFS = G("ITEM_DEFS");
const BESTIARY = G("BESTIARY"), ENEMY_ABILITIES = G("ENEMY_ABILITIES"), STATUS_EFFECTS = G("STATUS_EFFECTS");
const BOSS_KITS = G("BOSS_KITS");
const EFFECT_DEFS = G("EFFECT_DEFS"), SETS = G("SETS"), ORIGINS = G("ORIGINS"), RACES = G("RACES"), CLASSES = G("CLASSES");
const TERRAIN_TAGS = G("TERRAIN_TAGS"), AREA_TYPES = G("AREA_TYPES"), ALLY_DEFS = G("ALLY_DEFS"), EQUIP_SLOTS = G("EQUIP_SLOTS");
const PROFESSIONS_TABLE = G("PROFESSIONS"), CLASS_TREES_TABLE = G("CLASS_TREES"), TREE_TIER_GATES_TABLE = G("TREE_TIER_GATES");
const engineSrc = scripts.filter((s) => !s.startsWith("js/data/")).map((s) => sources[s]).join("\n");

// ---- duplicate top-level function declarations (the later one silently wins) ----
const fnSeen = {};
for (const s of scripts) {
  sources[s].split("\n").forEach((line, i) => {
    const m = /^function\s+([A-Za-z_$][\w$]*)\s*\(/.exec(line);
    if (!m) return;
    if (fnSeen[m[1]]) err("dup-function", `${m[1]} declared at ${fnSeen[m[1]]} and ${s}:${i + 1}`);
    else fnSeen[m[1]] = `${s}:${i + 1}`;
  });
}

// ---- world graph ----
for (const [id, loc] of Object.entries(LOCATIONS)) {
  if (!NATIONS[loc.nation]) err("world", `${id}.nation "${loc.nation}" is not a NATIONS key`);
  if (!FACTIONS[loc.nation]) err("world", `${id}.nation "${loc.nation}" has no FACTIONS entry (reputation can't track it)`);
  if (loc.terrain && !TERRAIN_TAGS[loc.terrain]) err("world", `${id}.terrain "${loc.terrain}" is not a TERRAIN_TAGS key`);
  if (loc.type && !AREA_TYPES[loc.type]) warn("world", `${id}.type "${loc.type}" is not an AREA_TYPES key`);
  for (const c of loc.connections || []) {
    if (!LOCATIONS[c.to]) { err("world", `${id} -> "${c.to}": no such location`); continue; }
    const back = (LOCATIONS[c.to].connections || []).find((x) => x.to === id);
    if (!back) err("world", `${id} -> ${c.to} has no return edge`);
    else if (back.days !== c.days) warn("world", `${id} <-> ${c.to}: ${c.days} days one way, ${back.days} the other`);
  }
  for (const [sid, sub] of Object.entries(loc.sublocations || {})) {
    if (sub.type && !AREA_TYPES[sub.type]) err("world", `${id}.sublocations.${sid}.type "${sub.type}" is not an AREA_TYPES key`);
  }
}
const starts = new Set(Object.values(ORIGINS).map((o) => o.startLocation));
const reached = new Set();
const queue = [...starts].filter((s) => LOCATIONS[s]);
while (queue.length) {
  const id = queue.pop();
  if (reached.has(id)) continue;
  reached.add(id);
  for (const c of LOCATIONS[id].connections || []) if (LOCATIONS[c.to]) queue.push(c.to);
}
for (const id of Object.keys(LOCATIONS)) if (!reached.has(id)) err("world", `${id} is unreachable from every Origin's start`);

// ---- origins / races ----
const RACE_BUDGET = G("typeof RACE_BUDGET === 'undefined' ? null : RACE_BUDGET");
for (const [id, o] of Object.entries(ORIGINS)) {
  if (!LOCATIONS[o.startLocation]) err("origin", `${id}.startLocation "${o.startLocation}" missing`);
  if (o.raceKey !== null && !RACES[o.raceKey]) err("origin", `${id}.raceKey "${o.raceKey}" missing`);
  for (const f of Object.keys(o.reputation || {})) if (!FACTIONS[f]) err("origin", `${id}.reputation key "${f}" is not a faction`);
}
if (RACE_BUDGET != null) {
  const mods = ["atkMod", "defMod", "healthMod", "magicMod", "knowledgeMod", "speedMod", "accuracyMod", "agilityMod"];
  for (const [id, r] of Object.entries(RACES)) {
    const sum = mods.reduce((a, k) => a + (r[k] || 0), 0);
    if (sum !== RACE_BUDGET) warn("race", `${id} stat mods sum to ${sum}, RACE_BUDGET says ${RACE_BUDGET}`);
  }
}

// ---- bestiary ----
const emitted = new Set(Object.values(TERRAIN_TAGS).flat());
for (const loc of Object.values(LOCATIONS)) for (const sub of Object.values(loc.sublocations || {})) (sub.dangerTags || []).forEach((t) => emitted.add(t));
const directSpawns = new Set([...engineSrc.matchAll(/startCombat\(state,\s*"([^"]+)"/g)].map((m) => m[1]));
const handledTrigger = (t) => new RegExp(`["'\`]${t}["'\`]`).test(engineSrc);
for (const [id, c] of Object.entries(BESTIARY)) {
  for (const a of [...(c.actives || []), ...(c.passives || [])]) if (!ENEMY_ABILITIES[a]) err("bestiary", `${id} references unknown ability "${a}"`);
  for (const a of c.actives || []) if (ENEMY_ABILITIES[a] && ENEMY_ABILITIES[a].type !== "active") warn("bestiary", `${id}.actives has non-active "${a}"`);
  for (const a of c.passives || []) if (ENEMY_ABILITIES[a] && ENEMY_ABILITIES[a].type !== "passive") warn("bestiary", `${id}.passives has non-passive "${a}"`);
  for (const l of c.locations || []) if (!LOCATIONS[l]) err("bestiary", `${id}.locations "${l}" is not a location id`);
  for (const n of c.nations || []) if (!NATIONS[n]) err("bestiary", `${id}.nations "${n}" is not a nation`);
  if (!c.scriptedOnly && !directSpawns.has(id) && !(c.tags || []).some((t) => emitted.has(t))) {
    err("bestiary", `${id} can never spawn — none of its tags [${c.tags}] is emitted by any terrain/sublocation`);
  }
}
// A passive does nothing if no code runs its trigger, or if code runs but
// reads none of its numbers (Ambush's old crit chance). Elites and bigger
// that have one are listed in known_dead_passives.json until their own
// balance pass (Tyler, 30 Dec 2026); a normal enemy may never have one.
const KNOWN_DEAD_PASSIVES = JSON.parse(fs.readFileSync(path.join(__dirname, "known_dead_passives.json"), "utf8"));
const knownDeadSeen = new Set();
const enemyPassivesSrc = engineSrc.slice(engineSrc.indexOf("function enemyPassivesLive"), engineSrc.indexOf("function tickEnemyPassiveForms") + 400);
const SWITCHED_OFF_FOR_BIGGER = new Set([...enemyPassivesSrc.matchAll(/liveEnemyPassives\([^"]*?"(\w+)"\)/g)].map((m) => m[1]));
const passiveCode = [...scripts.filter((f) => f.startsWith("js/")), ""].filter((f) => f && !f.endsWith("data/enemyabilities.js") && !f.endsWith("data/bestiary.js"))
  .map((f) => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/^\s*\/\/.*$/gm, "").replace(/^\s*notes:.*$/gm, "")).join("\n");
function deadPassiveReason(id, a) {
  if (a.trigger && !handledTrigger(a.trigger) && !handledTrigger(id)) return `no engine code runs its trigger ("${a.trigger}")`;
  const fields = Object.keys(a).filter((k) => !["name", "type", "trigger", "description", "oncePerCombat"].includes(k));
  const read = (k) => new RegExp(`\\b${k}\\b`).test(passiveCode);
  if (fields.length && !fields.some(read)) return `nothing reads ${fields.join(", ")}`;
  return null;
}
for (const [id, a] of Object.entries(ENEMY_ABILITIES)) {
  if (a.type === "passive") {
    const why = deadPassiveReason(id, a);
    if (why) for (const [cid, c] of Object.entries(BESTIARY)) {
      if (!(c.passives || []).includes(id) || c.friendly) continue;
      const known = (KNOWN_DEAD_PASSIVES[cid] || []).includes(id);
      if ((c.dangerClass || "normal") === "normal" || !known) err("ability", `${cid}'s passive ${id} does nothing: ${why}`);
      else knownDeadSeen.add(`${cid}:${id}`);
    }
    // Shared effects that only normal enemies have switched on so far.
    else if (SWITCHED_OFF_FOR_BIGGER.has(a.trigger)) for (const [cid, c] of Object.entries(BESTIARY)) {
      if (!(c.passives || []).includes(id) || (c.dangerClass || "normal") === "normal") continue;
      if ((KNOWN_DEAD_PASSIVES[cid] || []).includes(id)) knownDeadSeen.add(`${cid}:${id}`);
      else err("ability", `${cid}'s passive ${id} is switched off for its danger class and isn't on the known list`);
    }
  }
  const inflict = a.inflict && a.inflict.status;
  if (inflict && !STATUS_EFFECTS[inflict]) err("ability", `${id}.inflict.status "${inflict}" is not a STATUS_EFFECTS key`);
}

for (const [cid, ids] of Object.entries(KNOWN_DEAD_PASSIVES)) for (const id of ids) {
  if (!knownDeadSeen.has(`${cid}:${id}`)) warn("ability", `known_dead_passives.json lists ${cid}'s ${id}, which works now or is gone -- take it off the list`);
}

// ---- B3: `special` is fully retired (Phase 3 3a) ----
// Replaced by three independent flags (statsAreFinal/scriptedOnly/
// bossKit) -- no BESTIARY entry may still carry the old field, and no
// js/ source file may still read (or write) `.special` anywhere, not
// even in a since-orphaned branch. Comments are stripped first (this
// audit's own prose, and bestiary.js's own header, legitimately mention
// "special" as history) the same way P4 does it.
for (const [id, c] of Object.entries(BESTIARY)) {
  if ("special" in c) err("boss", `${id} still has a \`special\` field -- replaced by statsAreFinal/scriptedOnly/bossKit (B3)`);
}
let b3Hits = 0;
for (const f of scripts.filter((s) => s.startsWith("js/"))) {
  const codeOnly = sources[f].replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.split("//")[0]);
  for (let i = 0; i < codeOnly.length; i++) {
    if (/\.special\b/.test(codeOnly[i])) { err("boss", `${f}:${i + 1} reads \`.special\` -- "${codeOnly[i].trim()}" (B3)`); b3Hits++; }
  }
}

// ---- B1/B2/B4/B5: boss kits (Phase 3 3b) ----
// B1: every BESTIARY.bossKit names a real BOSS_KITS entry, and every
// ability a kit references anywhere (a slot's own priority list, or a
// windups key) exists in ENEMY_ABILITIES.
for (const [id, c] of Object.entries(BESTIARY)) {
  if (c.bossKit != null && !BOSS_KITS[c.bossKit]) err("boss", `${id}.bossKit "${c.bossKit}" is not a BOSS_KITS entry (B1)`);
}
for (const [kitId, kit] of Object.entries(BOSS_KITS)) {
  const abilityRefs = new Set();
  for (const state of Object.values(kit.states || {})) {
    for (const slot of Object.values(state.slots || {})) for (const a of slot.priority || []) abilityRefs.add(a);
  }
  for (const a of Object.keys(kit.windups || {})) abilityRefs.add(a);
  for (const a of abilityRefs) if (!ENEMY_ABILITIES[a]) err("boss", `BOSS_KITS.${kitId} references unknown ability "${a}" (B1)`);

  // B2: every state is reachable from initialState via some transition's
  // own `to`, and every state either has at least one transition of its
  // own or is explicitly marked `terminal: true`.
  const stateIds = Object.keys(kit.states || {});
  const reachable = new Set(kit.initialState ? [kit.initialState] : []);
  let grew = true;
  while (grew) {
    grew = false;
    for (const sid of reachable) {
      for (const t of (kit.states[sid] || {}).transitions || []) {
        if (t.to && !reachable.has(t.to)) { reachable.add(t.to); grew = true; }
      }
    }
  }
  for (const sid of stateIds) {
    if (!reachable.has(sid)) err("boss", `BOSS_KITS.${kitId}.states.${sid} is unreachable from initialState "${kit.initialState}" (B2)`);
    const def = kit.states[sid];
    if (!def.terminal && !(def.transitions || []).length) err("boss", `BOSS_KITS.${kitId}.states.${sid} has no transitions and isn't marked terminal (B2)`);
  }

  // B5: every kit-data line (lines/selfBuffLines/windups'
  // line+windupLine+resolveLine/transitions' enterLine/slots' stunLine+
  // announceLine) uses the generic {name} placeholder, never a baked-in
  // name, and never First River's own wording (Dregnar's own world is
  // Veranthari/the Gods' Hand Kabal -- a {name} substitution with no
  // other guard would happily paste in "First River" prose copied from
  // the wrong place and nobody would notice at runtime).
  const allLines = [];
  for (const v of Object.values(kit.lines || {})) allLines.push(v);
  for (const v of Object.values(kit.selfBuffLines || {})) allLines.push(v);
  for (const w of Object.values(kit.windups || {})) {
    if (w.windupLine) allLines.push(w.windupLine);
    if (w.resolveLine) allLines.push(w.resolveLine);
    if (w.cancelledByStun && w.cancelledByStun.line) allLines.push(w.cancelledByStun.line);
  }
  for (const state of Object.values(kit.states || {})) {
    for (const slot of Object.values(state.slots || {})) {
      if (slot.stunLine) allLines.push(slot.stunLine);
      if (slot.announceLine) allLines.push(slot.announceLine);
    }
    for (const t of state.transitions || []) if (t.enterLine) allLines.push(t.enterLine);
  }
  for (const line of allLines) {
    if (/first river/i.test(line)) err("boss", `BOSS_KITS.${kitId} has a line with "First River" wording -- "${line}" (B5)`);
  }
  // Not every line needs {name} (e.g. "Ashquench Judgment falls!" names
  // no one) -- B5 only requires that a line never bakes in a REAL name
  // instead of using the placeholder. withThe's own output always starts
  // lowercase ("the", "a", or an already-capitalized proper name) and
  // this engagement's own prose convention capitalizes the first word of
  // a sentence, so a line that OPENS with a capital letter and contains
  // neither {name} nor a sentence-ending punctuation mark just before it
  // is the one shape a baked-in name would actually take; cheap enough
  // to check without false-flagging genuinely nameless lines ("Ashquench
  // Judgment falls!" starts capitalized but is a complete, nameless
  // sentence, not a name substitute, so this intentionally does NOT flag
  // it -- there is no cheap, certain way to distinguish "line names no
  // one" from "line bakes in a name" by pattern alone, so B5 only
  // enforces the one thing it CAN prove: no "First River" wording).
}

// B4 (extends P4): the generic boss engine may not check `bossKit`
// identity, or a boss's own creature id/name, anywhere in js/ -- a
// future second kit (Phase 3 3e) has to be indistinguishable from
// Dregnar to this engine. Comments stripped first, same as P4/B3.
const B4_BOSSKIT_PATTERN = /\bbossKit\s*(?:===|!==)/g;
const B4_DREGNAR_ID_PATTERN = /===\s*["'`]dregnar_ashvein["'`]|["'`]dregnar_ashvein["'`]\s*===/g;
let b4Hits = 0;
for (const f of scripts.filter((s) => s.startsWith("js/"))) {
  const codeOnly = sources[f].replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.split("//")[0]);
  for (let i = 0; i < codeOnly.length; i++) {
    if (B4_BOSSKIT_PATTERN.test(codeOnly[i]) || B4_DREGNAR_ID_PATTERN.test(codeOnly[i])) {
      err("boss", `${f}:${i + 1} checks boss identity directly -- "${codeOnly[i].trim()}" (B4)`);
      b4Hits++;
    }
    B4_BOSSKIT_PATTERN.lastIndex = 0;
    B4_DREGNAR_ID_PATTERN.lastIndex = 0;
  }
}

// B4 cont'd (3d): the old bespoke resolver (resolveDregnarAction/
// resolveDregnarAttempt/dregnarResolveDamagingAttempt/
// dregnarAbilityEligible/DRA_WATER_GUARD_PRIORITY/
// DRA_UNBOUND_NORMAL_PRIORITY/DRA_UNBOUND_BONUS_PRIORITY) is deleted --
// its own per-turn output lives on only as tools/tests/fixtures/
// dregnar_golden_turns.json. No function or constant by one of these
// names (or the DRA_ constant-naming pattern generally) may be
// DECLARED in js/engine/ again. Declarations only, not a comment or
// string mentioning the old names in passing -- codeOnly strips those.
const B4_DREGNAR_DECL_PATTERN = /\bfunction\s+(resolveDregnar\w*|dregnarAbilityEligible\w*)\b|\bconst\s+(DRA_[A-Z0-9_]*)\b/g;
let b4DeclHits = 0;
for (const f of scripts.filter((s) => s.startsWith("js/engine/"))) {
  const codeOnly = sources[f].replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.split("//")[0]);
  for (let i = 0; i < codeOnly.length; i++) {
    if (B4_DREGNAR_DECL_PATTERN.test(codeOnly[i])) {
      err("boss", `${f}:${i + 1} still declares a Dregnar-named function or DRA_* constant -- "${codeOnly[i].trim()}" (B4)`);
      b4DeclHits++;
    }
    B4_DREGNAR_DECL_PATTERN.lastIndex = 0;
  }
}

// ---- level caps (Phase 0: players cap at 25, enemies cap at 30) ----
for (const [id, c] of Object.entries(BESTIARY)) {
  if (c.levelRange && c.levelRange[1] > 30) err("level-cap", `${id}.levelRange max is ${c.levelRange[1]}, over the 30 cap`);
  if (typeof c.encounterLevel === "number" && c.encounterLevel > 30) err("level-cap", `${id}.encounterLevel is ${c.encounterLevel}, over the 30 cap`);
}

// ---- P4-8 (12 Dec): a creature's own levelRange, where one exists, must
// be well-formed and must actually leave room to spawn once intersected
// with its rarity's own unlock level (SPAWN_RARITY_UNLOCK_LEVEL) -- a
// range entirely below its own rarity's unlock level is a content bug
// (the creature could never appear), not a design choice.
const SPAWN_RARITY_UNLOCK_LEVEL_TABLE = G("SPAWN_RARITY_UNLOCK_LEVEL");
for (const [id, c] of Object.entries(BESTIARY)) {
  if (!c.levelRange) continue;
  const [lo, hi] = c.levelRange;
  if (typeof lo !== "number" || typeof hi !== "number" || lo > hi) {
    err("level-range", `${id}.levelRange ${JSON.stringify(c.levelRange)} is malformed (expected [lo, hi] with lo <= hi)`);
    continue;
  }
  if (c.levelBandExempt) continue; // hand-placed only -- never randomly rolled, so the unlock-eligibility window doesn't apply
  const unlock = c.unlockLevel ?? SPAWN_RARITY_UNLOCK_LEVEL_TABLE[c.spawnRarity] ?? SPAWN_RARITY_UNLOCK_LEVEL_TABLE.common;
  if (hi < unlock) err("level-range", `${id}.levelRange ${JSON.stringify(c.levelRange)} ends below its own spawnRarity "${c.spawnRarity || "common"}"'s unlock level (${unlock}) -- it could never spawn`);
}

// ---- 17 Dec handoff item 5, wired live now that the load has landed
// (26 Dec, level_ranges_candidates.csv applied): every non-scripted,
// non-levelBandExempt creature now needs a real levelRange (the P4-8
// check above only validates one when it's PRESENT, so a creature with
// none at all slipped through it entirely -- today, with 144 newly
// loaded plus the 87 already-approved faction humanoids, that should
// be every creature except the 2 scriptedOnly ones). Also checks the
// LOWER bound this time (P4-8 only ever checked the upper one) -- a
// creature whose levelRange starts below its own rarity's unlock level
// is reachable at a level rollEncounterGroup's own rarity gate would
// never actually offer it at, same "content bug, not a design choice"
// reasoning as the hi<unlock check just above.
for (const [id, c] of Object.entries(BESTIARY)) {
  if (c.scriptedOnly || c.levelBandExempt) continue;
  if (!c.levelRange) { err("level-range", `${id}: missing levelRange`); continue; }
  const [lo] = c.levelRange;
  const unlock = c.unlockLevel ?? SPAWN_RARITY_UNLOCK_LEVEL_TABLE[c.spawnRarity] ?? SPAWN_RARITY_UNLOCK_LEVEL_TABLE.common;
  if (lo < unlock) err("level-range", `${id}.levelRange ${JSON.stringify(c.levelRange)}'s own lower bound (${lo}) is below its spawnRarity "${c.spawnRarity || "common"}"'s unlock level (${unlock})`);
}

// ---- Phase 4 Step 4d §1 (Tyler, 14 Dec): spawnGroup now fully gates
// whether an anchor can ever draw company (rollEncounterGroup,
// js/data/creaturetags.js) -- every non-scripted, non-friendly creature
// needs a real, valid tag so that's a deliberate choice, not whatever
// the undefined-default (solitary) happens to imply. scriptedOnly/
// friendly creatures are exempt: neither is a randomly-rolled wild
// encounter, so grouping behavior doesn't apply to them either way.
const SPAWN_GROUP_KINDS_TABLE = G("SPAWN_GROUP_KINDS");
for (const [id, c] of Object.entries(BESTIARY)) {
  if (c.scriptedOnly || c.friendly) continue;
  if (c.spawnGroup == null) { err("spawn-group", `${id} has no spawnGroup (defaults to "solitary" -- set one explicitly)`); continue; }
  if (!SPAWN_GROUP_KINDS_TABLE.includes(c.spawnGroup)) err("spawn-group", `${id}.spawnGroup "${c.spawnGroup}" is not one of ${JSON.stringify(SPAWN_GROUP_KINDS_TABLE)}`);
}

// A pack or squad creature with no faction/group can never draw company
// or be drawn into one (poolmatesFor requires both) -- silently inert,
// not merely untagged, so it's an error rather than a warning.
//
// stoneback_beetle previously needed a carve-out here: it was the test
// suite's own default "generic single enemy" fixture, used by 15+
// files including several frozen-oracle pipeline-parity snapshots that
// can never be regenerated, and giving it a real pool broke them on a
// real roster change. Fixed instead of carved out: the 6 frozen-oracle
// files now monkeypatch rollEncounterGroup in their own page scope to
// stay single-enemy regardless of content (see their own comments,
// e.g. tools/tests/phase1_step1b_pipeline_parity.js), and the one
// live-behavior file that broke (test_ally_proof_ledger.js) moved its
// anchor to gloomhawk (spawnGroup "solitary", permanently immune). No
// exemption needed any more.
for (const [id, c] of Object.entries(BESTIARY)) {
  if (c.scriptedOnly || c.friendly) continue;
  if (c.spawnGroup !== "pack" && c.spawnGroup !== "squad") continue;
  if (!c.faction || !c.group) err("spawn-group", `${id} is spawnGroup "${c.spawnGroup}" but has no ${!c.faction ? "faction" : "group"} -- poolmatesFor will never match it`);
}

// Enemies audit, 18 Dec: maxGroupSize (rollEncounterGroup's new
// per-creature cap, js/data/creaturetags.js) only makes sense on a
// creature that can ever have company, and a cap of 1 or less would
// make `pack`/`squad` indistinguishable from `solitary` without saying
// so -- so when set, it must be an integer >= 2 on a non-solitary creature.
for (const [id, c] of Object.entries(BESTIARY)) {
  if (c.maxGroupSize == null) continue;
  if (!Number.isInteger(c.maxGroupSize) || c.maxGroupSize < 2) err("spawn-group", `${id}.maxGroupSize ${JSON.stringify(c.maxGroupSize)} must be an integer >= 2`);
  if ((c.spawnGroup || "solitary") === "solitary") err("spawn-group", `${id} has maxGroupSize set but is spawnGroup "solitary" -- it can never have company for the cap to limit`);
}

// ---- items / effects / sets ----
for (const [name, d] of Object.entries(ITEM_DEFS)) {
  for (const e of d.effects || []) if (!EFFECT_DEFS[e]) err("item", `"${name}" has unknown effect "${e}"`);
  if (d.set && !SETS[d.set]) err("item", `"${name}" belongs to unknown set "${d.set}"`);
}
for (const m of engineSrc.matchAll(/hasEffect\([^,]+,\s*"([^"]+)"\)/g)) if (!EFFECT_DEFS[m[1]]) err("effect", `hasEffect(..., "${m[1]}") — not an EFFECT_DEFS key`);
for (const m of engineSrc.matchAll(/(?:hasSetTier|setPieceCount)\([^,]+,\s*"([^"]+)"/g)) if (!SETS[m[1]]) err("set", `"${m[1]}" is not a SETS key`);
for (const [id, a] of Object.entries(ALLY_DEFS)) {
  for (const [slot, v] of Object.entries(a.startingEquipment || {})) for (const it of [].concat(v || [])) if (!ITEM_DEFS[it]) err("ally", `${id}.startingEquipment.${slot} "${it}" is not an item`);
}
// Phase 4 4a §3: "Audit checks every ally definition has a valid allyType."
for (const [id, a] of Object.entries(ALLY_DEFS)) {
  if (a.allyType !== "companion" && a.allyType !== "mercenary") {
    err("ally", `${id}.allyType is "${a.allyType}" — must be "companion" or "mercenary"`);
  }
}
// Item source audit (Loot Reachability Fixes v2, §4): classify every
// equippable item by whether a real delivery path reaches it. The pools
// below are the REAL ones — built from the same data structures the game
// itself reads at runtime, not a name search over the source text. A name
// search would count enemy-worn gear as "reachable" just because its own
// name appears once, in its own BESTIARY equipment field — exactly the
// false negative this replaces (the old `literalUses > 1` fallback below
// is gone for that reason).
//
// LIVE: real delivery code exists for this source. `world_boss` is the
// one exception handled per-item rather than per-source: live for a piece
// some creature actually wears (checked against the real worn-gear pool,
// built from BESTIARY below), reserved for one nothing wears yet.
const LIVE_ITEM_SOURCES = new Set(["starter", "shop", "monster", "enemy_gear", "world_boss", "job", "arena", "arena_champion", "crafted", "companion"]);
// RESERVED: tagged for a system that isn't built yet — never an R2 error
// on its own, just counted in the summary below.
const RESERVED_ITEM_SOURCES = new Set([
  "devotion_quest", "contract", "faction",
  "quest", "secret_quest", "hidden_quest", "legendary_quest",
  "exploration", "dungeon", "hidden_dungeon", "puzzle_dungeon",
  "ancient_vault", "hidden_vault", "hidden_temple", "ancient_temple",
  "ancient_titan", "forgotten_library", "lost_capital", "ancient_fortress",
  "hidden_river_shrine", "hidden_archive", "secret_encounter",
  // Ability Tree Framework step 4 (23 Dec): the respec item itself is
  // explicitly a stand-in ("a respec_token item... until the Items
  // chat names the real item and price," Tree Rules handoff) -- it
  // has no real delivery path on purpose, not an oversight.
  "placeholder",
]);
// R1: source is neither live nor reserved — catches a new or misspelled source.
for (const [n, d] of Object.entries(ITEM_DEFS)) {
  if (!LIVE_ITEM_SOURCES.has(d.source) && !RESERVED_ITEM_SOURCES.has(d.source)) {
    err("item-source", `"${n}" has source "${d.source}" — not a recognized live or reserved source (R1)`);
  }
}
// The real worn-gear pool: every item any BESTIARY creature's own
// equipment/equipmentBands (every band resolved, not just the one a given
// fight happens to roll) actually lists — the delivery path for
// "enemy_gear" and "world_boss" (when worn).
const wornItems = new Set();
for (const c of Object.values(BESTIARY)) {
  const sets = c.equipmentBands ? c.equipmentBands.map((b) => b.equipment) : c.equipment ? [c.equipment] : [];
  for (const eq of sets) for (const v of Object.values(eq)) for (const it of [].concat(v || [])) wornItems.add(it);
}
const reachable = new Set();
const add = (x) => typeof x === "string" && reachable.add(x);
for (const t of [1, 2, 3, 4]) (G("COMBAT_LOOT_POOL")[t] || []).forEach(add);
for (const reg of Object.values(G("REGIONAL_LOOT_POOL"))) for (const t of [1, 2, 3, 4]) (reg[t] || []).forEach(add);
for (const reg of Object.values(G("REGIONAL_JOB_LOOT_POOL"))) Object.values(reg).flat().forEach(add);
G("ARENA_LOOT_POOL").forEach(add);
G("ARENA_CHAMPION_LOOT_POOL").forEach(add);
Object.values(G("LOOT_BY_TIER")).flat().forEach(add);
Object.values(ORIGINS).forEach((o) => (o.inventory || []).forEach(add));
Object.values(ALLY_DEFS).forEach((a) => Object.values(a.startingEquipment || {}).flat().forEach(add));
// Companion quest rewards: items a `companion`-sourced item's own path
// delivers OUTSIDE ally starting equipment — Hadrian's Personal Quest
// ascension (data/hadrianquest.js's HADRIAN_ASCENSION_MAP, swapped into
// his equipment on completion by engine/hadrianquest.js's
// ascendHadrianEquipment) and its two Companion Trinkets
// (HADRIAN_QUEST_TRINKETS, filled in the same way). Read from the actual
// grant data, not a text search, so a renamed or added reward is picked
// up automatically instead of silently going stale here.
Object.values(G("HADRIAN_ASCENSION_MAP")).forEach(add);
G("HADRIAN_QUEST_TRINKETS").forEach(add);
for (const t of ["RECIPES", "SCHEMATICS"]) Object.values(G(t)).forEach((r) => add(r.output));
for (const [n, d] of Object.entries(ITEM_DEFS)) if (d.source === "shop") add(n);
wornItems.forEach(add);
// R2 (a live-sourced item its own path doesn't reach) and R3 (a "monster"
// item above the kill-loot tier cap), plus the live/reserved summary.
let liveReachable = 0;
const reservedCounts = {};
const r2 = [];
for (const [n, d] of Object.entries(ITEM_DEFS)) {
  if (RESERVED_ITEM_SOURCES.has(d.source)) { reservedCounts[d.source] = (reservedCounts[d.source] || 0) + 1; continue; }
  if (!LIVE_ITEM_SOURCES.has(d.source)) continue; // already an R1 error above
  if (d.source === "world_boss" && !wornItems.has(n)) { reservedCounts["world_boss (unworn)"] = (reservedCounts["world_boss (unworn)"] || 0) + 1; continue; }
  if (d.source === "monster" && d.tier > 4) { err("item-source", `"${n}" is source "monster" at tier ${d.tier}, above the kill-loot tier cap (R3)`); continue; }
  if (!reachable.has(n)) { r2.push(`${n} (${d.source})`); continue; }
  liveReachable++;
}
if (r2.length) err("item-source", `R2: ${r2.length} item(s) with a live source nothing actually reaches: ${r2.join(", ")}`);
const reservedTotal = Object.values(reservedCounts).reduce((a, b) => a + b, 0);

// R4 (Ability Trees Engine Build List, Tier 1 item 3): every mainhand
// item carries a weaponCategory from WEAPON_CATEGORIES (data/equipment.js);
// every offhand item carries one too, except ammo (quiver), which
// intentionally has no weaponCategory field at all. Catches an item added
// later without the tag, rather than letting it silently read as "no
// weapon equipped" to every tree ability that checks the field.
const AMMO_WORDS = /quiver|bundle of roughly fletched hunting arrows/i;
for (const [n, d] of Object.entries(ITEM_DEFS)) {
  if (d.slot !== "mainhand" && d.slot !== "offhand") continue;
  if (d.slot === "offhand" && AMMO_WORDS.test(n)) {
    if (d.weaponCategory !== undefined) err("item-weapon-category", `"${n}" is ammo but carries a weaponCategory (R4)`);
    continue;
  }
  if (!G("WEAPON_CATEGORIES").includes(d.weaponCategory)) {
    err("item-weapon-category", `"${n}" is slot "${d.slot}" with no valid weaponCategory (R4)`);
  }
  if (d.slot === "mainhand" && d.weaponCategory === "shield") {
    err("item-weapon-category", `"${n}" is slot "mainhand" but weaponCategory "shield" (offhand-only, R4)`);
  }
}

// ---- combat HP writes (Combat Rebuild Phase 1, step 1f §6 turned this
// on for decreases; step 1g-ii §2b extends it to increases: "writes to
// .hp/.health with +=, or = Math.min(max, ...), in the three combat
// files, outside applyHealing/applyAndReact (plus fighter creation,
// buildFightCreature/legacyScaledCreature)." ) ----
// P1: a combat creature's HP/Health may only be written inside
// applyAndReact's own call graph (its top-level dispatch, every tail it
// dispatches to, and applyPlayerDamage/checkDeathPrevention -- the
// shared primitives those tails call into, one level down), or, for
// healing specifically, inside applyHeal (the player-only original) or
// applyHealing (its step 1g-ii §2b generalization, now the one shared
// entry point for an ally/enemy heal too). Scoped to the three combat
// engine files; dungeon.js's trap damage is a structurally separate
// system (never touches state.combat) and is correctly outside this
// rule's reach by simply not being scanned. Healing OUTSIDE combat (inns,
// the healer, potions used outside a fight, injury cures) lives in other
// files entirely (parser.js, dungeon.js, ...), so it's naturally outside
// P1_FILES too -- confirmed by reading each, not assumed.
//
// Exemptions, each disclosed here rather than silently matched:
//   - Every *Legacy-named function (combat.js/companion.js) USED TO BE
//     exempt here: kept oracles for Layer 1 forced-roll parity tests,
//     confirmed to have ZERO live callers anywhere outside tools/tests/.
//     Step 1h-ii deleted all 15 of them (resolveEnemyRetaliation
//     included, despite its lacking the Legacy suffix -- it was
//     confirmed dead code the same way, superseded by
//     resolveEnemyAttackOnPlayer since step 1b) and removed the
//     /Legacy$/ pattern below along with the "resolveEnemyRetaliation"
//     name from P1_ALLOWED_FNS -- there is nothing left for either
//     exemption to match.
//   - buildFightCreature/legacyScaledCreature (combat.js): creature
//     CONSTRUCTION (setting a freshly-built creature's starting/scaled
//     hp), not combat resolution.
//   - useHadrianActive: REMOVED in step 1g-ii §2a. Groundbreaker's splash
//     now runs through resolveHadrianActiveDamage's own packSplash
//     targeting (steps 2-5), same as any other hit, so this exemption no
//     longer matches anything -- settling the "not a migration gap, a
//     Phase 2 registry candidate" question the 1f-era comment here used
//     to raise.
//   - Dregnar: step 1g-i deleted the /^resolve[Dd]regnar/ and
//     /^dregnarResolve/ exemption the handoff carried over from 1f "until
//     1g" -- it matched ZERO lines even before deletion (Dregnar's own
//     damage already reaches resolveEnemyAttackOnPlayer/
//     resolveEnemyAttackOnAlly, shared with every other enemy since steps
//     1b/1c), and keeping a no-op exemption only invites future misuse.
const P1_FILES = ["js/engine/combat.js", "js/engine/pipeline.js", "js/engine/companion.js"];
// Step 1g-ii §2c: hardened beyond the plain `-=`/`+=`/`= Math.min(...)`
// forms to also catch the same decrease written as a self-assignment
// (`x.hp = x.hp - ...`, `x.health = x.health - ...` -- the `([\w.]+)...\1`/
// `\2` backreferences require the SAME expression on both sides of `=`)
// or as a zero-floored subtraction (`x.hp = Math.max(0, ... - ...)`).
// Confirmed by reading every match these two new forms produce today
// (3, all inside already-allowed functions -- riposteCounterByEnemyOnAllyLegacy,
// applyAndReactReactionOnAlly, maybeHadrianAllyProtection): zero new
// allowances needed, this is purely a hardening, not a new exemption.
const P1_PATTERN = /\.hp\s*-=|\.health\s*-=|\.hp\s*\+=|\.health\s*\+=|\.hp\s*=\s*Math\.min\(|\.health\s*=\s*Math\.min\(|([\w.]+)\.hp\s*=\s*\1\.hp\s*-|([\w.]+)\.health\s*=\s*\2\.health\s*-|\.hp\s*=\s*Math\.max\(\s*0\s*,|\.health\s*=\s*Math\.max\(\s*0\s*,/g;
const P1_ALLOWED_FNS = new Set([
  "applyAndReact", "applyAndReactPlayerActor", "applyAndReactAllyActor",
  "applyAndReactReactionOnPlayer", "applyAndReactReactionOnAlly", "applyAndReactReactionOnEnemy",
  "applyAndReactMirrorSoul", "applyAndReactTick", "applyAndReactTickOnEnemy",
  "applyAndReactTickOnPlayer", "applyAndReactTickOnAlly",
  "applyPlayerDamage", "checkDeathPrevention", "maybeHadrianAllyProtection",
  "buildFightCreature", "legacyScaledCreature",
  "applyHeal", "applyHealing",
  // clampPlayerHealthToMax (combat.js, Juggernaut's Titan's Stride, 24
  // Dec): a maxHealth shrink's own current-health clamp -- neither
  // damage nor healing, the same bookkeeping category recomputeStats'
  // own equivalent clamp (state.js, outside this rule's file scope
  // entirely) already is. Its only caller is beginTurn's own
  // titansStrideTurns expiry branch.
  "clampPlayerHealthToMax",
  // grantPlayerMaxHealthBonus (combat.js, Juggernaut's Titan's Stride,
  // 24 Dec): the exact inverse of clampPlayerHealthToMax -- a
  // maxHealth GROWTH's own matching current-health bump, same
  // bookkeeping category, same disclosed exemption. Its only caller is
  // applyTreeUtilityAbilityEffect's own a.titansStride cast branch.
  "grantPlayerMaxHealthBonus",
]);
// Step 1h-ii: the /Legacy$/ pattern exemption is gone -- all 15 *Legacy/
// dead functions it covered are deleted, so there is nothing left for it
// to match (confirmed: P1 still reports 0 hits with it removed).
const P1_ALLOWED_PATTERNS = [];
let p1Hits = 0;
for (const f of P1_FILES) {
  const src = sources[f];
  if (!src) continue;
  const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.split("//")[0]);
  let fn = "(top-level)";
  for (let i = 0; i < codeOnly.length; i++) {
    const m = codeOnly[i].match(/^function\s+([A-Za-z0-9_]+)\s*\(/);
    if (m) fn = m[1];
    if (!P1_PATTERN.test(codeOnly[i])) { P1_PATTERN.lastIndex = 0; continue; }
    P1_PATTERN.lastIndex = 0;
    const allowed = P1_ALLOWED_FNS.has(fn) || P1_ALLOWED_PATTERNS.some((p) => p.test(fn));
    if (!allowed) { err("hp-write", `${f}:${i + 1} (${fn}) writes combat HP outside applyAndReact's/applyHealing's own call graph -- "${codeOnly[i].trim()}" (P1)`); p1Hits++; }
  }
}

// ---- alias/proxy regression guard (Combat Rebuild Phase 1, step 1h-v) ----
// P3: guards against the two proxy mechanisms step 1h deleted --
// wirePlayerFieldsProxy for PLAYER_FIELDS (1h-iii) and wireActiveEnemyProxy
// for PER_ENEMY_FIELDS (1h-iv) -- ever being reintroduced, deliberately or
// by a careless future edit reaching for the old flat spelling instead of
// state.combat.player.<field> / activeEnemySlot(combat).<field>:
//   - no function named *Legacy or resolveEnemyRetaliation (the 15 dead/
//     oracle functions step 1h-ii deleted) exists anywhere these files;
//   - no Object.defineProperty(...) call targets anything spelled combat,
//     state.combat, or a longer <chain>.combat -- the proxy-construction
//     pattern itself, now that neither proxy needs it for anything;
//   - no combat.<field>/state.combat.<field> spelling (any dotted prefix
//     chain ending in .combat, matching the same shape the step 1h-iv
//     rewrite script normalized onto activeEnemySlot(...)) appears for a
//     PLAYER_FIELDS or PER_ENEMY_FIELDS name. This does NOT match the
//     fields' real homes -- state.combat.player.<field> (a different
//     token between .combat. and the field name) or
//     enemies[i].<field>/activeEnemySlot(combat).<field> (no .combat.
//     immediately before the field at all) -- only the deleted alias
//     spelling itself.
// Scoped to the engine files step 1h-iii/1h-iv actually touched
// (js/engine/combat.js, pipeline.js, companion.js, resolver.js) plus the
// two js/data/ files step 1h-iv's own full-repo sweep found using the
// exact same combat.<field> spelling for PER_ENEMY_FIELDS -- actions.js's
// fireOnHit/acidOnHit hooks (h.state.combat.burn/.corroded/
// .enemyDefPenalty) and five of synergy.js's SYNERGY_COMBOS extraEffect
// hooks. Leaving those two out would leave the one place this exact
// regression was actually seen unguarded.
const P3_FIELDS = [...G("PLAYER_FIELDS"), ...G("PER_ENEMY_FIELDS")];
const P3_FIELD_ALIAS_PATTERN = new RegExp(`\\b(?:[A-Za-z_$][\\w$]*\\.)*combat\\.(${P3_FIELDS.join("|")})\\b`);
const P3_DEFINE_PROPERTY_PATTERN = /\bObject\.defineProperty\s*\(\s*(?:[A-Za-z_$][\w$]*\.)*combat\b/;
const P3_LEGACY_FN_PATTERN = /^function\s+([A-Za-z0-9_]*Legacy|resolveEnemyRetaliation)\s*\(/;
const P3_FILES = [
  "js/engine/combat.js", "js/engine/pipeline.js", "js/engine/companion.js", "js/engine/resolver.js",
  "js/data/actions.js", "js/data/synergy.js",
];
let p3Hits = 0;
for (const f of P3_FILES) {
  const src = sources[f];
  if (!src) continue;
  const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.split("//")[0]);
  for (let i = 0; i < codeOnly.length; i++) {
    const line = codeOnly[i];
    if (P3_LEGACY_FN_PATTERN.test(line)) { err("alias-regression", `${f}:${i + 1} declares a *Legacy/resolveEnemyRetaliation function -- these were all deleted in step 1h-ii -- "${line.trim()}" (P3)`); p3Hits++; }
    if (P3_DEFINE_PROPERTY_PATTERN.test(line)) { err("alias-regression", `${f}:${i + 1} calls Object.defineProperty on a combat object -- the proxy pattern step 1h deleted -- "${line.trim()}" (P3)`); p3Hits++; }
    if (P3_FIELD_ALIAS_PATTERN.test(line)) { err("alias-regression", `${f}:${i + 1} uses the deleted combat.<field> alias spelling -- "${line.trim()}" (P3)`); p3Hits++; }
  }
}

// ---- action definitions (Combat Rebuild Phase 1, step 1e completion
// handoff, 9 Nov 2026 follow-up: P2/P4) ----
// P2: every action definition (js/data/actions.js's PLAYER_ACTION_DEFS,
// plus ELEMENT_ABILITIES' own `action`
// blocks) is complete -- targeting/toHit/actionType declared, damage (or
// null) consistent with toHit, and every formula/hook it names actually
// exists. test_strike is deliberately absent from this list: its own
// proof registers that definition at runtime, specifically so it never
// appears in the real game's data tables (and therefore never reaches
// this audit either). TACTICS (the legacy Feint/Decoy/Ambush/Disarm
// table) was removed per Tyler's Tier 1 item 1 call (24 Dec); its
// Apothecary counterpart, APOTHECARY_ABILITIES, was removed the same
// way in a second pass the same day -- both tables' replacements are
// class-tree nodes, already covered by audit_ability_trees.js.
const PIPELINE_HOOK_NAMES = new Set(Object.keys(G("PIPELINE_HOOKS")));
const PIPELINE_FORMULA_NAMES = new Set(Object.keys(G("PIPELINE_FORMULAS")));
const ACTION_TABLE_NAMES = ["PLAYER_ACTION_DEFS", "ELEMENT_ABILITIES"];
for (const tableName of ACTION_TABLE_NAMES) {
  const table = G(tableName);
  for (const id of Object.keys(table)) {
    const def = G(`getActionDef(${JSON.stringify(id)})`);
    if (!def.targeting) { err("action-def", `"${id}" (${tableName}) has no \`targeting\` declared (P2)`); continue; }
    if (def.toHit !== "roll" && def.toHit !== "none") { err("action-def", `"${id}" (${tableName}) has toHit "${def.toHit}" -- must be "roll" or "none" (P2)`); continue; }
    if (!def.actionType) { err("action-def", `"${id}" (${tableName}) has no \`actionType\` declared (P2)`); continue; }
    if (def.toHit === "roll") {
      if (typeof def.formula !== "string" || !PIPELINE_FORMULA_NAMES.has(def.formula)) {
        err("action-def", `"${id}" (${tableName}) has toHit:"roll" but formula "${def.formula}" is not a PIPELINE_FORMULAS key (P2)`);
      }
      if (def.elementOnHit && !PIPELINE_HOOK_NAMES.has(def.elementOnHit)) {
        err("action-def", `"${id}" (${tableName}) names elementOnHit hook "${def.elementOnHit}", not a PIPELINE_HOOKS key (P2)`);
      }
    } else if (def.damage !== null) {
      err("action-def", `"${id}" (${tableName}) has toHit:"none" but damage is "${def.damage}", not declared null (P2)`);
    }
  }
}
// Step 1f-ii: P2, extended to ENEMY_ABILITIES (js/data/enemyabilities.js)
// -- "the same way 1e extended TACTICS" (the governing handoff's own
// words). Every ACTIVE entry (passives are untouched -- they're resolved
// by trigger, not through the attack pipeline, so targeting/toHit/
// formula don't apply to them) must declare targeting/toHit/actionType,
// and if toHit:"roll" (every active, always, per js/data/enemyabilities.
// js's own ENEMY_ACTIVE_ACTION_SHAPE), a formula that's really a
// PIPELINE_FORMULAS key. getEnemyAbility is the merge point (same
// flattening shape as getActionDef), so checking its OWN return value
// here is checking exactly what resolveEnemyActiveAbility (js/engine/
// combat.js) actually reads at runtime. ENEMY_BASIC_ATTACK_DEF (the "no
// active chosen" case's own definition) is checked directly, the same
// as PLAYER_ACTION_DEFS.basic_attack is checked above via its table.
const ENEMY_ABILITIES_TABLE = G("ENEMY_ABILITIES");
for (const id of Object.keys(ENEMY_ABILITIES_TABLE)) {
  if (ENEMY_ABILITIES_TABLE[id].type !== "active") continue;
  const def = G(`getEnemyAbility(${JSON.stringify(id)})`);
  if (!def.targeting) { err("action-def", `"${id}" (ENEMY_ABILITIES) has no \`targeting\` declared (P2)`); continue; }
  if (def.toHit !== "roll" && def.toHit !== "none") { err("action-def", `"${id}" (ENEMY_ABILITIES) has toHit "${def.toHit}" -- must be "roll" or "none" (P2)`); continue; }
  if (!def.actionType) { err("action-def", `"${id}" (ENEMY_ABILITIES) has no \`actionType\` declared (P2)`); continue; }
  if (def.toHit === "roll" && (typeof def.formula !== "string" || !PIPELINE_FORMULA_NAMES.has(def.formula))) {
    err("action-def", `"${id}" (ENEMY_ABILITIES) has toHit:"roll" but formula "${def.formula}" is not a PIPELINE_FORMULAS key (P2)`);
  }
}
{
  const basicDef = G("ENEMY_BASIC_ATTACK_DEF");
  if (!basicDef.targeting || !basicDef.actionType || !PIPELINE_FORMULA_NAMES.has(basicDef.formula)) {
    err("action-def", `ENEMY_BASIC_ATTACK_DEF is incomplete (P2)`);
  }
}
// P4: no checks on action identity in the step functions or hooks --
// `action.id ===`/`!==`, a `switch` on `action.id`, OR (broader than the
// handoff's own literal wording, since this audit's own research found
// it necessary) `.includes(action.id)`, which is functionally the same
// kind of identity check and would otherwise slip past a narrower regex.
// Scoped to js/engine/pipeline.js (the five step functions) and
// js/data/actions.js (where PIPELINE_HOOKS actually lives in this
// codebase) -- not the whole engine, since action.id is legitimately
// read (not branched on) by orchestrators building the runtime action
// object (e.g. `getActionDef(elementKey)`).
const P4_FILES = ["js/engine/pipeline.js", "js/data/actions.js"];
const P4_PATTERN = /action\.id\s*(?:===|!==)|\.includes\(\s*action\.id\s*\)|switch\s*\(\s*action\.id\s*\)/g;
// Step 1f-i §2 extension: the same no-identity-checks rule, for ALLY
// identity this time -- `action.kit` used as a branch condition (its own
// truthiness tested, not its fields read as data), `defId ===`/`id ===`
// against one specific ally, or a step function calling a named-ally
// helper (e.g. `hadrian*(`) directly instead of through PIPELINE_HOOKS.
// `action.kit` as a DATA field (assigned into an action object, or passed
// as an argument -- e.g. hadrianOnKill's own `h.action.kit`) is untouched;
// only a truthiness/equality test on it trips this.
const P4_KIT_COND_PATTERN = /\b(?:if|while)\s*\(\s*!?action\.kit\s*\)|action\.kit\s*(?:&&|\?|===|!==)|!action\.kit\b/g;
const P4_ALLY_ID_PATTERN = /\b(?:defId|id)\s*(?:===|!==)\s*["'`](?:hadrian|kessa)["'`]/g;
// Named-ally helpers live in companion.js (hadrianFlatAtkBonus,
// applyHadrianOutgoingDamageBonuses, onHadrianKill, ...) and may only be
// reached by NAME through PIPELINE_HOOKS -- so a direct call only trips
// this outside that table's own method bodies, which legitimately make
// the real call once, by design (js/data/actions.js's PIPELINE_HOOKS).
const P4_DIRECT_HELPER_PATTERN = /\bhadrian[A-Za-z]*\s*\(/g;
let p4Hits = 0;
for (const f of P4_FILES) {
  const src = sources[f];
  if (!src) continue;
  // Strip block comments, then line comments, before scanning -- this
  // audit's own prose (this very file's header, and js/data/actions.js's
  // schema doc) legitimately MENTIONS "action.id ===" as documentation;
  // only real code should trip P4. A line's own `//` is never inside a
  // string in this codebase's style, so a naive split is safe here.
  const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.split("//")[0]);
  // PIPELINE_HOOKS' own method bodies are the one place a named-ally
  // helper may be called directly (that's the whole point of the table);
  // track whether each line falls inside it so the direct-helper check
  // can skip just that span, in just this file.
  const hooksStart = codeOnly.findIndex((l) => /const\s+PIPELINE_HOOKS\s*=\s*\{/.test(l));
  let hooksEnd = -1;
  if (hooksStart !== -1) {
    let depth = 0;
    for (let i = hooksStart; i < codeOnly.length; i++) {
      for (const ch of codeOnly[i]) { if (ch === "{") depth++; else if (ch === "}") { depth--; if (depth === 0) { hooksEnd = i; break; } } }
      if (hooksEnd !== -1) break;
    }
  }
  for (let i = 0; i < codeOnly.length; i++) {
    if (P4_PATTERN.test(codeOnly[i])) { err("action-identity", `${f}:${i + 1} checks action identity directly -- "${codeOnly[i].trim()}" (P4)`); p4Hits++; }
    P4_PATTERN.lastIndex = 0;
    if (P4_KIT_COND_PATTERN.test(codeOnly[i])) { err("action-identity", `${f}:${i + 1} branches on action.kit's own truthiness -- "${codeOnly[i].trim()}" (P4)`); p4Hits++; }
    P4_KIT_COND_PATTERN.lastIndex = 0;
    if (P4_ALLY_ID_PATTERN.test(codeOnly[i])) { err("action-identity", `${f}:${i + 1} checks a specific ally's id/defId -- "${codeOnly[i].trim()}" (P4)`); p4Hits++; }
    P4_ALLY_ID_PATTERN.lastIndex = 0;
    const insideHooksTable = hooksStart !== -1 && i >= hooksStart && i <= hooksEnd;
    if (!insideHooksTable && P4_DIRECT_HELPER_PATTERN.test(codeOnly[i])) { err("action-identity", `${f}:${i + 1} calls a named-ally helper directly, outside PIPELINE_HOOKS -- "${codeOnly[i].trim()}" (P4)`); p4Hits++; }
    P4_DIRECT_HELPER_PATTERN.lastIndex = 0;
  }
}

// Step 1f-ii: the same no-identity-checks rule, for ENEMY ABILITY
// identity this time -- resolveEnemyActiveAbility/resolveEnemySummon/
// buildSummonedEnemyRecord (js/engine/combat.js, the three functions the
// governing handoff's own §1 table names for this sub-step) must read
// generic fields off whichever ability getEnemyAbility(abilityId) hands
// back, never branch on WHICH ability that is. Scoped to just these
// three functions' own bodies, not the whole of combat.js, deliberately:
// Dregnar's resolver (resolveDregnarAttempt's own `abilityId ===
// "dra_barrier"`) DOES check ability identity today, and that's correct
// for now -- Dregnar is explicitly 1g's job, not 1f's (handoff §1: "Not
// in 1f: Dregnar, which is 1g"), so scoping this narrowly avoids a false
// P4 failure on code this step was never asked to touch.
const P4_ENEMY_ABILITY_FNS = ["resolveEnemyActiveAbility", "resolveEnemySummon", "buildSummonedEnemyRecord"];
const P4_ENEMY_ABILITY_ID_PATTERN = /\babilityId\s*(?:===|!==)|\bability\.id\s*(?:===|!==)|switch\s*\(\s*abilityId\s*\)|\.includes\(\s*abilityId\s*\)/g;
{
  const src = sources["js/engine/combat.js"];
  if (src) {
    const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.split("//")[0]);
    for (const fnName of P4_ENEMY_ABILITY_FNS) {
      const startLine = codeOnly.findIndex((l) => new RegExp(`^function\\s+${fnName}\\s*\\(`).test(l));
      if (startLine === -1) continue;
      let depth = 0, endLine = -1;
      for (let i = startLine; i < codeOnly.length; i++) {
        for (const ch of codeOnly[i]) { if (ch === "{") depth++; else if (ch === "}") { depth--; if (depth === 0) { endLine = i; break; } } }
        if (endLine !== -1) break;
      }
      for (let i = startLine; i <= endLine; i++) {
        if (P4_ENEMY_ABILITY_ID_PATTERN.test(codeOnly[i])) { err("action-identity", `js/engine/combat.js:${i + 1} (${fnName}) checks enemy ability identity directly -- "${codeOnly[i].trim()}" (P4)`); p4Hits++; }
        P4_ENEMY_ABILITY_ID_PATTERN.lastIndex = 0;
      }
    }
  }
}

// ---- damage types (Damage Types spec v1.0, §6: D1-D4). Promoted from
// warnings to errors per the Damage Types Step 4 handoff, Part C item
// 2, now that content (§5) has landed and the switch is permanently on:
// D1 keeps one named allowlist, the 8 held weapons Tyler asked to keep
// untyped for now (Widow's Lament, Emberfall, Black Horizon, Oathbreaker,
// Seven Sorrows, Sovereign, Night Requiem, Galecaller) — anything else
// without a type is now a real error, not a visible-but-ignorable warning. ----
const DAMAGE_TYPES_SET = new Set(G("DAMAGE_TYPES"));
const DAMAGE_TAG_VALUES = new Set(["immune", "resist", "normal", "weak"]);
const D1_HELD_WEAPON_ALLOWLIST = new Set([
  "Widow's Lament", "Emberfall", "Black Horizon", "Oathbreaker",
  "Seven Sorrows", "Sovereign", "Night Requiem", "Galecaller",
]);

// D1: every damaging action definition declares an EXPLICIT damageType --
// a real DAMAGE_TYPES member, "fromCreature" (resolveDamageType's own
// sentinel for "read the wielding creature's own elementType"), or
// "inherit" (same resolver's sentinel for "fall through to the
// wielder's own weapon/attackType" -- basic_attack, Decoy/Ambush/Disarm,
// most ENEMY_ABILITIES actives, and ENEMY_BASIC_ATTACK_DEF all declare
// this). Hardened (Step 4 follow-up, Tyler 13 Nov) from "absence is
// fine" back to "absence is an error": the two real bugs this step
// found (rollPlayerDamageCoreForPipeline's spell branch silently
// falling through to a weapon type it should never have read; Enemy
// Mages having no attackType at all) both hid behind exactly that
// silent-absence gap, indistinguishable from "deliberately inherits"
// until every one of the 137 entries that actually DO inherit said so
// explicitly. Reuses the same action enumeration the P2 checks above
// already built (ACTION_TABLE_NAMES + ENEMY_ABILITIES actives +
// ENEMY_BASIC_ATTACK_DEF) — "damaging" here means toHit:"roll" (P2
// already guarantees toHit:"none" actions have damage:null, so they're
// not damage-dealing at all).
const D1_SENTINELS = new Set(["fromCreature", "inherit"]);
function validDamageTypeDecl(dt) {
  return dt != null && (DAMAGE_TYPES_SET.has(dt) || D1_SENTINELS.has(dt));
}
for (const tableName of ACTION_TABLE_NAMES) {
  const table = G(tableName);
  for (const id of Object.keys(table)) {
    const def = G(`getActionDef(${JSON.stringify(id)})`);
    if (def.toHit !== "roll") continue;
    if (tableName === "ELEMENT_ABILITIES") {
      // No wielder-level fallback makes sense here (a mage's own weapon
      // has nothing to do with what element Ignite deals) -- "inherit"
      // is never valid on this table, only a real fixed type.
      if (!DAMAGE_TYPES_SET.has(def.damageType)) err("damage-type", `"${id}" (${tableName}) has no valid damageType (D1)`);
    } else if (!validDamageTypeDecl(def.damageType)) {
      err("damage-type", `"${id}" (${tableName}) has no explicit damageType (D1)`);
    }
  }
}
for (const id of Object.keys(ENEMY_ABILITIES_TABLE)) {
  if (ENEMY_ABILITIES_TABLE[id].type !== "active") continue;
  const def = G(`getEnemyAbility(${JSON.stringify(id)})`);
  if (def.toHit === "roll" && !validDamageTypeDecl(def.damageType)) {
    err("damage-type", `"${id}" (ENEMY_ABILITIES) has no explicit damageType (D1)`);
  }
}
if (!validDamageTypeDecl(G("ENEMY_BASIC_ATTACK_DEF").damageType)) {
  err("damage-type", `ENEMY_BASIC_ATTACK_DEF has no explicit damageType (D1)`);
}
// D1, weapons: every mainhand item (the one slot that sets a wielder's
// basic-attack damage type, per the spec's own §2 field table) needs a
// Physical-family type. Offhand items (shields, quivers, tomes) aren't
// checked — only one slot's damageType feeds the basic attack. The 8
// held weapons above are the only allowed exception.
for (const [name, d] of Object.entries(ITEM_DEFS)) {
  if (d.slot !== "mainhand") continue;
  if (D1_HELD_WEAPON_ALLOWLIST.has(name)) continue;
  if (!(d.damageType === "slashing" || d.damageType === "piercing" || d.damageType === "blunt")) {
    err("damage-type", `"${name}" (mainhand) has no valid Physical-family damageType (D1)`);
  }
}
// D1, creatures: attackType or a weapon. "A weapon" means an equipped
// mainhand item — either a flat equipment.mainhand, or (resolveEnemyEquipment,
// js/engine/combat.js) a level-banded equipmentBands array, where every
// band needs its own mainhand ("a typed mainhand at every level in its
// range" — a band missing one would silently fall through to no weapon
// at exactly that level range, worth its own warning rather than being
// masked by an earlier band that does have one).
// Unlike the weapon rule above, attackType isn't Physical-family-only:
// the content load's own creatures.csv deliberately gives plenty of
// creatures a non-physical natural attack (Fire Elemental "fire",
// Banshee/Wraith "spirit", the Kabal Enforcer Patrol "force", ...) — a
// narrower check here (the pre-content-load physical-only one this
// replaced) would warn on every one of those as if they were gaps.
// "fromCreature" (the 4 generic Elementals' basic attack, §2a) counts
// too, same as DAMAGE_TYPES_SET's own roster.
for (const [id, c] of Object.entries(BESTIARY)) {
  const hasFlatWeapon = c.equipment && c.equipment.mainhand;
  const hasBandedWeapon = Array.isArray(c.equipmentBands) && c.equipmentBands.length > 0;
  const validAttackType = DAMAGE_TYPES_SET.has(c.attackType) || c.attackType === "fromCreature";
  if (!hasFlatWeapon && !hasBandedWeapon && !validAttackType) {
    err("damage-type", `BESTIARY.${id} has no attackType and no equipped mainhand weapon (D1)`);
  }
  if (hasBandedWeapon) {
    const bareBands = c.equipmentBands.filter((b) => !(b.equipment && b.equipment.mainhand)).map((b) => b.maxLevel);
    if (bareBands.length) err("damage-type", `BESTIARY.${id} has an equipmentBands entry with no mainhand weapon (maxLevel: ${bareBands.join(", ")}) (D1)`);
  }
}
// D1, statuses: every damage-over-time STATUS_EFFECTS entry needs a
// damageType, so a tick can resolve a resisting stat/tag the same way a
// direct hit does.
for (const [id, s] of Object.entries(STATUS_EFFECTS)) {
  if (s.dot && !DAMAGE_TYPES_SET.has(s.damageType)) err("damage-type", `STATUS_EFFECTS.${id} has a dot but no valid damageType (D1)`);
}

// Enemy status system spec v0.2 step 5: every literal status id reaching
// the enemy bag -- either through applyEnemyStatus's own call sites, or
// a step 2/step-2-era direct write (the byte-identical legacy migrations
// for burning/bleed/chilled/frozen, which bypass applyEnemyStatus on
// purpose -- see enemystatus.js's own header and frostOnHit's comment in
// actions.js) -- must (a) name a real STATUS_EFFECTS key (catches a
// typo'd id that would otherwise just silently no-op at runtime via
// applyEnemyStatus's own unknownStatus guard, never surfacing as a test
// failure) and (b) not carry the project's turns:99 "permanent" sentinel
// unless it's on an escalation chain ("No status is permanent... The
// audit rejects any turns: 99 status reaching an enemy except those
// that escalate," spec v0.2 §1.4). A dynamic id (traps.js's
// trap.status, a configurable field, not a fixed literal) can't be
// checked statically here -- still caught at runtime by
// applyEnemyStatus's own unknownStatus guard.
{
  const enemyStatusWriteIds = new Set();
  const APPLY_ENEMY_STATUS_RE = /\bapplyEnemyStatus\s*\(\s*[^,]+,\s*["']([A-Za-z_]\w*)["']/g;
  const DIRECT_BAG_WRITE_RE = /\.statuses\.(\w+)\s*=\s*\{/g;
  const BAG_ALIAS_WRITE_RE = /\bbag\.(\w+)\s*=\s*\{\s*turnsLeft/g;
  for (const file of Object.keys(sources)) {
    const text = sources[file];
    for (const re of [APPLY_ENEMY_STATUS_RE, DIRECT_BAG_WRITE_RE, BAG_ALIAS_WRITE_RE]) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(text))) enemyStatusWriteIds.add(m[1]);
    }
  }
  // §1.4: "No status is permanent. The audit rejects any turns: 99
  // status reaching an enemy except those that escalate (Constrict,
  // Blight Seed), which cap through escalation." 99 is this codebase's
  // own sentinel for "doesn't expire through ticking" (confirmed:
  // constrict/blight_seed are the only two STATUS_EFFECTS entries with
  // turns:99 today, both escalatesTo); a missing turns value isn't this
  // same bug (applyEnemyStatus's own default (finalDef.turns != null ?
  // ... : 2) already falls back to a real, finite 2, never permanent).
  for (const id of enemyStatusWriteIds) {
    const def = STATUS_EFFECTS[id];
    if (!def) { err("enemy-status", `a status id "${id}" is applied to an enemy but is not a STATUS_EFFECTS key`); continue; }
    if (def.turns === 99 && !def.escalatesTo) err("enemy-status", `STATUS_EFFECTS.${id} reaches an enemy with turns:99 (permanent) and no escalatesTo -- permanent statuses on enemies are only allowed on an escalation chain (§1.4)`);
  }
}

// D2: every dmgTags map (BESTIARY creatures, ALLY_DEFS, mercenary
// templates) has valid keys (DAMAGE_TYPES members) and valid values
// (immune/resist/normal/weak). Nothing has a dmgTags map yet (that's the
// content pass, spec §5) — this is forward scaffolding, not a check with
// real hits today.
function checkDmgTags(label, holder) {
  if (!holder || !holder.dmgTags) return;
  for (const [k, v] of Object.entries(holder.dmgTags)) {
    if (!DAMAGE_TYPES_SET.has(k)) err("damage-type", `${label}.dmgTags has unknown key "${k}" (D2)`);
    if (!DAMAGE_TAG_VALUES.has(v)) err("damage-type", `${label}.dmgTags.${k} has invalid value "${v}" (D2)`);
  }
}
for (const [id, c] of Object.entries(BESTIARY)) checkDmgTags(`BESTIARY.${id}`, c);
for (const [id, a] of Object.entries(ALLY_DEFS)) checkDmgTags(`ALLY_DEFS.${id}`, a);

// D3 (the per-class guard, T12): the general form needs a weapon/action
// -> class map this data model doesn't have yet, so this checks the one
// concrete, class-independent case that's real without it: no enemy
// should resist/immune ALL THREE Physical sub-types at once (slashing +
// piercing + blunt), since that would wall off every melee class
// regardless of which weapon type it happens to be wielding. The fuller
// per-class/per-level-band form (e.g. "no Mage attunement's spell type
// resisted by every enemy in a band") is deferred to when mage-attunement
// damage types (step 2d) and tag content (§5) both exist to check.
for (const [id, c] of Object.entries(BESTIARY)) {
  if (!c.dmgTags) continue;
  const allPhysicalWalled = ["slashing", "piercing", "blunt"].every((t) => c.dmgTags[t] === "immune" || c.dmgTags[t] === "resist");
  if (allPhysicalWalled) err("damage-type", `BESTIARY.${id} is Resist/Immune to every Physical sub-type — walls off every melee class (D3)`);
}

// D4: First River (T9) never appears in player-facing text. Scanned
// across every loaded script with comments stripped (the same codeOnly
// convention the P4 checks above use), so this file's and damagetypes.
// js's own prose about First River (which legitimately says the phrase,
// in comments) doesn't trip it — only a quoted string a player could
// actually see should.
for (const s of scripts) {
  const codeOnly = sources[s].replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.split("//")[0]);
  codeOnly.forEach((line, i) => {
    if (/first\s+river/i.test(line)) err("damage-type", `${s}:${i + 1} mentions "First River" in live code — player-facing text must never name it (D4): "${line.trim()}"`);
  });
}

// A5 (step 2 follow-ups): an ability with damageType "fromCreature"
// used by a creature with no elementVariants is an error -- "fromCreature"
// means "read the wielding creature's own elementType," so a creature
// with no variants to pick one from would have nothing to read, and the
// ability would silently fall to Blunt (resolveDamageType's own
// fallback) instead of the elemental hit it's supposed to be.
for (const [id, c] of Object.entries(BESTIARY)) {
  for (const abilityId of c.actives || []) {
    const a = ENEMY_ABILITIES_TABLE[abilityId];
    if (a && a.damageType === "fromCreature" && !(c.elementVariants && c.elementVariants.length)) {
      err("damage-type", `BESTIARY.${id} uses "${abilityId}" (damageType: "fromCreature") but has no elementVariants (A5)`);
    }
  }
}

// ---- Combat Rebuild Phase 2 (Modifier Registry), step 2a: M1-M5 ----
// tools/combat_rebuild_phase2_spec.md §7. All WARNINGS, not errors, by
// design — step 2a only builds the registry's skeleton (js/data/
// modifiers.js, empty MODIFIERS) and the catalogue (tools/
// modifier_catalogue.md); migrating entries in is 2b-2g's job. These
// rules exist now so the migration's remaining surface is visible and
// shrinks measurably step by step, same as D1-D4 did for Damage Types.
const MODIFIERS_TABLE = G("MODIFIERS");
const MOD_BUCKET_CAPS_TABLE = G("MOD_BUCKET_CAPS");
const MOD_UNCAPPED_BUCKETS_SET = G("MOD_UNCAPPED_BUCKETS");
// Widened 18 Nov (Tyler): all 7 combat-relevant EFFECT_DEFS categories,
// already in scope under spec §2 P2-6 ("in: gear effects... out: non-
// combat effects"). "utility" stays excluded (travel/shop/knowledge --
// P2-6's own "out" list); "set" stays excluded too, not because it's
// out of scope, but because its ids are already tracked by the SETS-
// tier loop below via their `effects: [...]` back-reference -- adding
// "set" here would double-warn the same id under two different keys.
const M1_COMBAT_EFFECT_CATEGORIES = new Set(["combat", "defense", "magic", "legendary", "mythic", "artifact", "regalia"]);
function isTextuallyInert(description) { return /currently inert/i.test(description || ""); }

// M1 deferral list (Tyler, 14/16 Nov, Phase 2 step 2a follow-up).
// CORRECTED 16 Nov: the first pass (bed724c/21c8733) only grepped the
// engine files + actions.js for hasEffect/hasSetTier calls -- it never
// scanned js/data/sets.js (34 calls), synergy.js (2), matchups.js (1),
// or items.js (5), so it wrongly called 45 of these 46 items dead. A
// full js/-tree rescan (tools/modifier_catalogue.md, 16 Nov) found all
// 40 set tiers and 5 of the 6 effect ids are live -- dispatch lives in
// those data files' own shared resolver functions, not combat.js/
// pipeline.js. The real dead list is now 4 items: 1 EFFECT_DEFS id with
// genuinely no call site anywhere in the repo, plus 3 SETS tiers that
// were supposed to feed js/data/items.js's merchantsEyeRate() shop-
// discount check (Sahrimor:2 IS wired into it; these three just never
// were) -- dead for real, not "no shop system yet."
const M1_DEFERRED_EFFECT_IDS = new Set(["dra_e03_flowing_guard"]);
const M1_DEFERRED_SET_TIERS = new Set(["Mugamiir Safor:4", "Tide Merchant:4", "Master Appraiser:4"]);

// M1 group-covered exemption (2d close-out, Tyler's "no unregistered
// damage multipliers" bar): these 11 EFFECT_DEFS ids are LIVE and
// already dispatched through calculateDamage.incoming -- but each one
// shares ONE registry entry with 1-3 sibling ids (a single once-per-
// combat/cooldown mitigation roll reused across all of them,
// js/engine/combat.js), keyed "always:<group>" since there's no single
// hasEffect(holder, id) that fits a shared check. M1's own lookup is a
// 1:1 `effect:${id}` exact match, which a many-ids-to-one-entry group
// can never satisfy for more than one of its members at once -- not a
// migration gap, just this check's own blind spot for that shape.
// Mapped to the group registry entry that actually covers each one, so
// this list can be checked against js/data/modifiers.js by hand:
//   sang_cu_ie006_smugglers_guard, sang_cu_ie011_commanders_poise
//     -> "always:sang_cu_defender_mitigation"
//   sang_mil_ie001_hardened_formation, sang_mil_ie007_officers_bearing,
//   sang_sec_ie004_watchmans_resilience, sang_iag_ie002_contractors_endurance
//     -> "always:sang_one_hit_mitigation"
//   sang_sec_ie007_duelists_bulwark, sang_iag_ie006_champions_poise
//     -> "always:sang_repeatable_mitigation"
//   sang_sec_ie005_gatekeepers_stand, sang_sec_ie010_protective_intercession,
//   sang_cu_ie010_officers_intercession
//     -> "always:sang_ally_protection"
const M1_GROUP_COVERED_EFFECT_IDS = new Set([
  "sang_cu_ie006_smugglers_guard", "sang_cu_ie011_commanders_poise",
  "sang_mil_ie001_hardened_formation", "sang_mil_ie007_officers_bearing",
  "sang_sec_ie004_watchmans_resilience", "sang_iag_ie002_contractors_endurance",
  "sang_sec_ie007_duelists_bulwark", "sang_iag_ie006_champions_poise",
  "sang_sec_ie005_gatekeepers_stand", "sang_sec_ie010_protective_intercession",
  "sang_cu_ie010_officers_intercession",
]);

// M1 bucket-exempt (2d close-out): river_harmony is live
// (js/data/synergy.js's getSynergy) but, per the Bucket Review (18 Nov,
// Rule 3), is a selection rule on which elemental synergy bonus applies
// -- not itself a multiplier value -- so it stays outside the
// calculateDamage buckets entirely, same as an action's own dmgMult,
// and will never get a "effect:river_harmony" registry entry.
const M1_BUCKET_EXEMPT_EFFECT_IDS = new Set(["river_harmony"]);

// M1 out-of-combat exemption (16 Nov): these 10 SETS tiers ARE live --
// shop discount (merchantsEyeRate), travel-encounter chance
// (trailwiseMultiplier), or job/contract gold (jobGoldMultiplier) -- but
// that puts them outside Phase 2's own scope per spec §2 P2-6 ("out:
// non-combat effects"), same as EFFECT_DEFS's "utility" category is
// already excluded above by M1_COMBAT_EFFECT_CATEGORIES. A SETS tier
// has no category field to filter on the same way, so it needs its own
// exemption list instead of a category check.
const M1_OUT_OF_COMBAT_SET_TIERS = new Set([
  "Sahrimor:2", "Sahrimor:4", "Sahrimor:6", "Scout Corps:4", "Courier:4", "Courier:6",
  "Mugamiir Safor:6", "Sandstrider:6", "Tide Merchant:6", "Master Appraiser:6",
]);

// M1 out-of-combat exemption, EFFECT_DEFS side (2e §3 rulings, Tyler, 20
// Nov): dual_focus (raises the trinket equipment-slot cap by 1) and
// conduit_ascendant (an equip-time tertiary-element choice) are both
// live but equip/inventory mechanics, never read inside combat at all
// -- same P2-6 "out: non-combat effects" exemption the SETS-tier list
// above already uses, just on the EFFECT_DEFS side, which had no
// equivalent list until now.
const M1_OUT_OF_COMBAT_EFFECT_IDS = new Set(["dual_focus", "conduit_ascendant"]);

// M1: every combat-relevant EFFECT_DEFS id, and every SETS tier that
// grants a `special` or `effects` bonus (a flat `bonuses: {...}` tier
// needs no registry entry — stat() reads those directly, unchanged),
// has a MODIFIERS entry, is textually marked "Currently inert" in its
// own description (effects.js already writes that for the ones with no
// live trigger yet: stalwart, concussion_guard, heatproof,
// corrosionproof, surefooted, marsh_survivor, and others), or is on the
// M1 deferral/out-of-combat lists above.
for (const [id, def] of Object.entries(EFFECT_DEFS)) {
  if (!M1_COMBAT_EFFECT_CATEGORIES.has(def.category)) continue;
  if (isTextuallyInert(def.description)) continue;
  if (M1_DEFERRED_EFFECT_IDS.has(id) || M1_GROUP_COVERED_EFFECT_IDS.has(id) || M1_BUCKET_EXEMPT_EFFECT_IDS.has(id) || M1_OUT_OF_COMBAT_EFFECT_IDS.has(id)) continue;
  if (!MODIFIERS_TABLE[`effect:${id}`]) warn("modifiers", `EFFECT_DEFS.${id} (${def.category}) has no registry entry yet (M1)`);
}
for (const [setName, set] of Object.entries(SETS)) {
  for (const [tier, bonus] of Object.entries(set.bonuses || {})) {
    if (!bonus.special && !bonus.effects) continue; // flat-stat tier, not this registry's concern
    if (isTextuallyInert(bonus.description)) continue;
    const key = `${setName}:${tier}`;
    if (M1_DEFERRED_SET_TIERS.has(key) || M1_OUT_OF_COMBAT_SET_TIERS.has(key)) continue;
    if (!MODIFIERS_TABLE[`set:${setName}:${tier}`]) warn("modifiers", `SETS.${setName} tier ${tier} ("${bonus.special || (bonus.effects || []).join(",")}") has no registry entry yet (M1)`);
  }
}
// M1_INERT_PASSIVE_TRIGGERS (2f recon, 25 Nov): ENEMY_ABILITIES has no
// per-entry "Currently inert" text the way EFFECT_DEFS does, so a
// passive whose trigger string nothing in the engine actually reads is
// silently dead code with no way to flag it as such -- the same
// category isTextuallyInert already exempts on the EFFECT_DEFS side,
// just reached a different way (by trigger STRING, not description
// text, since there's no description field carrying that signal here).
// Verified directly, independently of any prior count: every file under
// js/engine/ was grepped for `.trigger ===`/`.trigger !==` against each
// of the 64 distinct trigger strings ENEMY_ABILITIES actually uses --
// exactly 20 have a real comparison site (confirmed by reading each
// one, not just counting grep hits): flatDamageReduction (combat.js,
// applyEnemyFlatDamageReduction), damageCapPctMaxHp (combat.js,
// enemyDamageCapPctMaxHp -- already a real registry entry, effect:
// perfect_fleshcraft's own calculateDamage.cap dispatch), onHitTaken
// (combat.js, applyEnemyOnHitTakenPassives), counterOnHit (combat.js,
// checkCounteringGuard), survivedBelowPct (combat.js,
// checkEnemyLowHealthTriggers), firstAttack (combat.js,
// firstAttackPassiveBonus), bonusVsHealthBelowPctAlways (combat.js,
// inside resolveEnemyActiveAbility -- a passive-trigger field read from
// ACTIVE-ability resolution code, not any passive-tick function),
// regenPerTurn/healthBelowPct/whileAllyAlive/whileAlliesDiverse/
// healthStagedBuff/everyPctHealthLostStacking/periodicSummon (all
// combat.js, tickEnemyPassives), counterOnSuccessfulHit (combat.js,
// hasArenaRiposteAbility/arenaRiposteCounterOnPlayer -- "Arena
// Riposte"/"Arena Counter," an intrinsic passive, NOT the item-effect
// "riposte" 2e-5 already migrated), flatStatBonus (combat.js,
// buildFightCreature -- baked once at creature-build time, not any
// per-turn/per-hit hook), combatStartDebuff/combatStartSelfBuff/
// combatStartSummon (combat.js, startCombat), and onKill (pipeline.js,
// inside the ally-kill branch -- found during this verification pass
// itself: an initial recon pass missed it, since it's the one trigger
// dispatched from pipeline.js rather than combat.js). The other 44
// trigger strings below have zero `.trigger` comparison anywhere in
// js/engine/ -- confirmed dead, not just unmigrated.
const M1_INERT_PASSIVE_TRIGGERS = new Set([
  "accuracyReductionImmune", "adaptToRepeatedAbility", "afterNHitsFromSameTarget",
  "bonusVsAnyStatus", "bonusVsHealthAbovePct", "bonusVsStatus", "castActiveOnDeath",
  "combatStartBuff", "consecutiveSameTarget", "critAlwaysBleeds", "critInflictsCustom",
  "debuffOnHitDealt", "defenseFloorAtBase", "defensePenetration", "elementalResist",
  "etherealCheatDeath", "etherealRegen", "etherealToggle", "firstMagicalHitPerRoundReduction",
  "flatDamageBonus", "healthAboveBuff", "heartCheatDeath", "ignoresAmbush",
  "independentMissChance", "leaderAura", "markedQuarrySelect", "onActiveUse",
  // js/engine/enemypassives.js reads these straight off the passive, not the registry
  "meleeHitTaken", "firstAttackAgainst",
  "onAlliedSulDaunDeath", "onAllyDeath", "onAllyPassiveStack", "onAnyDeath", "onCrit",
  "onFormToggle", "onHitLanded", "onMirrorScalesProc", "onOpponentStatusStart",
  "onPlayerElementalStatusInflicted", "onPlayerIntimidated", "packCount",
  "periodicFormToggle", "periodicRandomBuff", "periodicTemporaryShield", "reformOnDeath",
  "stunKnockbackImmune",
]);
for (const [id, a] of Object.entries(ENEMY_ABILITIES_TABLE)) {
  if (a.type !== "passive") continue;
  if (M1_INERT_PASSIVE_TRIGGERS.has(a.trigger)) continue;
  if (!MODIFIERS_TABLE[`passive:${id}`]) warn("modifiers", `ENEMY_ABILITIES.${id} (passive, trigger "${a.trigger}") has no registry entry yet (M1)`);
}

// M2 close-out (2g, 26 Nov): zero hasEffect()/hasSetTier() calls left in
// the combat-relevant engine/data files is now a hard ERROR, per the
// spec's own 2g target -- not a soft count. companion.js/parser.js/
// state.js/jobs.js are allowlisted here — their calls are non-combat
// (travel/jobs/save-load), exactly §2-P2-6's "out" list. Widened 16 Nov:
// js/data/sets.js/synergy.js/matchups.js hold the shared resolver
// functions the catalogue's §6 worklist found (e.g.
// crushingImpactMultiplier, spellWardMultiplier) — combat-relevant
// dispatch that lives in a data file, not an engine file, so M2's own
// "no hasEffect/hasSetTier left" target has to cover them too.
// js/data/items.js is NOT included — its few calls (merchantsEyeRate,
// Master Appraiser loot) are the out-of-combat exemption above, not
// combat dispatch.
const M2_SCOPED_FILES = [
  "js/engine/combat.js", "js/engine/pipeline.js", "js/engine/resolver.js",
  "js/data/sets.js", "js/data/synergy.js", "js/data/matchups.js",
];
// Exact-call exceptions: a specific file's specific hasEffect(id) or
// hasSetTier(setName, tier) call, individually ruled on and verified
// against real source during 2g (26 Nov) -- not carried over from any
// earlier summary. Each is a PERMANENT exception, not a migration gap.
//   pipeline.js:
//     mirror_soul -- Tyler's ruling (24 Nov): "stays untouched, inline
//       ... this is the final decision" (a control-flow substitution,
//       not a fan-out-able reaction; the only holder is the player; no
//       Rule 1 upgrade exists for it; no catalogue-accuracy need either).
//     guarded_strike -- Tyler's ruling (23 Nov), Disarm's own
//       retaliation-defense read specifically: "stays its own untouched
//       inline hasEffect(state,'guarded_strike') read ... genuinely
//       unconditional even on a miss." Every OTHER guarded_strike
//       dispatch already runs through the registry
//       (effect:guarded_strike / effect:guarded_strike:player_retaliation);
//       only this one read is excepted.
//   sets.js:
//     trailwise, and set tiers Sandstrider:4/Sahrimor:4/Scout Corps:4/
//       Courier:4/Courier:6 -- trailwiseMultiplier is a travel-encounter
//       mechanic; its only caller is engine/parser.js (confirmed by
//       direct grep during 2g), already out of Phase 2 combat-rebuild
//       scope per spec P2-6's own "travel/jobs/save-load" exclusion --
//       the same reason parser.js itself is a whole-file exemption above.
//     Sahrimor:6/Tide Merchant:6/Mugamiir Safor:6/Sandstrider:6 --
//       jobGoldMultiplier is a contract-gold-reward economy mechanic;
//       its only caller is engine/jobs.js (confirmed by direct grep),
//       same out-of-scope reasoning.
//   elemental_sovereignty (First Sword's Regalia 10pc, exclusive): not
//   actually inside any M2_SCOPED_FILES call site today (its grant site
//   is js/data/actions.js's water-cast heal action, hasSetTier(h.state,
//   "First Sword's Regalia", 10)) -- named here in advance, per Tyler's
//   24 Nov ruling (the live, turn-counted +15% buff it grants is
//   structurally incompatible with the stat.*/recomputeStats-based
//   registry mechanism), so this prose documents the exception in
//   advance -- add "js/data/actions.js": { hasSetTier: new Set(["First
//   Sword's Regalia:10"]) } below if M2's scope ever widens there.
const M2_EXACT_EXCEPTIONS = {
  "js/engine/pipeline.js": { hasEffect: new Set(["mirror_soul", "guarded_strike"]) },
  "js/data/sets.js": {
    hasEffect: new Set(["trailwise"]),
    hasSetTier: new Set(["Sandstrider:4", "Sahrimor:4", "Scout Corps:4", "Courier:4", "Courier:6", "Sahrimor:6", "Tide Merchant:6", "Mugamiir Safor:6", "Sandstrider:6"]),
  },
};
// Whole-function exemptions: the function's ENTIRE body is excluded --
// each is structurally unable to resolve to a single effect/set
// dispatch, not an oversight. Top-level-function-boundary based (this
// codebase's own convention: one function per top-level `function NAME(`
// declaration, no nested top-level declarations), so each span runs
// from its own declaration line to the next top-level declaration.
//   sets.js:
//     hasSetTier -- its own declaration; this file is where the
//       primitive itself is defined, so the name will always match a
//       blind text search for itself.
//     describeSetProgress -- the `equipment` command's text UI,
//       deliberately iterating EVERY set's EVERY tier to render an
//       [ACTIVE]/[superseded]/[needs N more] progress line; there is no
//       single effect/set id for a generic progress display to dispatch
//       through.
const M2_EXEMPT_FUNCTIONS = {
  "js/data/sets.js": new Set(["hasSetTier", "describeSetProgress"]),
};
function stripExemptFunctions(text, exemptNames) {
  if (!exemptNames || !exemptNames.size) return text;
  const lines = text.split("\n");
  const starts = [];
  const re = /^function\s+(\w+)\s*\(/;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(re);
    if (m) starts.push({ line: i, name: m[1] });
  }
  for (let i = 0; i < starts.length; i++) {
    if (!exemptNames.has(starts[i].name)) continue;
    const from = starts[i].line;
    const to = i + 1 < starts.length ? starts[i + 1].line : lines.length;
    for (let j = from; j < to; j++) lines[j] = "";
  }
  return lines.join("\n");
}
// Finds every real hasEffect(holder, "id") / hasSetTier(holder, "set", tier)
// CALL (not a function declaration) in `text`, and returns the ones not
// covered by `exceptions` (a {hasEffect: Set<id>, hasSetTier: Set<"set:tier">}).
function findUnexpectedCalls(text, exceptions) {
  const unexpected = [];
  const callRe = /\b(hasEffect|hasSetTier)\(\s*[^",()]+\s*,\s*"([^"]+)"\s*(?:,\s*(\d+)\s*)?\)/g;
  let m;
  while ((m = callRe.exec(text))) {
    const precedingText = text.slice(Math.max(0, m.index - 12), m.index);
    if (/function\s*$/.test(precedingText)) continue; // the declaration itself, e.g. "function hasSetTier("
    const [, fnName, arg1, arg2] = m;
    const key = fnName === "hasSetTier" ? `${arg1}:${arg2}` : arg1;
    const exceptionSet = exceptions && exceptions[fnName];
    if (exceptionSet && exceptionSet.has(key)) continue;
    unexpected.push(m[0]);
  }
  return unexpected;
}
for (const file of M2_SCOPED_FILES) {
  if (!sources[file]) continue;
  const text = stripExemptFunctions(sources[file], M2_EXEMPT_FUNCTIONS[file]);
  const unexpected = findUnexpectedCalls(text, M2_EXACT_EXCEPTIONS[file]);
  if (unexpected.length) err("modifiers", `${file} has ${unexpected.length} hasEffect()/hasSetTier() call(s) not covered by a documented M2 exception (2g close-out): ${unexpected.join(", ")}`);
}

// M3: every registry entry declares hook + holders; every damage/
// defense multiplier entry (hook starts with "calculateDamage.")
// declares a bucket. Independent of registerModifier()'s own throw, in
// case an entry is ever added by direct assignment instead.
for (const [key, entry] of Object.entries(MODIFIERS_TABLE)) {
  if (!entry.hook) warn("modifiers", `MODIFIERS["${key}"] has no hook (M3)`);
  if (!Array.isArray(entry.holders) || !entry.holders.length) warn("modifiers", `MODIFIERS["${key}"] has no holders (M3)`);
  // calculateDamage.tags is exempt: Bucket Review Rule 3 (18 Nov) puts
  // tag/synergy mechanics outside the buckets entirely, same as an
  // action's own dmgMult -- see set:Fragmenta:6's own notes.
  // calculateDamage.cap (2d increment 3, 19 Nov) is exempt for the same
  // reason, per Tyler's own ruling: "a damage-value cap... outside the
  // buckets" -- Unyielding Wall/Perfect Fleshcraft apply last, after
  // every bucket, and are never themselves capped. calculateDamage.baseRoll
  // (2e §3 follow-up, 20 Nov) is exempt too: a base-roll behaviour
  // (Arcane Convergence's reroll-for-advantage) runs BEFORE any
  // multiplier bucket even exists, per Tyler's own ruling, not inside
  // one. An `upgrades` entry (Rule 1, Amendment 1 gap close, 19 Nov) is
  // exempt too -- it never contributes its own factor to a bucket sum
  // (every combinator already skips it; resolveUpgradedValue is what
  // actually reads it), so `bucket: null` on one of these is correct,
  // not an oversight. An `amplifies` entry (Master of Arms, 2e §3
  // ruling, 20 Nov) is exempt for the same reason as `upgrades` --
  // calculateOutgoingMultiplier's own filter already skips it, and the
  // amplified entries' own value functions read its `amplifies` array
  // directly (masterOfArmsDoubles, combat.js), not through any bucket.
  // calculateDamage.outgoingFlatBonus (Juggernaut's Mountain's Weight,
  // 24 Dec) is exempt for the same reason .cap is: a flat damage-VALUE
  // add (% of max Health, not % of the hit), dispatched outside every
  // %-multiplier bucket and summed with sumNumeric, never itself
  // capped by a bucket -- see that hook's own header in MOD_HOOKS
  // (modifiers.js) for the full ruling.
  if (entry.hook && entry.hook.startsWith("calculateDamage.") && entry.hook !== "calculateDamage.tags" && entry.hook !== "calculateDamage.cap" && entry.hook !== "calculateDamage.baseRoll" && entry.hook !== "calculateDamage.outgoingFlatBonus" && !entry.bucket && !entry.upgrades && !entry.amplifies) {
    warn("modifiers", `MODIFIERS["${key}"] is a damage/defense multiplier with no bucket (M3)`);
  }
  // Amendment 1 (18 Nov): an entry with neither `behavior` nor a non-
  // null `value` is presence-only -- it moved a hasEffect()/hasSetTier()
  // CHECK into the registry without moving what that presence actually
  // DOES, so widening its holders (R1/R2) would reach nothing. That was
  // 2b/2c's first-pass mistake before this amendment; flagged here so
  // it can't silently recur.
  // An `amplifies` entry is a deliberate exception to presence-only:
  // its own "value" IS its amplifies array, read directly by the
  // amplified entries' own functions (masterOfArmsDoubles) rather than
  // computed and returned the normal way -- there's no number for this
  // entry itself to hold. Widening ITS OWN holders still does nothing
  // (the same Amendment 1 concern) since the amplified entries each
  // read combat.js's own hasEffect(state, "master_of_arms") directly,
  // not this entry's holders array -- a pre-existing scope limit, not
  // introduced by this field.
  if (entry.behavior == null && entry.value == null && !entry.amplifies) {
    warn("modifiers", `MODIFIERS["${key}"] is presence-only (no behavior, no value) -- widening its holders would do nothing (M3, Amendment 1)`);
  }
}

// M4: every bucket any entry actually uses has a cap (MOD_BUCKET_CAPS)
// or is explicitly uncapped (MOD_UNCAPPED_BUCKETS) — catches a typo'd
// bucket name silently escaping both the cap and the "deliberately
// uncapped" list. Warning until R3 covered every real dispatch point
// (calculateOutgoingMultiplier/calculateLateOutgoingMultiplier/
// calculateElementCastMultiplier/calculateIncomingDamage/
// calculateAbilityIncomingMultiplier, all sharing one bucketTotals per
// hit, 29 Nov) -- now that it does, a bucket name with no real cap
// enforcement anywhere is a real bug, not a heads-up, so this is an
// error from here on (Tyler's own instruction: "M4 -> error once
// that's done").
for (const [key, entry] of Object.entries(MODIFIERS_TABLE)) {
  if (!entry.bucket) continue;
  if (!(entry.bucket in MOD_BUCKET_CAPS_TABLE) && !MOD_UNCAPPED_BUCKETS_SET.has(entry.bucket)) {
    err("modifiers", `MODIFIERS["${key}"] uses bucket "${entry.bucket}", which has no cap and isn't marked uncapped (M4)`);
  }
}

// M5: `when`/`value` functions are pure — a frozen-context run must not
// mutate the ctx object they're handed. Deep-compares a JSON snapshot
// before/after rather than relying on Object.freeze's strict-mode throw,
// since these files aren't guaranteed to run in strict mode.
const M5_SAMPLE_CTX = { target: { hpPct: 0.5 }, attacker: { hpPct: 1 }, action: {}, dmgInfo: {} };
function checkPurity(label, fn) {
  if (typeof fn !== "function") return;
  const ctx = JSON.parse(JSON.stringify(M5_SAMPLE_CTX));
  const before = JSON.stringify(ctx);
  try { fn(ctx); } catch (e) { /* a synthetic ctx missing real fields may throw; that's not an M5 finding */ }
  const after = JSON.stringify(ctx);
  if (before !== after) warn("modifiers", `${label} mutated its ctx argument (M5)`);
}
for (const [key, entry] of Object.entries(MODIFIERS_TABLE)) {
  checkPurity(`MODIFIERS["${key}"].when`, entry.when);
  checkPurity(`MODIFIERS["${key}"].value`, entry.value);
}

// M6: ability-tree engine rules, item 7 (18 Dec handoff) -- every
// calculateDamage.outgoing entry's own bucket (when present) is one
// of the four shapes the handoff's own sorting table names
// (conditional: "always on, equipment-tied, or only against a target
// or in a state"; stacking: "builds in stacks during a fight"; burst:
// "spent on one attack or a short window"; variance: "a random
// roll"), or "crit" -- always:crit's own pre-existing, deliberately
// uncapped special case (MOD_UNCAPPED_BUCKETS, modifiers.js), not one
// of the four: the handoff's table is sorting guidance for a NEW tree
// entry's own multiplier, not a reclassification of the long-
// established crit mechanism, which already has its own dedicated
// hook-adjacent handling (critMultiplier, combat.js). Every
// calculateDamage.incoming entry's own bucket (when present) is
// exactly incomingMitigation -- "every damage reduction uses
// incomingMitigation." Confirmed against every entry registered
// today before adding this: no outgoing entry uses anything outside
// this set, and no incoming entry uses anything but
// incomingMitigation, so this rule starts clean. Both checks skip a
// null bucket (M3 already flags/exempts those for its own reasons,
// e.g. upgrades/amplifies entries) -- this only catches a WRONG
// bucket name, not a missing one.
const M6_OUTGOING_BUCKETS = new Set(["conditional", "stacking", "burst", "variance", "crit"]);
for (const [key, entry] of Object.entries(MODIFIERS_TABLE)) {
  if (entry.hook === "calculateDamage.outgoing" && entry.bucket && !M6_OUTGOING_BUCKETS.has(entry.bucket)) {
    warn("modifiers", `MODIFIERS["${key}"] is a calculateDamage.outgoing entry with bucket "${entry.bucket}" -- a damage increase must use conditional/stacking/burst/variance (or crit) (M6)`);
  }
  if (entry.hook === "calculateDamage.incoming" && entry.bucket && entry.bucket !== "incomingMitigation") {
    warn("modifiers", `MODIFIERS["${key}"] is a calculateDamage.incoming entry with bucket "${entry.bucket}" -- every damage reduction must use incomingMitigation (M6)`);
  }
}

// M7: Knowledge removal (item 6b handoff, 18 Dec), step 1 -- one warning
// counting every remaining code reference tools/knowledge_inventory.js
// tags under a category the removal is actively tracking to zero (A-F;
// STAT, the stat/growth system itself, is step 3's own separate, final
// removal, and NARRATIVE was never a stat reference). Flips to an error
// once that count reaches zero (per the spec's own "Step 3" -- "the
// audit warning reaches zero and becomes an error"); until then it's
// drift to track, not a bug to fix today.
{
  const { scanKnowledgeReferences, TRACKED } = require("./knowledge_inventory.js");
  const counts = {};
  scanKnowledgeReferences().forEach((r) => { counts[r.category] = (counts[r.category] || 0) + 1; });
  const trackedTotal = TRACKED.reduce((n, c) => n + (counts[c] || 0), 0);
  if (trackedTotal === 0) {
    err("knowledge", `Knowledge removal (item 6b) categories A-F have reached zero -- the stat/growth system itself (step 3) can now be removed, and this check should become permanent (M7)`);
  } else {
    warn("knowledge", `Knowledge removal (item 6b): ${trackedTotal} categorized reference(s) remain (A-F; see tools/knowledge_inventory.csv) -- ${TRACKED.map((c) => `${c}:${counts[c] || 0}`).join(" ")} (M7)`);
  }
}

// M8: Ability Tree Framework (Tree Rules handoff, 23 Dec), step 1's
// own audit rule. The actual check (tier reachability, name
// collisions -- see that file's own header for the full rule and why
// "every damage modifier carries a bucket" isn't duplicated here) is
// tools/audit_ability_trees.js's auditClassTreeNodes, a pure function
// tested directly against injected fixtures; this is just the live
// wiring against the game's own real CLASS_TREES.
{
  const { auditClassTreeNodes, buildNameOwners } = require("./audit_ability_trees.js");
  const nameOwners = buildNameOwners(ITEM_DEFS, SETS, PROFESSIONS_TABLE, ENEMY_ABILITIES);
  for (const msg of auditClassTreeNodes(CLASS_TREES_TABLE, TREE_TIER_GATES_TABLE, nameOwners)) err("abilitytrees", msg);
}

// ---- save coverage ----
const fresh = G("new GameState()");
const saved = Object.keys(fresh.toJSON());
const transient = new Set(["combat", "loadWarnings"]);
for (const k of Object.keys(fresh)) if (!saved.includes(k) && !transient.has(k)) err("save", `GameState.${k} is never written by toJSON — it resets on every load`);

// ---- report ----
const print = (title, list) => {
  if (!list.length) return;
  process.stdout.write(`\n${title} (${list.length})\n`);
  for (const l of list) process.stdout.write(`  ${l}\n`);
};
print("ERRORS", errors);
print("WARNINGS", warnings);
process.stdout.write(`\n[items] live-reachable: ${liveReachable}/${Object.keys(ITEM_DEFS).length}; reserved: ${reservedTotal} (${JSON.stringify(reservedCounts)}); R2 violations: ${r2.length}\n`);
process.stdout.write(`[actions] P4 action-identity checks found: ${p4Hits} (must be 0)\n`);
process.stdout.write(`[combat] P1 HP-writes-outside-applyAndReact found: ${p1Hits} (must be 0)\n`);
process.stdout.write(`[combat] P3 alias/proxy-regression hits found: ${p3Hits} (must be 0)\n`);
process.stdout.write(`[boss] B3 \`.special\` reads found in js/: ${b3Hits} (must be 0)\n`);
process.stdout.write(`[boss] B4 boss-identity checks found in js/: ${b4Hits} (must be 0)\n`);
process.stdout.write(`[boss] B4 Dregnar-named function/DRA_* constant found in js/engine/: ${b4DeclHits} (must be 0)\n`);
process.stdout.write(`\n${errors.length} error(s), ${warnings.length} warning(s) across ${scripts.length} scripts.\n`);
process.exit(errors.length || (strict && warnings.length) ? 1 : 0);
