// Formation/Ambush spec v0.2 (18 Dec handoff), step 6, Part 2: the
// three encounter states (neither surprised, party ambushes, enemy
// ambushes), the surprise round, and the three placeholder hooks
// (ambush.beAmbushedChance/detectChance/slipCaughtChance). "Step 6 is
// live only for confirmed ambusher creatures" doesn't apply the way
// steps 4/5's own "not live" caveat did -- enemy-ambush (the 5%
// baseline, since no `ambusher` tag is loaded yet) genuinely rolls
// inside every real startCombat call today; party-ambush is the part
// that's unreachable in live play (ambush.detectChance is always 0,
// no Scouting rank exists). Plain Node ledger (no Playwright) --
// requires the real sandboxed engine via sim_common.js's buildSandbox.
//
// buildSandbox() itself now defaults every sandbox to
// setForcedAmbushState("none") at construction (tools/sim/sim_common.js),
// protecting every OTHER pre-existing frozen/seeded ledger from this
// feature's Math.random() consumption. Tests in this file that want
// the real roll path call setForcedAmbushState(null) explicitly first
// to opt back in -- see each test's own comment for why.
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

// Same algorithm sim_common.js/seed_rng.js already use -- lets this file
// predict exact draw values for a hand-picked seed instead of guessing.
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function firstDraw(seed) { return mulberry32(seed)(); }
function findSeed(predicate, limit) {
  for (let seed = 1; seed <= limit; seed++) if (predicate(firstDraw(seed))) return seed;
  throw new Error("no seed found in range");
}
const SEED_BELOW_5PCT = findSeed((v) => v < 0.05, 5000);
const SEED_ABOVE_5PCT = findSeed((v) => v >= 0.05, 5000);

// ---- isAmbusher / enemyGroupHasAmbusher: always false today, no
// BESTIARY entry sets .ambusher anywhere -- same "wired for a future
// source, nothing sets it yet" shape as isConcealed/isMultiPositionEntity ----

record("FORM6-ISAMBUSHER-DEFAULT-FALSE-01", "a real spawned creature is never an ambusher today -- nothing in BESTIARY sets .ambusher", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.G("startCombat")(s, "mirrorfish", 20);
  const isAmbusher = sb.G("isAmbusher");
  return { pass: isAmbusher(s.combat.enemies[0].creatureObj) === false && isAmbusher(null) === false && isAmbusher(undefined) === false };
});

record("FORM6-ISAMBUSHER-RESPECTS-THE-FLAG-01", "a creature object with .ambusher set IS reported as an ambusher -- the hook itself works, nothing just sets it yet", () => {
  const sb = buildSandbox(true);
  const isAmbusher = sb.G("isAmbusher");
  return { pass: isAmbusher({ ambusher: true }) === true && isAmbusher({ ambusher: false }) === false && isAmbusher({}) === false };
});

record("FORM6-ENEMYGROUPHASAMBUSHER-01", "enemyGroupHasAmbusher is true iff any member of the group is an ambusher", () => {
  const sb = buildSandbox(true);
  const enemyGroupHasAmbusher = sb.G("enemyGroupHasAmbusher");
  const noAmbushers = [{ creatureObj: { ambusher: false } }, { creatureObj: {} }];
  const oneAmbusher = [{ creatureObj: {} }, { creatureObj: { ambusher: true } }];
  return { pass: enemyGroupHasAmbusher(noAmbushers) === false && enemyGroupHasAmbusher(oneAmbusher) === true && enemyGroupHasAmbusher([]) === false && enemyGroupHasAmbusher(null) === false };
});

// ---- the three placeholder hooks ----

record("FORM6-AMBUSHBEAMBUSHEDCHANCE-BASELINE-01", "ambush.beAmbushedChance is 5% for a group with no ambusher-tagged member", () => {
  const sb = buildSandbox(true);
  const ambushBeAmbushedChance = sb.G("ambushBeAmbushedChance");
  return { pass: ambushBeAmbushedChance([{ creatureObj: {} }]) === 0.05 && ambushBeAmbushedChance([]) === 0.05 };
});

