// Player Abilities Engine Build List, item 4 (element riders / active
// element, 23 Dec): state.activeElement (starts as primaryElement),
// switchActiveElement (a free action, at most once per round, never
// random), and applyActiveElementRider (reuses the existing per-element
// on-hit hooks). Nothing live consumes this yet -- no tree ability exists
// to call it -- so pickElement's own random alternation stays untouched;
// these tests exercise the new primitives directly, the same shape every
// other inert infra item in this engagement has used (lethal-hit order,
// dodge, crit cap, boss control resist, the enemy status bag).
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

record("PA4-STARTS-AS-PRIMARY-01", "makePlayer's own mage/bruise primaryElement roll leaves activeElement equal to it", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  return { pass: s.activeElement === s.primaryElement && !!s.activeElement, primaryElement: s.primaryElement, activeElement: s.activeElement };
});

record("PA4-SWITCH-TO-KNOWN-SECONDARY-OK-01", "switching to a known secondary element outside combat succeeds for free", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  s.primaryElement = "fire";
  s.secondaryElement = "frost";
  s.activeElement = "fire";
  const result = sb.G("switchActiveElement")(s, "frost");
  return { pass: result.ok && s.activeElement === "frost", result, activeElement: s.activeElement };
});

record("PA4-SWITCH-TO-UNKNOWN-ELEMENT-REJECTED-01", "switching to an element the player never opened themselves to is rejected, activeElement unchanged", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  s.primaryElement = "fire";
  s.secondaryElement = null;
  s.activeElement = "fire";
  const result = sb.G("switchActiveElement")(s, "lightning");
  return { pass: !result.ok && s.activeElement === "fire", result, activeElement: s.activeElement };
});

record("PA4-SWITCH-TO-SAME-ELEMENT-REJECTED-01", "switching to the element already active is rejected (no-op, not a wasted round)", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  s.primaryElement = "fire";
  s.activeElement = "fire";
  const result = sb.G("switchActiveElement")(s, "fire");
  return { pass: !result.ok, result };
});

record("PA4-SWITCH-ONCE-PER-ROUND-GATE-01", "a second switch attempt within the same round (no real action taken in between) is rejected", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  s.primaryElement = "fire";
  s.secondaryElement = "frost";
  s.tertiaryElement = "acid";
  s.activeElement = "fire";
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const first = sb.G("switchActiveElement")(s, "frost");
  const second = sb.G("switchActiveElement")(s, "acid");
  return { pass: first.ok && !second.ok && s.activeElement === "frost", first, second, activeElement: s.activeElement };
});

record("PA4-SWITCH-AGAIN-NEXT-ROUND-OK-01", "once a real action resolves (actionCounter advances), switching is allowed again", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  s.primaryElement = "fire";
  s.secondaryElement = "frost";
  s.tertiaryElement = "acid";
  s.activeElement = "fire";
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const first = sb.G("switchActiveElement")(s, "frost");
  sb.G("playerAttack")(s); // a real action -- advances actionCounter via beginTurn
  if (!s.combat) return { pass: false, reason: "fight ended before the second switch could be attempted", first };
  const second = sb.G("switchActiveElement")(s, "acid");
  return { pass: first.ok && second.ok && s.activeElement === "acid", first, second, activeElement: s.activeElement };
});

record("PA4-FREE-ACTION-NO-TURN-COST-01", "switching doesn't call beginTurn: turnTaken, cooldowns and actionCounter are all untouched", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  s.primaryElement = "fire";
  s.secondaryElement = "frost";
  s.activeElement = "fire";
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const beforeCounter = s.combat.player.actionCounter;
  const beforeTurnTaken = s.combat.turnTaken;
  const result = sb.G("switchActiveElement")(s, "frost");
  return {
    pass: result.ok && s.combat.player.actionCounter === beforeCounter && s.combat.turnTaken === beforeTurnTaken,
    beforeCounter, afterCounter: s.combat.player.actionCounter, beforeTurnTaken, afterTurnTaken: s.combat.turnTaken,
  };
});

// Mage class trees (23 Dec), Evocation: re-frozen now that Earth has a
// real rider (Crushed, earthOnHit) -- the doc's own table moves
// Stoneskin's OLD self-buff out to Warding, but Earth's rider SLOT is
// real (every element carries one), so "earth resolves to null" was
// never the intended end state, just where Item 4 stopped before any
// tree ability actually called the dispatch. null now only for "no
// active element at all."
record("PA4-ONHIT-HOOK-NAME-RESOLVES-PER-ELEMENT-01", "activeElementOnHitHookName resolves the same <element>OnHit naming ELEMENT_ABILITIES already uses, including earth (Evocation's Crushed rider) -- null only for no active element", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  const hookFor = (el) => { s.activeElement = el; return sb.G("activeElementOnHitHookName")(s); };
  const fire = hookFor("fire"), frost = hookFor("frost"), acid = hookFor("acid"), earth = hookFor("earth");
  s.activeElement = null;
  const none = sb.G("activeElementOnHitHookName")(s);
  return { pass: fire === "fireOnHit" && frost === "frostOnHit" && acid === "acidOnHit" && earth === "earthOnHit" && none === null, fire, frost, acid, earth, none };
});

record("PA4-APPLY-ACTIVE-ELEMENT-RIDER-DISPATCHES-REAL-HOOK-01", "applyActiveElementRider, with activeElement=acid, reuses the real acidOnHit hook end-to-end -- the enemy actually gets the corrosion status", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  s.primaryElement = "acid";
  s.activeElement = "acid";
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const slot = sb.G("activeEnemySlot")(s.combat);
  const before = sb.G("enemyHasStatus")(slot, "corrosion");
  sb.G("applyActiveElementRider")({ state: s, creature: slot.creatureObj, edmg: 10 });
  const after = sb.G("enemyHasStatus")(slot, "corrosion");
  return { pass: !before && after, before, after };
});

record("PA4-APPLY-ACTIVE-ELEMENT-RIDER-NO-HOOK-IS-A-SAFE-NOOP-01", "applyActiveElementRider with no active element (or earth) returns empty lines instead of throwing", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const slot = sb.G("activeEnemySlot")(s.combat);
  const result = sb.G("applyActiveElementRider")({ state: s, creature: slot.creatureObj, edmg: 10 });
  return { pass: Array.isArray(result.lines) && result.lines.length === 0, result };
});

record("PA4-PICKELEMENT-UNCHANGED-BY-THIS-ITEM-01", "pickElement's own random primary/secondary alternation is untouched -- nothing live wires activeElement into it yet", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  s.primaryElement = "fire";
  s.secondaryElement = "frost";
  s.activeElement = "frost"; // deliberately different from primary, to prove pickElement doesn't read it
  sb.seedRandom(42);
  const seen = new Set();
  for (let i = 0; i < 40; i++) seen.add(sb.G("pickElement")(s));
  return { pass: seen.has("fire") && seen.has("frost") && seen.size === 2, seen: [...seen] };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
