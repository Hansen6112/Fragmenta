#!/usr/bin/env node
/*
 * FRAGMENTA -- report_expected_gear_effects.js (29 Nov, Tyler's own
 * request item 2 on the R1 re-re-measurement: "report a count: for each
 * cell, the number of picked items (player + allies) carrying any
 * effect, and carrying an R1-widened effect. Zero means the null is
 * real (typical gear has no R1 content, and sets never assemble from
 * per-slot picks).")
 *
 * gearExpected(L, primary) is a pure function of (gearTier(L), primary)
 * -- gearTier buckets EVERY level into exactly 4 tiers (<6,<12,<18,else),
 * and buildLegalParty equips Kessa/Hadrian/the merc all with the SAME
 * gearFn(L, "atk") (sim_common.js). So there are only 4 tiers x 2
 * primaries (atk/magic, the only two a class's own primary ever is --
 * see makePlayer's own isMage flag) = 8 distinct PLAYER loadouts, plus 4
 * distinct ALLY loadouts (always "atk"), covering every cell any
 * harness in this repo can ever produce under --gear expected -- no
 * need to re-run n=1000 trials or re-read the result files' own L
 * fields per cell; this is exhaustive over the picker's own real input
 * space, not a sample.
 */
const { buildSandbox } = require("./sim_common");
const { buildReachableSet } = require("./gear_expected");

const sb = buildSandbox(false);
const ITEM_DEFS = sb.G("ITEM_DEFS");
const LOOT_BY_TIER = sb.G("LOOT_BY_TIER");
const reachable = buildReachableSet(ITEM_DEFS, LOOT_BY_TIER);

// The exact 70 COMBAT_UNIFY.R1-gated registry keys (js/data/modifiers.js,
// extracted directly by scanning registerModifier(...) bodies for the
// literal substring "COMBAT_UNIFY.R1" -- not hand-transcribed, so this
// stays correct if modifiers.js's own R1 gating ever changes shape).
const R1_GATED_KEYS = require("./r1_gated_keys.json");
const r1EffectIds = new Set();
const r1SetNames = new Set();
for (const key of R1_GATED_KEYS) {
  if (key.startsWith("effect:")) r1EffectIds.add(key.slice("effect:".length).split(":")[0]);
  else if (key.startsWith("set:")) r1SetNames.add(key.slice("set:".length).split(":")[0]);
  // "always:" keys (healing_received_pct_status, avatar_of_war_lifesteal,
  // avatar_of_passing_lifesteal) are status/structural sources, not gear
  // -- no item ever "carries" one, so they're correctly excluded here.
}

function classify(itemId) {
  const def = ITEM_DEFS[itemId];
  if (!def) return { anyEffect: false, anySet: false, r1Effect: false };
  const effects = def.effects || [];
  const anyEffect = effects.length > 0;
  const anySet = !!def.set;
  const r1Effect = effects.some((e) => r1EffectIds.has(e)) || (def.set && r1SetNames.has(def.set));
  return { anyEffect, anySet, r1Effect, reachable: reachable.has(itemId) };
}

function countLoadout(loadout) {
  let anyEffect = 0, anySet = 0, r1Effect = 0, total = 0, unreachable = 0;
  const setCounts = {};
  for (const val of Object.values(loadout)) {
    const ids = Array.isArray(val) ? val : [val];
    for (const id of ids) {
      if (!id) continue;
      total++;
      const c = classify(id);
      if (c.anyEffect) anyEffect++;
      if (c.anySet) { anySet++; setCounts[ITEM_DEFS[id].set] = (setCounts[ITEM_DEFS[id].set] || 0) + 1; }
      if (c.r1Effect) r1Effect++;
      if (!c.reachable) unreachable++;
    }
  }
  return { total, anyEffect, anySet, r1Effect, unreachable, setCounts };
}

// Did any gated set actually reach one of its OWN gated tiers in this
// loadout? (R1_GATED_KEYS has tiers baked into the key, e.g.
// "set:Legion:6" -- re-derive the minimum tier per set name from those
// keys, then compare against setCounts above.)
const r1SetMinTier = {};
for (const key of R1_GATED_KEYS) {
  if (!key.startsWith("set:")) continue;
  const parts = key.slice("set:".length).split(":");
  const name = parts[0], tier = Number(parts[1]);
  if (!Number.isFinite(tier)) continue;
  if (r1SetMinTier[name] == null || tier < r1SetMinTier[name]) r1SetMinTier[name] = tier;
}

function reachedAnyGatedSetTier(setCounts) {
  const reached = [];
  for (const [name, count] of Object.entries(setCounts)) {
    if (r1SetMinTier[name] != null && count >= r1SetMinTier[name]) reached.push(`${name}:${count}>=${r1SetMinTier[name]}`);
  }
  return reached;
}

console.log(`R1-gated effect ids (${r1EffectIds.size}):`, [...r1EffectIds].join(", "));
console.log(`R1-gated set names (${r1SetNames.size}):`, [...r1SetNames].join(", "));
console.log("");

const TIERS = [1, 2, 3, 4];
console.log("-- PLAYER loadouts (gearExpected(L, primary), one per tier x primary) --");
for (const tier of TIERS) {
  for (const primary of ["atk", "magic"]) {
    const loadout = sb.gearExpected(tier === 1 ? 1 : tier === 2 ? 6 : tier === 3 ? 12 : 18, primary);
    const c = countLoadout(loadout);
    const reachedSets = reachedAnyGatedSetTier(c.setCounts);
    console.log(`tier=${tier} primary=${primary}: total=${c.total} anyEffect=${c.anyEffect} anySet=${c.anySet} r1Effect=${c.r1Effect} unreachable=${c.unreachable} gatedSetTierReached=${reachedSets.length ? reachedSets.join(",") : "none"}`);
  }
}

console.log("");
console.log("-- ALLY loadout (gearExpected(L, \"atk\"), shared by Kessa/Hadrian/merc, one per tier) --");
for (const tier of TIERS) {
  const loadout = sb.gearExpected(tier === 1 ? 1 : tier === 2 ? 6 : tier === 3 ? 12 : 18, "atk");
  const c = countLoadout(loadout);
  const reachedSets = reachedAnyGatedSetTier(c.setCounts);
  console.log(`tier=${tier}: total=${c.total} anyEffect=${c.anyEffect} anySet=${c.anySet} r1Effect=${c.r1Effect} unreachable=${c.unreachable} gatedSetTierReached=${reachedSets.length ? reachedSets.join(",") : "none"}`);
}

console.log("");
console.log("-- Full legal-party cell totals (player + 3 identical allies), tier=4 (every measured cell's own tier -- Dregnar/Arbitarius/bandit_warlord/every boss_sweep roster entry are all level>=18) --");
for (const primary of ["atk", "magic"]) {
  const playerLoadout = sb.gearExpected(18, primary);
  const allyLoadout = sb.gearExpected(18, "atk");
  const pc = countLoadout(playerLoadout);
  const ac = countLoadout(allyLoadout);
  const total = { total: pc.total + 3 * ac.total, anyEffect: pc.anyEffect + 3 * ac.anyEffect, r1Effect: pc.r1Effect + 3 * ac.r1Effect, anySet: pc.anySet + 3 * ac.anySet };
  console.log(`primary=${primary} (player+Kessa+Hadrian+merc): total=${total.total} anyEffect=${total.anyEffect} anySet=${total.anySet} r1Effect=${total.r1Effect}`);
}