record("FORM6-AMBUSHBEAMBUSHEDCHANCE-AMBUSHER-TAGGED-01", "ambush.beAmbushedChance rises to 15% the moment any member of the group is ambusher-tagged", () => {
  const sb = buildSandbox(true);
  const ambushBeAmbushedChance = sb.G("ambushBeAmbushedChance");
  return { pass: ambushBeAmbushedChance([{ creatureObj: {} }, { creatureObj: { ambusher: true } }]) === 0.15 };
});

record("FORM6-AMBUSHDETECTCHANCE-ALWAYS-ZERO-01", "ambush.detectChance is 0 today -- no Scouting rank, no gear effect registers to it yet, so party-ambush is unreachable in live play", () => {
  const sb = buildSandbox(true);
  const ambushDetectChance = sb.G("ambushDetectChance");
  const s = makeState(sb);
  return { pass: ambushDetectChance(s) === 0 && ambushDetectChance(null) === 0 };
});

record("FORM6-AMBUSHSLIPCAUGHTCHANCE-01", "ambush.slipCaughtChance is the spec's 25% placeholder", () => {
  const sb = buildSandbox(true);
  const ambushSlipCaughtChance = sb.G("ambushSlipCaughtChance");
  return { pass: ambushSlipCaughtChance() === 0.25 };
});

// ---- determineAmbushState: the limits, checked before any roll, so
// no seeding needed for these three ----

record("FORM6-DETERMINE-WORLD-BOSS-NEVER-AMBUSHES-01", "a world_boss-class roster always resolves to 'none', regardless of the roll -- the spec's own limit, checked first", () => {
  const sb = buildSandbox(true);
  sb.G("setForcedAmbushState")(null); // opt back into the real roll path
  const determineAmbushState = sb.G("determineAmbushState");
  const enemies = [{ creatureObj: { dangerClass: "world_boss", ambusher: true } }];
  // Even an ambusher-tagged world boss (15% own chance) still resolves
  // to "none" -- the exclusion doesn't care what beAmbushedChance would
  // have been.
  const results = new Set();
  for (let seed = 1; seed <= 20; seed++) { sb.seedRandom(seed); results.add(determineAmbushState(null, enemies, null)); }
  return { pass: results.size === 1 && results.has("none") };
});

record("FORM6-DETERMINE-ROOM-OVERRIDE-NONE-WINS-01", "a dungeon room's ambush:'none' override wins even over an ambusher-tagged pack", () => {
  const sb = buildSandbox(true);
  sb.G("setForcedAmbushState")(null);
  const determineAmbushState = sb.G("determineAmbushState");
  const enemies = [{ creatureObj: { ambusher: true } }];
  sb.seedRandom(SEED_BELOW_5PCT); // would otherwise roll "enemy"
  return { pass: determineAmbushState(null, enemies, "none") === "none" };
});

record("FORM6-DETERMINE-ROOM-OVERRIDE-ENEMY-FORCES-IT-01", "a dungeon room's ambush:'enemy' override forces 'enemy' without consuming a roll", () => {
  const sb = buildSandbox(true);
  sb.G("setForcedAmbushState")(null);
  const determineAmbushState = sb.G("determineAmbushState");
  sb.seedRandom(SEED_ABOVE_5PCT); // would otherwise roll "none"
  return { pass: determineAmbushState(null, [{ creatureObj: {} }], "enemy") === "enemy" };
});

// ---- determineAmbushState: the real roll, seeded for determinism ----

record("FORM6-DETERMINE-ROLL-BELOW-THRESHOLD-IS-ENEMY-01", "a roll under beAmbushedChance resolves to 'enemy'", () => {
  const sb = buildSandbox(true);
  sb.G("setForcedAmbushState")(null);
  const determineAmbushState = sb.G("determineAmbushState");
  sb.seedRandom(SEED_BELOW_5PCT);
  return { pass: determineAmbushState(null, [{ creatureObj: {} }], null) === "enemy" };
});

