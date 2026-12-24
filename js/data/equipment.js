/*
 * FRAGMENTA — Equipment Slots
 * Items are plain descriptive strings (see data/origins.js, data/jobs.js
 * loot) with no structured "type" field, so which slot an item belongs to
 * is inferred from keywords in its name (inferEquipSlot) rather than looked
 * up. Items that match no slot's keywords (rations, a waterskin, a field
 * journal, a raw ingot...) simply aren't equippable — they stay
 * inventory-only, which is intentional: not everything you carry is gear.
 */

const EQUIP_SLOTS = ["mainhand", "offhand", "helmet", "chest", "gloves", "boots", "rings", "necklace", "cloak", "trinkets"];

const EQUIP_SLOT_LABELS = {
  mainhand: "Main Hand",
  offhand: "Off Hand",
  helmet: "Helmet",
  chest: "Chest",
  gloves: "Gloves",
  boots: "Boots",
  rings: "Rings",
  necklace: "Necklace",
  cloak: "Cloak",
  trinkets: "Trinkets",
};

// Every slot holds exactly one item except Trinkets, which holds two.
const EQUIP_SLOT_CAPACITY = {
  mainhand: 1, offhand: 1, helmet: 1, chest: 1, gloves: 1,
  boots: 1, rings: 1, necklace: 1, cloak: 1, trinkets: 2,
};

const EQUIP_SLOT_KEYWORDS = {
  mainhand: ["sword", "blade", "axe", "bow", "dagger", "staff", "wand", "spear", "mace", "hammer"],
  offhand: ["shield", "quiver", "buckler"],
  helmet: ["helm", "helmet", "hood", "circlet", "crown"],
  chest: ["robe", "leathers", "armor", "breastplate", "chestplate", "tunic", "vest"],
  gloves: ["gloves", "gauntlets", "bracers"],
  boots: ["boots", "greaves", "sandals"],
  rings: ["ring", "band"],
  necklace: ["necklace", "amulet", "pendant"],
  cloak: ["cloak", "cape", "mantle"],
  trinkets: ["token", "stone", "conduit", "chit", "seal", "shard", "charm", "trinket", "relic", "gem", "diamond", "coin"],
};

// Returns which slot `itemName` belongs in, or null if it isn't equippable
// gear at all (food, quest items, crafting materials...). Whole-word
// matching so "hooded ... cloak" matches cloak's "cloak" keyword and not
// helmet's "hood" (word boundaries don't fire inside "hooded").
function inferEquipSlot(itemName) {
  const name = itemName.toLowerCase();
  for (const slot of EQUIP_SLOTS) {
    const keywords = EQUIP_SLOT_KEYWORDS[slot];
    if (keywords.some((k) => new RegExp(`\\b${k}\\b`, "i").test(name))) return slot;
  }
  return null;
}

function emptyEquipment() {
  const eq = {};
  for (const slot of EQUIP_SLOTS) eq[slot] = slot === "trinkets" ? [] : null;
  return eq;
}

// Phase 4 spec v0.4 §5 (Player Abilities, 15 Dec): weapon-conditional
// ability trees need to know what a weapon IS, not just its slot --
// `weaponCategory` on a mainhand/offhand ITEM_DEFS entry (the Codex's
// own reviewed list, weapon-category-candidates/weapons.csv, NOT loaded
// onto any item yet -- "nothing is loaded until it's reviewed"). This
// vocabulary and the two-handed rule below are the mechanism, laid down
// ahead of that content: dormant today (no item carries the field yet),
// live the moment the reviewed CSV is loaded. No ability reads this
// yet either -- that's Player Abilities' own later work.
const WEAPON_CATEGORIES = [
  "one_handed", "two_handed", "polearm", "bow", "crossbow",
  "dagger", "staff", "wand_focus", "shield", "thrown",
];
// A weapon in one of these categories needs both hands -- equipping one
// clears the offhand slot (data from it returned to inventory), and the
// offhand slot can't be filled while one is in the mainhand. "shield" is
// offhand-only (nothing enforces that here; it simply never appears as
// a mainhand weaponCategory in reviewed data) and isn't itself two-
// handed, so it's deliberately not in this list.
const TWO_HANDED_WEAPON_CATEGORIES = ["two_handed", "polearm", "bow", "crossbow"];
// True if `itemDef` (an ITEM_DEFS entry, or anything with the same
// shape) is a two-handed-category weapon. Used from both sides of the
// equip rule: `itemDef` is the one ABOUT to go into the mainhand (does
// it block the offhand?) or the one ALREADY there (does it block this
// offhand item?). Always false for an item with no weaponCategory yet
// (today, every item) -- the rule is a no-op until the Codex's reviewed
// categories are actually loaded.
function isTwoHandedWeapon(itemDef) {
  return !!(itemDef && TWO_HANDED_WEAPON_CATEGORIES.includes(itemDef.weaponCategory));
}

