// Formation/Ambush spec v0.2 (18 Dec handoff), step 4, §1.6: target
// shapes (single/row/frontRow/backRow/column/all/random:N) -- pure
// helpers, not live (no ability declares a shape yet). Plain Node
// ledger (no Playwright) -- requires the real sandboxed engine via
// sim_common.js's buildSandbox, same pattern as every other sim-backed
// ledger this engagement has used. Tested against full, partial and
// empty formations per the spec's own instruction.
//
// Enemies audit, 18 Dec: mirrorfish moved from spawnGroup "solitary" to
// "pack" (it now pools with Elder Voreth-Sael), so it's no longer a safe
// guaranteed-solo fixture -- every solo-enemy case here moved to
// gloomhawk instead (spawnGroup "solitary", permanently immune), same
// precedent tools/audit.js's own header comment documents for
// test_ally_proof_ledger.js moving off stoneback_beetle.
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
function describeEnemy(list) {
  return list.map((o) => o.enemySlot.position);
}
function describePlayerSide(list) {
  return list.map((o) => (o.kind === "player" ? "player" : o.ally.name));
}

// ---- single: never row-restricted, gated only by concealment ----

record("FORM4-SINGLE-RETURNS-ORIGIN-REGARDLESS-OF-ROW-01", "single always returns exactly the origin, whether it's in the front or back row -- 'nothing is untargetable because of rows'", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20); // pack: F2,F1,F3,B2,B1
  const resolveTargetShape = sb.G("resolveTargetShape");
  const front = resolveTargetShape("single", { kind: "enemy", enemySlot: s.combat.enemies[0] }, s); // F2
  const back = resolveTargetShape("single", { kind: "enemy", enemySlot: s.combat.enemies[3] }, s); // B2
  return { pass: front.length === 1 && front[0].enemySlot.position === "F2" && back.length === 1 && back[0].enemySlot.position === "B2" };
});

record("FORM4-SINGLE-CONCEALED-RETURNS-EMPTY-01", "a concealed unit isn't a candidate for a single-target attack -- resolveTargetShape('single', ...) returns an empty list", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const resolveTargetShape = sb.G("resolveTargetShape");
  const origin = { kind: "enemy", enemySlot: s.combat.enemies[0] };
  s.combat.enemies[0].concealed = true;
  const concealed = resolveTargetShape("single", origin, s);
  s.combat.enemies[0].concealed = false;
  const plain = resolveTargetShape("single", origin, s);
  return { pass: concealed.length === 0 && plain.length === 1 };
});

// ---- row: the target's own row ----

record("FORM4-ROW-FRONT-FULL-01", "row from a front-row origin, full front row, returns all 3 front occupants in column order", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const resolveTargetShape = sb.G("resolveTargetShape");
  const hit = describeEnemy(resolveTargetShape("row", { kind: "enemy", enemySlot: s.combat.enemies[0] }, s));
  return { pass: JSON.stringify(hit) === JSON.stringify(["F1", "F2", "F3"]), hit };
});

record("FORM4-ROW-BACK-PARTIAL-01", "row from a back-row origin, only 2 of 3 back slots occupied, returns just those 2 in order", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20); // back row: B2, B1 (B3 empty)
  const resolveTargetShape = sb.G("resolveTargetShape");
  const hit = describeEnemy(resolveTargetShape("row", { kind: "enemy", enemySlot: s.combat.enemies[3] }, s)); // B2
  return { pass: JSON.stringify(hit) === JSON.stringify(["B1", "B2"]), hit };
});

// ---- frontRow / backRow: always that row, regardless of the origin's own row ----

record("FORM4-FRONTROW-BACKROW-INDEPENDENT-OF-ORIGIN-ROW-01", "frontRow/backRow always hit that row, even when the origin itself sits in the other one", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1); // unseeded here let startCombat's own ambush roll vary run-to-run -- same fix as every sibling stoneback_beetle spawn in this file
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const resolveTargetShape = sb.G("resolveTargetShape");
  const originBack = { kind: "enemy", enemySlot: s.combat.enemies[3] }; // B2
  const front = describeEnemy(resolveTargetShape("frontRow", originBack, s));
  const back = describeEnemy(resolveTargetShape("backRow", originBack, s));
  return { pass: JSON.stringify(front) === JSON.stringify(["F1", "F2", "F3"]) && JSON.stringify(back) === JSON.stringify(["B1", "B2"]) };
});

