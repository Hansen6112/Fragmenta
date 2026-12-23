// Engine Build List Tier 2, item 12 (exclusive ability pair, 23 Dec):
// "taking one node locks the other until a respec." Serves the Mage's
// Summoner (Summon Construct / Bind Familiars, each locking the
// other's WHOLE FORK) and the Apothecary's Remedies (Attendant's
// Instinct / Self-Reliant, a plain two-node pair). No ability-tree
// point-allocation system exists anywhere in this engine yet, so every
// test here drives canTakeExclusiveNode/takeNode/respecNode directly
// against a bare stub "unlocked nodes" dict.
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

record("T2I12-CAN-TAKE-WHEN-NOTHING-UNLOCKED-01", "a fresh, empty unlocked-nodes dict allows taking either side of a pair", () => {
  const sb = buildSandbox(true);
  const unlocked = {};
  return { pass: sb.G("canTakeExclusiveNode")(unlocked, ["self_reliant"]) === true && sb.G("canTakeExclusiveNode")(unlocked, ["attendants_instinct"]) === true };
});

record("T2I12-ATTENDANTS-INSTINCT-SELF-RELIANT-SHAPE-01", "Remedies' own simple two-node pair: taking Attendant's Instinct locks Self-Reliant, and vice versa isn't possible once taken", () => {
  const sb = buildSandbox(true);
  const unlocked = {};
  const canTake = sb.G("canTakeExclusiveNode")(unlocked, ["self_reliant"]);
  sb.G("takeNode")(unlocked, "attendants_instinct");
  const selfReliantNowBlocked = sb.G("canTakeExclusiveNode")(unlocked, ["attendants_instinct"]) === false;
  return { pass: canTake === true && selfReliantNowBlocked, unlocked };
});

record("T2I12-RESPEC-REOPENS-THE-LOCKED-PARTNER-01", "respecNode removes the taken node, and the partner becomes takeable again -- 'until a respec'", () => {
  const sb = buildSandbox(true);
  const unlocked = {};
  sb.G("takeNode")(unlocked, "attendants_instinct");
  sb.G("respecNode")(unlocked, "attendants_instinct");
  return { pass: sb.G("canTakeExclusiveNode")(unlocked, ["attendants_instinct"]) === true, unlocked };
});

record("T2I12-SUMMONER-WHOLE-FORK-LOCK-SHAPE-01", "Summoner's own shape: taking Summon Construct locks every node in the Familiars fork, checked by passing the Constructs side's own ids as each Familiars node's exclusivePartnerIds", () => {
  const sb = buildSandbox(true);
  const unlocked = {};
  const constructsSide = ["summon_construct", "reinforced_carvings", "standing_orders"];
  sb.G("takeNode")(unlocked, "summon_construct");
  // Trying to take ANY Familiars-fork node checks against the whole
  // Constructs side as its own exclusivePartnerIds -- blocked the
  // instant summon_construct itself is in that list and unlocked.
  const canTakeBindFamiliars = sb.G("canTakeExclusiveNode")(unlocked, constructsSide);
  const canTakeSwiftFamiliars = sb.G("canTakeExclusiveNode")(unlocked, constructsSide);
  return { pass: canTakeBindFamiliars === false && canTakeSwiftFamiliars === false, canTakeBindFamiliars, canTakeSwiftFamiliars };
});

record("T2I12-SUMMONER-OWN-FORK-STAYS-OPEN-01", "taking Summon Construct never locks Construct's OWN fork -- only the opposing fork is exclusive", () => {
  const sb = buildSandbox(true);
  const unlocked = {};
  sb.G("takeNode")(unlocked, "summon_construct");
  const constructsFork = ["reinforced_carvings", "standing_orders"];
  return { pass: sb.G("canTakeExclusiveNode")(unlocked, constructsFork) === true };
});

record("T2I12-RESPEC-THE-WHOLE-FORK-REOPENS-THE-OTHER-SIDE-01", "respeccing every taken node in the Familiars fork reopens the Constructs side entirely", () => {
  const sb = buildSandbox(true);
  const unlocked = {};
  const familiarsFork = ["bind_familiars", "swift_familiars"];
  familiarsFork.forEach((id) => sb.G("takeNode")(unlocked, id));
  // Trying to take a Constructs-side node checks against the Familiars
  // fork as ITS exclusivePartnerIds.
  const blockedBefore = sb.G("canTakeExclusiveNode")(unlocked, familiarsFork) === false;
  familiarsFork.forEach((id) => sb.G("respecNode")(unlocked, id));
  const openAfter = sb.G("canTakeExclusiveNode")(unlocked, familiarsFork) === true;
  return { pass: blockedBefore && openAfter, blockedBefore, openAfter };
});

record("T2I12-NO-PARTNER-LIST-ALWAYS-ALLOWS-01", "a node with no exclusivePartnerIds at all (an ordinary, non-exclusive node) is always takeable", () => {
  const sb = buildSandbox(true);
  const unlocked = { summon_construct: true };
  return { pass: sb.G("canTakeExclusiveNode")(unlocked, null) === true && sb.G("canTakeExclusiveNode")(unlocked, undefined) === true };
});

record("T2I12-RANK-NUMBER-READS-AS-TRUTHY-SAME-AS-BOOLEAN-01", "a multi-rank node stored as a rank number (not a plain boolean) still gates its exclusive partner correctly", () => {
  const sb = buildSandbox(true);
  const unlocked = { attendants_instinct: 1 };
  return { pass: sb.G("canTakeExclusiveNode")(unlocked, ["attendants_instinct"]) === false };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
