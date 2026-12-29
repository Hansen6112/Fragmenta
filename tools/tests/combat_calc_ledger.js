// Combat design plan, step 1 (28 Dec 2026): js/data/combatcalc.js, the
// calculator that turns labels into stats and a price. Plain Node ledger.
const fs = require("fs");
const path = require("path");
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

record("CALC-LONE-01", "every lone elite, boss and world boss is priced at its level's full points", () => {
  const bad = [];
  for (const d of ["elite", "boss", "world_boss"]) for (const a of ARCHETYPES) for (const level of [6, 10, 16, 25, 30]) {
    const r = calcEnemy({ level, dangerClass: d, archetype: a, alone: true, abilities: [ability("charge"), ability("gore")] });
    const want = calcFightPoints(level, d);
    if (Math.abs(r.price - want) > want * 0.01) bad.push([d, a, level, r.price, want]);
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
  return { pass: e({ tweaks: { attack: 1.3 } }) === 1 && e({ abilities: [ability("ground_slam")] }) === 1 && e({ dangerClass: "elite", abilities: [ability("ground_slam")] }) === 0 && e({ abilities: [heavy, heavy, heavy] }) === 1 && e({ archetype: "leader" }) === 1 && e({ dangerClass: "epic" }) === 1 && e({ alone: true }) === 1 && e({}) === 0 };
});

record("CALC-ABILITY-PRICE-01", "only the best ability counts in full; untested kinds are reported, never priced at zero in silence", () => {
  const group = G("calcAbilityGroup");
  const base = calcEnemy({ level: 18, archetype: "bruiser", dangerClass: "elite" }).price;
  const with_ = (ids) => calcEnemy({ level: 18, archetype: "bruiser", dangerClass: "elite", abilities: ids.map(ability) });
  const one = with_(["charge"]).price / base, two = with_(["charge", "maul"]).price / base;
  const summon = with_(["burrow_call"]);
  return { pass: Math.abs(one - 1.2) < 1e-9 && Math.abs(two - 1.25) < 1e-9 && summon.unpriced.length === 1 && group(ability("bite")) === "basic" && group(ability("howl")) === "utility" && group(ability("gore")) === "afflicting" && group(ability("ground_slam")) === "area", one, two, unpriced: summon.unpriced };
});

record("CALC-COMPANION-01", "companions match the plan's level 10 examples", () => {
  const pick = (a) => { const c = calcCompanion(a, 10); return [c.health, c.attack, c.defense].join("/"); };
  const got = { allrounder: pick("allrounder"), tank: pick("tank"), striker: pick("striker") };
  return { pass: got.allrounder === "104/46/38" && got.tank === "146/30/57" && got.striker === "73/70/27", got };
});

record("CALC-INERT-01", "no engine file uses the calculator yet, so no live fight can change (step 2 replaces this test)", () => {
  const dir = path.join(__dirname, "../../js/engine");
  const users = fs.readdirSync(dir).filter((f) => /\bcalc(Enemy|Companion|Threat|FightPoints)\b/.test(fs.readFileSync(path.join(dir, f), "utf8")));
  return { pass: users.length === 0, users };
});

for (const r of ledger) {
  console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.code}  ${r.description}`);
  if (!r.pass) console.log(`  detail: ${JSON.stringify(r.detail)}`);
}
const passed = ledger.filter((r) => r.pass).length;
console.log(`RESULT: ${passed}/${ledger.length}`);
process.exitCode = passed === ledger.length ? 0 : 1;
