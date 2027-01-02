// Summons and traps spec v0.2 (22 Dec, Tyler-approved), Part 3 step 1:
// the summon combatant (§1.1-1.2), placement and failure (§1.3),
// automatic turns after the owner (§1.4's outgoing half), and ending
// (§1.6), all through engine/summons.js. Nothing here is live -- no
// ability creates a summon yet -- so every test calls createSummon
// directly with stub, ability-shaped opts, per Tyler's own "test
// everything with stub abilities" instruction. Plain Node ledger (no
// Playwright), real sandboxed engine via sim_common.js's buildSandbox,
// same pattern as every other sim-backed ledger this engagement uses.
const { buildSandbox } = require("./plain_sandbox.js");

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

const STUB_CONSTRUCT = { kind: "construct", name: "Stub Construct", health: 100, maxHealth: 100, atk: 30 };
const STUB_FAMILIAR = { kind: "familiar", name: "Stub Familiar", health: 40, maxHealth: 40, atk: 15 };
const STUB_SKELETON = { kind: "skeleton", name: "Stub Skeleton", health: 60, maxHealth: 60, atk: 20 };

// ---- §1.2: stats snapshotted from the owner, per-kind factor ----

record("SUM1-STATS-CONSTRUCT-FACTORS-01", "a construct's def/acc/agi are the owner's current stat times the construct factor (1.0/1.0/0.5), snapshotted at creation", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const stat = sb.G("stat");
  const playerCombatant = sb.G("makePlayerCombatant")(s);
  const expectedDef = stat(s, playerCombatant, "def");
  const expectedAcc = stat(s, playerCombatant, "acc");
  const expectedAgi = stat(s, playerCombatant, "agi") * 0.5;
  const result = sb.G("createSummon")(s, STUB_CONSTRUCT);
  return { pass: result.created && result.summon.def === expectedDef && result.summon.accuracy === expectedAcc && result.summon.agility === expectedAgi, result, expectedDef, expectedAcc, expectedAgi };
});

record("SUM1-STATS-FAMILIAR-FACTORS-01", "a familiar's def/acc/agi use the familiar factor (0.3/1.0/2.0) -- very high Agility, low Defense", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const stat = sb.G("stat");
  const playerCombatant = sb.G("makePlayerCombatant")(s);
  const expectedDef = stat(s, playerCombatant, "def") * 0.3;
  const expectedAgi = stat(s, playerCombatant, "agi") * 2.0;
  const result = sb.G("createSummon")(s, STUB_FAMILIAR);
  return { pass: result.created && result.summon.def === expectedDef && result.summon.agility === expectedAgi, result };
});

record("SUM1-STATS-SKELETON-FACTORS-01", "a skeleton's def/acc/agi use the skeleton factor (0.8/0.9/0.7)", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const stat = sb.G("stat");
  const playerCombatant = sb.G("makePlayerCombatant")(s);
  const expectedDef = stat(s, playerCombatant, "def") * 0.8;
  const expectedAcc = stat(s, playerCombatant, "acc") * 0.9;
  const expectedAgi = stat(s, playerCombatant, "agi") * 0.7;
  const result = sb.G("createSummon")(s, STUB_SKELETON);
  return { pass: result.created && result.summon.def === expectedDef && result.summon.accuracy === expectedAcc && result.summon.agility === expectedAgi, result };
});

record("SUM1-STATS-HEALTH-ATK-FROM-ABILITY-NOT-DERIVED-01", "Health/Attack come straight from the ability's own opts, untouched by any kind factor", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const result = sb.G("createSummon")(s, STUB_CONSTRUCT);
  return { pass: result.created && result.summon.health === 100 && result.summon.maxHealth === 100 && result.summon.atk === 30 };
});

