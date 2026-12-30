// Shared enemy passives (30 Dec 2026): js/engine/enemypassives.js, one check
// per passive on the 24 normal enemies, plus damage reduction against allies.
// Each one runs the real enemy action / player attack / ally attack.
const { buildSandbox } = require("../sim/sim_common.js");
const sb = buildSandbox(true);
const { G, BESTIARY: B } = sb;

const ledger = [];
function record(code, description, fn) {
  let pass = false, detail = null;
  try { const r = fn(); pass = !!(r && r.pass); detail = r; } catch (e) { detail = { error: e.stack.split("\n").slice(0, 3).join(" | ") }; }
  ledger.push({ code, description, pass, detail });
}

// A live fight against `ids`, with one mercenary-like ally that can't die.
function fight(ids, { level = 12, own = {} } = {}) {
  const S = sb.makePlayer("warrior", level);
  sb.buildLegalParty(S, level, sb.gearFor);
  const saved = {};
  for (const id of ids) if (!saved[id]) { saved[id] = B[id]; B[id] = Object.assign({}, B[id], own); }
  sb.setSpawnMode && sb.setSpawnMode("asSpawned");
  G("setForcedAmbushState")("none");
  G("startCombat")(S, ids[0], level);
  const first = S.combat.enemies[0];
  S.combat.enemies.length = 1;
  for (const id of ids.slice(1)) {
    const c = G("buildFightCreature")(B[id], level, null, id);
    S.combat.enemies.push(Object.assign({}, first, { creatureObj: c, hp: c.hp, maxHp: c.hp, alive: true, abilityCooldowns: {}, passiveOnceFlags: {}, selfBuffs: [], statuses: {} }));
  }
  for (const id in saved) B[id] = saved[id];
  G("assignEnemyFormationPositions")(S.combat.enemies);
  S.combat.activeIndex = 0;
  S.health = S.maxHealth = 1e6;
  for (const a of S.party) { a.health = a.maxHealth = 1e6; }
  for (const e of S.combat.enemies) { e.hp = e.maxHp = 1e6; }
  return S;
}
const player = (S) => G("makePlayerCombatant")(S);
const allyOf = (S) => G("makeAllyCombatant")(S.party[0]);
const mult = (S, target) => G("enemyPassiveDamageMult")(S, S.combat.enemies[0], target);
const close = (a, b) => Math.abs(a - b) < 1e-9;
const slot = (S) => S.combat.enemies[0];

// Runs one action with `ability` as the only one the enemy has.
function act(id, ability, own = {}) {
  const S = fight([id], { own: Object.assign({ actives: [ability] }, own) });
  const before = S.health + S.party.reduce((sum, a) => sum + a.health, 0);
  const c = slot(S).creatureObj, was = { def: c.def || 0, dr: c.dmgReduction || 0, agi: c.agi || 0 };
  G("globalThis.__ac = attackConnects; attackConnects = () => true");
  let r; try { r = G("resolveEnemyAction")(S, c, 1, 0); } finally { G("attackConnects = globalThis.__ac"); }
  const hurt = before - (S.health + S.party.reduce((sum, a) => sum + a.health, 0));
  return { hurt, def: c.def - was.def, dr: (c.dmgReduction || 0) - was.dr, agi: c.agi - was.agi, lines: r.lines };
}

record("GUARD-AND-ATTACK-01", "a normal enemy's guard, brace or dodge comes with a basic attack in the same turn", () => {
  const got = {};
  got.stance = act("city_watchman", "guarded_stance"); got.brace = act("ferratum_infantryman", "ferratum_brace"); got.dodge = act("rauThaulnVoreth", "veilstep");
  const pass = Object.values(got).every((g) => g.hurt > 5 && / and attacks\./.test(g.lines[0])) && close(got.stance.dr, 0.2) && got.brace.def === 8 && got.dodge.agi === 20;
  return { pass, got };
});

record("GUARD-AND-ATTACK-02", "elites guard and attack too; abilities that aim or give orders still spend the turn, and scripted enemies are left alone", () => {
  const rule = G("enemyGuardsAndAttacks"), a = (id) => G("getEnemyAbility")(id);
  const n = B.city_watchman, elite = B.mercenary_veteran;
  const yes = ["guarded_stance", "ferratum_brace", "phase_shift", "guard_protocol", "steady_the_line"].filter((id) => !rule(n, a(id)));
  const no = ["howl", "focused_rally", "calculated_preparation", "sang_iag_take_aim", "sang_sec_crowd_control", "maul", "savage_rush"].filter((id) => rule(n, a(id)));
  return { pass: !yes.length && !no.length && rule(elite, a("guarded_stance")) && !rule(B.dregnar_ashvein, a("guarded_stance")), yes, no };
});

