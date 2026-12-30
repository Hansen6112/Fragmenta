// Combat design plan, steps 1-2 (28 Dec 2026): js/data/combatcalc.js,
// the calculator that turns labels into stats and a price, and the fights
// built from it. Plain Node ledger.
const { buildSandbox } = require("../sim/sim_common.js");
const { pickSeed } = require("./seed_rng");

console.log(`seed: ${pickSeed()}`);
const sb = buildSandbox(true);
const { G } = sb;
const calcEnemy = G("calcEnemy"), calcCompanion = G("calcCompanion"), calcThreat = G("calcThreat"), calcFightPoints = G("calcFightPoints");
const ARCHETYPES = G("CALC_ARCHETYPES");
const ability = G("getEnemyAbility");

const ledger = [];
function record(code, description, fn) {
  let pass = false, detail = null, errors = 0;
  try { const r = fn(); pass = !!(r && r.pass); detail = r; } catch (e) { errors++; detail = { error: e.message }; }
  ledger.push({ code, description, pass, errors, detail });
}

record("CALC-CHART-01", "a level 10 tank matches the plan's chart, less the 7% ability allowance", () => {
  const { stats } = calcEnemy({ level: 10, archetype: "tank" });
  const want = { health: Math.round(85.1 * 0.93), attack: Math.round(38 * 0.93), defense: Math.round(22.2 * 0.93), magic: Math.round(22.2 * 0.93 * 0.6), accuracy: 11, agility: 6, speed: 6 };
  return { pass: JSON.stringify(stats) === JSON.stringify(want), stats, want };
});

record("CALC-MATCHES-ENGINE-01", "the calculator's damage and hit chance agree with the fight engine's", () => {
  const mitigate = G("mitigate"), damage = G("calcDamage"), hit = G("calcHitChance");
  const cases = [[10, 0], [28, 18], [60, 77], [120, 40], [0, 10]];
  const damageOk = cases.every(([p, d]) => Math.abs(mitigate(p, d) - damage(p, d)) < 1e-9);
  const engineHit = G("hitChance");
  const hitOk = [[7, 5], [18, 15], [5, 30], [40, 5]].every(([a, b]) => Math.abs(engineHit(a, b) - hit(a, b)) < 1e-9);
  return { pass: damageOk && hitOk, damageOk, hitOk };
});

record("CALC-PRICE-TARGET-01", "normal enemies with one heavy ability cost 14-26 from level 10 up", () => {
  const prices = [];
  for (const a of ARCHETYPES) for (const level of [10, 16, 20, 25]) prices.push(calcEnemy({ level, archetype: a, abilities: [ability("charge")] }).price);
  return { pass: prices.every((p) => p >= 14 && p <= 26), min: Math.min(...prices), max: Math.max(...prices) };
});

record("CALC-PRICE-PLAYER-LEVEL-01", "the same enemy costs more for a lower-level player and less for a higher-level one", () => {
  const at = (playerLevel) => calcEnemy({ level: 14, archetype: "bruiser", playerLevel }).price;
  return { pass: at(12) > at(14) && at(14) > at(17), p12: at(12), p14: at(14), p17: at(17) };
});

record("CALC-PRICE-FIXED-PLAYER-01", "changing a live class does not reprice an enemy", () => {
  const price = () => calcEnemy({ level: 10, archetype: "bruiser" }).price;
  const playerAttack = () => { const s = sb.makePlayer("warrior", 10); s.recomputeStats(); return s.atk; };
  const warrior = G("CLASSES").warrior;
  const before = price(), attackBefore = playerAttack();
  const saved = JSON.stringify(warrior);
  (function triple(o) { for (const k of Object.keys(o)) { if (typeof o[k] === "number") o[k] *= 3; else if (o[k] && typeof o[k] === "object") triple(o[k]); } })(warrior);
  const after = price(), attackAfter = playerAttack();
  Object.assign(warrior, JSON.parse(saved));
  return { pass: before === after && attackAfter > attackBefore, before, after, attackBefore, attackAfter };
});

