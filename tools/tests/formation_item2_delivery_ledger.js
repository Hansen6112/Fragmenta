// Formation/Ambush spec v0.1 step 2 (18 Dec handoff): the `delivery`
// field (melee/ranged/spell) and the rule that a ranged/spell attack
// never triggers a melee reaction (Riposte/Barbed Hide/Quills/Crystal
// Hide's reflect/Powdered Wings/Residual Memory/Countering Guard/Arena
// Riposte/Arena Counter). Plain Node ledger (no Playwright) -- requires
// the real sandboxed engine via sim_common.js's buildSandbox, same
// pattern as every other sim-backed ledger this engagement has used.
const { buildSandbox } = require("../sim/sim_common.js");

const ledger = [];
function record(code, description, fn) {
  let passed = false, errors = 0, detail = null;
  try {
    const ok = fn();
    passed = ok && typeof ok === "object" && "pass" in ok ? !!ok.pass : !!ok;
    detail = ok;
  } catch (e) {
    errors++;
    detail = { error: e.message, stack: (e.stack || "").split("\n").slice(0, 5).join(" / ") };
  }
  ledger.push({ code, description, pass: passed && errors === 0, errors, detail });
}

function dummyCreature(passives) {
  return { id: "test_dummy", name: "Test Dummy", hp: 999, atk: 20, def: 0, spd: 1, acc: 1, agi: 1, archetype: null, dangerClass: "normal", passives: passives || [] };
}
function makeCharacter(sb, cls, opts) {
  const GameState = sb.G("GameState");
  const ORIGINS = sb.G("ORIGINS");
  const s = new GameState();
  s.race = "human"; s.class = cls; s.origin = Object.keys(ORIGINS)[0]; s.level = 20;
  if (opts && opts.isMage) { s.flags.isMage = true; s.primaryElement = opts.primaryElement || "fire"; }
  s.recomputeStats(false);
  return s;
}

// ---- declarative delivery ----

record("FORM2-PLAYER-DELIVERY-MELEE-01", "playerBasicAttackDelivery is melee for a non-Mage class", () => {
  const sb = buildSandbox(true);
  const s = makeCharacter(sb, "warrior");
  const playerBasicAttackDelivery = sb.G("playerBasicAttackDelivery");
  return { pass: playerBasicAttackDelivery(s) === "melee" };
});

record("FORM2-PLAYER-DELIVERY-SPELL-01", "playerBasicAttackDelivery is spell for a Mage/Bruise with a primary element", () => {
  const sb = buildSandbox(true);
  const s = makeCharacter(sb, "mage", { isMage: true, primaryElement: "fire" });
  const playerBasicAttackDelivery = sb.G("playerBasicAttackDelivery");
  return { pass: playerBasicAttackDelivery(s) === "spell" };
});

record("FORM2-ALLY-ENEMY-DELIVERY-DEFAULT-01", "allyBasicAttackDelivery is always melee today; enemyBasicAttackDelivery falls back to melee with no creature.delivery, and reads it when present", () => {
  const sb = buildSandbox(true);
  const allyBasicAttackDelivery = sb.G("allyBasicAttackDelivery");
  const enemyBasicAttackDelivery = sb.G("enemyBasicAttackDelivery");
  const ally = { name: "Kessa" };
  const plainCreature = dummyCreature([]);
  const taggedCreature = Object.assign(dummyCreature([]), { delivery: "ranged" });
  return {
    pass: allyBasicAttackDelivery(ally) === "melee" && enemyBasicAttackDelivery(plainCreature) === "melee" && enemyBasicAttackDelivery(taggedCreature) === "ranged",
  };
});

// FORM2-ACTION-DELIVERY-TACTICS-01 (removed, Tier 1 item 1, 24 Dec): the
// old Decoy/Ambush/Disarm tactics this test covered are gone. Their
// class-tree replacements (Skirmisher's Decoy, Lancer's Disarm) -- and
// every other roll-based tree active in the game -- don't declare a
// `delivery` field at all yet (flagged to Tyler separately: this is a
// pre-existing gap across all 63 tree actives, not specific to this
// removal, so it isn't fixed here).

record("FORM2-ACTION-DELIVERY-ELEMENTS-01", "Every pipelined element ability declares delivery: spell", () => {
  const sb = buildSandbox(true);
  const ELEMENT_ABILITIES = sb.G("ELEMENT_ABILITIES");
  const pipelined = Object.entries(ELEMENT_ABILITIES).filter(([, def]) => def.action && def.action.elementOnHit);
  return { pass: pipelined.length > 0 && pipelined.every(([, def]) => def.action.delivery === "spell"), count: pipelined.length };
});

// ---- live rule: melee reactions never fire off a ranged/spell attack ----

