/*
 * FRAGMENTA -- expectedgear.js (R1 measurement re-do, 28 Nov, Tyler's
 * own request item 2).
 *
 * SUPERSEDES the 6 Nov version of this same file (commit e19d630, "Add
 * tools/expectedgear.js: expected-gear profile (median, reachable-only
 * loadouts)") -- a standalone vm script for a different, broader balance-
 * measurement purpose, with its own REACHABLE filter (source: shop/
 * starter/monster-tier<=4/job-with-region/LOOT_BY_TIER membership).
 * That filter is NOT restored here, on purpose: ITEM_DEFS' own `source`
 * taxonomy has grown to 31 distinct values since 6 Nov (secret_quest,
 * hidden_vault, world_boss, faction, ancient_titan, ...), many of them
 * exactly where named/set/effect gear lives -- re-deriving a "typical"
 * vs "rare" split today would risk filtering out the very set/effect
 * items this mode exists to surface ("so effect gear actually appears",
 * Tyler's own wording), on an unreviewed judgment call nobody asked for.
 * Flagged to Tyler directly rather than guessed at silently -- revisit
 * if he wants reachability folded back in with an up-to-date source list.
 *
 * gearFor/gearForTierOffset (tools/sim/sim_common.js) always pick the
 * single BEST-scoring real item per slot+tier (atk/magic + def + health*
 * 0.5) -- which means neither harness has ever once equipped a set
 * piece or an effect-only item for its own sake: raw-stat optimization
 * systematically avoids anything that trades a stat point for a special
 * effect, which is most of what R1 (and R2/R3) touch. That's WHY
 * r1_forced_measure.js's own header says neither harness can measure R1
 * at all -- not a coincidence, the direct consequence of always picking
 * the top of the list.
 *
 * expectedGear(ITEM_DEFS, EQUIP_SLOT_CAPACITY, gearTierFn, L, primary)
 * picks the MEDIAN-scoring real item per slot+tier instead -- the gear
 * a typical character actually carries at that point in the game, not
 * an optimized min-max build -- so set/effect items that happen to
 * score around the middle of their slot's own tier actually get
 * equipped some of the time, the same way a real player's own loot RNG
 * would produce a mix rather than always rolling the chase item.
 *
 * Pure data function, no vm/sandbox dependency -- sim_common.js's own
 * buildSandbox calls this with its OWN sandboxed ITEM_DEFS/
 * EQUIP_SLOT_CAPACITY/gearTier, the same scoring formula gearFor
 * already uses (so a build that's "the best" under that formula and
 * "the median" happen to differ only in WHICH item within a tier gets
 * picked, never in what counts as strong).
 *
 * Deterministic: for an even-sized candidate list, the LOWER of the two
 * middle items is picked (Math.floor), not a coin flip -- same
 * candidate list, same level/primary, always the same equipped item,
 * so a seeded run stays reproducible without needing its own RNG draw.
 * Trinkets get exactly 2 items (its own capacity) -- the two items
 * straddling the true median (floor and ceil of (len-1)/2), not two
 * copies of one.
 */
function scoreItem(def, primary) {
  if (!def.bonuses) return -1;
  return (def.bonuses[primary] || 0) + (def.bonuses.def || 0) + (def.bonuses.health || 0) * 0.5;
}

// candidatesForSlot: every real item in `itemDefs` belonging to `slot`
// at exactly tier `tier` (same `Number(d.rarity || d.tier) !== tier`
// filter gearFor/gearForTierOffset already use), sorted by score
// ascending -- ties broken by item name for a stable, deterministic
// order regardless of Object.entries' own iteration order.
function candidatesForSlot(itemDefs, slot, tier, primary) {
  const out = [];
  for (const [id, def] of Object.entries(itemDefs)) {
    if (def.slot !== slot || !def.bonuses || Number(def.rarity || def.tier) !== tier) continue;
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

// Returns an equipment map { slot: itemId, ..., trinkets: [id, id] | [id] }
// for every slot that has at least one real candidate at this tier --
// a slot with none (same as gearFor's own silent skip) is simply left
// out, the caller's own equipPlayer/buildLegalParty already treats a
// missing key as "nothing in that slot."
function expectedGear(itemDefs, equipSlots, equipSlotCapacity, tier, primary) {
  const eq = {};
  for (const slot of equipSlots) {
    const candidates = candidatesForSlot(itemDefs, slot, tier, primary);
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

module.exports = { expectedGear, scoreItem, candidatesForSlot, medianPick };
