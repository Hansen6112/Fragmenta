// Formation/Ambush spec v0.2 (18 Dec handoff), step 5, §1.7: Reposition
// and forced movement. "Step 5 is live only through abilities" -- no
// ability declares a move yet (Slip, Wheel and Strike, Passing Strike,
// Shunt, Drag Through, Collapse the Lines are all named but unbuilt),
// so this is pure helper infrastructure, same unreachable-until-an-
// ability-exists shape as step 4, and for the same reason not in the
// boss_sweep list. Plain Node ledger (no Playwright) -- requires the
// real sandboxed engine via sim_common.js's buildSandbox.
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

// ---- the core move-or-swap mechanic, shared by Reposition and forced
// movement ----

record("FORM5-MOVE-TO-FREE-POSITION-01", "moving to a free position just relocates the mover -- no swap", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.G("startCombat")(s, "mirrorfish", 20);
  s.combat.player.position = "F2";
  const moveOrSwapPosition = sb.G("moveOrSwapPosition");
  const r = moveOrSwapPosition({ kind: "player" }, "B2", s);
  return { pass: r.ok === true && r.swapped === null && s.combat.player.position === "B2" };
});

record("FORM5-SWAP-WITH-OCCUPANT-01", "moving into an occupied position (a 'full row' slot) swaps the mover with that occupant, both sides updated", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  const kessa = s.recruitAlly("kessa");
  sb.G("startCombat")(s, "mirrorfish", 20);
  s.combat.player.position = "F2";
  kessa.position = "B1";
  const moveOrSwapPosition = sb.G("moveOrSwapPosition");
  const r = moveOrSwapPosition({ kind: "player" }, "B1", s);
  return { pass: r.ok === true && r.swapped && r.swapped.kind === "ally" && s.combat.player.position === "B1" && kessa.position === "F2" };
});

record("FORM5-INVALID-POSITION-FAILS-01", "an unrecognized position fails cleanly, changing nothing", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.G("startCombat")(s, "mirrorfish", 20);
  s.combat.player.position = "F2";
  const moveOrSwapPosition = sb.G("moveOrSwapPosition");
  const r = moveOrSwapPosition({ kind: "player" }, "Z9", s);
  return { pass: r.ok === false && r.swapped === null && s.combat.player.position === "F2" };
});

record("FORM5-SAME-POSITION-IS-A-NO-OP-FAILURE-01", "'moving' to your own current position fails rather than silently succeeding", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.G("startCombat")(s, "mirrorfish", 20);
  s.combat.player.position = "F2";
  const moveOrSwapPosition = sb.G("moveOrSwapPosition");
  const r = moveOrSwapPosition({ kind: "player" }, "F2", s);
  return { pass: r.ok === false };
});

record("FORM5-MOVER-NOT-ON-THE-FIELD-FAILS-01", "a mover with no position at all (not placed, or already removed) fails rather than throwing", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  const kessa = s.recruitAlly("kessa");
  sb.G("startCombat")(s, "mirrorfish", 20);
  kessa.position = null;
  const moveOrSwapPosition = sb.G("moveOrSwapPosition");
  const r = moveOrSwapPosition({ kind: "ally", ally: kessa }, "F1", s);
  return { pass: r.ok === false };
});

// ---- works for all 3 sides/kinds, and across sides independently ----

record("FORM5-ENEMY-SIDE-MOVE-AND-SWAP-01", "the same mechanic works on the enemy side: a free move and a swap between two pack members", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20); // pack: F2,F1,F3,B2,B1 -- B3 free
  const moveOrSwapPosition = sb.G("moveOrSwapPosition");
  const mover = { kind: "enemy", enemySlot: s.combat.enemies[0] }; // F2
  const free = moveOrSwapPosition(mover, "B3", s);
  const back = { kind: "enemy", enemySlot: s.combat.enemies[3] }; // B2
  const swap = moveOrSwapPosition(back, "F1", s); // F1 is occupied (slot 1)
  return {
    pass: free.ok && s.combat.enemies[0].position === "B3" && swap.ok && swap.swapped && swap.swapped.enemySlot === s.combat.enemies[1] && s.combat.enemies[3].position === "F1" && s.combat.enemies[1].position === "B2",
  };
});

