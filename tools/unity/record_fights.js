#!/usr/bin/env node
/*
 * FRAGMENTA -- records fights from the real JavaScript game, for the C#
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
const SOLITARY = "gloomhawk";
const GROUPED = ["stoneback_beetle", "mirrorfish", "cave_scorpion", "ridgeback_boar", "veilwing", "vampire_turned", "vampire_lesser", "street_bandit", "hired_blade"];
const CLASS_IDS = ["warrior", "scout", "apothecary"];
const BULK_COUNT = 250;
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
    out.combat = {
      target: s.combat.activeIndex,
      enemies: s.combat.enemies.map((e) => {
        const c = e.creatureObj;
        return {
          id: e.creatureId, level: c.level, alive: e.alive, position: e.position, hp: e.hp, maxHp: e.maxHp,
          atk: c.atk, def: c.def, magic: c.magic || 0, spd: c.spd, acc: c.acc, agi: c.agi,
          rewardMult: c.rewardMult == null ? 1 : c.rewardMult, cooldowns: { ...e.abilityCooldowns },
        };
      }),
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
// `script` holds the first few commands when they are something else.
const oneFight = ({ enemy = SOLITARY, script = [], fleeFrom }) => (s, turn) => {
  if (turn === 0) return `encounter ${enemy}`;
  if (!s.combat || s.health <= 0) return null;
  if (script[turn - 1]) return script[turn - 1];
  return fleeFrom != null && turn >= fleeFrom ? "flee" : "attack";
};

const NAMED = [
  { name: "warrior-wins", seed: 6, fleeFrom: null, character: { race: "human", origin: "human_legionary", class: "warrior", pointBuy: { atk: 4, health: 6, accuracy: 4, def: 1 }, level: 1, xp: 97, hour: 8 } },
  { name: "scout-flees", seed: 4, fleeFrom: 3, character: { race: "elf", origin: "elf_thornwatch", class: "scout", pointBuy: {}, level: 2, xp: 0, hour: 17 } },
  { name: "apothecary-falls", seed: 4, fleeFrom: null, character: { race: "dwarf", origin: "dwarf_emigrant", class: "apothecary", pointBuy: {}, level: 3, xp: 0, hour: 8 } },
  { name: "warrior-beats-outlaws", seed: 14, enemy: "hired_blade", script: ["target", "target bandit"], fleeFrom: null, character: { race: "human", origin: "human_legionary", class: "warrior", pointBuy: { atk: 6, health: 40, accuracy: 6, def: 3 }, level: 7, xp: 0, hour: 20 } },
  { name: "scout-fights-five", seed: 14, enemy: "vampire_turned", script: ["target lesser"], fleeFrom: null, character: { race: "elf", origin: "elf_thornwatch", class: "scout", pointBuy: { atk: 20, health: 200, accuracy: 10 }, level: 14, xp: 0, hour: 1 } },
];

const pickTarget = (s, below) => {
  if (!below(6)) return "target";
  if (!below(8)) return "target dragon";
  const { enemies } = s.combat, words = enemies[below(enemies.length)].name.toLowerCase().split(" ");
  return `target ${words[words.length - 1]}`;
};

// Varied characters, each in up to three fights in a row without healing,
// sometimes fleeing or changing target. A quarter are far stronger than a real
// character, so that long fights against big groups are covered as well. Its own generator, so the plan for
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
    if (!below(4)) { pointBuy.health = 50 + below(300); pointBuy.atk = 5 + below(20); pointBuy.accuracy = 5 + below(10); }
    const character = {
      race, origin: origins[below(origins.length)], class: CLASS_IDS[below(3)], pointBuy, level,
      xp: below(3) ? 0 : level * 100 - 1 - below(5), hour: below(24),
    };
    const maxFights = 1 + below(3), fleePercent = [0, 0, 10, 50][below(4)], targetPercent = [0, 15, 30][below(3)];
    let fights = 0;
    out.push(await record(`bulk-${i}`, below(4294967296), character, (s) => {
      if (s.health <= 0) return null;
      if (!s.combat) return fights++ < maxFights ? `encounter ${below(5) ? GROUPED[below(GROUPED.length)] : SOLITARY}` : null;
      if (below(100) < targetPercent) return pickTarget(s, below);
      return below(100) < fleePercent ? "flee" : "attack";
    }));
  }
  return out;
}

// Every creature's stats at every level. The player's level only changes a
// solitary creature, so only that one is checked against all of them.
function enemyStatTable() {
  const rows = [];
  for (const id of [SOLITARY, ...GROUPED]) {
    for (let level = 1; level <= 30; level++) {
      for (let playerLevel = id === SOLITARY ? 1 : 25; playerLevel <= 25; playerLevel++) {
        const c = G("buildFightCreature")(G("BESTIARY")[id], level, "normal", id, [], playerLevel);
        rows.push([id, level, playerLevel, c.level, c.hp, c.atk, c.def, c.magic || 0, c.acc, c.agi, c.spd, c.rewardMult == null ? 1 : c.rewardMult]);
      }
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
  for (const n of NAMED) files[`${n.name}.json`] = JSON.stringify(await record(n.name, n.seed, n.character, oneFight(n)), null, 1) + "\n";
  files["bulk.jsonl"] = jsonl(await recordBulk(BULK_COUNT, BULK_SEED));
  files["enemy-stats.jsonl"] = jsonl(enemyStatTable());
  let stale = 0;
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(DIR, name);
    if (!process.argv.includes("--check")) { fs.writeFileSync(file, text); console.log(`wrote ${name} (${text.length} bytes)`); continue; }
    if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== text) { stale++; console.log(`OUT OF DATE: ${name}`); }
  }
  if (stale) { console.log("The JavaScript fight has changed: run node tools/unity/record_fights.js, then update the C# engine to match"); process.exitCode = 1; }
  else if (process.argv.includes("--check")) console.log("transcripts are up to date");
})();
