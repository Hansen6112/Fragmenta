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
 *   --sets, --companions, --companion-gear, --spells, --regalia and --trees work the same way
 *   --trees 40 --class scout                    for a class other than the Warrior (or apothecary, mage or bruise)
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
const { COMPANION_PORTED_EFFECTS, companionInertEffects, companionFirstUnportedTier, PORTED_EFFECTS, PORTED_SET_BONUSES, PARTY_EFFECTS, SPELL_EFFECTS, SPELL_SET_BONUSES, TREE_EFFECTS, TREE_SET_BONUSES, setBonuses, firstUnportedTier, isOrdinary, effectsPorted, REGALIA_EFFECTS, REGALIA_SET_BONUSES } = require("./ported_gear.js");

const DIR = path.join(__dirname, "..", "..", "engine-cs", "transcripts");
const SOLITARY = "gloomhawk";
const GROUPED = ["stoneback_beetle", "mirrorfish", "cave_scorpion", "ridgeback_boar", "veilwing", "vampire_turned", "vampire_lesser", "street_bandit", "hired_blade"];
const CLASS_IDS = ["warrior", "scout", "apothecary"];
const BULK_COUNT = 250;
// Each of these fights fails if some rule is wrong in C#. They were chosen from
// thousands made with the options above: to add one, append its line from the
// --out file. Refreshing them plays the same commands again. Some of the
// Scout's came from plans changed for a rare combination, like an execution
// during Master of Shadows.
const CHOSEN = ["gear-effects.jsonl", "companions.jsonl", "spells.jsonl", "trees.jsonl", "scout-trees.jsonl", "apothecary-trees.jsonl", "mage-trees.jsonl", "bruise-trees.jsonl", "summons.jsonl", "regalia.jsonl"];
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

