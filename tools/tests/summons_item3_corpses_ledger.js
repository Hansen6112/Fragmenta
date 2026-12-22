// Summons and traps spec v0.2 (22 Dec, Tyler-approved), Part 3 step 3:
// corpses (§1.7) -- the corpse record, once-per-corpse raising
// (Raise Sul-Keth/Ossuary-style stubs), and the noCorpse candidate CSV
// generator. Not live -- stub abilities throughout, same as steps 1-2.
const { buildSandbox } = require("../sim/sim_common.js");
const fs = require("fs");
const path = require("path");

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

function forceKill(sb, s, idx) {
  s.combat.activeIndex = idx;
  s.combat.enemies[idx].hp = 0;
  return sb.G("resolveKill")(s, s.combat.enemies[idx].creatureObj);
}

// ---- §1.7: the corpse record ----

record("SUM3-CORPSE-RECORDED-ON-DEATH-01", "a corpse record (id, position, used:false) is pushed to state.combat.corpses when an enemy dies", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20); // pack, keeps combat alive after one death
  const position = s.combat.enemies[0].position;
  forceKill(sb, s, 0);
  const corpse = s.combat.corpses && s.combat.corpses[0];
  return { pass: !!corpse && corpse.position === position && corpse.used === false && typeof corpse.id === "string" && corpse.id.length > 0, corpse };
});

record("SUM3-CORPSE-SKIPPED-FOR-NOCORPSE-CREATURE-01", "a creature flagged noCorpse:true leaves no corpse record", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  s.combat.enemies[0].creatureObj.noCorpse = true;
  forceKill(sb, s, 0);
  return { pass: !s.combat.corpses || s.combat.corpses.length === 0 };
});

record("SUM3-MULTIPLE-DEATHS-EACH-LEAVE-OWN-CORPSE-01", "each of several deaths this fight leaves its own corpse record, independently", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  forceKill(sb, s, 0);
  if (s.combat) forceKill(sb, s, 1);
  return { pass: !!s.combat && s.combat.corpses.length === 2 && s.combat.corpses.every((c) => !c.used) };
});

// ---- §1.7: raising (Raise Sul-Keth / Ossuary stubs) ----

record("SUM3-RAISE-ONE-USES-OLDEST-UNUSED-CORPSE-01", "raiseCorpseAsSkeleton consumes exactly one unused corpse and creates a skeleton summon", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  forceKill(sb, s, 0);
  const result = sb.G("raiseCorpseAsSkeleton")(s, { name: "Risen", health: 60, maxHealth: 60, atk: 20 });
  return { pass: result.created && result.summon.summonKind === "skeleton" && s.combat.corpses[0].used === true };
});

record("SUM3-RAISE-NOTHING-WITH-NO-CORPSES-01", "raiseCorpseAsSkeleton does nothing (created:false) when there's no corpse to raise -- Raise Sul-Keth's own 'does nothing if there are none'", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "gloomhawk", 20);
  const before = s.party.length;
  const result = sb.G("raiseCorpseAsSkeleton")(s, { name: "Risen", health: 60, maxHealth: 60, atk: 20 });
  return { pass: result.created === false && s.party.length === before };
});

record("SUM3-CORPSE-RAISED-ONCE-PER-FIGHT-01", "a corpse already used can't be raised again -- a second raise attempt with only 1 corpse available does nothing", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  forceKill(sb, s, 0);
  const raiseCorpseAsSkeleton = sb.G("raiseCorpseAsSkeleton");
  const first = raiseCorpseAsSkeleton(s, { name: "First", health: 60, maxHealth: 60, atk: 20 });
  const second = raiseCorpseAsSkeleton(s, { name: "Second", health: 60, maxHealth: 60, atk: 20 });
  return { pass: first.created === true && second.created === false };
});

