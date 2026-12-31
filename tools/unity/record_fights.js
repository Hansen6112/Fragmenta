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
 *   --sets, --companions, --companion-gear and --spells work the same way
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
const { COMPANION_PORTED_EFFECTS, companionInertEffects, PORTED_EFFECTS, PORTED_SET_BONUSES, PARTY_EFFECTS, SPELL_EFFECTS, SPELL_SET_BONUSES, setBonuses, firstUnportedTier, effectsPorted } = require("./ported_gear.js");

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
  prekabal_generic_synergy_140: [39, 51], legion_shield_wall: [2, 45], regrowth: [96], stonewarden_first_hit_75: [3, 55], riposte: [42, 116],
  hunters_instinct: [82, 291], whitewatch_riposte_75: [4, 47], momentum: [15, 252], armor_crack: [122], execution_protocol: [15, 41],
  weavers_insight: [23, 58], whitewatch_riposte_def: [56], soul_leech: [22, 50], bleed_exploitation: [13, 23, 39, 41], carapace_adaptation: [6, 30],
  hold_the_line: [9, 11, 35], guardian_spirit: [8, 18], hamstring: [2, 19, 20, 54], deep_cut: [88, 167], temporal_echo: [23, 45],
  heartwood_regrowth_10: [45], blood_debt: [9, 29], heartwood_vitality: [30], elderbark_survive_1hp: [19], elderbark_regrowth_10: [5],
  vanguard_momentum: [49, 57], executioner: [212], last_stand: [17, 34], contracthunter_executioner_40: [3, 12, 38], siegecorps_armorcrack_4: [16, 24],
  living_steel: [2, 13], perfect_balance: [51, 93], unsettling: [44], corrosionproof: [133], vaeloris_natures_grace: [55],
  masterappraiser_loot_120: [22, 34], vaeloris_forest_guardian: [25], vanguard_crushing_135: [38], thraekor_forgeborn: [25],
  ashforged_crushing_140: [24, 33], unbreakable: [38],
};
// The same from recordCompanions(1500, 3) and recordCompanionGear(100, 7).
const COMPANION_PICKS = {
  companion_riposte: [44, 65, 89], companions: [146, 268, 292, 589, 654, 703, 1216, 1333, 1334], companion_hunters_instinct: [20, 55],
  companion_heartwood_vitality: [34, 72], companion_guardian_spirit: [11, 87], companion_hold_the_line: [1, 9, 43, 44, 53, 59, 62, 74, 88, 91],
  companion_carapace_adaptation: [35, 81], companion_guarded_strike: [89], companion_vanguard_executioner_40: [56, 74],
  companion_drakehunter_executioner_40: [1], companion_temporal_echo: [29, 65], companion_brace: [45, 52], companion_tactical_memory: [24, 86],
  companion_contracthunter_executioner_40: [21, 44], companion_stonewarden_brace_5: [32, 82], companion_bleed_exploitation: [18, 81],
};
const COMPANION_SEED = 3;
const COMPANION_COUNT = 1500;
const COMPANION_GEAR_SEED = 7;
const COMPANION_GEAR_COUNT = 100;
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
  if (s.party.length) {
    const injuries = (list) => list.map((i) => `${i.id} ${i.severity}`);
    out.party = {
      downed: !!s.playerDowned, injuries: injuries(s.injuries), position: s.combat ? s.combat.player.position : null,
      disrupted: s.combat ? s.combat.enemies.map((e) => e.enemyAtkPenalty || 0) : null,
      companions: s.party.map((a) => ({
        id: a.defId, stance: a.stance, alive: a.alive, fading: a.fading, resolve: a.resolve, position: a.position || null,
        health: a.health, maxHealth: a.maxHealth, atk: a.atk, def: a.def, magic: a.magic, knowledge: a.knowledge,
        speed: a.speed, accuracy: a.accuracy, agility: a.agility, level: a.level,
        equipment: { ...a.equipment, trinkets: [...a.equipment.trinkets] }, injuries: injuries(a.injuries),
        statuses: Object.entries(a.statuses || {}).map(([id, st]) => ({ id, turnsLeft: st.turnsLeft, stacks: st.stacks })),
      })),
    };
  }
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
      ...(s.primaryElement || s.combat.player.spellCastCounter ? { casting: {
        casts: s.combat.player.spellCastCounter || 0, cooldowns: { ...s.combat.cooldowns },
        defense: s.combat.player.defBuffAmount, defenseTurns: s.combat.player.defBuffTurns,
        agility: s.combat.player.playerBuffs.agi ? s.combat.player.playerBuffs.agi.amount : 0, aimed: s.combat.player.patientAimPrimed,
      } } : {}),
      playerStatuses: Object.entries(s.combat.player.playerStatuses).map(([id, st]) => ({ id, turnsLeft: st.turnsLeft, stacks: st.stacks })),
    };
  }
  return out;
}