record("FORM6-DETERMINE-ROLL-ABOVE-THRESHOLD-IS-NONE-01", "a roll at or above beAmbushedChance resolves to 'none' -- detectChance is always 0, so the party-ambush branch can never trigger from a real roll either", () => {
  const sb = buildSandbox(true);
  sb.G("setForcedAmbushState")(null);
  const determineAmbushState = sb.G("determineAmbushState");
  sb.seedRandom(SEED_ABOVE_5PCT);
  return { pass: determineAmbushState(null, [{ creatureObj: {} }], null) === "none" };
});

// ---- setForcedAmbushState: the harness/test override, and its
// priority over every other rule (deliberate -- see engine/ambush.js) ----

record("FORM6-FORCED-STATE-WINS-OVER-EVERYTHING-01", "a forced state short-circuits the roll, the room override, and even the world-boss exclusion -- a meta override for tests, not a real 'scripted' exception", () => {
  const sb = buildSandbox(true);
  const determineAmbushState = sb.G("determineAmbushState");
  sb.G("setForcedAmbushState")("party");
  const worldBoss = determineAmbushState(null, [{ creatureObj: { dangerClass: "world_boss" } }], "none");
  sb.G("setForcedAmbushState")(null);
  return { pass: worldBoss === "party" };
});

record("FORM6-SANDBOX-DEFAULTS-TO-NONE-01", "every sandbox this file builds defaults to ambush 'none' before any test touches it -- the blanket fix every other frozen ledger in the suite relies on", () => {
  const sb = buildSandbox(true);
  const determineAmbushState = sb.G("determineAmbushState");
  // Would roll "enemy" if forced state weren't already "none" by default.
  sb.seedRandom(SEED_BELOW_5PCT);
  return { pass: determineAmbushState(null, [{ creatureObj: {} }], null) === "none" };
});

// ---- resolvePartyAmbushChoice: pure decision logic for the detected-
// the-group branch, not wired into any live caller (no command surfaces
// it; detectChance is always 0) but real logic worth having right ----

record("FORM6-PARTYCHOICE-AMBUSH-01", "choosing to ambush always resolves to 'party', regardless of the slip roll", () => {
  const sb = buildSandbox(true);
  const resolvePartyAmbushChoice = sb.G("resolvePartyAmbushChoice");
  return { pass: resolvePartyAmbushChoice("ambush", 0.99) === "party" && resolvePartyAmbushChoice("ambush", 0.01) === "party" };
});

record("FORM6-PARTYCHOICE-ENGAGE-01", "choosing to engage normally always resolves to 'none'", () => {
  const sb = buildSandbox(true);
  const resolvePartyAmbushChoice = sb.G("resolvePartyAmbushChoice");
  return { pass: resolvePartyAmbushChoice("engage", 0.99) === "none" && resolvePartyAmbushChoice("engage", 0.01) === "none" };
});

record("FORM6-PARTYCHOICE-SLIP-CAUGHT-01", "slipping away with a roll under slipCaughtChance (25%) is caught -- the fight starts normally, neither side surprised", () => {
  const sb = buildSandbox(true);
  const resolvePartyAmbushChoice = sb.G("resolvePartyAmbushChoice");
  return { pass: resolvePartyAmbushChoice("slip", 0.1) === "none" };
});

record("FORM6-PARTYCHOICE-SLIP-ESCAPED-01", "slipping away with a roll at or above slipCaughtChance escapes the encounter entirely", () => {
  const sb = buildSandbox(true);
  const resolvePartyAmbushChoice = sb.G("resolvePartyAmbushChoice");
  return { pass: resolvePartyAmbushChoice("slip", 0.25) === "escaped" && resolvePartyAmbushChoice("slip", 0.9) === "escaped" };
});

record("FORM6-PARTYCHOICE-UNKNOWN-DEFAULTS-NONE-01", "an unrecognized choice defaults to 'none' rather than throwing", () => {
  const sb = buildSandbox(true);
  const resolvePartyAmbushChoice = sb.G("resolvePartyAmbushChoice");
  return { pass: resolvePartyAmbushChoice("something-else", 0.5) === "none" && resolvePartyAmbushChoice(undefined, 0.5) === "none" };
});

// ---- enemy-ambush, wired live into startCombat: the surprise round
// itself, resolveEnemyAmbushSurpriseRound ----

