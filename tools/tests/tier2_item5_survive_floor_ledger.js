// Engine Build List Tier 2, item 5 (survive-at-1 floor, generalized, 23
// Dec): "make the floor flag per combatant" -- checkAllyDeathPrevention
// generalizes checkDeathPrevention's own registry dispatch (runHook
// ("cheatDeath", ...)) to any ally, for Bulwark's The Last Wall,
// Offerendi's Martyr's Resolve, Rider's mount floor. No such ability
// exists yet (no registry entry declares holders: ["ally"] for this
// hook), so every test here registers its own stub entry directly,
// the same "test with stub abilities" shape treerules_item1's own
// TR1-FLOOR-* tests already used for the player side.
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

function freshPlayerWithAlly(sb, L) {
  const s = sb.makePlayer("warrior", L);
  const ally = s.recruitAlly("hadrian");
  sb.G("recomputeAllyStats")(ally, L);
  sb.G("startCombat")(s, "stoneback_beetle", L);
  return { s, ally };
}
let counter = 0;
function registerStubAllySave(sb, registerModifier) {
  const id = `t2i5_dummy_save_${counter++}`;
  sb.G("MODIFIER_BEHAVIORS")[id] = (ctx) => {
    ctx.holder.health = 1;
    return { stop: true, msg: `${ctx.holder.name} refuses to fall, standing at 1 Health.` };
  };
  registerModifier(`test:${id}`, {
    source: { kind: "always" }, hook: "cheatDeath", order: 1, bucket: null, value: null,
    behavior: id, when: () => true, holders: ["ally"], state: null,
  });
  return id;
}

record("T2I5-NO-SAVE-REGISTERED-FALLS-TO-FADING-UNCHANGED-01", "with no ally-holders cheatDeath entry registered, checkAllyDeathPrevention is a no-op and resolveAllyHitOutcome still starts Fading exactly as before", () => {
  const sb = buildSandbox(true);
  const { s, ally } = freshPlayerWithAlly(sb, 20);
  ally.health = 0;
  const saved = sb.G("checkAllyDeathPrevention")(s, ally);
  const r = sb.G("resolveAllyHitOutcome")(s, ally, "physical");
  return { pass: saved === null && r.died === false && ally.fading === true && ally.health === 0, saved, result: r };
});

record("T2I5-STUB-SAVE-FIRES-AND-SETS-FLOOR-01", "a registered holders:[\"ally\"] cheatDeath entry fires, sets health to 1, marks the shared floor used, and resolveAllyHitOutcome never starts Fading", () => {
  const sb = buildSandbox(true);
  const registerModifier = sb.G("registerModifier");
  registerStubAllySave(sb, registerModifier);
  const { s, ally } = freshPlayerWithAlly(sb, 20);
  ally.health = 0;
  const r = sb.G("resolveAllyHitOutcome")(s, ally, "physical");
  return { pass: r.died === false && ally.fading === false && ally.health === 1 && ally.cheatDeathFloorUsed === true, result: r, health: ally.health, floorUsed: ally.cheatDeathFloorUsed };
});

record("T2I5-FLOOR-ONCE-PER-FIGHT-02", "once this ally's own floor is spent, a second lethal hit the same fight gets no save and starts Fading", () => {
  const sb = buildSandbox(true);
  const registerModifier = sb.G("registerModifier");
  registerStubAllySave(sb, registerModifier);
  const { s, ally } = freshPlayerWithAlly(sb, 20);
  ally.health = 0;
  sb.G("resolveAllyHitOutcome")(s, ally, "physical"); // spends the floor
  ally.health = 0; // a second lethal hit
  const r2 = sb.G("resolveAllyHitOutcome")(s, ally, "physical");
  return { pass: r2.died === false && ally.fading === true, result: r2, fading: ally.fading };
});

record("T2I5-FLOOR-IS-PER-COMBATANT-NOT-SHARED-WITH-PLAYER-01", "spending the PLAYER's own combat.player.cheatDeathFloorUsed never affects a separate ally's own independent floor -- 'per combatant,' not one global flag", () => {
  const sb = buildSandbox(true);
  const registerModifier = sb.G("registerModifier");
  registerStubAllySave(sb, registerModifier);
  const { s, ally } = freshPlayerWithAlly(sb, 20);
  s.combat.player.cheatDeathFloorUsed = true; // the player's own floor already spent
  ally.health = 0;
  const r = sb.G("resolveAllyHitOutcome")(s, ally, "physical");
  return { pass: r.died === false && ally.fading === false && ally.health === 1, result: r };
});

record("T2I5-PLAYER-FLOOR-UNAFFECTED-BY-ALLY-FLOOR-01", "the reverse direction: an ally spending its own floor never touches combat.player.cheatDeathFloorUsed", () => {
  const sb = buildSandbox(true);
  const registerModifier = sb.G("registerModifier");
  registerStubAllySave(sb, registerModifier);
  const { s, ally } = freshPlayerWithAlly(sb, 20);
  ally.health = 0;
  sb.G("resolveAllyHitOutcome")(s, ally, "physical");
  return { pass: ally.cheatDeathFloorUsed === true && !s.combat.player.cheatDeathFloorUsed, allyFloor: ally.cheatDeathFloorUsed, playerFloor: s.combat.player.cheatDeathFloorUsed };
});

record("T2I5-FLOOR-RESETS-EACH-FIGHT-01", "ally.cheatDeathFloorUsed resets (deleted) by the next startCombat, same per-fight rebuild tempHealth already gets", () => {
  const sb = buildSandbox(true);
  const { s, ally } = freshPlayerWithAlly(sb, 20);
  ally.cheatDeathFloorUsed = true; // simulate a floor spent in fight 1
  sb.G("startCombat")(s, "stoneback_beetle", 20); // fight 2
  return { pass: ally.cheatDeathFloorUsed === undefined, value: ally.cheatDeathFloorUsed };
});

record("T2I5-SUMMON-NEVER-REACHES-THE-ALLY-FLOOR-01", "a summon at 0 Health still goes straight to destroySummon -- the ally floor check sits in the ally branch only, never the summon branch", () => {
  const sb = buildSandbox(true);
  const registerModifier = sb.G("registerModifier");
  registerStubAllySave(sb, registerModifier);
  const { s } = freshPlayerWithAlly(sb, 20);
  const summon = { name: "Test Golem", summon: true, alive: true, fading: false, health: 0, maxHealth: 50, injuries: [], equipment: {} };
  const r = sb.G("resolveAllyHitOutcome")(s, summon, "physical");
  return { pass: r.died === true && summon.alive === false && summon.cheatDeathFloorUsed === undefined, result: r };
});

record("T2I5-ABOVE-ZERO-HEALTH-NEVER-CONSULTS-THE-FLOOR-01", "checkAllyDeathPrevention is a plain null for an ally still above 0 Health -- never even reads cheatDeathFloorUsed", () => {
  const sb = buildSandbox(true);
  const { s, ally } = freshPlayerWithAlly(sb, 20);
  ally.health = 10;
  const saved = sb.G("checkAllyDeathPrevention")(s, ally);
  return { pass: saved === null, saved };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
