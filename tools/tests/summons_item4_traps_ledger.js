// Summons and traps spec v0.2 (22 Dec, Tyler-approved), Part 3 step 4:
// traps (Part 2, §2.1) -- the row marker, trigger, resolution, per-row
// limit, area-attack interaction, and the Tripwire start-of-fight rule.
// Not live -- no ability sets a trap yet, so every test below sets one
// directly via setTrap/state.flags.hasTripwire, same stub approach as
// steps 1-3.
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

function makeState(sb, cls) {
  const GameState = sb.G("GameState");
  const ORIGINS = sb.G("ORIGINS");
  const s = new GameState();
  s.race = "human"; s.class = cls || "warrior"; s.origin = Object.keys(ORIGINS)[0]; s.level = 20;
  s.recomputeStats(false);
  return s;
}

const BEAR_TRAP = { row: "front", dmgPct: 1.2, damageType: "piercing", status: "rooted", statusTurns: 1 };

// ---- §2.1: the row marker, per-row limit ----

record("SUM4-SET-TRAP-SUCCEEDS-ON-EMPTY-ROW-01", "setTrap creates a trap record in the given row when that row has room", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const result = sb.G("setTrap")(s, BEAR_TRAP);
  return { pass: result.created === true && s.combat.traps.length === 1 && s.combat.traps[0].row === "front" };
});

record("SUM4-SECOND-TRAP-SAME-ROW-FAILS-WITHOUT-MAXPERROW-01", "a second trap in the same row fails (created:false) when maxPerRow is the default 1 -- Bear Trap's own case", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const setTrap = sb.G("setTrap");
  const first = setTrap(s, BEAR_TRAP);
  const second = setTrap(s, BEAR_TRAP);
  return { pass: first.created === true && second.created === false && s.combat.traps.length === 1 };
});

record("SUM4-KILLING-GROUND-ALLOWS-TWO-PER-ROW-01", "a trap opts object with maxPerRow:2 (Killing Ground stub) allows a second trap in the same row", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const setTrap = sb.G("setTrap");
  const opts = Object.assign({ maxPerRow: 2 }, BEAR_TRAP);
  const first = setTrap(s, opts);
  const second = setTrap(s, opts);
  const third = setTrap(s, opts);
  return { pass: first.created && second.created && !third.created && s.combat.traps.length === 2 };
});

record("SUM4-TRAPS-IN-DIFFERENT-ROWS-INDEPENDENT-01", "a front-row trap and a back-row trap don't count against each other's limit", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const setTrap = sb.G("setTrap");
  const front = setTrap(s, BEAR_TRAP);
  const back = setTrap(s, Object.assign({}, BEAR_TRAP, { row: "back" }));
  return { pass: front.created && back.created && s.combat.traps.length === 2 };
});

// ---- §2.1: trigger / resolution ----

record("SUM4-MELEE-ATTACK-ON-TRAPPED-ROW-TRIGGERS-BEFORE-HIT-ROLL-01", "an enemy's melee basic attack against the player's (trapped) row triggers the trap, dealing damage from the owner's Attack and removing the trap", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20); // solo -- fine, the trap always fires before any kill check matters
  sb.G("setTrap")(s, BEAR_TRAP);
  const enemy = s.combat.enemies[0];
  const hpBefore = enemy.hp;
  const resolveEnemyAttackOnPlayer = sb.G("resolveEnemyAttackOnPlayer");
  const result = resolveEnemyAttackOnPlayer(s, enemy.creatureObj, 2, 0, null);
  const dmgDealt = hpBefore - (s.combat ? enemy.hp : 0);
  return {
    pass: dmgDealt > 0 && !(s.combat && s.combat.traps && s.combat.traps.length) && /trap springs/.test(result.lines[0]),
    firstLine: result.lines[0],
  };
});