record("SUM3-RAISE-FAILED-PLACEMENT-DOES-NOT-CONSUME-CORPSE-01", "if the resulting skeleton can't be placed (no room), the corpse is NOT marked used -- it stays available for a later attempt", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  forceKill(sb, s, 0);
  // Saturate every position so the skeleton has nowhere to go.
  const FORMATION_POSITIONS = ["F1", "F2", "F3", "B1", "B2", "B3"];
  FORMATION_POSITIONS.forEach((p, i) => {
    if (p === s.combat.player.position) return;
    s.party.push({ summon: true, summonKind: "construct", owner: "player", name: `Filler${i}`, alive: true, health: 1, maxHealth: 1, position: p, fading: false, summonOrder: 0 });
  });
  const result = sb.G("raiseCorpseAsSkeleton")(s, { name: "Risen", health: 60, maxHealth: 60, atk: 20 });
  return { pass: result.created === false && s.combat.corpses[0].used === false };
});

record("SUM3-OSSUARY-RAISES-UP-TO-THREE-01", "raiseCorpsesAsSkeletons raises up to maxCount corpses, one skeleton each, stopping when corpses run out", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20); // 5-enemy pack
  forceKill(sb, s, 0);
  forceKill(sb, s, 1);
  const result = sb.G("raiseCorpsesAsSkeletons")(s, 3, { name: "Bone", health: 60, maxHealth: 60, atk: 20, expiresInRounds: 3 });
  return { pass: result.summons.length === 2 && result.summons.every((sm) => sm.summonKind === "skeleton" && sm.expiresInRounds === 3) && s.combat.corpses.every((c) => c.used) };
});

record("SUM3-OSSUARY-STOPS-WHEN-OUT-OF-ROOM-01", "raiseCorpsesAsSkeletons stops early once positions run out, even with unused corpses remaining", () => {
  const sb = buildSandbox(true);
  const s = makeState(sb);
  sb.seedRandom(1);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  forceKill(sb, s, 0);
  forceKill(sb, s, 1);
  if (s.combat) forceKill(sb, s, 2);
  // Leave only ONE free position (F1/F2/F3/B1/B2 minus the player's own
  // spot and one filler) before raising, so the 3rd skeleton has
  // nowhere to go.
  const FORMATION_POSITIONS = ["F1", "F2", "F3", "B1", "B2", "B3"].filter((p) => p !== s.combat.player.position);
  FORMATION_POSITIONS.slice(0, FORMATION_POSITIONS.length - 1).forEach((p, i) => {
    s.party.push({ summon: true, summonKind: "construct", owner: "player", name: `Filler${i}`, alive: true, health: 1, maxHealth: 1, position: p, fading: false, summonOrder: 0 });
  });
  const result = sb.G("raiseCorpsesAsSkeletons")(s, 3, { name: "Bone", health: 60, maxHealth: 60, atk: 20 });
  const unusedLeft = s.combat.corpses.filter((c) => !c.used).length;
  return { pass: result.summons.length === 1 && unusedLeft >= 1 };
});

// ---- the noCorpse candidate CSV generator ----

record("SUM3-NOCORPSE-GENERATOR-WRITES-CSV-01", "generate_nocorpse_candidates.js runs and writes a CSV flagging construct-faction and elemental/spirit-named creatures, without touching bestiary.js", () => {
  const ROOT = path.resolve(__dirname, "..", "..");
  const bestiaryBefore = fs.readFileSync(path.join(ROOT, "js", "data", "bestiary.js"), "utf8");
  const { execFileSync } = require("child_process");
  const out = execFileSync(process.execPath, [path.join(ROOT, "tools", "generate_nocorpse_candidates.js")], { encoding: "utf8" });
  const bestiaryAfter = fs.readFileSync(path.join(ROOT, "js", "data", "bestiary.js"), "utf8");
  const csvPath = path.join(ROOT, "tools", "nocorpse_candidates.csv");
  const csv = fs.readFileSync(csvPath, "utf8");
  const lines = csv.trim().split("\n");
  const header = lines[0];
  const dataLines = lines.slice(1);
  const candidateLines = dataLines.filter((l) => /,true,/.test(l));
  return {
    pass: bestiaryBefore === bestiaryAfter && header === "id,name,faction,archetype,dangerClass,candidate,reason" && candidateLines.length > 0 && /construct/i.test(csv) && /elemental/i.test(csv),
    candidateCount: candidateLines.length,
    outTail: out.split("\n").slice(0, 2).join(" / "),
  };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