// What the Divine Regalia keep track of. Only for fights about them, so that older ones stay the same.
const AVATARS = ["Passing", "Fate", "War", "Knowledge", "Devotion", "Chaos", "Endurance", "Freedom", "Creation", "Renewal", "Time"];
function regaliaOf(s) {
  const out = {
    lasting: [s.flags.victorsMomentumStacks || 0, s.flags.passingWhisperStacks || 0, s.soulLedgerCount, !!s.flags.pendingSoulLedgerChoice, s.soulLedgerHealthBonus, s.soulLedgerMagicBonus, s.soulLedgerDefBonus],
    species: [...(s.archiveEternalSeen || [])],
  };
  if (!s.combat) return out;
  // With Blessing of Creation everything lasts 1.25 turns, which is as good as 2.
  const p = s.combat.player, turns = (left) => Math.ceil(Math.max(0, left || 0)), guard = (p.modifierState || {})["effect:timeless_guard"];
  return {
    ...out, round: p.actionCounter, shield: p.tempHealth || 0, cooldowns: { ...s.combat.cooldowns },
    buffs: [p.atkBuffAmount, turns(p.atkBuffTurns), p.magicBuffAmount, turns(p.magicBuffTurns), p.defBuffAmount, turns(p.defBuffTurns), p.knowledgeBuffAmount],
    avatars: AVATARS.map((a) => turns(p[`avatarOf${a}Turns`])),
    stacks: [
      p.livingCurrentStacks, p.compassionsGraceDefStacks, p.everyChoiceAtkStacks, p.endlessStudyMagicBonus, p.perfectMemoryMagicBonus, p.battleTemperedAtkStacks, p.unwaveringDevotionStacks, p.workRefinesAtkStacks,
      p.worthyChallengeStacks, p.temperedSteelStacks, p.momentumUnboundStacks, p.blessingOfFortuneCritStacks, p.endlessCurrentStacks, p.wallsEndureDefStacks, p.reinforcedDefStacks, p.orderedMindDefStacks,
      p.avatarOfCreationAtkStacks, p.avatarOfCreationMagicStacks, p.avatarOfEnduranceAtkBonus,
    ],
    chaos: [p.avatarOfChaosAtkBonus, p.avatarOfChaosDefBonus, p.avatarOfChaosMagicBonus, p.avatarOfChaosKnowledgeBonus],
    winds: [p.windsOfChangeAtk, p.windsOfChangeDef, p.windsOfChangeMagic, p.windsOfChangeKnowledge].findIndex((x) => x > 0),
    counters: [p.calmWatersDefBonus, turns(p.calmWatersTurns), p.unbrokenLineHitCount, turns(p.damageReductionTurns), (guard && guard.cooldown) || 0, p.unyieldingWallCooldown, turns(p.regen && p.regen.turnsLeft)],
    pending: [p.threadsOfConsequencePending, p.unlikelyOutcomeGuaranteedCrit, s.combat.enemyActedFirstThisRound],
  };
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
  if (Object.keys(s.learnedNodes).length) {
    out.trees = { learned: Object.entries(s.learnedNodes).map(([id, rank]) => `${id} ${rank}`) };
    if (s.primaryElement) out.trees.elements = [s.primaryElement, s.secondaryElement || null, !!s.flags.pendingTwinAttunementChoice, s.activeElement];
    if (s.combat) {
      const p = s.combat.player, buffs = (bag) => Object.entries(bag || {}).map(([id, b]) => [id, b.amount ?? b.healPctPerTurn ?? b.pctBonus ?? b.barrierPctPerTurn ?? 0, b.turns === null ? 0 : b.turns, b.damageType, b.statusId].filter((x) => x != null).join(" "));
      Object.assign(out.trees, {
        cooldowns: { ...s.combat.cooldowns }, advance: p.pressingAdvanceStacks || 0, blocks: p.punishingBlockStacks || 0, rage: p.rage, shield: p.tempHealth || 0,
        turns: [p.tauntTurnsLeft || 0, p.singleTauntTurnsLeft || 0, p.unendingOnslaughtTurnsLeft || 0, p.karMhalChosenTurnsLeft || 0, p.frenzyTurnsLeft || 0, p.bracedForImpactTurns || 0, p.ironMountainTurns || 0, p.titansStrideTurns || 0],
        nextAttack: p.pendingNextAttackBuff ? p.pendingNextAttackBuff.pct : null, buffs: buffs(p.playerBuffs), companionBuffs: s.party.map((a) => buffs(a.buffs)),
      });
      if (s.class === "scout") {
        out.trees.scout = {
          concealed: p.concealed, marked: p.huntersMarkTargetIndex, turns: [p.untouchableTurnsLeft, p.masterOfShadowsTurnsLeft, p.runThemDownTurns],
          hurt: p.tookDamageThisRound, draw: p.patientDrawStacks, strikeBonus: p.pendingCoordinatedStrikeBonusDmg, packBonus: p.packInstinctBonusPct,
          secondKnife: !!p.pendingTwiceTheKnifeFollowup, apexUses: p.apexPredatorUsedThisFight,
          staggers: !!p.pendingConcealedStagger, struckFromHiding: !!p.wasConcealedThisAttack,
        };
      }
      if (s.class === "mage") {
        out.trees.mage = {
          turns: [p.handOfTheKabalTurnsLeft || 0, p.evasionTurns || 0], avatar: p.elementalAvatarTurnsLeft || 0, counterspell: !!p.counterspellArmed, last: p.lastElementUsed || null,
          warded: [p, ...s.party].map((x) => !!x.tempHealthPlacedByMage), shields: s.party.map((a) => a.tempHealth || 0), eroded: s.combat.enemies.map((e) => e.enemyDefPenalty || 0), constructsReturnIn: (p.constructResummonTimers || []).map((t) => t.roundsLeft),
        };
      }
      if (s.class === "bruise") {
        out.trees.bruise = {
          strain: p.wildcastingStrain || 0, exhausted: !!p.mustSkipNextAction, turns: [p.unboundTurnsLeft, p.goneInTheMistTurnsLeft, p.rendTheVeilTurns || 0], concealed: !!p.concealed, position: p.position,
          oldTricksUsed: p.oldTricksUsed || 0, slipped: p.pendingSlipAccDebuffPts, partingShot: p.pendingPartingShotCritPct || 0, corpses: (s.combat.corpses || []).filter((c) => !c.used).length, grounded: s.combat.enemies.map((e) => !!e.groundingRiftMarked),
          remembered: (p.lastElementalAbilitiesUsed || []).map((e) => `${e.name} ${e.damageDealt} ${e.elementKey}`),
        };
      }
      if (s.class === "apothecary") {
        out.trees.apothecary = {
          volatility: p.deepfireVolatilityStacks, unbound: p.pendingGethakUnboundBonusPct, purge: p.pendingPurgeBonusPct || 0,
          shields: s.party.map((a) => a.tempHealth || 0), freeActionsUsed: Object.keys(p.freeActionsUsed || {}),
        };
      }
    }
  }
  if (s.recordsRegalia) out.regalia = regaliaOf(s);
  if (s.party.length) {
    const injuries = (list) => list.map((i) => `${i.id} ${i.severity}`);
    out.party = {
      downed: !!s.playerDowned, injuries: injuries(s.injuries), position: s.combat ? s.combat.player.position : null,
      disrupted: s.combat ? s.combat.enemies.map((e) => e.enemyAtkPenalty || 0) : null,
      companions: s.party.map((a) => (a.summon ? {
        summon: a.summonKind, name: a.name, alive: a.alive, position: a.position, health: a.health, maxHealth: a.maxHealth, atk: a.atk, def: a.def, accuracy: a.accuracy, agility: a.agility, staysFor: a.expiresInRounds,
        statuses: Object.entries(a.statuses || {}).map(([id, st]) => ({ id, turnsLeft: st.turnsLeft, stacks: st.stacks })),
      } : {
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
        defense: s.combat.player.defBuffAmount, defenseTurns: Math.ceil(s.combat.player.defBuffTurns),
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
  if (c.abilityPoints) s.abilityPoints = c.abilityPoints;
  if (c.gold) s.gold = c.gold;
  if (c.souls != null) { s.soulLedgerCount = c.souls; s.recordsRegalia = true; }
  return s;
}

// Nothing in these fights attacks with fire or is weak to most elements, so some
// fights pretend it: { attackType: "fire", weakTo: "water" } for every creature.
// The same goes for what they resist, and for abilities with their own kind of damage.
function pretending({ attackType, weakTo, resists, abilityType }) {
  const before = Object.values(G("BESTIARY")).map((c) => [c, c.attackType, c.dmgTags]);
  for (const [c] of before) { c.attackType = attackType || c.attackType; if (weakTo) c.dmgTags = { ...c.dmgTags, [weakTo]: "weak" }; if (resists) c.dmgTags = { ...c.dmgTags, [resists]: "resist" }; }
  const abilities = abilityType ? Object.values(G("ENEMY_ABILITIES")).map((a) => [a, a.damageType]) : [];
  for (const [a] of abilities) a.damageType = abilityType;
  return () => { for (const [c, type, tags] of before) { c.attackType = type; if (tags) c.dmgTags = tags; else delete c.dmgTags; } for (const [a, type] of abilities) a.damageType = type; };
}

// `choose(state, turn)` returns the next command, or null to stop.
async function record(name, seed, character, choose) {
  const s = createCharacter(character), stopPretending = character.pretend && pretending(character.pretend);
  seedGame(seed);
  const steps = [];
  for (let turn = 0; ; turn++) {
    const command = choose(s, turn);
    if (!command) break;
    let lines;
    try {
      lines = command.startsWith("encounter ") ? G("startCombat")(s, command.slice(10))
        : command.startsWith("discover ") ? (G("discoverTree")(s, command.slice(9)), [])
        : command.startsWith("hurt ") ? (s.health = Number(command.slice(5)), [])
        : command.startsWith("souls ") ? (s.soulLedgerCount = Number(command.slice(6)), [])
        : command.startsWith("moment ") ? (G("setAdvancedStoryFlag")(s, command.slice(7)), [])
        : await G("handleInput")(command, s);
    } catch (error) {
      // The game stops when healing counts for these after a fight, so the recording ends before that.
      const healed = s.recordsRegalia && /at Object\.(livingCurrent|compassionsGrace|endlessCurrent)OnHeal/.test(error.stack);
      // It also stops when an ability that isn't an attack ends the fight.
      if (!healed && !(/reading 'corpses'/.test(error.message) && /at useTreeUtilityAbility/.test(error.stack))) throw error;
      break;
    }
    steps.push({ command, lines: [...lines], draws, state: snapshot(s) });
  }
  if (stopPretending) stopPretending();
  return { name, seed, character, steps };
}

// The same characters, seeds and commands as some saved fights. If a change to
// the game makes a fight start or end at another point, it stops there.
async function playAgain(saved) {
  const out = [];
  for (const line of saved.trim().split("\n")) {
    const { name, seed, character, steps } = JSON.parse(line);
    out.push(await record(name, seed, character, (s, turn) => {
      const before = turn > 0 && steps[turn - 1].state;
      if (before && (!before.combat !== !s.combat || (before.health > 0) !== (s.health > 0))) return null;
      return turn < steps.length ? steps[turn].command : null;
    }));
  }
  return out;
}

// One fight with a fixed plan: attack, or flee from the given turn on.
// `script` holds the first few commands when they are something else, and
// `ability` is used whenever it is ready.
const oneFight = ({ enemy = SOLITARY, script = [], equip = [], ability, listEnemies, fleeFrom }) => (s, turn) => {
  if (turn < equip.length) return `equip ${equip[turn].toLowerCase()}`;
  turn -= equip.length;
  if (turn === 0) return `encounter ${enemy}`;
  if (!s.combat || s.health <= 0) return null;
  if (script[turn - 1]) return script[turn - 1];
  if (ability && !s.combat.cooldowns[s.primaryElement]) return ability;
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
  // Lists the enemies after each attack, to show one that is bleeding and
  // hamstrung, and starts bleeding again.
  { name: "bleeding-and-hamstrung", seed: 96, enemy: "vampire_lesser", equip: ["thorngrip gloves", "a swamp-forged bone billhook"], listEnemies: true, fleeFrom: null, character: { race: "human", origin: "human_legionary", class: "apothecary", pointBuy: { health: 350, atk: -60, agility: 22 }, level: 19, xp: 0, hour: 8, items: ["thorngrip gloves", "a swamp-forged bone billhook"] } },
  { name: "mage-burns-outlaws", seed: 3, enemy: "street_bandit", ability: "ignite", fleeFrom: null, character: { race: "elf", origin: "elf_thornwatch", class: "mage", element: "fire", pointBuy: { health: 60, knowledge: 10 }, level: 8, xp: 0, hour: 8 } },
  { name: "bruise-freezes-boar", seed: 5, enemy: "ridgeback_boar", ability: "rime", listEnemies: true, fleeFrom: null, character: { race: "human", origin: "human_legionary", class: "bruise", element: "frost", pointBuy: { health: 60, knowledge: 10 }, level: 6, xp: 0, hour: 8 } },
  // With so little Health the venom rounds down to nothing, and prints nothing.
  { name: "venom-too-weak", seed: 4, enemy: "cave_scorpion", fleeFrom: null, character: { race: "human", origin: "human_legionary", class: "warrior", pointBuy: { health: -12, def: 40, atk: -10 }, level: 1, xp: 0, hour: 8 } },
];

// Up to one item a slot, sometimes more, of a tier near the character's level.
// Half are items with an effect that matters in these fights.
const pickItems = (level, below) => {
  const all = Object.entries(G("ITEM_DEFS")).filter(([, d]) => G("EQUIP_SLOTS").includes(d.slot) && isOrdinary(d) && d.tier <= 2 + level / 4);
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
    const items = Object.entries(G("ITEM_DEFS")).filter(([, d]) => (d.effects || []).includes(effect) && isOrdinary(d)).map(([name]) => name);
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
  const below = planner(masterSeed), out = [], items = Object.entries(G("ITEM_DEFS")).filter(([, d]) => G("EQUIP_SLOTS").includes(d.slot) && isOrdinary(d));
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
  const below = planner(masterSeed), out = [], bows = Object.entries(G("ITEM_DEFS")).filter(([, d]) => d.weaponCategory === "bow" && isOrdinary(d)).map(([n]) => n);
  const riposte = Object.entries(G("ITEM_DEFS")).filter(([, d]) => (d.effects || []).includes("riposte") && isOrdinary(d) && !d.set).map(([n]) => n);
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
  legion_shield_wall: null, hold_the_line: null, heartwood_vitality: null, carapace_adaptation: null, bleed_exploitation: null, stonewarden_brace_5: "brace", siegecorps_brace_atk: "brace", legion_disciplined_formation: null,
  vanguard_executioner_40: "executioner", contracthunter_executioner_40: "executioner", drakehunter_executioner_40: "executioner",
};
async function recordCompanionGear(count, masterSeed) {
  const below = planner(masterSeed), out = [], pick = (list) => list[below(list.length)];
  const allowed = new Set([...COMPANION_PORTED_EFFECTS, ...companionInertEffects(Object.keys(G("EFFECT_DEFS")))]);
  const quest = [...Object.values(G("HADRIAN_ASCENSION_MAP")), "The Roll of the Ferratum", "Astra Sa'Lahru's Broken Crest"];
  const items = Object.entries(G("ITEM_DEFS")).filter(([name, d]) => G("EQUIP_SLOTS").includes(d.slot) && !quest.includes(name)
    && (d.effects || []).every((e) => allowed.has(e)));
  const exclusive = (name) => { const { set } = G("ITEM_DEFS")[name]; return set && G("SETS")[set] && companionFirstUnportedTier(G("SETS")[set]) ? set : null; };
  const deepCut = items.filter(([, d]) => (d.effects || []).includes("deep_cut") && isOrdinary(d) && !d.set);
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
      for (const id of companions) commands.push(`stance ${id} ${pick(focus.includes("brace") || focus.includes("formation") ? ["defensive", "support", "aggressive"] : ["aggressive", "aggressive", "defensive", "support"])}`);
      let fights = 1 + below(4);
      out.push(await record(`companion_${focus}-${i}`, below(4294967296), character, (s, turn) => {
        if (commands.length) return commands.shift();
        if ((s.health <= 0 && !s.playerDowned) || turn > 70) return null;
        if (!s.combat) return fights-- > 0 ? `encounter ${below(8) ? pick(GROUPED) : SOLITARY}` : null;
        if (["siegecorps_brace_atk", "legion_disciplined_formation"].includes(focus) && !below(4)) return `stance ${pick(companions)} ${pick(["defensive", "support", "aggressive", "aggressive"])}`;
        return below(10) ? "attack" : below(3) ? pickTarget(s, below) : "flee";
      }));
    }
  }
  return out;
}

// Some of these need so much to happen at once that it takes this many times more fights.
const RARE = { conditional_limit: 10, burst_limit: 3, hold_the_line: 3, quick_rime: 3 };
// Effects, items or a set to wear together.
const WORN_TOGETHER = {
  quick_rime: ["trailblazer", "swift_passage", "eureka", "conduit_mastery", "conduit_ease", "feinting_edge", "rivers_favor"],
  living_forge_twice: ["living_forge", "world_walker"],
  living_forge_down: ["living_forge"],
  burst_limit: ["arcane_overflow", "surging_conduit", "temporal_echo", "execution_protocol"],
  conditional_limit: ["Steps Between Worlds", "Ouroboros Band", "a Kabal elemental notation card", "a legionary's last battlefield standard-knot", "Thraekor"],
};
// Fights with elements: `count` for each element, and for each effect and set
// bonus that matters to them. Also for several effects at once, and for what
// the player's gear does beside a companion.
async function recordSpells(count, masterSeed) {
  const below = planner(masterSeed), out = [], pick = (list) => list[below(list.length)];
  const ELEMENTS = Object.keys(G("ELEMENTS")), verb = (id) => G("ELEMENT_ABILITIES")[id].name.toLowerCase();
  const items = Object.entries(G("ITEM_DEFS")).filter(([, d]) => G("EQUIP_SLOTS").includes(d.slot) && isOrdinary(d));
  const having = (effects) => items.filter(([, d]) => (d.effects || []).some((e) => effects.includes(e)));
  // Bonuses that make an effect stronger need an item with that effect as well.
  const wornWith = { ease: "conduit_ease", mastery: "conduit_ease", surging: "surging_conduit", focus: "elemental_focus", brace: "brace" };
  for (const focus of [...ELEMENTS, ...SPELL_EFFECTS, ...SPELL_SET_BONUSES, ...PARTY_EFFECTS, "stonewarden_brace_5", "hold_the_line", "healed_while_down", "many_effects", ...Object.keys(WORN_TOGETHER)]) {
    const found = Object.entries(G("SETS")).flatMap(([name, set]) => Object.entries(set.bonuses).filter(([, b]) => setBonuses(b).includes(focus)).map(([tier]) => ({ name, tier: Number(tier) })))[0];
    const stoneskin = /brace|patient_aim|disciplined|hold_the_line/.test(focus), mixed = /trailblazer|world_walker|siegecorps|many/.test(focus);
    const together = PARTY_EFFECTS.includes(focus) || /down$/.test(focus);
    for (let i = 0; i < count * (RARE[focus] || 1); i++) {
      const element = ELEMENTS.includes(focus) ? focus : stoneskin && below(6) ? "earth" : focus === "leviathan_water_heal_75" ? "water" : focus === "quick_rime" ? "frost"
        : focus === "fragmenta_tag_override" && below(3) ? pick(["fire", "frost"]) : pick(ELEMENTS);
      const mage = focus !== "conditional_limit" && (!mixed || !below(3)), gear = [];
      const add = (pool) => { const [name] = pick(pool); if (!gear.includes(name)) gear.push(name); };
      if (focus === "siegecorps_brace_atk") gear.push("Feather of the First Wind");
      if (SPELL_EFFECTS.includes(focus) || PARTY_EFFECTS.includes(focus)) add(having([focus]));
      if (focus === "healed_while_down") {
        if (below(3)) add(having([pick(["blood_debt", "living_forge"])]));
        else for (let tries = 0; gear.length < 7 && tries < 200; tries++) add(items.filter(([, d]) => d.set === "Heartwood"));
      }
      for (const e of WORN_TOGETHER[focus] || []) {
        const named = items.filter(([name, d]) => name === e || (d.set === e && !["rings", "boots"].includes(d.slot)));
        if (named.length) gear.push(...named.map(([name]) => name));
        else add(having([e]));
      }
      if (focus === "many_effects") {
        for (let n = 3 + below(4); n > 0; n--) add(having([pick([...SPELL_EFFECTS, "hunters_instinct", "executioner", "temporal_echo", "deep_cut", "hamstring"])]));
        if (!below(2)) add(having(["world_walker"]));
      }
      if (found) {
        const word = Object.keys(wornWith).find((w) => focus.includes(w));
        if (word) add(having([wornWith[word]]));
        const wanted = gear.length + found.tier + 1 + below(2);
        for (let tries = 0; gear.length < wanted && tries < 200; tries++) add(items.filter(([, d]) => d.set === found.name));
      }
      if (!WORN_TOGETHER[focus] && !below(2)) for (let extra = below(5); extra > 0; extra--) add(below(2) ? having([...PORTED_EFFECTS, ...SPELL_EFFECTS]) : items);
      const level = below(3) ? 1 + below(24) : 1 + below(6);
      const character = {
        race: "human", origin: "human_legionary", class: mage ? pick(["mage", "bruise"]) : pick(CLASS_IDS), ...(mage ? { element } : {}),
        level, xp: below(3) ? 0 : level * 100 - 5, hour: below(24), items: gear, ...(below(5) && !together ? {} : { companions: [pick(["kessa", "hadrian"])] }),
        pointBuy: { health: /down$/.test(focus) ? -12 : [0, 40, 150, 350][below(4)], magic: [-12, 0, 0, 25][below(4)], knowledge: below(5) ? 10 : -5 + below(8), accuracy: below(12), agility: below(12), speed: below(8) },
      };
      if (focus === "conditional_limit") Object.assign(character, { level: 18 + below(7) }).pointBuy.atk = -5 * below(12);
      if (focus === "quick_rime") Object.assign(character.pointBuy, { magic: -90, health: 350, accuracy: 25 }); // So that enemies last long enough.
      const toEquip = gear.map((n) => n.toLowerCase());
      let fights = 1 + below(4), begun = false;
      out.push(await record(`${focus}-${i}`, below(4294967296), character, (s, turn) => {
        while (toEquip.length) { const name = toEquip.shift(); if (canEquip(s, name)) return `equip ${name}`; }
        if (!begun) { begun = true; if (!below(12) && element !== "frost") return verb(element); }
        if ((s.health <= 0 && !s.playerDowned) || turn > 60) return null;
        if (!s.combat) return fights-- > 0 ? `encounter ${below(8) ? pick(GROUPED) : SOLITARY}` : null;
        if (!below(/quick_rime|_twice|conditional/.test(focus) ? 3 : 15)) return verb(/_twice|conditional/.test(focus) ? "transportation" : pick(ELEMENTS));
        if (below(5) < 3 && focus !== "conditional_limit") return (s.combat.cooldowns[element] || 0) > 0 && below(6) ? "attack" : verb(element);
        return below(6) ? "attack" : below(3) ? pickTarget(s, below) : "flee";
      }));
    }
  }
  return out;
}

// What heals the player themselves (water does, for a caster), and what saves them.
const WORN_WITH_REGALIA = {
  cleansing_current: ["calm_waters"], calm_waters: ["cleansing_current"], overflowing_life: ["mercys_gift"], endless_current: ["cleansing_current"], avatar_of_bloom: ["cleansing_current"],
  avatar_of_devotion: ["last_stand", "between_worlds", "cleansing_current", "calm_waters"],
};
// More that is worn together, which needs no healing.
const ALSO_WITH_REGALIA = {
  ordered_mind: ["natures_persistence"], natures_persistence: ["ordered_mind"], prepared_response: ["shared_burden", "stones_patience"], shared_burden: ["prepared_response"], blessing_of_stone: ["prepared_response", "shared_burden"],
  winds_of_change: ["expanding_mind"], avatar_of_chaos: ["expanding_mind"], clash_of_steel: ["riposte"], avatar_of_fate: ["unlikely_outcome"],
};

// Fights in Divine Regalia: `count` for each effect of a piece and each bonus
// of a set. By every class, with abilities from trees, often too weak to win
// fast, because most of it needs low Health, a long fight or many kills.
async function recordRegalia(count, masterSeed) {
  const below = planner(masterSeed), out = [], pick = (list) => list[below(list.length)];
  const items = Object.entries(G("ITEM_DEFS")).filter(([, d]) => G("EQUIP_SLOTS").includes(d.slot) && effectsPorted(d));
  const sets = Object.entries(G("SETS")).filter(([, set]) => set.god), isRegalia = (d) => sets.some(([name]) => name === d.set);
  const MAGIC = Object.keys(G("ELEMENTS")), verb = (id) => G("ELEMENT_ABILITIES")[id].name.toLowerCase();
  for (const focus of [...REGALIA_EFFECTS, ...REGALIA_SET_BONUSES].filter((f) => !process.env.FOCUS || process.env.FOCUS.split(",").includes(f))) {
    const found = sets.flatMap(([name, set]) => Object.entries(set.bonuses).filter(([, b]) => setBonuses(b).includes(focus)).map(([tier]) => ({ name, tier: Number(tier) })))[0];
    for (let i = 0; i < count; i++) {
      const gear = [], full = {};
      const wear = (pool) => {
        const [name, d] = pick(pool);
        if (gear.includes(name) || (full[d.slot] || 0) >= G("EQUIP_SLOT_CAPACITY")[d.slot] || (d.slot === "offhand" && full.twoHanded)) return;
        if (d.slot === "mainhand" && G("TWO_HANDED_WEAPON_CATEGORIES").includes(d.weaponCategory)) { if (full.offhand) return; full.twoHanded = true; }
        full[d.slot] = (full[d.slot] || 0) + 1;
        gear.push(name);
      };
      // An element that some enemies resist or are weak to, or that helps to evade.
      const special = { avatar_of_knowledge: pick(["frost", "fire"]), blessing_of_freedom: "air" }[focus];
      const heals = /^(calm_waters|cleansing_current)$/.test(focus); // They need a status and healing at once.
      // For what answers low Health, or comes after it, most fights start with low Health.
      const starts = /^avatar_of_|love_endures/.test(focus) ? below(4) : !below(8), helps = (WORN_WITH_REGALIA[focus] || []).filter(() => below(2)), lasts = /^(passing_whisper|victors_momentum|archive_eternal|soul_ledger)$/.test(focus) && !below(3);
      const own = items.filter(([, d]) => (found ? d.set === found.name && !(focus === "ever_forward" && d.effects.includes("wanderers_reward")) : (d.effects || []).includes(focus)));
      const wanted = found ? found.tier + below(7 - found.tier) : 1;
      for (let tries = 0; gear.length < wanted && tries < 300; tries++) wear(own);
      for (const effect of [...(focus === "calm_waters" ? WORN_WITH_REGALIA[focus] : helps), ...(ALSO_WITH_REGALIA[focus] || [])]) wear(items.filter(([, d]) => (d.effects || []).includes(effect)));
      const set = !found && !below(3) ? G("ITEM_DEFS")[gear[0]].set : pick(sets)[0];
      const style = below(4); // Nothing else, two sets, any other pieces, or any other gear.
      for (let n = style === 0 ? 0 : 3 + below(20); n > 0; n--) wear(items.filter(([, d]) => (style === 1 ? d.set === set : style === 2 ? isRegalia(d) : true)));
      const manyKinds = /^(ever_forward|universal_understanding|momentum_unbound)$/.test(focus); // Attacks, an element and abilities from trees.
      const classId = pick(helps.length || manyKinds || (special && below(3)) ? ["mage", "bruise"] : ["warrior", "scout", "apothecary", "mage", "bruise"]), caster = classId === "mage" || classId === "bruise";
      if (caster) gear.splice(0, gear.length, ...gear.filter((name) => !(G("ITEM_DEFS")[name].effects || []).includes("conduit_ascendant")));
      const level = below(3) ? 8 + below(18) : 1 + below(10), element = heals || (helps.length && below(3)) ? "water" : special && below(4) ? special : pick(MAGIC);
      const character = {
        race: "human", origin: "human_legionary", class: classId, ...(caster ? { element } : {}), level, xp: below(3) ? 0 : level * 100 - 5, hour: below(24),
        items: gear, abilityPoints: manyKinds ? 15 + below(25) : below(3) ? below(40) : 0, souls: below(3) ? 99 - below(3) : 0, ...(below(4) ? {} : { companions: pick([["kessa"], ["hadrian"], ["kessa", "hadrian"]]) }),
        pointBuy: lasts ? { health: 150, atk: 60, magic: 60, def: 40, accuracy: 20, agility: 0, speed: 10, knowledge: 40 } : { health: [-60, -20, 20, 150, 150][level > 8 ? below(5) : 1 + below(4)], atk: [-60, -40, -20, 0][below(4)], magic: [-60, -40, -20, 0][below(4)], def: [-60, -40, -20, 0][below(4)], accuracy: below(3) ? 10 : 0, agility: [0, 0, 10, 25][below(4)], speed: [-10, 0, 5][below(3)], knowledge: below(3) ? 10 : 40 },
      };
      const nodes = G("getClassTrees")(classId).flatMap((tree) => tree.nodes.map((node) => ({ tree, node })));
      const toEquip = gear.map((n) => n.toLowerCase());
      let fights = lasts ? 25 : 1 + below(4), tries = 45, hurt = false;
      out.push(await record(`${focus}-${i}`, below(4294967296), character, (s, turn) => {
        if ((s.health <= 0 && !s.playerDowned) || turn > (lasts ? 300 : 130)) return null;
        if (lasts && focus === "soul_ledger" && s.soulLedgerCount > 100 && s.soulLedgerCount < 150 && !s.combat && !s.flags.pendingSoulLedgerChoice) return "souls 199";
        if (s.flags.pendingSoulLedgerChoice && !s.combat) return `choose ${pick(["health", "magic", "defense", "defense", "wisdom"])}`;
        if (caster && s.flags.pendingTwinAttunementChoice) return `choose ${G("ELEMENTS")[pick(MAGIC)].name.toLowerCase()}`;
        if (!s.combat) {
          while (toEquip.length) { const name = toEquip.shift(); if (canEquip(s, name)) return `equip ${name}`; }
          if (s.abilityPoints > 0 && tries-- > 0) {
            const can = nodes.filter((x) => G("canLearnNode")(s, classId, x.tree.id, x.node.id).ok), started = can.filter((x) => x.tree.nodes.some((n) => s.learnedNodes[n.id]));
            if (can.length) return `train ${pick(started.length && below(5) ? started : can).node.name.toLowerCase().replace(/^the /, "")}`;
          }
          hurt = starts;
          if (heals && fights > 0 && below(4)) { fights -= 1; return "encounter cave_scorpion"; }
          if (focus === "avatar_of_knowledge" && fights > 0 && below(3)) { fights -= 1; return "encounter veilwing"; }
          return fights-- > 0 ? `encounter ${below(3) ? pick(GROUPED) : SOLITARY}` : null;
        }
        if (hurt) { hurt = false; return `hurt ${Math.ceil(s.maxHealth * (0.1 + below(20) / 100))}`; }
        const ready = nodes.filter((x) => s.learnedNodes[x.node.id] && x.node.ability && !(s.combat.cooldowns[x.node.id] > 0));
        // With these the game stops when an element's ability is used.
        const breaks = G("hasEffect")(s, "wanderers_reward") || (G("hasSetTier")(s, "Regalia of the Endless Horizon", 4) && new Set(s.combat.player.actionTypeHistory).size === 3);
        if (caster && !breaks && (below(3) || heals)) { const id = s.secondaryElement && below(2) ? s.secondaryElement : element; if (!(s.combat.cooldowns[id] > 0) || !below(6)) return verb(id); }
        if (!breaks && !below(s.combat.player.avatarOfFreedomTurns > 0 ? 3 : 25)) return verb(pick(MAGIC));
        if (ready.length && below(3)) return pick(ready).node.name.toLowerCase();
        return below(12) ? "attack" : below(3) ? pickTarget(s, below) : "flee";
      }));
    }
  }
  return out;
}

// What to use with an ability, to see combinations that luck rarely gives.
const BOMBS = ["velth_charge", "athek_pot", "valdrek_charge"], REACTIVE = ["catalyst_vial", "reagent_flask", "unstable_compound"], TONICS = ["rousing_tonic", "fortify", "quickening_draught", "bracing_salve"];
const USED_TOGETHER = {
  volatility: BOMBS, skrel: BOMBS, gethak_unbound: BOMBS, packed_powder: ["velth_charge"], elemental_reaction: REACTIVE, chain_reaction: REACTIVE, cataclysm: REACTIVE, attuned_reagents: REACTIVE,
  leech_draught: ["venom_vial", "reagent_flask"], spreading_sickness: ["venom_vial", "tainted_cloud"], festering: ["venom_vial", "tainted_cloud", "plague_draught"], pandemic: ["venom_vial", "sleeping_draught"],
  compound_toxicity: ["venom_vial", "sleeping_draught", "binding_resin"], tempered_blood: TONICS, double_dose: TONICS, long_brew: TONICS, critical_care: ["mending_draught"], lingering_salve: ["mending_draught", "panacea"],
  resonance: ["infuse_weapon", "catalyst_vial", "reagent_flask"], infuse_weapon: ["infuse_weapon"], elemental_ward: ["elemental_ward"], elemental_communion: ["elemental_communion"], purge: ["purge"], black_remedy: ["black_remedy"], sleeping_draught: ["sleeping_draught"], bitter_cure: ["bitter_cure"], bloodletting: ["bitter_cure", "field_triage"], strong_brew: ["venom_vial", "reagent_flask"],
  shrouded_execution: ["rau_mael", "shadow_step", "vanishing_act"],
  channeling: ["evokers_lance", "elemental_burst"], deepened_element: ["evokers_lance", "elemental_burst", "blade_channel"], exploit_attunement: ["evokers_lance"], elemental_barrage: ["elemental_barrage"],
  retaliating_ward: ["ward", "sanctum"], steady_will: ["ward", "sanctum"], dispel: ["dispel"], siphon_ward: ["dispel"], elemental_skin: ["elemental_skin"], twin_attunement: ["twinned_cast"], twinned_cast: ["twinned_cast"], hand_of_the_kabal: ["hand_of_the_kabal", "twinned_cast", "evokers_lance"],
  practiced_forms: ["sanctum", "elemental_barrage"], fervor: ["offering"], duress: ["offering"], judgment: ["judgment", "offering"], overreach: ["overreach", "offering"], benediction: ["benediction"], martyrs_resolve: ["offering"],
  flicker_step: ["blade_channel"], warded_strikes: ["blade_channel", "storm_of_blades"], unbroken_focus: ["ward", "blade_channel", "bastion_of_the_rivers"], elemental_avatar: ["elemental_avatar"],
  counterspell: ["counterspell"], quickened_counter: ["counterspell"], reflective_counter: ["counterspell"], kabal_writ: ["suppress"], mage_hunter: ["suppress"], null_field: ["null_field"], edict_of_silence: ["edict_of_silence", "suppress"], unmaking: ["unmaking"],
  raw_bolt: ["raw_bolt", "wild_surge"], untamed: ["wild_surge", "raw_bolt", "scattershot"], wild_surge: ["wild_surge"], hard_lessons: ["wild_surge", "unbound"], overflow: ["overflow", "wild_surge"], ragged_conduit: ["wild_surge"],
  scattershot: ["scattershot", "wild_surge"], unbound: ["unbound", "wild_surge", "raw_bolt"], slip: ["slip"], passing_strike: ["passing_strike"], blur: ["slip", "passing_strike"], gone_in_the_mist: ["gone_in_the_mist"],
  flash: ["flash"], borrowed_element: ["raw_bolt"], old_tricks: ["wild_surge"], turn_the_tables: ["turn_the_tables"], latent_reservoir: ["wild_surge"], waste_not: ["wild_surge", "raw_bolt"],
  recollection: ["recollection", "raw_bolt", "scattershot"], twin_casting: ["raw_bolt", "scattershot"], arcane_bleed: ["raw_bolt", "scattershot", "wild_surge"], grand_recollection: ["grand_recollection", "raw_bolt", "scattershot"],
  battle_scholar: ["passing_strike", "wild_surge"], rend_the_veil: ["rend_the_veil", "slip"], improvised_rune: ["improvised_rune"], step_between: ["step_between"], rift_strike: ["rift_strike"], parting_shot: ["slip", "passing_strike", "step_between"], unbound_step: ["unbound_step"],
  severing_cut: ["severing_cut"], grounding_rift: ["scattershot", "wild_surge"], momentary_absence: ["slip"], untouchable_footing: ["slip"],
  binding_sigil: ["summon_construct"], summon_construct: ["summon_construct"], reinforced_carvings: ["summon_construct"], standing_guard: ["summon_construct"], elemental_carvings: ["summon_construct"], twin_sentinels: ["summon_construct"],
  bind_familiars: ["bind_familiars"], shared_sight: ["bind_familiars"], deepened_bond: ["bind_familiars"], breath_that_remains: ["bind_familiars"], swarm_of_echoes: ["bind_familiars"],
  withering_touch: ["withering_touch"], grave_learning: ["withering_touch"], old_ways: ["withering_touch"], rot: ["rot", "withering_touch"], raise_sul_keth: ["raise_sul_keth"], sigil_bone: ["raise_sul_keth", "ossuary"], bone_burst: ["raise_sul_keth", "ossuary"], ossuary: ["ossuary", "raise_sul_keth"],
  run_them_down: ["hunters_mark", "volley", "set_the_spear"],
};

// Fights with abilities from trees: `count` for each ability, by characters who
// have learned it and others on the way. They learn before a fight and between
// fights, and sometimes try something they can't.
async function recordTrees(count, masterSeed, classId) {
  const below = planner(masterSeed), out = [], pick = (list) => list[below(list.length)];
  const items = Object.entries(G("ITEM_DEFS")).filter(([, d]) => G("EQUIP_SLOTS").includes(d.slot) && isOrdinary(d) && !(/^(mage|bruise)$/.test(classId) && (d.effects || []).includes("conduit_ascendant")));
  const having = (test) => items.filter(([, d]) => test(d));
  const effects = [...TREE_EFFECTS, ...SPELL_EFFECTS.filter((e) => /hourglass|swift|feinting|brace|patient|living_forge|trailblazer/.test(e)), "guarded_strike", "opening_reach", "deep_cut", "hamstring", "riposte", "momentum", "hunters_instinct", "executioner", "soul_leech", "crushing_impact", "armor_crack"];
  const sets = Object.entries(G("SETS")).filter(([, set]) => Object.values(set.bonuses).some((b) => setBonuses(b).some((x) => [...TREE_SET_BONUSES, "stonewarden_first_hit_75", "legion_shield_wall", "bleed_exploitation"].includes(x)))).map(([name]) => name);
  const SYNERGY_SET = Object.keys(G("SETS")).find((name) => Object.values(G("SETS")[name].bonuses).some((b) => setBonuses(b).includes("prekabal_generic_synergy_140")));
  const trees = G("getClassTrees")(classId), all = trees.flatMap((tree) => tree.nodes.map((node) => ({ tree, node })));
  const wanted = process.env.FOCUS ? process.env.FOCUS.split(",") : null;
  for (const focus of all.filter((f) => !wanted || wanted.includes(f.node.id))) for (let i = 0; i < count; i++) {
    const { tree } = focus;
    const others = tree.kind === "advanced" ? [...tree.unlock.baseTrees] : below(3) ? [] : [pick(trees).id];
    const together = i % 2 ? USED_TOGETHER[focus.node.id] || [] : [];
    // What also asks for points in a third tree, so those come first and one base tree is enough.
    const third = (focus.node.crossTreePrereq || {}).treeId;
    if (third && !others.includes(third)) others.splice(0, others.length, third, pick(tree.unlock.baseTrees));
    if (together.length) others.push(...trees.filter((t) => t.nodes.some((n) => together.includes(n.id))).map((t) => t.id));
    const gear = [], full = {};
    const wear = (pool) => {
      if (!pool.length) return;
      const [name, d] = pick(pool);
      if (gear.includes(name) || (full[d.slot] || 0) >= G("EQUIP_SLOT_CAPACITY")[d.slot] || (d.slot === "offhand" && full.twoHanded)) return;
      if (d.slot === "mainhand" && G("TWO_HANDED_WEAPON_CATEGORIES").includes(d.weaponCategory)) { if (full.offhand) return; full.twoHanded = true; }
      full[d.slot] = (full[d.slot] || 0) + 1;
      gear.push(name);
    };
    // What the tree is about: bows for a Marksman, polearms for a Lancer.
    const weapon = { marksman: "bow", lancer: "polearm", hunt_master: pick(["bow", "polearm"]) }[tree.id];
    if (weapon && below(6)) wear(having((d) => d.weaponCategory === weapon));
    // A free strike still gets Purge's bonus.
    if (together.includes("purge") || together.includes("set_the_spear")) wear(having((d) => (d.effects || []).includes("riposte")));
    if (tree.id === "kabal_discipline" && !below(4)) wear(having((d) => (d.effects || []).includes("river_harmony")));
    if (tree.id === "kabal_discipline" && !below(5)) for (let n = 30; n > 0; n--) wear(having((d) => d.set === SYNERGY_SET));
    if (classId === "bruise" && focus.node.id === "borrowed_element" && !below(2)) wear(having((d) => (d.effects || []).includes("evasive_guard")));
    if (focus.node.id === "twin_attunement" && !below(3)) wear(having((d) => (d.effects || []).includes("twin_rivers")));
    // Strain only builds up with Wild Surge, so it needs an item that makes abilities ready at once.
    const strains = classId === "bruise" && i % 4 === 1 && (together.includes("wild_surge") || tree.id === "wildcasting");
    if (strains || (classId === "bruise" && !below(6))) wear(having((d) => (d.effects || []).includes("perfect_recall")));
    const style = tree.id === "bulwark" || tree.id === "juggernaut" ? pick([0, 0, 0, 1, 3]) : tree.id === "breaker" ? pick([0, 1, 1, 1, 3]) : tree.id === "onslaught" ? pick([1, 2, 2, 2, 3]) : below(4);
    if (style === 0) wear(having((d) => d.weaponCategory === "shield"));
    if (style === 1) wear(having((d) => d.slot === "mainhand" && G("TWO_HANDED_WEAPON_CATEGORIES").includes(d.weaponCategory)));
    if (style === 2) wear(having((d) => d.slot === "offhand" && G("OFFHAND_WEAPON_CATEGORIES").includes(d.weaponCategory)));
    if (style !== 1 && below(4)) wear(having((d) => d.slot === "mainhand" && !G("TWO_HANDED_WEAPON_CATEGORIES").includes(d.weaponCategory)));
    if (!below(3)) for (let n = 1 + below(3); n > 0; n--) { const effect = pick(effects); wear(having((d) => (d.effects || []).includes(effect))); }
    if (!below(8)) { const set = pick(sets); for (let n = 12; n > 0; n--) wear(having((d) => d.set === set)); }
    if (!below(4)) for (let n = below(5); n > 0; n--) wear(items);
    if (below(2)) wear(having((d) => d.armorWeight)); // for Iron Hide and Sidestep
    // Twin Fury lets a mainhand weapon be used in the other hand.
    const second = focus.node.fork === "reckless" && below(4) ? pick(having((d) => d.slot === "mainhand" && (!below(6) || !G("TWO_HANDED_WEAPON_CATEGORIES").includes(d.weaponCategory))))[0] : null;
    const companions = below(["interpose", "the_last_wall", "press_the_gap", "hold_fast", "challenge", "war_chant"].includes(focus.node.id) || ["hunt_master", "nightblade"].includes(tree.id) || classId === "apothecary" || /^(sanctum|ward|elemental_skin|benediction|retaliating_ward|null_field|rend_the_veil|unbound_step)$/.test(focus.node.id) ? 8 : 3) ? pick([["kessa"], ["hadrian"], ["kessa", "hadrian"]]) : undefined;
    const alone = !companions || !below(3) || !["interpose", "the_last_wall", "press_the_gap", "hold_fast"].includes(focus.node.id);
    const level = below(3) ? 8 + below(17) : 1 + below(8);
    const character = {
      race: "human", origin: "human_legionary", class: classId, level, xp: below(3) ? 0 : level * 100 - 5, hour: below(24),
      items: [...gear, ...(second && !gear.includes(second) ? [second] : []), ...(below(2) ? ["a respec token"] : []), ...(below(6) ? [] : ["smelling salts"])], ...(companions && !(alone && below(2)) ? { companions } : {}),
      abilityPoints: 3 + below(38), ...(below(4) ? { gold: 100 * level + 100 * below(12) } : {}),
      pointBuy: { health: [-12, 0, 60, 200, 350][below(5)], atk: [-90, -40, -20, 0, 10][below(5)], def: below(3) ? 0 : -10 + below(30), accuracy: below(3) ? 15 : 0, agility: [0, 0, 12, 25][below(4)], speed: below(3) ? 0 : 8 },
    };
    if (classId === "apothecary") {
      character.pointBuy.magic = [-90, -10, 0, 10, 40][below(5)];
      if (!below(3)) character.pretend = { ...(below(2) ? { attackType: pick(["fire", "fire", "frost", "acid"]) } : {}), ...(below(2) ? { weakTo: pick(["water", "earth", "air", "frost", "lightning", "acid", "poison", "fire", "blunt", "blunt"]) } : {}) };
    }
    if (together.length) { character.abilityPoints = 25 + below(20); character.pointBuy.health = 150 + below(200); character.pointBuy.magic = [BOMBS, REACTIVE].includes(together) || ["packed_powder", "resonance"].includes(focus.node.id) ? [-20, 0, 20, 60][below(4)] : [-90, -40, -10, 0][below(4)]; }
    const MAGIC = Object.keys(G("ELEMENTS"));
    const caster = classId === "mage" || classId === "bruise";
    if (caster) {
      character.element = pick(MAGIC);
      Object.assign(character.pointBuy, { magic: [-90, -20, 0, 10, 40][below(5)], knowledge: below(6) ? 10 : -5 + below(8) });
      const kind = () => pick([...MAGIC, "poison", "divine", "physical"]), type = (id) => G("ELEMENTS")[id] ? G("elementKeyToDamageType")(id) : id;
      if (below(3)) character.pretend = { ...(below(2) ? { attackType: below(2) ? type(character.element) : type(kind()) } : {}), ...(!below(3) ? { weakTo: below(3) ? type(character.element) : type(kind()) } : {}), ...(!below(3) ? { resists: below(3) ? type(character.element) : type(kind()) } : {}), ...(below(2) ? { abilityType: type(kind()) } : {}) };
    }
    // Two elements that do something together, used after each other by someone who can't kill too fast.
    const pair = focus.node.id === "twin_attunement" && i % 4 ? pick(Object.keys(G("SYNERGY_COMBOS"))).split("+") : null;
    if (pair) {
      if (below(2)) pair.reverse();
      character.element = pair[0];
      Object.assign(character.pointBuy, { knowledge: 10, magic: [-90, -20, 0, 20][below(4)], accuracy: 15 });
    }
    if (classId === "bruise") {
      if (focus.node.id === "turn_the_tables" && !below(3)) character.pretend = { ...character.pretend, abilityType: pick(["fire", "frost", "force", "slashing", "poison"]) };
      if (together.length) character.pointBuy.magic = pick([-90, -40, -20]); // So that enemies last.
      if (together.includes("severing_cut") || (focus.node.id === "unbound_step" && i % 2)) character.pointBuy.speed = -20; // The enemy has to act first.
      // Cover has to make a difference.
      if (/^(grounding_rift|rend_the_veil)$/.test(focus.node.id)) Object.assign(character.pointBuy, { magic: pick([-10, 0, 10, 20]), accuracy: 15 });
    }
    // Someone weak, so that they fall with only summons beside them.
    const summons = /^(summon_construct|bind_familiars|raise_sul_keth|ossuary)$/;
    if (together.some((id) => summons.test(id)) && i % 3 === 1) character.pointBuy.health = pick([-12, 0, 40]);
    if (focus.node.id === "old_ways" && i % 2) character.pretend = { resists: "necrotic" };
    if (focus.node.id === "bone_burst" && i % 2) character.pretend = pick([{ resists: "necrotic" }, { weakTo: "necrotic" }]);
    // Someone who falls beside a companion, with bones that can win the fight as they burst.
    if (focus.node.id === "bone_burst" && i % 5 < 3) { character.companions = [pick(["kessa", "hadrian"])]; Object.assign(character.pointBuy, { health: pick([0, 40, 60]), def: -20, agility: 0, atk: -20, magic: pick([10, 25, 40]) }); }
    // Enough companions and bodies to run out of room.
    if (focus.node.id === "ossuary" && i % 3 === 2) { character.companions = ["kessa", "hadrian"]; character.pointBuy.health = 350; character.pointBuy.magic = 10; }
    if (together.length && classId === "mage") {
      if (/^(duress|overreach|martyrs_resolve)$/.test(focus.node.id) && below(3)) character.pointBuy.health = pick([-12, 0, 40]);
      if (/^(dispel|siphon_ward)$/.test(focus.node.id)) character.pointBuy.speed = -20; // The enemy has to act first.
      if (focus.node.id === "exploit_attunement") character.pretend = { weakTo: G("elementKeyToDamageType")(character.element) };
      if (focus.node.id === "mage_hunter") character.pretend = { abilityType: pick(["fire", "frost", "force", "spatial", "poison"]) };
      if (focus.node.id === "null_field") character.pretend = { attackType: pick(["fire", "frost", "force", "spatial", "poison"]) };
    }
    // Who an ability is for, and its element: sometimes one that doesn't exist.
    const ELEMENTS = ["water", "earth", "air", "frost", "lightning", "acid"];
    const resonates = together.length > 0 && focus.node.id === "resonance";
    if (resonates) character.pretend = { weakTo: pick(ELEMENTS) };
    const favorite = resonates ? character.pretend.weakTo : (below(4) && (character.pretend || {}).attackType) || pick(ELEMENTS);
    const withChoices = (s, node) => {
      const a = node.ability, phrase = node.name.toLowerCase();
      const friendly = a.healFriendly || a.cleanseFriendly || a.buffFriendly || a.tempHealthFriendly || a.infuseElementFriendly || a.elementalWardFriendlyChoice || a.moveStatusToEnemy || a.selfHealthCostThenHealFriendly || a.stepBetween;
      // Water, then frost or lightning: what the Elementist's trees are about.
      if (together === REACTIVE && below(3) && a.action && a.action.elementChoice) return `${phrase} as ${node.id === "catalyst_vial" ? "water" : pick(["frost", "frost", "lightning"])}`;
      if (resonates && ((a.action && a.action.elementChoice) || a.infuseElementFriendly) && below(8)) return `${phrase} as ${favorite}`;
      const on = friendly && s.party.length && below(5) < 3 ? ` on ${below(20) ? pick(s.party).name.toLowerCase() : "nobody"}` : "";
      const as = ((a.action && a.action.elementChoice) || a.infuseElementFriendly || a.elementalWardFriendlyChoice || a.infuseElementParty) && below(5) ? ` as ${below(15) ? (below(2) ? favorite : pick([...ELEMENTS, "fire"])) : "cheese"}` : "";
      return phrase + on + as;
    };
    // A companion with an effect that adds to its damage, like an infused weapon.
    const presents = [];
    if (/^(infuse_weapon|elemental_communion)$/.test(focus.node.id) && character.companions) {
      const [name, d] = pick(having((d) => !d.set && (d.effects || []).some((e) => e === "hunters_instinct" || e === "executioner") && d.effects.every((e) => COMPANION_PORTED_EFFECTS.includes(e))));
      if (d && !gear.includes(name)) { character.items.push(name); presents.push(`give ${name.toLowerCase()} to ${character.companions[0]}`); }
    }
    // Companions strike back with War-Chant's Attack.
    if (focus.node.id === "war_chant" && i % 2 && character.companions) {
      const [name] = pick(having((d) => (d.effects || []).includes("riposte") && d.effects.every((e) => COMPANION_PORTED_EFFECTS.includes(e))));
      if (!gear.includes(name)) { character.items.push(name); presents.push(`give ${name.toLowerCase()} to ${character.companions[0]}`); }
      character.pointBuy.health = 200 + below(200);
    }
    const hasTrailblazer = gear.some((name) => (G("ITEM_DEFS")[name].effects || []).includes("trailblazer"));
    const setup = trees.filter((t) => t.kind !== "visible" && below(6)).map((t) => (t.kind === "secret" ? `discover ${t.id}` : `moment ${t.unlock.storyFlag}`));
    const toEquip = gear.map((n) => n.toLowerCase());
    let fights = 1 + below(4), tries = 70, asked = !below(4), rested = false;
    const oneRank = !below(3); // Stop at the first rank of what this is about.
    const nextLesson = (s) => {
      if (!below(15)) return `train ${pick(all).node.name.toLowerCase().replace(/^the /, "")}`;
      if (!below(150)) return "train nothing like this";
      const can = all.filter((x) => G("canLearnNode")(s, classId, x.tree.id, x.node.id).ok && !(oneRank && x.node.id === focus.node.id && s.learnedNodes[x.node.id]));
      const wanted = can.filter((x) => x.node.id === focus.node.id);
      if (!wanted.length && below(4)) wanted.push(...can.filter((x) => together.includes(x.node.id)));
      if (wanted.length) return `train ${wanted[0].node.name.toLowerCase().replace(/^the /, "")}`;
      const same = can.filter((x) => x.tree.id === tree.id && (!x.node.fork || !focus.node.fork || x.node.fork === focus.node.fork));
      const near = can.filter((x) => others.includes(x.tree.id));
      const from = same.length && (below(5) || !near.length) ? same : near;
      return from.length ? `train ${pick(from).node.name.toLowerCase().replace(/^the /, "")}` : null;
    };
    out.push(await record(`${focus.node.id}-${i}`, below(4294967296), character, (s, turn) => {
      if ((s.health <= 0 && !s.playerDowned) || turn > 150) return null;
      if (caster && (s.flags.pendingTwinAttunementChoice ? !below(3) : !below(200))) return `choose ${below(8) ? G("ELEMENTS")[pair && below(6) ? pair[1] : pick(MAGIC)].name.toLowerCase() : pick(["cheese", character.element])}`;
      // The other of two elements, or now and then one they don't have.
      if (caster && s.secondaryElement && !below(s.learnedNodes.patchwork_casting ? 3 : 7)) {
        const other = s.activeElement === s.secondaryElement ? character.element : s.secondaryElement;
        return `choose ${G("ELEMENTS")[below(10) ? other : pick(MAGIC)].name.toLowerCase()}`;
      }
      if (!s.combat) {
        if (setup.length) return setup.shift();
        while (toEquip.length) { const name = toEquip.shift(); if (canEquip(s, name)) return `equip ${name}`; }
        if (presents.length) return presents.shift();
        if (s.abilityPoints > 0 && tries-- > 0) { const lesson = nextLesson(s); if (lesson) return lesson; }
        if (second && !below(s.learnedNodes.twin_fury ? 2 : 12) && canEquip(s, second.toLowerCase())) return `equip ${second.toLowerCase().replace(/^the /, "")} offhand`;
        if (asked) { asked = false; return below(3) ? "trees" : below(3) ? "respec" : "train nothing left"; }
        if (rested && !below(5)) { rested = false; return "respec"; }
        rested = true;
        // The engine refuses a weapon whose own kind of damage an enemy is weak to, and bare hands are blunt.
        if ((character.pretend || {}).weakTo === "blunt" && [s, ...s.party].some((x) => (G("equipmentWeaponDamageType")(x) || "blunt") === "blunt")) return null;
        return fights-- > 0 ? `encounter ${together.includes("dispel") || together.includes("severing_cut") ? "hired_blade" : below(8) ? pick(GROUPED) : SOLITARY}` : null;
      }
      const known = Object.keys(s.learnedNodes).map((id) => all.find((x) => x.node.id === id).node).filter((n) => n.ability);
      const recalls = caster && Object.values(s.equipment).flat().some((name) => name && ((G("ITEM_DEFS")[name] || {}).effects || []).includes("perfect_recall"));
      const ready = known.filter((n) => recalls || !(s.combat.cooldowns[n.id] > 0));
      const combined = ready.filter((n) => n.id === focus.node.id || together.includes(n.id));
      if (strains && recalls && known.some((n) => n.id === "wild_surge") && below(6)) return "wild surge";
      // Running down an enemy, but facing another.
      if (together.includes("set_the_spear") && s.combat.player.runThemDownTurns > 0 && below(2)) return pickTarget(s, below);
      if (focus.node.id === "ossuary" && i % 3 === 2 && (s.combat.corpses || []).length < 4 && s.combat.enemies.length > 4 && below(12)) return "attack";
      if (together.length && combined.length && below(4)) return withChoices(s, pick(combined));
      if (pair && s.combat && s.secondaryElement && below(3)) {
        const next = pair.find((id) => id !== s.combat.player.lastElementUsed && !(s.combat.cooldowns[id] > 0));
        if (next) return G("ELEMENT_ABILITIES")[next].name.toLowerCase();
      }
      if (s.combat.player.goneInTheMistTurnsLeft > 0 ? !below(3) : classId === "bruise" && !below(60)) return "shift";
      if (caster && !below(4)) return G("ELEMENT_ABILITIES")[below(12) ? pick([s.primaryElement, s.secondaryElement, character.element].filter((id) => G("ELEMENT_ABILITIES")[id])) : pick(MAGIC)].name.toLowerCase();
      const roll = below(40);
      if (roll === 0) return pick(["trees", "respec", "train shield"]);
      if (roll < 3) return "flee";
      if (roll < 6) return pickTarget(s, below);
      if (roll < 9 && hasTrailblazer) return pick(Object.values(G("ELEMENT_ABILITIES"))).name.toLowerCase();
      if (roll < 28 && known.length) {
        if (focus.node.ability && s.learnedNodes[focus.node.id] && below(2)) return withChoices(s, focus.node);
        return withChoices(s, pick(ready.length && below(8) ? ready : known));
      }
      return "attack";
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
  if (["--bulk", "--effects", "--sets", "--companions", "--companion-gear", "--spells", "--regalia", "--trees"].some(arg)) {
    if (!arg("--out")) throw new Error("--bulk, --effects, --sets, --companions, --companion-gear, --spells, --regalia and --trees need --out <file>");
    const seed = Number(arg("--seed") || BULK_SEED);
    const list = arg("--regalia") ? await recordRegalia(Number(arg("--regalia")), seed) : arg("--trees") ? await recordTrees(Number(arg("--trees")), seed, arg("--class") || "warrior") : arg("--spells") ? await recordSpells(Number(arg("--spells")), seed) : arg("--companion-gear") ? await recordCompanionGear(Number(arg("--companion-gear")), seed) : arg("--companions") ? await recordCompanions(Number(arg("--companions")), seed) : arg("--sets") ? await recordSetBonuses(Number(arg("--sets")), seed) : arg("--bulk") ? await recordBulk(Number(arg("--bulk")), seed) : await recordEffects(Number(arg("--effects")), seed);
    fs.writeFileSync(arg("--out"), jsonl(list));
    console.log(`wrote ${list.length} transcripts to ${arg("--out")}`);
    return;
  }
  const files = {};
  for (const n of NAMED) files[`${n.name}.json`] = JSON.stringify(await record(n.name, n.seed, n.character, oneFight(n)), null, 1) + "\n";
  files["bulk.jsonl"] = jsonl(await recordBulk(BULK_COUNT, BULK_SEED));
  for (const name of CHOSEN) files[name] = jsonl(await playAgain(fs.readFileSync(path.join(DIR, name), "utf8")));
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