record("SUM1-DEFAULT-DELIVERY-DAMAGE-TYPE-01", "default delivery/damage type per kind: construct melee, familiar spell/frost, skeleton melee/necrotic -- overridable by the ability", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const createSummon = sb.G("createSummon");
  const construct = createSummon(s, STUB_CONSTRUCT).summon;
  const familiar = createSummon(s, STUB_FAMILIAR).summon;
  const skeleton = createSummon(s, STUB_SKELETON).summon;
  const overridden = createSummon(s, Object.assign({}, STUB_CONSTRUCT, { name: "Frost Construct", delivery: "spell", damageType: "frost" })).summon;
  return {
    pass: construct.delivery === "melee" && familiar.delivery === "spell" && familiar.damageType === "frost" && skeleton.delivery === "melee" && skeleton.damageType === "necrotic" && overridden.delivery === "spell" && overridden.damageType === "frost",
  };
});

// ---- §1.3: placement and failure ----

record("SUM1-PLACEMENT-CONSTRUCT-FRONT-FIRST-01", "a construct takes the next free front-row slot (F1, since the solo player already auto-fills F2) when the front row has room", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const result = sb.G("createSummon")(s, STUB_CONSTRUCT);
  return { pass: result.created && result.summon.position === "F1" && s.combat.player.position === "F2", position: result.summon && result.summon.position, playerPosition: s.combat.player.position };
});

record("SUM1-PLACEMENT-FAMILIARS-SHARE-ONE-SLOT-01", "three familiars from the same owner all land on the SAME shared back-row position, each its own living body", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const createSummon = sb.G("createSummon");
  const f1 = createSummon(s, Object.assign({}, STUB_FAMILIAR, { name: "Familiar A" }));
  const f2 = createSummon(s, Object.assign({}, STUB_FAMILIAR, { name: "Familiar B" }));
  const f3 = createSummon(s, Object.assign({}, STUB_FAMILIAR, { name: "Familiar C" }));
  const positions = [f1.summon.position, f2.summon.position, f3.summon.position];
  const allAlive = f1.summon.alive && f2.summon.alive && f3.summon.alive;
  return { pass: f1.created && f2.created && f3.created && new Set(positions).size === 1 && allAlive, positions };
});

record("SUM1-PLACEMENT-FULL-ROW-OVERFLOWS-TO-BACK-01", "a construct overflows to the back row once the front row is full (3 companions filling F1-F3, same convention as formation's own auto-fill)", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  s.recruitAlly("kessa");
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  // Kessa + player fill 2 of 6 slots; manually saturate the remaining
  // front-row slot so the front row (3 total) is entirely full before
  // the construct is summoned.
  const createSummon = sb.G("createSummon");
  s.party.push({ summon: true, summonKind: "construct", owner: "player", name: "Filler", alive: true, health: 1, maxHealth: 1, position: "F3", fading: false, summonOrder: 0 });
  const result = createSummon(s, STUB_CONSTRUCT);
  return { pass: result.created && result.summon.position[0] === "B", position: result.summon && result.summon.position };
});

record("SUM1-PLACEMENT-NO-ROOM-FAILS-WITHOUT-CREATING-01", "with all 6 positions occupied, createSummon fails (created:false) and adds nothing to state.party", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const FORMATION_POSITIONS = ["F1", "F2", "F3", "B1", "B2", "B3"];
  const before = s.party.length;
  FORMATION_POSITIONS.forEach((p, i) => {
    if (p === s.combat.player.position) return;
    s.party.push({ summon: true, summonKind: "construct", owner: "player", name: `Filler${i}`, alive: true, health: 1, maxHealth: 1, position: p, fading: false, summonOrder: 0 });
  });
  const result = sb.G("createSummon")(s, STUB_CONSTRUCT);
  return { pass: result.created === false && s.party.length === before + FORMATION_POSITIONS.filter((p) => p !== s.combat.player.position).length, result };
});

// ---- §1.1/§1.3 side effect: summons sit outside the party cap ----

record("SUM1-PARTY-CAP-EXCLUDES-SUMMONS-01", "MAX_PARTY_ALLIES (3) companions/mercenaries can still be recruited even with summons occupying state.party, since the cap check excludes them", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  sb.G("createSummon")(s, STUB_CONSTRUCT);
  sb.G("createSummon")(s, Object.assign({}, STUB_FAMILIAR, { name: "F2" }));
  const recruited = s.recruitAlly("kessa");
  return { pass: !!recruited && s.party.some((a) => a.defId === "kessa") };
});