record("PASSIVE-PACK-01", "pack bonuses grow with living packmates, stop at their limit, and vanish when the pack dies", () => {
  const got = {};
  for (const id of ["timberWolf", "giantRat", "baboon"]) {
    const S = fight([id, id, id, id, id]);
    const read = () => { G("prepareEnemyPassiveAttack")(S, slot(S).creatureObj, null); const m = slot(S).passiveAttackMods; return [Math.round(m.atkPct * 100), m.acc]; };
    const full = read(); S.combat.enemies[4].alive = S.combat.enemies[3].alive = S.combat.enemies[2].alive = false;
    const two = read(); S.combat.enemies[1].alive = false;
    got[id] = [full, two, read()].join("/");
  }
  const S = fight(["timberWolf", "timberWolf", "timberWolf"]); const c = slot(S).creatureObj;
  G("prepareEnemyPassiveAttack")(S, c, null);
  const attackRises = close(G("effectiveEnemyAtk")(S, c), c.atk * 1.06);
  return { pass: attackRises && JSON.stringify(got) === JSON.stringify({ timberWolf: "12,0/3,0/0,0", giantRat: "0,3/0,1/0,0", baboon: "12,0/4,0/0,0" }), got, attackRises };
});

record("PASSIVE-CONDITIONAL-01", "extra damage against bleeding, weakened or healthy targets works on the player and on allies", () => {
  const got = {};
  const check = (id, before, after) => { for (const who of ["player", "ally"]) { const S = fight([id]); const T = who === "ally" ? allyOf(S) : player(S); before(S, who); const a = mult(S, T); after(S, who); got[`${id}/${who}`] = `${a}>${Math.round(mult(S, T) * 100) / 100}`; } };
  const put = (key) => (S, who) => { (who === "ally" ? (S.party[0].statuses = S.party[0].statuses || {}) : S.combat.player.playerStatuses)[key] = { name: key, turnsLeft: 2 }; };
  check("direWolf", put("slowed"), put("bleed"));
  check("wildcat", () => {}, put("slowed"));
  check("chimpanzee", () => {}, put("slowed"));
  check("panther", (S, who) => { if (who === "ally") S.party[0].health = 5e5; else S.health = 5e5; }, (S, who) => { if (who === "ally") S.party[0].health = 1e6; else S.health = 1e6; });
  const want = { direWolf: "1>1.2", wildcat: "1>1.15", chimpanzee: "1>1.15", panther: "1>1.2" };
  return { pass: Object.entries(got).every(([k, v]) => v === want[k.split("/")[0]]), got };
});

record("PASSIVE-PURSUIT-01", "Relentless Pursuit adds 3% a hit up to 15%, and starts over on a new target", () => {
  const S = fight(["duneWolf"]); const T = player(S); const seen = [];
  for (let i = 0; i < 7; i++) { seen.push(Math.round(mult(S, T) * 100)); G("noteEnemyPassiveHit")(S, slot(S), T, 10); }
  const other = mult(S, allyOf(S)); G("noteEnemyPassiveHit")(S, slot(S), allyOf(S), 10);
  return { pass: seen.join() === "100,103,106,109,112,115,115" && other === 1 && mult(S, T) === 1, seen };
});

record("PASSIVE-FIRST-ATTACK-01", "Ambush adds 20% damage to the first attack only", () => {
  const got = ["duskWolf", "market_cutpurse", "highway_cutthroat", "contract_blade"].map((id) => { const S = fight([id]); const c = slot(S).creatureObj; slot(S).firstActiveUsed = false; return [G("firstAttackPassiveBonus")(S, c).dmgMultBonus, G("firstAttackPassiveBonus")(S, c).dmgMultBonus].join(); });
  return { pass: got.every((g) => g === "1.2,1"), got };
});

record("PASSIVE-AFTER-SHIFT-01", "Blink Predator and Tunnel Hunter boost only the next attack after their shift", () => {
  const got = {};
  for (const [id, shift] of [["rauThaulnMaur", "phase_shift"], ["rauThaulnRavek", "tunnel_shift"]]) {
    const S = fight([id]); const c = slot(S).creatureObj; const spd = c.spd; const read = (ctx) => { G("prepareEnemyPassiveAttack")(S, c, ctx); const m = slot(S).passiveAttackMods; return `${Math.round(m.atkPct * 100)}/${m.acc}`; };
    got[id] = [read(null), read({ id: shift, dmgMult: 0 }), `spd+${c.spd - spd}`, read(null), read(null)].join(" ");
  }
  return { pass: got.rauThaulnMaur === "0/0 0/0 spd+0 15/5 0/0" && got.rauThaulnRavek === "0/0 0/0 spd+10 15/0 0/0", got };
});