record("CALC-LONE-01", "every lone elite, boss and world boss is priced at its class's share of its level's points, eased below level 10", () => {
  const bad = [];
  for (const d of ["elite", "boss", "world_boss"]) for (const a of ARCHETYPES) for (const level of [6, 10, 16, 25, 30]) {
    const r = calcEnemy({ level, dangerClass: d, archetype: a, alone: true, abilities: [ability("charge"), ability("gore")] });
    const want = calcFightPoints(level, d) * G("CALC_DANGER")[d].aloneShare * (level <= 9 ? G("CALC_LONE_SMALL_PARTY").share : 1);
    if (Math.abs(r.price - want) > want * 0.02) bad.push([d, a, level, r.price, want]);
  }
  return { pass: bad.length === 0, bad };
});

record("CALC-CASTER-01", "a spellcaster leans on Magic; everyone else has less Magic than Defense", () => {
  const caster = calcEnemy({ level: 10, archetype: "controller", spellcaster: true }).stats;
  const others = ARCHETYPES.map((a) => calcEnemy({ level: 10, archetype: a }).stats);
  return { pass: caster.magic > caster.attack && others.every((s) => s.magic < s.defense), caster };
});

record("CALC-GEAR-TWEAK-01", "gear adds in full, and both gear and tweaks change the price", () => {
  const plain = calcEnemy({ level: 18, archetype: "bruiser" });
  const geared = calcEnemy({ level: 18, archetype: "bruiser", gear: { attack: 10, defense: 8 } });
  const tweaked = calcEnemy({ level: 18, archetype: "bruiser", tweaks: { health: 1.2 } });
  return { pass: geared.stats.attack === plain.stats.attack + 10 && geared.stats.defense === plain.stats.defense + 8 && geared.price > plain.price && tweaked.price > plain.price && !tweaked.errors.length };
});

record("CALC-RULES-01", "breaking a rule is reported: tweak over 20%, area attack on a normal, too many abilities, unknown labels", () => {
  const e = (o) => calcEnemy(Object.assign({ level: 10, archetype: "bruiser" }, o)).errors.length;
  const heavy = ability("charge");
  return { pass: e({ tweaks: { attack: 1.3 } }) === 1 && e({ abilities: [ability("ground_slam")] }) === 1 && e({ dangerClass: "elite", abilities: [ability("ground_slam")] }) === 0 && e({ abilities: [heavy, heavy, heavy] }) === 1 && e({ archetype: "leader" }) === 1 && e({ dangerClass: "epic" }) === 1 && e({ alone: true }) === 0 && e({}) === 0 };
});

record("CALC-ABILITY-PRICE-01", "only the best ability counts in full; untested kinds are reported, never priced at zero in silence", () => {
  const group = G("calcAbilityGroup");
  const base = calcEnemy({ level: 18, archetype: "bruiser" }).price;
  const with_ = (ids) => calcEnemy({ level: 18, archetype: "bruiser", abilities: ids.map(ability) });
  const one = with_(["charge"]).price / base, two = with_(["charge", "maul"]).price / base;
  const summon = with_(["burrow_call"]);
  return { pass: Math.abs(one - 1.2) < 1e-9 && Math.abs(two - 1.25) < 1e-9 && summon.unpriced.length === 1 && group(ability("bite")) === "basic" && group(ability("howl")) === "utility" && group(ability("gore")) === "afflicting" && group(ability("ground_slam")) === "area", one, two, unpriced: summon.unpriced };
});

record("CALC-ACCURACY-PRICE-01", "an attack's Accuracy bonus costs 2% a point up to 20%, on top of its normal price", () => {
  const cost = G("calcAbilityCost");
  const got = [cost(ability("quick_stab")), cost(ability("precise_shot")), cost({ dmgMult: 1.2, accBonus: 15 }), cost({ dmgMult: 1.2, accBonus: -5 }), cost(ability("maul"))].map((v) => Math.round(v * 100));
  return { pass: got.join() === "6,40,20,0,20", got };
});

record("CALC-POINTS-SPLIT-01", "normal fights have more points from level 6; elites and bigger keep the old totals", () => {
  const at = (d) => [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15, 16, 25].map((L) => Math.round(calcFightPoints(L, d) * 10) / 10).join();
  const got = { normal: at("normal"), elite: at("elite"), boss: at("boss"), world: at("world_boss") };
  const old = [13, 15, 17, 24, 35, 40, 55, 55, 70, 75, 85, 85, 95, 95, 100, 100], times = (m) => old.map((v) => Math.round(v * m * 10) / 10).join();
  return { pass: got.normal === "13,15,17,24,35,45,60,60,80,85,90,90,100,100,110,110" && got.elite === times(1.2) && got.boss === times(1.4) && got.world === times(1.6), got };
});