function createCharacter(c) {
  const s = new (G("GameState"))();
  s.applyCreation(c.race, c.origin, c.class, c.pointBuy);
  if (c.level > 1) { s.level = c.level; s.recomputeStats(false); }
  if (c.element) s.primaryElement = s.activeElement = c.element; // as in beginCharacter in js/main.js
  s.xp = c.xp;
  s.hour = c.hour;
  s.inventory.push(...(c.items || []));
  for (const id of c.companions || []) s.recruitAlly(id);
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
    const lines = command.startsWith("encounter ") ? G("startCombat")(s, command.slice(10))
      // The game's parser doesn't know this word, so it always refuses it.
      : command === "rime" && s.combat && !s.playerDowned ? G("useElementAbility")(s, "frost") : await G("handleInput")(command, s);
    steps.push({ command, lines: [...lines], draws, state: snapshot(s) });
  }
  return { name, seed, character, steps };
}

// One fight with a fixed plan: attack, or flee from the given turn on.
// `script` holds the first few commands when they are something else.
const oneFight = ({ enemy = SOLITARY, script = [], equip = [], listEnemies, fleeFrom }) => (s, turn) => {
  if (turn < equip.length) return `equip ${equip[turn].toLowerCase()}`;
  turn -= equip.length;
  if (turn === 0) return `encounter ${enemy}`;
  if (!s.combat || s.health <= 0) return null;
  if (script[turn - 1]) return script[turn - 1];
  if (listEnemies && turn % 2 === 0) return turn > 24 ? null : "target";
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
  // Lists the enemies after each attack, to show one that is bleeding and hamstrung.
  { name: "bleeding-and-hamstrung", seed: 2, enemy: "vampire_lesser", equip: ["thorngrip gloves", "a swamp-forged bone billhook"], listEnemies: true, fleeFrom: null, character: { race: "human", origin: "human_legionary", class: "apothecary", pointBuy: { health: 350, atk: -60, agility: 22 }, level: 19, xp: 0, hour: 8, items: ["thorngrip gloves", "a swamp-forged bone billhook"] } },
  // With so little Health the venom rounds down to nothing, and prints nothing.
  { name: "venom-too-weak", seed: 4, enemy: "cave_scorpion", fleeFrom: null, character: { race: "human", origin: "human_legionary", class: "warrior", pointBuy: { health: -12, def: 40, atk: -10 }, level: 1, xp: 0, hour: 8 } },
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
  for (const bonus of [...PORTED_SET_BONUSES.filter((b) => b !== "stonewarden_brace_5"), ...PORTED_EFFECTS.slice(PORTED_EFFECTS.indexOf("hamstring"))]) {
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

// Fights beside one or both companions, with everything that changes for them:
// stances, formation, falling, going down, waking each other, and several
// fights in a row so that injuries add up.
async function recordCompanions(count, masterSeed) {
  const below = planner(masterSeed), out = [], bows = Object.entries(G("ITEM_DEFS")).filter(([, d]) => d.weaponCategory === "bow" && effectsPorted(d)).map(([n]) => n);
  const riposte = Object.entries(G("ITEM_DEFS")).filter(([, d]) => (d.effects || []).includes("riposte") && effectsPorted(d) && !d.set).map(([n]) => n);
  for (let i = 0; i < count; i++) {
    const companions = [["kessa"], ["hadrian"], ["kessa", "hadrian"], ["hadrian", "kessa"]][below(4)];
    const items = [];
    const oftenDown = !below(12); // Falling again and again until it is fatal.
    if (oftenDown) items.push(...Array.from({ length: 12 }, () => "smelling salts"));
    else if (!below(3)) items.push(...Array.from({ length: 1 + below(3) }, () => "smelling salts"));
    if (!below(4)) items.push(bows[below(bows.length)]);
    else if (!below(4)) items.push(riposte[below(riposte.length)]);
    const level = below(4) ? 1 + below(25) : 25; // Hadrian learns his last ability at 25.
    const character = {
      race: "human", origin: "human_legionary", class: CLASS_IDS[below(3)], level, xp: below(3) ? 0 : level * 100 - 5, hour: below(24), items, companions,
      pointBuy: { health: oftenDown ? -12 : [-12, 0, 40, 250][below(4)], atk: [-20, 0, 0, 12][below(4)], agility: oftenDown ? 0 : [0, 0, 25][below(3)], speed: [0, 0, 8][below(3)] },
    };
    const toEquip = items.filter((n) => n !== "smelling salts").map((n) => n.toLowerCase());
    const stance = () => `stance ${companions[below(companions.length)]} ${["aggressive", "defensive", "support"][below(3)]}`;
    let fights = oftenDown ? 12 : 1 + below(5), setup = below(4);
    out.push(await record(`companions-${i}`, below(4294967296), character, (s, turn) => {
      if (toEquip.length) return `equip ${toEquip.shift()}`;
      if ((s.health <= 0 && !s.playerDowned) || turn > 90) return null;
      if (setup > 0) { setup--; return below(2) ? stance() : `formation ${["me", ...companions][below(1 + companions.length)]} ${["f1", "f2", "f3", "b1", "b2", "b3"][below(6)]}`; }
      if (!s.combat) { setup = below(3) ? 0 : 1; return fights-- > 0 ? `encounter ${below(8) ? GROUPED[below(GROUPED.length)] : SOLITARY}` : null; }
      if (!below(12)) return stance();
      return below(8) ? "attack" : below(3) ? "flee" : pickTarget(s, below);
    }));
  }
  return out;
}

// The same with gear on the companions: `count` recordings for each effect and
// set bonus that does something for a companion.
const COMPANION_SET_BONUSES = {
  legion_shield_wall: null, hold_the_line: null, heartwood_vitality: null, carapace_adaptation: null, bleed_exploitation: null, stonewarden_brace_5: "brace",
  vanguard_executioner_40: "executioner", contracthunter_executioner_40: "executioner", drakehunter_executioner_40: "executioner",
};
async function recordCompanionGear(count, masterSeed) {
  const below = planner(masterSeed), out = [], pick = (list) => list[below(list.length)];
  const allowed = new Set([...COMPANION_PORTED_EFFECTS, ...companionInertEffects(Object.keys(G("EFFECT_DEFS")))]);
  const quest = [...Object.values(G("HADRIAN_ASCENSION_MAP")), "The Roll of the Ferratum", "Astra Sa'Lahru's Broken Crest"];
  const items = Object.entries(G("ITEM_DEFS")).filter(([name, d]) => G("EQUIP_SLOTS").includes(d.slot) && !quest.includes(name)
    && (d.effects || []).every((e) => allowed.has(e)));
  const exclusive = (name) => { const { set } = G("ITEM_DEFS")[name]; return set && G("SETS")[set] && G("SETS")[set].exclusive ? set : null; };
  const deepCut = items.filter(([, d]) => (d.effects || []).includes("deep_cut") && effectsPorted(d) && !d.set);
  for (const focus of [...COMPANION_PORTED_EFFECTS, ...Object.keys(COMPANION_SET_BONUSES)]) {
    const found = Object.entries(G("SETS")).flatMap(([name, set]) => Object.entries(set.bonuses).filter(([, b]) => setBonuses(b).includes(focus)).map(([tier]) => ({ name, tier: Number(tier) })))[0];
    const pool = items.filter(([, d]) => (found ? d.set === found.name : (d.effects || []).includes(focus)));
    for (let i = 0; i < count; i++) {
      const companions = pick([["kessa"], ["hadrian"], ["kessa", "hadrian"], ["hadrian", "kessa"]]);
      const gifts = [], given = new Set();
      for (const id of companions) {
        const gear = new Set();
        const base = items.filter(([, d]) => (d.effects || []).includes(COMPANION_SET_BONUSES[focus]) && (focus !== "vanguard_executioner_40" || d.set === "Vanguard"));
        if (base.length) gear.add(pick(base)[0]);
        const wanted = gear.size + (found ? found.tier + 1 + below(3) : 1);
        for (let tries = 0; gear.size < wanted && tries < 200; tries++) gear.add(pick(pool)[0]);
        if (!below(2)) for (let extra = below(5); extra > 0; extra--) gear.add(pick(items)[0]);
        const sets = new Set(); // One piece of a Divine Regalia is fine, two aren't ported.
        for (const name of gear) if (exclusive(name)) { if (sets.has(exclusive(name))) gear.delete(name); sets.add(exclusive(name)); }
        for (const name of gear) if (!given.has(name) && !name.includes(" to ")) { given.add(name); gifts.push([name, id]); }
      }
      const character = {
        race: "human", origin: "human_legionary", class: CLASS_IDS[below(3)], level: 3 + below(21), xp: 0, hour: 8, items: gifts.map(([name]) => name), companions,
        pointBuy: { health: [0, 100, 300][below(3)], atk: focus === "vanguard_executioner_40" ? -60 : [-60, -20, 0][below(3)], agility: below(25), speed: [0, 8][below(2)] },
      };
      const commands = gifts.map(([name, id]) => `give ${name.toLowerCase()} to ${id}`);
      if (focus === "bleed_exploitation") { const [name] = pick(deepCut); character.items.push(name); commands.push(`equip ${name.toLowerCase()}`); }
      for (const id of companions) commands.push(`stance ${id} ${pick(focus.includes("brace") ? ["defensive", "support", "aggressive"] : ["aggressive", "aggressive", "defensive", "support"])}`);
      let fights = 1 + below(4);
      out.push(await record(`companion_${focus}-${i}`, below(4294967296), character, (s, turn) => {
        if (commands.length) return commands.shift();
        if ((s.health <= 0 && !s.playerDowned) || turn > 70) return null;
        if (!s.combat) return fights-- > 0 ? `encounter ${below(8) ? pick(GROUPED) : SOLITARY}` : null;
        return below(10) ? "attack" : below(3) ? pickTarget(s, below) : "flee";
      }));
    }
  }
  return out;
}

// Fights with elements: `count` for each element, and for each effect and set
// bonus that matters to them. Also for what the player's gear does beside a
// companion.
async function recordSpells(count, masterSeed) {
  const below = planner(masterSeed), out = [], pick = (list) => list[below(list.length)];
  const ELEMENTS = Object.keys(G("ELEMENTS")), verb = (id) => G("ELEMENT_ABILITIES")[id].name.toLowerCase();
  const items = Object.entries(G("ITEM_DEFS")).filter(([, d]) => G("EQUIP_SLOTS").includes(d.slot) && effectsPorted(d));
  const having = (effects) => items.filter(([, d]) => (d.effects || []).some((e) => effects.includes(e)));
  // Bonuses that make an effect stronger need an item with that effect as well.
  const wornWith = { ease: "conduit_ease", mastery: "conduit_ease", surging: "surging_conduit", focus: "elemental_focus", brace: "brace" };
  for (const focus of [...ELEMENTS, ...SPELL_EFFECTS, ...SPELL_SET_BONUSES, ...PARTY_EFFECTS, "healed_while_down"]) {
    const found = Object.entries(G("SETS")).flatMap(([name, set]) => Object.entries(set.bonuses).filter(([, b]) => setBonuses(b).includes(focus)).map(([tier]) => ({ name, tier: Number(tier) })))[0];
    const stoneskin = /brace|patient_aim|disciplined/.test(focus), mixed = /trailblazer|world_walker|siegecorps/.test(focus);
    const together = PARTY_EFFECTS.includes(focus) || focus === "healed_while_down";
    for (let i = 0; i < count; i++) {
      const element = ELEMENTS.includes(focus) ? focus : stoneskin && below(6) ? "earth" : focus === "leviathan_water_heal_75" ? "water"
        : focus === "fragmenta_tag_override" && below(3) ? pick(["fire", "frost"]) : pick(ELEMENTS);
      const mage = !mixed || !below(3), gear = [];
      const add = (pool) => { const [name] = pick(pool); if (!gear.includes(name)) gear.push(name); };
      if (focus === "siegecorps_brace_atk") gear.push("Feather of the First Wind");
      if (SPELL_EFFECTS.includes(focus) || PARTY_EFFECTS.includes(focus)) add(having([focus]));
      if (focus === "healed_while_down") {
        if (below(3)) add(having([pick(["blood_debt", "living_forge"])]));
        else for (let tries = 0; gear.length < 7 && tries < 200; tries++) add(items.filter(([, d]) => d.set === "Heartwood"));
      }
      if (found) {
        const word = Object.keys(wornWith).find((w) => focus.includes(w));
        if (word) add(having([wornWith[word]]));
        const wanted = gear.length + found.tier + 1 + below(2);
        for (let tries = 0; gear.length < wanted && tries < 200; tries++) add(items.filter(([, d]) => d.set === found.name));
      }
      if (!below(2)) for (let extra = below(5); extra > 0; extra--) add(below(2) ? having([...PORTED_EFFECTS, ...SPELL_EFFECTS]) : items);
      const level = below(3) ? 1 + below(24) : 1 + below(6);
      const character = {
        race: "human", origin: "human_legionary", class: mage ? pick(["mage", "bruise"]) : pick(CLASS_IDS), ...(mage ? { element } : {}),
        level, xp: below(3) ? 0 : level * 100 - 5, hour: below(24), items: gear, ...(below(5) && !together ? {} : { companions: [pick(["kessa", "hadrian"])] }),
        pointBuy: { health: focus === "healed_while_down" ? -12 : [0, 40, 150, 350][below(4)], magic: [-12, 0, 0, 25][below(4)], knowledge: below(5) ? 10 : -5 + below(8), accuracy: below(12), agility: below(12), speed: below(8) },
      };
      const toEquip = gear.map((n) => n.toLowerCase());
      let fights = 1 + below(4), begun = false;
      out.push(await record(`${focus}-${i}`, below(4294967296), character, (s, turn) => {
        while (toEquip.length) { const name = toEquip.shift(); if (canEquip(s, name)) return `equip ${name}`; }
        if (!begun) { begun = true; if (!below(12) && element !== "frost") return verb(element); }
        if ((s.health <= 0 && !s.playerDowned) || turn > 60) return null;
        if (!s.combat) return fights-- > 0 ? `encounter ${below(8) ? pick(GROUPED) : SOLITARY}` : null;
        if (!below(15)) return verb(pick(ELEMENTS));
        if (below(5) < 3) return (s.combat.cooldowns[element] || 0) > 0 && below(6) ? "attack" : verb(element);
        return below(6) ? "attack" : below(3) ? pickTarget(s, below) : "flee";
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
  if (["--bulk", "--effects", "--sets", "--companions", "--companion-gear", "--spells"].some(arg)) {
    if (!arg("--out")) throw new Error("--bulk, --effects, --sets, --companions, --companion-gear and --spells need --out <file>");
    const seed = Number(arg("--seed") || BULK_SEED);
    const list = arg("--spells") ? await recordSpells(Number(arg("--spells")), seed) : arg("--companion-gear") ? await recordCompanionGear(Number(arg("--companion-gear")), seed) : arg("--companions") ? await recordCompanions(Number(arg("--companions")), seed) : arg("--sets") ? await recordSetBonuses(Number(arg("--sets")), seed) : arg("--bulk") ? await recordBulk(Number(arg("--bulk")), seed) : await recordEffects(Number(arg("--effects")), seed);
    fs.writeFileSync(arg("--out"), jsonl(list));
    console.log(`wrote ${list.length} transcripts to ${arg("--out")}`);
    return;
  }
  const files = {};
  for (const n of NAMED) files[`${n.name}.json`] = JSON.stringify(await record(n.name, n.seed, n.character, oneFight(n)), null, 1) + "\n";
  files["bulk.jsonl"] = jsonl(await recordBulk(BULK_COUNT, BULK_SEED));
  const picked = (list, picks) => jsonl(list.filter((r) => {
    const [effect, i] = r.name.split("-");
    return (picks[effect] || []).includes(Number(i));
  }));
  files["gear-effects.jsonl"] = picked([...await recordEffects(EFFECT_COUNT, EFFECT_SEED), ...await recordSetBonuses(SET_COUNT, SET_SEED)], EFFECT_PICKS);
  files["companions.jsonl"] = picked([...await recordCompanions(COMPANION_COUNT, COMPANION_SEED), ...await recordCompanionGear(COMPANION_GEAR_COUNT, COMPANION_GEAR_SEED)], COMPANION_PICKS);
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