record("PASSIVE-CAMOUFLAGE-01", "Forest Camouflage: -10 Accuracy for the first attack against it, whoever makes it", () => {
  const S = fight(["emeraldWolf"]); const c = slot(S).creatureObj; const a = G("effectiveEnemyAgility")(slot(S));
  G("allyAggressiveAction")(S, S.party[0]); const b = G("effectiveEnemyAgility")(slot(S));
  const S2 = fight(["emeraldWolf"]); G("playerAttack")(S2); const c2 = S2.combat.enemies[0].creatureObj;
  return { pass: a === c.agi + 10 && b <= c.agi && c2.attackedOnce === true, a, b, agi: c.agi };
});

record("PASSIVE-TUNNEL-FIGHTER-01", "Tunnel Fighter: +5 Agility at the start, gone after two rounds", () => {
  const S = fight(["caveRat"]); const e = slot(S), c = e.creatureObj; const plain = G("buildFightCreature")(B.caveRat, 12, null, "caveRat").agi;
  const seen = [c.agi - plain]; for (let i = 0; i < 2; i++) { G("tickEnemyPassives")(S, e); seen.push(c.agi - plain); }
  return { pass: seen[0] === 5 && seen[2] === 0, seen };
});

// Counts over many tries; 2000 tries puts the bounds about five standard
// deviations away.
record("PASSIVE-MELEE-REACTION-01", "Winter Coat chills and Ash Hide burns about 1 in 5 melee attackers, player or ally, and never a ranged one", () => {
  const got = {};
  for (const [id, status] of [["frostWolf", "chilled"], ["ashWolf", "burning"]]) for (const who of ["player", "ally"]) for (const delivery of ["melee", "ranged"]) {
    const S = fight([id]); let n = 0; const T = who === "ally" ? allyOf(S) : player(S);
    for (let i = 0; i < 2000; i++) { const bag = who === "ally" ? (S.party[0].statuses = {}) : (S.combat.player.playerStatuses = {}); G("enemyMeleeHitReaction")(S, slot(S), T, delivery); if (bag[status]) n++; }
    got[`${id}/${who}/${delivery}`] = n / 2000;
  }
  return { pass: Object.entries(got).every(([k, v]) => (k.endsWith("ranged") ? v === 0 : v > 0.155 && v < 0.245)), got };
});

record("PASSIVE-INSIGHT-01", "Draconic Insight: the third use of the same ability on it does 20% less; basic attacks never do", () => {
  const S = fight(["youngSkrelDrak"]); const c = slot(S).creatureObj; const hit = (key) => G("applyEnemyIncomingPassives")(S, c, 100, { physical: true, abilityKey: key });
  const got = [hit("player:maul"), hit("player:maul"), hit("player:maul"), hit("player:other"), hit(null), hit(null), hit(null)];
  return { pass: got.join() === "100,100,80,100,100,100,100", got };
});

record("PASSIVE-ILLUSION-01", "Illusory Form: about 15% of hits from the player and allies pass through it", () => {
  const S = fight(["rauThaulnVoreth"]); let n = 0;
  for (let i = 0; i < 2000; i++) if (G("enemyPassiveEvades")(slot(S))) n++;
  let through = 0; for (let i = 0; i < 400; i++) if (G("allyAggressiveAction")(S, S.party[0]).join(" ").includes("never quite there")) through++;
  let mine = 0; for (let i = 0; i < 300 && S.combat; i++) { S.combat.activeIndex = 0; if (G("playerAttack")(S).join(" ").includes("never quite there")) mine++; }
  return { pass: n > 230 && n < 370 && through > 5 && mine > 5, rate: n / 2000, through, mine };
});

record("PASSIVE-FORM-01", "Elemental Form: switches every 2 rounds; second form takes 25% less physical damage and deals 15% less", () => {
  const S = fight(["lesserElemental"]); const e = slot(S), c = e.creatureObj; const seen = [];
  for (let i = 0; i < 5; i++) { const take = (physical) => G("applyEnemyIncomingPassives")(S, c, 100, { physical, abilityKey: null }); seen.push([take(true), take(false), mult(S, player(S))].join("/")); G("tickEnemyPassiveForms")(e); }
  return { pass: seen.join(" ") === "100/100/1 100/100/1 75/100/0.85 75/100/0.85 100/100/1", seen };
});

record("PASSIVE-BONES-01", "Reinforced Bones: 25% more Defense above half Health, against the player and allies", () => {
  const S = fight(["armoredSulKeth"]); const e = slot(S), c = e.creatureObj; const read = () => [G("effectiveEnemyDefense")(S, c), G("stat")(S, G("findEnemyCombatant")(S, c), "def")].map((v) => Math.round((v / c.def) * 100)).join();
  const high = read(); e.hp = e.maxHp * 0.5; return { pass: high === "125,125" && read() === "100,100", high, low: read() };
});

