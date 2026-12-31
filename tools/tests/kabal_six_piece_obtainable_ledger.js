// Bug fix (31 Dec 2026): follow-up to Bug 32 (Norrvael's six-piece set
// bonus could never apply). The same shape of bug -- confirmed to also
// affect Kabal's set after Tyler asked to check it. All 8 of Kabal's
// set-tagged items (data/items.js) were source: "faction", a reserved
// tag for a reputation/faction-reward system this file's own header
// says isn't built yet ("not obtainable today"). With 0 of 8 pieces
// ever actually reachable, NONE of Kabal's three set bonuses (2pc/4pc/
// 6pc, data/sets.js) could ever be met -- worse than Norrvael's gap
// (which still had 4 of 7 obtainable). Fixed by re-sourcing all 8 to
// "monster", matching the set's own non-set Kabal-flavored siblings
// ("a Kabal-forged conduit blade" etc.), which are all source:
// "monster". Plain Node ledger, same technique as
// norrvael_six_piece_obtainable_ledger.js.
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

const KABAL_SET_ITEMS = [
  "a Kabal dueling focus shaped as a narrow blade",
  "a Kabal ward-disc inscribed on both faces",
  "a Kabal examiner's silver circlet",
  "a Kabal river-thread vestment",
  "Kabal gesture-thread gloves",
  "a Kabal river-calibration ring",
  "an eight-stone Kabal river necklace",
  "a Kabal veil-agent's warded cloak",
];

record("KABAL-ALL-EIGHT-SET-ITEMS-TAGGED-AND-OBTAINABLE", "every one of Kabal's 8 set-tagged items is source:\"monster\" -- none left on the unbuilt \"faction\" source -- and so lands in COMBAT_LOOT_POOL at its own tier", () => {
  const sb = buildSandbox(true);
  const defs = sb.G("ITEM_DEFS");
  const pool = sb.G("COMBAT_LOOT_POOL");
  const bad = KABAL_SET_ITEMS.filter((name) => {
    const def = defs[name];
    return !def || def.set !== "Kabal" || def.source !== "monster" || !(pool[def.tier] || []).includes(name);
  });
  return { pass: bad.length === 0, bad };
});

function equipAllKabal(s) {
  s.equipment.mainhand = "a Kabal dueling focus shaped as a narrow blade";
  s.equipment.offhand = "a Kabal ward-disc inscribed on both faces";
  s.equipment.helmet = "a Kabal examiner's silver circlet";
  s.equipment.chest = "a Kabal river-thread vestment";
  s.equipment.gloves = "Kabal gesture-thread gloves";
  s.equipment.rings = "a Kabal river-calibration ring";
  s.equipment.necklace = "an eight-stone Kabal river necklace";
  s.equipment.cloak = "a Kabal veil-agent's warded cloak";
}

record("KABAL-EIGHT-PIECES-REACHES-SETPIECECOUNT-6", "equipping all 8 obtainable Kabal pieces reaches setPieceCount >= 6 and hasSetTier(..., 6)", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  equipAllKabal(s);
  const count = sb.G("setPieceCount")(s, "Kabal");
  return { pass: count === 8 && sb.G("hasSetTier")(s, "Kabal", 6) === true, count };
});

record("KABAL-SIX-PIECE-ACTUALLY-DOUBLES-CONDUIT-EASE-CHANCE", "with the 6pc threshold met, conduitEaseChance resolves to 0.4 (River Mastery), not the base 0.2", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  equipAllKabal(s);
  s.recomputeStats(false);
  const chance = sb.G("conduitEaseChance")(s);
  return { pass: chance === 0.4, chance };
});

record("KABAL-FOUR-PIECE-ACTUALLY-RAISES-ELEMENTAL-FOCUS-TO-1POINT15X", "with only mainhand+offhand+helmet+chest equipped (4pc, under the 6pc threshold), elementalFocusMultiplier still resolves to Kabal:4's own 1.15x", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("mage", 20);
  s.equipment.mainhand = "a Kabal dueling focus shaped as a narrow blade";
  s.equipment.offhand = "a Kabal ward-disc inscribed on both faces";
  s.equipment.helmet = "a Kabal examiner's silver circlet";
  s.equipment.chest = "a Kabal river-thread vestment";
  s.recomputeStats(false);
  const count = sb.G("setPieceCount")(s, "Kabal");
  const mult = sb.G("elementalFocusMultiplier")(s);
  return { pass: count === 4 && mult === 1.15, count, mult };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