record("FORM6-STARTCOMBAT-ENEMY-AMBUSH-NARRATES-AND-SETS-STATE-01", "forcing an enemy ambush at startCombat narrates the surprise round and records combat.ambushState", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.G("setForcedAmbushState")("enemy");
  const lines = sb.G("startCombat")(s, "mirrorfish", 20);
  sb.G("setForcedAmbushState")(null);
  return { pass: s.combat.ambushState === "enemy" && lines.some((l) => /out of nowhere/i.test(l)) };
});

record("FORM6-ENEMY-AMBUSH-EVERY-LIVING-ENEMY-ACTS-ONCE-01", "every living enemy in the pack acts exactly once during the surprise round -- firstActiveUsed flips for all of them, same first-attack gate every other enemy action already uses", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1); // reliable 5-member pack, same convention as formation_item3/4/5
  sb.G("setForcedAmbushState")("enemy");
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  sb.G("setForcedAmbushState")(null);
  if (!s.combat) return { pass: false, detail: "fight ended during the surprise round" };
  const alive = s.combat.enemies.filter((e) => e.alive);
  // firstActiveUsed lives on the enemy SLOT record (combat.enemies[i]),
  // not on .creatureObj -- firstAttackPassiveBonus reads/sets it there.
  return { pass: alive.length > 1 && alive.every((e) => e.firstActiveUsed === true) };
});

record("FORM6-ENEMY-AMBUSH-NO-REACTIONS-FOR-THE-SURPRISED-SIDE-01", "the surprised side (the player) gets no reactions during the surprise round -- Riposte's own only call path (maybeRiposte) is never reached from resolveEnemyAmbushSurpriseRound", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.G("setForcedAmbushState")("enemy");
  const lines = sb.G("startCombat")(s, "mirrorfish", 20);
  sb.G("setForcedAmbushState")(null);
  return { pass: !lines.some((l) => /riposte/i.test(l)) };
});

record("FORM6-WORLD-BOSS-STARTCOMBAT-NEVER-AMBUSHES-LIVE-01", "starting combat against a real world_boss BESTIARY entry (the Dragon) never rolls an ambush, even forced -- this is the roll SITE, not just the pure function above", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  // Deliberately NOT forcing a state -- the world-boss exclusion inside
  // determineAmbushState (called from inside startCombat itself) must
  // hold on its own, against the real roll, not just when a test asks
  // for it.
  sb.G("setForcedAmbushState")(null);
  sb.G("startCombat")(s, "dragon", 20);
  return { pass: s.combat.ambushState === "none" };
});

// ---- 18 Dec ruling: arena bouts and scriptedOnly/story encounters
// never roll an ambush either, "no roll unless the encounter authors
// one" -- the scriptedOnly half is checked by startCombat itself
// (engine/combat.js) before it ever calls determineAmbushState, same
// live roll-site reasoning as the world-boss test just above; the
// arena/story half is each caller (engine/arena.js,
// engine/hadrianquest.js) setting the SAME roomAmbushOverride field
// dungeon rooms already use, tested directly here since neither
// caller's own setup (arena rank state, quest flags) is worth standing
// up just to prove this one field is read correctly. ----

record("FORM6-SCRIPTEDONLY-NEVER-AMBUSHES-LIVE-01", "starting combat against a scriptedOnly BESTIARY entry (the Kabal Enforcer patrol) never rolls an ambush, even forced low -- this is the roll SITE, not just the pure function", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.G("setForcedAmbushState")(null);
  sb.seedRandom(SEED_BELOW_5PCT); // would otherwise roll "enemy" for an ordinary creature
  sb.G("startCombat")(s, "kabal_enforcer");
  return { pass: s.combat.ambushState === "none" };
});

record("FORM6-CALLER-ROOMOVERRIDE-NONE-LIVE-01", "a caller setting state.__roomAmbushOverride = 'none' BEFORE calling startCombat wins over a real roll that would otherwise land 'enemy' -- the exact mechanism arena.js/hadrianquest.js now use for arena bouts and story encounters", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.G("setForcedAmbushState")(null);
  sb.seedRandom(SEED_BELOW_5PCT);
  s.__roomAmbushOverride = "none";
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  return { pass: s.combat.ambushState === "none" };
});

