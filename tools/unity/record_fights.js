#!/usr/bin/env node
/*
 * FRAGMENTA -- records basic fights from the real JavaScript game, for the C#
 * engine to replay and match exactly (engine-cs/README.md).
 *
 *   node tools/unity/record_fights.js           write engine-cs/transcripts/
 *   node tools/unity/record_fights.js --check   exit 1 if those are out of date
 *   node tools/unity/record_fights.js --bulk 10000 --seed 5 --out /tmp/f.jsonl
 *                                               extra random fights, not committed
 *
 * A transcript is a character, a seed, and a list of steps. After each command
 * it keeps the printed lines, how many random numbers the fight has used so
 * far, and the state. The random count catches a C# roll that is missing or
 * extra even when the text happens to agree.
 *
 * Nothing in js/ is changed: the seeded random numbers replace Math.random
 * inside the sandbox only. Unlike the sims, the ambush roll is left on.
 */
const fs = require("fs");
const path = require("path");
const { buildSandbox } = require("../sim/sim_common.js");

const DIR = path.join(__dirname, "..", "..", "engine-cs", "transcripts");
const ENEMY = "gloomhawk";
const CLASS_IDS = ["warrior", "scout", "apothecary"];
const BULK_COUNT = 150;
const BULK_SEED = 20261230;

const sb = buildSandbox(true);
const { G } = sb;
G("setForcedAmbushState")(null);

let draws = 0;
// Same generator as tools/tests/seed_rng.js and engine-cs Rng.cs.
function seedGame(seed) {
  draws = 0;
  sb.seedRandom(seed);
  const next = G("Math").random;
  G("Math").random = () => { draws++; return next(); };
}

function snapshot(s) {
  const out = {
    level: s.level, xp: s.xp, skillPoints: s.skillPoints, abilityPoints: s.abilityPoints, gold: s.gold, inventory: [...s.inventory],
    health: s.health, maxHealth: s.maxHealth, atk: s.atk, def: s.def, magic: s.magic, knowledge: s.knowledge,
    speed: s.speed, accuracy: s.accuracy, agility: s.agility,
    day: s.day, hour: s.hour, minute: s.minute,
    combat: null,
  };
  if (s.combat) {
    const e = s.combat.enemies[0], c = e.creatureObj;
    out.combat = {
      enemy: {
        id: e.creatureId, level: c.level, hp: e.hp, maxHp: e.maxHp, atk: c.atk, def: c.def, magic: c.magic, spd: c.spd, acc: c.acc, agi: c.agi,
        rewardMult: c.rewardMult == null ? 1 : c.rewardMult, cooldowns: { ...e.abilityCooldowns },
      },
      playerStatuses: Object.entries(s.combat.player.playerStatuses).map(([id, st]) => ({ id, turnsLeft: st.turnsLeft, stacks: st.stacks })),
    };
  }
  return out;
}

function createCharacter(c) {
  const s = new (G("GameState"))();
  s.applyCreation(c.race, c.origin, c.class, c.pointBuy);
  if (c.level > 1) { s.level = c.level; s.recomputeStats(false); }
  s.xp = c.xp;
  s.hour = c.hour;
  return s;
}

// `choose(state, turn)` returns the next command, or null to stop.
async function record(name, seed, character, choose) {
  const s = createCharacter(character);
  seedGame(seed);
  const steps = [];
  for (let turn = 0; ; turn++) {
    const command = choose(s, turn);
    if (!command) break;
    const lines = command.startsWith("encounter ") ? G("startCombat")(s, command.slice(10)) : await G("handleInput")(command, s);
    steps.push({ command, lines: [...lines], draws, state: snapshot(s) });
  }
  return { name, seed, character, steps };
}

// One fight with a fixed plan: attack, or flee from the given turn on.
const oneFight = (fleeFrom) => (s, turn) => {
  if (turn === 0) return `encounter ${ENEMY}`;
  if (!s.combat || s.health <= 0) return null;
  return fleeFrom != null && turn >= fleeFrom ? "flee" : "attack";
};