record("CALC-COMPANION-01", "companions match the plan's level 10 examples", () => {
  const pick = (a) => { const c = calcCompanion(a, 10); return [c.health, c.attack, c.defense].join("/"); };
  const got = { allrounder: pick("allrounder"), tank: pick("tank"), striker: pick("striker") };
  return { pass: got.allrounder === "104/46/38" && got.tank === "146/30/57" && got.striker === "73/70/27", got };
});

record("CALC-SOLITARY-01", "a normal enemy that always fights alone costs 65% of its level's points, never gets weaker, and pays for it", () => {
  const bad = [];
  for (const a of ARCHETYPES) for (const level of [1, 3, 5, 8, 12, 18, 25]) {
    const plain = calcEnemy({ level, archetype: a, abilities: [ability("maul")] });
    const solo = calcEnemy({ level, archetype: a, abilities: [ability("maul")], alone: true });
    const target = calcFightPoints(level, "normal") * 0.65;
    const priceOk = plain.price >= target ? solo.price === plain.price : Math.abs(solo.price - target) < target * 0.03;
    const statsOk = solo.stats.health >= plain.stats.health && solo.stats.attack >= plain.stats.attack && solo.stats.attack <= Math.round(plain.stats.attack * 1.3);
    if (!priceOk || !statsOk || Math.abs(solo.rewardMult - solo.price / plain.price) > 1e-9) bad.push([a, level, plain, solo]);
  }
  return { pass: bad.length === 0, bad: bad.slice(0, 2) };
});

// The first nine enemies Tyler approved (28 Dec 2026). Lowest and highest
// level, then health/attack/defense/magic/accuracy/agility/speed and price at
// each, without gear, from the Director's list. Brown Bear's high end rose
// with the normal points on 30 Dec 2026: it fights alone, at 65% of them.
const FIRST_NINE = {
  brownBear: ["tank", [4, 52, 24, 16, 10, 8, 3, 3, 18.7], [25, 822, 82, 32, 19, 18, 12, 12, 71.5]],
  cave_scorpion: ["assassin", [1, 11, 25, 7, 4, 9, 7, 9, 13.4], [30, 52, 93, 17, 10, 22, 19, 21, 31.1]],
  imperial_road_bandit: ["tank", [4, 52, 24, 16, 10, 8, 3, 3, 18.7], [10, 79, 35, 21, 12, 11, 6, 6, 20.3]],
  mourningSpirit: ["controller", [1, 22, 11, 9, 22, 7, 5, 5, 13.8], [30, 98, 42, 25, 69, 20, 17, 17, 31.8]],
  roadside_lookout: ["artillery", [3, 16, 33, 7, 4, 11, 5, 4, 13.7], [9, 26, 48, 9, 6, 14, 7, 6, 15.2]],
  skeleton: ["bruiser", [1, 28, 21, 9, 6, 7, 4, 4, 14.4], [30, 125, 89, 25, 15, 20, 16, 16, 36.7]],
  street_bandit: ["skirmisher", [1, 18, 20, 8, 5, 7, 8, 8, 12.4], [10, 37, 39, 13, 8, 11, 12, 12, 17.1]],
  timberWolf: ["skirmisher", [1, 18, 20, 8, 5, 7, 8, 8, 11.7], [25, 69, 71, 20, 12, 18, 18, 18, 20.1]],
  wildBoar: ["bruiser", [1, 28, 21, 9, 6, 7, 4, 4, 14.4], [25, 108, 77, 23, 14, 18, 14, 14, 25.5]],
};

// The other 43 normal enemies that can appear by level 5 (30 Dec 2026).
const BY_LEVEL_FIVE = `stoneback_beetle mirrorfish gloomhawk ridgeback_boar veilwing plainswolf vampire_turned zombie blackBear giantRat
  wildcat baboon marshCrocodile valdrekKethLarva rauThaulnMaur rauThaulnRavek lesserElemental homunculus lesserThuelnMaur
  tribal_initiate desert_tribal_fighter junior_merchant_guard caravan_guard fedahl_recruit bahrun_sailor farahl_scout ramahsi_bowman khandari_infantryman street_ruffian petty_cutpurse
  roadside_bandit street_thug market_cutpurse legion_recruit ferratum_infantryman agilum_scout aqualis_sailor junior_city_watchman market_watchman road_warden militia_volunteer rural_militia_fighter independent_scout`.split(/\s+/);