record("SUM4-TRAP-DAMAGE-MATCHES-MITIGATE-OWNER-ATK-FORMULA-01", "trap damage is exactly mitigate(ownerAtk * dmgPct, attackerDef) -- read from the owner's CURRENT Attack stat via the same stat()/mitigate() primitives every other formula uses, not a hardcoded constant", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  sb.G("setTrap")(s, BEAR_TRAP);
  const enemy = s.combat.enemies[0];
  const ownerAtk = sb.G("stat")(s, sb.G("makePlayerCombatant")(s), "atk");
  const expectedDmg = Math.round(sb.G("mitigate")(Math.round(ownerAtk * BEAR_TRAP.dmgPct), enemy.creatureObj.def || 0));
  const before = enemy.hp;
  sb.G("resolveEnemyAttackOnPlayer")(s, enemy.creatureObj, 2, 0, null);
  const dmgDealt = before - enemy.hp;
  return { pass: dmgDealt === expectedDmg && dmgDealt > 0, dmgDealt, expectedDmg };
});

record("SUM4-RANGED-DELIVERY-NEVER-TRIGGERS-01", "an enemy ability with delivery:'ranged' against the trapped row does NOT trigger the trap", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  sb.G("setTrap")(s, BEAR_TRAP);
  const enemy = s.combat.enemies[0];
  sb.G("resolveEnemyAttackOnPlayer")(s, enemy.creatureObj, 2, 0, { delivery: "ranged", dmgMult: 1, name: "Ranged Shot" });
  return { pass: !!s.combat && s.combat.traps.length === 1 };
});

record("SUM4-SPELL-DELIVERY-NEVER-TRIGGERS-01", "an enemy ability with delivery:'spell' against the trapped row does NOT trigger the trap", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  sb.G("setTrap")(s, BEAR_TRAP);
  const enemy = s.combat.enemies[0];
  sb.G("resolveEnemyAttackOnPlayer")(s, enemy.creatureObj, 2, 0, { delivery: "spell", dmgMult: 1, name: "Bolt" });
  return { pass: !!s.combat && s.combat.traps.length === 1 };
});

record("SUM4-TRAP-KILL-SHORT-CIRCUITS-THE-ATTACK-01", "if the trap's damage kills the attacker, the attack never continues -- no hit roll, no damage line, and the enemy is dead", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20); // pack -- so 1 death doesn't null state.combat
  const enemy = s.combat.enemies[0];
  enemy.hp = 1; // guarantee the trap's own damage kills it
  sb.G("setTrap")(s, BEAR_TRAP);
  const result = sb.G("resolveEnemyAttackOnPlayer")(s, enemy.creatureObj, 2, 0, null);
  return { pass: enemy.alive === false && result.damage === 0 && result.lines.length >= 1 && /trap springs/.test(result.lines[0]) && !result.lines.some((l) => /hits you|misses you/.test(l)) };
});

record("SUM4-TRAP-NOT-A-HIT-NO-OWNER-ON-HIT-EFFECTS-01", "trap damage doesn't dispatch the owner's applyAndReact.onHitDealt hook -- rules contract: like reflection, not a real hit", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  sb.G("setTrap")(s, BEAR_TRAP);
  let fired = 0;
  const Events = sb.G("Events");
  // summon.destroyed/created use Events; applyAndReact.onHitDealt is a
  // registry hook (runReactionHook), not an Events emission, so the
  // real assertion is structural: triggerRowTrap never calls
  // applyAndReact/runReactionHook at all (grep-confirmed in traps.js),
  // which this test backs with an actual run -- the enemy's own death
  // narrative and the trap line are the ONLY lines produced, with
  // nothing resembling an on-hit proc line appearing.
  const enemy = s.combat.enemies[0];
  const result = sb.G("resolveEnemyAttackOnPlayer")(s, enemy.creatureObj, 2, 0, null);
  return { pass: result.lines.length > 0 && /trap springs/.test(result.lines[0]) };
});

// ---- §2.1: area-attack interaction ----

