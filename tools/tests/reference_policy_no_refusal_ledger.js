// Refused casts (Tyler, 25 Dec item 2): sensibleClassAction used to pick
// a REFERENCE_POLICY row by checking referenceKnows + cooldown +
// condition only -- never whether the ability is actually usable right
// now (e.g. Bulwark's Shield Slam with no shield equipped). The real
// dispatch (resolver.js's requiresShield gate) refuses an unusable cast
// with a flavor line and returns BEFORE beginTurn, so no real game-time
// passes -- picking the same refused row every round just burns the
// sim's own round counter forever with zero progress (confirmed: a
// Breaker reference-build fight ran 47+ rounds this way, with up to
// 64/300 fights running over 25 rounds before this fix). The fix
// (tools/sim/sim_common.js's sensibleClassAction) adds a
// treeAbilityAvailable check, gated to only real tree-node ids (so
// $primaryElement/legacy-Knowledge/summon-trap-status rows, never tree
// nodes, are untouched) -- this ledger drives real fights for every one
// of the 15 real base-tree builds and asserts that invariant holds:
// whenever sensibleClassAction returns a tree-node pick, that pick is
// genuinely castable, never refused.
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

// Mirrors runFightSensible's own round loop (sim_common.js) closely
// enough to exercise the real dispatch, but skips the flee/heal/rally
// priority ahead of sensibleClassAction -- irrelevant to the invariant
// under test (whether a RETURNED pick is refused), and skipping it
// means every round actually reaches sensibleClassAction, maximizing
// how many picks get checked per fight.
function driveFightCheckingRefusals(sb, cls, tree, L, anchor, seed, maxRounds) {
  sb.seedRandom(seed);
  const s = sb.makePlayer(cls, L);
  if (tree) {
    const order = sb.buildReferenceAbilityBuild(cls, tree);
    sb.applyReferenceAbilityBuild(s, cls, order);
  }
  sb.equipPlayer(s, L, (lvl, primary, treeId) => sb.gearExpected(lvl, primary, treeId), tree);
  sb.G("startCombat")(s, anchor, L);
  if (!s.combat) return { refusals: [], rounds: 0, fightStarted: false };
  let rounds = 0;
  const refusals = [];
  while (s.combat && (s.health > 0 || s.playerDowned) && rounds < maxRounds && s.combat.enemies.some((e) => e.alive && e.hp > 0)) {
    if (s.playerDowned) {
      sb.G("resolveDownedRound")(s);
      rounds++;
      continue;
    }
    const picked = sb.sensibleClassAction(s, cls);
    if (picked) {
      const treeNode = sb.G("findClassTreeNode")(cls, picked.key);
      if (treeNode && !sb.G("treeAbilityAvailable")(s, picked.key)) {
        refusals.push({ round: rounds, ability: picked.key });
      }
      picked.fn();
    } else {
      sb.G("playerAttack")(s);
    }
    rounds++;
  }
  return { refusals, rounds, fightStarted: true };
}

const BUILDS = [
  ["warrior", "bulwark"], ["warrior", "breaker"], ["warrior", "onslaught"],
  ["scout", "marksman"], ["scout", "skirmisher"], ["scout", "lancer"],
  ["apothecary", "remedies"], ["apothecary", "tonics"], ["apothecary", "toxins"],
  ["mage", "evocation"], ["mage", "warding"], ["mage", "kabal_discipline"],
  ["bruise", "wildcasting"], ["bruise", "slipstream"], ["bruise", "hedgecraft"],
];
const ANCHORS = ["highway_captain", "stoneback_beetle", "druith"];
const LEVELS = [5, 13, 23];

for (const [cls, tree] of BUILDS) {
  record(
    `NO-REFUSAL-${cls.toUpperCase()}-${tree.toUpperCase()}-01`,
    `${cls}:${tree} -- sensibleClassAction never picks a refused tree ability across ${ANCHORS.length * LEVELS.length} fights`,
    () => {
      const sb = buildSandbox(true);
      let totalRefusals = [], totalFights = 0, maxRoundsSeen = 0;
      for (const anchor of ANCHORS) {
        for (const L of LEVELS) {
          const { refusals, rounds, fightStarted } = driveFightCheckingRefusals(sb, cls, tree, L, anchor, L * 1000 + anchor.length, 80);
          if (!fightStarted) continue;
          totalFights++;
          maxRoundsSeen = Math.max(maxRoundsSeen, rounds);
          totalRefusals = totalRefusals.concat(refusals);
        }
      }
      return { pass: totalRefusals.length === 0 && totalFights > 0, totalFights, maxRoundsSeen, refusals: totalRefusals };
    }
  );
}

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