// Normal enemies that first appear at level 6 or later and had a legal kit.
const AFTER_LEVEL_FIVE = "razorback frostWolf ashWolf emeraldWolf duneWolf caveRat lynx chimpanzee riverCrocodile giantSerpent youngAkharu rauThaulnVaelin rauThaulnVoreth rootSulDaun armoredSulKeth restlessDead runicServitor timberThuelnMaur caravan_sellsword tribal_hunter city_watchman veteran_merchant_guard veteran_fedahl bandit_lookout bandit_cutthroat highway_cutthroat caravan_ambusher ferratum_veteran ingenum_field_engineer gradus_veteran legion_hound harbor_watchman veteran_city_guard road_convoy_guard contract_marksman".split(" ");

// ---- step 2: the engine uses it ----
const B = sb.BESTIARY;
const build = G("buildFightCreature");
const live = Object.assign({}, B.youngAkharu, { chart: undefined }); // an enemy still on its typed-in stats
const charted = Object.assign({}, live, { chart: {} });

const BIG = Object.keys(B).filter((id) => (B[id].dangerClass || "normal") !== "normal" && !B[id].scriptedOnly && !B[id].friendly);

record("BIG-ROSTER-01", "all 132 elites, bosses and world bosses build from the calculator at their lowest and highest level, with legal archetypes and tweaks", () => {
  const bad = [];
  for (const id of BIG) for (const level of B[id].levelRange) {
    const t = B[id], r = calcEnemy({ level, dangerClass: t.dangerClass, archetype: t.chart.archetype, tweaks: t.chart.tweaks, spellcaster: t.spellcaster, abilities: (t.actives || []).map(ability), passives: t.passives });
    const errors = r.errors.filter((e) => !/active abilities; the most/.test(e)); // ability counts wait for Tyler
    if (errors.length || !(r.price > 0) || t.archetype !== t.chart.archetype) bad.push([id, level, errors, r.price]);
  }
  return { pass: BIG.length === 132 && bad.length === 0, n: BIG.length, bad };
});

record("BIG-KIT-PRICE-01", "a big enemy's price follows the damage its kit does in an average turn; acting twice a turn costs more", () => {
  const kit = G("calcKitFactor"), k = (ids, L = 20) => kit(ids.map(ability), L);
  const twice = calcEnemy({ level: 20, dangerClass: "boss", archetype: "tank", flurry: true }).price / calcEnemy({ level: 20, dangerClass: "boss", archetype: "tank" }).price;
  const got = { none: k([]), heavy: k(["maul"]), area: k(["ground_slam"]), areaAlone: k(["ground_slam"], 2), twoAreas: k(["ground_slam", "tail_sweep"]), twice };
  return { pass: got.none === 1 && got.heavy > 1 && got.heavy < 1.2 && got.area > 1.3 && got.areaAlone < 1.1 && got.twoAreas > got.area && Math.abs(twice - Math.SQRT2) < 1e-9, got };
});

record("BIG-LONE-HEALTH-01", "a lone elite or bigger never loses more than a few percent of its Health by levelling up", () => {
  const drops = [];
  for (const id of BIG) {
    if (B[id].spawnGroup !== "solitary") continue;
    let last = 0;
    for (let level = B[id].levelRange[0]; level <= B[id].levelRange[1]; level++) {
      const hp = build(B[id], level, null, id).hp;
      if (hp < last * 0.95) drops.push([id, level, last, hp]);
      last = hp;
    }
  }
  return { pass: drops.length === 0, drops: drops.slice(0, 6) };
});

record("BIG-ENDS-UP-ALONE-01", "a squad's elite that nobody could join is sized for the whole fight; one with company isn't", () => {
  const S = sb.makePlayer("warrior", 20); G("setForcedAmbushState")("none");
  const saved = G("rollEncounterGroup");
  const run = (list) => { G("globalThis").__list = list; G("rollEncounterGroup = () => __list"); G("startCombat")(S, "veiled_executor", 20); const c = S.combat.enemies[0].creatureObj; S.combat = null; return c; };
  let alone, joined;
  try { alone = run([{ id: "veiled_executor", dangerClass: "elite" }]); joined = run([{ id: "veiled_executor", dangerClass: "elite" }, { id: "contract_marksman", dangerClass: "normal" }]); }
  finally { G("globalThis").__saved = saved; G("rollEncounterGroup = __saved"); }
  const price = G("calcCreaturePrice")(alone, 20), want = calcFightPoints(20, "elite") * G("CALC_DANGER").elite.aloneShare;
  return { pass: alone.hp > joined.hp * 1.5 && Math.abs(price - want) < want * 0.02, alone: alone.hp, joined: joined.hp, price, want };
});

