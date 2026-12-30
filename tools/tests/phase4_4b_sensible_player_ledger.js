// Phase 4 Step 4b (P4-9, 14 Dec): the "sensible reference player" policy
// (tools/sim/sim_common.js's expectedConsumables/determineEncounterClass/
// runFightSensible) -- a NEW, parallel harness function to the existing
// basic-attack-only runFight, so boss_sweep.js/plus3_run.js's own
// byte-identical reproducibility is never touched. This is a plain Node
// ledger (no Playwright): the code under test lives entirely in
// tools/sim/sim_common.js, which builds its OWN VM sandbox around the
// real engine scripts, so there's no browser page to drive. Same
// "RESULT: X/Y on stdout" contract tools/tests/run_all.js expects from
// every ledger in this suite, Playwright-based or not.
const { buildSandbox } = require("./plain_sandbox.js");
const { pickSeed } = require("./seed_rng");

const seed = pickSeed();
console.log(`seed: ${seed}`);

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

const sb = buildSandbox(true);

// ---- expectedConsumables ----
record("P4B-CONSUMABLES-TIER1-01", "L=3 (tier 1): the shop's own tier-1 healing potion + smelling salts, 3+2 stocked", () => {
  const c = sb.expectedConsumables(3);
  return { pass: c.healingItem === "a traveler's healing draught" && c.rallyItem === "smelling salts" && c.inventory.length === 5, c };
});
record("P4B-CONSUMABLES-TIER2-01", "L=9 (tier 2): the tier-2 healing potion", () => {
  const c = sb.expectedConsumables(9);
  return { pass: c.healingItem === "a physician's tonic", c };
});
record("P4B-CONSUMABLES-TIER3-01", "L=15 (tier 3): the tier-3 healing potion", () => {
  const c = sb.expectedConsumables(15);
  return { pass: c.healingItem === "a sealed vial of restorative draught", c };
});
record("P4B-CONSUMABLES-TIER4-CLAMPS-TO-SHOP-TIER3-01", "L=25 (gear tier 4) still carries the shop's tier-3 potion -- the shop has no tier-4 healing item", () => {
  const c4 = sb.expectedConsumables(25);
  const c3 = sb.expectedConsumables(15);
  return { pass: c4.healingItem === c3.healingItem, c4, c3 };
});

// ---- determineEncounterClass ----
record("P4B-ENCOUNTERCLASS-NORMAL-01", "A real normal-tagged BESTIARY anchor, spawned alone, reports encounterClass 'normal'", () => {
  sb.setSpawnMode("alone");
  const [id, t] = Object.entries(sb.BESTIARY).find(([id, t]) => !t.scriptedOnly && !t.friendly && !t.special && !t.statsAreFinal && t.dangerClass === "normal") || [];
  if (!id) return { pass: false, reason: "no normal anchor found" };
  const r = sb.runFightSensible({ cls: "warrior", L: 10, spawn: id, party: false, maxRounds: 3 });
  sb.setSpawnMode("asSpawned");
  return { pass: !!r && r.encounterClass === "normal", encounterClass: r && r.encounterClass, id };
});
record("P4B-ENCOUNTERCLASS-BOSS-01", "A real boss-tagged BESTIARY anchor, spawned alone, reports encounterClass 'boss' (the strongest -- here, only -- member's own class)", () => {
  sb.setSpawnMode("alone");
  const [id, t] = Object.entries(sb.BESTIARY).find(([id, t]) => !t.scriptedOnly && !t.friendly && !t.special && !t.statsAreFinal && t.dangerClass === "boss") || [];
  if (!id) return { pass: false, reason: "no boss anchor found" };
  const r = sb.runFightSensible({ cls: "warrior", L: 10, spawn: id, party: false, maxRounds: 3 });
  sb.setSpawnMode("asSpawned");
  return { pass: !!r && r.encounterClass === "boss", encounterClass: r && r.encounterClass, id };
});

// ---- runFightSensible: structural / no-crash across every class ----
record("P4B-SENSIBLE-NO-CRASH-ALL-CLASSES-01", "runFightSensible runs clean (no thrown error, a real result object) for every class, solo and in a full party, against an easy anchor", () => {
  const [easyId] = Object.entries(sb.BESTIARY).find(([id, t]) => !t.scriptedOnly && !t.friendly && !t.special && !t.statsAreFinal && t.dangerClass === "normal") || [];
  if (!easyId) return { pass: false, reason: "no normal anchor found" };
  sb.seedRandom(seed);
  for (const cls of sb.CLASS_IDS) {
    for (const party of [false, true]) {
      const r = sb.runFightSensible({ cls, L: 12, spawn: easyId, party, maxRounds: 200 });
      if (!r) return { pass: false, cls, party, reason: "null result (no combat started)" };
    }
  }
  return { pass: true };
});

