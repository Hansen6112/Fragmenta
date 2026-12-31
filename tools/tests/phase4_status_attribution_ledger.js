// Phase 4: status attribution in the gate, prep for 4e (17 Dec
// handoff, item 4). Plain Node ledger (no Playwright) -- requires the
// real sandboxed engine via sim_common.js's buildSandbox, same as the
// other sim-backed ledgers.
//
// Three counters to prove, per the handoff's own "Done when" ("the
// fields show up in gate output and a test checks them on one seeded
// cell that features each status"):
//   1. Shocked: applications per fight, and rounds lost to it.
//   2. Heated Mist: damage share of total incoming damage, and
//      killing-blow/fade attribution.
//   3. Healing: total per fight, and the largest single heal.
// Each needs DAMAGE_TYPES_V2 on (buildSandbox(true)) -- Shocked and
// Heated Mist's own burning both route through creature.variantStatus
// (js/engine/combat.js), which is gated on that switch; confirmed
// directly (0 applications with it off, real applications with it on)
// before writing this file. balance_gate.js's own sandbox already
// builds this way.
const { buildSandbox } = require("./plain_sandbox.js");
const { newBucket, foldFight, summarizeBucket } = require("../budget/balance_gate.js");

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

// Bug fix (31 Dec 2026): this cell originally pit a level-10 warrior,
// spawnMode "alone" (no allies), against youngSkrelDrak (hp:202,
// atk:59 -- bestiary.js) -- a curb-stomp regardless of player level
// (confirmed by direct instrumentation: only ~1-4 total player attack
// rolls across all 20 seeded fights, 0 wins even at L50, since the
// creature's own fixed stats don't scale down and "alone" strips any
// ally support). Shocked's real -10 acc penalty was never the
// problem -- directly confirmed hitChance dropping from 0.59 to 0.29
// for this exact matchup when Shocked -- the fight just never lasted
// long enough to roll enough player attacks to show it. Swapped to
// ancientSkrelDrak (hp:66, atk:1 -- a "boss"-tagged but much weaker-
// in-melee creature) with forceVariant: "lightning" at L23, the exact
// creature+level the sibling Heated Mist cell right below already
// uses successfully (forceVariant: "heated_mist" there) -- its
// elementVariants is the same SKREL_DRAK_VARIANTS array, so "lightning"
// (Shocked) is just as real a variant on it as "heated_mist" (Burning).
// Confirmed directly: 507 total player attacks, 82 Shocked
// applications, 140 rounds lost across the same 20 seeds.
record("P4SA-SHOCKED-APPLICATIONS-AND-ROUNDS-LOST-01", "a seeded cell against a lightning-variant Drake (ancientSkrelDrak, forceVariant: 'lightning' -- js/data/bestiary.js's own shocked-inflicting variant) racks up real Shocked applications and rounds lost to it", () => {
  const sb = buildSandbox(true);
  let applications = 0, roundsLost = 0, fights = 0;
  for (let seed = 1; seed <= 20; seed++) {
    sb.seedRandom(seed);
    const r = sb.runFightSensible({ cls: "warrior", L: 23, spawn: "ancientSkrelDrak", forceVariant: "lightning", spawnMode: "alone", maxRounds: 30 });
    if (!r) continue;
    fights++;
    applications += r.statusCounters.shockedApplications;
    roundsLost += r.statusCounters.shockedRoundsLost;
  }
  return { pass: fights > 0 && applications > 0 && roundsLost > 0, fights, applications, roundsLost };
});

record("P4SA-SHOCKED-ZERO-WITHOUT-DAMAGE-TYPES-V2-01", "the same lightning-variant cell produces zero Shocked applications with DAMAGE_TYPES_V2 off -- confirms the counter reads a real engine gate, not a harness-side fabrication", () => {
  const sb = buildSandbox(false);
  let applications = 0;
  for (let seed = 1; seed <= 20; seed++) {
    sb.seedRandom(seed);
    const r = sb.runFightSensible({ cls: "warrior", L: 23, spawn: "ancientSkrelDrak", forceVariant: "lightning", spawnMode: "alone", maxRounds: 30 });
    if (r) applications += r.statusCounters.shockedApplications;
  }
  return { pass: applications === 0, applications };
});

record("P4SA-HEATED-MIST-DAMAGE-SHARE-AND-ATTRIBUTION-01", "a seeded cell against the heated_mist variant (ancientSkrelDrak, forceVariant: 'heated_mist') produces real burning-tick damage, counted toward total incoming damage too, with burningDamage never exceeding the total", () => {
  const sb = buildSandbox(true);
  let burningSum = 0, totalSum = 0, fights = 0;
  for (let seed = 1; seed <= 20; seed++) {
    sb.seedRandom(seed);
    const r = sb.runFightSensible({ cls: "warrior", L: 23, spawn: "ancientSkrelDrak", forceVariant: "heated_mist", spawnMode: "alone", maxRounds: 30 });
    if (!r) continue;
    fights++;
    burningSum += r.statusCounters.burningDamage;
    totalSum += r.statusCounters.totalIncomingDamage;
    if (r.statusCounters.burningDamage > r.statusCounters.totalIncomingDamage) throw new Error("burningDamage exceeded totalIncomingDamage in one fight");
  }
  return { pass: fights > 0 && burningSum > 0 && totalSum >= burningSum, fights, burningSum, totalSum };
});

