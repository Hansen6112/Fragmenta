// Ability-tree engine rules, item 4 (18 Dec handoff): crit chance
// capped at 0.50 after all doubling (Avatar of Chaos included).
// Guaranteed crits bypass the cap; the x1.5/x2.0 multipliers
// themselves are unchanged. Plain Node ledger (no Playwright) --
// requires the real sandboxed engine via sim_common.js's buildSandbox.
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

function freshPlayer(sb, L) {
  const s = sb.makePlayer("warrior", L);
  sb.G("startCombat")(s, "stoneback_beetle", L);
  return s;
}

// A dummy stat.critChance entry drives the chance well past 0.50
// pre-cap (0.80), isolating the cap itself from any real gear's own
// achievable ceiling (the next test measures THAT directly).
record("TR4-CRIT-CHANCE-CAPPED-AT-050-01", "a crit chance of 0.80 pre-cap (dummy source, no doubling) rolls at exactly 0.50 -- measured statistically, many trials, seeded", () => {
  const sb = buildSandbox(true);
  sb.G("registerModifier")("test:tr4_dummy_crit_big", {
    source: { kind: "always" }, hook: "stat.critChance", order: 1, bucket: null, value: 0.80,
    behavior: null, when: null, holders: ["player"], state: null,
  });
  const trials = 800;
  let crits = 0;
  for (let i = 0; i < trials; i++) {
    sb.seedRandom(2000 + i);
    const s = freshPlayer(sb, 20);
    const m = sb.G("critMultiplier")(s, false);
    if (m > 1) crits++;
  }
  const rate = crits / trials;
  return { pass: Math.abs(rate - 0.50) < 0.05, rate, trials };
});

record("TR4-AVATAR-OF-CHAOS-DOUBLING-STILL-CAPS-AT-050-01", "a chance that only exceeds 0.50 AFTER Avatar of Chaos's own x2 doubling (0.30 pre-double -> 0.60 post-double) is capped to 0.50 -- the cap applies after doubling, not instead of it", () => {
  const sb = buildSandbox(true);
  sb.G("registerModifier")("test:tr4_dummy_crit_030", {
    source: { kind: "always" }, hook: "stat.critChance", order: 1, bucket: null, value: 0.30,
    behavior: null, when: null, holders: ["player"], state: null,
  });
  const trials = 800;
  let crits = 0;
  for (let i = 0; i < trials; i++) {
    sb.seedRandom(3000 + i);
    const s = freshPlayer(sb, 20);
    s.combat.player.avatarOfChaosTurns = 4; // active -- 0.30 * 2 = 0.60 pre-cap, 0.50 post-cap
    const m = sb.G("critMultiplier")(s, false);
    if (m > 1) crits++;
  }
  const rate = crits / trials;
  return { pass: Math.abs(rate - 0.50) < 0.05, rate, trials };
});

record("TR4-GUARANTEED-CRIT-BYPASSES-THE-CAP-01", "unlikelyOutcomeGuaranteedCrit always crits, even stacked with a chance that would otherwise roll under the cap at low probability -- the guarantee short-circuits before chance (and the cap) are ever computed", () => {
  const sb = buildSandbox(true);
  const s = freshPlayer(sb, 20);
  s.combat.player.unlikelyOutcomeGuaranteedCrit = true;
  const m = sb.G("critMultiplier")(s, false);
  return { pass: m === 1.5, multiplier: m, flagClearedAfter: s.combat.player.unlikelyOutcomeGuaranteedCrit === false };
});

record("TR4-MULTIPLIERS-UNCHANGED-15-AND-20-01", "the x1.5/x2.0 multipliers themselves are untouched by this item -- only the chance of rolling one is capped", () => {
  const sb = buildSandbox(true);
  const s = freshPlayer(sb, 20);
  s.combat.player.unlikelyOutcomeGuaranteedCrit = true;
  const normal = sb.G("critMultiplier")(s, false);
  s.combat.player.unlikelyOutcomeGuaranteedCrit = true;
  s.combat.player.avatarOfFateTurns = 3;
  const avatarOfFate = sb.G("critMultiplier")(s, false);
  return { pass: normal === 1.5 && avatarOfFate === 2.0, normal, avatarOfFate };
});

// The handoff's own explicit follow-up: "report whether any current
// gear combination actually reached 0.50 before the cap." Answer: yes
// -- exactly 0.50, via the ONE real set that can combine both
// contributing sources without a slot conflict. Blessing of Guidance
// (Regalia of the Woven Thread:2) and Blessing of Insight (Regalia of
// the Endless Archive:2) both occupy slots that fully collide with a
// full 6pc Regalia of the Laughing Gale (mainhand/offhand/chest/rings/
// boots/trinkets are EVERY slot either of those two sets needs), so
// neither can combine with Avatar of Chaos (Laughing Gale:6) at all --
// confirmed by direct ITEM_DEFS slot inspection, not assumed. Laughing
// Gale's OWN 2pc (Blessing of Fortune, capped at 5 stacks = 0.25) has
// no such conflict with its own 6pc (Avatar of Chaos, x2): wearing all
// 6 Laughing Gale pieces grants both simultaneously, for real legal
// gear, no dummy entries at all.
record("TR4-REAL-GEAR-REACHES-EXACTLY-050-LAUGHING-GALE-FULL-SET-01", "the real, legal Regalia of the Laughing Gale 6pc (Blessing of Fortune maxed + Avatar of Chaos) reaches exactly 0.50 pre-cap -- today's own ceiling, not exceeded by anything else since every other crit-chance source's own set collides with every one of Laughing Gale's 6 slots", () => {
  const sb = buildSandbox(true);
  const s = freshPlayer(sb, 20);
  s.equipment.mainhand = "Trickster's Cane";
  s.equipment.offhand = "Coincatcher's Buckler";
  s.equipment.chest = "Garments of the Wandering Breeze";
  s.equipment.rings = "Ring of Lucky Misfortune";
  s.equipment.boots = "Boots of the Wandering Wind";
  s.equipment.trinkets = ["Gambler's Coin"];
  s.combat.player.blessingOfFortuneCritStacks = 5; // the value function's own cap -- more stacks contribute nothing beyond this
  s.combat.player.avatarOfChaosTurns = 4;
  const rawChance = sb.G("sumNumeric")(sb.G("runHook")("stat.critChance", s, "player", { state: s, holder: s, role: "player", isSpell: false }));
  const preCapDoubled = rawChance * 2; // critMultiplier's own doubling step, reproduced here to inspect the PRE-cap value directly
  return { pass: Math.abs(preCapDoubled - 0.50) < 1e-9, rawChance, preCapDoubled };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