record("STEP2-CHART-FIELD-01", "a bestiary entry gets calculator stats only if it has a `chart` field: 87 normals and every elite, boss and world boss outside scripted fights", () => {
  const old = build(live, 12, null, "youngAkharu"), now = build(charted, 12, null, "youngAkharu");
  const want = calcEnemy({ level: 12, archetype: "bruiser", alone: true, abilities: live.actives.map(ability) }).stats;
  const users = Object.keys(B).filter((id) => B[id].chart);
  return { pass: users.sort().join() === Object.keys(FIRST_NINE).concat(BY_LEVEL_FIVE, AFTER_LEVEL_FIVE, BIG).sort().join() && old.hp !== now.hp && now.hp === want.health && now.atk === want.attack && now.magic === want.magic, users, now: now.hp, want: want.health };
});

record("STEP2-REWARD-01", "XP rises with a solitary enemy's extra strength; everyone else's is unchanged", () => {
  const xp = G("xpFromKill");
  const strong = build(charted, 12, null, "youngAkharu"), old = build(live, 12, null, "youngAkharu");
  return { pass: old.rewardMult === undefined && xp({ level: 12 }, old) === 36 && strong.rewardMult > 1 && xp({ level: 12 }, strong) === Math.round(36 * strong.rewardMult), mult: strong.rewardMult };
});

// ---- step 3: real enemies ----
record("STEP3-FIRST-NINE-01", "the first nine enemies match the approved list, break no rule and have no unpriced ability", () => {
  const bad = [];
  for (const [id, [archetype, low, high]] of Object.entries(FIRST_NINE)) {
    const t = B[id];
    if (t.levelRange.join() !== [low[0], high[0]].join()) bad.push([id, "levels", t.levelRange]);
    for (const row of [low, high]) {
      const c = build(Object.assign({}, t, { equipment: undefined }), row[0], null, id);
      const r = calcEnemy({ level: row[0], archetype, spellcaster: t.spellcaster, alone: t.spawnGroup === "solitary", abilities: t.actives.map(ability) });
      const got = [c.level, c.hp, c.atk, c.def, c.magic, c.acc, c.agi, c.spd, Math.round(r.price * 10) / 10];
      if (got.join() !== row.join() || c.archetype !== archetype || r.errors.length || r.unpriced.length) bad.push([id, got, row, r.errors, r.unpriced]);
    }
  }
  const bearFrom = [3, 4].map((L) => G("isLevelEligibleForCreature")(L, B.brownBear.spawnRarity, B.brownBear.levelRange, B.brownBear.unlockLevel)).join();
  return { pass: bad.length === 0 && bearFrom === "false,true", bad, bearFrom };
});

record("CALC-PASSIVE-PRICE-01", "passives cost 0, 10 or 20%, at most 20% together; healing only when alone; unmeasured ones are reported", () => {
  const cost = G("calcPassiveCost"), total = G("calcPassivePrice");
  const base = { level: 12, archetype: "bruiser", abilities: [ability("maul")] };
  const plain = calcEnemy(base).price;
  const share = (passives, more) => Math.round(100 * (calcEnemy(Object.assign({}, base, more, { passives })).price / plain - 1) * 1.2);
  const got = {
    tiers: [cost("cornered"), cost("prepared_opening"), cost("adaptive_carapace"), cost("black_ichor"), cost("black_ichor", true)].join(),
    capped: total(["adaptive_carapace", "prepared_opening"]), onTop: [share(["cornered"]), share(["prepared_opening"]), share(["adaptive_carapace", "dominance"])].join(),
    unpriced: calcEnemy(Object.assign({}, base, { passives: ["reassemble", "leader_nonsense", "cornered"] })).unpriced.join(),
  };
  const E = G("ENEMY_ABILITIES"), ids = Object.values(G("CALC_PASSIVE_PRICES")).flatMap((x) => x.ids);
  const bad = ids.filter((id, i) => !E[id] || E[id].type !== "passive" || ids.indexOf(id) !== i);
  // The engine reads the same price off a built creature.
  const c = build(B.rural_militia_fighter, 10, null, "x"), price0 = G("calcCreaturePrice")(Object.assign({}, c, { passives: [], actives: ["maul"] }), 10);
  const price1 = G("calcCreaturePrice")(Object.assign({}, c, { passives: ["prepared_opening"], actives: ["maul"] }), 10);
  return { pass: got.tiers === "0,0.1,0.2,0,0.2" && got.capped === 0.2 && got.onTop === "0,10,20" && got.unpriced === "reassemble,leader_nonsense" && bad.length === 0 && Math.abs(price1 / price0 - 1.3 / 1.2) < 1e-9, got, bad };
});