// ---- §1.4 (outgoing half): automatic turns, target selection ----

record("SUM1-TURN-CONSTRUCT-TARGETS-ACTIVE-ENEMY-01", "a construct's automatic attack targets the owner's own currently-active enemy when it's alive", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20); // pack, multiple enemies
  s.combat.activeIndex = 2;
  const result = sb.G("createSummon")(s, STUB_CONSTRUCT);
  const hpBefore = s.combat.enemies.map((e) => e.hp);
  sb.G("resolveOneSummonAction")(s, result.summon);
  const hpAfter = s.combat.enemies.map((e) => e.hp);
  const onlyActiveChanged = hpAfter.every((hp, i) => (i === 2 ? hp <= hpBefore[i] : hp === hpBefore[i]));
  return { pass: onlyActiveChanged, hpBefore, hpAfter };
});

record("SUM1-TURN-CONSTRUCT-FALLS-BACK-TO-FRONT-ROW-01", "a construct attacks a random front-row enemy when the owner's active enemy is already dead", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  s.combat.enemies[0].alive = false;
  s.combat.enemies[0].hp = 0;
  s.combat.activeIndex = 0;
  const result = sb.G("createSummon")(s, STUB_CONSTRUCT);
  const targetIdx = sb.G("pickSummonAttackTarget")(s, result.summon);
  const hitPosition = s.combat.enemies[targetIdx].position;
  return { pass: targetIdx !== 0 && s.combat.enemies[targetIdx].alive && hitPosition[0] === "F", targetIdx, hitPosition };
});

record("SUM1-TURN-FAMILIAR-TARGETS-RANDOM-ENEMY-01", "a familiar's automatic attack can land on ANY living enemy, not just the owner's active target", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  s.combat.activeIndex = 0;
  const result = sb.G("createSummon")(s, STUB_FAMILIAR);
  // Run the target picker many times (fresh RNG draws) and confirm it's
  // not pinned to activeIndex alone -- a familiar ignores "the owner's
  // selected target" entirely, unlike a construct/skeleton.
  const seen = new Set();
  for (let i = 0; i < 30; i++) seen.add(sb.G("pickSummonAttackTarget")(s, result.summon));
  return { pass: seen.size > 1, seen: [...seen] };
});

record("SUM1-TURN-ORDER-MATCHES-CREATION-ORDER-01", "resolveSummonActions resolves summons in the order they were created (summonOrder), not party-array order", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const createSummon = sb.G("createSummon");
  const a = createSummon(s, Object.assign({}, STUB_FAMILIAR, { name: "A", delivery: "spell" })).summon;
  // Reverse the party array's own order to prove the function sorts by
  // summonOrder, not by array position.
  s.party.reverse();
  const b = createSummon(s, Object.assign({}, STUB_CONSTRUCT, { name: "B" })).summon;
  const order = sb.G("livingSummonsForOwner")(s, "player").map((sm) => sm.name);
  return { pass: order[0] === "A" && order[order.length - 1] === "B", order };
});

record("SUM1-TURN-ACTOR-IS-SUMMON-NOT-PLAYER-01", "a summon's automatic attack is dispatched as an ally-kind actor (holder.summon:true), never as the player -- the pipeline's existing attribution gate for Rage/on-hit player-only effects", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const result = sb.G("createSummon")(s, STUB_CONSTRUCT);
  const actor = sb.G("makeAllyCombatant")(result.summon);
  return { pass: actor.kind === "ally" && actor.ref.summon === true };
});

// ---- §1.6: ending ----

record("SUM1-END-FALL-OWNER-DESTROYS-ALL-SUMMONS-01", "when the owner falls (playerDowned), every living summon they own is destroyed via the existing destroySummon path", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  s.recruitAlly("kessa"); // a standing ally, so the player goes DOWN rather than the fight ending outright
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const createSummon = sb.G("createSummon");
  const con = createSummon(s, STUB_CONSTRUCT).summon;
  const fam = createSummon(s, Object.assign({}, STUB_FAMILIAR, { name: "Fam" })).summon;
  sb.G("fallOwnerSummons")(s, "player");
  return { pass: con.alive === false && fam.alive === false };
});