record("PASSIVE-REGRET-01", "Lingering Regret: a hit cuts the target's Attack by 10%, and it's still there on their next turn", () => {
  const S = fight(["restlessDead"]); const got = {};
  for (const who of ["player", "ally"]) {
    const T = who === "ally" ? allyOf(S) : player(S); const atk = () => G("stat")(S, T, "atk"); const before = atk();
    G("noteEnemyPassiveHit")(S, slot(S), T, 10);
    if (who === "ally") G("tickAllyStatuses")(S, S.party[0]); else G("tickPlayerStatuses")(S);
    const during = atk(); if (who === "ally") G("tickAllyStatuses")(S, S.party[0]); else G("tickPlayerStatuses")(S);
    got[who] = [during / before, atk() / before];
  }
  return { pass: Object.values(got).every(([d, a]) => Math.abs(d - 0.9) < 0.02 && a === 1), got };
});

record("ATTACK-PENALTY-01", "Disarm takes 10% of the target's Attack and the flat penalties take their number, from the player and allies alike", () => {
  const got = {};
  const want = { disarm_swipe: "10%", weapon_hook: 8, sabotaging_bolt: 8, sang_sec_crowd_control: 8, sang_iag_disabling_slice: 8, sang_sec_boarding_hook: 10, sang_sec_checkpoint_suppression: 10, sang_iag_entangling_net: 5 };
  for (const id of Object.keys(want)) for (const who of ["player", "ally"]) {
    const S = fight(["wildBoar"]), T = who === "ally" ? allyOf(S) : player(S), atk = () => G("stat")(S, T, "atk"), before = atk(), inflict = G("getEnemyAbility")(id).inflict;
    if (who === "ally") G("applyAbilityInflictOnAlly")(S.party[0], inflict, "x"); else G("applyAbilityInflict")(S, inflict, "x");
    const lost = before - atk(); got[`${id}/${who}`] = want[id] === "10%" ? Math.abs(lost / before - 0.1) < 0.02 : lost === want[id];
  }
  return { pass: Object.values(got).every(Boolean), got };
});

record("PASSIVE-HOMUNCULUS-01", "Homunculus is immune to venom, bleeding and fear, and has no leftover passive", () => ({ pass: B.homunculus.statusImmune.join() === "bleed,fear,venom" && !B.homunculus.passives, got: B.homunculus.statusImmune }));

record("PASSIVE-KEEN-SENSES-01", "Keen Senses: the party can't ambush its group", () => {
  const detect = G("(function(v){ ambushDetectChance = v == null ? function(){return 0} : function(){return v} })"); detect(1);
  const tries = (ids) => { const S = fight(ids); G("setForcedAmbushState")(null); let n = 0; for (let i = 0; i < 200; i++) if (G("determineAmbushState")(S, S.combat.enemies) === "party") n++; return n; };
  const got = [tries(["timberWolf"]), tries(["wildBoar"])]; detect(null);
  return { pass: got[0] === 0 && got[1] > 100, got };
});

record("PASSIVE-ARMOR-ALLIES-01", "damage reduction counts against allies' hits as well as the player's", () => {
  const avg = (passives) => { const S = fight(["wildBoar"], { own: { passives } }); const e = slot(S); sb.seedRandom(7); for (let i = 0; i < 400; i++) G("allyAggressiveAction")(S, S.party[0]); return 1e6 - e.hp; };
  const ratio = avg(["thick_hide_2"]) / avg([]);
  return { pass: ratio > 0.77 && ratio < 0.83, ratio };
});

record("PASSIVE-BIGGER-ON-01", "elites and bigger use the shared passives too; scripted enemies are left alone", () => {
  const ids = Object.keys(B).filter((id) => (B[id].dangerClass || "normal") !== "normal");
  const live = ids.filter((id) => ["packCount", "independentMissChance", "periodicFormToggle", "onActiveUse", "consecutiveSameTarget", "bonusVsStatus"].some((t) => G("liveEnemyPassives")(B[id], t).length));
  return { pass: ids.length > 100 && ["elderRauThaulnMaur", "elderRauThaulnRavek", "elderRauThaulnVoreth", "elemental", "mountainLion"].every((id) => live.includes(id)) && !live.some((id) => B[id].scriptedOnly), live };
});

const failed = ledger.filter((l) => !l.pass);
for (const l of ledger) console.log(`${l.pass ? "PASS" : "FAIL"}  ${l.code}  ${l.description}${l.pass ? "" : `\n  detail: ${JSON.stringify(l.detail)}`}`);
console.log(`\nRESULT: ${ledger.length - failed.length}/${ledger.length}`);
if (failed.length) process.exitCode = 1;