record("STEP3-BY-LEVEL-FIVE-01", "the 43 enemies that appear by level 5 and the 35 that appear later break no rule and have no unpriced ability or passive", () => {
  const bad = [];
  for (const id of BY_LEVEL_FIVE.concat(AFTER_LEVEL_FIVE)) for (const level of B[id].levelRange) {
    const t = B[id], r = calcEnemy({ level, archetype: t.chart.archetype, tweaks: t.chart.tweaks, spellcaster: t.spellcaster, alone: t.spawnGroup === "solitary", abilities: (t.actives || []).map(ability), passives: t.passives });
    if (r.errors.length || r.unpriced.length || !(t.actives || []).length) bad.push([id, level, r.errors, r.unpriced]);
  }
  return { pass: BY_LEVEL_FIVE.length === 43 && AFTER_LEVEL_FIVE.length === 35 && bad.length === 0, bad };
});

record("LONE-PLAYER-POINTS-01", "a lone normal enemy above the player's level is only built up as far as the player's fight points allow", () => {
  const over = [];
  for (const L of [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 22, 25]) for (const id of Object.keys(B)) {
    const t = B[id];
    if (!t.chart || (t.dangerClass || "normal") !== "normal" || (t.spawnGroup || "solitary") !== "solitary") continue;
    for (const up of L <= 3 ? [0] : [0, 1, 2, 3]) {
      if (L + up < t.levelRange[0] || L + up > t.levelRange[1]) continue;
      const S = sb.makePlayer("warrior", L); G("setForcedAmbushState")("none"); G("startCombat")(S, id, L + up);
      const price = G("calcCreaturePrice")(S.combat.enemies[0].creatureObj, L);
      // Its plain, unsized self may already cost more; a leader always appears.
      const plain = calcEnemy({ level: L + up, playerLevel: L, archetype: t.chart.archetype, tweaks: t.chart.tweaks, abilities: (t.actives || []).map(ability), passives: t.passives }).price;
      if (price > Math.max(plain * 1.06, calcFightPoints(L, "normal"))) over.push([id, L, up, Math.round(price)]);
    }
  }
  return { pass: over.length === 0, over: over.slice(0, 8) };
});

record("MAGE-CHART-01", "random enemy mages use the calculator, attack with Magic, and fit the player's fight points at every level", () => {
  const bad = [], spread = {};
  for (let L = 1; L <= 25; L++) for (let i = 0; i < 25; i++) {
    const m = G("generateEnemyMage")("sanguivorum", 1, L);
    const want = calcEnemy({ level: m.level, playerLevel: L, archetype: "artillery", spellcaster: true, alone: true }).stats;
    const price = G("calcCreaturePrice")(m, L);
    if (m.hp !== want.health || m.magic !== want.magic || m.def !== want.defense || !m.spellcaster || price > calcFightPoints(L, "normal") || (L <= 3 && m.level > L)) bad.push([L, m.level, m.hp, price]);
    if (m.level === L) spread[L] = m.magic;
  }
  return { pass: bad.length === 0 && spread[25] > 2 * spread[4], bad: bad.slice(0, 5) };
});