record("P4SA-HEATED-MIST-KILLING-BLOW-ATTRIBUTION-01", "burningKillingBlow fires when a burning tick drops the player from >0 HP to <=0 HP -- checked directly against a player forced to 1 HP right before a known-lethal tick, not inferred from a real fight's own RNG", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 10);
  sb.equipPlayer(s, 10, sb.gearFor);
  sb.G("startCombat")(s, "stoneback_beetle", 10);
  if (!s.combat) return { pass: false, reason: "combat did not start" };
  s.health = 1;
  sb.resetStatusCounters();
  sb.G("resolvePlayerDotTick")(s, "burning", 999, "Heated Mist");
  const counters = sb.getStatusCounters();
  return { pass: counters.burningKillingBlow === true, healthAfter: s.health, counters };
});

record("P4SA-HEATED-MIST-FADE-ATTRIBUTION-01", "burningFade fires when a burning tick flips an ally's own fading flag false -> true, read the same way as the killing-blow case above", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 10);
  sb.equipPlayer(s, 10, sb.gearFor);
  sb.buildLegalParty(s, 10, sb.gearFor);
  const kessa = s.party.find((a) => a.defId === "kessa");
  kessa.health = 1;
  sb.G("startCombat")(s, "stoneback_beetle", 10);
  if (!s.combat) return { pass: false, reason: "combat did not start" };
  sb.resetStatusCounters();
  sb.G("resolveAllyDotTick")(s, kessa, "burning", 999, "Heated Mist");
  const counters = sb.getStatusCounters();
  return { pass: counters.burningFade === true, kessaFading: kessa.fading, counters };
});

record("P4SA-HEALING-TOTAL-AND-LARGEST-SINGLE-HEAL-01", "a seeded cell where the player drinks a healing item (forced low HP, a carried healing item) racks up a non-zero healingTotal with healingMax equal to the single largest heal, not the sum", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("apothecary", 10);
  sb.equipPlayer(s, 10, sb.gearFor);
  s.health = Math.floor(s.maxHealth * 0.2);
  const stock = sb.expectedConsumables(10);
  s.inventory = s.inventory.concat(stock.inventory);
  sb.seedRandom(7);
  sb.G("startCombat")(s, "stoneback_beetle", 10);
  if (!s.combat) return { pass: false, reason: "combat did not start" };
  sb.resetStatusCounters();
  sb.G("useItem")(s, stock.healingItem);
  const healOne = sb.getStatusCounters().healingTotal;
  sb.G("useItem")(s, stock.healingItem);
  const counters = sb.getStatusCounters();
  return {
    pass: healOne > 0 && counters.healingTotal === healOne * 2 && counters.healingMax === healOne,
    healOne, counters,
  };
});

record("P4SA-GATE-BUCKET-AGGREGATES-STATUS-COUNTERS-ACROSS-FIGHTS-01", "balance_gate.js's own newBucket/foldFight/summarizeBucket correctly sum shockedApplications/shockedRoundsLost/healing across multiple fights, with largestSingleHeal tracking the max, not the sum", () => {
  const bucket = newBucket();
  const fightResults = [
    { won: true, fledAttempted: false, deathWithRetreat: false, diedThisFight: false, companionDeaths: 0, mercenaryDeaths: 0, resolveLost: 0, rounds: 5, playerHpFrac: 1, allyHpFrac: null, injuryGroups: {}, allyInjuryGroups: {}, statusCounters: { shockedApplications: 2, shockedRoundsLost: 1, burningDamage: 0, totalIncomingDamage: 10, burningKillingBlow: false, burningFade: false, healingTotal: 15, healingMax: 15 } },
    { won: true, fledAttempted: false, deathWithRetreat: false, diedThisFight: false, companionDeaths: 0, mercenaryDeaths: 0, resolveLost: 0, rounds: 5, playerHpFrac: 1, allyHpFrac: null, injuryGroups: {}, allyInjuryGroups: {}, statusCounters: { shockedApplications: 1, shockedRoundsLost: 0, burningDamage: 0, totalIncomingDamage: 10, burningKillingBlow: false, burningFade: false, healingTotal: 40, healingMax: 40 } },
  ];
  for (const r of fightResults) foldFight(bucket, r);
  const s = summarizeBucket(bucket);
  return {
    pass: s.shockedApplicationsPerFight === 1.5 && s.shockedRoundsLostPerFight === 0.5 && s.healingPerFight === 27.5 && s.largestSingleHeal === 40,
    summary: s,
  };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
process.exitCode = passed === ledger.length ? 0 : 1;
