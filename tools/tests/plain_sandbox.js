// The normal test sandbox, with the Stoneback Beetle stripped back to the
// plain practice dummy the older ledgers were recorded against (see
// plainPracticeDummy in seed_rng.js). Use sim_common.js's own
// buildSandbox instead for anything that tests or balances real enemies.
const { buildSandbox: buildLiveSandbox } = require("../sim/sim_common.js");
const { plainPracticeDummy } = require("./seed_rng.js");

function buildSandbox(...args) {
  const sb = buildLiveSandbox(...args);
  plainPracticeDummy(sb.BESTIARY || sb.G("BESTIARY"));
  return sb;
}

module.exports = { buildSandbox };