record("STEP3-MILITIA-CALLS-01", "militia calls stay inside the group limit and the fight's points, and bring one at most", () => {
  const over = [], most = {};
  for (const [id, call] of [["militia_volunteer", "sang_iag_call_for_help"], ["rural_militia_fighter", "sang_iag_rally_the_locals"]]) for (const L of [1, 3, 5, 8, 12]) {
    if (L < B[id].levelRange[0]) continue;
    const S = sb.makePlayer("warrior", L); G("setForcedAmbushState")("none"); G("startCombat")(S, id, Math.min(L, B[id].levelRange[1]));
    let came = 0;
    for (let i = 0; i < 6; i++) { const n = S.combat.enemies.length; G("resolveEnemySummon")(S, Math.min(L, B[id].levelRange[1]), ability(call).summon, call, "x", S.combat.enemies[0].creatureObj); came += S.combat.enemies.length - n; }
    const cost = S.combat.enemies.reduce((sum, e) => sum + G("calcCreaturePrice")(e.creatureObj, L), 0);
    if (S.combat.enemies.length > G("maxGroupSizeForLevel")(L) || came > 1 || (came && cost > calcFightPoints(L, "normal") + 1e-9)) over.push([id, L, S.combat.enemies.length, came, cost]);
    most[`${id}/${L}`] = came;
  }
  return { pass: over.length === 0 && most["militia_volunteer/1"] === 0 && most["militia_volunteer/3"] === 0, over, most };
});

record("STEP3-CASTER-01", "a spellcaster's hits use Magic, not Attack; other enemies still use Attack", () => {
  const power = G("effectiveEnemyAtk");
  const at = (id) => { const c = build(B[id], 10, null, id); return [power({ combat: { enemies: [{ creatureObj: c, alive: true, hp: c.hp }], activeIndex: 0 } }, c), c]; };
  const [spirit, s] = at("mourningSpirit"), [boar, b] = at("wildBoar");
  return { pass: spirit === s.magic && s.magic > s.atk && boar === b.atk, spirit, magic: s.magic, atk: s.atk, boar };
});

record("STEP3-FRONT-ROW-01", "a tank by its new archetype is placed before other enemies, including one merged from an old archetype", () => {
  const merged = Object.assign({}, B.wildBoar, { archetype: "juggernaut", chart: { archetype: "tank" } });
  const wolf = { creatureObj: build(B.timberWolf, 8, null, "timberWolf") };
  const tanks = [build(B.imperial_road_bandit, 8, null, "imperial_road_bandit"), build(merged, 8, null, "wildBoar")].map((creatureObj) => ({ creatureObj }));
  G("assignEnemyFormationPositions")([wolf, ...tanks]);
  return { pass: tanks[0].position === "F2" && tanks[1].position === "F1" && wolf.position === "F3", got: [wolf, ...tanks].map((e) => e.position) };
});

record("STEP3-BACK-ROW-01", "ranged and spell enemies start in the back row, even alone; a melee enemy gets the front whatever the order", () => {
  const rows = (...ids) => { const g = ids.map((id) => ({ creatureObj: build(B[id], 8, null, id) })); G("assignEnemyFormationPositions")(g); return g.map((e) => e.position).join(); };
  const got = {
    alone: rows("roadside_lookout"), spirits: rows("mourningSpirit", "mourningSpirit"),
    mixed: rows("roadside_lookout", "imperial_road_bandit"),
    fourRanged: rows("roadside_lookout", "roadside_lookout", "roadside_lookout", "roadside_lookout", "imperial_road_bandit"),
    fourMelee: rows("timberWolf", "timberWolf", "timberWolf", "timberWolf", "roadside_lookout"),
  };
  const want = { alone: "B2", spirits: "B2,B1", mixed: "B2,F2", fourRanged: "B2,B1,B3,F1,F2", fourMelee: "F2,F1,F3,B2,B1" };
  return { pass: JSON.stringify(got) === JSON.stringify(want), got };
});

record("STEP3-SCORPION-LIMIT-01", "never more than two Cave Scorpions, whether one leads or a Greater Dhulorvae does; Quick Stab gives +3 Accuracy", () => {
  const most = {};
  for (const leader of ["cave_scorpion", "greaterDhulorvae"]) for (const L of [8, 12, 18, 25]) for (let i = 0; i < 200; i++) {
    const n = G("rollEncounterGroup")(leader, L, L).filter((m) => m.id === "cave_scorpion").length;
    most[leader] = Math.max(most[leader] || 0, n);
  }
  return { pass: most.cave_scorpion === 2 && most.greaterDhulorvae === 2 && ability("quick_stab").accBonus === 3, most };
});