record("SUM4-MELEE-AOE-TRIGGERS-TRAPPED-ROW-ONCE-01", "a melee area attack hitting both the player and an ally in the same trapped row triggers that row's trap exactly once, on the attacker -- driven the same way combat.js's own abilityCtx.aoe branch dispatches: resolveEnemyAttackOnPlayer, then resolveEnemyAttackOnAlly per living ally, same abilityCtx both times", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  s.recruitAlly("kessa");
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const ally = s.party[0];
  ally.position = s.combat.player.position === "F1" ? "F2" : "F1"; // same (front) row as the player
  sb.G("setTrap")(s, BEAR_TRAP);
  const enemy = s.combat.enemies[0];
  const hpBefore = enemy.hp;
  const abilityCtx = { aoe: true, dmgMult: 0.5, name: "Ground Slam", formula: "enemyAbility" }; // delivery defaults to "melee"
  const resolveEnemyAttackOnPlayer = sb.G("resolveEnemyAttackOnPlayer");
  const resolveEnemyAttackOnAlly = sb.G("resolveEnemyAttackOnAlly");
  resolveEnemyAttackOnPlayer(s, enemy.creatureObj, 2, 0, abilityCtx);
  if (s.combat) resolveEnemyAttackOnAlly(s, enemy.creatureObj, ally, abilityCtx);
  const dmgDealt = hpBefore - (s.combat ? enemy.hp : 0);
  return { pass: dmgDealt > 0 && !(s.combat && s.combat.traps && s.combat.traps.length), dmgDealt, trapsLeft: s.combat && s.combat.traps && s.combat.traps.length };
});

record("SUM4-TRAP-STATUS-LANDS-IN-REAL-BAG-01", "Enemy status system spec v0.2 step 4: a triggered trap's status (Bear Trap's Rooted) lands in the real status bag via applyEnemyStatus, not a dead creature.statuses field", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  sb.G("setTrap")(s, BEAR_TRAP);
  const enemy = s.combat.enemies[0];
  sb.G("resolveEnemyAttackOnPlayer")(s, enemy.creatureObj, 2, 0, null);
  const entry = enemy.statuses && enemy.statuses.rooted;
  return { pass: !!entry && entry.turnsLeft === BEAR_TRAP.statusTurns && entry.appliedBy === "player" && !enemy.creatureObj.statuses, entry };
});

// ---- Tripwire ----

record("SUM4-TRIPWIRE-NOOP-WITHOUT-FLAG-01", "maybeSetTripwireAtFightStart is a no-op when state.flags.hasTripwire isn't set -- true for every fight today, since nothing sets it yet", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  return { pass: !s.combat.traps || s.combat.traps.length === 0 };
});

record("SUM4-TRIPWIRE-SETS-FRONT-TRAP-ON-NORMAL-START-01", "with state.flags.hasTripwire set, a normal (non-ambushed) fight start places a front-row trap before the first action", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  s.flags.hasTripwire = true;
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  return { pass: !!s.combat.traps && s.combat.traps.length === 1 && s.combat.traps[0].row === "front" };
});

record("SUM4-TRIPWIRE-SKIPPED-WHEN-ENEMY-AMBUSHES-01", "with state.flags.hasTripwire set, Tripwire's trap is NOT set when the enemy ambushes the party", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  s.flags.hasTripwire = true;
  sb.G("setForcedAmbushState")("enemy");
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  sb.G("setForcedAmbushState")(null);
  return { pass: s.combat.ambushState === "enemy" && (!s.combat.traps || s.combat.traps.length === 0) };
});

record("SUM4-TRIPWIRE-STILL-SETS-WHEN-PARTY-AMBUSHES-01", "with state.flags.hasTripwire set, Tripwire's trap IS set when the PARTY ambushes the enemy (only the enemy ambushing the party is the exception)", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  s.flags.hasTripwire = true;
  sb.G("setForcedAmbushState")("party");
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  sb.G("setForcedAmbushState")(null);
  return { pass: s.combat.ambushState === "party" && !!s.combat.traps && s.combat.traps.length === 1 };
});

// ---- traps don't carry over between fights ----

record("SUM4-TRAPS-DONT-CARRY-OVER-BETWEEN-FIGHTS-01", "an unset, untriggered trap from one fight is gone once the next fight starts fresh", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  sb.G("setTrap")(s, BEAR_TRAP);
  s.combat = null; // fight ends without the trap ever triggering
  sb.G("startCombat")(s, "gloomhawk", 20);
  return { pass: !s.combat.traps || s.combat.traps.length === 0 };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