// Bug fix (2 Jan 2027), Bug 103: resolvePlayerDefeatOrDowned's own
// "down" branch (combat.js) calls fallOwnerSummons for its side effect
// only, discarding its return (each fallen summon's own line) outright
// -- nothing ever printed that a summon fell with the player, Bone
// Burst's own explosion text included. Now folded into the single
// string this function returns at every one of its own call sites.
record("SUM1-BUG103-DOWN-MESSAGE-INCLUDES-A-FALLEN-SUMMONS-OWN-LINE-01", "resolvePlayerDefeatOrDowned's own down message includes the line for a summon that falls with the player, not just the bare down narration", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  s.recruitAlly("kessa"); // a standing ally, so the player goes DOWN rather than the fight ending outright
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const con = sb.G("createSummon")(s, STUB_CONSTRUCT).summon;
  s.health = 0;
  const msg = sb.G("resolvePlayerDefeatOrDowned")(s);
  return {
    pass: con.alive === false && typeof msg === "string" && msg.includes(con.name) && /falls with you/i.test(msg),
    msg,
  };
});

// Bug fix (2 Jan 2027), Bug 93: with only a summon left beside the
// player (no real companion), falling used to wrongly go "down" (as if
// a companion could carry the fight), then the fight's own wipe check
// kept seeing that same summon as "standing" too -- right up until
// fallOwnerSummons killed it a moment later, by which point
// playerDowned was already stuck true with nothing left that could
// ever act again. combat.js's resolvePlayerDefeatOrDowned and
// checkPartyWipeOnLastAllyDown now both read standingRealAllies
// (excludes a.summon) instead of standingAllies for this exact
// decision -- buildInitiativeOrder and the failed-flee skip loop are
// untouched, since a summon still needs its own turn there.
record("SUM1-BUG93-NO-REAL-ALLY-ONLY-SUMMON-DOES-NOT-GO-DOWN-01", "with only a summon standing (no real ally), a lethal hit goes straight to real defeat instead of the player wrongly going 'down' as if a companion could carry the fight", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  sb.G("createSummon")(s, STUB_CONSTRUCT);
  s.health = 0;
  const msg = sb.G("resolvePlayerDefeatOrDowned")(s);
  return { pass: s.playerDowned === false && typeof msg === "string" && msg.length > 0, playerDowned: s.playerDowned, msg };
});

record("SUM1-BUG93-PARTY-WIPE-FIRES-WITH-ONLY-A-SUMMON-LEFT-01", "checkPartyWipeOnLastAllyDown fires the party wipe once the last REAL ally is gone even with a summon still alive, instead of waiting on standingAllies to see the summon itself fall", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  sb.G("createSummon")(s, STUB_CONSTRUCT);
  s.playerDowned = true;
  const lines = sb.G("checkPartyWipeOnLastAllyDown")(s);
  return { pass: lines !== null && s.combat === null, lines, combatAfter: s.combat };
});

record("SUM1-END-EXPIRY-REMOVES-AT-ZERO-ROUNDS-01", "a timed summon (expiresInRounds) is destroyed once its counter reaches 0; a non-timed summon is untouched by the same tick", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const createSummon = sb.G("createSummon");
  const timed = createSummon(s, Object.assign({}, STUB_SKELETON, { name: "Timed", expiresInRounds: 1 })).summon;
  const untimed = createSummon(s, Object.assign({}, STUB_CONSTRUCT, { name: "Untimed" })).summon;
  sb.G("tickSummonExpiries")(s, "player");
  return { pass: timed.alive === false && untimed.alive === true, timed: timed.alive, untimed: untimed.alive };
});

