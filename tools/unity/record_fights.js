#!/usr/bin/env node
/*
 * FRAGMENTA -- records fights from the real JavaScript game, for the C#
 * engine to replay and match exactly (engine-cs/README.md).
 *
 *   node tools/unity/record_fights.js           write engine-cs/transcripts/
 *   node tools/unity/record_fights.js --check   exit 1 if those are out of date
 *   node tools/unity/record_fights.js --bulk 10000 --seed 5 --out /tmp/f.jsonl
 *                                               extra random fights, not committed
 *   node tools/unity/record_fights.js --effects 500 --seed 5 --out /tmp/f.jsonl
 *                                               the same for item effects, 500 for each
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
const { PORTED_EFFECTS, PORTED_SET_BONUSES, setBonuses, firstUnportedTier, effectsPorted } = require("./ported_gear.js");

const DIR = path.join(__dirname, "..", "..", "engine-cs", "transcripts");
const SOLITARY = "gloomhawk";
const GROUPED = ["stoneback_beetle", "mirrorfish", "cave_scorpion", "ridgeback_boar", "veilwing", "vampire_turned", "vampire_lesser", "street_bandit", "hired_blade"];
const CLASS_IDS = ["warrior", "scout", "apothecary"];
const BULK_COUNT = 250;
// Chosen from recordEffects(300, 31) and recordSetBonuses(60, 41) because each one fails if its effect is
// wrong in C#. If a change to the game stops them doing that, choose others.
const EFFECT_SEED = 31;
const EFFECT_COUNT = 300;
const SET_SEED = 41;
const SET_COUNT = 60;
const EFFECT_PICKS = {
  guarded_strike: [22], opening_reach: [129], crushing_impact: [172], executioner: [73], armor_crack: [121], deep_cut: [128], regrowth: [284],
  hunters_instinct: [66], momentum: [233], perfect_balance: [38], corrosionproof: [296], riposte: [34, 51], vaeloris_natures_grace: [20],
  vaeloris_forest_guardian: [8], thraekor_forgeborn: [19], legion_shield_wall: [2], hold_the_line: [14, 38], vanguard_crushing_135: [9],
  vanguard_executioner_40: [33], siegecorps_armorcrack_4: [2], contracthunter_executioner_40: [40], vanguard_momentum: [12, 13, 43],
  masterappraiser_loot_120: [45], ashforged_crushing_140: [11], stonewarden_first_hit_75: [7], heartwood_regrowth_10: [0], heartwood_vitality: [10],
  whitewatch_riposte_75: [53], whitewatch_riposte_def: [24], drakehunter_executioner_40: [29], carapace_adaptation: [41], elderbark_regrowth_10: [32],
  elderbark_survive_1hp: [53], bonecaller_deepcut_35: [50], bleed_exploitation: [5], prekabal_generic_synergy_140: [27], hamstring: [16, 31, 36],
  last_stand: [35], blood_debt: [3], unbreakable: [7], execution_protocol: [39], living_steel: [9], temporal_echo: [1], guardian_spirit: [39],
  soul_leech: [34],
};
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
    equipment: { ...s.equipment, trinkets: [...s.equipment.trinkets] },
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
          statuses: JSON.parse(JSON.stringify(e.statuses)),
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
  s.inventory.push(...(c.items || []));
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
const oneFight = ({ enemy = SOLITARY, script = [], equip = [], fleeFrom }) => (s, turn) => {
  if (turn < equip.length) return `equip ${equip[turn].toLowerCase()}`;
  turn -= equip.length;
  if (turn === 0) return `encounter ${enemy}`;
  if (!s.combat || s.health <= 0) return null;
  if (script[turn - 1]) return script[turn - 1];
  return fleeFrom != null && turn >= fleeFrom ? "flee" : "attack";
};

// Random choices for a plan, separate from the game's own random numbers.
function planner(seed) {
  let x = seed >>> 0;
  return (n) => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return Math.floor((x / 4294967296) * n); };
}

// Whether the C# engine supports what "equip <name>" would put on.
function canEquip(s, name) {
  const found = s.inventory.find((i) => i.toLowerCase().includes(name));
  const item = found && G("getItemDef")(found);
  if (!item) return true;
  if (!effectsPorted(item)) return false;
  const stop = item.set ? firstUnportedTier(G("SETS")[item.set]) : null;
  return stop == null || G("setPieceCount")(s, item.set) + 1 < stop;
}

const GEAR = ["a white ash saber", "an iron-rim buckler", "marrow grips", "a woven vine pendant", "a legion veteran's band"];
const NAMED = [
  { name: "warrior-wins", seed: 6, fleeFrom: null, character: { race: "human", origin: "human_legionary", class: "warrior", pointBuy: { atk: 4, health: 6, accuracy: 4, def: 1 }, level: 1, xp: 97, hour: 8 } },
  { name: "scout-flees", seed: 4, fleeFrom: 3, character: { race: "elf", origin: "elf_thornwatch", class: "scout", pointBuy: {}, level: 2, xp: 0, hour: 17 } },
  { name: "apothecary-falls", seed: 4, fleeFrom: null, character: { race: "dwarf", origin: "dwarf_emigrant", class: "apothecary", pointBuy: {}, level: 3, xp: 0, hour: 8 } },
  { name: "warrior-beats-outlaws", seed: 53, enemy: "hired_blade", script: ["target", "target bandit"], fleeFrom: null, character: { race: "human", origin: "human_legionary", class: "warrior", pointBuy: { atk: 6, health: 40, accuracy: 6, def: 3 }, level: 7, xp: 0, hour: 20 } },
  { name: "scout-fights-five", seed: 14, enemy: "vampire_turned", script: ["target lesser"], fleeFrom: null, character: { race: "elf", origin: "elf_thornwatch", class: "scout", pointBuy: { atk: 20, health: 200, accuracy: 10 }, level: 14, xp: 0, hour: 1 } },
  { name: "warrior-in-gear", seed: 1, enemy: "street_bandit", equip: GEAR, fleeFrom: null, character: { race: "human", origin: "human_legionary", class: "warrior", pointBuy: { accuracy: 4 }, level: 9, xp: 0, hour: 8, items: GEAR } },
  { name: "archer-ignores-cover", seed: 14, enemy: "vampire_turned", script: ["target lesser"], equip: ["a hunting bow"], fleeFrom: null, character: { race: "elf", origin: "elf_thornwatch", class: "scout", pointBuy: { atk: 20, health: 200, accuracy: 10 }, level: 14, xp: 0, hour: 1, items: ["a hunting bow"] } },
];

// Up to one item a slot, sometimes more, of a tier near the character's level.
// Half are items with an effect that matters in these fights.
const pickItems = (level, below) => {
  const all = Object.entries(G("ITEM_DEFS")).filter(([, d]) => G("EQUIP_SLOTS").includes(d.slot) && effectsPorted(d) && d.tier <= 2 + level / 4);
  const strong = all.filter(([, d]) => (d.effects || []).some((e) => PORTED_EFFECTS.includes(e)));
  return Array.from({ length: 2 + below(10) }, () => { const pool = below(2) ? strong : all; return pool[below(pool.length)][0]; });
};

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
  const below = planner(masterSeed);
  const out = [];
  for (let i = 0; i < count; i++) {
    const geared = below(3) > 0;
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
    if (geared) character.items = pickItems(level, below);
    let toEquip = [...(character.items || [])];
    const maxFights = 1 + below(3), fleePercent = [0, 0, 10, 50][below(4)], targetPercent = [0, 15, 30][below(3)];
    let fights = 0;
    out.push(await record(`bulk-${i}`, below(4294967296), character, (s) => {
      if (s.health <= 0) return null;
      if (!s.combat) {
        while (toEquip.length) {
          const name = toEquip.shift().toLowerCase();
          if (canEquip(s, name)) return `equip ${name}`;
        }
        if (geared && !below(4)) {
          const worn = Object.values(s.equipment).flat().filter(Boolean);
          if (worn.length && !below(2)) return `unequip ${worn[below(worn.length)].toLowerCase()}`;
          const spare = s.inventory[below(s.inventory.length)];
          if (spare && canEquip(s, spare.toLowerCase())) return `equip ${spare.toLowerCase()}`;
        }
      }
      if (!s.combat) return fights++ < maxFights ? `encounter ${below(5) ? GROUPED[below(GROUPED.length)] : SOLITARY}` : null;
      if (below(100) < targetPercent) return pickTarget(s, below);
      return below(100) < fleePercent ? "flee" : "attack";
    }));
  }
  return out;
}

// Fights made to show each ported item effect: `count` for each one, by
// characters with one item that has it. They have extra Health and either too
// little Attack or a lot, so that effects which need a tough enemy, a wounded
// one, a long fight or an enemy behind cover all come up.
async function recordEffects(count, masterSeed) {
  const below = planner(masterSeed), out = [];
  for (const effect of PORTED_EFFECTS.slice(0, PORTED_EFFECTS.indexOf("hamstring"))) {
    const items = Object.entries(G("ITEM_DEFS")).filter(([, d]) => (d.effects || []).includes(effect) && effectsPorted(d)).map(([name]) => name);
    for (let i = 0; i < count; i++) {
      const item = items[below(items.length)];
      const character = {
        race: "human", origin: "human_legionary", class: CLASS_IDS[below(3)], level: 8 + below(12), xp: 0, hour: 8, items: [item],
        pointBuy: { health: 200 + below(200), atk: below(2) ? -20 : below(15), agility: below(10), def: below(2) ? below(12) : 0 },
      };
      // Riposte needs an enemy to miss, sometimes one behind another.
      if (effect === "riposte") { character.pointBuy.agility = 25; character.pointBuy.atk = below(15); character.level = 12 + below(12); }
      const enemy = effect === "riposte" ? ["vampire_turned", "vampire_lesser"][below(2)] : ["stoneback_beetle", "vampire_turned", "vampire_lesser", "hired_blade"][below(4)];
      out.push(await record(`${effect}-${i}`, below(4294967296), character, (s, turn) => {
        if (turn === 0) return `equip ${item.toLowerCase()}`;
        if (turn === 1) return `encounter ${enemy}`;
        if (!s.combat || s.health <= 0 || turn > 25) return null;
        return below(5) ? "attack" : pickTarget(s, below);
      }));
    }
  }
  return out;
}

// The same for set bonuses and for effects that need more than a long fight
// with one enemy: fatal hits, kills, or a second fight. For a set bonus the
// character wears enough random pieces, and sometimes other gear as well.
// The effect that a bonus makes stronger, or that shows it off.
const WORN_WITH = {
  norrvael_silent_hunter: "opening_reach", vanguard_crushing_135: "crushing_impact", thraekor_forgeborn: "crushing_impact", ashforged_crushing_140: "crushing_impact",
  vanguard_executioner_40: "executioner", contracthunter_executioner_40: "executioner", drakehunter_executioner_40: "executioner",
  hamstring: "deep_cut",
};
async function recordSetBonuses(count, masterSeed) {
  const below = planner(masterSeed), out = [], items = Object.entries(G("ITEM_DEFS")).filter(([, d]) => G("EQUIP_SLOTS").includes(d.slot) && effectsPorted(d));
  for (const bonus of [...PORTED_SET_BONUSES, ...PORTED_EFFECTS.slice(PORTED_EFFECTS.indexOf("hamstring"))]) {
    const found = Object.entries(G("SETS")).flatMap(([name, set]) => Object.entries(set.bonuses).filter(([, b]) => setBonuses(b).includes(bonus)).map(([tier]) => ({ name, tier: Number(tier) })))[0];
    const pool = items.filter(([, d]) => (found ? d.set === found.name : d.effects && d.effects.includes(bonus)));
    for (let i = 0; i < count; i++) {
      const gear = [], full = {};
      const wear = ([name, d]) => {
        const hands = d.slot === "offhand" && full.twoHanded;
        if (gear.includes(name) || hands || (full[d.slot] || 0) >= G("EQUIP_SLOT_CAPACITY")[d.slot]) return;
        if (d.slot === "mainhand" && G("TWO_HANDED_WEAPON_CATEGORIES").includes(d.weaponCategory)) { if (full.offhand) return; full.twoHanded = true; }
        full[d.slot] = (full[d.slot] || 0) + 1;
        gear.push(name);
      };
      const base = items.filter(([, d]) => (d.effects || []).includes(WORN_WITH[bonus]));
      if (base.length) wear(base[below(base.length)]);
      const wanted = gear.length + (found ? found.tier + below(3) : 1);
      for (let tries = 0; gear.length < wanted && tries < 300; tries++) wear(pool[below(pool.length)]);
      if (!below(2)) for (let extra = below(4); extra > 0; extra--) wear(items[below(items.length)]);
      const character = {
        race: "human", origin: "human_legionary", class: CLASS_IDS[below(3)], level: 5 + below(18), xp: 0, hour: 8, items: gear,
        pointBuy: { health: [0, 40, 150, 350][below(4)], atk: bonus === "masterappraiser_loot_120" ? 60 : [-60, -20, 0, 15][below(4)], agility: below(25), def: below(2) ? -30 + below(45) : 0 },
      };
      const toEquip = gear.map((n) => n.toLowerCase());
      let fights = 1 + below(bonus === "masterappraiser_loot_120" ? 12 : 3);
      out.push(await record(`${bonus}-${i}`, below(4294967296), character, (s, turn) => {
        while (toEquip.length) { const name = toEquip.shift(); if (canEquip(s, name)) return `equip ${name}`; }
        if (s.health <= 0 || turn > 60) return null;
        if (!s.combat) return fights-- > 0 ? `encounter ${below(6) ? GROUPED[below(GROUPED.length)] : SOLITARY}` : null;
        return below(8) ? "attack" : below(4) ? pickTarget(s, below) : "flee";
      }));
    }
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
  if (arg("--bulk") || arg("--effects") || arg("--sets")) {
    if (!arg("--out")) throw new Error("--bulk, --effects and --sets need --out <file>");
    const seed = Number(arg("--seed") || BULK_SEED);
    const list = arg("--sets") ? await recordSetBonuses(Number(arg("--sets")), seed) : arg("--bulk") ? await recordBulk(Number(arg("--bulk")), seed) : await recordEffects(Number(arg("--effects")), seed);
    fs.writeFileSync(arg("--out"), jsonl(list));
    console.log(`wrote ${list.length} transcripts to ${arg("--out")}`);
    return;
  }
  const files = {};
  for (const n of NAMED) files[`${n.name}.json`] = JSON.stringify(await record(n.name, n.seed, n.character, oneFight(n)), null, 1) + "\n";
  files["bulk.jsonl"] = jsonl(await recordBulk(BULK_COUNT, BULK_SEED));
  files["gear-effects.jsonl"] = jsonl([...await recordEffects(EFFECT_COUNT, EFFECT_SEED), ...await recordSetBonuses(SET_COUNT, SET_SEED)].filter((r) => {
    const [effect, i] = r.name.split("-");
    return (EFFECT_PICKS[effect] || []).includes(Number(i));
  }));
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