const NAMED = [
  { name: "warrior-wins", seed: 6, fleeFrom: null, character: { race: "human", origin: "human_legionary", class: "warrior", pointBuy: { atk: 4, health: 6, accuracy: 4, def: 1 }, level: 1, xp: 97, hour: 8 } },
  { name: "scout-flees", seed: 4, fleeFrom: 3, character: { race: "elf", origin: "elf_thornwatch", class: "scout", pointBuy: {}, level: 2, xp: 0, hour: 17 } },
  { name: "apothecary-falls", seed: 4, fleeFrom: null, character: { race: "dwarf", origin: "dwarf_emigrant", class: "apothecary", pointBuy: {}, level: 3, xp: 0, hour: 8 } },
];

// Varied characters, each fighting (and sometimes fleeing) up to three
// Gloomhawks in a row without healing. Its own generator, so the plan for
// fight N never depends on how the game used its random numbers.
async function recordBulk(count, masterSeed) {
  const RACES = Object.keys(G("RACES")), ORIGINS = G("ORIGINS");
  let x = masterSeed >>> 0;
  const below = (n) => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return Math.floor((x / 4294967296) * n); };
  const out = [];
  for (let i = 0; i < count; i++) {
    const race = RACES[below(RACES.length)];
    const origins = Object.keys(ORIGINS).filter((k) => ORIGINS[k].raceKey === race);
    const level = below(3) ? 1 + below(5) : 1 + below(25);
    const pointBuy = {};
    for (const stat of ["atk", "def", "accuracy", "agility", "speed"]) if (below(2)) pointBuy[stat] = 1 + below(3);
    const character = {
      race, origin: origins[below(origins.length)], class: CLASS_IDS[below(3)], pointBuy, level,
      xp: below(3) ? 0 : level * 100 - 1 - below(5), hour: below(24),
    };
    const maxFights = 1 + below(3), fleePercent = [0, 0, 15, 60][below(4)];
    let fights = 0;
    out.push(await record(`bulk-${i}`, below(4294967296), character, (s) => {
      if (s.health <= 0) return null;
      if (!s.combat) return fights++ < maxFights ? `encounter ${ENEMY}` : null;
      return below(100) < fleePercent ? "flee" : "attack";
    }));
  }
  return out;
}

// The calculator's result for every enemy level against every player level.
function enemyStatTable() {
  const rows = [];
  for (let level = 1; level <= 30; level++) {
    for (let playerLevel = 1; playerLevel <= 25; playerLevel++) {
      const c = G("buildFightCreature")(G("BESTIARY")[ENEMY], level, "normal", ENEMY, [], playerLevel);
      rows.push([level, playerLevel, c.hp, c.atk, c.def, c.magic, c.acc, c.agi, c.spd, c.rewardMult == null ? 1 : c.rewardMult]);
    }
  }
  return rows;
}

const jsonl = (list) => list.map((x) => JSON.stringify(x)).join("\n") + "\n";

(async () => {
  const arg = (name) => { const i = process.argv.indexOf(name); return i < 0 ? null : process.argv[i + 1]; };
  if (arg("--bulk")) {
    if (!arg("--out")) throw new Error("--bulk needs --out <file>");
    fs.writeFileSync(arg("--out"), jsonl(await recordBulk(Number(arg("--bulk")), Number(arg("--seed") || BULK_SEED))));
    console.log(`wrote ${arg("--bulk")} transcripts to ${arg("--out")}`);
    return;
  }
  const files = {};
  for (const n of NAMED) files[`${n.name}.json`] = JSON.stringify(await record(n.name, n.seed, n.character, oneFight(n.fleeFrom)), null, 1) + "\n";
  files["bulk.jsonl"] = jsonl(await recordBulk(BULK_COUNT, BULK_SEED));
  files["gloomhawk-stats.jsonl"] = jsonl(enemyStatTable());
  let stale = 0;
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(DIR, name);
    if (!process.argv.includes("--check")) { fs.writeFileSync(file, text); console.log(`wrote ${name} (${text.length} bytes)`); continue; }
    if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== text) { stale++; console.log(`OUT OF DATE: ${name}`); }
  }
  if (stale) { console.log("The JavaScript fight has changed: run node tools/unity/record_fights.js, then update the C# engine to match"); process.exitCode = 1; }
  else if (process.argv.includes("--check")) console.log("transcripts are up to date");
})();