record("FORM5-SIDES-ARE-INDEPENDENT-01", "a player-side move never touches the enemy side's positions, and vice versa", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.G("startCombat")(s, "mirrorfish", 20);
  s.combat.player.position = "F2";
  const enemyPositionBefore = s.combat.enemies[0].position;
  const moveOrSwapPosition = sb.G("moveOrSwapPosition");
  moveOrSwapPosition({ kind: "player" }, "B2", s);
  return { pass: s.combat.enemies[0].position === enemyPositionBefore };
});

// ---- recompute cover: no caching anywhere, confirmed by a live
// before/after round-trip through the real isBackRowCovered ----

record("FORM5-COVER-RECOMPUTES-IMMEDIATELY-AFTER-A-MOVE-01", "cover changes the instant a move lands -- nothing caches it, so 'after any move, recompute cover' is automatically satisfied", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  const kessa = s.recruitAlly("kessa");
  sb.G("startCombat")(s, "mirrorfish", 20);
  s.combat.player.position = "F2";
  kessa.position = "B3"; // different column -- not covered yet
  const isBackRowCovered = sb.G("isBackRowCovered");
  const before = isBackRowCovered("player", "B3", s);
  sb.G("moveOrSwapPosition")({ kind: "ally", ally: kessa }, "B2", s); // now behind the player's own column
  const after = isBackRowCovered("player", "B2", s);
  return { pass: before === false && after === true, before, after };
});

// ---- the Rider exception: a multi-position mount can't have its own
// row changed, by a direct move or by being swapped into one. No real
// creature/ally can be a multi-position mount today (isMultiPositionEntity
// is a hook nothing sets), so this is tested via the flag directly. ----

record("FORM5-RIDER-EXCEPTION-BLOCKS-MOVERS-OWN-ROW-CHANGE-01", "a multi-position mount can't move to a different row, but CAN still move within its own row", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.G("startCombat")(s, "mirrorfish", 20);
  s.combat.player.position = "F2";
  s.combat.player.multiPositionMount = true;
  const moveOrSwapPosition = sb.G("moveOrSwapPosition");
  const rowChange = moveOrSwapPosition({ kind: "player" }, "B2", s);
  const positionAfterBlockedMove = s.combat.player.position;
  const sameRow = moveOrSwapPosition({ kind: "player" }, "F1", s);
  return { pass: rowChange.ok === false && positionAfterBlockedMove === "F2" && sameRow.ok === true && s.combat.player.position === "F1" };
});

record("FORM5-RIDER-EXCEPTION-BLOCKS-A-SWAP-THAT-WOULD-MOVE-THE-OCCUPANT-INTO-A-NEW-ROW-01", "swapping into a multi-position mount's own slot fails too -- the swap would force the mount's own row to change, same exception, from the other direction", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  const kessa = s.recruitAlly("kessa");
  sb.G("startCombat")(s, "mirrorfish", 20);
  s.combat.player.position = "F2";
  kessa.position = "B2";
  kessa.multiPositionMount = true;
  const moveOrSwapPosition = sb.G("moveOrSwapPosition");
  const r = moveOrSwapPosition({ kind: "player" }, "B2", s);
  return { pass: r.ok === false && s.combat.player.position === "F2" && kessa.position === "B2" };
});

record("FORM5-RIDER-EXCEPTION-DOESNT-BLOCK-AN-ORDINARY-UNITS-ROW-CHANGE-01", "without the flag set, an ordinary unit can freely change row -- confirms the exception is opt-in, not a blanket restriction", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.G("startCombat")(s, "mirrorfish", 20);
  s.combat.player.position = "F2";
  const moveOrSwapPosition = sb.G("moveOrSwapPosition");
  const r = moveOrSwapPosition({ kind: "player" }, "B2", s);
  return { pass: r.ok === true && s.combat.player.position === "B2" };
});

// ---- isMultiPositionEntity: always false today, no setter anywhere ----

record("FORM5-ISMULTIPOSITIONENTITY-DEFAULT-FALSE-01", "isMultiPositionEntity is false for a plain reference -- nothing sets .multiPositionMount anywhere in the game today", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.G("startCombat")(s, "mirrorfish", 20);
  const isMultiPositionEntity = sb.G("isMultiPositionEntity");
  return { pass: isMultiPositionEntity(s.combat.player) === false && isMultiPositionEntity(s.combat.enemies[0]) === false && isMultiPositionEntity(null) === false };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