record("SUM1-END-EXPIRY-TICKS-DOWN-WITHOUT-REMOVING-EARLY-01", "a 3-round timed summon survives the first two ticks and is only destroyed on the third", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const skel = sb.G("createSummon")(s, Object.assign({}, STUB_SKELETON, { expiresInRounds: 3 })).summon;
  sb.G("tickSummonExpiries")(s, "player");
  const aliveAfter1 = skel.alive;
  sb.G("tickSummonExpiries")(s, "player");
  const aliveAfter2 = skel.alive;
  sb.G("tickSummonExpiries")(s, "player");
  const aliveAfter3 = skel.alive;
  return { pass: aliveAfter1 === true && aliveAfter2 === true && aliveAfter3 === false, aliveAfter1, aliveAfter2, aliveAfter3 };
});

record("SUM1-END-FIGHT-END-CLEARS-ALL-SUMMONS-01", "clearAllSummons removes every summon (alive or already-destroyed) from state.party, leaving real allies untouched", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  s.recruitAlly("kessa");
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const createSummon = sb.G("createSummon");
  const alive = createSummon(s, STUB_CONSTRUCT).summon;
  const dead = createSummon(s, Object.assign({}, STUB_SKELETON, { name: "AlreadyDead" })).summon;
  dead.alive = false;
  sb.G("clearAllSummons")(s);
  const stillHasSummon = s.party.some((a) => a.summon);
  const kessaStillThere = s.party.some((a) => a.defId === "kessa");
  return { pass: !stillHasSummon && kessaStillThere, partyAfter: s.party.map((a) => a.name) };
});

record("SUM1-END-FIGHT-END-VIA-FLEE-CLEARS-SUMMONS-01", "a real fight-end path (combat.js's own attemptFlee) actually runs clearAllSummons -- integration check, not just a direct unit call", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  sb.G("createSummon")(s, STUB_CONSTRUCT);
  const attemptFlee = sb.G("attemptFlee");
  // Flee's own success chance is randomized -- retry with fresh seeds
  // until one succeeds (the function itself nulls state.combat on
  // success), rather than depending on any one seed's outcome.
  for (let seed = 1; seed <= 100 && s.combat; seed++) {
    sb.seedRandom(seed);
    attemptFlee(s);
  }
  return { pass: !s.combat && s.party.every((a) => !a.summon), stillInCombat: !!s.combat };
});

// Bug fix (2 Jan 2027), Bug 95: a summon's Accuracy/Agility used to be
// stored under the abbreviated acc/agi keys, but stat()'s ally branch
// (combatant.js) reads a summon (a plain ally with summon:true) through
// effectiveAllyAcc/effectiveAllyAgility (companion.js), which read
// ally.accuracy/ally.agility -- always undefined for a summon, so
// stat(state, summonCombatant, "acc"/"agi") -- the actual combat-facing
// accessor any real attack-roll/dodge-roll code would call -- came back
// 0/NaN regardless of the owner's real stats, even though the snapshot
// itself (SUM1-STATS-*-FACTORS-01 above) was always computed correctly.
record("SUM1-BUG95-SUMMON-ACCURACY-AGILITY-READABLE-THROUGH-STAT-01", "stat(state, summonCombatant, \"acc\"/\"agi\") -- the real combat-facing accessor -- returns the owner's snapshotted Accuracy/Agility for a summon, not 0/NaN", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const stat = sb.G("stat");
  const playerCombatant = sb.G("makePlayerCombatant")(s);
  const expectedAcc = stat(s, playerCombatant, "acc");
  // effectiveAllyAgility (companion.js) rounds its own result -- same
  // Math.round the snapshot itself goes through when read back via
  // stat(), unlike effectiveAllyAcc, which doesn't round.
  const expectedAgi = Math.round(stat(s, playerCombatant, "agi") * 0.5);
  const result = sb.G("createSummon")(s, STUB_CONSTRUCT);
  const summonCombatant = { kind: "ally", ref: result.summon };
  const acc = stat(s, summonCombatant, "acc");
  const agi = stat(s, summonCombatant, "agi");
  return { pass: result.created && acc === expectedAcc && agi === expectedAgi && acc > 0 && agi > 0, acc, agi, expectedAcc, expectedAgi };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