// ---- runFightSensible: ability usage per class ----
// Tier 1 item 1 (24 Dec): the old Knowledge-gated Tactics (Feint/Decoy/
// Ambush/Disarm) this test originally named are gone with no fallback
// -- a Warrior now only has a real ability to use beyond basic attacks
// once a tree build has actually learned one, so this proves the same
// "not just basic attacks" claim via a real Breaker-primary reference
// build instead of raw Knowledge.
record("P4B-SENSIBLE-TACTICS-CLASS-USES-ABILITY-01", "A Warrior with a real ability-tree build actually uses a tree active (not just basic attacks) against a real living anchor", () => {
  const [easyId] = Object.entries(sb.BESTIARY).find(([id, t]) => !t.scriptedOnly && !t.friendly && !t.special && !t.statsAreFinal && t.dangerClass === "normal") || [];
  sb.seedRandom(seed);
  let total = 0;
  for (let i = 0; i < 10; i++) {
    const r = sb.runFightSensible({ cls: "warrior", L: 14, spawn: easyId, party: false, maxRounds: 200, abilityBuildPrimaryTree: "breaker" });
    total += Object.values(r.abilityUses).reduce((a, b) => a + b, 0);
  }
  return { pass: total > 0, total };
});
record("P4B-SENSIBLE-APOTHECARY-USES-TONIC-01", "An Apothecary with a Tonics build casts Rousing Tonic", () => {
  // APOTHECARY_ABILITIES (the legacy Knowledge-gated kit Rousing Tonic
  // used to also be reachable through, buildless, via plain Knowledge
  // growth) was removed 24 Dec, second Knowledge-gated-legacy removal
  // pass -- Tonics' own tree node is the only way to know it now, same
  // as every other class's tree actives, so this needs a real build
  // (abilityBuildPrimaryTree) to reach it at all, same technique every
  // other class's own "USES" test in this file already needs.
  const [easyId] = Object.entries(sb.BESTIARY).find(([id, t]) => !t.scriptedOnly && !t.friendly && !t.special && !t.statsAreFinal && t.dangerClass === "normal") || [];
  sb.seedRandom(seed);
  let total = 0;
  for (let i = 0; i < 10; i++) {
    const r = sb.runFightSensible({ cls: "apothecary", L: 10, spawn: easyId, party: false, maxRounds: 200, abilityBuildPrimaryTree: "tonics" });
    total += r.abilityUses.rousing_tonic || 0;
  }
  return { pass: total > 0, total };
});
// Mage's own $primaryElement fallback row (the old "knowledge-eligible,
// no build needed" path this test originally named) was dropped from
// REFERENCE_POLICY (Tyler, 25 Dec item 3) -- a Mage now only has a real
// ability to use beyond basic attacks once a tree build has actually
// learned one, same "not just basic attacks via a real build instead
// of raw Knowledge" fix the Warrior/Apothecary tests just above already
// needed when Tactics/APOTHECARY_ABILITIES were removed.
record("P4B-SENSIBLE-MAGE-USES-ELEMENT-01", "A Mage with a real ability-tree build actually uses a tree active (not just basic attacks)", () => {
  const [easyId] = Object.entries(sb.BESTIARY).find(([id, t]) => !t.scriptedOnly && !t.friendly && !t.special && !t.statsAreFinal && t.dangerClass === "normal") || [];
  sb.seedRandom(seed);
  let total = 0;
  for (let i = 0; i < 10; i++) {
    const r = sb.runFightSensible({ cls: "mage", L: 12, spawn: easyId, party: false, maxRounds: 200, abilityBuildPrimaryTree: "evocation" });
    total += Object.values(r.abilityUses).reduce((a, b) => a + b, 0);
  }
  return { pass: total > 0, total };
});
record("P4B-SENSIBLE-BRUISE-BELOW-KNOWLEDGE-NO-ABILITY-01", "A Bruise below Knowledge 10 (its own slower Knowledge growth) never casts an element ability -- falls back to basic attacks, not a crash or a silently-ineligible no-op", () => {
  const [easyId] = Object.entries(sb.BESTIARY).find(([id, t]) => !t.scriptedOnly && !t.friendly && !t.special && !t.statsAreFinal && t.dangerClass === "normal") || [];
  const probe = sb.makePlayer("bruise", 12);
  sb.equipPlayer(probe, 12, sb.gearFor);
  if (probe.knowledge >= 10) return { pass: true, skipped: true, reason: "bruise already Knowledge-eligible at L12 -- not the scenario this proves" };
  sb.seedRandom(seed);
  let total = 0, rounds = 0;
  for (let i = 0; i < 5; i++) {
    const r = sb.runFightSensible({ cls: "bruise", L: 12, spawn: easyId, party: false, maxRounds: 200 });
    total += Object.values(r.abilityUses).reduce((a, b) => a + b, 0);
    rounds += r.rounds;
  }
  return { pass: total === 0 && rounds > 0, total, rounds };
});

