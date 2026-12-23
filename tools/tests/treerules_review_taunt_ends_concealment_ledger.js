// Tree Rules review (23 Dec): "the generic taunt primitive should call
// endConcealmentOnTaunt itself, so no taunt ability can forget it."
// grantTaunt (js/engine/combat.js) is the one setter every
// taunt-granting call site now routes through -- companion.js's own
// Hadrian-kit resolver (the one real taunt-activation call site today)
// is migrated to it here.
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

record("TRREV-GRANTTAUNT-SETS-TAUNTTURNSLEFT-01", "grantTaunt sets tauntTurnsLeft to the given value", () => {
  const sb = buildSandbox(true);
  const holder = {};
  sb.G("grantTaunt")(holder, 3);
  return { pass: holder.tauntTurnsLeft === 3, holder };
});

record("TRREV-GRANTTAUNT-CLEARS-CONCEALED-01", "grantTaunt clears a Concealed holder's own flag -- using a taunt ends Concealment", () => {
  const sb = buildSandbox(true);
  const holder = { concealed: true };
  sb.G("grantTaunt")(holder, 2);
  return { pass: holder.concealed === false, holder };
});

record("TRREV-GRANTTAUNT-LEAVES-AN-UNCONCEALED-HOLDER-UNCHANGED-01", "grantTaunt is harmless on a holder that was never Concealed", () => {
  const sb = buildSandbox(true);
  const holder = {};
  sb.G("grantTaunt")(holder, 1);
  return { pass: holder.concealed === false && holder.tauntTurnsLeft === 1, holder };
});

record("TRREV-HADRIAN-TAUNT-ACTIVATION-CLEARS-CONCEALMENT-01", "the real ally-taunt activation call site (companion.js's useHadrianActive, Shielding Presence) now clears Concealment through grantTaunt, not a raw field write", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 20);
  const hadrian = s.recruitAlly("hadrian");
  sb.G("recomputeAllyStats")(hadrian, 20);
  sb.G("startCombat")(s, "stoneback_beetle", 20);
  hadrian.concealed = true; // stub -- no ability actually grants Concealment to an ally yet
  const kit = sb.G("ALLY_DEFS").hadrian.abilityKit;
  const shieldingPresence = kit.actives.find((a) => a.id === "shielding_presence");
  if (!shieldingPresence) return { pass: false, reason: "shielding_presence not found in Hadrian's kit" };
  sb.G("useHadrianActive")(s, hadrian, kit, shieldingPresence, s.combat.enemies);
  return { pass: hadrian.tauntTurnsLeft === shieldingPresence.tauntTurns && hadrian.concealed === false, tauntTurnsLeft: hadrian.tauntTurnsLeft, concealed: hadrian.concealed };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