record("FORM4-BACKROW-EMPTY-WHEN-NOBODY-IN-BACK-01", "backRow resolves to an empty list against an all-front formation", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.G("startCombat")(s, "gloomhawk", 20); // solo enemy, front row (F2)
  const resolveTargetShape = sb.G("resolveTargetShape");
  const origin = { kind: "enemy", enemySlot: s.combat.enemies[0] };
  return { pass: resolveTargetShape("backRow", origin, s).length === 0 };
});

// ---- column: the target plus the unit behind it ----

record("FORM4-COLUMN-FRONT-PLUS-BACK-01", "column from a front-row origin with the same column's back slot occupied hits both, front then back", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20); // F2 front, B2 back -- same column
  const resolveTargetShape = sb.G("resolveTargetShape");
  const hit = describeEnemy(resolveTargetShape("column", { kind: "enemy", enemySlot: s.combat.enemies[0] }, s));
  return { pass: JSON.stringify(hit) === JSON.stringify(["F2", "B2"]), hit };
});

record("FORM4-COLUMN-JUST-ORIGIN-WHEN-NOBODY-BEHIND-01", "column from a front-row origin with an empty back slot behind it hits just the origin", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.G("startCombat")(s, "gloomhawk", 20); // solo, F2, nothing at B2
  const resolveTargetShape = sb.G("resolveTargetShape");
  const hit = describeEnemy(resolveTargetShape("column", { kind: "enemy", enemySlot: s.combat.enemies[0] }, s));
  return { pass: JSON.stringify(hit) === JSON.stringify(["F2"]), hit };
});

record("FORM4-COLUMN-FROM-BACK-ROW-ORIGIN-01", "column from a BACK-row origin with its own front empty hits just the origin -- there's nothing further back to add, and the front slot is empty", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  s.combat.enemies[1].position = null; // free F1 so B1 has no front occupant
  const resolveTargetShape = sb.G("resolveTargetShape");
  const hit = describeEnemy(resolveTargetShape("column", { kind: "enemy", enemySlot: s.combat.enemies[4] }, s)); // B1
  return { pass: JSON.stringify(hit) === JSON.stringify(["B1"]), hit };
});

// ---- all: every occupied position on the origin's side ----

record("FORM4-ALL-FULL-FORMATION-ALL-5-IN-ORDER-01", "all against a full 5-member pack returns every living member, front-to-back/column order", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const resolveTargetShape = sb.G("resolveTargetShape");
  const hit = describeEnemy(resolveTargetShape("all", { kind: "enemy", enemySlot: s.combat.enemies[0] }, s));
  return { pass: JSON.stringify(hit) === JSON.stringify(["F1", "F2", "F3", "B1", "B2"]), hit };
});

record("FORM4-ALL-SOLO-JUST-ONE-01", "all against a lone enemy returns just that one", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const resolveTargetShape = sb.G("resolveTargetShape");
  const hit = describeEnemy(resolveTargetShape("all", { kind: "enemy", enemySlot: s.combat.enemies[0] }, s));
  return { pass: JSON.stringify(hit) === JSON.stringify(["F2"]), hit };
});

// ---- dead skipped, Fading included (player side, since that's where a
// Fading state actually exists) ----

record("FORM4-DEAD-SKIPPED-FADING-INCLUDED-01", "a dead ally is skipped; a Fading ally is still included -- the opposite rule from step 3's cover (which excludes Fading)", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  const kessa = s.recruitAlly("kessa");
  const hadrian = s.recruitAlly("hadrian");
  sb.G("startCombat")(s, "gloomhawk", 20);
  s.combat.player.position = "F2";
  kessa.position = "F1";
  kessa.fading = true;
  hadrian.position = "F3";
  hadrian.alive = false;
  const resolveTargetShape = sb.G("resolveTargetShape");
  const hit = describePlayerSide(resolveTargetShape("all", { kind: "player" }, s));
  return { pass: JSON.stringify(hit) === JSON.stringify(["Kessa Vire", "player"]), hit };
});

// ---- random:N ----

record("FORM4-RANDOM-N-PICKS-EXACTLY-N-DISTINCT-IN-POSITION-ORDER-01", "random:N picks exactly N distinct members, still returned in position order (the output-order rule applies even though the SELECTION is random)", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const resolveTargetShape = sb.G("resolveTargetShape");
  const origin = { kind: "enemy", enemySlot: s.combat.enemies[0] };
  const order = ["F1", "F2", "F3", "B1", "B2"];
  let allOrdered = true, allDistinct = true;
  for (let i = 0; i < 50; i++) {
    const hit = describeEnemy(resolveTargetShape("random:2", origin, s));
    if (hit.length !== 2) allDistinct = false;
    if (new Set(hit).size !== hit.length) allDistinct = false;
    const indices = hit.map((p) => order.indexOf(p));
    if (indices[0] >= indices[1]) allOrdered = false;
  }
  return { pass: allOrdered && allDistinct };
});