record("STEP3-LOW-LEVEL-01", "at levels 1-3 no enemy is above the player's level, in any place; from level 4 it can be up to 3 above", () => {
  const over = [], top = {};
  for (const L of [1, 2, 3, 4]) for (let i = 0; i < 400; i++) { const r = G("rollEncounterLevel")(L); top[L] = Math.max(top[L] || 0, r); if (L < 4 && r > L) over.push([L, r]); }
  const lifted = [];
  const tags = G("TERRAIN_TAGS"), places = G("LOCATIONS");
  for (const [key, place] of Object.entries(places)) for (const L of [1, 2, 3]) for (let level = 1; level <= L; level++) {
    const pool = G("creaturesForTags")(tags[place.terrain] || [], place.nation).filter((id) => !B[id].requiresHostility);
    for (const id of pool.length ? G("creaturesEligibleAtLevel")(pool, level) : []) if (build(B[id], level, null, id).level > L) lifted.push([key, L, level, id]);
  }
  return { pass: over.length === 0 && top[4] === 7 && lifted.length === 0, over: over.slice(0, 2), top, lifted: lifted.slice(0, 5), n: lifted.length };
});

// A made-up pack, so these don't depend on live enemies' stats.
for (const a of ARCHETYPES) for (const d of ["normal", "elite", "boss"]) {
  B[`calc_test_${d}_${a}`] = { name: `${d} ${a}`, chart: {}, dangerClass: d, archetype: a, spawnRarity: "common", levelRange: [1, 30], spawnGroup: "pack", faction: "wild", group: "calc_test", actives: ["maul"], passives: [], tags: [] };
}
const roll = (id, level, playerLevel) => G("rollEncounterGroup")(id, level, playerLevel);
const price = (id, level, playerLevel) => G("calcCreaturePrice")(build(B[id], level, null, id), playerLevel);

record("STEP2-FIGHT-POINTS-01", "a fight never costs more than its points unless the leader alone does, and a full fight can't fit one more enemy", () => {
  const bad = [];
  let full = 0;
  for (const d of ["normal", "elite", "boss"]) for (const level of [1, 4, 6, 10, 12, 18, 25]) for (let i = 0; i < 40; i++) {
    const lead = `calc_test_${d}_${ARCHETYPES[i % 6]}`;
    const group = roll(lead, level, level);
    const points = calcFightPoints(level, d), total = group.reduce((s, m) => s + price(m.id, level, level), 0);
    if (total > points + 1e-6 && group.length > 1) bad.push(["over", d, level, total, points]);
    if (group[0].id !== lead) bad.push(["leader missing", d, level]);
    if (!group.isLightEncounter && group.length < G("maxGroupSizeForLevel")(level)) {
      full++;
      const cheapest = Math.min(...ARCHETYPES.map((a) => price(`calc_test_normal_${a}`, level, level)));
      if (total + cheapest <= points) bad.push(["stopped early", d, level, total, points]);
    }
  }
  return { pass: bad.length === 0 && full > 0, bad: bad.slice(0, 3), full };
});

record("STEP2-PLAYER-LEVEL-01", "points come from the player's level: the same enemies bring fewer friends to a lower-level player", () => {
  const avg = (playerLevel) => { let n = 0; for (let i = 0; i < 200; i++) n += roll("calc_test_normal_bruiser", 15, playerLevel).length; return n / 200; };
  const low = avg(12), high = avg(18);
  return { pass: low < high, low, high };
});

record("STEP2-GROUP-LIMIT-01", "group limits: 1 at levels 1-2, 2 at 3-5, 3 at 6-9, 4 at 10-11, 5 from 12", () => {
  const cap = G("maxGroupSizeForLevel");
  const got = [1, 2, 3, 5, 6, 9, 10, 11, 12, 25].map(cap).join();
  return { pass: got === "1,1,2,2,3,3,4,4,5,5", got };
});

record("STEP2-FALLEN-01", "a fallen mercenary has no Resolve and is targeted most; companions keep 3 and sit in between", () => {
  const resolve = G("fadingResolveFor"), weight = G("fadingTargetWeightFor");
  return { pass: resolve("mercenary") === 0 && resolve("companion") === 3 && resolve(undefined) === 0 && weight("mercenary") === 0.6 && weight("companion") === 0.35 };
});

for (const r of ledger) {
  console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.code}  ${r.description}`);
  if (!r.pass) console.log(`  detail: ${JSON.stringify(r.detail)}`);
}
const passed = ledger.filter((r) => r.pass).length;
console.log(`RESULT: ${passed}/${ledger.length}`);
process.exitCode = passed === ledger.length ? 0 : 1;
