// Bug fix (31 Dec 2026), Bug 32: "Norrvael's six-piece bonus can never
// apply." Of the set's 7 set-tagged items (data/items.js), 4
// (sword/shield/cuirass/ring) were source: "monster" (reachable from an
// ordinary kill, data/items.js's own COMBAT_LOOT_POOL, built at load
// time from every source:"monster" item) but 3 (visor/greaves/cloak)
// were source: "contract" -- a RESERVED tag for a guild-contract system
// this file's own header says isn't built yet ("not obtainable today").
// With only 4 of 7 pieces ever actually reachable, set:Norrvael:6
// (modifiers.js, requires setPieceCount >= 6) could never be met no
// matter how the other non-set slots were filled. Fixed by matching the
// 3 outliers to their own set's dominant source, "monster". Plain Node
// ledger, same "test the mechanism directly" technique
// enemystatus_item1_bag_ledger.js already uses.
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

const NORRVAEL_SET_ITEMS = [
  "a Norrvael boarding sword",
  "a Norrvael steel-rimmed shield",
  "a Norrvael mist-watch visor",
  "a Norrvael cliff-guard cuirass",
  "Norrvael mist-crossing greaves",
  "a Norrvael stormglass ring",
  "a Norrvael storm-cloak sewn with drake sinew",
];

record("NORRVAEL-ALL-SEVEN-SET-ITEMS-TAGGED-AND-OBTAINABLE", "every one of Norrvael's 7 set-tagged items is source:\"monster\" -- none left on the unbuilt \"contract\" source -- and so lands in COMBAT_LOOT_POOL at its own tier", () => {
  const sb = buildSandbox(true);
  const defs = sb.G("ITEM_DEFS");
  const pool = sb.G("COMBAT_LOOT_POOL");
  const bad = NORRVAEL_SET_ITEMS.filter((name) => {
    const def = defs[name];
    return !def || def.set !== "Norrvael" || def.source !== "monster" || !(pool[def.tier] || []).includes(name);
  });
  return { pass: bad.length === 0, bad };
});

record("NORRVAEL-SIX-PIECES-REACHES-SETPIECECOUNT-6", "equipping 6 of the 7 obtainable Norrvael pieces (skipping the weapon, so a non-set opening_reach weapon can go in mainhand) reaches setPieceCount >= 6 and hasSetTier(..., 6)", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  s.equipment.mainhand = "a Norrvael storm-rider lance"; // non-set, carries effects:["opening_reach"]
  s.equipment.offhand = "a Norrvael steel-rimmed shield";
  s.equipment.helmet = "a Norrvael mist-watch visor";
  s.equipment.chest = "a Norrvael cliff-guard cuirass";
  s.equipment.boots = "Norrvael mist-crossing greaves";
  s.equipment.rings = "a Norrvael stormglass ring";
  s.equipment.cloak = "a Norrvael storm-cloak sewn with drake sinew";
  const count = sb.G("setPieceCount")(s, "Norrvael");
  return { pass: count === 6 && sb.G("hasSetTier")(s, "Norrvael", 6) === true, count };
});

record("NORRVAEL-SIX-PIECE-ACTUALLY-UPGRADES-OPENING-REACH-TO-1POINT3X", "with the 6pc threshold met (as above) and opening_reach active, Opening Reach's own hit multiplier resolves to 1.3x, not the base 1.15x", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  s.equipment.mainhand = "a Norrvael storm-rider lance";
  s.equipment.offhand = "a Norrvael steel-rimmed shield";
  s.equipment.helmet = "a Norrvael mist-watch visor";
  s.equipment.chest = "a Norrvael cliff-guard cuirass";
  s.equipment.boots = "Norrvael mist-crossing greaves";
  s.equipment.rings = "a Norrvael stormglass ring";
  s.equipment.cloak = "a Norrvael storm-cloak sewn with drake sinew";
  s.recomputeStats(false);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const v = sb.G("runHookEntryValue")("effect:opening_reach", s, "player", { state: s, holder: s, role: "player" });
  return { pass: v === 1.3, value: v };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
