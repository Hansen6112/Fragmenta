#!/usr/bin/env node
/*
 * Combat Rebuild Phase 2, R3 bug fix (1 Dec, Tyler relaying Systems'
 * own trace): threadIncomingEntriesBucketed (js/data/modifiers.js)
 * pushed every non-directApply incomingMitigation entry's raw RESULT
 * straight into the bucket as if it were a REDUCTION (0 = no change).
 * Every real entry on that hook+bucket actually returns a RATIO (1 =
 * no change -- the same convention the legacy, R3-off sequential chain
 * has always multiplied in directly), confirmed by reading every one
 * of their own underlying functions (calmingPresenceMultiplier,
 * avatarOfDevotionDamageMultiplier, blessingOfStoneMultiplier,
 * avatarOfEnduranceDamageMultiplier, avatarOfRenewalDamageMultiplier,
 * adaptiveTidePhysical/MagicMultiplier, sharedBurdenMultiplier,
 * preparedResponseMultiplier, spellWardMultiplier, stormBarrierRatio,
 * firstHitTakenRatio, sangCuDefenderMitigation, enemyOneHitMitigation-
 * Multiplier, enemyRepeatableMitigationMultiplier, enemyAllyProtection-
 * Multiplier -- all of them). So an INACTIVE entry's ratio of 1 was
 * read as "reduce damage by 100%," capped to MOD_BUCKET_CAPS.
 * incomingMitigation (60%) by sumBucket -- a flat, unconditional 60%
 * damage reduction on every hit whenever even one qualifying entry
 * merely EXISTS on the holder's hook list, active or not. Traced
 * directly against a solo acid_youngSkrelDrak:bruise cell (R1/R2 off,
 * byte-identical 18.5%->18.5%): R3 alone jumped that cell to 79% win
 * rate -- the "pervasive, always-positive" flagged-cell pattern the
 * whole R1+R2+R3 closing measurement found turned out to be this bug,
 * not a real switch interaction.
 *
 * Fix: threadIncomingEntriesBucketed now converts each entry's own
 * ratio result to a reduction (`1 - ratio`) once, at the single point
 * where it's read, rather than touching every individual entry
 * function -- `extraMitigation` (creature.dmgReduction) is the one
 * exception, already a genuine reduction, left untouched.
 *
 * This ledger is Tyler's own invariant tests (his item 2): (a) with R3
 * on, a holder with no mitigation sources takes byte-identical damage
 * to R3 off; (b) a single active entry gives exactly its own
 * reduction (Stonewarden 6pc -> x0.75); (c) the same for outgoing: no
 * bonuses means identical to R3 off. Plus a direct regression guard
 * reproducing the exact bug shape (an entry PRESENT on the hook but
 * INACTIVE must contribute nothing, not a capped 60%).
 *
 * VM-sandbox, no Playwright -- same reasoning as every other data-only
 * ledger in this directory.
 *
 *   node tools/tests/phase2_r3_incoming_bucket_ratio_bug_ledger.js
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..", "..");
const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
const sources = Object.fromEntries(scripts.map((s) => [s, fs.readFileSync(path.join(ROOT, s), "utf8")]));

function el() {
  const e = {
    style: {}, dataset: {}, children: [], hidden: true, value: "", textContent: "", innerHTML: "",
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    appendChild(c) { return c; }, append() {}, prepend() {}, remove() {}, addEventListener() {}, setAttribute() {},
    getAttribute() { return null; }, querySelector() { return el(); }, querySelectorAll() { return []; }, focus() {},
    scrollIntoView() {}, replaceChildren() {}, closest() { return null; },
  };
  return e;
}
function buildSandbox() {
  const store = {};
  const ctx = {
    console: { log() {}, warn() {}, error() {} }, Math, JSON, Date, setTimeout: () => 0, clearTimeout() {},
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    document: { getElementById: () => el(), createElement: () => el(), querySelector: () => el(), querySelectorAll: () => [], addEventListener() {}, body: el() },
    addEventListener() {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const s of scripts) vm.runInContext(sources[s], ctx, { filename: s });
  return ctx;
}

const ledger = [];
function record(code, description, fn) {
  let passed = false, detail = null;
  try { detail = fn(); passed = !!detail.pass; } catch (e) { detail = { error: e.message, stack: (e.stack || "").split("\n").slice(0, 4).join(" / ") }; }
  ledger.push({ code, description, passed, detail });
}

const ctx = buildSandbox();
const calculateIncomingDamage = vm.runInContext("calculateIncomingDamage", ctx);
const calculateOutgoingMultiplier = vm.runInContext("calculateOutgoingMultiplier", ctx);
const COMBAT_UNIFY = vm.runInContext("COMBAT_UNIFY", ctx);
const GameState = vm.runInContext("GameState", ctx);
const ORIGINS = vm.runInContext("ORIGINS", ctx);

function makeWarrior() {
  const s = new GameState();
  s.race = "human"; s.class = "warrior"; s.origin = Object.keys(ORIGINS)[0]; s.level = 25;
  s.recomputeStats(false);
  s.maxHealth = 100;
  s.combat = { player: { actionCounter: 0 }, enemies: [{ hp: 100, maxHp: 100 }], activeIndex: 0 };
  return s;
}
function withHasEffect(holder, ids, fn) {
  const orig = ctx.window.hasEffect;
  ctx.window.hasEffect = (h, id) => (h === holder && ids.includes(id) ? true : orig(h, id));
  try { return fn(); } finally { ctx.window.hasEffect = orig; }
}
function withHasSetTier(holder, pairs, fn) {
  const orig = ctx.window.hasSetTier;
  ctx.window.hasSetTier = (h, n, t) => (h === holder && pairs.some(([pn, pt]) => pn === n && pt === t) ? true : orig(h, n, t));
  try { return fn(); } finally { ctx.window.hasSetTier = orig; }
}
function withR3(on, fn) {
  const orig = COMBAT_UNIFY.R3;
  COMBAT_UNIFY.R3 = on;
  try { return fn(); } finally { COMBAT_UNIFY.R3 = orig; }
}

// (a) Nothing active, R3 on: byte-identical to R3 off (both should just
// pass edmg through unchanged -- the regression this bug broke, since
// an inactive abilityPhase/incoming entry still sat in the bucket).
record("P2-R3-BUG-NOTHING-ACTIVE-01", "R3 on, nothing active: edmg passes through unchanged (byte-identical to R3 off)", () => {
  const s = makeWarrior();
  const off = calculateIncomingDamage(s, "player", { state: s, holder: s, role: "player", kind: "physical", edmg: 37 });
  const on = withR3(true, () => calculateIncomingDamage(s, "player", { state: s, holder: s, role: "player", kind: "physical", edmg: 37 }));
  return { pass: off.edmg === 37 && on.edmg === 37, off, on };
});

// (b) A single active entry gives exactly its own reduction. Stonewarden
// 6pc is an abilityPhase entry (dispatched by calculateAbilityIncomingMultiplier,
// not calculateIncomingDamage directly) -- call that function instead,
// same as the real pipeline does for ability-phase entries.
record("P2-R3-BUG-SINGLE-ACTIVE-STONEWARDEN-01", "R3 on, only Stonewarden 6pc active: exactly x0.75 (the regression this bug broke -- was capped at x0.40 regardless)", () => {
  const calculateAbilityIncomingMultiplier = vm.runInContext("calculateAbilityIncomingMultiplier", ctx);
  const s = makeWarrior();
  const out = withR3(true, () => withHasSetTier(s, [["Stonewarden", 6]], () =>
    calculateAbilityIncomingMultiplier(s, "player", { state: s, holder: s, role: "player", kind: "physical", edmg: 100 })));
  return { pass: out.edmg === 75, out };
});
record("P2-R3-BUG-SINGLE-ACTIVE-SPELLWARD-01", "R3 on, only Spell Ward active (magic hit): exactly x0.9", () => {
  const calculateAbilityIncomingMultiplier = vm.runInContext("calculateAbilityIncomingMultiplier", ctx);
  const s = makeWarrior();
  const out = withR3(true, () => withHasEffect(s, ["spell_ward"], () =>
    calculateAbilityIncomingMultiplier(s, "player", { state: s, holder: s, role: "player", kind: "magic", edmg: 100 })));
  return { pass: out.edmg === 90, out };
});

// Direct regression guard: an entry PRESENT on the hook but INACTIVE
// (Stonewarden not worn) must contribute nothing -- this is the exact
// shape the bug broke (ratio 1 misread as a 100% reduction, capped to
// 60%, giving 40 instead of 100).
record("P2-R3-BUG-PRESENT-BUT-INACTIVE-01", "R3 on, Stonewarden/Spell Ward/Storm Barrier entries present but NONE active: edmg unchanged, not capped at x0.40", () => {
  const calculateAbilityIncomingMultiplier = vm.runInContext("calculateAbilityIncomingMultiplier", ctx);
  const s = makeWarrior();
  const out = withR3(true, () => calculateAbilityIncomingMultiplier(s, "player", { state: s, holder: s, role: "player", kind: "physical", edmg: 100 }));
  return { pass: out.edmg === 100, out };
});

// Multiple active entries: reductions should SUM then cap at
// MOD_BUCKET_CAPS.incomingMitigation (0.60), not multiply or re-trigger
// the ratio-as-reduction bug. Calming Presence (10% reduction, actionCounter
// 1-3) + Blessing of Stone (15% reduction, health > 50% max) together:
// 25% combined, well under the 60% cap, so the result should be exactly
// x0.75 (0.9 * 0.85 would be the WRONG legacy-product answer; sum-then-
// cap gives 1 - (0.10+0.15) = 0.75 -- same number here only because both
// factors happen to coincide, verified against the sum formula directly).
record("P2-R3-BUG-MULTI-ACTIVE-SUM-01", "R3 on, two active entries (Calming Presence + Blessing of Stone): reductions sum then cap once, not re-broken by the ratio bug", () => {
  const s = makeWarrior();
  s.combat.player.actionCounter = 2; // Calming Presence: count>0 && <=3 -> 0.9 ratio (10% reduction)
  s.health = s.maxHealth; // Blessing of Stone: health > 50% max -> 0.85 ratio (15% reduction)
  const out = withR3(true, () => withHasEffect(s, ["calming_presence"], () =>
    withHasSetTier(s, [["Regalia of the Eternal Bastion", 2]], () =>
      calculateIncomingDamage(s, "player", { state: s, holder: s, role: "player", kind: "physical", edmg: 100 }))));
  return { pass: out.edmg === 75, out };
});

// (c) Outgoing: no bonuses means identical to R3 off. The outgoing
// combinator (calculateOutgoingMultiplier) was already correct -- every
// entry's own value function does its own `- 1` conversion (e.g.
// crushingImpactMultiplier(...) - 1) before this function ever sees it,
// unlike incoming's central conversion -- this is a confirmation, not a
// fix.
record("P2-R3-BUG-OUTGOING-NOTHING-ACTIVE-01", "R3 on, no outgoing bonuses: total is 1 (byte-identical to R3 off)", () => {
  const s = makeWarrior();
  const off = calculateOutgoingMultiplier(s, "player", { state: s, holder: s, role: "player", isSpell: false, atk: 10, effDef: 5 });
  const on = withR3(true, () => calculateOutgoingMultiplier(s, "player", { state: s, holder: s, role: "player", isSpell: false, atk: 10, effDef: 5 }));
  return { pass: off.total === 1 && on.total === 1, off: off.total, on: on.total };
});

const passed = ledger.filter((r) => r.passed).length;
console.log(JSON.stringify(ledger, null, 2));
console.log(`\n${passed}/${ledger.length} passed`);
if (passed !== ledger.length) {
  console.log("FAILURES:");
  for (const r of ledger) if (!r.passed) console.log(`  ${r.code}: ${r.description}\n    detail: ${JSON.stringify(r.detail)}`);
}
console.log(`RESULT: ${passed}/${ledger.length}`);
