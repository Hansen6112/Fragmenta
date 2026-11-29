/*
 * FRAGMENTA -- tools/sim/gear_expected.js
 *
 * The sim harness's own "typical gear" picker (--gear expected), built as
 * a SEPARATE consumer of the reachable-item filter, not a replacement for
 * tools/expectedgear.js (29 Nov, Tyler's own instruction) -- that file is
 * restored to its approved Phase 4 standalone-script form (commit
 * e19d630) and stays that way; a plain `require()` of it would re-run its
 * own CLI body (it writes to process.argv[2] unconditionally), so this
 * harness never imports it directly.
 *
 * REACHABLE here mirrors tools/expectedgear.js's own filter and reasoning
 * EXACTLY (see that file's header for the full 32-source mapping):
 * shop/starter/crafted always reachable; monster capped at tier<=4;
 * job/contract reachable only with a `region`; anything in LOOT_BY_TIER.
 * Duplicated rather than shared code, on purpose -- one is a vm-sandboxed
 * CLI script with no exports, the other a plain Node module the sim
 * harness requires at sandbox-build time; keeping them as two small,
 * independently-readable copies of the same rule, rather than forcing a
 * `require` across that boundary, is the actual "separate consumer" Tyler
 * asked for. If the two ever need to drift apart on purpose (one tool's
 * own reachability rule changing without the other's), this duplication
 * is also what makes that safe to do.
 *
 * MEDIAN-PICK logic (scoreItem/candidatesForSlot/medianPick) is the same
 * "typical obtainable gear, not an optimized build" approach as before --
 * now applied to the reachable-filtered candidate pool only, instead of
 * every item of the right slot+tier regardless of source.
 */
function isReachable(def) {
  if (def.source === "shop" || def.source === "starter" || def.source === "crafted") return true;
  if (def.source === "monster" && def.tier <= 4) return true;
  if ((def.source === "job" || def.source === "contract") && def.region) return true;
  return false;
}

function buildReachableSet(itemDefs, lootByTier) {
  const reachable = new Set();
  for (const [id, def] of Object.entries(itemDefs)) {
    if (isReachable(def)) reachable.add(id);
  }
  if (lootByTier) {
    for (const tier of Object.keys(lootByTier)) {
      for (const id of lootByTier[tier]) reachable.add(id);
    }
  }
  return reachable;
}

function scoreItem(def, primary) {
  if (!def.bonuses) return -1;
  return (def.bonuses[primary] || 0) + (def.bonuses.def || 0) + (def.bonuses.health || 0) * 0.5;
}

// Same slot+tier filter gearFor/gearForTierOffset already use, now ALSO
// requiring reachable.has(id) -- the one behavioral change from the
// pre-restore rewrite this file replaces.
function candidatesForSlot(itemDefs, reachable, slot, tier, primary) {
  const out = [];
  for (const [id, def] of Object.entries(itemDefs)) {
    if (def.slot !== slot || !def.bonuses || Number(def.rarity || def.tier) !== tier) continue;
    if (!reachable.has(id)) continue;
    out.push({ id, score: scoreItem(def, primary) });
  }
  out.sort((a, b) => a.score - b.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return out;
}

function medianPick(candidates) {
  if (!candidates.length) return null;
  const mid = Math.floor((candidates.length - 1) / 2);
  return candidates[mid].id;
}

function expectedGear(itemDefs, lootByTier, equipSlots, equipSlotCapacity, tier, primary) {
  const reachable = buildReachableSet(itemDefs, lootByTier);
  const eq = {};
  for (const slot of equipSlots) {
    const candidates = candidatesForSlot(itemDefs, reachable, slot, tier, primary);
    if (!candidates.length) continue;
    if (slot === "trinkets" && equipSlotCapacity.trinkets > 1) {
      const lo = Math.floor((candidates.length - 1) / 2);
      const hi = Math.ceil((candidates.length - 1) / 2);
      const picks = lo === hi ? [candidates[lo].id] : [candidates[lo].id, candidates[hi].id];
      eq.trinkets = picks;
    } else {
      eq[slot] = medianPick(candidates);
    }
  }
  return eq;
}

module.exports = { expectedGear, isReachable, buildReachableSet, scoreItem, candidatesForSlot, medianPick };