// ---- party-ambush: no live roll path, but the round-suppression
// machinery (resolveSpeedInitiative/resolveRemainingInitiativeActions
// checking combat.partySurpriseRoundPending) is real and tested
// directly via setForcedAmbushState ----

record("FORM6-STARTCOMBAT-PARTY-AMBUSH-SETS-PENDING-01", "forcing a party ambush at startCombat narrates it and sets partySurpriseRoundPending, not ambushState alone", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.G("setForcedAmbushState")("party");
  const lines = sb.G("startCombat")(s, "mirrorfish", 20);
  sb.G("setForcedAmbushState")(null);
  return { pass: s.combat.ambushState === "party" && s.combat.partySurpriseRoundPending === true && lines.some((l) => /off guard/i.test(l)) };
});

record("FORM6-PARTY-AMBUSH-SUPPRESSES-A-FASTER-ENEMYS-EARLY-STRIKE-01", "resolveSpeedInitiative skips the enemy side entirely while partySurpriseRoundPending is set, even when the enemy is faster than the player", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.G("setForcedAmbushState")("party");
  sb.G("startCombat")(s, "mirrorfish", 20);
  sb.G("setForcedAmbushState")(null);
  const enemySlot = s.combat.enemies[0];
  enemySlot.creatureObj.spd = 999; // guarantee it would act before the player without the suppression
  const hpBefore = s.health;
  const lines = sb.G("resolveSpeedInitiative")(s, enemySlot.creatureObj);
  return { pass: s.health === hpBefore && enemySlot.actedEarlyThisRound === false && s.combat.enemyActedFirstThisRound === false && lines.length === 0 };
});

record("FORM6-PARTY-AMBUSH-SUPPRESSES-THE-SAME-ROUNDS-FOLLOWUP-TOO-01", "resolveRemainingInitiativeActions ALSO suppresses the enemy for this same round (the player's own first action), then clears the pending flag for round 2 onward", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.G("setForcedAmbushState")("party");
  sb.G("startCombat")(s, "mirrorfish", 20);
  sb.G("setForcedAmbushState")(null);
  const creature = s.combat.enemies[0].creatureObj;
  sb.G("resolveSpeedInitiative")(s, creature);
  const hpBefore = s.health;
  const result = sb.G("resolveRemainingInitiativeActions")(s, creature, 2, 0);
  const suppressedThisRound = s.health === hpBefore && s.combat.partySurpriseRoundPending === false && result.damage === null;
  // Round 2: the flag is clear now, so the enemy acts normally again --
  // proves the surprise round was exactly one round long, not permanent.
  const hpBeforeRound2 = s.health;
  sb.G("resolveSpeedInitiative")(s, creature);
  sb.G("resolveRemainingInitiativeActions")(s, creature, 2, 0);
  // firstActiveUsed lives on the enemy SLOT record, not .creatureObj.
  const enemyActedNormallyInRound2 = s.combat.enemies[0].firstActiveUsed === true;
  return { pass: suppressedThisRound && enemyActedNormallyInRound2, detail: { hpBeforeRound2, hpAfterRound2: s.health } };
});

record("FORM6-NO-FLEEING-DURING-A-PARTY-SURPRISE-ROUND-01", "attemptFlee refuses outright while partySurpriseRoundPending is set, and doesn't end the fight", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.G("setForcedAmbushState")("party");
  sb.G("startCombat")(s, "mirrorfish", 20);
  sb.G("setForcedAmbushState")(null);
  const lines = sb.G("attemptFlee")(s);
  return { pass: !!s.combat && lines.some((l) => /no fleeing|can't flee|there's no fleeing/i.test(l)) };
});

record("FORM6-NEITHER-SURPRISED-IS-STILL-THE-COMMON-CASE-01", "forcing 'none' (the sandbox's own default) leaves ordinary combat completely unaffected -- no surprise-round lines, pending flag never set", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  const lines = sb.G("startCombat")(s, "mirrorfish", 20); // forced "none" by the sandbox default already
  return { pass: s.combat.ambushState === "none" && s.combat.partySurpriseRoundPending === false && !lines.some((l) => /out of nowhere|off guard/i.test(l)) };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