// Bulwark (23 Dec): "Needs shield" is a real column on 6 of the tree's
// 8 nodes -- the same weaponCategory data this whole file's own
// two-handed rule reads, just checked on the OFFHAND slot instead of
// gating the mainhand. `holder` is the real player state (equipment
// lives at the top level, not under combat) or an ally record (same
// shape, js/engine/companion.js) -- generic over either, same
// convention equipmentWeaponDamageType (js/data/actions.js) already
// uses for a mainhand lookup.
function isWieldingShield(holder) {
  const offhandName = holder && holder.equipment && holder.equipment.offhand;
  const def = offhandName && ITEM_DEFS[offhandName];
  return !!(def && def.weaponCategory === "shield");
}

// Breaker's Two-Handed Training (23 Dec): the holder-level mirror of
// isWieldingShield above, wrapping isTwoHandedWeapon (which takes a
// bare item def, not a holder) the same generic way.
function isWieldingTwoHanded(holder) {
  const mainhandName = holder && holder.equipment && holder.equipment.mainhand;
  return isTwoHandedWeapon(mainhandName && ITEM_DEFS[mainhandName]);
}

// Onslaught (23 Dec): a real second weapon in the offhand, as opposed
// to a shield (isWieldingShield above) or nothing -- "dual-wielding"
// for Twin Strike/Dual-Wield Training/Paired Steel. one_handed/dagger
// are the only two melee one-handed weaponCategory values (items.js);
// staff/wand_focus are caster offhand foci, not a second weapon.
const OFFHAND_WEAPON_CATEGORIES = ["one_handed", "dagger"];
function isWieldingOffhandWeapon(holder) {
  const offhandName = holder && holder.equipment && holder.equipment.offhand;
  const def = offhandName && ITEM_DEFS[offhandName];
  return !!(def && OFFHAND_WEAPON_CATEGORIES.includes(def.weaponCategory));
}
function equipmentOffhandWeaponDamageType(holder) {
  const offhandName = holder && holder.equipment && holder.equipment.offhand;
  const def = offhandName && ITEM_DEFS[offhandName];
  return (def && def.damageType) || null;
}

// Marksman's Bow Training/Weak Point (23 Dec): the first weapon-
// conditional tree passives keyed on a single specific category rather
// than a hand-picked family (TWO_HANDED_WEAPON_CATEGORIES/
// OFFHAND_WEAPON_CATEGORIES) -- a generic mainhand check any future
// weapon-category-gated node (reach weapons, staves, ...) can reuse by
// passing whichever WEAPON_CATEGORIES value it needs, the same way
// isWieldingShield/isWieldingTwoHanded already check one slot each.
function isWieldingWeaponCategory(holder, category) {
  const mainhandName = holder && holder.equipment && holder.equipment.mainhand;
  const def = mainhandName && ITEM_DEFS[mainhandName];
  return !!(def && def.weaponCategory === category);
}

// Skirmisher's Light Step (23 Dec): "light one-handed weapon" is the
// doc's own term for exactly OFFHAND_WEAPON_CATEGORIES above (one_handed
// or dagger -- "the only two melee one-handed weaponCategory values"),
// just read off the MAINHAND instead of the offhand -- reusing that
// list rather than inventing a separate "light weapon" taxonomy.
function isWieldingLightWeapon(holder) {
  const mainhandName = holder && holder.equipment && holder.equipment.mainhand;
  const def = mainhandName && ITEM_DEFS[mainhandName];
  return !!(def && OFFHAND_WEAPON_CATEGORIES.includes(def.weaponCategory));
}

// Skirmisher's Light Step/Sidestep (23 Dec): "light armor only," per
// the universal equipment trade-offs rule -- armorWeight is a brand
// new, optional field on a chest ITEM_DEFS entry. Dormant today by
// design: no chest item anywhere in items.js declares it yet (armor
// weight has no Codex-reviewed data to load, unlike weaponCategory's
// own bow/dagger/etc values, which WERE already reviewed and loaded
// onto real items before this tree needed them) -- so this check is a
// real, meaningful gate that simply has nothing to match yet, not a
// no-op dressed up as one. Flagged for Tyler/Items in the Skirmisher
// commit message rather than guessed at with invented real data.
function isWearingLightArmor(holder) {
  const chestName = holder && holder.equipment && holder.equipment.chest;
  const def = chestName && ITEM_DEFS[chestName];
  return !!(def && def.armorWeight === "light");
}
// Juggernaut's Iron Hide (24 Dec): the "heavy" sibling of
// isWearingLightArmor just above -- same armorWeight field, same
// "dormant today by design" status (no chest item anywhere in items.js
// declares armorWeight yet, light or heavy), flagged for Tyler/Items in
// this tree's own commit message rather than guessed at with invented
// real data.
function isWearingHeavyArmor(holder) {
  const chestName = holder && holder.equipment && holder.equipment.chest;
  const def = chestName && ITEM_DEFS[chestName];
  return !!(def && def.armorWeight === "heavy");
}
