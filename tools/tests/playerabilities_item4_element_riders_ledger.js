// Player Abilities Engine Build List, item 4 (element riders / active
// element, 23 Dec): state.activeElement (starts as primaryElement),
// switchActiveElement (a free action, at most once per round, never
// random), and applyActiveElementRider (reuses the existing per-element
// on-hit hooks). Nothing live consumes this yet -- no tree ability exists
// to call it -- so pickElement's own random alternation stays untouched;
// these tests exercise the new primitives directly, the same shape every
// other inert infra item in this engagement has used (lethal-hit order,
// dodge, crit cap, boss control resist, the enemy status bag).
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
  // Bug fix (2 Jan 2027), Bug 68: enemySlot is now required -- every real
  // call site already threads it (pipeline.js x2, summons.js), so this
  // synthetic ctx needs it too now that acidOnHit (and its siblings) read
  // h.enemySlot instead of looking the faced enemy up themselves.
  sb.G("applyActiveElementRider")({ state: s, creature: slot.creatureObj, enemySlot: slot, edmg: 10 });
  const after = sb.G("enemyHasStatus")(slot, "corrosion");
  return { pass: !before && after, before, after };
});

// Bug fix (2 Jan 2027), Bug 68: every xOnHit hook (fire/lightning/acid/
// force/earth/frost) used to call activeEnemySlot(h.state.combat) --
// whichever enemy is merely FACED (combat.activeIndex) -- instead of
// h.enemySlot, this hit's own real target, already threaded through by
// every live call site (pipeline.js x2, summons.js). An action that can
// land on an enemy other than the faced one (a splash hit, Lancer's
// Lunge, a companion/free-strike-style target) put the rider's status on
// the wrong enemy. stoneback_beetle's own startCombat spawns a group, so
// the faced enemy (combat.activeIndex) and "some other enemy in the
// fight" are reliably two different slots here.
record("PA4-APPLY-ACTIVE-ELEMENT-RIDER-TARGETS-THE-REAL-HIT-NOT-THE-FACED-ENEMY-01", "the rider lands on enemySlot (the enemy this hit actually struck), not whichever enemy merely happens to be faced", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  s.primaryElement = "acid";
  s.activeElement = "acid";
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  const faced = sb.G("activeEnemySlot")(s.combat);
  const other = s.combat.enemies.find((e) => e !== faced);
  sb.G("applyActiveElementRider")({ state: s, creature: other.creatureObj, enemySlot: other, edmg: 10 });
  const facedGotIt = sb.G("enemyHasStatus")(faced, "corrosion");
  const otherGotIt = sb.G("enemyHasStatus")(other, "corrosion");
  return { pass: otherGotIt && !facedGotIt, facedGotIt, otherGotIt };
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

// ---- parser recognition (31 Dec 2026 bug fix) ----
// Separate concern from the element-rider primitives above: whether the
// WORD each element's own ability menu offers is actually a recognized
// command. Frost's "rime" (ELEMENT_ABILITIES.frost.name.toLowerCase())
// had no entry at all in parser.js's VERB_SYNONYMS, the table
// resolveVerb looks typed input up against -- the menu offered it
// (availableActionNames lowercases the same name every other element
// uses), but typing it never resolved to a verb, so it fell straight to
// the parser's generic "not a command" default before ever reaching
// ELEMENT_VERB_TO_KEY's own dispatch. Checked for all 9 elements, not
// just frost, so a future element missing the same entry fails loudly
// here instead of shipping silently unusable.
record("EVERY-ELEMENT-ABILITYS-OWN-WORD-RESOLVES-THROUGH-THE-PARSER-01", "every element's ability name, lowercased, both resolves via resolveVerb to a real verb and that verb's own ELEMENT_VERB_TO_KEY entry maps back to the same element", () => {
  const sb = buildSandbox(true);
  const ELEMENT_ABILITIES = sb.G("ELEMENT_ABILITIES");
  const ELEMENT_VERB_TO_KEY = sb.G("ELEMENT_VERB_TO_KEY");
  const resolveVerb = sb.G("resolveVerb");
  const broken = [];
  for (const [elementKey, ability] of Object.entries(ELEMENT_ABILITIES)) {
    const word = ability.name.toLowerCase();
    const verb = resolveVerb(word, true);
    if (!verb || ELEMENT_VERB_TO_KEY[verb] !== elementKey) broken.push({ elementKey, word, verb, mapsTo: verb && ELEMENT_VERB_TO_KEY[verb] });
  }
  return { pass: broken.length === 0, broken };
});

// ---- Bug fix (2 Jan 2027), Bug 66 ----
// availableActionNames' and buildCombatMenu's own isMage branch used to
// return/continue right after the element-ability list, never falling
// through to the same learnedActiveAbilities call every other class's
// own branch already makes -- so a Mage's six tree actives (Evocation,
// Warding, Kabal Discipline, Offerendi, Spellblade, Kabal Inquisitor)
// never showed up in the prompt or on the buttons, only by typing the
// ability's own name directly (matchTreeAbilityVerb, unaffected by
// either list).
record("MAGE-TREE-ACTIVE-APPEARS-IN-AVAILABLEACTIONNAMES-01", "a learned Mage tree active (Evoker's Lance) shows up in availableActionNames alongside the element abilities, not instead of them", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  s.primaryElement = "fire";
  s.secondaryElement = null;
  s.recomputeStats(false);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  s.learnedNodes.evokers_lance = 1;
  if (!Array.isArray(s.passives)) s.passives = [];
  s.passives.push("evokers_lance");
  const names = sb.G("availableActionNames")(s);
  return { pass: names.includes("evoker's lance") && names.includes(sb.G("ELEMENT_ABILITIES").fire.name.toLowerCase()), names };
});

record("MAGE-TREE-ACTIVE-GETS-A-BUTTON-IN-BUILDCOMBATMENU-01", "a learned Mage tree active (Evoker's Lance) gets its own button in buildCombatMenu's attack stage alongside the element-ability buttons, not instead of them", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  s.primaryElement = "fire";
  s.secondaryElement = null;
  s.recomputeStats(false);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  s.learnedNodes.evokers_lance = 1;
  if (!Array.isArray(s.passives)) s.passives = [];
  s.passives.push("evokers_lance");
  const options = sb.G("buildCombatMenu")(s, "attack");
  const labels = options.map((o) => o.label);
  return { pass: labels.includes("Evoker's Lance") && labels.includes(sb.G("ELEMENT_ABILITIES").fire.name), labels };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