record("FORM2-RIPOSTE-WARRIOR-TRIGGERS-BARBED-HIDE-01", "A Warrior's Riposte (melee) still triggers Barbed Hide's reflect, unchanged", () => {
  const sb = buildSandbox(true);
  const s = makeCharacter(sb, "warrior");
  const startCombat = sb.G("startCombat");
  const rollPlayerDamage = sb.G("rollPlayerDamage");
  startCombat(s, dummyCreature(["barbed_hide"]), 20);
  // Seeded so the dummy's own counter-swing (part of the same round,
  // unrelated to the mechanic under test) lands the same way in both
  // this test and its Mage sibling below -- an unseeded run occasionally
  // changed health for that unrelated reason and made this flaky, not
  // the gate itself.
  sb.seedRandom(1);
  const before = s.health;
  rollPlayerDamage(s, s.combat.enemies[0].creatureObj);
  return { pass: s.health < before, before, after: s.health };
});

record("FORM2-RIPOSTE-MAGE-SKIPS-BARBED-HIDE-01", "A Mage's Riposte (spell) no longer triggers Barbed Hide's reflect", () => {
  const sb = buildSandbox(true);
  const s = makeCharacter(sb, "mage", { isMage: true, primaryElement: "fire" });
  const startCombat = sb.G("startCombat");
  const rollPlayerDamage = sb.G("rollPlayerDamage");
  startCombat(s, dummyCreature(["barbed_hide"]), 20);
  sb.seedRandom(1); // see the Warrior sibling's own note just above
  const before = s.health;
  rollPlayerDamage(s, s.combat.enemies[0].creatureObj);
  return { pass: s.health === before, before, after: s.health };
});

record("FORM2-ARENA-RIPOSTE-WARRIOR-BASIC-ATTACK-01", "A Warrior's basic attack (melee) still triggers Arena Riposte, unchanged", () => {
  const sb = buildSandbox(true);
  const s = makeCharacter(sb, "warrior");
  const startCombat = sb.G("startCombat");
  const playerAttack = sb.G("playerAttack");
  startCombat(s, dummyCreature(["sang_sec_arena_riposte"]), 20);
  const ctx = s.combat.enemies[0].creatureObj;
  ctx.arenaRiposte = true; // the creature's own basic_attack action flag, not a passive id -- see pipeline.js's action.arenaRiposte gate
  // The arenaRiposte gate lives on the ACTION, not the creature; the real
  // trigger point is action.arenaRiposte on basic_attack itself, set per
  // arena encounter (engine/arena.js). Forcing it directly here isolates
  // just the isPhysical gate this step adds, without building a whole
  // arena encounter.
  const origGetActionDef = sb.G("getActionDef");
  const ctxWindow = sb.G("window");
  ctxWindow.getActionDef = (id) => (id === "basic_attack" ? Object.assign({}, origGetActionDef(id), { arenaRiposte: true }) : origGetActionDef(id));
  sb.seedRandom(1); // same reason as the Riposte pair's own note above
  const before = s.health;
  playerAttack(s);
  ctxWindow.getActionDef = origGetActionDef;
  return { pass: s.health < before, before, after: s.health };
});

record("FORM2-ARENA-RIPOSTE-MAGE-BASIC-ATTACK-SKIPPED-01", "A Mage's basic attack (spell) no longer triggers Arena Riposte, even with action.arenaRiposte set", () => {
  const sb = buildSandbox(true);
  const s = makeCharacter(sb, "mage", { isMage: true, primaryElement: "fire" });
  const startCombat = sb.G("startCombat");
  const playerAttack = sb.G("playerAttack");
  startCombat(s, dummyCreature(["sang_sec_arena_riposte"]), 20);
  const origGetActionDef = sb.G("getActionDef");
  const ctxWindow = sb.G("window");
  ctxWindow.getActionDef = (id) => (id === "basic_attack" ? Object.assign({}, origGetActionDef(id), { arenaRiposte: true }) : origGetActionDef(id));
  sb.seedRandom(1); // same reason as the Riposte pair's own note above
  const before = s.health;
  playerAttack(s);
  ctxWindow.getActionDef = origGetActionDef;
  return { pass: s.health === before, before, after: s.health };
});

record("FORM2-COUNTERING-GUARD-ELEMENT-ABILITY-SKIPPED-01", "An element ability's own cast (always a spell) no longer triggers Countering Guard", () => {
  const sb = buildSandbox(true);
  const s = makeCharacter(sb, "mage", { isMage: true, primaryElement: "fire" });
  const startCombat = sb.G("startCombat");
  const useElementAbility = sb.G("useElementAbility");
  startCombat(s, dummyCreature(["countering_guard"]), 20);
  sb.seedRandom(1); // same reason as the Riposte pair's own note above
  const before = s.health;
  useElementAbility(s, "fire");
  return { pass: s.health === before, before, after: s.health };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