// ---- runFightSensible: heal / rally / flee behavior ----
record("P4B-SENSIBLE-HEALS-BELOW-35PCT-01", "Across many fights against a real elite anchor (solo, a level where the fight is winnable-but-risky -- confirmed by direct measurement, not a guaranteed 2-round death), the sensible player uses at least one healing item", () => {
  if (!sb.BESTIARY.ashwyrm) return { pass: false, reason: "ashwyrm no longer in BESTIARY -- pick a new elite fixture" };
  let totalHeals = 0;
  for (let sd = 1; sd <= 100; sd++) {
    sb.seedRandom(sd);
    const r = sb.runFightSensible({ cls: "warrior", L: 12, spawn: "ashwyrm", party: false, maxRounds: 100 });
    if (r) totalHeals += r.healsUsed;
  }
  return { pass: totalHeals > 0, totalHeals };
});
record("P4B-SENSIBLE-FLEE-AND-DEATHWITHRETREAT-SIGNAL-01", "Against a badly mismatched real world-boss anchor (solo, low level), across many seeds: some fights flee (fledAttempted), a successful flee is never also reported won or diedThisFight, and some fights show deathWithRetreat (flee attempted, then died anyway)", () => {
  if (!sb.BESTIARY.druith) return { pass: false, reason: "druith no longer in BESTIARY -- pick a new world_boss fixture" };
  let anyFled = 0, anyDeathWithRetreat = 0, badFledWin = 0, badFledDeath = 0;
  for (let sd = 1; sd <= 150; sd++) {
    sb.seedRandom(sd);
    // 26 Dec level-range load gave druith a real levelRange ([22,30]);
    // its effective level at a requested L10 rose from the old fallback's
    // 20 to 22, which was enough to make this "badly mismatched" solo
    // fight always-lethal-too-fast-to-flee. Bumped the ask to L18 so the
    // fight is still a bad mismatch but leaves room to flee or die-with-
    // retreat, same as this test always intended.
    const r = sb.runFightSensible({ cls: "warrior", L: 18, spawn: "druith", party: false, maxRounds: 100 });
    if (!r) continue;
    if (r.fledAttempted) anyFled++;
    if (r.deathWithRetreat) anyDeathWithRetreat++;
    if (r.fledSuccessfully && r.won) badFledWin++;
    if (r.fledSuccessfully && r.diedThisFight) badFledDeath++;
  }
  return { pass: anyFled > 0 && anyDeathWithRetreat > 0 && badFledWin === 0 && badFledDeath === 0, anyFled, anyDeathWithRetreat, badFledWin, badFledDeath };
});
record("P4B-SENSIBLE-RALLIES-A-FADING-ALLY-01", "In a full reference party against a real world-boss anchor (a level where allies actually go down -- confirmed by direct measurement), across many seeds, the sensible player rallies at least one fading ally", () => {
  if (!sb.BESTIARY.dreadroot) return { pass: false, reason: "dreadroot no longer in BESTIARY -- pick a new world_boss fixture" };
  let totalRallies = 0, totalAllyDeaths = 0;
  for (let sd = 1; sd <= 150; sd++) {
    sb.seedRandom(sd);
    const r = sb.runFightSensible({ cls: "warrior", L: 22, spawn: "dreadroot", party: true, maxRounds: 100 });
    if (r) { totalRallies += r.ralliesUsed; totalAllyDeaths += r.allyDeaths; }
  }
  return { pass: totalRallies > 0, totalRallies, totalAllyDeaths };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
process.exitCode = passed === ledger.length ? 0 : 1;