record("FORM4-RANDOM-ZERO-AND-OVER-REQUEST-CLAMP-01", "random:0 returns nothing; random:N with N past the pool size clamps to everyone available", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20); // 5 living members
  const resolveTargetShape = sb.G("resolveTargetShape");
  const origin = { kind: "enemy", enemySlot: s.combat.enemies[0] };
  const zero = resolveTargetShape("random:0", origin, s);
  const over = resolveTargetShape("random:99", origin, s);
  return { pass: zero.length === 0 && over.length === 5 };
});

// ---- the multi-position-entity rule: resolves once per action even if
// the shape covers several of its positions. No real creature does this
// today (confirmed: zero `delivery`/position-spanning fields in
// bestiary.js), so this is a synthetic fixture proving the DEDUPE
// MECHANISM itself works, ahead of whatever data shape a future
// multi-position mount actually uses ----

record("FORM4-MULTI-POSITION-ENTITY-RESOLVES-ONCE-01", "two roster slots sharing one creatureObj (a stand-in for a future multi-position entity) count as ONE hit under 'all' and 'column', not two", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.G("startCombat")(s, "gloomhawk", 20);
  s.combat.enemies[0].alive = false;
  s.combat.enemies[0].position = null;
  const sharedCreature = { name: "Conjoined Twin", hp: 10 };
  s.combat.enemies.push({ creatureObj: sharedCreature, alive: true, position: "F3", hp: 10 });
  s.combat.enemies.push({ creatureObj: sharedCreature, alive: true, position: "B3", hp: 10 });
  const resolveTargetShape = sb.G("resolveTargetShape");
  const origin = { kind: "enemy", enemySlot: s.combat.enemies[1] }; // F3
  const all = resolveTargetShape("all", origin, s);
  const column = resolveTargetShape("column", origin, s);
  return { pass: all.length === 1 && column.length === 1, allCount: all.length, columnCount: column.length };
});

// ---- symmetric on the player's own side (an ally's ability targeting
// its own side, e.g. a future party-wide buff shape) ----

record("FORM4-PLAYER-SIDE-ROW-AND-COLUMN-FROM-AN-ALLY-ORIGIN-01", "row/column resolve correctly when the origin is an ALLY on the player's own side, not just an enemy", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  const kessa = s.recruitAlly("kessa");
  const hadrian = s.recruitAlly("hadrian");
  sb.G("startCombat")(s, "gloomhawk", 20);
  s.combat.player.position = "F2";
  kessa.position = "F1";
  hadrian.position = "B1"; // same column as Kessa
  const resolveTargetShape = sb.G("resolveTargetShape");
  const origin = { kind: "ally", ally: kessa };
  const row = describePlayerSide(resolveTargetShape("row", origin, s));
  const column = describePlayerSide(resolveTargetShape("column", origin, s));
  return { pass: JSON.stringify(row) === JSON.stringify(["Kessa Vire", "player"]) && JSON.stringify(column) === JSON.stringify(["Kessa Vire", "Hadrian Voric"]), row, column };
});

// ---- parseTargetShapeSpec ----

record("FORM4-PARSE-SHAPE-SPEC-01", "parseTargetShapeSpec reads random:N's count and leaves every other shape name bare", () => {
  const sb = buildSandbox(true);
  const parseTargetShapeSpec = sb.G("parseTargetShapeSpec");
  return {
    pass: JSON.stringify(parseTargetShapeSpec("random:3")) === JSON.stringify({ type: "random", n: 3 }) && JSON.stringify(parseTargetShapeSpec("column")) === JSON.stringify({ type: "column" }),
  };
});

// ---- isConcealed: always false today, no setter anywhere ----

record("FORM4-ISCONCEALED-DEFAULT-FALSE-01", "isConcealed is false for a plain enemy/ally/player reference with no .concealed flag set -- nothing sets this anywhere yet", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const isConcealed = sb.G("isConcealed");
  return { pass: isConcealed(s.combat.enemies[0]) === false && isConcealed(s.combat.player) === false && isConcealed(null) === false };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
