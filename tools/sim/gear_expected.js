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
// Tree-matched gear (Tyler, 25 Dec): expectedGear used to pick each
// slot's median item independently, with no cross-slot constraint --
// so a martial build could median-pick a two-handed weapon AND a
// shield/offhand weapon at the same tier, which the real engine's own
// equip rule (js/data/equipment.js's TWO_HANDED_WEAPON_CATEGORIES,
// isTwoHandedWeapon) would never allow. Duplicated here rather than
// imported, same "separate consumer" reasoning as this file's own
// header above.
const TWO_HANDED_WEAPON_CATEGORIES = ["two_handed", "polearm", "bow", "crossbow"];
// A named weapon profile restricts candidatesForSlot's own mainhand/
// offhand pools to specific weaponCategory values, so the MEDIAN pick
// within that category is a build that could actually exist --
// `offhand: []` means the profile's mainhand is two-handed, so the
// offhand slot is skipped entirely (no item equipped there), mirroring
// the real engine's own "equipping a two-hander clears the offhand"
// rule instead of just coincidentally avoiding the illegal combo.
const WEAPON_PROFILES = {
  shield_1h: { mainhand: ["one_handed"], offhand: ["shield"] }, // Bulwark
  two_handed: { mainhand: ["two_handed"], offhand: [] }, // Breaker
  dual_wield: { mainhand: ["one_handed"], offhand: ["one_handed", "dagger"] }, // Onslaught, Skirmisher
  bow: { mainhand: ["bow"], offhand: [] }, // Marksman -- bow is itself two-handed (TWO_HANDED_WEAPON_CATEGORIES), so no offhand
  polearm: { mainhand: ["polearm"], offhand: [] }, // Lancer
};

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
// pre-restore rewrite this file replaces. `allowedCategories` (tree-
// matched gear, 25 Dec): when given, only items whose weaponCategory is
// in the list are candidates -- omitted (every pre-existing call), every
// item of the right slot+tier+reachable is a candidate, byte-identical.
function candidatesForSlot(itemDefs, reachable, slot, tier, primary, allowedCategories) {
  const out = [];
  for (const [id, def] of Object.entries(itemDefs)) {
    if (def.slot !== slot || !def.bonuses || Number(def.rarity || def.tier) !== tier) continue;
    if (!reachable.has(id)) continue;
    if (allowedCategories && !allowedCategories.includes(def.weaponCategory)) continue;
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

// `weaponProfile` (tree-matched gear, 25 Dec): a WEAPON_PROFILES key
// (e.g. "shield_1h") restricts mainhand/offhand to that profile's own
// categories, and skips the offhand slot entirely when the profile's
// own mainhand is two-handed (`offhand: []`). Omitted (every caller
// before this), `profile` is undefined and both slots fall through to
// the ELSE branches below, which reproduce the old per-slot-
// independent behavior EXCEPT for one deliberate addition: if the
// (unprofiled) mainhand pick happens to be a two-handed-category item,
// the offhand slot is still skipped, mirroring the real engine's own
// equip rule generically rather than only for the five named profiles
// above -- this is what makes the fix apply to allies/companions too
// (buildLegalParty's own gearFn calls never pass a weaponProfile),
// without needing a tree-specific profile for every possible build.
function expectedGear(itemDefs, lootByTier, equipSlots, equipSlotCapacity, tier, primary, weaponProfile) {
  const reachable = buildReachableSet(itemDefs, lootByTier);
  const eq = {};
  const profile = weaponProfile && WEAPON_PROFILES[weaponProfile];
  for (const slot of equipSlots) {
    if (slot === "mainhand" && profile) {
      const candidates = candidatesForSlot(itemDefs, reachable, slot, tier, primary, profile.mainhand);
      if (candidates.length) eq.mainhand = medianPick(candidates);
      continue;
    }
    if (slot === "offhand") {
      if (profile) {
        if (profile.offhand.length === 0) continue; // two-handed mainhand -- no offhand at all
        const candidates = candidatesForSlot(itemDefs, reachable, slot, tier, primary, profile.offhand);
        if (candidates.length) eq.offhand = medianPick(candidates);
        continue;
      }
      // No profile: generic two-handed-exclusivity guard. EQUIP_SLOTS
      // always lists "mainhand" before "offhand", so eq.mainhand (if
      // any) is already set by this point in the same loop.
      const mainhandDef = eq.mainhand && itemDefs[eq.mainhand];
      if (mainhandDef && TWO_HANDED_WEAPON_CATEGORIES.includes(mainhandDef.weaponCategory)) continue;
      const candidates = candidatesForSlot(itemDefs, reachable, slot, tier, primary);
      if (candidates.length) eq.offhand = medianPick(candidates);
      continue;
    }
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
