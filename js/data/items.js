/*
 * FRAGMENTA — Item Definitions
 * Items stay plain description strings everywhere (inventory, equipment,
 * Origin starting kits, job loot) — this is a lookup table layered on top,
 * keyed by that same string, giving a subset of them a slot + stat
 * bonuses. Anything not listed here (rations, a waterskin, a field
 * journal, a raw ingot...) simply isn't gear: cmdEquip falls back to
 * data/equipment.js's keyword-based inferEquipSlot for anything unlisted,
 * and equipmentBonus() only ever sums bonuses for items that ARE listed,
 * so an unregistered item can still occupy a slot (via inference) but
 * contributes nothing mechanically until it's added here.
 *
 * tier (1-5) sets both the flavor rarity name and the bonus magnitude
 * (ITEM_TIER_BONUS is a reference table for authoring new items by hand —
 * nothing computes off it automatically). Slot placement is NOT restricted
 * by stat — a chest piece granting Magic (a mage's robe) or a ring
 * granting Knowledge (a signet) is deliberate, not a bug.
 *
 * `source` says where an item can be acquired, and gates which pool(s) it
 * shows up in — it's what keeps "a short sword" (an Origin's starting
 * kit) from raining out of a dead Stoneback Beetle, and keeps a guild's
 * capstone reward from also turning up as random loot. Live sources (real
 * delivery code exists) as of the Loot Reachability Fixes (v2):
 *   - "starter"       — Origin starting kits only, never dropped
 *   - "job"           — data/jobs.js LOOT_BY_TIER / REGIONAL_JOB_LOOT_POOL
 *                        only, never dropped by combat
 *   - "monster"       — wildlife's general random combat-kill loot table
 *                        (COMBAT_LOOT_POOL / REGIONAL_LOOT_POOL below),
 *                        capped at tier 4 — a "monster" item above that
 *                        cap is a bug (tools/audit.js's R3 catches it).
 *   - "enemy_gear"    — a specific humanoid's own worn equipment
 *                        (BESTIARY `equipment`/`equipmentBands`); dropped
 *                        only by that creature, one random piece per kill
 *                        (rollCreatureLoot's worn-gear path, below), never
 *                        from the general wildlife pools.
 *   - "world_boss"    — same worn-gear path as "enemy_gear", for a world
 *                        boss's own kit (Dregnar Ashvein's 10 pieces).
 *                        An item tagged "world_boss" that nothing actually
 *                        wears is reserved, not live — see below.
 *   - "shop"          — buyable at a location whose services list "shop"
 *                        (see engine/shop.js for stock eligibility/pricing).
 *   - "arena"/"arena_champion" — the Grand Ovum's own bonus-loot pools
 *                        (engine/arena.js), separate from kill loot.
 *   - "crafted"       — a recipe or schematic output (data/recipes.js /
 *                        data/schematics.js).
 *   - "companion"     — part of a specific ally's own starting equipment
 *                        (data/allies.js ALLY_DEFS), never dropped.
 * Reserved sources (tagged for a system that isn't built yet; not
 * obtainable today, and NOT errors on their own):
 *   - "contract"        — a future hand-authored guild contract, beyond
 *                          the six existing contracts' own assigned loot.
 *   - "faction"         — a future reputation/faction-reward system.
 *   - "devotion_quest"  — the 12 gods' own devotion-tracker quest system
 *                          (Divine Regalia, tier 8 — see below).
 *   - "world_boss" items nobody wears — a world boss planned but not yet
 *     added to the roster.
 *   - the placeholder content sources (quest/secret_quest/hidden_quest/
 *     legendary_quest/exploration/dungeon/hidden_dungeon/puzzle_dungeon/
 *     ancient_vault/hidden_vault/hidden_temple/ancient_temple/
 *     ancient_titan/forgotten_library/lost_capital/ancient_fortress/
 *     hidden_river_shrine/hidden_archive/secret_encounter) — each one
 *     the stand-in name for a specific not-yet-built dungeon/quest/vault,
 *     not a real category of its own.
 * tools/audit.js's item-source check enforces this live/reserved split
 * (R1: an unrecognized source; R2: a live source whose real path doesn't
 * reach the item; R3: the monster tier-4 cap above).
 *
 * Tier 8 (Divine Regalia) is "devotion_quest"-sourced, not "monster" —
 * each god's 6-piece set is the reward for maxing that god's devotion
 * tracker, a system that doesn't exist yet. It never enters
 * COMBAT_LOOT_POOL (there is no tier 8 there at all), so tagging it
 * "monster" would have been silently unreachable — exactly what it was
 * before this fix.
 *
 * An entry may also carry an `effects: [...]` array of ids from
 * data/effects.js — a separate, non-tier-scaled layer of fixed-magnitude
 * behavioral traits (see that file). None of the items below use it yet;
 * it's plumbed through equipmentBonus's sibling, hasEffect(), and ready
 * for whichever items get authored with one.
 *
 * `slot: "consumable"` is the one non-equipment slot: cmdEquip explicitly
 * rejects it (see engine/parser.js) rather than silently "equipping" it
 * into a slot nothing ever displays. A consumable carries `useEffect`
 * instead of `bonuses` (still an empty `bonuses: {}` for formatItemBonuses'
 * sake) — `{ type: "heal", pct }` restores that fraction of max Health via
 * the shared applyHeal() entry point when used (see engine/combat.js
 * useItem/applyConsumableEffect). Consumed on use — engine/parser.js's
 * useItem splices it out of state.inventory the same way cmdEquip does.
 */

const ITEM_RARITY_NAMES = { 1: "Common", 2: "Fine", 3: "Superior", 4: "Masterwork", 5: "Legendary", 6: "Mythic", 7: "Artifact", 8: "Divine Regalia" };
// agi/acc/spd are aliases for agility/accuracy/speed — combat.js's player-
// status/buff system (playerStatusStatTotal, playerBuffStatTotal) keys
// stat-affecting effects on these abbreviated names, matching Bleed/
// Constrict/etc.'s own `debuff` shape, so a crafted potion's useEffect.stat
// (and any future recipe) should use them too rather than the full names
// below meant for equipment-bonus display.
const STAT_LABELS = { atk: "Attack", def: "Defense", health: "Health", magic: "Magic", knowledge: "Knowledge", speed: "Speed", accuracy: "Accuracy", agility: "Agility", agi: "Agility", acc: "Accuracy", spd: "Speed" };

const ITEM_DEFS = {
  // ---- starting kits (data/origins.js) ----
  // `dismantle` is the per-item components schema future items will be
  // authored against — these two are just worked examples; everything
  // else still falls back to genericDismantleFallback until it gets its
  // own list.
  "a short sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 1, bonuses: { atk: 1 }, source: "starter", dismantle: ["a leather grip", "a rough iron blade"] },
  "a legion-issue shield": { weaponCategory: "shield", slot: "offhand", tier: 1, bonuses: { def: 1 }, source: "starter", dismantle: ["a wooden shield board", "a bent bronze rim"] },
  "a curved desert blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 1, bonuses: { atk: 1 }, source: "starter" },
  "a contract chit from the Mugamiir Safor": { slot: "trinkets", tier: 1, bonuses: { health: 1 }, source: "starter" },
  "a novitiate's plain robe": { armorWeight: "light", slot: "chest", tier: 1, bonuses: { magic: 1 }, source: "starter" },
  "a Kabal registration token": { slot: "trinkets", tier: 1, bonuses: { magic: 1 }, source: "starter" },
  "an unbonded conduit stone": { slot: "trinkets", tier: 1, bonuses: { magic: 1 }, source: "starter" },
  "a stolen, half-bonded conduit": { slot: "trinkets", tier: 1, bonuses: { magic: 1 }, source: "starter" },
  "a hooded traveler's cloak": { slot: "cloak", tier: 1, bonuses: { def: 1 }, source: "starter" },
  "a hunting bow": { weaponCategory: "bow", damageType: "piercing", slot: "mainhand", tier: 1, bonuses: { atk: 1 }, source: "starter" },
  "a quiver of arrows": { slot: "offhand", tier: 1, bonuses: { atk: 1 }, source: "starter" },
  "forest-worn boots": { slot: "boots", tier: 1, bonuses: { def: 1 }, source: "starter" },
  "a dwarven hand-axe": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 1, bonuses: { atk: 1 }, source: "starter" },
  "ash-worn leathers": { armorWeight: "light", slot: "chest", tier: 1, bonuses: { def: 1 }, source: "starter" },
  "a clan token": { slot: "trinkets", tier: 1, bonuses: { health: 1 }, source: "starter" },

  // ---- job board random loot (data/jobs.js LOOT_BY_TIER) ----
  "a well-oiled dagger": { weaponCategory: "dagger", damageType: "piercing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, source: "job" },
  "a finely made traveler's cloak": { slot: "cloak", tier: 3, bonuses: { def: 3 }, source: "job" },
  "a well-balanced hand-axe": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, source: "job" },
  "an engraved signet of no house you recognize": { slot: "rings", tier: 4, bonuses: { health: 4 }, source: "job" },
  "a relic fragment of uncertain origin": { slot: "trinkets", tier: 4, bonuses: { magic: 4 }, source: "job" },
  "an item that hums faintly and makes you uneasy to carry": { slot: "trinkets", tier: 4, bonuses: { magic: 4 }, source: "job" },
  "a shard of something that was clearly never meant to be found": { slot: "trinkets", tier: 4, bonuses: { magic: 4 }, source: "job" },

  // ---- guild contract rewards (data/jobs.js GUILD_CONTRACTS) ----
  "a guild courier's seal — recognized at any Mugamiir Safor waypoint": { slot: "trinkets", tier: 4, bonuses: { speed: 1 }, source: "contract" },
  "a guild token stamped with the Magma-Hearth sigil": { slot: "trinkets", tier: 3, bonuses: { atk: 3 }, source: "contract" },
  // Legendary capstones — the only tier-5 items in the game, each tied to
  // that guild's hardest (difficulty 5) contract.
  "a shard of hardened amethyst, warm to the touch for reasons no one at the guild will discuss": { slot: "trinkets", tier: 5, bonuses: { magic: 8 }, source: "contract" },
  "an uncut diamond, still rough from the tail plating": { slot: "trinkets", tier: 5, bonuses: { health: 8 }, source: "contract" },

  // ---- general combat loot (source: "monster") ----
  // Tiers 1-4 only (Common through Masterwork) — drawn from creature
  // kills via rollCreatureLoot, scaled to the creature's own tier. Flavor
  // draws loosely on the nation whose territory/culture the item fits,
  // but nothing here is nation-locked; any of it can turn up anywhere.

  // Main Hand
  "a nicked legion gladius": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 1, bonuses: { atk: 1 }, source: "monster" },
  "a sahrimor trade dagger": { weaponCategory: "dagger", damageType: "piercing", slot: "mainhand", tier: 1, bonuses: { atk: 1 }, source: "monster" },
  "a well-balanced arming sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, source: "monster" },
  "a dwarven mining pick, honed for war": { weaponCategory: "one_handed", damageType: "piercing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, source: "monster" },
  "a lizardfolk bone-spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, source: "monster" },
  "an ash-tempered war-axe": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, source: "monster" },
  "a Kabal-forged conduit blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { magic: 4 }, source: "monster" },

  // Off Hand
  "a battered wooden buckler": { weaponCategory: "shield", slot: "offhand", tier: 1, bonuses: { def: 1 }, source: "monster" },
  "a cracked leather targe": { weaponCategory: "shield", slot: "offhand", tier: 1, bonuses: { def: 1 }, source: "monster" },
  "a reinforced legion scutum": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 2 }, source: "monster" },
  "a dwarven ironclad buckler": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 2 }, source: "monster" },
  "a Vaeloris bark-shield, still faintly alive": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, source: "monster" },
  "a sahrimori sun-round shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, source: "monster" },
  "a drake-scale kite shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 4 }, source: "monster" },

  // Helmet
  "a dented iron skullcap": { slot: "helmet", tier: 1, bonuses: { def: 1 }, source: "monster" },
  "a woven desert shemagh": { slot: "helmet", tier: 1, bonuses: { def: 1 }, source: "monster" },
  "a legion centurion's helm": { slot: "helmet", tier: 2, bonuses: { def: 2 }, source: "monster" },
  "a lizardfolk bone-crest helm": { slot: "helmet", tier: 2, bonuses: { def: 2 }, source: "monster" },
  "an ash-forged war helm": { slot: "helmet", tier: 3, bonuses: { def: 3 }, source: "monster" },
  "a mist-silver circlet": { slot: "helmet", tier: 3, bonuses: { magic: 3 }, source: "monster" },
  "a Kabal conduit-crowned helm": { slot: "helmet", tier: 4, bonuses: { magic: 4 }, source: "monster" },

  // Chest
  "a patchwork leather vest": { armorWeight: "light", slot: "chest", tier: 1, bonuses: { def: 1 }, source: "monster" },
  "a sun-bleached desert wrap": { armorWeight: "light", slot: "chest", tier: 1, bonuses: { def: 1 }, source: "monster" },
  "a legion breastplate, dented but sound": { armorWeight: "heavy", slot: "chest", tier: 2, bonuses: { def: 2 }, source: "monster" },
  "a scaled lizardfolk hide vest": { armorWeight: "heavy", slot: "chest", tier: 2, bonuses: { def: 2 }, source: "monster" },
  "an ash-tempered chestplate": { armorWeight: "heavy", slot: "chest", tier: 3, bonuses: { def: 3 }, source: "monster" },
  "a mist-veil robe, cool to the touch": { armorWeight: "light", slot: "chest", tier: 3, bonuses: { magic: 3 }, source: "monster" },
  "a drake-scale cuirass": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 4 }, source: "monster" },

  // Gloves
  "worn leather gloves": { slot: "gloves", tier: 1, bonuses: { def: 1 }, source: "monster" },
  "a pair of desert wrap-cloths": { slot: "gloves", tier: 1, bonuses: { atk: 1 }, source: "monster" },
  "reinforced legion vambraces": { slot: "gloves", tier: 2, bonuses: { def: 2 }, source: "monster" },
  "dwarven forge-gauntlets": { slot: "gloves", tier: 2, bonuses: { atk: 2 }, source: "monster" },
  "lizardfolk claw-guards": { slot: "gloves", tier: 3, bonuses: { atk: 3 }, source: "monster" },
  "ash-runed gauntlets": { slot: "gloves", tier: 3, bonuses: { def: 3 }, source: "monster" },
  "conduit-threaded gloves, warm to the touch": { slot: "gloves", tier: 4, bonuses: { magic: 4 }, source: "monster" },

  // Boots
  "worn traveler's boots": { slot: "boots", tier: 1, bonuses: { def: 1 }, source: "monster" },
  "sand-worn desert sandals": { slot: "boots", tier: 1, bonuses: { def: 1 }, source: "monster" },
  "legion march boots": { slot: "boots", tier: 2, bonuses: { def: 2 }, effects: ["trailwise"], source: "monster", set: "Legion", region: "sanguivorum" },
  "dwarven ironclad boots": { slot: "boots", tier: 2, bonuses: { def: 2 }, source: "monster" },
  "canopy-runner boots, silent on any leaf": { slot: "boots", tier: 3, bonuses: { speed: 1 }, source: "monster" },
  "ash-forged greaves": { slot: "boots", tier: 3, bonuses: { def: 3 }, source: "monster" },
  "mist-step boots, quiet as fog": { slot: "boots", tier: 4, bonuses: { def: 4 }, source: "monster" },

  // Rings
  "a plain copper band": { slot: "rings", tier: 1, bonuses: { health: 1 }, source: "monster" },
  "a chipped clay signet": { slot: "rings", tier: 1, bonuses: { health: 1 }, source: "monster" },
  "a merchant's brass seal-ring": { slot: "rings", tier: 2, bonuses: { health: 2 }, source: "monster" },
  "a legion officer's ring": { slot: "rings", tier: 2, bonuses: { atk: 2 }, effects: ["guarded_strike"], source: "shop", region: "sanguivorum" },
  "a Kabal apprentice's warded ring": { slot: "rings", tier: 3, bonuses: { magic: 3 }, source: "monster" },
  "a lizardfolk bone ring": { slot: "rings", tier: 3, bonuses: { magic: 3 }, source: "monster" },
  "a conduit-set ring, faintly humming": { slot: "rings", tier: 4, bonuses: { magic: 4 }, source: "monster" },

  // Necklace
  "a simple beaded necklace": { slot: "necklace", tier: 1, bonuses: { magic: 1 }, source: "monster" },
  "a strung-shell choker": { slot: "necklace", tier: 1, bonuses: { magic: 1 }, source: "monster" },
  "a merchant's coin necklace": { slot: "necklace", tier: 2, bonuses: { health: 2 }, source: "monster" },
  "a dwarven clan-chain": { slot: "necklace", tier: 2, bonuses: { def: 2 }, source: "monster" },
  "a Kabal novitiate's warded pendant": { slot: "necklace", tier: 3, bonuses: { magic: 3 }, source: "monster" },
  "a drake-tooth necklace": { slot: "necklace", tier: 3, bonuses: { atk: 3 }, source: "monster" },
  "an amethyst conduit pendant": { slot: "necklace", tier: 4, bonuses: { magic: 4 }, source: "monster" },

  // Cloak
  "a patched wool cloak": { slot: "cloak", tier: 1, bonuses: { def: 1 }, source: "monster" },
  "a sun-faded desert mantle": { slot: "cloak", tier: 1, bonuses: { def: 1 }, source: "monster" },
  "a legion field cloak": { slot: "cloak", tier: 2, bonuses: { def: 2 }, effects: ["guarded_strike"], source: "shop", region: "sanguivorum" },
  "a dwarven ash-cloak": { slot: "cloak", tier: 2, bonuses: { def: 2 }, source: "monster" },
  "a Vaeloris leaf-cloak, near invisible in the canopy": { slot: "cloak", tier: 3, bonuses: { agility: 1 }, source: "monster" },
  "a mist-touched traveling cloak": { slot: "cloak", tier: 3, bonuses: { magic: 3 }, source: "monster" },
  "a drakeskin cloak, warm against any cold": { slot: "cloak", tier: 4, bonuses: { def: 4 }, source: "monster" },

  // Trinkets
  "a lucky river stone": { slot: "trinkets", tier: 1, bonuses: { magic: 1 }, source: "monster" },
  "a carved wooden charm": { slot: "trinkets", tier: 1, bonuses: { health: 1 }, source: "monster" },
  "a merchant's lucky coin": { slot: "trinkets", tier: 2, bonuses: { health: 2 }, source: "monster" },
  "a dwarven luck-rune": { slot: "trinkets", tier: 2, bonuses: { def: 2 }, source: "monster" },
  "a Kabal-blessed focus stone": { slot: "trinkets", tier: 3, bonuses: { magic: 3 }, source: "monster" },
  "a lizardfolk totem charm": { slot: "trinkets", tier: 3, bonuses: { health: 3 }, source: "monster" },
  "a fragment of warded glass, humming faintly": { slot: "trinkets", tier: 4, bonuses: { magic: 4 }, source: "monster" },

  // ---- batch 2: weapons/armor with effects, across all slots and sources ----
  // Common-tier entries here carry no effect (flavor-only bonus, same as
  // batch 1) — effects start appearing at Fine and up.

  // Main Hand
  "a plainsman's utility blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 1, bonuses: { atk: 1 }, source: "monster" },
  "a Sanguivorum infantry spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 1, bonuses: { atk: 1 }, source: "shop" },
  "a Vaeloris hunting knife": { weaponCategory: "dagger", damageType: "piercing", slot: "mainhand", tier: 1, bonuses: { atk: 1 }, source: "shop" },
  "a Sahrimori caravan saber": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 1, bonuses: { atk: 1 }, source: "shop", set: "Sahrimor" },
  "a Thraekor splitting axe": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 1, bonuses: { atk: 1 }, source: "monster" },
  "a Norrvael boarding sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 1, bonuses: { atk: 1 }, source: "monster", set: "Norrvael" },
  "a legion arming spear, weighted for formation fighting": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["opening_reach"], source: "job" },
  "an elven thornwood bow": { weaponCategory: "bow", damageType: "piercing", slot: "mainhand", tier: 2, bonuses: { atk: 1, accuracy: 1 }, effects: ["patient_aim"], source: "monster" },
  "a Kharzun canyon pick": { weaponCategory: "one_handed", damageType: "piercing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["armor_crack"], source: "contract" },
  "a desert duelist's shamshir": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["feinting_edge"], source: "job" },
  "a Norrvael watchman's poleaxe": { weaponCategory: "polearm", damageType: "slashing", slot: "mainhand", tier: 2, bonuses: { atk: 1, def: 1 }, effects: ["guarded_strike"], source: "monster" },
  "a lizardfolk marsh-hunting spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["opening_reach"], source: "monster" },
  "a legion veteran's gladius": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["riposte"], source: "contract", set: "Legion" },
  "a Vaeloris heartwood longbow": { weaponCategory: "bow", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 2, accuracy: 1 }, effects: ["patient_aim"], source: "job", set: "Vaeloris" },
  "an ash-weighted dwarven maul": { weaponCategory: "two_handed", damageType: "blunt", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["crushing_impact"], source: "monster" },
  "a Sahrimori serpent-blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["deep_cut"], source: "contract" },
  "a Norrvael storm-rider lance": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["opening_reach"], source: "job" },
  "a swamp-forged bone billhook": { weaponCategory: "polearm", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["hamstring"], source: "monster" },
  "a legion commander's spatha": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["tactical_memory"], source: "contract" },
  "a black-ash executioner's axe": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["executioner"], source: "monster" },
  "a mistwood recurve bow strung with silver sinew": { weaponCategory: "bow", damageType: "piercing", slot: "mainhand", tier: 4, bonuses: { atk: 3, magic: 1 }, effects: ["patient_aim", "evasive_release"], source: "contract" },
  // Bug fix (31 Dec 2026): was source: "faction" -- a reserved tag for
  // a reputation/faction-reward system that isn't built yet (this
  // file's own header: "not obtainable today"). All 8 of Kabal's own
  // set-tagged items shared this source, so none of its 3 set bonuses
  // (2pc/4pc/6pc, data/sets.js) could ever be reached -- same shape as
  // Norrvael's Bug 32, but worse (0 of 7 obtainable there vs. 0 of 8
  // here). Re-sourced to "monster" to match the set's own non-set
  // Kabal-flavored siblings ("a Kabal-forged conduit blade" etc.),
  // which are all source: "monster".
  "a Kabal dueling focus shaped as a narrow blade": { weaponCategory: "wand_focus", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { magic: 3, atk: 1 }, effects: ["conduit_ease"], source: "monster", set: "Kabal" },
  "a Thraekor forge-hammer bearing an intact clan mark": { weaponCategory: "one_handed", damageType: "blunt", slot: "mainhand", tier: 4, bonuses: { atk: 2, def: 2 }, effects: ["crushing_impact", "stalwart"], source: "contract", set: "Thraekor" },
  "a glass-edged saber from the Black Sands": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 3, magic: 1 }, effects: ["deep_cut", "unsettling"], source: "monster" },
  // Completes the Drake Hunter set (data/sets.js) — its other pieces
  // (cuirass/shield/necklace/cloak) are all flat-stat, no-effect
  // Masterwork drake gear too, so this matches that pattern.
  "a drakebone hunting bow, fletched with shed scale": { weaponCategory: "bow", damageType: "piercing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, source: "monster" },
  // First tier-4 item tagged source:"shop" — a deliberately generic,
  // region/set-free test entry to exercise the new tier-4 shop pricing
  // (see shopBuyPrice above), one per major slot category. Real,
  // full tier-4 itemization is a later content pass.
  "a masterwork blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, source: "shop" },

  // Off Hand
  "a hide-covered round shield": { weaponCategory: "shield", slot: "offhand", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "a legion recruit's rectangular shield": { weaponCategory: "shield", slot: "offhand", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "a bundle of roughly fletched hunting arrows": { damageType: "piercing", slot: "offhand", tier: 1, bonuses: { atk: 1 }, source: "monster" },
  "a Sahrimori parrying dagger": { weaponCategory: "dagger", damageType: "piercing", slot: "offhand", tier: 2, bonuses: { atk: 1, def: 1 }, effects: ["riposte"], source: "job" },
  "a Vaeloris woven-root buckler": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 2 }, effects: ["stalwart"], source: "monster" },
  "a Norrvael steel-rimmed shield": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 2 }, effects: ["guarded_strike"], source: "monster", set: "Norrvael" },
  "a legion tower shield scarred by siege stones": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["brace"], source: "contract" },
  "a blackwood quiver of broadhead arrows": { slot: "offhand", tier: 3, bonuses: { atk: 3 }, effects: ["deep_cut"], source: "monster" },
  "a dwarven furnace shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["heatproof"], source: "job", set: "Thraekor" },
  "a mist-lacquered Norrvael targe": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 2, magic: 1 }, effects: ["evasive_guard"], source: "monster" },
  "a Vaeloris living-root greatshield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 3, health: 1 }, effects: ["regrowth"], source: "contract", set: "Vaeloris" },
  "a legion command scutum with a preserved standard-hook": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 4 }, effects: ["brace", "tactical_memory"], source: "contract" },
  "a quiver of drakebone armor-piercing arrows": { slot: "offhand", tier: 4, bonuses: { atk: 4 }, effects: ["armor_crack"], source: "monster" },
  "a Kabal ward-disc inscribed on both faces": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 2, magic: 2 }, effects: ["spell_ward"], source: "monster", set: "Kabal" },

  // Helmet
  "a quilted travel coif": { slot: "helmet", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "a broad desert headwrap": { slot: "helmet", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "a legion auxiliary helm": { slot: "helmet", tier: 2, bonuses: { def: 2 }, effects: ["stalwart"], source: "monster" },
  "a Vaeloris pathfinder's hood": { slot: "helmet", tier: 2, bonuses: { accuracy: 1 }, effects: ["trailwise"], source: "job", set: "Vaeloris" },
  "a dwarven quarry helm with cheek guards": { slot: "helmet", tier: 2, bonuses: { def: 2 }, effects: ["concussion_guard"], source: "monster" },
  // Bug fix (31 Dec 2026), Bug 32: was source: "contract" -- a reserved
  // tag for a guild-contract system that isn't built yet (this file's
  // own header: "not obtainable today"). Norrvael's other 4 set pieces
  // (sword/shield/cuirass/ring) are all source: "monster", so with 3 of
  // its 7 pieces (this one, the greaves, and the storm-cloak below) on
  // an unbuilt source, only 4 were ever actually reachable -- one short
  // of the 6pc threshold (set:Norrvael:6, modifiers.js) no matter how
  // the other 3 non-set slots were filled. Matched to its siblings.
  "a Norrvael mist-watch visor": { slot: "helmet", tier: 3, bonuses: { def: 2, accuracy: 1 }, effects: ["ambush_sense"], source: "monster", set: "Norrvael" },
  "a Sahrimori caravan master's veil": { slot: "helmet", tier: 3, bonuses: { magic: 3 }, effects: ["merchants_eye"], source: "job", set: "Sahrimor" },
  "an ashglass-faced war helm": { slot: "helmet", tier: 3, bonuses: { def: 3 }, effects: ["heatproof"], source: "monster", set: "Thraekor" },
  "a Kabal examiner's silver circlet": { slot: "helmet", tier: 4, bonuses: { magic: 4 }, effects: ["conduit_ease"], source: "monster", set: "Kabal" },
  "a legion strategist's crested helm": { slot: "helmet", tier: 4, bonuses: { def: 4 }, effects: ["tactical_memory"], source: "contract" },
  "a Norrvael stormglass helm": { slot: "helmet", tier: 4, bonuses: { def: 2, magic: 2 }, effects: ["spell_ward"], source: "monster" },
  "a queen-carapace helm, faintly luminous": { slot: "helmet", tier: 4, bonuses: { def: 3, health: 1 }, effects: ["corrosionproof"], source: "contract" },

  // Chest
  "a quilted legion gambeson": { armorWeight: "light", slot: "chest", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "a Vaeloris reed-woven vest": { armorWeight: "light", slot: "chest", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "a Sahrimori caravan coat": { armorWeight: "light", slot: "chest", tier: 1, bonuses: { speed: 1 }, source: "shop", set: "Sahrimor" },
  "a lizardfolk scale jerkin": { armorWeight: "heavy", slot: "chest", tier: 2, bonuses: { def: 2 }, effects: ["corrosionproof"], source: "monster" },
  "a legion officer's mail coat": { armorWeight: "heavy", slot: "chest", tier: 2, bonuses: { def: 2 }, effects: ["stalwart"], source: "job" },
  "a dwarven forge apron lined with rings": { armorWeight: "heavy", slot: "chest", tier: 2, bonuses: { atk: 1, def: 1 }, effects: ["heatproof"], source: "monster" },
  "a Vaeloris ranger's leafweave coat": { armorWeight: "light", slot: "chest", tier: 3, bonuses: { def: 2, accuracy: 1 }, effects: ["trailwise"], source: "contract", set: "Vaeloris" },
  "a Norrvael cliff-guard cuirass": { armorWeight: "heavy", slot: "chest", tier: 3, bonuses: { def: 3 }, effects: ["brace"], source: "monster", set: "Norrvael" },
  "a Sahrimori night-traveler's layered robe": { armorWeight: "light", slot: "chest", tier: 3, bonuses: { magic: 2, def: 1 }, effects: ["surefooted"], source: "job" },
  "a Kabal field-investigator's coat": { armorWeight: "light", slot: "chest", tier: 3, bonuses: { magic: 3 }, effects: ["ambush_sense"], source: "faction" },
  "a black-iron Thraekor lamellar coat": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 4 }, effects: ["heatproof", "stalwart"], source: "contract", set: "Thraekor" },
  "a Vaeloris elderbark breastplate": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 3, health: 1 }, effects: ["regrowth"], source: "monster" },
  "a Norrvael storm-rider harness": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { atk: 2, def: 2 }, effects: ["evasive_guard"], source: "contract" },
  "a Kabal river-thread vestment": { armorWeight: "light", slot: "chest", tier: 4, bonuses: { magic: 4 }, effects: ["conduit_ease"], source: "monster", set: "Kabal" },
  "a luminous queen-carapace cuirass": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 3, magic: 1 }, effects: ["corrosionproof", "spell_ward"], source: "contract" },
  // Test entry for the new tier-4 shop pricing — see "a masterwork
  // blade" above.
  "a reinforced cuirass": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 4 }, source: "shop" },

  // Gloves
  "fingerless bowman's gloves": { slot: "gloves", tier: 1, bonuses: { atk: 1 }, source: "shop" },
  "padded laborer's gauntlets": { slot: "gloves", tier: 1, bonuses: { def: 1 }, source: "monster" },
  "a legion swordsman's bracers": { slot: "gloves", tier: 2, bonuses: { atk: 2 }, effects: ["feinting_edge"], source: "job" },
  "a Sahrimori negotiator's silk gloves": { slot: "gloves", tier: 2, bonuses: { agility: 1 }, effects: ["merchants_eye"], source: "job" },
  "Vaeloris climbing wraps": { slot: "gloves", tier: 2, bonuses: { def: 1, agility: 1 }, effects: ["surefooted"], source: "monster" },
  "Norrvael chain-backed gloves": { slot: "gloves", tier: 3, bonuses: { def: 2, atk: 1 }, effects: ["riposte"], source: "monster" },
  "Thraekor hammer-gauntlets": { slot: "gloves", tier: 3, bonuses: { atk: 3 }, effects: ["crushing_impact"], source: "job", set: "Thraekor" },
  "acid-cured lizardfolk handguards": { slot: "gloves", tier: 3, bonuses: { def: 3 }, effects: ["corrosionproof"], source: "monster" },
  "Kabal gesture-thread gloves": { slot: "gloves", tier: 4, bonuses: { magic: 4 }, effects: ["conduit_ease"], source: "monster", set: "Kabal" },
  "legion duelist's articulated gauntlet": { slot: "gloves", tier: 4, bonuses: { atk: 3, def: 1 }, effects: ["riposte", "feinting_edge"], source: "contract" },
  "living-vine gloves that tighten over wounds": { slot: "gloves", tier: 4, bonuses: { def: 2, health: 2 }, effects: ["regrowth"], source: "monster", set: "Vaeloris" },
  "black-glass forge mitts": { slot: "gloves", tier: 4, bonuses: { atk: 2, def: 2 }, effects: ["heatproof", "crushing_impact"], source: "contract" },

  // Boots
  "hobnailed road boots": { slot: "boots", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "swamp-wrapped footguards": { slot: "boots", tier: 1, bonuses: { speed: 1 }, source: "monster" },
  "Sanguivorum courier boots": { slot: "boots", tier: 2, bonuses: { speed: 1 }, effects: ["trailwise"], source: "job" },
  "Vaeloris root-grip boots": { slot: "boots", tier: 2, bonuses: { def: 1, speed: 1 }, effects: ["surefooted"], source: "monster" },
  "Sahrimori night-walking sandals": { slot: "boots", tier: 2, bonuses: { speed: 1 }, effects: ["heatproof"], source: "shop", set: "Sahrimor" },
  "Norrvael cliff boots with iron toes": { slot: "boots", tier: 3, bonuses: { def: 3 }, effects: ["surefooted"], source: "monster" },
  "Thraekor ash-strider greaves": { slot: "boots", tier: 3, bonuses: { def: 3 }, effects: ["heatproof"], source: "contract", set: "Thraekor" },
  "marsh-stalker's silent boots": { slot: "boots", tier: 3, bonuses: { speed: 1, atk: 1 }, effects: ["ambush_mastery"], source: "monster" },
  "legion relay boots bearing official seals": { slot: "boots", tier: 4, bonuses: { speed: 1 }, effects: ["trailwise", "ambush_sense"], source: "contract" },
  "Vaeloris shadowleaf boots": { slot: "boots", tier: 4, bonuses: { speed: 1, def: 1 }, effects: ["ambush_mastery"], source: "monster", set: "Vaeloris" },
  // Bug fix (31 Dec 2026), Bug 32: see "a Norrvael mist-watch visor"'s
  // own comment above -- same reclassification, same reason.
  "Norrvael mist-crossing greaves": { slot: "boots", tier: 4, bonuses: { def: 2, magic: 2 }, effects: ["evasive_guard"], source: "monster", set: "Norrvael" },
  "boots made from pale drake hide": { slot: "boots", tier: 4, bonuses: { def: 3, atk: 1 }, effects: ["coldproof", "surefooted"], source: "monster" },

  // Rings
  "a stamped iron service ring": { slot: "rings", tier: 1, bonuses: { def: 1 }, source: "monster" },
  "a tiny bone ring carved with route marks": { slot: "rings", tier: 1, bonuses: { speed: 1 }, source: "monster" },
  "a guild appraiser's brass loop": { slot: "rings", tier: 2, bonuses: { accuracy: 1 }, effects: ["merchants_eye"], source: "job", set: "Sahrimor" },
  "a legion dueling ring": { slot: "rings", tier: 2, bonuses: { atk: 2 }, effects: ["feinting_edge"], source: "job" },
  "a Vaeloris seed-ring": { slot: "rings", tier: 3, bonuses: { health: 2, magic: 1 }, effects: ["regrowth"], source: "monster", set: "Vaeloris" },
  "a Thraekor oath-ring of black iron": { slot: "rings", tier: 3, bonuses: { def: 3 }, effects: ["stalwart"], source: "contract", set: "Thraekor" },
  "a Norrvael stormglass ring": { slot: "rings", tier: 3, bonuses: { magic: 2, def: 1 }, effects: ["spell_ward"], source: "monster", set: "Norrvael" },
  "a Kabal tactical signet": { slot: "rings", tier: 3, bonuses: { magic: 3 }, effects: ["tactical_memory"], source: "faction" },
  "an acid-clouded ring cut from monster shell": { slot: "rings", tier: 4, bonuses: { def: 3, health: 1 }, effects: ["corrosionproof"], source: "monster" },
  "a rotating Sahrimori contract-ring": { slot: "rings", tier: 4, bonuses: { health: 4 }, effects: ["merchants_eye", "trailwise"], source: "contract" },
  "a Kabal river-calibration ring": { slot: "rings", tier: 4, bonuses: { magic: 4 }, effects: ["elemental_focus"], source: "monster", set: "Kabal" },
  "a blood-dark legion champion's ring": { slot: "rings", tier: 4, bonuses: { atk: 4 }, effects: ["executioner"], source: "monster" },
  // Test entry for the new tier-4 shop pricing — see "a masterwork
  // blade" above.
  "a scholar's band": { slot: "rings", tier: 4, bonuses: { magic: 4 }, source: "shop" },

  // Necklace
  "an iron soldier's identification chain": { slot: "necklace", tier: 1, bonuses: { def: 1 }, source: "monster" },
  "a string of polished route stones": { slot: "necklace", tier: 1, bonuses: { speed: 1 }, source: "shop" },
  "a Vaeloris herbalist's seed cord": { slot: "necklace", tier: 2, bonuses: { health: 1, magic: 1 }, effects: ["regrowth"], source: "job" },
  "a Sahrimori water-counter's pendant": { slot: "necklace", tier: 2, bonuses: { health: 2 }, effects: ["trailwise"], source: "contract", set: "Sahrimor" },
  "a dwarven forge-chain bearing a cooling rune": { slot: "necklace", tier: 3, bonuses: { def: 3 }, effects: ["heatproof"], source: "monster", set: "Thraekor" },
  "a legion victory torc": { slot: "necklace", tier: 3, bonuses: { atk: 3 }, effects: ["executioner"], source: "contract" },
  "a Norrvael mist-pearl necklace": { slot: "necklace", tier: 3, bonuses: { magic: 2, def: 1 }, effects: ["evasive_guard"], source: "monster" },
  "a Kabal elemental calibration pendant": { slot: "necklace", tier: 3, bonuses: { magic: 3 }, effects: ["elemental_focus"], source: "faction" },
  "a living-heartwood torque": { slot: "necklace", tier: 4, bonuses: { health: 2, def: 2 }, effects: ["regrowth"], source: "monster", set: "Vaeloris" },
  "a storm-rider's drakebone gorget": { slot: "necklace", tier: 4, bonuses: { atk: 2, def: 2 }, effects: ["stalwart", "coldproof"], source: "contract" },
  "an eight-stone Kabal river necklace": { slot: "necklace", tier: 4, bonuses: { magic: 4 }, effects: ["elemental_focus"], source: "monster", set: "Kabal" },
  "a black-glass execution chain": { slot: "necklace", tier: 4, bonuses: { atk: 3, magic: 1 }, effects: ["executioner", "unsettling"], source: "monster" },

  // Cloak
  "a waxed rain cloak": { slot: "cloak", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "a reversible hunter's mantle": { slot: "cloak", tier: 1, bonuses: { accuracy: 1 }, source: "shop" },
  "a legion scout's grey cloak": { slot: "cloak", tier: 2, bonuses: { def: 1, accuracy: 1 }, effects: ["ambush_sense"], source: "job" },
  "a Sahrimori sand-shedding mantle": { slot: "cloak", tier: 2, bonuses: { agility: 1 }, effects: ["heatproof"], source: "shop", set: "Sahrimor" },
  "a Vaeloris moss-lined cape": { slot: "cloak", tier: 2, bonuses: { health: 1, def: 1 }, effects: ["regrowth"], source: "monster" },
  "a Norrvael cliff-watch cloak": { slot: "cloak", tier: 3, bonuses: { def: 2, accuracy: 1 }, effects: ["coldproof"], source: "contract" },
  "a Thraekor ashfall mantle": { slot: "cloak", tier: 3, bonuses: { def: 3 }, effects: ["heatproof"], source: "monster" },
  "a swamp guide's insect-oiled cloak": { slot: "cloak", tier: 3, bonuses: { agility: 1, def: 1 }, effects: ["corrosionproof"], source: "job" },
  "a legion infiltrator's dark field cloak": { slot: "cloak", tier: 4, bonuses: { atk: 2, agility: 1 }, effects: ["ambush_mastery"], source: "contract" },
  "a Vaeloris shifting-canopy mantle": { slot: "cloak", tier: 4, bonuses: { agility: 1, magic: 1 }, effects: ["evasive_guard", "trailwise"], source: "monster" },
  // Bug fix (31 Dec 2026), Bug 32: see "a Norrvael mist-watch visor"'s
  // own comment (near the helmet entries) -- same reclassification, same
  // reason.
  "a Norrvael storm-cloak sewn with drake sinew": { slot: "cloak", tier: 4, bonuses: { def: 3, atk: 1 }, effects: ["coldproof", "stalwart"], source: "monster", set: "Norrvael" },
  "a Kabal veil-agent's warded cloak": { slot: "cloak", tier: 4, bonuses: { magic: 4 }, effects: ["spell_ward", "ambush_sense"], source: "monster", set: "Kabal" },

  // Trinkets
  "a bent legion ration token": { slot: "trinkets", tier: 1, bonuses: { health: 1 }, source: "monster" },
  "a small pouch of marked trail pebbles": { slot: "trinkets", tier: 1, bonuses: { speed: 1 }, source: "shop" },
  "a chipped dwarven hammer charm": { slot: "trinkets", tier: 1, bonuses: { atk: 1 }, source: "monster" },
  "a vial of harmless luminous beetle fluid": { slot: "trinkets", tier: 1, bonuses: { magic: 1 }, source: "monster" },
  "a Sahrimori water-route tablet": { slot: "trinkets", tier: 2, bonuses: { speed: 1 }, effects: ["trailwise"], source: "job" },
  "a Vaeloris pressed healing leaf": { slot: "trinkets", tier: 2, bonuses: { health: 2 }, effects: ["regrowth"], source: "monster" },
  "a legion officer's broken command whistle": { slot: "trinkets", tier: 2, bonuses: { atk: 1, def: 1 }, effects: ["tactical_memory"], source: "monster" },
  "a Kabal elemental notation card": { slot: "trinkets", tier: 2, bonuses: { magic: 2 }, effects: ["elemental_focus"], source: "faction" },
  "a Thraekor cooling stone": { slot: "trinkets", tier: 3, bonuses: { def: 3 }, effects: ["heatproof"], source: "contract" },
  "a Norrvael storm-rider's saddle charm": { slot: "trinkets", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["stalwart"], source: "job" },
  "a lizardfolk venom-testing needle": { slot: "trinkets", tier: 3, bonuses: { health: 2, def: 1 }, effects: ["corrosionproof"], source: "monster" },
  "a sealed vial of elemental residue": { slot: "trinkets", tier: 3, bonuses: { magic: 3 }, effects: ["elemental_focus"], source: "monster" },
  "a Mugamiir Safor master appraiser's lens": { slot: "trinkets", tier: 4, bonuses: { accuracy: 1 }, effects: ["merchants_eye", "ambush_sense"], source: "contract" },
  "a legionary's last battlefield standard-knot": { slot: "trinkets", tier: 4, bonuses: { atk: 2, def: 2 }, effects: ["stalwart", "executioner"], source: "job" },
  "a fragment of living bark that closes around cuts": { slot: "trinkets", tier: 4, bonuses: { health: 2, def: 2 }, effects: ["regrowth"], source: "monster" },
  "a perfectly measured capsule of elemental dust": { slot: "trinkets", tier: 4, bonuses: { magic: 4 }, effects: ["surging_conduit"], source: "contract" },
  "an intact construct-control seal with no registered owner": { slot: "trinkets", tier: 4, bonuses: { magic: 2, health: 2 }, effects: ["unsettling", "tactical_memory"], source: "monster" },
  "a drake's shed eye-scale, polished into a lens": { slot: "trinkets", tier: 4, bonuses: { atk: 2, accuracy: 1 }, effects: ["ambush_sense", "patient_aim"], source: "monster" },

  // ---- Siege Corps set (14 items) ----
  "a siege engineer's war pick": { weaponCategory: "one_handed", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["armor_crack"], source: "contract", set: "Siege Corps" },
  "a stonebreaker hammer": { weaponCategory: "one_handed", damageType: "blunt", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["crushing_impact"], source: "contract", set: "Siege Corps" },
  "a reinforced mantlet shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["brace"], source: "job", set: "Siege Corps" },
  "an engineer's riveted helm": { slot: "helmet", tier: 2, bonuses: { def: 2 }, effects: ["stalwart"], source: "monster", set: "Siege Corps" },
  "a siege foreman's helm": { slot: "helmet", tier: 3, bonuses: { def: 3 }, effects: ["brace"], source: "contract", set: "Siege Corps" },
  "a reinforced siege harness": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 4 }, effects: ["stalwart"], source: "contract", set: "Siege Corps" },
  "demolition gauntlets": { slot: "gloves", tier: 3, bonuses: { atk: 3 }, effects: ["crushing_impact"], source: "job", set: "Siege Corps" },
  "foundation boots": { slot: "boots", tier: 3, bonuses: { def: 3 }, effects: ["surefooted"], source: "job", set: "Siege Corps" },
  "a mason's iron ring": { slot: "rings", tier: 2, bonuses: { def: 2 }, effects: ["armor_crack"], source: "monster", set: "Siege Corps" },
  "a stonewright torque": { slot: "necklace", tier: 3, bonuses: { def: 3 }, effects: ["brace"], source: "job", set: "Siege Corps" },
  "a dustproof work mantle": { slot: "cloak", tier: 2, bonuses: { def: 2 }, effects: ["heatproof"], source: "shop", set: "Siege Corps" },
  "a surveyor's transit": { slot: "trinkets", tier: 3, bonuses: { accuracy: 1 }, effects: ["tactical_memory"], source: "contract", set: "Siege Corps" },
  "an iron measuring rod": { slot: "trinkets", tier: 2, bonuses: { health: 2 }, effects: ["trailwise"], source: "job", set: "Siege Corps" },
  "a demolition charge satchel": { slot: "trinkets", tier: 4, bonuses: { atk: 2, health: 2 }, effects: ["armor_crack"], source: "contract", set: "Siege Corps" },

  // ---- Novitiate set (14 items) ----
  "a novitiate conduit rod": { weaponCategory: "staff", damageType: "blunt", slot: "mainhand", tier: 2, bonuses: { magic: 2 }, effects: ["elemental_focus"], source: "faction", set: "Novitiate" },
  "an apprentice ward disk": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 2 }, effects: ["spell_ward"], source: "faction", set: "Novitiate" },
  "a novitiate circlet": { slot: "helmet", tier: 3, bonuses: { magic: 3 }, effects: ["conduit_ease"], source: "faction", set: "Novitiate" },
  "novitiate robes": { armorWeight: "light", slot: "chest", tier: 3, bonuses: { magic: 3 }, effects: ["elemental_focus"], source: "faction", set: "Novitiate" },
  "lesson gloves": { slot: "gloves", tier: 2, bonuses: { magic: 2 }, effects: ["conduit_ease"], source: "faction", set: "Novitiate" },
  "study hall sandals": { slot: "boots", tier: 2, bonuses: { speed: 1 }, effects: ["trailwise"], source: "faction", set: "Novitiate" },
  "an apprentice signet": { slot: "rings", tier: 3, bonuses: { magic: 3 }, effects: ["elemental_focus"], source: "faction", set: "Novitiate" },
  "a lesson pendant": { slot: "necklace", tier: 3, bonuses: { health: 3 }, effects: ["tactical_memory"], source: "faction", set: "Novitiate" },
  "a lecture cloak": { slot: "cloak", tier: 2, bonuses: { agility: 1 }, effects: ["trailwise"], source: "faction", set: "Novitiate" },
  "river theory notes": { slot: "trinkets", tier: 3, bonuses: { magic: 3 }, effects: ["tactical_memory"], source: "faction", set: "Novitiate" },
  "a calibrated focus crystal": { slot: "trinkets", tier: 3, bonuses: { magic: 3 }, effects: ["conduit_ease"], source: "faction", set: "Novitiate" },
  "a conduit practice band": { slot: "rings", tier: 2, bonuses: { magic: 2 }, effects: ["spell_ward"], source: "faction", set: "Novitiate" },
  "scripted casting wraps": { slot: "gloves", tier: 3, bonuses: { magic: 3 }, effects: ["elemental_focus"], source: "faction", set: "Novitiate" },
  "a student's hood": { slot: "helmet", tier: 2, bonuses: { agility: 1 }, effects: ["ambush_sense"], source: "faction", set: "Novitiate" },

  // ---- Examiner set (12 items) ----
  "an examiner's focus blade": { weaponCategory: "wand_focus", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { magic: 4 }, effects: ["conduit_ease"], source: "faction", set: "Examiner" },
  "an inspection ward": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 2, magic: 2 }, effects: ["spell_ward"], source: "faction", set: "Examiner" },
  "an examiner hood": { slot: "helmet", tier: 4, bonuses: { magic: 2, agility: 1 }, effects: ["tactical_memory"], source: "faction", set: "Examiner" },
  "an investigator's coat": { armorWeight: "light", slot: "chest", tier: 3, bonuses: { magic: 3 }, effects: ["spell_ward"], source: "faction", set: "Examiner" },
  "evidence gloves": { slot: "gloves", tier: 3, bonuses: { magic: 3 }, effects: ["conduit_ease"], source: "faction", set: "Examiner" },
  "silent investigation boots": { slot: "boots", tier: 3, bonuses: { speed: 1 }, effects: ["trailwise"], source: "faction", set: "Examiner" },
  "an examiner seal": { slot: "rings", tier: 4, bonuses: { magic: 4 }, effects: ["spell_ward"], source: "faction", set: "Examiner" },
  "a chain of office": { slot: "necklace", tier: 3, bonuses: { magic: 2, def: 1 }, effects: ["tactical_memory"], source: "faction", set: "Examiner" },
  "a grey examination cloak": { slot: "cloak", tier: 4, bonuses: { magic: 2, agility: 1 }, effects: ["ambush_sense"], source: "faction", set: "Examiner" },
  "a sealed investigation file": { slot: "trinkets", tier: 4, bonuses: { health: 4 }, effects: ["tactical_memory"], source: "faction", set: "Examiner" },
  "an arcane detection lens": { slot: "trinkets", tier: 3, bonuses: { magic: 3 }, effects: ["elemental_focus"], source: "faction", set: "Examiner" },
  "a river authorization ring": { slot: "rings", tier: 3, bonuses: { magic: 3 }, effects: ["merchants_eye"], source: "faction", set: "Examiner" },

  // ---- River Warden set (12 items) ----
  "a river warden staff": { weaponCategory: "staff", damageType: "blunt", slot: "mainhand", tier: 4, bonuses: { magic: 4 }, effects: ["elemental_focus"], source: "faction", set: "River Warden" },
  "an eightfold ward shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 2, magic: 2 }, effects: ["spell_ward"], source: "faction", set: "River Warden" },
  "a river warden circlet": { slot: "helmet", tier: 4, bonuses: { magic: 4 }, effects: ["conduit_ease"], source: "faction", set: "River Warden" },
  "warden vestments": { armorWeight: "light", slot: "chest", tier: 4, bonuses: { magic: 4 }, effects: ["spell_ward"], source: "faction", set: "River Warden" },
  "river binding gloves": { slot: "gloves", tier: 4, bonuses: { magic: 4 }, effects: ["conduit_ease"], source: "faction", set: "River Warden" },
  "riverwalk greaves": { slot: "boots", tier: 3, bonuses: { def: 2, magic: 1 }, effects: ["spell_ward"], source: "faction", set: "River Warden" },
  "a warden seal": { slot: "rings", tier: 4, bonuses: { magic: 4 }, effects: ["elemental_focus"], source: "faction", set: "River Warden" },
  "an eight river torque": { slot: "necklace", tier: 4, bonuses: { magic: 4 }, effects: ["surging_conduit"], source: "faction", set: "River Warden" },
  "a riverwarden mantle": { slot: "cloak", tier: 4, bonuses: { magic: 2, def: 2 }, effects: ["spell_ward"], source: "faction", set: "River Warden" },
  "a river compass": { slot: "trinkets", tier: 3, bonuses: { magic: 3 }, effects: ["conduit_ease"], source: "faction", set: "River Warden" },
  "a stabilized river fragment": { slot: "trinkets", tier: 4, bonuses: { magic: 4 }, effects: ["surging_conduit"], source: "faction", set: "River Warden" },
  "a ritual hood": { slot: "helmet", tier: 3, bonuses: { magic: 3 }, effects: ["spell_ward"], source: "faction", set: "River Warden" },

  // ---- Legion set expansion (18 new items; "a legion veteran's gladius"
  // and "legion march boots" already existed and were reused/updated in
  // place rather than duplicated) ----
  "a legion recruit's gladius": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["guarded_strike"], source: "shop", set: "Legion" },
  "a legion centurion's spatha": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["guarded_strike"], source: "contract", set: "Legion" },
  "a legion formation spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["opening_reach"], source: "job", set: "Legion" },
  "a legion recruit shield": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 2 }, effects: ["brace"], source: "shop", set: "Legion" },
  "a legion command scutum": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 4 }, effects: ["brace"], source: "contract", set: "Legion" },
  "a legion infantry helm": { slot: "helmet", tier: 2, bonuses: { def: 2 }, effects: ["stalwart"], source: "job", set: "Legion" },
  "a legion strategist's helm": { slot: "helmet", tier: 4, bonuses: { def: 4 }, effects: ["tactical_memory"], source: "contract", set: "Legion" },
  "a legion scale harness": { armorWeight: "heavy", slot: "chest", tier: 2, bonuses: { def: 2 }, effects: ["stalwart"], source: "job", set: "Legion" },
  "a legion officer's cuirass": { armorWeight: "heavy", slot: "chest", tier: 3, bonuses: { def: 3 }, effects: ["stalwart"], source: "contract", set: "Legion" },
  "legion duelist's gauntlets": { slot: "gloves", tier: 2, bonuses: { atk: 2 }, effects: ["feinting_edge"], source: "monster", set: "Legion" },
  "legion shieldbearer's gauntlets": { slot: "gloves", tier: 3, bonuses: { def: 3 }, effects: ["guarded_strike"], source: "job", set: "Legion" },
  "legion relay boots": { slot: "boots", tier: 3, bonuses: { def: 3 }, effects: ["trailwise"], source: "job", set: "Legion" },
  "a legion veteran's band": { slot: "rings", tier: 2, bonuses: { def: 2 }, effects: ["guarded_strike"], source: "monster", set: "Legion" },
  "a legion command signet": { slot: "rings", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["tactical_memory"], source: "contract", set: "Legion" },
  "a legion honor chain": { slot: "necklace", tier: 3, bonuses: { atk: 3 }, effects: ["executioner"], source: "contract", set: "Legion" },
  "a legion field command cloak": { slot: "cloak", tier: 3, bonuses: { atk: 2, agility: 1 }, effects: ["ambush_sense"], source: "job", set: "Legion" },
  "a legion campaign medal": { slot: "trinkets", tier: 3, bonuses: { def: 3 }, effects: ["tactical_memory"], source: "contract", set: "Legion" },
  "a legion battle standard tassel": { slot: "trinkets", tier: 4, bonuses: { atk: 2, def: 2 }, effects: ["stalwart"], source: "monster", set: "Legion" },

  // ---- Vanguard set (20 items) ----
  "a vanguard breaching axe": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["crushing_impact"], source: "contract", set: "Vanguard" },
  "a vanguard great hammer": { weaponCategory: "two_handed", damageType: "blunt", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["crushing_impact"], source: "contract", set: "Vanguard" },
  "a vanguard execution blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["executioner"], source: "monster", set: "Vanguard" },
  "a vanguard war maul": { weaponCategory: "two_handed", damageType: "blunt", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["armor_crack"], source: "job", set: "Vanguard" },
  "a vanguard tower shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["brace"], source: "job", set: "Vanguard" },
  "a reinforced assault shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 4 }, effects: ["stalwart"], source: "contract", set: "Vanguard" },
  "a vanguard great helm": { slot: "helmet", tier: 3, bonuses: { def: 3 }, effects: ["stalwart"], source: "job", set: "Vanguard" },
  "an assault visor": { slot: "helmet", tier: 4, bonuses: { def: 4 }, effects: ["brace"], source: "contract", set: "Vanguard" },
  "a vanguard plate harness": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 4 }, effects: ["stalwart"], source: "contract", set: "Vanguard" },
  "a breacher's plate": { armorWeight: "heavy", slot: "chest", tier: 3, bonuses: { def: 3 }, effects: ["brace"], source: "job", set: "Vanguard" },
  "reinforced assault gauntlets": { slot: "gloves", tier: 3, bonuses: { atk: 3 }, effects: ["crushing_impact"], source: "job", set: "Vanguard" },
  "iron grip gauntlets": { slot: "gloves", tier: 2, bonuses: { atk: 2 }, effects: ["armor_crack"], source: "shop", set: "Vanguard" },
  "iron march greaves": { slot: "boots", tier: 3, bonuses: { def: 3 }, effects: ["surefooted"], source: "job", set: "Vanguard" },
  "breacher's boots": { slot: "boots", tier: 2, bonuses: { def: 2 }, effects: ["stalwart"], source: "shop", set: "Vanguard" },
  "a vanguard oath ring": { slot: "rings", tier: 2, bonuses: { def: 2 }, effects: ["stalwart"], source: "job", set: "Vanguard" },
  "an assault command ring": { slot: "rings", tier: 3, bonuses: { atk: 3 }, effects: ["executioner"], source: "contract", set: "Vanguard" },
  "a breacher's chain": { slot: "necklace", tier: 3, bonuses: { atk: 3 }, effects: ["executioner"], source: "contract", set: "Vanguard" },
  "a crimson assault cloak": { slot: "cloak", tier: 2, bonuses: { def: 2 }, effects: ["guarded_strike"], source: "shop", set: "Vanguard" },
  "a ramhead insignia": { slot: "trinkets", tier: 3, bonuses: { atk: 3 }, effects: ["armor_crack"], source: "monster", set: "Vanguard" },
  "a vanguard banner fragment": { slot: "trinkets", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["brace"], source: "monster", set: "Vanguard" },

  // ---- Scout Corps set (20 items) ----
  "a scout corps recurve": { weaponCategory: "bow", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 2, accuracy: 1 }, effects: ["opening_reach"], source: "job", set: "Scout Corps" },
  "a long patrol bow": { weaponCategory: "bow", damageType: "piercing", slot: "mainhand", tier: 4, bonuses: { atk: 3, accuracy: 1 }, effects: ["patient_aim"], source: "contract", set: "Scout Corps" },
  "a border scout spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["opening_reach"], source: "job", set: "Scout Corps" },
  "a silent hunting knife": { weaponCategory: "dagger", damageType: "piercing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["deep_cut"], source: "shop", set: "Scout Corps" },
  "a scout buckler": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 2 }, effects: ["guarded_strike"], source: "shop", set: "Scout Corps" },
  "a trail warden's targe": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 2, speed: 1 }, effects: ["ambush_sense"], source: "job", set: "Scout Corps" },
  "a scout hood": { slot: "helmet", tier: 3, bonuses: { accuracy: 1 }, effects: ["ambush_sense"], source: "job", set: "Scout Corps" },
  "a long watch hood": { slot: "helmet", tier: 2, bonuses: { accuracy: 1 }, effects: ["trailwise"], source: "shop", set: "Scout Corps" },
  "scout leather": { armorWeight: "light", slot: "chest", tier: 3, bonuses: { def: 2, accuracy: 1 }, effects: ["trailwise"], source: "job", set: "Scout Corps" },
  "a ranger jerkin": { armorWeight: "light", slot: "chest", tier: 2, bonuses: { def: 2 }, effects: ["ambush_sense"], source: "shop", set: "Scout Corps" },
  "archer's gloves": { slot: "gloves", tier: 2, bonuses: { atk: 2 }, effects: ["patient_aim"], source: "shop", set: "Scout Corps" },
  "pathfinder wraps": { slot: "gloves", tier: 3, bonuses: { accuracy: 1, atk: 1 }, effects: ["trailwise"], source: "job", set: "Scout Corps" },
  "silent trail boots": { slot: "boots", tier: 4, bonuses: { speed: 1 }, effects: ["trailwise"], source: "contract", set: "Scout Corps" },
  "ranger boots": { slot: "boots", tier: 3, bonuses: { accuracy: 1 }, effects: ["surefooted"], source: "job", set: "Scout Corps" },
  "a pathfinder ring": { slot: "rings", tier: 3, bonuses: { accuracy: 1 }, effects: ["trailwise"], source: "contract", set: "Scout Corps" },
  "a long watch band": { slot: "rings", tier: 3, bonuses: { accuracy: 1, atk: 1 }, effects: ["ambush_sense"], source: "job", set: "Scout Corps" },
  "a raven whistle": { slot: "necklace", tier: 2, bonuses: { magic: 2 }, effects: ["ambush_sense"], source: "monster", set: "Scout Corps" },
  "a shadow scout cloak": { slot: "cloak", tier: 4, bonuses: { accuracy: 1, def: 1 }, effects: ["ambush_mastery"], source: "contract", set: "Scout Corps" },
  "a route map cylinder": { slot: "trinkets", tier: 3, bonuses: { speed: 1 }, effects: ["tactical_memory"], source: "contract", set: "Scout Corps" },
  "a scout signal mirror": { slot: "trinkets", tier: 3, bonuses: { accuracy: 1 }, effects: ["ambush_sense"], source: "monster", set: "Scout Corps" },

  // ---- Ashforged set (20 items) ----
  "an ashforged war axe": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["crushing_impact"], source: "contract", set: "Ashforged" },
  "a forge master's hammer": { weaponCategory: "one_handed", damageType: "blunt", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["crushing_impact"], source: "contract", set: "Ashforged" },
  "a black iron longsword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["guarded_strike"], source: "monster", set: "Ashforged" },
  "an ember pike": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["opening_reach"], source: "job", set: "Ashforged" },
  "a furnace bulwark": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["heatproof"], source: "job", set: "Ashforged" },
  "a black iron tower shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 4 }, effects: ["brace"], source: "contract", set: "Ashforged" },
  "a forge master's helm": { slot: "helmet", tier: 3, bonuses: { def: 3 }, effects: ["heatproof"], source: "contract", set: "Ashforged" },
  "an ashguard helm": { slot: "helmet", tier: 2, bonuses: { def: 2 }, effects: ["stalwart"], source: "job", set: "Ashforged" },
  "ashforged plate": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 4 }, effects: ["heatproof"], source: "contract", set: "Ashforged" },
  "a forge harness": { armorWeight: "heavy", slot: "chest", tier: 3, bonuses: { def: 3 }, effects: ["stalwart"], source: "job", set: "Ashforged" },
  "forge gauntlets": { slot: "gloves", tier: 3, bonuses: { atk: 3 }, effects: ["crushing_impact"], source: "job", set: "Ashforged" },
  "blacksmith's grips": { slot: "gloves", tier: 2, bonuses: { atk: 2 }, effects: ["heatproof"], source: "shop", set: "Ashforged" },
  "molten greaves": { slot: "boots", tier: 3, bonuses: { def: 3 }, effects: ["heatproof"], source: "monster", set: "Ashforged" },
  "furnace boots": { slot: "boots", tier: 2, bonuses: { def: 2 }, effects: ["surefooted"], source: "shop", set: "Ashforged" },
  "a black iron oath ring": { slot: "rings", tier: 3, bonuses: { def: 3 }, effects: ["stalwart"], source: "contract", set: "Ashforged" },
  "a smith's seal": { slot: "rings", tier: 2, bonuses: { def: 2 }, effects: ["heatproof"], source: "shop", set: "Ashforged" },
  "a forge master's torque": { slot: "necklace", tier: 3, bonuses: { def: 3 }, effects: ["heatproof"], source: "contract", set: "Ashforged" },
  "an ashfall mantle": { slot: "cloak", tier: 3, bonuses: { def: 3 }, effects: ["heatproof"], source: "job", set: "Ashforged" },
  "an everwarm forge stone": { slot: "trinkets", tier: 3, bonuses: { def: 3 }, effects: ["heatproof"], source: "monster", set: "Ashforged" },
  "a clan forge emblem": { slot: "trinkets", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["stalwart"], source: "monster", set: "Ashforged" },

  // ---- Heartwood set (20 items) ----
  "a heartwood longbow": { weaponCategory: "bow", damageType: "piercing", slot: "mainhand", tier: 4, bonuses: { atk: 3, accuracy: 1 }, effects: ["patient_aim"], source: "contract", set: "Heartwood" },
  "a thornwoven bow": { weaponCategory: "bow", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 2, accuracy: 1 }, effects: ["opening_reach"], source: "job", set: "Heartwood" },
  "an elder branch staff": { weaponCategory: "staff", damageType: "blunt", slot: "mainhand", tier: 4, bonuses: { magic: 4 }, effects: ["regrowth"], source: "contract", set: "Heartwood" },
  "a willow spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["opening_reach"], source: "job", set: "Heartwood" },
  "a living root shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 3, health: 1 }, effects: ["regrowth"], source: "contract", set: "Heartwood" },
  "a woven bark shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["regrowth"], source: "job", set: "Heartwood" },
  "an elderleaf hood": { slot: "helmet", tier: 3, bonuses: { agility: 1 }, effects: ["trailwise"], source: "job", set: "Heartwood" },
  "a canopy circlet": { slot: "helmet", tier: 3, bonuses: { magic: 3 }, effects: ["regrowth"], source: "monster", set: "Heartwood" },
  "a heartwood cuirass": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 3, health: 1 }, effects: ["regrowth"], source: "contract", set: "Heartwood" },
  "a barkweave vest": { armorWeight: "light", slot: "chest", tier: 3, bonuses: { def: 2, health: 1 }, effects: ["regrowth"], source: "job", set: "Heartwood" },
  "living vine gloves": { slot: "gloves", tier: 4, bonuses: { def: 2, health: 2 }, effects: ["regrowth"], source: "contract", set: "Heartwood" },
  "grovekeeper wraps": { slot: "gloves", tier: 3, bonuses: { agility: 1, def: 1 }, effects: ["trailwise"], source: "job", set: "Heartwood" },
  "rootwalker boots": { slot: "boots", tier: 4, bonuses: { speed: 1, def: 1 }, effects: ["trailwise"], source: "contract", set: "Heartwood" },
  "mossrunner boots": { slot: "boots", tier: 3, bonuses: { speed: 1 }, effects: ["surefooted"], source: "job", set: "Heartwood", region: "vaeloris" },
  "a seed ring": { slot: "rings", tier: 3, bonuses: { health: 2, magic: 1 }, effects: ["regrowth"], source: "monster", set: "Heartwood" },
  "a grovekeeper band": { slot: "rings", tier: 2, bonuses: { health: 2 }, effects: ["trailwise"], source: "shop", set: "Heartwood" },
  "a living heart torque": { slot: "necklace", tier: 4, bonuses: { health: 2, def: 2 }, effects: ["regrowth"], source: "contract", set: "Heartwood" },
  "a canopy mantle": { slot: "cloak", tier: 4, bonuses: { agility: 1, magic: 1 }, effects: ["trailwise"], source: "contract", set: "Heartwood" },
  "an elder bark seed": { slot: "trinkets", tier: 4, bonuses: { health: 2, def: 2 }, effects: ["regrowth"], source: "monster", set: "Heartwood" },
  "an ancient acorn charm": { slot: "trinkets", tier: 3, bonuses: { health: 3 }, effects: ["regrowth"], source: "monster", set: "Heartwood" },

  // ---- Conduit Master set (20 items) ----
  "a grand conduit blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { magic: 4 }, effects: ["conduit_ease"], source: "faction", set: "Conduit Master" },
  "a river focus staff": { weaponCategory: "staff", damageType: "blunt", slot: "mainhand", tier: 4, bonuses: { magic: 4 }, effects: ["elemental_focus"], source: "faction", set: "Conduit Master" },
  "an eightfold wand": { weaponCategory: "wand_focus", damageType: "blunt", slot: "mainhand", tier: 3, bonuses: { magic: 3 }, effects: ["elemental_focus"], source: "faction", set: "Conduit Master" },
  "a crystal focus rod": { weaponCategory: "staff", damageType: "blunt", slot: "mainhand", tier: 3, bonuses: { magic: 3 }, effects: ["conduit_ease"], source: "faction", set: "Conduit Master" },
  "a river focus disc": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 2, magic: 2 }, effects: ["elemental_focus"], source: "faction", set: "Conduit Master" },
  "an eightfold ward": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 2, magic: 2 }, effects: ["spell_ward"], source: "faction", set: "Conduit Master" },
  "a river crown": { slot: "helmet", tier: 4, bonuses: { magic: 4 }, effects: ["conduit_ease"], source: "faction", set: "Conduit Master" },
  "an archmage circlet": { slot: "helmet", tier: 3, bonuses: { magic: 3 }, effects: ["spell_ward"], source: "faction", set: "Conduit Master" },
  "a river thread vestment": { armorWeight: "light", slot: "chest", tier: 4, bonuses: { magic: 4 }, effects: ["elemental_focus"], source: "faction", set: "Conduit Master" },
  "grand ritual robes": { armorWeight: "light", slot: "chest", tier: 3, bonuses: { magic: 3 }, effects: ["spell_ward"], source: "faction", set: "Conduit Master" },
  "gesture thread gloves": { slot: "gloves", tier: 4, bonuses: { magic: 4 }, effects: ["conduit_ease"], source: "faction", set: "Conduit Master" },
  "ritual casting gloves": { slot: "gloves", tier: 3, bonuses: { magic: 3 }, effects: ["elemental_focus"], source: "faction", set: "Conduit Master" },
  "riverwalk boots": { slot: "boots", tier: 4, bonuses: { def: 2, magic: 2 }, effects: ["spell_ward"], source: "faction", set: "Conduit Master" },
  "arcane sandals": { slot: "boots", tier: 3, bonuses: { magic: 3 }, effects: ["trailwise"], source: "faction", set: "Conduit Master" },
  "a calibration ring": { slot: "rings", tier: 4, bonuses: { magic: 4 }, effects: ["conduit_ease"], source: "faction", set: "Conduit Master" },
  "a grand conduit ring": { slot: "rings", tier: 3, bonuses: { magic: 3 }, effects: ["elemental_focus"], source: "faction", set: "Conduit Master" },
  "an eight river pendant": { slot: "necklace", tier: 4, bonuses: { magic: 4 }, effects: ["surging_conduit"], source: "faction", set: "Conduit Master" },
  "a veil of the eight rivers": { slot: "cloak", tier: 4, bonuses: { magic: 4 }, effects: ["spell_ward"], source: "faction", set: "Conduit Master" },
  "a perfect conduit crystal": { slot: "trinkets", tier: 4, bonuses: { magic: 4 }, effects: ["elemental_focus"], source: "faction", set: "Conduit Master" },
  "a river calibration prism": { slot: "trinkets", tier: 3, bonuses: { magic: 3 }, effects: ["surging_conduit"], source: "faction", set: "Conduit Master" },

  // ---- Mugamiir Safor set (20 items) ----
  "a guild enforcer's arming sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["guarded_strike"], source: "contract", set: "Mugamiir Safor" },
  "a guild caravan spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["opening_reach"], source: "job", set: "Mugamiir Safor" },
  "a safor trade saber": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["feinting_edge"], source: "contract", set: "Mugamiir Safor" },
  "a guild marshal's mace": { weaponCategory: "one_handed", damageType: "blunt", slot: "mainhand", tier: 4, bonuses: { atk: 2, def: 2 }, effects: ["crushing_impact"], source: "contract", set: "Mugamiir Safor" },
  "a guild escort shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["brace"], source: "job", set: "Mugamiir Safor" },
  "a safor caravan buckler": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 2 }, effects: ["guarded_strike"], source: "shop", set: "Mugamiir Safor" },
  "a guild officer's hat": { slot: "helmet", tier: 2, bonuses: { def: 2 }, effects: ["merchants_eye"], source: "shop", set: "Mugamiir Safor" },
  "a waymaster's helm": { slot: "helmet", tier: 3, bonuses: { def: 3 }, effects: ["trailwise"], source: "job", set: "Mugamiir Safor" },
  "a guild courier's coat": { armorWeight: "light", slot: "chest", tier: 3, bonuses: { def: 2, speed: 1 }, effects: ["trailwise"], source: "job", set: "Mugamiir Safor" },
  "a safor marshal's coat": { armorWeight: "light", slot: "chest", tier: 4, bonuses: { def: 4 }, effects: ["tactical_memory"], source: "contract", set: "Mugamiir Safor" },
  "merchant's gloves": { slot: "gloves", tier: 2, bonuses: { health: 2 }, effects: ["merchants_eye"], source: "shop", set: "Mugamiir Safor" },
  "contract keeper's gloves": { slot: "gloves", tier: 3, bonuses: { atk: 2, health: 1 }, effects: ["tactical_memory"], source: "contract", set: "Mugamiir Safor" },
  "guild road boots": { slot: "boots", tier: 3, bonuses: { speed: 1 }, effects: ["trailwise"], source: "job", set: "Mugamiir Safor" },
  "caravan marshal's boots": { slot: "boots", tier: 4, bonuses: { def: 2, speed: 1 }, effects: ["surefooted"], source: "contract", set: "Mugamiir Safor" },
  "a safor guild seal": { slot: "rings", tier: 3, bonuses: { health: 3 }, effects: ["merchants_eye"], source: "contract", set: "Mugamiir Safor" },
  "a route master's ring": { slot: "rings", tier: 4, bonuses: { speed: 1, def: 2 }, effects: ["trailwise"], source: "contract", set: "Mugamiir Safor" },
  "a guildmaster's chain": { slot: "necklace", tier: 3, bonuses: { def: 3 }, effects: ["tactical_memory"], source: "contract", set: "Mugamiir Safor" },
  "a guild dispatch cloak": { slot: "cloak", tier: 3, bonuses: { speed: 1 }, effects: ["ambush_sense"], source: "job", set: "Mugamiir Safor" },
  "a guild charter seal": { slot: "trinkets", tier: 4, bonuses: { health: 4 }, effects: ["merchants_eye"], source: "contract", set: "Mugamiir Safor" },
  "a safor route ledger": { slot: "trinkets", tier: 3, bonuses: { speed: 1 }, effects: ["tactical_memory"], source: "monster", set: "Mugamiir Safor" },

  // ---- Courier set (20 items) ----
  "a courier's short sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["guarded_strike"], source: "shop", set: "Courier" },
  "a dispatch dagger": { weaponCategory: "dagger", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["deep_cut"], source: "job", set: "Courier" },
  "a roadwarden spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["opening_reach"], source: "job", set: "Courier" },
  "a messenger's hatchet": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["feinting_edge"], source: "shop", set: "Courier" },
  "a dispatch buckler": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 2 }, effects: ["guarded_strike"], source: "shop", set: "Courier" },
  "a courier's kite shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["brace"], source: "job", set: "Courier" },
  "a dispatch hood": { slot: "helmet", tier: 2, bonuses: { speed: 1 }, effects: ["ambush_sense"], source: "shop", set: "Courier" },
  "a roadwarden helm": { slot: "helmet", tier: 3, bonuses: { def: 3 }, effects: ["trailwise"], source: "job", set: "Courier" },
  "a courier's jacket": { slot: "chest", tier: 3, bonuses: { def: 2, speed: 1 }, effects: ["trailwise"], source: "job", set: "Courier" },
  "a long road coat": { armorWeight: "light", slot: "chest", tier: 4, bonuses: { def: 2, speed: 1 }, effects: ["surefooted"], source: "contract", set: "Courier" },
  "rider's gloves": { slot: "gloves", tier: 2, bonuses: { accuracy: 1 }, effects: ["trailwise"], source: "shop", set: "Courier" },
  "dispatch wraps": { slot: "gloves", tier: 3, bonuses: { atk: 2, speed: 1 }, effects: ["tactical_memory"], source: "job", set: "Courier" },
  "swiftstride boots": { slot: "boots", tier: 4, bonuses: { speed: 1 }, effects: ["trailwise"], source: "contract", set: "Courier" },
  "messenger's riding boots": { slot: "boots", tier: 3, bonuses: { speed: 1 }, effects: ["surefooted"], source: "job", set: "Courier" },
  "a courier's band": { slot: "rings", tier: 3, bonuses: { speed: 1 }, effects: ["trailwise"], source: "job", set: "Courier" },
  "a dispatch signet": { slot: "rings", tier: 4, bonuses: { def: 2, speed: 1 }, effects: ["ambush_sense"], source: "contract", set: "Courier" },
  "a waystone pendant": { slot: "necklace", tier: 3, bonuses: { health: 3 }, effects: ["trailwise"], source: "monster", set: "Courier" },
  "a windrunner cloak": { slot: "cloak", tier: 4, bonuses: { speed: 1, def: 1 }, effects: ["ambush_sense"], source: "contract", set: "Courier" },
  "a dispatch satchel": { slot: "trinkets", tier: 3, bonuses: { speed: 1 }, effects: ["tactical_memory"], source: "job", set: "Courier" },
  "a route marker kit": { slot: "trinkets", tier: 3, bonuses: { speed: 1 }, effects: ["trailwise"], source: "monster", set: "Courier" },

  // ---- Contract Hunter set (20 items) ----
  "a hunter's longsword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["executioner"], source: "contract", set: "Contract Hunter" },
  "a beastslayer spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["opening_reach"], source: "job", set: "Contract Hunter" },
  "a trophy axe": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["crushing_impact"], source: "contract", set: "Contract Hunter" },
  "a monster cleaver": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["armor_crack"], source: "monster", set: "Contract Hunter" },
  "a hunter's buckler": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 2 }, effects: ["guarded_strike"], source: "shop", set: "Contract Hunter" },
  "a beast ward shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["brace"], source: "job", set: "Contract Hunter" },
  "a hunter's hood": { slot: "helmet", tier: 3, bonuses: { accuracy: 1 }, effects: ["ambush_sense"], source: "job", set: "Contract Hunter" },
  "a tracker's helm": { slot: "helmet", tier: 3, bonuses: { def: 3 }, effects: ["trailwise"], source: "job", set: "Contract Hunter" },
  "a monster hide harness": { armorWeight: "heavy", slot: "chest", tier: 3, bonuses: { def: 3 }, effects: ["stalwart"], source: "monster", set: "Contract Hunter" },
  "a veteran hunter's coat": { armorWeight: "light", slot: "chest", tier: 4, bonuses: { def: 2, atk: 2 }, effects: ["executioner"], source: "contract", set: "Contract Hunter" },
  "trophy skinner's gloves": { slot: "gloves", tier: 3, bonuses: { atk: 3 }, effects: ["deep_cut"], source: "monster", set: "Contract Hunter" },
  "quarry grips": { slot: "gloves", tier: 2, bonuses: { atk: 2 }, effects: ["patient_aim"], source: "shop", set: "Contract Hunter" },
  "tracker's boots": { slot: "boots", tier: 3, bonuses: { speed: 1 }, effects: ["trailwise"], source: "job", set: "Contract Hunter" },
  "beast pursuer's boots": { slot: "boots", tier: 4, bonuses: { atk: 2, speed: 1 }, effects: ["surefooted"], source: "contract", set: "Contract Hunter" },
  "a hunter's band": { slot: "rings", tier: 3, bonuses: { atk: 3 }, effects: ["executioner"], source: "contract", set: "Contract Hunter" },
  "a quarry ring": { slot: "rings", tier: 4, bonuses: { atk: 2, health: 2 }, effects: ["tactical_memory"], source: "monster", set: "Contract Hunter" },
  "a trophy tooth necklace": { slot: "necklace", tier: 3, bonuses: { atk: 3 }, effects: ["executioner"], source: "monster", set: "Contract Hunter" },
  "a beast hunter's cloak": { slot: "cloak", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["ambush_mastery"], source: "contract", set: "Contract Hunter" },
  "a monster trophy kit": { slot: "trinkets", tier: 3, bonuses: { health: 3 }, effects: ["tactical_memory"], source: "monster", set: "Contract Hunter" },
  "a blood tracking compass": { slot: "trinkets", tier: 4, bonuses: { atk: 2, accuracy: 1 }, effects: ["ambush_sense"], source: "contract", set: "Contract Hunter" },

  // ---- Master Appraiser set (20 items) ----
  "an appraiser's walking staff": { weaponCategory: "staff", damageType: "blunt", slot: "mainhand", tier: 2, bonuses: { accuracy: 1 }, effects: ["tactical_memory"], source: "shop", set: "Master Appraiser" },
  "a gem inspector's hammer": { weaponCategory: "one_handed", damageType: "blunt", slot: "mainhand", tier: 3, bonuses: { atk: 2, accuracy: 1 }, effects: ["armor_crack"], source: "job", set: "Master Appraiser" },
  "a precision chisel": { weaponCategory: "one_handed", damageType: "piercing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["guarded_strike"], source: "shop", set: "Master Appraiser" },
  "a valuation blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["feinting_edge"], source: "contract", set: "Master Appraiser" },
  "a ledger shield": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 2 }, effects: ["guarded_strike"], source: "shop", set: "Master Appraiser" },
  "an inspector's buckler": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 2, accuracy: 1 }, effects: ["merchants_eye"], source: "job", set: "Master Appraiser" },
  "a surveyor's hat": { slot: "helmet", tier: 2, bonuses: { accuracy: 1 }, effects: ["merchants_eye"], source: "shop", set: "Master Appraiser" },
  "a master inspector's hood": { slot: "helmet", tier: 3, bonuses: { accuracy: 1 }, effects: ["tactical_memory"], source: "contract", set: "Master Appraiser" },
  "an appraiser's coat": { armorWeight: "light", slot: "chest", tier: 3, bonuses: { def: 2, accuracy: 1 }, effects: ["merchants_eye"], source: "job", set: "Master Appraiser" },
  "a senior assessor's robe": { armorWeight: "light", slot: "chest", tier: 4, bonuses: { magic: 2, def: 2 }, effects: ["tactical_memory"], source: "contract", set: "Master Appraiser" },
  "delicate handling gloves": { slot: "gloves", tier: 2, bonuses: { accuracy: 1 }, effects: ["merchants_eye"], source: "shop", set: "Master Appraiser" },
  "precision grips": { slot: "gloves", tier: 3, bonuses: { atk: 2, accuracy: 1 }, effects: ["tactical_memory"], source: "job", set: "Master Appraiser" },
  "inspector's boots": { slot: "boots", tier: 3, bonuses: { accuracy: 1 }, effects: ["trailwise"], source: "job", set: "Master Appraiser" },
  "surveyor's road boots": { slot: "boots", tier: 4, bonuses: { def: 2, accuracy: 1 }, effects: ["surefooted"], source: "contract", set: "Master Appraiser" },
  "an assessor's seal": { slot: "rings", tier: 3, bonuses: { health: 3 }, effects: ["merchants_eye"], source: "contract", set: "Master Appraiser" },
  "a guild auditor's ring": { slot: "rings", tier: 4, bonuses: { def: 2, health: 2 }, effects: ["tactical_memory"], source: "contract", set: "Master Appraiser" },
  "a gemmaster's pendant": { slot: "necklace", tier: 3, bonuses: { health: 3 }, effects: ["merchants_eye"], source: "monster", set: "Master Appraiser" },
  "a surveyor's cloak": { slot: "cloak", tier: 3, bonuses: { def: 2, accuracy: 1 }, effects: ["ambush_sense"], source: "job", set: "Master Appraiser" },
  "a precision lens": { slot: "trinkets", tier: 4, bonuses: { accuracy: 1 }, effects: ["merchants_eye"], source: "contract", set: "Master Appraiser" },
  "a certified valuation ledger": { slot: "trinkets", tier: 3, bonuses: { health: 3 }, effects: ["tactical_memory"], source: "contract", set: "Master Appraiser" },

  // ---- Stonewarden set (20 items) ----
  "a stonewarden warhammer": { weaponCategory: "two_handed", damageType: "blunt", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["crushing_impact"], source: "contract", set: "Stonewarden" },
  "a granite cleaver": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["armor_crack"], source: "contract", set: "Stonewarden" },
  "a bastion axe": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["guarded_strike"], source: "job", set: "Stonewarden" },
  "a citadel spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["opening_reach"], source: "job", set: "Stonewarden" },
  "a stonewarden bulwark": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 4 }, effects: ["brace"], source: "contract", set: "Stonewarden" },
  "a quarry shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["stalwart"], source: "job", set: "Stonewarden" },
  "a granite helm": { slot: "helmet", tier: 3, bonuses: { def: 3 }, effects: ["stalwart"], source: "job", set: "Stonewarden" },
  "a bastion helm": { slot: "helmet", tier: 4, bonuses: { def: 4 }, effects: ["brace"], source: "contract", set: "Stonewarden" },
  "fortress plate": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 4 }, effects: ["stalwart"], source: "contract", set: "Stonewarden" },
  "mountain mail": { armorWeight: "heavy", slot: "chest", tier: 3, bonuses: { def: 3 }, effects: ["heatproof"], source: "job", set: "Stonewarden" },
  "mason's gauntlets": { slot: "gloves", tier: 3, bonuses: { atk: 3 }, effects: ["crushing_impact"], source: "job", set: "Stonewarden" },
  "stonegrip gloves": { slot: "gloves", tier: 2, bonuses: { def: 2 }, effects: ["guarded_strike"], source: "shop", set: "Stonewarden" },
  "deepdelver greaves": { slot: "boots", tier: 3, bonuses: { def: 3 }, effects: ["surefooted"], source: "job", set: "Stonewarden" },
  "fortress boots": { slot: "boots", tier: 2, bonuses: { def: 2 }, effects: ["stalwart"], source: "shop", set: "Stonewarden" },
  "a stonewarden oath ring": { slot: "rings", tier: 3, bonuses: { def: 3 }, effects: ["stalwart"], source: "contract", set: "Stonewarden" },
  "a clan mason ring": { slot: "rings", tier: 2, bonuses: { def: 2 }, effects: ["brace"], source: "shop", set: "Stonewarden" },
  "a citadel torque": { slot: "necklace", tier: 3, bonuses: { def: 3 }, effects: ["heatproof"], source: "contract", set: "Stonewarden" },
  "a dustcloak of the deep roads": { slot: "cloak", tier: 3, bonuses: { def: 2, agility: 1 }, effects: ["trailwise"], source: "job", set: "Stonewarden" },
  "a runed keystone": { slot: "trinkets", tier: 3, bonuses: { def: 3 }, effects: ["brace"], source: "monster", set: "Stonewarden" },
  "a fortress builder's chisel": { slot: "trinkets", tier: 3, bonuses: { atk: 2, health: 1 }, effects: ["armor_crack"], source: "monster", set: "Stonewarden" },

  // ---- Canopy Ranger set (20 items) ----
  "a canopy longbow": { weaponCategory: "bow", damageType: "piercing", slot: "mainhand", tier: 4, bonuses: { atk: 3, accuracy: 1 }, effects: ["patient_aim"], source: "contract", set: "Canopy Ranger" },
  "a thornrunner bow": { weaponCategory: "bow", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 2, accuracy: 1 }, effects: ["opening_reach"], source: "job", set: "Canopy Ranger" },
  "a branchguard spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["opening_reach"], source: "job", set: "Canopy Ranger" },
  "a vineknife": { weaponCategory: "dagger", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["deep_cut"], source: "monster", set: "Canopy Ranger" },
  "a living bark buckler": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["regrowth"], source: "job", set: "Canopy Ranger" },
  "a canopy guard shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 2, agility: 1 }, effects: ["trailwise"], source: "job", set: "Canopy Ranger" },
  "a leafwatch hood": { slot: "helmet", tier: 3, bonuses: { agility: 1 }, effects: ["ambush_sense"], source: "job", set: "Canopy Ranger" },
  "a ranger circlet": { slot: "helmet", tier: 3, bonuses: { magic: 3 }, effects: ["regrowth"], source: "monster", set: "Canopy Ranger" },
  "a canopy vest": { armorWeight: "light", slot: "chest", tier: 3, bonuses: { def: 2, agility: 1 }, effects: ["trailwise"], source: "job", set: "Canopy Ranger" },
  "living branch armor": { slot: "chest", tier: 4, bonuses: { def: 3, health: 1 }, effects: ["regrowth"], source: "contract", set: "Canopy Ranger" },
  "vine archer gloves": { slot: "gloves", tier: 3, bonuses: { atk: 2, accuracy: 1 }, effects: ["patient_aim"], source: "job", set: "Canopy Ranger" },
  "barkwoven wraps": { slot: "gloves", tier: 3, bonuses: { def: 2, health: 1 }, effects: ["regrowth"], source: "job", set: "Canopy Ranger" },
  "branchrunner boots": { slot: "boots", tier: 4, bonuses: { speed: 1 }, effects: ["trailwise"], source: "contract", set: "Canopy Ranger" },
  "mossstep boots": { slot: "boots", tier: 3, bonuses: { speed: 1 }, effects: ["surefooted"], source: "job", set: "Canopy Ranger" },
  "a ranger's leaf ring": { slot: "rings", tier: 3, bonuses: { accuracy: 1 }, effects: ["trailwise"], source: "job", set: "Canopy Ranger" },
  "an emerald canopy band": { slot: "rings", tier: 3, bonuses: { health: 2, magic: 1 }, effects: ["regrowth"], source: "monster", set: "Canopy Ranger" },
  "a forest warden pendant": { slot: "necklace", tier: 3, bonuses: { health: 3 }, effects: ["ambush_sense"], source: "contract", set: "Canopy Ranger" },
  "a living leaf cloak": { slot: "cloak", tier: 4, bonuses: { agility: 1, magic: 1 }, effects: ["ambush_mastery"], source: "contract", set: "Canopy Ranger" },
  "a songbird whistle": { slot: "trinkets", tier: 3, bonuses: { health: 3 }, effects: ["ambush_sense"], source: "monster", set: "Canopy Ranger" },
  "an ancient seed pod": { slot: "trinkets", tier: 4, bonuses: { health: 2, def: 2 }, effects: ["regrowth"], source: "monster", set: "Canopy Ranger", region: "vaeloris" },

  // ---- Sandstrider set (20 items) ----
  "a sandstrider saber": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["feinting_edge"], source: "contract", set: "Sandstrider" },
  "a dune spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["opening_reach"], source: "job", set: "Sandstrider" },
  "a caravan defender blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["guarded_strike"], source: "contract", set: "Sandstrider" },
  "a curved dust knife": { weaponCategory: "dagger", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["deep_cut"], source: "monster", set: "Sandstrider" },
  "a sunshield buckler": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["brace"], source: "job", set: "Sandstrider" },
  "a caravan escort shield": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 2 }, effects: ["guarded_strike"], source: "shop", set: "Sandstrider" },
  "a desert veil": { slot: "helmet", tier: 3, bonuses: { magic: 3 }, effects: ["heatproof"], source: "job", set: "Sandstrider" },
  "a sandwarden helm": { slot: "helmet", tier: 3, bonuses: { def: 3 }, effects: ["trailwise"], source: "job", set: "Sandstrider" },
  "desert traveler's robes": { armorWeight: "light", slot: "chest", tier: 3, bonuses: { def: 2, magic: 1 }, effects: ["heatproof"], source: "shop", set: "Sandstrider" },
  "a caravan captain's coat": { armorWeight: "light", slot: "chest", tier: 4, bonuses: { def: 2, speed: 1 }, effects: ["trailwise"], source: "contract", set: "Sandstrider" },
  "sandwalker wraps": { slot: "gloves", tier: 2, bonuses: { agility: 1 }, effects: ["trailwise"], source: "shop", set: "Sandstrider" },
  "caravan guard gloves": { slot: "gloves", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["guarded_strike"], source: "job", set: "Sandstrider" },
  "dunewalker boots": { slot: "boots", tier: 4, bonuses: { speed: 1 }, effects: ["surefooted"], source: "contract", set: "Sandstrider" },
  "oasis boots": { slot: "boots", tier: 3, bonuses: { speed: 1 }, effects: ["heatproof"], source: "job", set: "Sandstrider" },
  "a caravan master's ring": { slot: "rings", tier: 3, bonuses: { speed: 1 }, effects: ["merchants_eye"], source: "contract", set: "Sandstrider" },
  "a desert route band": { slot: "rings", tier: 3, bonuses: { def: 2, speed: 1 }, effects: ["trailwise"], source: "job", set: "Sandstrider" },
  "a sun compass pendant": { slot: "necklace", tier: 3, bonuses: { accuracy: 1 }, effects: ["trailwise"], source: "monster", set: "Sandstrider" },
  "a desert wind cloak": { slot: "cloak", tier: 4, bonuses: { speed: 1, def: 1 }, effects: ["ambush_sense"], source: "contract", set: "Sandstrider" },
  "a water counter": { slot: "trinkets", tier: 3, bonuses: { health: 3 }, effects: ["trailwise"], source: "shop", set: "Sandstrider" },
  "a caravan route tablet": { slot: "trinkets", tier: 4, bonuses: { speed: 1 }, effects: ["merchants_eye"], source: "contract", set: "Sandstrider" },

  // ---- Tide Merchant set (20 items) ----
  "a tide captain's saber": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["guarded_strike"], source: "contract", set: "Tide Merchant" },
  "a boarding pike": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["opening_reach"], source: "job", set: "Tide Merchant" },
  "a merchant prince's blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["feinting_edge"], source: "contract", set: "Tide Merchant" },
  "a harbor cutlass": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["riposte"], source: "monster", set: "Tide Merchant" },
  "a harbor shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["brace"], source: "job", set: "Tide Merchant" },
  "a captain's buckler": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["guarded_strike"], source: "job", set: "Tide Merchant" },
  "a navigator's hat": { slot: "helmet", tier: 2, bonuses: { accuracy: 1 }, effects: ["trailwise"], source: "shop", set: "Tide Merchant" },
  "a tide captain's helm": { slot: "helmet", tier: 3, bonuses: { def: 3 }, effects: ["merchants_eye"], source: "contract", set: "Tide Merchant" },
  "a merchant captain's coat": { armorWeight: "light", slot: "chest", tier: 4, bonuses: { def: 4 }, effects: ["merchants_eye"], source: "contract", set: "Tide Merchant" },
  "a harbor officer's jacket": { slot: "chest", tier: 3, bonuses: { def: 3 }, effects: ["trailwise"], source: "job", set: "Tide Merchant" },
  "navigator's gloves": { slot: "gloves", tier: 2, bonuses: { accuracy: 1 }, effects: ["merchants_eye"], source: "shop", set: "Tide Merchant" },
  "helmsman's gloves": { slot: "gloves", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["tactical_memory"], source: "job", set: "Tide Merchant" },
  "deckrunner boots": { slot: "boots", tier: 3, bonuses: { speed: 1 }, effects: ["surefooted"], source: "job", set: "Tide Merchant" },
  "tide boots": { slot: "boots", tier: 4, bonuses: { def: 2, speed: 1 }, effects: ["trailwise"], source: "contract", set: "Tide Merchant" },
  "a merchant prince's ring": { slot: "rings", tier: 4, bonuses: { def: 2, health: 2 }, effects: ["merchants_eye"], source: "contract", set: "Tide Merchant" },
  "a navigator's band": { slot: "rings", tier: 3, bonuses: { accuracy: 1 }, effects: ["trailwise"], source: "job", set: "Tide Merchant" },
  "a captain's compass": { slot: "necklace", tier: 3, bonuses: { accuracy: 1 }, effects: ["merchants_eye"], source: "monster", set: "Tide Merchant" },
  "a sea wind cloak": { slot: "cloak", tier: 3, bonuses: { def: 2, speed: 1 }, effects: ["ambush_sense"], source: "job", set: "Tide Merchant" },
  "tide charts": { slot: "trinkets", tier: 3, bonuses: { health: 3 }, effects: ["tactical_memory"], source: "shop", set: "Tide Merchant" },
  "a harbor ledger": { slot: "trinkets", tier: 4, bonuses: { health: 4 }, effects: ["merchants_eye"], source: "contract", set: "Tide Merchant" },

  // ---- Stormwatch set (20 items) ----
  "a stormwatch longsword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["guarded_strike"], source: "contract", set: "Stormwatch" },
  "a tempest spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["opening_reach"], source: "job", set: "Stormwatch" },
  "a cliffwarden axe": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["crushing_impact"], source: "contract", set: "Stormwatch" },
  "a storm cutlass": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["riposte"], source: "monster", set: "Stormwatch" },
  "a stormwall shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 4 }, effects: ["spell_ward"], source: "contract", set: "Stormwatch" },
  "a coastguard buckler": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["brace"], source: "job", set: "Stormwatch" },
  "a storm helm": { slot: "helmet", tier: 3, bonuses: { def: 3 }, effects: ["spell_ward"], source: "job", set: "Stormwatch" },
  "a watch captain's helm": { slot: "helmet", tier: 4, bonuses: { def: 2, accuracy: 1 }, effects: ["tactical_memory"], source: "contract", set: "Stormwatch" },
  "stormwatch armor": { slot: "chest", tier: 4, bonuses: { def: 4 }, effects: ["spell_ward"], source: "contract", set: "Stormwatch" },
  "coastwarden mail": { armorWeight: "heavy", slot: "chest", tier: 3, bonuses: { def: 3 }, effects: ["stalwart"], source: "job", set: "Stormwatch" },
  "tempest gauntlets": { slot: "gloves", tier: 3, bonuses: { atk: 3 }, effects: ["guarded_strike"], source: "job", set: "Stormwatch" },
  "tide guard gloves": { slot: "gloves", tier: 2, bonuses: { def: 2 }, effects: ["spell_ward"], source: "shop", set: "Stormwatch" },
  "cliffrunner greaves": { slot: "boots", tier: 3, bonuses: { def: 3 }, effects: ["surefooted"], source: "job", set: "Stormwatch", region: "norrvael" },
  "storm boots": { slot: "boots", tier: 4, bonuses: { def: 2, magic: 2 }, effects: ["spell_ward"], source: "contract", set: "Stormwatch" },
  "a stormwatch seal": { slot: "rings", tier: 3, bonuses: { def: 3 }, effects: ["spell_ward"], source: "contract", set: "Stormwatch" },
  "a coastal oath ring": { slot: "rings", tier: 2, bonuses: { def: 2 }, effects: ["stalwart"], source: "shop", set: "Stormwatch" },
  "a tempest torque": { slot: "necklace", tier: 3, bonuses: { def: 2, magic: 1 }, effects: ["spell_ward"], source: "job", set: "Stormwatch" },
  "a stormcloak": { slot: "cloak", tier: 4, bonuses: { def: 2, magic: 2 }, effects: ["spell_ward"], source: "contract", set: "Stormwatch" },
  "a lighthouse beacon charm": { slot: "trinkets", tier: 3, bonuses: { health: 3 }, effects: ["tactical_memory"], source: "monster", set: "Stormwatch" },
  "a stormglass compass": { slot: "trinkets", tier: 4, bonuses: { magic: 4 }, effects: ["spell_ward"], source: "monster", set: "Stormwatch" },

  // ---- White Watch set (20 items) ----
  "a white watch blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["riposte"], source: "contract", set: "White Watch" },
  "a noble duelist's saber": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["feinting_edge"], source: "contract", set: "White Watch" },
  "a silent pike": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["opening_reach"], source: "job", set: "White Watch" },
  "a white watch dagger": { weaponCategory: "dagger", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["deep_cut"], source: "monster", set: "White Watch" },
  "a white watch buckler": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["guarded_strike"], source: "job", set: "White Watch" },
  "a silver ward shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 4 }, effects: ["brace"], source: "contract", set: "White Watch" },
  "a white visor": { slot: "helmet", tier: 3, bonuses: { def: 3 }, effects: ["ambush_sense"], source: "job", set: "White Watch" },
  "a royal guard helm": { slot: "helmet", tier: 4, bonuses: { def: 4 }, effects: ["tactical_memory"], source: "contract", set: "White Watch" },
  "a white watch cuirass": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 4 }, effects: ["stalwart"], source: "contract", set: "White Watch" },
  "royal escort mail": { armorWeight: "heavy", slot: "chest", tier: 3, bonuses: { def: 3 }, effects: ["guarded_strike"], source: "job", set: "White Watch" },
  "duelist's gloves": { slot: "gloves", tier: 3, bonuses: { atk: 3 }, effects: ["riposte"], source: "contract", set: "White Watch" },
  "silent guard wraps": { slot: "gloves", tier: 2, bonuses: { atk: 2 }, effects: ["feinting_edge"], source: "shop", set: "White Watch" },
  "white march boots": { slot: "boots", tier: 3, bonuses: { def: 3 }, effects: ["surefooted"], source: "job", set: "White Watch" },
  "silent patrol boots": { slot: "boots", tier: 4, bonuses: { def: 2, speed: 1 }, effects: ["ambush_sense"], source: "contract", set: "White Watch" },
  "a white watch signet": { slot: "rings", tier: 3, bonuses: { atk: 3 }, effects: ["riposte"], source: "contract", set: "White Watch" },
  "a royal seal ring": { slot: "rings", tier: 4, bonuses: { atk: 2, health: 2 }, effects: ["tactical_memory"], source: "contract", set: "White Watch" },
  "a chain of vigilance": { slot: "necklace", tier: 3, bonuses: { def: 3 }, effects: ["ambush_sense"], source: "monster", set: "White Watch" },
  "a white mantle": { slot: "cloak", tier: 4, bonuses: { def: 2, agility: 1 }, effects: ["ambush_mastery"], source: "contract", set: "White Watch" },
  "a watch captain's badge": { slot: "trinkets", tier: 3, bonuses: { accuracy: 1 }, effects: ["tactical_memory"], source: "monster", set: "White Watch" },
  "a silver whistle": { slot: "trinkets", tier: 3, bonuses: { atk: 2, health: 1 }, effects: ["ambush_sense"], source: "monster", set: "White Watch" },

  // ---- Lizardfolk set (16 items; the earlier 6 monster-drop Lizardfolk
  // items predating this table were untagged back to ordinary loot rather
  // than left as excess duplicates, matching the Legion precedent) ----
  "a bone fang spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["opening_reach"], source: "monster", set: "Lizardfolk" },
  "a marsh cleaver": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["deep_cut"], source: "monster", set: "Lizardfolk" },
  "a spine club": { weaponCategory: "one_handed", damageType: "blunt", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["crushing_impact"], source: "monster", set: "Lizardfolk" },
  "a scale buckler": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["corrosionproof"], source: "monster", set: "Lizardfolk" },
  "a bone guard shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 4 }, effects: ["stalwart"], source: "monster", set: "Lizardfolk" },
  "a crest helm": { slot: "helmet", tier: 3, bonuses: { def: 3 }, effects: ["corrosionproof"], source: "monster", set: "Lizardfolk" },
  "a marsh scale harness": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 3, health: 1 }, effects: ["corrosionproof"], source: "monster", set: "Lizardfolk" },
  "clawguard gauntlets": { slot: "gloves", tier: 3, bonuses: { atk: 3 }, effects: ["deep_cut"], source: "monster", set: "Lizardfolk" },
  "marsh stalker boots": { slot: "boots", tier: 3, bonuses: { speed: 1 }, effects: ["surefooted"], source: "monster", set: "Lizardfolk" },
  "a bone totem ring": { slot: "rings", tier: 3, bonuses: { health: 2, magic: 1 }, effects: ["corrosionproof"], source: "monster", set: "Lizardfolk" },
  "a swamp hunter band": { slot: "rings", tier: 3, bonuses: { atk: 3 }, effects: ["deep_cut"], source: "monster", set: "Lizardfolk" },
  "a fang trophy necklace": { slot: "necklace", tier: 3, bonuses: { atk: 3 }, effects: ["executioner"], source: "monster", set: "Lizardfolk" },
  "a marshhide cloak": { slot: "cloak", tier: 3, bonuses: { def: 2, agility: 1 }, effects: ["ambush_sense"], source: "monster", set: "Lizardfolk" },
  "a preserved venom sac": { slot: "trinkets", tier: 4, bonuses: { magic: 4 }, effects: ["elemental_focus"], source: "monster", set: "Lizardfolk" },
  "a carved totem charm": { slot: "trinkets", tier: 3, bonuses: { health: 3 }, effects: ["corrosionproof"], source: "monster", set: "Lizardfolk" },
  "an ancient marsh idol": { slot: "trinkets", tier: 4, bonuses: { health: 2, magic: 2 }, effects: ["regrowth"], source: "monster", set: "Lizardfolk" },

  // ---- Drake Hunter set (16 items; the earlier 7 monster-drop Drake
  // Hunter items predating this table were untagged back to ordinary loot,
  // same reasoning as Lizardfolk above) ----
  "a drakebone greatsword": { weaponCategory: "two_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["executioner"], source: "monster", set: "Drake Hunter" },
  "a drakefang spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["opening_reach"], source: "monster", set: "Drake Hunter" },
  "a scale cleaver": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["armor_crack"], source: "monster", set: "Drake Hunter" },
  "a drake scale shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 4 }, effects: ["heatproof"], source: "monster", set: "Drake Hunter" },
  "a drakehide buckler": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["stalwart"], source: "monster", set: "Drake Hunter" },
  "a drake skull helm": { slot: "helmet", tier: 4, bonuses: { def: 4 }, effects: ["heatproof"], source: "monster", set: "Drake Hunter" },
  "a drake scale cuirass": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 4 }, effects: ["heatproof"], source: "monster", set: "Drake Hunter" },
  "talon gauntlets": { slot: "gloves", tier: 3, bonuses: { atk: 3 }, effects: ["crushing_impact"], source: "monster", set: "Drake Hunter" },
  "drakehide boots": { slot: "boots", tier: 3, bonuses: { def: 3 }, effects: ["surefooted"], source: "monster", set: "Drake Hunter" },
  "a scale band": { slot: "rings", tier: 3, bonuses: { def: 3 }, effects: ["heatproof"], source: "monster", set: "Drake Hunter" },
  "a hunter's trophy ring": { slot: "rings", tier: 3, bonuses: { atk: 3 }, effects: ["executioner"], source: "monster", set: "Drake Hunter" },
  "a drake tooth necklace": { slot: "necklace", tier: 3, bonuses: { atk: 3 }, effects: ["executioner"], source: "monster", set: "Drake Hunter" },
  "a drakehide mantle": { slot: "cloak", tier: 4, bonuses: { def: 3, atk: 1 }, effects: ["heatproof"], source: "monster", set: "Drake Hunter" },
  "a polished drake fang": { slot: "trinkets", tier: 4, bonuses: { atk: 4 }, effects: ["armor_crack"], source: "monster", set: "Drake Hunter" },
  "a drake eye lens": { slot: "trinkets", tier: 4, bonuses: { atk: 2, accuracy: 1 }, effects: ["ambush_sense"], source: "monster", set: "Drake Hunter" },
  "a hardened heart scale": { slot: "trinkets", tier: 4, bonuses: { def: 2, health: 2 }, effects: ["heatproof"], source: "monster", set: "Drake Hunter" },

  // ---- Queen Carapace set (16 items) ----
  "a serrated carapace blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["deep_cut"], source: "monster", set: "Queen Carapace" },
  "a queen spine lance": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["opening_reach"], source: "monster", set: "Queen Carapace" },
  "a chitin crusher": { weaponCategory: "two_handed", damageType: "blunt", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["crushing_impact"], source: "monster", set: "Queen Carapace" },
  "a layered carapace shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 4 }, effects: ["corrosionproof"], source: "monster", set: "Queen Carapace" },
  "a hive guard buckler": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["brace"], source: "monster", set: "Queen Carapace" },
  "a queen carapace helm": { slot: "helmet", tier: 4, bonuses: { def: 4 }, effects: ["corrosionproof"], source: "monster", set: "Queen Carapace" },
  "layered carapace armor": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 4 }, effects: ["corrosionproof"], source: "monster", set: "Queen Carapace" },
  "chitin claw gloves": { slot: "gloves", tier: 3, bonuses: { atk: 3 }, effects: ["deep_cut"], source: "monster", set: "Queen Carapace" },
  "hive walker boots": { slot: "boots", tier: 3, bonuses: { def: 3 }, effects: ["surefooted"], source: "monster", set: "Queen Carapace" },
  "a resin band": { slot: "rings", tier: 3, bonuses: { def: 3 }, effects: ["corrosionproof"], source: "monster", set: "Queen Carapace" },
  "a hive queen ring": { slot: "rings", tier: 3, bonuses: { def: 2, health: 1 }, effects: ["stalwart"], source: "monster", set: "Queen Carapace" },
  "a queen mandible pendant": { slot: "necklace", tier: 3, bonuses: { def: 3 }, effects: ["corrosionproof"], source: "monster", set: "Queen Carapace" },
  "a carapace mantle": { slot: "cloak", tier: 3, bonuses: { def: 3 }, effects: ["stalwart"], source: "monster", set: "Queen Carapace" },
  "a royal resin core": { slot: "trinkets", tier: 4, bonuses: { def: 4 }, effects: ["corrosionproof"], source: "monster", set: "Queen Carapace" },
  "a hardened egg fragment": { slot: "trinkets", tier: 4, bonuses: { def: 2, health: 2 }, effects: ["regrowth"], source: "monster", set: "Queen Carapace" },
  "a luminous carapace shard": { slot: "trinkets", tier: 4, bonuses: { magic: 2, def: 2 }, effects: ["spell_ward"], source: "monster", set: "Queen Carapace" },

  // ---- Elder Bark set (16 items) ----
  "an elder bark staff": { weaponCategory: "staff", damageType: "blunt", slot: "mainhand", tier: 4, bonuses: { magic: 4 }, effects: ["regrowth"], source: "job", set: "Elder Bark" },
  "a living branch spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 2, magic: 1 }, effects: ["opening_reach"], source: "job", set: "Elder Bark" },
  "a grovekeeper bow": { weaponCategory: "bow", damageType: "piercing", slot: "mainhand", tier: 4, bonuses: { atk: 3, accuracy: 1 }, effects: ["patient_aim"], source: "job", set: "Elder Bark" },
  "a living bark shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 3, health: 1 }, effects: ["regrowth"], source: "monster", set: "Elder Bark" },
  "a rootwoven guard": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["regrowth"], source: "monster", set: "Elder Bark" },
  "an elder crown": { slot: "helmet", tier: 4, bonuses: { magic: 4 }, effects: ["regrowth"], source: "monster", set: "Elder Bark" },
  "living bark plate": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 3, health: 1 }, effects: ["regrowth"], source: "monster", set: "Elder Bark" },
  "rootwoven gloves": { slot: "gloves", tier: 3, bonuses: { def: 2, health: 1 }, effects: ["regrowth"], source: "monster", set: "Elder Bark", region: "vaeloris" },
  "ancient root boots": { slot: "boots", tier: 3, bonuses: { speed: 1 }, effects: ["trailwise"], source: "job", set: "Elder Bark" },
  "a living seed ring": { slot: "rings", tier: 3, bonuses: { health: 2, magic: 1 }, effects: ["regrowth"], source: "monster", set: "Elder Bark" },
  "an elderwood band": { slot: "rings", tier: 3, bonuses: { health: 3 }, effects: ["trailwise"], source: "job", set: "Elder Bark" },
  "a warden vine pendant": { slot: "necklace", tier: 3, bonuses: { health: 2, def: 1 }, effects: ["regrowth"], source: "monster", set: "Elder Bark" },
  "an elder canopy cloak": { slot: "cloak", tier: 4, bonuses: { agility: 1, magic: 1 }, effects: ["ambush_sense"], source: "job", set: "Elder Bark" },
  "an ancient seed": { slot: "trinkets", tier: 4, bonuses: { health: 2, def: 2 }, effects: ["regrowth"], source: "monster", set: "Elder Bark" },
  "a heartwood core": { slot: "trinkets", tier: 4, bonuses: { health: 4 }, effects: ["regrowth"], source: "monster", set: "Elder Bark" },
  "a living sap crystal": { slot: "trinkets", tier: 4, bonuses: { magic: 2, health: 2 }, effects: ["regrowth"], source: "monster", set: "Elder Bark" },

  // ---- Bonecaller set (12 items) ----
  "a bonecaller's scythe": { weaponCategory: "polearm", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["deep_cut"], source: "monster", set: "Bonecaller" },
  "an ossuary spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["opening_reach"], source: "monster", set: "Bonecaller" },
  "a ribcage bulwark": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 4 }, effects: ["stalwart"], source: "monster", set: "Bonecaller" },
  "a skull crown": { slot: "helmet", tier: 4, bonuses: { magic: 4 }, effects: ["unsettling"], source: "monster", set: "Bonecaller" },
  "ossified plate": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 3, health: 1 }, effects: ["corrosionproof"], source: "monster", set: "Bonecaller" },
  "marrow grips": { slot: "gloves", tier: 3, bonuses: { atk: 3 }, effects: ["deep_cut"], source: "monster", set: "Bonecaller" },
  "gravewalk boots": { slot: "boots", tier: 3, bonuses: { def: 3 }, effects: ["surefooted"], source: "monster", set: "Bonecaller" },
  "a fingerbone ring": { slot: "rings", tier: 4, bonuses: { magic: 4 }, effects: ["unsettling"], source: "monster", set: "Bonecaller" },
  "a spine totem": { slot: "necklace", tier: 4, bonuses: { atk: 2, magic: 2 }, effects: ["elemental_focus"], source: "monster", set: "Bonecaller" },
  "a bonewoven shroud": { slot: "cloak", tier: 4, bonuses: { def: 2, magic: 2 }, effects: ["spell_ward"], source: "monster", set: "Bonecaller" },
  "a polished skull fragment": { slot: "trinkets", tier: 4, bonuses: { magic: 4 }, effects: ["unsettling"], source: "monster", set: "Bonecaller" },
  "a preserved marrow core": { slot: "trinkets", tier: 4, bonuses: { health: 2, magic: 2 }, effects: ["regrowth"], source: "monster", set: "Bonecaller" },

  // ---- Leviathan set (12 items) ----
  "a leviathan harpoon": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["opening_reach"], source: "monster", set: "Leviathan" },
  "a tidebreaker blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["riposte"], source: "monster", set: "Leviathan" },
  "a leviathan scale shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 4 }, effects: ["spell_ward"], source: "monster", set: "Leviathan" },
  "a deepwater helm": { slot: "helmet", tier: 4, bonuses: { def: 4 }, effects: ["coldproof"], source: "monster", set: "Leviathan" },
  "abyssal scale mail": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 4 }, effects: ["coldproof"], source: "monster", set: "Leviathan" },
  "tidegrip gauntlets": { slot: "gloves", tier: 3, bonuses: { atk: 3 }, effects: ["guarded_strike"], source: "monster", set: "Leviathan" },
  "abysswalker boots": { slot: "boots", tier: 3, bonuses: { def: 3 }, effects: ["surefooted"], source: "monster", set: "Leviathan" },
  "an ocean king's ring": { slot: "rings", tier: 4, bonuses: { magic: 4 }, effects: ["spell_ward"], source: "monster", set: "Leviathan" },
  "a leviathan tooth torque": { slot: "necklace", tier: 4, bonuses: { atk: 2, def: 2 }, effects: ["coldproof"], source: "monster", set: "Leviathan" },
  "a deep tide mantle": { slot: "cloak", tier: 4, bonuses: { def: 2, magic: 2 }, effects: ["spell_ward"], source: "monster", set: "Leviathan" },
  "an abyssal pearl": { slot: "trinkets", tier: 4, bonuses: { magic: 4 }, effects: ["surging_conduit"], source: "monster", set: "Leviathan" },
  "a leviathan heartstone": { slot: "trinkets", tier: 4, bonuses: { health: 2, def: 2 }, effects: ["regrowth"], source: "monster", set: "Leviathan" },

  // ---- First Kingdom set (12 items) ----
  "a king's longsword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["tactical_memory"], source: "monster", set: "First Kingdom" },
  "a royal war spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["opening_reach"], source: "monster", set: "First Kingdom" },
  "a king's guard shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 4 }, effects: ["brace"], source: "monster", set: "First Kingdom" },
  "a crown guard helm": { slot: "helmet", tier: 4, bonuses: { def: 4 }, effects: ["tactical_memory"], source: "monster", set: "First Kingdom" },
  "royal legion plate": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 4 }, effects: ["stalwart"], source: "monster", set: "First Kingdom" },
  "royal duelist gloves": { slot: "gloves", tier: 3, bonuses: { atk: 3 }, effects: ["feinting_edge"], source: "monster", set: "First Kingdom" },
  "king's march greaves": { slot: "boots", tier: 3, bonuses: { def: 3 }, effects: ["trailwise"], source: "monster", set: "First Kingdom" },
  "a signet of the first crown": { slot: "rings", tier: 4, bonuses: { health: 4 }, effects: ["tactical_memory"], source: "monster", set: "First Kingdom" },
  "a chain of sovereignty": { slot: "necklace", tier: 4, bonuses: { def: 4 }, effects: ["tactical_memory"], source: "monster", set: "First Kingdom" },
  "an imperial mantle": { slot: "cloak", tier: 4, bonuses: { def: 2, agility: 1 }, effects: ["ambush_sense"], source: "monster", set: "First Kingdom" },
  "a royal standard fragment": { slot: "trinkets", tier: 4, bonuses: { magic: 4 }, effects: ["tactical_memory"], source: "monster", set: "First Kingdom" },
  "an ancient imperial seal": { slot: "trinkets", tier: 4, bonuses: { atk: 2, health: 2 }, effects: ["merchants_eye"], source: "monster", set: "First Kingdom" },

  // ---- Pre-Kabal set (12 items) ----
  "a riverbranch staff": { weaponCategory: "staff", damageType: "blunt", slot: "mainhand", tier: 4, bonuses: { magic: 4 }, effects: ["elemental_focus"], source: "monster", set: "Pre-Kabal" },
  "a primordial focus blade": { weaponCategory: "wand_focus", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { magic: 4 }, effects: ["conduit_ease"], source: "monster", set: "Pre-Kabal" },
  "an eightfold warding disc": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 2, magic: 2 }, effects: ["spell_ward"], source: "monster", set: "Pre-Kabal" },
  "a river sage circlet": { slot: "helmet", tier: 4, bonuses: { magic: 4 }, effects: ["conduit_ease"], source: "monster", set: "Pre-Kabal" },
  "ancient conduit robes": { armorWeight: "light", slot: "chest", tier: 4, bonuses: { magic: 4 }, effects: ["elemental_focus"], source: "monster", set: "Pre-Kabal" },
  "river thread gloves": { slot: "gloves", tier: 4, bonuses: { magic: 4 }, effects: ["conduit_ease"], source: "monster", set: "Pre-Kabal" },
  "pilgrim sandals": { slot: "boots", tier: 3, bonuses: { magic: 3 }, effects: ["trailwise"], source: "monster", set: "Pre-Kabal" },
  "an ancient river band": { slot: "rings", tier: 4, bonuses: { magic: 4 }, effects: ["elemental_focus"], source: "monster", set: "Pre-Kabal" },
  "a conduit stone necklace": { slot: "necklace", tier: 4, bonuses: { magic: 4 }, effects: ["surging_conduit"], source: "monster", set: "Pre-Kabal" },
  "a river sage mantle": { slot: "cloak", tier: 4, bonuses: { magic: 4 }, effects: ["spell_ward"], source: "monster", set: "Pre-Kabal" },
  "a cracked river focus": { slot: "trinkets", tier: 4, bonuses: { magic: 4 }, effects: ["surging_conduit"], source: "monster", set: "Pre-Kabal" },
  "an ancient conduit crystal": { slot: "trinkets", tier: 4, bonuses: { magic: 2, health: 2 }, effects: ["regrowth"], source: "monster", set: "Pre-Kabal" },

  // ---- Fragmenta set (12 items) ----
  "a fragmenta blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { magic: 4 }, effects: ["surging_conduit"], source: "monster", set: "Fragmenta" },
  "a fragmenta lance": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["opening_reach"], source: "monster", set: "Fragmenta" },
  "a fragmenta ward": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 2, magic: 2 }, effects: ["spell_ward"], source: "monster", set: "Fragmenta" },
  "a fragmenta crown": { slot: "helmet", tier: 4, bonuses: { magic: 4 }, effects: ["conduit_ease"], source: "monster", set: "Fragmenta" },
  "a fragmenta carapace": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 4 }, effects: ["spell_ward"], source: "monster", set: "Fragmenta" },
  "fragmenta grips": { slot: "gloves", tier: 4, bonuses: { atk: 2, magic: 2 }, effects: ["elemental_focus"], source: "monster", set: "Fragmenta" },
  "fragmenta greaves": { slot: "boots", tier: 4, bonuses: { def: 2, magic: 2 }, effects: ["surefooted"], source: "monster", set: "Fragmenta" },
  "a fragmenta band": { slot: "rings", tier: 4, bonuses: { magic: 4 }, effects: ["elemental_focus"], source: "monster", set: "Fragmenta" },
  "a fragmenta heart": { slot: "necklace", tier: 4, bonuses: { magic: 4 }, effects: ["surging_conduit"], source: "monster", set: "Fragmenta" },
  "a fragmenta shroud": { slot: "cloak", tier: 4, bonuses: { magic: 2, def: 2 }, effects: ["spell_ward"], source: "monster", set: "Fragmenta" },
  "a fragmenta majoris shard": { slot: "trinkets", tier: 4, bonuses: { magic: 4 }, effects: ["surging_conduit"], source: "monster", set: "Fragmenta" },
  "a fragmenta minoris fragment": { slot: "trinkets", tier: 4, bonuses: { magic: 4 }, effects: ["tactical_memory"], source: "monster", set: "Fragmenta" },

  // ---- Generic regional items (no set) ----
  // Main Hand
  "a village blacksmith's sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 1, bonuses: { atk: 1 }, source: "shop" },
  "a hunter's skinning knife": { weaponCategory: "dagger", damageType: "piercing", slot: "mainhand", tier: 1, bonuses: { atk: 1 }, source: "shop" },
  "a river ferryman's polearm": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 1, bonuses: { atk: 1 }, effects: ["opening_reach"], source: "monster" },
  "an orchard billhook": { weaponCategory: "polearm", damageType: "slashing", slot: "mainhand", tier: 1, bonuses: { atk: 1 }, source: "shop" },
  "a woodsman's hatchet": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 1, bonuses: { atk: 1 }, source: "shop" },
  "a marsh reed spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["opening_reach"], source: "monster" },
  "a caravan guard saber": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["guarded_strike"], source: "job" },
  "an iron-banded mace": { weaponCategory: "one_handed", damageType: "blunt", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["crushing_impact"], source: "shop" },
  "a falconer's hunting spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["patient_aim"], source: "job" },
  "a border militia sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["riposte"], source: "monster" },
  "a cliff watch axe": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["armor_crack"], source: "monster" },
  "a noble duelist's rapier": { weaponCategory: "one_handed", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["feinting_edge"], source: "job" },
  "a river warden pike": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["opening_reach"], source: "contract" },
  "a veteran huntsman's bow": { weaponCategory: "bow", damageType: "piercing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["patient_aim"], source: "contract" },
  "a high magistrate's ceremonial blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["tactical_memory"], source: "job" },

  // Off Hand
  "an oak buckler": { weaponCategory: "shield", slot: "offhand", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "a leather round shield": { weaponCategory: "shield", slot: "offhand", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "a reed-woven shield": { weaponCategory: "shield", slot: "offhand", tier: 1, bonuses: { def: 1 }, source: "monster" },
  "an iron-rim buckler": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 2 }, effects: ["guarded_strike"], source: "shop" },
  "a caravan escort's shield": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 2 }, effects: ["brace"], source: "job" },
  "a river patrol shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["brace"], source: "contract" },
  "a hardened kite shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["stalwart"], source: "monster" },
  "a veteran's tower shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 4 }, effects: ["brace"], source: "contract" },

  // Helmets
  "a boiled leather cap": { slot: "helmet", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "a plain hunter's hood": { slot: "helmet", tier: 1, bonuses: { accuracy: 1 }, source: "shop" },
  "a fur-lined helm": { slot: "helmet", tier: 2, bonuses: { def: 2 }, effects: ["coldproof"], source: "shop" },
  "a chain coif": { slot: "helmet", tier: 2, bonuses: { def: 2 }, effects: ["stalwart"], source: "monster" },
  "a border watch helm": { slot: "helmet", tier: 3, bonuses: { def: 3 }, effects: ["ambush_sense"], source: "monster" },
  "a noble riding helm": { slot: "helmet", tier: 3, bonuses: { def: 2, speed: 1 }, effects: ["trailwise"], source: "job" },
  "a silvered tournament helm": { slot: "helmet", tier: 4, bonuses: { def: 4 }, effects: ["riposte"], source: "contract" },

  // Chest
  "a quilted gambeson": { armorWeight: "light", slot: "chest", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "a hunter's leather coat": { armorWeight: "light", slot: "chest", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "a traveler's layered vest": { armorWeight: "light", slot: "chest", tier: 2, bonuses: { def: 2 }, effects: ["trailwise"], source: "shop" },
  "a riveted mail shirt": { armorWeight: "heavy", slot: "chest", tier: 2, bonuses: { def: 2 }, effects: ["stalwart"], source: "monster" },
  "a caravan captain's vest": { armorWeight: "light", slot: "chest", tier: 3, bonuses: { def: 2, speed: 1 }, effects: ["merchants_eye"], source: "job" },
  "reinforced brigandine": { slot: "chest", tier: 3, bonuses: { def: 3 }, effects: ["brace"], source: "monster" },
  "a noble breastplate": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 4 }, effects: ["guarded_strike"], source: "contract" },

  // Gloves
  "workman's gloves": { slot: "gloves", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "archer's finger wraps": { slot: "gloves", tier: 1, bonuses: { atk: 1 }, source: "shop" },
  "falconer's gloves": { slot: "gloves", tier: 2, bonuses: { atk: 2 }, effects: ["patient_aim"], source: "job" },
  "reinforced leather gloves": { slot: "gloves", tier: 2, bonuses: { def: 2 }, effects: ["guarded_strike"], source: "shop" },
  "veteran's gauntlets": { slot: "gloves", tier: 3, bonuses: { atk: 3 }, effects: ["riposte"], source: "monster" },
  "mason's stone gloves": { slot: "gloves", tier: 3, bonuses: { def: 3 }, effects: ["crushing_impact"], source: "job" },
  "duel master's gloves": { slot: "gloves", tier: 4, bonuses: { atk: 4 }, effects: ["feinting_edge"], source: "job", region: "sanguivorum" },

  // Boots
  "farmer's boots": { slot: "boots", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "traveler's sandals": { slot: "boots", tier: 1, bonuses: { speed: 1 }, source: "shop" },
  "riding boots": { slot: "boots", tier: 2, bonuses: { speed: 1 }, effects: ["trailwise"], source: "shop" },
  "reinforced march boots": { slot: "boots", tier: 2, bonuses: { def: 2 }, effects: ["surefooted"], source: "monster" },
  "ranger's trail boots": { slot: "boots", tier: 3, bonuses: { accuracy: 1 }, effects: ["trailwise"], source: "contract" },
  "cliff climber's boots": { slot: "boots", tier: 3, bonuses: { def: 2, speed: 1 }, effects: ["surefooted"], source: "monster" },
  "expedition boots": { slot: "boots", tier: 4, bonuses: { def: 2, speed: 1 }, effects: ["trailwise"], source: "contract" },

  // Rings
  "a brass family ring": { slot: "rings", tier: 1, bonuses: { health: 1 }, source: "shop" },
  "an iron promise band": { slot: "rings", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "a merchant's ledger ring": { slot: "rings", tier: 2, bonuses: { health: 2 }, effects: ["merchants_eye"], source: "job" },
  "an archer's silver band": { slot: "rings", tier: 2, bonuses: { atk: 2 }, effects: ["patient_aim"], source: "monster" },
  "a noble signet ring": { slot: "rings", tier: 3, bonuses: { def: 2, health: 1 }, effects: ["tactical_memory"], source: "job" },
  "a veteran's campaign ring": { slot: "rings", tier: 3, bonuses: { atk: 3 }, effects: ["executioner"], source: "contract" },
  "a magistrate's seal ring": { slot: "rings", tier: 4, bonuses: { def: 2, health: 2 }, effects: ["tactical_memory"], source: "contract" },

  // Necklaces
  "bone prayer beads": { slot: "necklace", tier: 1, bonuses: { magic: 1 }, source: "shop" },
  "a hunter's tooth necklace": { slot: "necklace", tier: 1, bonuses: { atk: 1 }, source: "monster" },
  "a traveler's compass pendant": { slot: "necklace", tier: 2, bonuses: { accuracy: 1 }, effects: ["trailwise"], source: "shop" },
  "a river stone charm": { slot: "necklace", tier: 2, bonuses: { magic: 2 }, effects: ["elemental_focus"], source: "monster" },
  "a veteran's honor medal": { slot: "necklace", tier: 3, bonuses: { atk: 3 }, effects: ["executioner"], source: "contract" },
  "a noble house chain": { slot: "necklace", tier: 3, bonuses: { def: 3 }, effects: ["tactical_memory"], source: "job" },
  "a royal audience medallion": { slot: "necklace", tier: 4, bonuses: { def: 2, health: 2 }, effects: ["merchants_eye"], source: "contract" },

  // Cloaks
  "a wool traveler's cloak": { slot: "cloak", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "a hunter's hide cloak": { slot: "cloak", tier: 1, bonuses: { def: 1 }, source: "monster" },
  "a rainproof oilskin cloak": { slot: "cloak", tier: 2, bonuses: { def: 2 }, effects: ["trailwise"], source: "shop" },
  "a scout's weather cloak": { slot: "cloak", tier: 2, bonuses: { accuracy: 1 }, effects: ["ambush_sense"], source: "monster" },
  "a long road mantle": { slot: "cloak", tier: 3, bonuses: { def: 2, speed: 1 }, effects: ["trailwise"], source: "contract" },
  "a fur-lined expedition cloak": { slot: "cloak", tier: 3, bonuses: { def: 3 }, effects: ["coldproof"], source: "monster" },
  "an embroidered noble cloak": { slot: "cloak", tier: 4, bonuses: { def: 2, agility: 1 }, effects: ["tactical_memory"], source: "job" },

  // Trinkets
  "a lucky copper coin": { slot: "trinkets", tier: 1, bonuses: { health: 1 }, source: "shop" },
  "a rabbit's foot charm": { slot: "trinkets", tier: 1, bonuses: { health: 1 }, source: "monster" },
  "a worn prayer token": { slot: "trinkets", tier: 1, bonuses: { magic: 1 }, source: "shop" },
  "a carved antler charm": { slot: "trinkets", tier: 1, bonuses: { atk: 1 }, source: "monster" },
  "a merchant's wax seal": { slot: "trinkets", tier: 2, bonuses: { health: 2 }, effects: ["merchants_eye"], source: "job" },
  "a hunter's trophy fang": { slot: "trinkets", tier: 2, bonuses: { atk: 2 }, effects: ["executioner"], source: "monster" },
  "a stone mason's measuring line": { slot: "trinkets", tier: 2, bonuses: { def: 2 }, effects: ["brace"], source: "shop" },
  "a roadwarden's map scroll": { slot: "trinkets", tier: 3, bonuses: { magic: 3 }, effects: ["trailwise"], source: "contract" },
  "a captain's signal whistle": { slot: "trinkets", tier: 3, bonuses: { atk: 3 }, effects: ["tactical_memory"], source: "job" },
  "a silver compass": { slot: "trinkets", tier: 3, bonuses: { def: 2, accuracy: 1 }, effects: ["trailwise"], source: "shop" },
  "a blessed hearth icon": { slot: "trinkets", tier: 4, bonuses: { health: 2, magic: 2 }, effects: ["regrowth"], source: "contract" },
  "a master smith's hammer charm": { slot: "trinkets", tier: 4, bonuses: { atk: 2, def: 2 }, effects: ["crushing_impact"], source: "job" },

  // ---- Generic regional items, second batch (no set) ----
  // Main Hand
  "a tanner's skinning blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 1, bonuses: { atk: 1 }, source: "shop" },
  "a cooper's mallet": { weaponCategory: "one_handed", damageType: "blunt", slot: "mainhand", tier: 1, bonuses: { atk: 1 }, source: "shop" },
  "a forester's hatchet": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 1, bonuses: { atk: 1 }, source: "shop" },
  "a fisherman's gaff": { weaponCategory: "one_handed", damageType: "piercing", slot: "mainhand", tier: 1, bonuses: { atk: 1 }, source: "monster" },
  "a boar hunter's spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["opening_reach"], source: "monster" },
  "a militia sergeant's sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["guarded_strike"], source: "job" },
  "a stone quarry pick": { weaponCategory: "one_handed", damageType: "piercing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["armor_crack"], source: "shop" },
  "a falcon knight's saber": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["riposte"], source: "contract" },
  "a highland claymore": { weaponCategory: "two_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["crushing_impact"], source: "monster" },
  "a noble huntsman's longbow": { weaponCategory: "bow", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 2, accuracy: 1 }, effects: ["patient_aim"], source: "job" },
  "an ironwood war club": { weaponCategory: "one_handed", damageType: "blunt", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["crushing_impact"], source: "monster" },
  "a magistrate's execution sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["executioner"], source: "contract" },
  "a veteran pathfinder's spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 4, bonuses: { atk: 2, accuracy: 1 }, effects: ["opening_reach"], source: "contract" },
  "a silver court rapier": { weaponCategory: "one_handed", damageType: "piercing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["feinting_edge"], source: "job" },

  // Off Hand
  "a willow round shield": { weaponCategory: "shield", slot: "offhand", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "a dockworker's buckler": { weaponCategory: "shield", slot: "offhand", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "a reinforced hide shield": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 2 }, effects: ["guarded_strike"], source: "monster" },
  "an ironbound targe": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 2 }, effects: ["brace"], source: "shop" },
  "a watchtower shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["stalwart"], source: "monster" },
  "a merchant guard tower shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["brace"], source: "contract" },
  "an oak fortress shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 4 }, effects: ["stalwart"], source: "contract" },
  "a silver parade shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 4 }, effects: ["tactical_memory"], source: "job" },

  // Helmets
  "a felt travel hat": { slot: "helmet", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "an iron skullcap": { slot: "helmet", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "a woodsman's hood": { slot: "helmet", tier: 2, bonuses: { agility: 1 }, effects: ["trailwise"], source: "monster" },
  "a huntsman's helm": { slot: "helmet", tier: 2, bonuses: { def: 2 }, effects: ["ambush_sense"], source: "job" },
  "a frontier helm": { slot: "helmet", tier: 3, bonuses: { def: 3 }, effects: ["stalwart"], source: "monster" },
  "a tournament helm": { slot: "helmet", tier: 3, bonuses: { def: 3 }, effects: ["riposte"], source: "contract" },
  "a noble officer's helm": { slot: "helmet", tier: 4, bonuses: { def: 4 }, effects: ["tactical_memory"], source: "job" },

  // Chest
  "a thick wool doublet": { slot: "chest", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "a rancher's leather vest": { armorWeight: "light", slot: "chest", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "a mail-reinforced jacket": { armorWeight: "heavy", slot: "chest", tier: 2, bonuses: { def: 2 }, effects: ["guarded_strike"], source: "shop" },
  "a frontier coat": { armorWeight: "light", slot: "chest", tier: 2, bonuses: { def: 2 }, effects: ["trailwise"], source: "monster" },
  "veteran brigandine": { slot: "chest", tier: 3, bonuses: { def: 3 }, effects: ["brace"], source: "monster" },
  "a heavy scout harness": { armorWeight: "heavy", slot: "chest", tier: 3, bonuses: { def: 2, accuracy: 1 }, effects: ["trailwise"], source: "contract" },
  "a knight-captain's breastplate": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 4 }, effects: ["stalwart"], source: "contract" },

  // Gloves
  "stablehand's gloves": { slot: "gloves", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "leather archer's mitts": { slot: "gloves", tier: 1, bonuses: { atk: 1 }, source: "shop" },
  "butcher's gloves": { slot: "gloves", tier: 2, bonuses: { atk: 2 }, effects: ["deep_cut"], source: "monster" },
  "cartwright's gloves": { slot: "gloves", tier: 2, bonuses: { def: 2 }, effects: ["brace"], source: "shop" },
  "veteran archer's gloves": { slot: "gloves", tier: 3, bonuses: { atk: 3 }, effects: ["patient_aim"], source: "contract" },
  "iron rivet gauntlets": { slot: "gloves", tier: 3, bonuses: { def: 3 }, effects: ["stalwart"], source: "monster" },
  "champion's duel gloves": { slot: "gloves", tier: 4, bonuses: { atk: 4 }, effects: ["riposte"], source: "job" },

  // Boots
  "cobbled work boots": { slot: "boots", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "marsh sandals": { slot: "boots", tier: 1, bonuses: { speed: 1 }, source: "monster" },
  "courier's riding boots": { slot: "boots", tier: 2, bonuses: { speed: 1 }, effects: ["trailwise"], source: "job" },
  "hunter's trail boots": { slot: "boots", tier: 2, bonuses: { def: 2 }, effects: ["surefooted"], source: "monster" },
  "cliff walker boots": { slot: "boots", tier: 3, bonuses: { speed: 1 }, effects: ["trailwise"], source: "contract" },
  "iron trail greaves": { slot: "boots", tier: 3, bonuses: { def: 3 }, effects: ["surefooted"], source: "monster" },
  "expedition greaves": { slot: "boots", tier: 4, bonuses: { def: 2, speed: 1 }, effects: ["trailwise"], source: "contract" },

  // Rings
  "a copper wedding band": { slot: "rings", tier: 1, bonuses: { health: 1 }, source: "shop" },
  "a blacksmith's ring": { slot: "rings", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "a guild craftsman's ring": { slot: "rings", tier: 2, bonuses: { health: 2 }, effects: ["merchants_eye"], source: "job" },
  "a silver archer's band": { slot: "rings", tier: 2, bonuses: { atk: 2 }, effects: ["patient_aim"], source: "monster" },
  "a watch captain's ring": { slot: "rings", tier: 3, bonuses: { def: 2, accuracy: 1 }, effects: ["tactical_memory"], source: "contract" },
  "a veteran soldier's ring": { slot: "rings", tier: 3, bonuses: { atk: 3 }, effects: ["executioner"], source: "monster" },
  "a chancellor's signet": { slot: "rings", tier: 4, bonuses: { def: 2, health: 2 }, effects: ["tactical_memory"], source: "job" },

  // Necklaces
  "a woodcarved prayer charm": { slot: "necklace", tier: 1, bonuses: { magic: 1 }, source: "shop" },
  "a bear tooth necklace": { slot: "necklace", tier: 1, bonuses: { atk: 1 }, source: "monster" },
  "a pilgrim's medallion": { slot: "necklace", tier: 2, bonuses: { magic: 2 }, effects: ["elemental_focus"], source: "shop" },
  "a bronze compass pendant": { slot: "necklace", tier: 2, bonuses: { accuracy: 1 }, effects: ["trailwise"], source: "job" },
  "a frontier marshal's medal": { slot: "necklace", tier: 3, bonuses: { atk: 3 }, effects: ["executioner"], source: "contract" },
  "a family crest chain": { slot: "necklace", tier: 3, bonuses: { def: 3 }, effects: ["tactical_memory"], source: "job" },
  "a king's audience seal": { slot: "necklace", tier: 4, bonuses: { def: 2, health: 2 }, effects: ["merchants_eye"], source: "contract" },

  // Cloaks
  "a linen traveler's cloak": { slot: "cloak", tier: 1, bonuses: { def: 1 }, source: "shop" },
  "a fur hunter's cape": { slot: "cloak", tier: 1, bonuses: { def: 1 }, source: "monster" },
  "a stormproof mantle": { slot: "cloak", tier: 2, bonuses: { def: 2 }, effects: ["coldproof"], source: "shop" },
  "a ranger's cloak": { slot: "cloak", tier: 2, bonuses: { accuracy: 1 }, effects: ["ambush_sense"], source: "contract" },
  "a frontier command cloak": { slot: "cloak", tier: 3, bonuses: { def: 2, agility: 1 }, effects: ["trailwise"], source: "monster" },
  "a great bear cloak": { slot: "cloak", tier: 3, bonuses: { def: 3 }, effects: ["stalwart"], source: "monster" },
  "an embroidered magistrate's mantle": { slot: "cloak", tier: 4, bonuses: { def: 2, agility: 1 }, effects: ["tactical_memory"], source: "job" },

  // Trinkets
  "a brass pocket compass": { slot: "trinkets", tier: 1, bonuses: { accuracy: 1 }, source: "shop" },
  "a carved wolf fang": { slot: "trinkets", tier: 1, bonuses: { atk: 1 }, source: "monster" },
  "a weathered lucky charm": { slot: "trinkets", tier: 1, bonuses: { health: 1 }, source: "shop" },
  "a small river shell": { slot: "trinkets", tier: 1, bonuses: { magic: 1 }, source: "monster" },
  "craftsman's calipers": { slot: "trinkets", tier: 2, bonuses: { health: 2 }, effects: ["merchants_eye"], source: "job" },
  "a hunter's antler token": { slot: "trinkets", tier: 2, bonuses: { atk: 2 }, effects: ["executioner"], source: "monster" },
  "a mason's chalk line": { slot: "trinkets", tier: 2, bonuses: { def: 2 }, effects: ["brace"], source: "shop" },
  "an explorer's journal": { slot: "trinkets", tier: 3, bonuses: { health: 3 }, effects: ["trailwise"], source: "contract" },
  "a battle horn": { slot: "trinkets", tier: 3, bonuses: { atk: 3 }, effects: ["tactical_memory"], source: "monster" },
  "a surveyor's compass": { slot: "trinkets", tier: 3, bonuses: { def: 2, accuracy: 1 }, effects: ["trailwise"], source: "job" },
  "a shrine keeper's icon": { slot: "trinkets", tier: 4, bonuses: { health: 2, magic: 2 }, effects: ["regrowth"], source: "contract" },
  "a master fletcher's marking knife": { slot: "trinkets", tier: 4, bonuses: { atk: 2, health: 2 }, effects: ["patient_aim"], source: "job" },

  // ---- Regional nation items (no set; `region` ties them to jobs/quests/
  // enemies of that nation — see rollCreatureLoot in data/items.js and
  // rewardForDifficulty in data/jobs.js for how `region` is consulted) ----
  // Main Hand
  "a sanguivorum legionary's side sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["guarded_strike"], source: "shop", region: "sanguivorum" },
  "a vaeloris ashwood hunting bow": { weaponCategory: "bow", damageType: "piercing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["patient_aim"], source: "monster", region: "vaeloris" },
  "a thraekor black-iron cleaver": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["crushing_impact"], source: "shop", region: "thraekor" },
  "a norrvael icewind saber": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["riposte"], source: "monster", region: "norrvael" },
  "a sahrimor caravan scimitar": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["feinting_edge"], source: "job", region: "sahrimor" },
  "a sanguivorum border pike": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["opening_reach"], source: "contract", region: "sanguivorum" },
  "a vaeloris thornblade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["deep_cut"], source: "contract", region: "vaeloris" },
  "a thraekor forge pike": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["armor_crack"], source: "contract", region: "thraekor" },
  "a norrvael stormsteel longsword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["riposte"], source: "contract", region: "norrvael" },
  "a sahrimor dune falcon spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 4, bonuses: { atk: 2, accuracy: 1 }, effects: ["opening_reach"], source: "contract", region: "sahrimor" },

  // Off Hand
  "a sanguivorum infantry shield": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 2 }, effects: ["brace"], source: "shop", region: "sanguivorum" },
  "a vaeloris bark buckler": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 2 }, effects: ["regrowth"], source: "monster", region: "vaeloris" },
  "a thraekor forge shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["heatproof"], source: "shop", region: "thraekor" },
  "a norrvael coastguard shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["spell_ward"], source: "monster", region: "norrvael" },
  "a sahrimor sun shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["trailwise"], source: "job", region: "sahrimor" },
  "an ironbound fortress shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 4 }, effects: ["stalwart"], source: "contract" },

  // Helmets
  "a sanguivorum war helm": { slot: "helmet", tier: 2, bonuses: { def: 2 }, effects: ["stalwart"], source: "shop", region: "sanguivorum" },
  "a vaeloris canopy hood": { slot: "helmet", tier: 2, bonuses: { agility: 1 }, effects: ["trailwise"], source: "monster", region: "vaeloris" },
  "a thraekor furnace helm": { slot: "helmet", tier: 3, bonuses: { def: 3 }, effects: ["heatproof"], source: "shop", region: "thraekor" },
  "a norrvael watch helm": { slot: "helmet", tier: 3, bonuses: { def: 3 }, effects: ["ambush_sense"], source: "monster", region: "norrvael" },
  "a sahrimor veiled helm": { slot: "helmet", tier: 3, bonuses: { def: 3 }, effects: ["merchants_eye"], source: "job", region: "sahrimor" },
  "a silver laurel helm": { slot: "helmet", tier: 4, bonuses: { def: 4 }, effects: ["tactical_memory"], source: "contract", region: "sanguivorum" },

  // Chest
  "a sanguivorum mail shirt": { armorWeight: "heavy", slot: "chest", tier: 2, bonuses: { def: 2 }, effects: ["guarded_strike"], source: "shop", region: "sanguivorum" },
  "a vaeloris leafwoven vest": { armorWeight: "light", slot: "chest", tier: 2, bonuses: { def: 2 }, effects: ["regrowth"], source: "monster", region: "vaeloris" },
  "a thraekor forge plate": { armorWeight: "heavy", slot: "chest", tier: 3, bonuses: { def: 3 }, effects: ["heatproof"], source: "shop", region: "thraekor" },
  "a norrvael stormcoat": { slot: "chest", tier: 3, bonuses: { def: 3 }, effects: ["spell_ward"], source: "monster", region: "norrvael" },
  "a sahrimor caravan coat": { armorWeight: "light", slot: "chest", tier: 3, bonuses: { def: 2, speed: 1 }, effects: ["trailwise"], source: "job", region: "sahrimor" },
  "a noble war harness": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 4 }, effects: ["stalwart"], source: "contract", region: "sanguivorum" },

  // Gloves
  "legion sword gloves": { slot: "gloves", tier: 2, bonuses: { atk: 2 }, effects: ["guarded_strike"], source: "shop", region: "sanguivorum" },
  "thorn archer gloves": { slot: "gloves", tier: 2, bonuses: { atk: 2 }, effects: ["patient_aim"], source: "monster", region: "vaeloris" },
  "forge grip gauntlets": { slot: "gloves", tier: 3, bonuses: { atk: 3 }, effects: ["crushing_impact"], source: "shop", region: "thraekor" },
  "storm sail gloves": { slot: "gloves", tier: 3, bonuses: { def: 2, speed: 1 }, effects: ["spell_ward"], source: "monster", region: "norrvael" },
  "desert rider gloves": { slot: "gloves", tier: 3, bonuses: { atk: 2, accuracy: 1 }, effects: ["trailwise"], source: "job", region: "sahrimor" },
  "master's iron gauntlets": { slot: "gloves", tier: 4, bonuses: { atk: 4 }, effects: ["armor_crack"], source: "contract" },

  // Boots ("Legion March Boots" already existed pre-batch and was updated
  // in place above with a region tag, rather than duplicated here)
  "canopy walker boots": { slot: "boots", tier: 2, bonuses: { speed: 1 }, effects: ["trailwise"], source: "shop", region: "vaeloris" },
  "forge walker greaves": { slot: "boots", tier: 3, bonuses: { def: 3 }, effects: ["heatproof"], source: "shop", region: "thraekor" },
  "cliff patrol boots": { slot: "boots", tier: 3, bonuses: { speed: 1 }, effects: ["ambush_sense"], source: "monster", region: "norrvael" },
  "caravan rider boots": { slot: "boots", tier: 3, bonuses: { def: 2, speed: 1 }, effects: ["surefooted"], source: "job", region: "sahrimor" },
  "king's expedition boots": { slot: "boots", tier: 4, bonuses: { def: 2, speed: 1 }, effects: ["trailwise"], source: "contract", region: "sanguivorum" },

  // Rings ("a legion officer's ring" already existed pre-batch and was
  // updated in place above rather than duplicated here)
  "a living vine ring": { slot: "rings", tier: 2, bonuses: { magic: 2 }, effects: ["regrowth"], source: "monster", region: "vaeloris" },
  "a forge master's band": { slot: "rings", tier: 3, bonuses: { def: 3 }, effects: ["stalwart"], source: "job", region: "thraekor" },
  "a stormglass ring": { slot: "rings", tier: 3, bonuses: { magic: 3 }, effects: ["spell_ward"], source: "monster", region: "norrvael" },
  "a merchant prince's band": { slot: "rings", tier: 3, bonuses: { health: 3 }, effects: ["merchants_eye"], source: "job", region: "sahrimor" },
  "a royal chancellor's signet": { slot: "rings", tier: 4, bonuses: { def: 2, health: 2 }, effects: ["tactical_memory"], source: "contract" },

  // Necklaces
  "a legion medal of service": { slot: "necklace", tier: 2, bonuses: { atk: 2 }, effects: ["executioner"], source: "shop", region: "sanguivorum" },
  "elderwood prayer beads": { slot: "necklace", tier: 2, bonuses: { magic: 2 }, effects: ["regrowth"], source: "monster", region: "vaeloris" },
  "a forgemaster's chain": { slot: "necklace", tier: 3, bonuses: { def: 3 }, effects: ["heatproof"], source: "shop", region: "thraekor" },
  "a navigator's compass chain": { slot: "necklace", tier: 3, bonuses: { accuracy: 1 }, effects: ["trailwise"], source: "monster", region: "norrvael" },
  "a sun merchant pendant": { slot: "necklace", tier: 3, bonuses: { def: 2, health: 1 }, effects: ["merchants_eye"], source: "job", region: "sahrimor" },
  "a silver court medallion": { slot: "necklace", tier: 4, bonuses: { def: 2, health: 2 }, effects: ["tactical_memory"], source: "contract" },

  // Cloaks ("a legion field cloak" already existed pre-batch and was
  // updated in place above rather than duplicated here)
  "a mossweave cloak": { slot: "cloak", tier: 2, bonuses: { agility: 1 }, effects: ["trailwise"], source: "monster", region: "vaeloris" },
  "an ashfall traveler's mantle": { slot: "cloak", tier: 3, bonuses: { def: 3 }, effects: ["heatproof"], source: "shop", region: "thraekor" },
  "a stormwatch cape": { slot: "cloak", tier: 3, bonuses: { def: 2, magic: 1 }, effects: ["spell_ward"], source: "monster", region: "norrvael" },
  "a desert silk cloak": { slot: "cloak", tier: 3, bonuses: { agility: 1 }, effects: ["merchants_eye"], source: "job", region: "sahrimor" },
  "a noble court mantle": { slot: "cloak", tier: 4, bonuses: { def: 2, agility: 1 }, effects: ["tactical_memory"], source: "job", region: "sanguivorum" },

  // Trinkets
  "a legion campaign token": { slot: "trinkets", tier: 2, bonuses: { def: 2 }, effects: ["tactical_memory"], source: "shop", region: "sanguivorum" },
  "a canopy seed charm": { slot: "trinkets", tier: 2, bonuses: { health: 2 }, effects: ["regrowth"], source: "monster", region: "vaeloris" },
  "a forgestone charm": { slot: "trinkets", tier: 3, bonuses: { def: 3 }, effects: ["heatproof"], source: "shop", region: "thraekor" },
  "a stormglass hand compass": { slot: "trinkets", tier: 3, bonuses: { magic: 3 }, effects: ["spell_ward"], source: "monster", region: "norrvael" },
  "a merchant contract scroll": { slot: "trinkets", tier: 3, bonuses: { magic: 3 }, effects: ["merchants_eye"], source: "job", region: "sahrimor" },
  "a desert sun coin": { slot: "trinkets", tier: 3, bonuses: { atk: 2, health: 1 }, effects: ["trailwise"], source: "monster", region: "sahrimor" },
  "a river ferry bell": { slot: "trinkets", tier: 3, bonuses: { def: 2, magic: 1 }, effects: ["elemental_focus"], source: "shop" },
  "a black iron smith's mark": { slot: "trinkets", tier: 4, bonuses: { atk: 2, def: 2 }, effects: ["crushing_impact"], source: "contract", region: "thraekor" },
  "a noble family seal": { slot: "trinkets", tier: 4, bonuses: { def: 2, health: 2 }, effects: ["tactical_memory"], source: "job", region: "sanguivorum" },
  "an ancient trade ledger": { slot: "trinkets", tier: 4, bonuses: { health: 4 }, effects: ["merchants_eye"], source: "contract", region: "sahrimor" },

  // ---- Sanguivorum regional items (nation explicitly specified this
  // batch, to avoid any misattribution) ----
  "a crimson border sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["guarded_strike"], source: "shop", region: "sanguivorum" },
  "an iron drill pike": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["opening_reach"], source: "job", region: "sanguivorum" },
  "a highland war axe": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["crushing_impact"], source: "monster", region: "sanguivorum" },
  "a blood oak longbow": { weaponCategory: "bow", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["patient_aim"], source: "contract", region: "sanguivorum" },
  "a magistrate's ceremonial sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["tactical_memory"], source: "job", region: "sanguivorum" },
  "a red banner greatsword": { weaponCategory: "two_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["riposte"], source: "contract", region: "sanguivorum" },

  "a blood oak shield": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 2 }, effects: ["brace"], source: "shop", region: "sanguivorum" },
  "an iron-rim kite shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["stalwart"], source: "monster", region: "sanguivorum" },
  "a crimson guard bulwark": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 4 }, effects: ["brace"], source: "contract", region: "sanguivorum" },

  "a crimson war helm": { slot: "helmet", tier: 2, bonuses: { def: 2 }, effects: ["stalwart"], source: "shop", region: "sanguivorum" },
  "a border captain's helm": { slot: "helmet", tier: 3, bonuses: { def: 3 }, effects: ["ambush_sense"], source: "job", region: "sanguivorum" },

  "blood oak brigandine": { slot: "chest", tier: 2, bonuses: { def: 2 }, effects: ["guarded_strike"], source: "shop", region: "sanguivorum" },
  "a highland breastplate": { armorWeight: "heavy", slot: "chest", tier: 3, bonuses: { def: 3 }, effects: ["brace"], source: "monster", region: "sanguivorum" },

  "crimson sword gloves": { slot: "gloves", tier: 2, bonuses: { atk: 2 }, effects: ["guarded_strike"], source: "shop", region: "sanguivorum" },
  "border rider gauntlets": { slot: "gloves", tier: 3, bonuses: { atk: 3 }, effects: ["riposte"], source: "monster", region: "sanguivorum" },

  "highland march boots": { slot: "boots", tier: 2, bonuses: { def: 2 }, effects: ["trailwise"], source: "shop", region: "sanguivorum" },
  "border patrol greaves": { slot: "boots", tier: 3, bonuses: { def: 3 }, effects: ["surefooted"], source: "monster", region: "sanguivorum" },

  "a magistrate's signet": { slot: "rings", tier: 2, bonuses: { health: 2 }, effects: ["tactical_memory"], source: "job", region: "sanguivorum" },
  "a crimson noble ring": { slot: "rings", tier: 3, bonuses: { def: 2, health: 1 }, effects: ["tactical_memory"], source: "shop", region: "sanguivorum" },
  "a royal chancellor's seal": { slot: "rings", tier: 4, bonuses: { def: 2, health: 2 }, effects: ["tactical_memory"], source: "contract", region: "sanguivorum" },

  "a medal of civic honor": { slot: "necklace", tier: 2, bonuses: { magic: 2 }, effects: ["tactical_memory"], source: "job", region: "sanguivorum" },
  "a blood oak pendant": { slot: "necklace", tier: 3, bonuses: { atk: 3 }, effects: ["executioner"], source: "monster", region: "sanguivorum" },
  "a royal court medallion": { slot: "necklace", tier: 4, bonuses: { def: 2, health: 2 }, effects: ["merchants_eye"], source: "contract", region: "sanguivorum" },

  "a crimson traveler's cloak": { slot: "cloak", tier: 2, bonuses: { def: 2 }, effects: ["guarded_strike"], source: "shop", region: "sanguivorum" },
  "a highland hunter's mantle": { slot: "cloak", tier: 3, bonuses: { def: 2, accuracy: 1 }, effects: ["trailwise"], source: "monster", region: "sanguivorum" },

  "a blood oak charm": { slot: "trinkets", tier: 2, bonuses: { health: 2 }, effects: ["regrowth"], source: "monster", region: "sanguivorum" },
  "a border survey map": { slot: "trinkets", tier: 3, bonuses: { health: 3 }, effects: ["trailwise"], source: "contract", region: "sanguivorum" },
  "a crimson trade writ": { slot: "trinkets", tier: 3, bonuses: { health: 3 }, effects: ["merchants_eye"], source: "shop", region: "sanguivorum" },

  // ---- Vaeloris regional items ----
  // "Living Root Shield" and "Branchrunner Boots" collided with existing
  // Heartwood/Canopy Ranger set items of the same name but different
  // stats, so those two are renamed below; "a living vine ring", "a
  // mossweave cloak", and "a canopy seed charm" already existed from the
  // prior regional batch with matching tier/bonus/effect (only source
  // trivially differed) and were left as-is rather than re-added.
  "an ashwood hunting bow": { weaponCategory: "bow", damageType: "piercing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["patient_aim"], source: "shop", region: "vaeloris" },
  "a thornwood spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["opening_reach"], source: "monster", region: "vaeloris" },
  "a briar fang knife": { weaponCategory: "dagger", damageType: "piercing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["deep_cut"], source: "shop", region: "vaeloris" },
  "a willowbranch staff": { weaponCategory: "staff", damageType: "blunt", slot: "mainhand", tier: 3, bonuses: { magic: 3 }, effects: ["elemental_focus"], source: "job", region: "vaeloris" },
  "a living vine whip": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["feinting_edge"], source: "monster", region: "vaeloris" },
  "an elderwood longbow": { weaponCategory: "bow", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["patient_aim"], source: "contract", region: "vaeloris" },
  "a rootbound glaive": { weaponCategory: "polearm", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["opening_reach"], source: "monster", region: "vaeloris" },
  "a grovekeeper's blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 2, magic: 2 }, effects: ["regrowth"], source: "contract", region: "vaeloris" },
  "a moonbark spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["opening_reach"], source: "contract", region: "vaeloris" },
  "a heartwood warstaff": { weaponCategory: "staff", damageType: "blunt", slot: "mainhand", tier: 4, bonuses: { magic: 4 }, effects: ["elemental_focus"], source: "job", region: "vaeloris" },

  "a barkwoven buckler": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 2 }, effects: ["regrowth"], source: "shop", region: "vaeloris" },
  "a living root buckler": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["regrowth"], source: "monster", region: "vaeloris" },
  "a vinebound guard": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 2, magic: 1 }, effects: ["spell_ward"], source: "job", region: "vaeloris" },
  "an elder bark bulwark": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 4 }, effects: ["regrowth"], source: "contract", region: "vaeloris" },

  "a canopy hood": { slot: "helmet", tier: 2, bonuses: { agility: 1 }, effects: ["trailwise"], source: "shop", region: "vaeloris" },
  "a mosswoven cowl": { slot: "helmet", tier: 3, bonuses: { def: 3 }, effects: ["ambush_sense"], source: "monster", region: "vaeloris" },
  "a branch circlet": { slot: "helmet", tier: 3, bonuses: { magic: 3 }, effects: ["regrowth"], source: "job", region: "vaeloris" },
  "an elderleaf crown": { slot: "helmet", tier: 4, bonuses: { magic: 4 }, effects: ["regrowth"], source: "contract", region: "vaeloris" },

  "a leafwoven vest": { armorWeight: "light", slot: "chest", tier: 2, bonuses: { def: 2 }, effects: ["trailwise"], source: "shop", region: "vaeloris" },
  "a vinebound jerkin": { armorWeight: "light", slot: "chest", tier: 3, bonuses: { def: 2, health: 1 }, effects: ["regrowth"], source: "monster", region: "vaeloris" },
  "a living bark armor": { armorWeight: "light", slot: "chest", tier: 3, bonuses: { def: 3 }, effects: ["regrowth"], source: "contract", region: "vaeloris" },
  "an ancient grove harness": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 3, health: 1 }, effects: ["regrowth"], source: "job", region: "vaeloris" },

  "archer's vine wraps": { slot: "gloves", tier: 2, bonuses: { atk: 2 }, effects: ["patient_aim"], source: "shop", region: "vaeloris" },
  "thorngrip gloves": { slot: "gloves", tier: 3, bonuses: { atk: 3 }, effects: ["deep_cut"], source: "job", region: "vaeloris" },
  "grovekeeper's hands": { slot: "gloves", tier: 4, bonuses: { magic: 2, health: 2 }, effects: ["regrowth"], source: "contract", region: "vaeloris" },

  "branchrunner's trail boots": { slot: "boots", tier: 3, bonuses: { def: 2, speed: 1 }, effects: ["trailwise"], source: "job", region: "vaeloris" },
  "ancient root sandals": { slot: "boots", tier: 4, bonuses: { def: 2, speed: 1 }, effects: ["surefooted"], source: "contract", region: "vaeloris" },

  "a seedkeeper's band": { slot: "rings", tier: 3, bonuses: { health: 2, magic: 1 }, effects: ["regrowth"], source: "monster", region: "vaeloris" },
  "an emerald grove ring": { slot: "rings", tier: 3, bonuses: { health: 3 }, effects: ["trailwise"], source: "job", region: "vaeloris" },
  "an elderwood signet": { slot: "rings", tier: 4, bonuses: { magic: 2, health: 2 }, effects: ["regrowth"], source: "contract", region: "vaeloris" },

  "prayer seeds": { slot: "necklace", tier: 2, bonuses: { magic: 2 }, effects: ["regrowth"], source: "shop", region: "vaeloris" },
  "a woven vine pendant": { slot: "necklace", tier: 3, bonuses: { health: 2, magic: 1 }, effects: ["regrowth"], source: "monster", region: "vaeloris" },
  "a canopy warden charm": { slot: "necklace", tier: 3, bonuses: { agility: 1 }, effects: ["ambush_sense"], source: "job", region: "vaeloris" },
  "a heartwood pendant": { slot: "necklace", tier: 4, bonuses: { health: 2, magic: 2 }, effects: ["elemental_focus"], source: "contract", region: "vaeloris" },

  "a leaffall mantle": { slot: "cloak", tier: 3, bonuses: { def: 2, agility: 1 }, effects: ["ambush_sense"], source: "monster", region: "vaeloris" },
  "a whisperleaf cloak": { slot: "cloak", tier: 3, bonuses: { magic: 2, agility: 1 }, effects: ["regrowth"], source: "job", region: "vaeloris" },
  "an emerald canopy mantle": { slot: "cloak", tier: 4, bonuses: { magic: 2, agility: 1 }, effects: ["ambush_mastery"], source: "contract", region: "vaeloris" },

  "a living acorn": { slot: "trinkets", tier: 2, bonuses: { magic: 2 }, effects: ["regrowth"], source: "monster", region: "vaeloris" },
  "a grovekeeper's whistle": { slot: "trinkets", tier: 3, bonuses: { health: 3 }, effects: ["ambush_sense"], source: "job", region: "vaeloris" },
  "preserved heartwood sap": { slot: "trinkets", tier: 3, bonuses: { health: 3 }, effects: ["regrowth"], source: "monster", region: "vaeloris" },
  "an elder bloom": { slot: "trinkets", tier: 3, bonuses: { magic: 3 }, effects: ["elemental_focus"], source: "contract", region: "vaeloris" },
  "a spirit vine cutting": { slot: "trinkets", tier: 4, bonuses: { health: 2, magic: 2 }, effects: ["regrowth"], source: "job", region: "vaeloris" },
  "a worldroot sprout": { slot: "trinkets", tier: 4, bonuses: { magic: 4 }, effects: ["elemental_focus"], source: "contract", region: "vaeloris" },

  // ---- Thraekor regional items ----
  "a black-iron hatchet": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["crushing_impact"], source: "shop", region: "thraekor" },
  "a basalt war pick": { weaponCategory: "one_handed", damageType: "piercing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["armor_crack"], source: "monster", region: "thraekor" },
  "a forge clan axe": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["crushing_impact"], source: "shop", region: "thraekor" },
  "an embersteel longsword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["guarded_strike"], source: "job", region: "thraekor" },
  "a furnace hammer": { weaponCategory: "one_handed", damageType: "blunt", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["crushing_impact"], source: "monster", region: "thraekor" },
  "an obsidian cleaver": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["deep_cut"], source: "contract", region: "thraekor" },
  "a runic forge spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["opening_reach"], source: "contract", region: "thraekor" },
  "a molten edge greatsword": { weaponCategory: "two_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["armor_crack"], source: "contract", region: "thraekor" },
  "an ashen king's hammer": { weaponCategory: "one_handed", damageType: "blunt", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["crushing_impact"], source: "job", region: "thraekor" },
  "a hearthfire war axe": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 2, def: 2 }, effects: ["guarded_strike"], source: "contract", region: "thraekor" },

  "a forge buckler": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 2 }, effects: ["brace"], source: "shop", region: "thraekor" },
  "a basalt shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["heatproof"], source: "monster", region: "thraekor" },
  "an iron hearth shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["stalwart"], source: "job", region: "thraekor" },
  "a runebound bulwark": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 4 }, effects: ["brace"], source: "contract", region: "thraekor" },

  "a forge helm": { slot: "helmet", tier: 2, bonuses: { def: 2 }, effects: ["heatproof"], source: "shop", region: "thraekor" },
  "a clan iron helm": { slot: "helmet", tier: 3, bonuses: { def: 3 }, effects: ["stalwart"], source: "monster", region: "thraekor" },
  "a basalt faceguard": { slot: "helmet", tier: 3, bonuses: { def: 3 }, effects: ["brace"], source: "job", region: "thraekor" },
  "a runesmith's crown": { slot: "helmet", tier: 4, bonuses: { def: 2, magic: 2 }, effects: ["tactical_memory"], source: "contract", region: "thraekor" },

  "forge apron mail": { armorWeight: "heavy", slot: "chest", tier: 2, bonuses: { def: 2 }, effects: ["heatproof"], source: "shop", region: "thraekor" },
  "an iron clan hauberk": { slot: "chest", tier: 3, bonuses: { def: 3 }, effects: ["stalwart"], source: "monster", region: "thraekor" },
  "basalt plate": { armorWeight: "heavy", slot: "chest", tier: 3, bonuses: { def: 3 }, effects: ["brace"], source: "job", region: "thraekor" },
  "an embersteel harness": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 4 }, effects: ["heatproof"], source: "contract", region: "thraekor" },

  "smith's hammer gloves": { slot: "gloves", tier: 2, bonuses: { atk: 2 }, effects: ["crushing_impact"], source: "shop", region: "thraekor" },
  "riveted gauntlets": { slot: "gloves", tier: 3, bonuses: { def: 3 }, effects: ["heatproof"], source: "monster", region: "thraekor" },
  "furnace grip gauntlets": { slot: "gloves", tier: 3, bonuses: { atk: 3 }, effects: ["armor_crack"], source: "job", region: "thraekor" },
  "master smith's hands": { slot: "gloves", tier: 4, bonuses: { atk: 2, def: 2 }, effects: ["crushing_impact"], source: "contract", region: "thraekor" },

  "iron forge boots": { slot: "boots", tier: 2, bonuses: { def: 2 }, effects: ["heatproof"], source: "shop", region: "thraekor" },
  "deep mine boots": { slot: "boots", tier: 3, bonuses: { def: 3 }, effects: ["surefooted"], source: "monster", region: "thraekor" },
  "basalt walker greaves": { slot: "boots", tier: 3, bonuses: { def: 3 }, effects: ["stalwart"], source: "job", region: "thraekor" },
  "magma trail greaves": { slot: "boots", tier: 4, bonuses: { def: 2, speed: 1 }, effects: ["heatproof"], source: "contract", region: "thraekor" },

  "an iron clan ring": { slot: "rings", tier: 2, bonuses: { def: 2 }, effects: ["heatproof"], source: "shop", region: "thraekor" },
  "a runesmith's ring": { slot: "rings", tier: 3, bonuses: { magic: 3 }, effects: ["elemental_focus"], source: "monster", region: "thraekor" },
  "an emberstone signet": { slot: "rings", tier: 4, bonuses: { def: 2, magic: 2 }, effects: ["tactical_memory"], source: "contract", region: "thraekor" },

  "a hammer pendant": { slot: "necklace", tier: 2, bonuses: { def: 2 }, effects: ["heatproof"], source: "shop", region: "thraekor" },
  "a forge chain": { slot: "necklace", tier: 3, bonuses: { def: 3 }, effects: ["brace"], source: "job", region: "thraekor" },
  "a clan ancestor torque": { slot: "necklace", tier: 3, bonuses: { def: 2, health: 1 }, effects: ["tactical_memory"], source: "monster", region: "thraekor" },
  "a molten core pendant": { slot: "necklace", tier: 4, bonuses: { def: 2, magic: 2 }, effects: ["heatproof"], source: "contract", region: "thraekor" },

  "an ashwoven mantle": { slot: "cloak", tier: 2, bonuses: { def: 2 }, effects: ["heatproof"], source: "shop", region: "thraekor" },
  "a sootcloak": { slot: "cloak", tier: 3, bonuses: { def: 2, agility: 1 }, effects: ["trailwise"], source: "monster", region: "thraekor" },
  "a furnace traveler's cloak": { slot: "cloak", tier: 3, bonuses: { def: 3 }, effects: ["stalwart"], source: "job", region: "thraekor" },
  "a runesmith's mantle": { slot: "cloak", tier: 4, bonuses: { def: 2, magic: 2 }, effects: ["tactical_memory"], source: "contract", region: "thraekor" },

  "a forge ember charm": { slot: "trinkets", tier: 2, bonuses: { def: 2 }, effects: ["heatproof"], source: "shop", region: "thraekor" },
  "a basalt totem": { slot: "trinkets", tier: 2, bonuses: { atk: 2 }, effects: ["crushing_impact"], source: "monster", region: "thraekor" },
  "an iron clan token": { slot: "trinkets", tier: 3, bonuses: { def: 3 }, effects: ["brace"], source: "job", region: "thraekor" },
  "a runesmith's chisel": { slot: "trinkets", tier: 3, bonuses: { magic: 3 }, effects: ["tactical_memory"], source: "monster", region: "thraekor" },
  "an embersteel ingot": { slot: "trinkets", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["armor_crack"], source: "contract", region: "thraekor" },
  "a hearthstone": { slot: "trinkets", tier: 4, bonuses: { health: 2, def: 2 }, effects: ["regrowth"], source: "job", region: "thraekor" },
  "a living coal": { slot: "trinkets", tier: 4, bonuses: { magic: 2, def: 2 }, effects: ["elemental_focus"], source: "contract", region: "thraekor" },
  "an ancient forge rune": { slot: "trinkets", tier: 4, bonuses: { def: 2, magic: 2 }, effects: ["tactical_memory"], source: "contract", region: "thraekor" },

  // ---- Norrvael regional items ----
  // "Duelist's Gloves" collided with an existing White Watch set item of
  // the same name but different effect/source, so it's renamed below.
  // "Stormglass Ring" already existed from the prior regional batch with
  // matching tier/bonus/effect/source and needed no change.
  "a white ash saber": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["riposte"], source: "shop", region: "norrvael" },
  "an icebreaker axe": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["crushing_impact"], source: "monster", region: "norrvael" },
  "a coastwarden spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["opening_reach"], source: "job", region: "norrvael" },
  "a stormglass rapier": { weaponCategory: "one_handed", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["feinting_edge"], source: "shop", region: "norrvael" },
  "a froststeel longsword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["guarded_strike"], source: "monster", region: "norrvael" },
  "a harbor defender mace": { weaponCategory: "one_handed", damageType: "blunt", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["crushing_impact"], source: "job", region: "norrvael" },
  "a whalebone harpoon": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["executioner"], source: "contract", region: "norrvael" },
  "a navigator's boarding blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["riposte"], source: "contract", region: "norrvael" },
  "a tempest pike": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 4, bonuses: { atk: 2, def: 2 }, effects: ["opening_reach"], source: "contract", region: "norrvael" },
  "a silversteel officer's sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["tactical_memory"], source: "job", region: "norrvael" },

  "a harbor buckler": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 2 }, effects: ["brace"], source: "shop", region: "norrvael" },
  "a stormglass shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["spell_ward"], source: "monster", region: "norrvael" },
  "an icebound kite shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["stalwart"], source: "job", region: "norrvael" },
  "a silversteel bulwark": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 4 }, effects: ["brace"], source: "contract", region: "norrvael" },

  "a coastwatch helm": { slot: "helmet", tier: 2, bonuses: { def: 2 }, effects: ["ambush_sense"], source: "shop", region: "norrvael" },
  "a fur-lined officer's helm": { slot: "helmet", tier: 3, bonuses: { def: 3 }, effects: ["coldproof"], source: "monster", region: "norrvael" },
  "a navigator's hood": { slot: "helmet", tier: 3, bonuses: { def: 2, accuracy: 1 }, effects: ["trailwise"], source: "job", region: "norrvael" },
  "a storm captain's helm": { slot: "helmet", tier: 4, bonuses: { def: 4 }, effects: ["tactical_memory"], source: "contract", region: "norrvael" },

  "a sealskin coat": { armorWeight: "light", slot: "chest", tier: 2, bonuses: { def: 2 }, effects: ["coldproof"], source: "shop", region: "norrvael" },
  "harbor guard mail": { armorWeight: "heavy", slot: "chest", tier: 3, bonuses: { def: 3 }, effects: ["guarded_strike"], source: "monster", region: "norrvael" },
  "storm sail brigandine": { slot: "chest", tier: 3, bonuses: { def: 2, speed: 1 }, effects: ["spell_ward"], source: "job", region: "norrvael" },
  "a silversteel breastplate": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 4 }, effects: ["stalwart"], source: "contract", region: "norrvael" },

  "sailmaster's gloves": { slot: "gloves", tier: 2, bonuses: { speed: 1 }, effects: ["trailwise"], source: "shop", region: "norrvael" },
  "harbor grip gauntlets": { slot: "gloves", tier: 3, bonuses: { def: 3 }, effects: ["guarded_strike"], source: "monster", region: "norrvael" },
  "storm duelist's gloves": { slot: "gloves", tier: 3, bonuses: { atk: 3 }, effects: ["feinting_edge"], source: "job", region: "norrvael" },
  "stormglass gauntlets": { slot: "gloves", tier: 4, bonuses: { def: 2, magic: 2 }, effects: ["spell_ward"], source: "contract", region: "norrvael" },

  "icepath boots": { slot: "boots", tier: 2, bonuses: { def: 2 }, effects: ["surefooted"], source: "shop", region: "norrvael" },
  "harbor walker boots": { slot: "boots", tier: 3, bonuses: { speed: 1 }, effects: ["trailwise"], source: "monster", region: "norrvael" },
  "deepwater boots": { slot: "boots", tier: 4, bonuses: { def: 2, speed: 1 }, effects: ["trailwise"], source: "contract", region: "norrvael" },

  "a navigator's ring": { slot: "rings", tier: 2, bonuses: { accuracy: 1 }, effects: ["trailwise"], source: "shop", region: "norrvael" },
  "a harbor master's band": { slot: "rings", tier: 3, bonuses: { health: 3 }, effects: ["merchants_eye"], source: "job", region: "norrvael" },
  "an admiralty signet": { slot: "rings", tier: 4, bonuses: { def: 2, health: 2 }, effects: ["tactical_memory"], source: "contract", region: "norrvael" },

  "a compass pendant": { slot: "necklace", tier: 2, bonuses: { accuracy: 1 }, effects: ["trailwise"], source: "shop", region: "norrvael" },
  "a whalebone charm": { slot: "necklace", tier: 3, bonuses: { atk: 3 }, effects: ["executioner"], source: "monster", region: "norrvael" },
  "a captain's chain": { slot: "necklace", tier: 3, bonuses: { def: 3 }, effects: ["tactical_memory"], source: "job", region: "norrvael" },
  "a stormglass medallion": { slot: "necklace", tier: 4, bonuses: { magic: 4 }, effects: ["spell_ward"], source: "contract", region: "norrvael" },

  "a white fur mantle": { slot: "cloak", tier: 2, bonuses: { def: 2 }, effects: ["coldproof"], source: "shop", region: "norrvael" },
  "a harbor cloak": { slot: "cloak", tier: 3, bonuses: { def: 2, agility: 1 }, effects: ["trailwise"], source: "monster", region: "norrvael" },
  "a storm sail cloak": { slot: "cloak", tier: 3, bonuses: { magic: 2, speed: 1 }, effects: ["spell_ward"], source: "job", region: "norrvael" },
  "an admiral's mantle": { slot: "cloak", tier: 4, bonuses: { def: 2, agility: 1 }, effects: ["tactical_memory"], source: "contract", region: "norrvael" },

  "a sailor's knot charm": { slot: "trinkets", tier: 2, bonuses: { speed: 1 }, effects: ["trailwise"], source: "shop", region: "norrvael" },
  "a lighthouse beacon": { slot: "trinkets", tier: 2, bonuses: { def: 2 }, effects: ["spell_ward"], source: "monster", region: "norrvael" },
  "harbor navigation charts": { slot: "trinkets", tier: 3, bonuses: { health: 3 }, effects: ["merchants_eye"], source: "job", region: "norrvael" },
  "a stormglass shard": { slot: "trinkets", tier: 3, bonuses: { magic: 3 }, effects: ["spell_ward"], source: "monster", region: "norrvael" },
  "a whale ivory carving": { slot: "trinkets", tier: 3, bonuses: { health: 3 }, effects: ["regrowth"], source: "contract", region: "norrvael" },
  "an officer's logbook": { slot: "trinkets", tier: 4, bonuses: { def: 4 }, effects: ["tactical_memory"], source: "job", region: "norrvael" },
  "a frozen tide pearl": { slot: "trinkets", tier: 4, bonuses: { magic: 4 }, effects: ["elemental_focus"], source: "contract", region: "norrvael" },
  "a northern star compass": { slot: "trinkets", tier: 4, bonuses: { accuracy: 1 }, effects: ["trailwise"], source: "contract", region: "norrvael" },

  // ---- Sahrimor regional items ----
  // "Desert Silk Cloak" collided with an existing region:sahrimor item of
  // the same name but a meaningfully different tier/bonus/effect/source,
  // so it's renamed below rather than silently downgrading that item.
  // "Caravan Rider Boots" matched an existing item's tier/bonus/source
  // exactly (only effect differed) and was updated in place instead.
  "a river merchant's scimitar": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["feinting_edge"], source: "shop", region: "sahrimor" },
  "an oasis guard spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, effects: ["opening_reach"], source: "monster", region: "sahrimor" },
  "a brass-edged khopesh": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["deep_cut"], source: "job", region: "sahrimor" },
  "a caravan master's saber": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["riposte"], source: "shop", region: "sahrimor" },
  "a sunsteel falchion": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, effects: ["guarded_strike"], source: "monster", region: "sahrimor" },
  "a dune rider lance": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 2, def: 1 }, effects: ["opening_reach"], source: "contract", region: "sahrimor" },
  "an ivory-hilt rapier": { weaponCategory: "one_handed", damageType: "piercing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["feinting_edge"], source: "job", region: "sahrimor" },
  "a golden crescent blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["riposte"], source: "contract", region: "sahrimor" },
  "a sapphire caravan pike": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["opening_reach"], source: "contract", region: "sahrimor" },
  "a sunfire war scimitar": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, effects: ["executioner"], source: "contract", region: "sahrimor" },

  "a brass round shield": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 2 }, effects: ["brace"], source: "shop", region: "sahrimor" },
  "an oasis defender shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 3 }, effects: ["stalwart"], source: "monster", region: "sahrimor" },
  "a silk-wrapped buckler": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 2, agility: 1 }, effects: ["merchants_eye"], source: "job", region: "sahrimor" },
  "a gilded caravan shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 4 }, effects: ["brace"], source: "contract", region: "sahrimor" },

  "a desert veil hood": { slot: "helmet", tier: 2, bonuses: { magic: 2 }, effects: ["heatproof"], source: "shop", region: "sahrimor" },
  "a brass desert helm": { slot: "helmet", tier: 3, bonuses: { def: 3 }, effects: ["heatproof"], source: "monster", region: "sahrimor" },
  "a caravan captain's turban": { slot: "helmet", tier: 3, bonuses: { def: 2, speed: 1 }, effects: ["merchants_eye"], source: "job", region: "sahrimor" },
  "a sunlord's circlet": { slot: "helmet", tier: 4, bonuses: { magic: 4 }, effects: ["tactical_memory"], source: "contract", region: "sahrimor" },

  "layered desert robes": { armorWeight: "light", slot: "chest", tier: 2, bonuses: { def: 2 }, effects: ["heatproof"], source: "shop", region: "sahrimor" },
  "a merchant guard coat": { armorWeight: "light", slot: "chest", tier: 3, bonuses: { def: 3 }, effects: ["trailwise"], source: "monster", region: "sahrimor" },
  "sunwoven brigandine": { slot: "chest", tier: 3, bonuses: { def: 3 }, effects: ["guarded_strike"], source: "job", region: "sahrimor" },
  "a golden caravan harness": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 4 }, effects: ["stalwart"], source: "contract", region: "sahrimor" },

  "silk riding gloves": { slot: "gloves", tier: 2, bonuses: { speed: 1 }, effects: ["trailwise"], source: "shop", region: "sahrimor" },
  "caravan guard gauntlets": { slot: "gloves", tier: 3, bonuses: { atk: 3 }, effects: ["guarded_strike"], source: "monster", region: "sahrimor" },
  "jewelcrafter's gloves": { slot: "gloves", tier: 3, bonuses: { magic: 3 }, effects: ["elemental_focus"], source: "job", region: "sahrimor" },
  "golden duelist gloves": { slot: "gloves", tier: 4, bonuses: { atk: 4 }, effects: ["feinting_edge"], source: "contract", region: "sahrimor" },

  "sandwalker sandals": { slot: "boots", tier: 2, bonuses: { speed: 1 }, effects: ["heatproof"], source: "shop", region: "sahrimor" },
  "oasis traveler boots": { slot: "boots", tier: 3, bonuses: { speed: 1 }, effects: ["trailwise"], source: "monster", region: "sahrimor" },
  "dunestrider greaves": { slot: "boots", tier: 4, bonuses: { def: 4 }, effects: ["trailwise"], source: "contract", region: "sahrimor" },

  "a brass merchant's ring": { slot: "rings", tier: 2, bonuses: { health: 2 }, effects: ["merchants_eye"], source: "shop", region: "sahrimor" },
  "a sapphire trade band": { slot: "rings", tier: 3, bonuses: { magic: 3 }, effects: ["tactical_memory"], source: "job", region: "sahrimor" },
  "a desert ruby ring": { slot: "rings", tier: 3, bonuses: { magic: 3 }, effects: ["elemental_focus"], source: "monster", region: "sahrimor" },
  "a sultan's signet": { slot: "rings", tier: 4, bonuses: { def: 2, health: 2 }, effects: ["merchants_eye"], source: "contract", region: "sahrimor" },

  "a brass sun pendant": { slot: "necklace", tier: 2, bonuses: { magic: 2 }, effects: ["elemental_focus"], source: "shop", region: "sahrimor" },
  "a caravan compass": { slot: "necklace", tier: 3, bonuses: { accuracy: 1 }, effects: ["trailwise"], source: "monster", region: "sahrimor" },
  "a merchant prince's chain": { slot: "necklace", tier: 3, bonuses: { def: 3 }, effects: ["merchants_eye"], source: "job", region: "sahrimor" },
  "a sapphire sun medallion": { slot: "necklace", tier: 4, bonuses: { magic: 4 }, effects: ["tactical_memory"], source: "contract", region: "sahrimor" },

  "a desert silk shawl": { slot: "cloak", tier: 2, bonuses: { agility: 1 }, effects: ["heatproof"], source: "shop", region: "sahrimor" },
  "a caravan mantle": { slot: "cloak", tier: 3, bonuses: { def: 2, speed: 1 }, effects: ["trailwise"], source: "monster", region: "sahrimor" },
  "a golden oasis cloak": { slot: "cloak", tier: 3, bonuses: { magic: 2, agility: 1 }, effects: ["merchants_eye"], source: "job", region: "sahrimor" },
  "a sunwoven royal mantle": { slot: "cloak", tier: 4, bonuses: { def: 2, agility: 1 }, effects: ["tactical_memory"], source: "contract", region: "sahrimor" },

  "a caravan coin": { slot: "trinkets", tier: 2, bonuses: { speed: 1 }, effects: ["merchants_eye"], source: "shop", region: "sahrimor" },
  "an oasis water charm": { slot: "trinkets", tier: 2, bonuses: { health: 2 }, effects: ["regrowth"], source: "monster", region: "sahrimor" },
  "a brass astrolabe": { slot: "trinkets", tier: 3, bonuses: { health: 3 }, effects: ["trailwise"], source: "job", region: "sahrimor" },
  "a desert sunstone": { slot: "trinkets", tier: 3, bonuses: { magic: 3 }, effects: ["elemental_focus"], source: "monster", region: "sahrimor" },
  "a merchant's ledger seal": { slot: "trinkets", tier: 3, bonuses: { def: 2, health: 1 }, effects: ["tactical_memory"], source: "contract", region: "sahrimor" },
  "jeweled trade weights": { slot: "trinkets", tier: 4, bonuses: { health: 2, magic: 2 }, effects: ["merchants_eye"], source: "job", region: "sahrimor" },
  "a golden scarab": { slot: "trinkets", tier: 4, bonuses: { health: 2, magic: 2 }, effects: ["regrowth"], source: "contract", region: "sahrimor" },
  "a royal trade charter": { slot: "trinkets", tier: 4, bonuses: { health: 4 }, effects: ["tactical_memory"], source: "contract", region: "sahrimor" },

  // ---- Legendary (tier 5) items ----
  // Legendary names are kept in their given Title Case (unlike every
  // lower-tier item's lowercase-with-article convention) since each is a
  // singular, famous artifact rather than a generic described-in-passing
  // piece of gear — a deliberate departure to make them read distinctly
  // in inventory/loot lines.
  //
  // Source labels here are new narrative categories (world_boss, dungeon,
  // quest, arena, exploration, ancient_vault, secret_quest) rather than
  // the usual shop/monster/job/contract/faction/starter enum — none of
  // these have a matching game system yet (no dungeons, arena, or
  // exploration-find mechanic exist), consistent with how "contract"
  // beyond the two hand-authored capstones was already documented as
  // reserved for future specific quests, not auto-obtainable. This is
  // safe: COMBAT_LOOT_POOL, REGIONAL_LOOT_POOL, and LOOT_BY_TIER all clamp
  // their lookup to tiers 1-4, so a tier-5 item is never pulled into a
  // generic drop regardless of what its `source` string says.
  "Widow's Lament": { weaponCategory: "one_handed", slot: "mainhand", tier: 5, bonuses: { atk: 8 }, effects: ["kingslayer"], source: "world_boss" },
  Emberfall: { weaponCategory: "one_handed", slot: "mainhand", tier: 5, bonuses: { atk: 8 }, effects: ["momentum"], source: "contract" },
  "Black Horizon": { weaponCategory: "one_handed", slot: "mainhand", tier: 5, bonuses: { atk: 6, magic: 2 }, effects: ["spell_echo"], source: "hidden_dungeon" },
  Dawnpiercer: { weaponCategory: "one_handed", damageType: "piercing", slot: "mainhand", tier: 5, bonuses: { atk: 7 }, effects: ["hunters_instinct"], source: "quest" },
  Oathbreaker: { weaponCategory: "one_handed", slot: "mainhand", tier: 5, bonuses: { atk: 8 }, effects: ["last_stand"], source: "arena" },
  "Winter's Bite": { weaponCategory: "one_handed", damageType: "piercing", slot: "mainhand", tier: 5, bonuses: { atk: 7 }, effects: ["iron_will"], source: "world_boss" },
  "Seven Sorrows": { weaponCategory: "one_handed", slot: "mainhand", tier: 5, bonuses: { atk: 8 }, effects: ["perfect_balance"], source: "exploration" },
  "Leviathan's Folly": { weaponCategory: "one_handed", damageType: "piercing", slot: "mainhand", tier: 5, bonuses: { atk: 8 }, effects: ["blood_debt"], source: "world_boss" },
  Crownsplitter: { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 5, bonuses: { atk: 8 }, effects: ["overwhelming_force"], source: "ancient_vault" },
  "Whisper of Ash": { weaponCategory: "one_handed", damageType: "piercing", slot: "mainhand", tier: 5, bonuses: { atk: 6, magic: 2 }, effects: ["rivers_favor"], source: "secret_quest" },

  "Bulwark of Ages": { weaponCategory: "shield", slot: "offhand", tier: 5, bonuses: { def: 8 }, effects: ["unbreakable"], source: "world_boss" },
  "Eclipse Guard": { weaponCategory: "shield", slot: "offhand", tier: 5, bonuses: { def: 6, magic: 2 }, effects: ["spell_echo"], source: "dungeon" },
  "Last Bastion": { weaponCategory: "shield", slot: "offhand", tier: 5, bonuses: { def: 8 }, effects: ["last_stand"], source: "quest" },
  "Iron Promise": { weaponCategory: "shield", slot: "offhand", tier: 5, bonuses: { def: 7 }, effects: ["perfect_balance"], source: "contract" },
  "King's Wall": { weaponCategory: "shield", slot: "offhand", tier: 5, bonuses: { def: 8 }, effects: ["kingslayer"], source: "exploration" },

  "Crown of Embers": { slot: "helmet", tier: 5, bonuses: { magic: 8 }, effects: ["rivers_favor"], source: "quest" },
  "Helm of Silent Stars": { slot: "helmet", tier: 5, bonuses: { def: 8 }, effects: ["iron_will"], source: "dungeon" },
  "Warden's Vigil": { slot: "helmet", tier: 5, bonuses: { def: 8 }, effects: ["hunters_instinct"], source: "contract" },
  "Ashen Halo": { slot: "helmet", tier: 5, bonuses: { magic: 8 }, effects: ["spell_echo"], source: "world_boss" },
  "The Empty Crown": { slot: "helmet", tier: 5, bonuses: { def: 7 }, effects: ["last_stand"], source: "exploration" },

  "Heartforge Plate": { armorWeight: "heavy", slot: "chest", tier: 5, bonuses: { def: 8 }, effects: ["unbreakable"], source: "dungeon" },
  "Mantle of the Last King": { armorWeight: "heavy", slot: "chest", tier: 5, bonuses: { def: 7, agility: 1 }, effects: ["perfect_balance"], source: "quest" },
  "Ashwalker Harness": { armorWeight: "heavy", slot: "chest", tier: 5, bonuses: { def: 8 }, effects: ["blood_debt"], source: "contract" },
  "Starwoven Vestments": { armorWeight: "light", slot: "chest", tier: 5, bonuses: { magic: 8 }, effects: ["spell_echo"], source: "world_boss" },
  "Bastion Eternal": { slot: "chest", tier: 5, bonuses: { def: 8 }, effects: ["last_stand"], source: "ancient_vault" },

  // ---- Legendary Gloves ----
  "Bloodbound Grips": { slot: "gloves", tier: 5, bonuses: { atk: 8 }, effects: ["blood_debt"], source: "world_boss" },
  "Hands of the Seventh Duel": { slot: "gloves", tier: 5, bonuses: { atk: 7, accuracy: 1 }, effects: ["master_duelist"], source: "arena" },
  "Emberfist Gauntlets": { slot: "gloves", tier: 5, bonuses: { atk: 8 }, effects: ["momentum"], source: "ancient_vault" },
  "Winter's Grasp": { slot: "gloves", tier: 5, bonuses: { def: 8 }, effects: ["iron_will"], source: "dungeon" },
  "Riverwoven Handwraps": { slot: "gloves", tier: 5, bonuses: { magic: 6, def: 2 }, effects: ["rivers_favor"], source: "hidden_quest" },

  // ---- Legendary Boots ----
  "Horizon Walkers": { slot: "boots", tier: 5, bonuses: { def: 8 }, effects: ["hunters_instinct"], source: "exploration" },
  "King's Last March": { slot: "boots", tier: 5, bonuses: { def: 6, health: 2 }, effects: ["last_stand"], source: "quest" },
  "Silent Crossing": { slot: "boots", tier: 5, bonuses: { agility: 3, def: 5 }, effects: ["perfect_balance"], source: "hidden_dungeon" },
  Stormstriders: { slot: "boots", tier: 5, bonuses: { def: 6, magic: 2 }, effects: ["iron_will"], source: "world_boss" },
  "Ashen Footfalls": { slot: "boots", tier: 5, bonuses: { def: 8 }, effects: ["momentum"], source: "contract" },

  // ---- Legendary Rings ----
  "Ring of Endless Resolve": { slot: "rings", tier: 5, bonuses: { def: 8 }, effects: ["unbreakable"], source: "ancient_vault" },
  "Sovereign's Accord": { slot: "rings", tier: 5, bonuses: { health: 6, def: 2 }, effects: ["perfect_balance"], source: "quest" },
  "Crimson Covenant": { slot: "rings", tier: 5, bonuses: { atk: 8 }, effects: ["blood_debt"], source: "world_boss" },
  "Whispering Circle": { slot: "rings", tier: 5, bonuses: { magic: 8 }, effects: ["spell_echo"], source: "exploration" },
  "The Ninth Seal": { slot: "rings", tier: 5, bonuses: { magic: 6, health: 2 }, effects: ["rivers_favor"], source: "secret_quest" },

  // ---- Legendary Necklaces ----
  "Chain of Forgotten Kings": { slot: "necklace", tier: 5, bonuses: { def: 8 }, effects: ["kingslayer"], source: "ancient_vault" },
  "Heart of the Phoenix": { slot: "necklace", tier: 5, bonuses: { magic: 8 }, effects: ["last_stand"], source: "world_boss" },
  "Pendant of Silent Waters": { slot: "necklace", tier: 5, bonuses: { magic: 8 }, effects: ["rivers_favor"], source: "hidden_quest" },
  "Warlord's Medal": { slot: "necklace", tier: 5, bonuses: { atk: 8 }, effects: ["hunters_instinct"], source: "arena" },
  "The Broken Compass": { slot: "necklace", tier: 5, bonuses: { accuracy: 3, atk: 5 }, effects: ["perfect_balance"], source: "exploration" },

  // ---- Legendary Cloaks ----
  "Nightfall Mantle": { slot: "cloak", tier: 5, bonuses: { def: 6, magic: 2 }, effects: ["spell_echo"], source: "dungeon" },
  "Cloak of the First Hunt": { slot: "cloak", tier: 5, bonuses: { agility: 3, def: 5 }, effects: ["hunters_instinct"], source: "exploration" },
  "Banner of No Kingdom": { slot: "cloak", tier: 5, bonuses: { def: 8 }, effects: ["last_stand"], source: "quest" },
  "Veil of Falling Stars": { slot: "cloak", tier: 5, bonuses: { magic: 8 }, effects: ["rivers_favor"], source: "world_boss" },
  "The Wanderer's Horizon": { slot: "cloak", tier: 5, bonuses: { def: 6, speed: 1, health: 1 }, effects: ["momentum"], source: "hidden_dungeon" },

  // ---- Legendary Trinkets ----
  "Coin of the Last Emperor": { slot: "trinkets", tier: 5, bonuses: { health: 8 }, effects: ["perfect_balance"], source: "ancient_vault" },
  "The Black Feather": { slot: "trinkets", tier: 5, bonuses: { atk: 6, health: 2 }, effects: ["hunters_instinct"], source: "exploration" },
  "Everburning Ember": { slot: "trinkets", tier: 5, bonuses: { magic: 8 }, effects: ["spell_echo"], source: "world_boss" },
  "Oathstone Fragment": { slot: "trinkets", tier: 5, bonuses: { def: 6, magic: 2 }, effects: ["unbreakable"], source: "hidden_quest" },
  "Echo of the First Bell": { slot: "trinkets", tier: 5, bonuses: { magic: 8 }, effects: ["rivers_favor"], source: "ancient_vault" },
  "Soldier's Final Letter": { slot: "trinkets", tier: 5, bonuses: { atk: 8 }, effects: ["last_stand"], source: "quest" },
  "Glass Eye of the Watcher": { slot: "trinkets", tier: 5, bonuses: { magic: 6, accuracy: 1, atk: 1 }, effects: ["kingslayer"], source: "dungeon" },
  "Ashes of Victory": { slot: "trinkets", tier: 5, bonuses: { atk: 8 }, effects: ["blood_debt"], source: "arena" },

  // ---- Mythic (tier 6) items ----
  // Same Title Case / no-article naming departure as Legendary, one step
  // further up. "hidden_temple" joins the Legendary batch's narrative
  // source labels (world_boss, dungeon, quest, ancient_vault, secret_quest)
  // — still safe, since COMBAT_LOOT_POOL/REGIONAL_LOOT_POOL/LOOT_BY_TIER
  // all clamp their lookups to tiers 1-4, so tier 6 is exactly as inert to
  // the generic loot systems as tier 5 already is.
  Eclipse: { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 6, bonuses: { atk: 10 }, effects: ["execution_protocol"], source: "world_boss" },
  "River's End": { weaponCategory: "wand_focus", damageType: "blunt", slot: "mainhand", tier: 6, bonuses: { magic: 10 }, effects: ["twin_rivers"], source: "hidden_temple" },
  Sovereign: { weaponCategory: "one_handed", slot: "mainhand", tier: 6, bonuses: { atk: 9 }, effects: ["living_steel"], source: "ancient_vault" },
  "Night Requiem": { weaponCategory: "one_handed", slot: "mainhand", tier: 6, bonuses: { atk: 8, magic: 2 }, effects: ["temporal_echo"], source: "secret_quest" },
  Ashmaker: { weaponCategory: "one_handed", damageType: "blunt", slot: "mainhand", tier: 6, bonuses: { atk: 10 }, effects: ["second_wind"], source: "world_boss" },

  "Aegis Eternal": { weaponCategory: "shield", slot: "offhand", tier: 6, bonuses: { def: 10 }, effects: ["guardian_spirit"], source: "ancient_vault" },
  "Mirror of Rivers": { weaponCategory: "shield", slot: "offhand", tier: 6, bonuses: { def: 8, magic: 2 }, effects: ["adaptive_ward"], source: "hidden_temple" },
  "Bastion Prime": { weaponCategory: "shield", slot: "offhand", tier: 6, bonuses: { def: 9 }, effects: ["living_steel"], source: "quest" },

  "Crown of Horizons": { slot: "helmet", tier: 6, bonuses: { speed: 3, health: 7 }, effects: ["master_strategist"], source: "quest" },
  "Mindfire Circlet": { slot: "helmet", tier: 6, bonuses: { magic: 10 }, effects: ["arcane_overflow"], source: "world_boss" },
  "Helm of Endless Resolve": { slot: "helmet", tier: 6, bonuses: { def: 9 }, effects: ["guardian_spirit"], source: "ancient_vault" },

  "Eternity Plate": { armorWeight: "heavy", slot: "chest", tier: 6, bonuses: { def: 10 }, effects: ["living_steel"], source: "dungeon" },
  "Vestments of the River Sage": { armorWeight: "light", slot: "chest", tier: 6, bonuses: { magic: 10 }, effects: ["conduit_mastery"], source: "hidden_temple" },
  "Mantle of the Unyielding": { armorWeight: "heavy", slot: "chest", tier: 6, bonuses: { def: 8, health: 2 }, effects: ["soul_leech"], source: "quest" },

  // ---- Mythic Gloves ----
  // Two more narrative source labels join this batch ("arena_champion",
  // distinct from Legendary's plain "arena"; "ancient_temple", distinct
  // from "ancient_vault") — still inert to the generic loot pools for the
  // same tier-clamp reason noted above.
  "Hands of the First Duelist": { slot: "gloves", tier: 6, bonuses: { atk: 10 }, effects: ["perfect_timing"], source: "arena_champion" },
  "Lifebinder Grips": { slot: "gloves", tier: 6, bonuses: { atk: 8, health: 2 }, effects: ["soul_leech"], source: "ancient_vault" },
  "Voidwoven Gloves": { slot: "gloves", tier: 6, bonuses: { magic: 10 }, effects: ["temporal_echo"], source: "hidden_temple" },

  // ---- Mythic Boots ----
  "Horizon Tread": { slot: "boots", tier: 6, bonuses: { speed: 3, health: 7 }, effects: ["master_strategist"], source: "exploration" },
  "Riverstep Sandals": { slot: "boots", tier: 6, bonuses: { magic: 8, def: 2 }, effects: ["conduit_mastery"], source: "secret_quest" },
  "Boots of the Unbroken Path": { slot: "boots", tier: 6, bonuses: { def: 10 }, effects: ["guardian_spirit"], source: "world_boss" },

  // ---- Mythic Rings ----
  "Ouroboros Band": { slot: "rings", tier: 6, bonuses: { magic: 10 }, effects: ["twin_rivers"], source: "ancient_temple" },
  "Ring of the Final Victor": { slot: "rings", tier: 6, bonuses: { atk: 10 }, effects: ["execution_protocol"], source: "arena_champion" },
  "Infinite Sigil": { slot: "rings", tier: 6, bonuses: { health: 8, def: 2 }, effects: ["living_steel"], source: "ancient_vault" },

  // ---- Mythic Necklaces ----
  "Worldheart Pendant": { slot: "necklace", tier: 6, bonuses: { health: 10 }, effects: ["soul_leech"], source: "hidden_temple" },
  "Chain of Endless Dawn": { slot: "necklace", tier: 6, bonuses: { magic: 8, def: 2 }, effects: ["arcane_overflow"], source: "world_boss" },

  // ---- Mythic Cloaks ----
  "Veil of Forgotten Skies": { slot: "cloak", tier: 6, bonuses: { def: 8, magic: 2 }, effects: ["adaptive_ward"], source: "ancient_vault" },
  "Mantle of the Last Horizon": { slot: "cloak", tier: 6, bonuses: { speed: 3, health: 7 }, effects: ["master_strategist"], source: "exploration" },

  // ---- Mythic Trinkets ----
  "Hourglass of the Wanderer": { slot: "trinkets", tier: 6, bonuses: { health: 10 }, effects: ["temporal_echo"], source: "hidden_temple" },
  "Heart of the Worldforge": { slot: "trinkets", tier: 6, bonuses: { def: 8, magic: 2 }, effects: ["living_steel"], source: "world_boss" },
  "The Thirteenth Coin": { slot: "trinkets", tier: 6, bonuses: { magic: 10 }, effects: ["perfect_timing"], source: "secret_quest" },

  // ---- Artifact (tier 7) items ----
  // One tier above Mythic — the source table gave every row's Stats
  // column as "Variable" rather than a fixed number, so the bonus splits
  // below are a judgment call: ITEM_TIER_BONUS[7] (12) as a single stat
  // where the passive doesn't obviously favor a secondary stat, or a
  // 10/2-style split leaning toward whichever stat the passive plays into
  // (e.g. magic for the two mage-flavored passives). Same Title Case /
  // no-article naming as Legendary and Mythic, and a new round of
  // narrative source labels (hidden_vault, ancient_titan, forgotten_library,
  // lost_capital, ancient_fortress, hidden_river_shrine, legendary_quest,
  // puzzle_dungeon, hidden_archive, secret_encounter) — still functionally
  // inert to the generic loot systems, same tier-1-4 clamp as every prior
  // tier above Masterwork. All 15 Artifact effects are represented here,
  // including the 3 that are currently inert in combat (Immutable,
  // Fatewoven, Titan's Endurance) — consistent with how inert Legendary/
  // Mythic effects (Iron Will, Unbreakable, Overwhelming Force, Second
  // Wind) were still given real items to carry them.
  "The Hollow Blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 7, bonuses: { atk: 12 }, effects: ["echoing_arsenal"], source: "hidden_vault" },
  Worldrender: { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 7, bonuses: { atk: 12 }, effects: ["master_of_arms"], source: "ancient_titan" },
  "The Nameless Staff": { weaponCategory: "staff", damageType: "blunt", slot: "mainhand", tier: 7, bonuses: { magic: 12 }, effects: ["arcane_convergence"], source: "forgotten_library" },

  "Aegis of the Last Wall": { weaponCategory: "shield", slot: "offhand", tier: 7, bonuses: { def: 12 }, effects: ["mirror_soul"], source: "world_boss" },

  "The Crown Without a King": { slot: "helmet", tier: 7, bonuses: { health: 12 }, effects: ["battle_scholar"], source: "lost_capital" },

  "Armor of the First Sentinel": { slot: "chest", tier: 7, bonuses: { def: 12 }, effects: ["titans_endurance"], source: "ancient_fortress" },

  "Gloves of the Empty Throne": { slot: "gloves", tier: 7, bonuses: { atk: 10, def: 2 }, effects: ["fatewoven"], source: "secret_quest" },

  "Steps Between Worlds": { slot: "boots", tier: 7, bonuses: { def: 10, speed: 1, health: 1 }, effects: ["world_walker"], source: "ancient_temple" },

  "Ring of Endless Rivers": { slot: "rings", tier: 7, bonuses: { magic: 12 }, effects: ["conduit_ascendant"], source: "hidden_river_shrine" },
  "The Ouroboros Loop": { slot: "rings", tier: 7, bonuses: { magic: 12 }, effects: ["river_harmony"], source: "world_boss" },

  "Chain of the Unforgotten": { slot: "necklace", tier: 7, bonuses: { health: 12 }, effects: ["living_legacy"], source: "legendary_quest" },

  "Mantle of Immutable Night": { slot: "cloak", tier: 7, bonuses: { def: 12 }, effects: ["immutable"], source: "ancient_vault" },

  "Pocket of Holding": { slot: "trinkets", tier: 7, bonuses: { health: 12 }, effects: ["dual_focus"], source: "puzzle_dungeon" },
  "Chronicle of Every Victory": { slot: "trinkets", tier: 7, bonuses: { atk: 8, def: 4 }, effects: ["perfect_recall"], source: "hidden_archive" },
  "The Empty Palm": { slot: "trinkets", tier: 7, bonuses: { atk: 12 }, effects: ["empty_hand"], source: "secret_encounter" },

  // ---- Divine Regalia (tier 8) — Regalia of the First Bloom (Aelthyr) ----
  // A new tier above Artifact: one full 6-piece set per god, each piece a
  // named artifact with its own item-level passive on top of the set's
  // shared 2/4/6pc bonuses (SETS["Regalia of the First Bloom"] in
  // data/sets.js). Still functionally inert to the generic loot systems,
  // same tier-1-4 clamp as every other tier above Masterwork. Source isn't
  // broken out per-piece the way Legendary/Mythic/Artifact items were —
  // these are presented as a cohesive drop set, so "monster" (the same
  // convention every earlier gear SET used) covers all six.
  "Dawnbloom Branch": { weaponCategory: "staff", damageType: "blunt", slot: "mainhand", tier: 8, bonuses: { magic: 10, health: 6 }, effects: ["living_current"], source: "devotion_quest", set: "Regalia of the First Bloom" },
  "Verdant Aegis": { weaponCategory: "shield", slot: "offhand", tier: 8, bonuses: { def: 10, health: 6 }, effects: ["rooted_resolve"], source: "devotion_quest", set: "Regalia of the First Bloom" },
  "Raiment of Endless Spring": { armorWeight: "light", slot: "chest", tier: 8, bonuses: { health: 12, magic: 4 }, effects: ["flourishing_soul"], source: "devotion_quest", set: "Regalia of the First Bloom" },
  "Ring of Verdant Promise": { slot: "rings", tier: 8, bonuses: { magic: 8, health: 8 }, effects: ["seedbearer"], source: "devotion_quest", set: "Regalia of the First Bloom" },
  "Sandals of Living Roots": { slot: "boots", tier: 8, bonuses: { def: 8, health: 8 }, effects: ["natures_persistence"], source: "devotion_quest", set: "Regalia of the First Bloom" },
  "Seed of First Dawn": { slot: "trinkets", tier: 8, bonuses: { health: 10, magic: 6 }, effects: ["endless_bloom"], source: "devotion_quest", set: "Regalia of the First Bloom" },

  // ---- Divine Regalia (tier 8) — Regalia of the Final Veil (Mortasha) ----
  "Lantern of Quiet Passage": { weaponCategory: "wand_focus", damageType: "blunt", slot: "mainhand", tier: 8, bonuses: { magic: 16 }, effects: ["gentle_crossing"], source: "devotion_quest", set: "Regalia of the Final Veil" },
  "Veil of the Ferryman": { weaponCategory: "shield", slot: "offhand", tier: 8, bonuses: { def: 10, magic: 6 }, effects: ["between_worlds"], source: "devotion_quest", set: "Regalia of the Final Veil" },
  "Vestments of Silent Repose": { armorWeight: "light", slot: "chest", tier: 8, bonuses: { def: 12, magic: 4 }, effects: ["rest_eternal"], source: "devotion_quest", set: "Regalia of the Final Veil" },
  "Ring of Last Breath": { slot: "rings", tier: 8, bonuses: { magic: 8, health: 8 }, effects: ["passing_whisper"], source: "devotion_quest", set: "Regalia of the Final Veil" },
  "Gravewalker's Sandals": { slot: "boots", tier: 8, bonuses: { def: 8, speed: 3, health: 5 }, effects: ["calm_beyond_fear"], source: "devotion_quest", set: "Regalia of the Final Veil" },
  "Coin of the Ferryman": { slot: "trinkets", tier: 8, bonuses: { health: 10, magic: 6 }, effects: ["soul_ledger"], source: "devotion_quest", set: "Regalia of the Final Veil" },

  // ---- Divine Regalia (tier 8) — Regalia of the Woven Thread (Veylana) ----
  "Loom of Destinies": { weaponCategory: "wand_focus", damageType: "blunt", slot: "mainhand", tier: 8, bonuses: { magic: 16 }, effects: ["foreseen_strike"], source: "devotion_quest", set: "Regalia of the Woven Thread" },
  "Threadkeeper's Spindle": { weaponCategory: "shield", slot: "offhand", tier: 8, bonuses: { def: 10, magic: 6 }, effects: ["redirected_fate"], source: "devotion_quest", set: "Regalia of the Woven Thread" },
  "Robes of the Infinite Tapestry": { armorWeight: "light", slot: "chest", tier: 8, bonuses: { magic: 10, def: 6 }, effects: ["threads_intertwined"], source: "devotion_quest", set: "Regalia of the Woven Thread" },
  "Ring of Unbroken Consequence": { slot: "rings", tier: 8, bonuses: { health: 8, magic: 8 }, effects: ["every_choice_matters"], source: "devotion_quest", set: "Regalia of the Woven Thread" },
  "Boots of the Hidden Path": { slot: "boots", tier: 8, bonuses: { def: 8, speed: 3, health: 5 }, effects: ["guided_footsteps"], source: "devotion_quest", set: "Regalia of the Woven Thread" },
  "Silver Thread of Veylana": { slot: "trinkets", tier: 8, bonuses: { magic: 16 }, effects: ["weavers_insight"], source: "devotion_quest", set: "Regalia of the Woven Thread" },

  // ---- Divine Regalia (tier 8) — Regalia of the Crimson Vanguard (Kar'Mhal) ----
  "Warfather's Edge": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 8, bonuses: { atk: 12, def: 4 }, effects: ["worthy_challenge"], source: "devotion_quest", set: "Regalia of the Crimson Vanguard" },
  "Bulwark of Champions": { weaponCategory: "shield", slot: "offhand", tier: 8, bonuses: { def: 12, atk: 4 }, effects: ["unbroken_line"], source: "devotion_quest", set: "Regalia of the Crimson Vanguard" },
  "Armor of the First Legion": { slot: "chest", tier: 8, bonuses: { def: 12, health: 4 }, effects: ["battle_tempered"], source: "devotion_quest", set: "Regalia of the Crimson Vanguard" },
  "Ring of Conquest": { slot: "rings", tier: 8, bonuses: { atk: 10, health: 6 }, effects: ["victors_momentum"], source: "devotion_quest", set: "Regalia of the Crimson Vanguard" },
  "Gauntlets of the Unyielding": { slot: "gloves", tier: 8, bonuses: { atk: 10, def: 6 }, effects: ["clash_of_steel"], source: "devotion_quest", set: "Regalia of the Crimson Vanguard" },
  "General's Standard": { slot: "trinkets", tier: 8, bonuses: { atk: 8, def: 8 }, effects: ["rally_the_line"], source: "devotion_quest", set: "Regalia of the Crimson Vanguard" },

  // ---- Divine Regalia (tier 8) — Regalia of the Endless Archive (Ithrien) ----
  "Codex of Infinite Horizons": { weaponCategory: "wand_focus", damageType: "blunt", slot: "mainhand", tier: 8, bonuses: { magic: 12, speed: 1, health: 3 }, effects: ["endless_study"], source: "devotion_quest", set: "Regalia of the Endless Archive" },
  "Librarian's Ward": { weaponCategory: "shield", slot: "offhand", tier: 8, bonuses: { def: 10, magic: 6 }, effects: ["prepared_response"], source: "devotion_quest", set: "Regalia of the Endless Archive" },
  "Vestments of the First Scholar": { armorWeight: "light", slot: "chest", tier: 8, bonuses: { magic: 16 }, effects: ["expanding_mind"], source: "devotion_quest", set: "Regalia of the Endless Archive" },
  "Ring of Boundless Inquiry": { slot: "rings", tier: 8, bonuses: { health: 8, magic: 8 }, effects: ["eureka"], source: "devotion_quest", set: "Regalia of the Endless Archive" },
  "Gloves of Careful Script": { slot: "gloves", tier: 8, bonuses: { accuracy: 3, def: 8, atk: 5 }, effects: ["precision_formula"], source: "devotion_quest", set: "Regalia of the Endless Archive" },
  "Scholar's Seal": { slot: "trinkets", tier: 8, bonuses: { magic: 16 }, effects: ["archive_eternal"], source: "devotion_quest", set: "Regalia of the Endless Archive" },

  // ---- Divine Regalia (tier 8) — Regalia of the Eternal Heart (Seressa) ----
  "Roseheart Scepter": { weaponCategory: "wand_focus", damageType: "blunt", slot: "mainhand", tier: 8, bonuses: { magic: 10, health: 6 }, effects: ["compassions_grace"], source: "devotion_quest", set: "Regalia of the Eternal Heart" },
  "Heartward Embrace": { weaponCategory: "shield", slot: "offhand", tier: 8, bonuses: { def: 10, magic: 6 }, effects: ["shared_burden"], source: "devotion_quest", set: "Regalia of the Eternal Heart" },
  "Vestments of Boundless Devotion": { armorWeight: "light", slot: "chest", tier: 8, bonuses: { health: 12, magic: 4 }, effects: ["unwavering_devotion"], source: "devotion_quest", set: "Regalia of the Eternal Heart" },
  "Ring of Sacred Vows": { slot: "rings", tier: 8, bonuses: { health: 8, magic: 8 }, effects: ["faithful_heart"], source: "devotion_quest", set: "Regalia of the Eternal Heart" },
  "Cloak of Gentle Light": { slot: "cloak", tier: 8, bonuses: { def: 13, agility: 3 }, effects: ["calming_presence"], source: "devotion_quest", set: "Regalia of the Eternal Heart" },
  "Bloom of Devotion": { slot: "trinkets", tier: 8, bonuses: { health: 16 }, effects: ["love_endures"], source: "devotion_quest", set: "Regalia of the Eternal Heart" },

  // ---- Divine Regalia (tier 8) — Regalia of the Laughing Gale (Nystros) ----
  "Trickster's Cane": { weaponCategory: "wand_focus", damageType: "blunt", slot: "mainhand", tier: 8, bonuses: { magic: 16 }, effects: ["loaded_dice"], source: "devotion_quest", set: "Regalia of the Laughing Gale" },
  "Coincatcher's Buckler": { weaponCategory: "shield", slot: "offhand", tier: 8, bonuses: { def: 10, magic: 6 }, effects: ["fortunes_favor"], source: "devotion_quest", set: "Regalia of the Laughing Gale" },
  "Garments of the Wandering Breeze": { slot: "chest", tier: 8, bonuses: { def: 16 }, effects: ["winds_of_change"], source: "devotion_quest", set: "Regalia of the Laughing Gale" },
  "Ring of Lucky Misfortune": { slot: "rings", tier: 8, bonuses: { magic: 8, health: 8 }, effects: ["unlikely_outcome"], source: "devotion_quest", set: "Regalia of the Laughing Gale" },
  "Boots of the Wandering Wind": { slot: "boots", tier: 8, bonuses: { def: 8, speed: 3, health: 5 }, effects: ["never_where_expected"], source: "devotion_quest", set: "Regalia of the Laughing Gale" },
  "Gambler's Coin": { slot: "trinkets", tier: 8, bonuses: { health: 10, magic: 6 }, effects: ["double_or_nothing"], source: "devotion_quest", set: "Regalia of the Laughing Gale" },

  // ---- Divine Regalia (tier 8) — Regalia of the Eternal Bastion (Xalaxar) ----
  // "Ageless Bulwark" replaces the source text's "Bulwark of Ages" — that
  // exact name is already taken by an existing Legendary-tier offhand item
  // (js/data/items.js, tier 5, "unbreakable"), and ITEM_DEFS keys must be
  // unique.
  "Foundation's Hammer": { weaponCategory: "one_handed", damageType: "blunt", slot: "mainhand", tier: 8, bonuses: { atk: 10, def: 6 }, effects: ["stones_patience"], source: "devotion_quest", set: "Regalia of the Eternal Bastion" },
  "Ageless Bulwark": { weaponCategory: "shield", slot: "offhand", tier: 8, bonuses: { def: 12, health: 4 }, effects: ["unyielding_wall"], source: "devotion_quest", set: "Regalia of the Eternal Bastion" },
  "Stonewarden Plate": { armorWeight: "heavy", slot: "chest", tier: 8, bonuses: { def: 12, health: 4 }, effects: ["bedrock"], source: "devotion_quest", set: "Regalia of the Eternal Bastion" },
  "Ring of Immutable Law": { slot: "rings", tier: 8, bonuses: { def: 10, health: 6 }, effects: ["ordered_mind"], source: "devotion_quest", set: "Regalia of the Eternal Bastion" },
  "Stillwarden Greaves": { slot: "boots", tier: 8, bonuses: { def: 10, health: 6 }, effects: ["grounded"], source: "devotion_quest", set: "Regalia of the Eternal Bastion" },
  "Keystone of Endurance": { slot: "trinkets", tier: 8, bonuses: { def: 8, health: 8 }, effects: ["lasting_foundation"], source: "devotion_quest", set: "Regalia of the Eternal Bastion" },

  // ---- Divine Regalia (tier 8) — Regalia of the Endless Horizon (Aethyra) ----
  "Galecaller": { weaponCategory: "one_handed", slot: "mainhand", tier: 8, bonuses: { atk: 10, magic: 6 }, effects: ["momentum_unbound"], source: "devotion_quest", set: "Regalia of the Endless Horizon" },
  "Wayfinder's Compass": { weaponCategory: "shield", slot: "offhand", tier: 8, bonuses: { def: 10, accuracy: 2, atk: 4 }, effects: ["open_road"], source: "devotion_quest", set: "Regalia of the Endless Horizon" },
  "Mantle of Wandering Skies": { armorWeight: "heavy", slot: "chest", tier: 8, bonuses: { def: 10, magic: 6 }, effects: ["unbound_spirit"], source: "devotion_quest", set: "Regalia of the Endless Horizon" },
  "Ring of Far Horizons": { slot: "rings", tier: 8, bonuses: { speed: 3, magic: 8, health: 5 }, effects: ["wanderers_reward"], source: "devotion_quest", set: "Regalia of the Endless Horizon" },
  "Windstep Boots": { slot: "boots", tier: 8, bonuses: { def: 10, speed: 2, health: 4 }, effects: ["swift_passage"], source: "devotion_quest", set: "Regalia of the Endless Horizon" },
  "Feather of the First Wind": { slot: "trinkets", tier: 8, bonuses: { speed: 3, magic: 6, health: 7 }, effects: ["trailblazer"], source: "devotion_quest", set: "Regalia of the Endless Horizon" },

  // ---- Divine Regalia (tier 8) — Regalia of the Eternal Forge (Pyreith) ----
  "Forgefather's Hammer": { weaponCategory: "one_handed", damageType: "blunt", slot: "mainhand", tier: 8, bonuses: { atk: 10, magic: 6 }, effects: ["tempered_steel"], source: "devotion_quest", set: "Regalia of the Eternal Forge" },
  "Forgeguard Buckler": { weaponCategory: "shield", slot: "offhand", tier: 8, bonuses: { def: 10, atk: 6 }, effects: ["reinforced"], source: "devotion_quest", set: "Regalia of the Eternal Forge" },
  "Forge Master's Apron": { slot: "chest", tier: 8, bonuses: { def: 10, health: 6 }, effects: ["crafted_perfection"], source: "devotion_quest", set: "Regalia of the Eternal Forge" },
  "Ring of Endless Labor": { slot: "rings", tier: 8, bonuses: { atk: 8, health: 8 }, effects: ["work_refines"], source: "devotion_quest", set: "Regalia of the Eternal Forge" },
  "Smith's Grasp": { slot: "gloves", tier: 8, bonuses: { atk: 10, def: 6 }, effects: ["master_craftsman"], source: "devotion_quest", set: "Regalia of the Eternal Forge" },
  "Embercore": { slot: "trinkets", tier: 8, bonuses: { magic: 16 }, effects: ["living_forge"], source: "devotion_quest", set: "Regalia of the Eternal Forge" },

  // ---- Divine Regalia (tier 8) — Regalia of the Endless Tide (Aqualis) ----
  "Tidecaller": { weaponCategory: "wand_focus", damageType: "blunt", slot: "mainhand", tier: 8, bonuses: { magic: 10, health: 6 }, effects: ["flowing_waters"], source: "devotion_quest", set: "Regalia of the Endless Tide" },
  "Shell of the Deep": { weaponCategory: "shield", slot: "offhand", tier: 8, bonuses: { def: 10, health: 6 }, effects: ["cleansing_current"], source: "devotion_quest", set: "Regalia of the Endless Tide" },
  "Vestments of the Endless Sea": { armorWeight: "light", slot: "chest", tier: 8, bonuses: { def: 10, magic: 6 }, effects: ["adaptive_tide"], source: "devotion_quest", set: "Regalia of the Endless Tide" },
  "Ring of Gentle Rain": { slot: "rings", tier: 8, bonuses: { magic: 8, health: 8 }, effects: ["mercys_gift"], source: "devotion_quest", set: "Regalia of the Endless Tide" },
  "Sandals of the River": { slot: "boots", tier: 8, bonuses: { def: 8, magic: 8 }, effects: ["patient_current"], source: "devotion_quest", set: "Regalia of the Endless Tide" },
  "Pearl of Serenity": { slot: "trinkets", tier: 8, bonuses: { health: 10, magic: 6 }, effects: ["calm_waters"], source: "devotion_quest", set: "Regalia of the Endless Tide" },

  // ---- Divine Regalia (tier 8) — Regalia of the Eternal Hour (Chronaeus) ----
  "Epochkeeper": { weaponCategory: "wand_focus", damageType: "blunt", slot: "mainhand", tier: 8, bonuses: { magic: 16 }, effects: ["borrowed_seconds"], source: "devotion_quest", set: "Regalia of the Eternal Hour" },
  "Chronal Dial": { weaponCategory: "shield", slot: "offhand", tier: 8, bonuses: { def: 16 }, effects: ["timeless_guard"], source: "devotion_quest", set: "Regalia of the Eternal Hour" },
  "Robes of Endless Record": { armorWeight: "light", slot: "chest", tier: 8, bonuses: { magic: 16 }, effects: ["perfect_memory"], source: "devotion_quest", set: "Regalia of the Eternal Hour" },
  "Ring of Measured Fate": { slot: "rings", tier: 8, bonuses: { magic: 8, health: 8 }, effects: ["moment_preserved"], source: "devotion_quest", set: "Regalia of the Eternal Hour" },
  "Sandals of the Unbroken Path": { slot: "boots", tier: 8, bonuses: { def: 8, speed: 3, health: 5 }, effects: ["unhurried_step"], source: "devotion_quest", set: "Regalia of the Eternal Hour" },
  "Sands of the Last Hour": { slot: "trinkets", tier: 8, bonuses: { magic: 16 }, effects: ["hourglass_reserve"], source: "devotion_quest", set: "Regalia of the Eternal Hour" },

  // ---- Consumables — usable in or out of combat, consumed on use (see
  // useItem/applyConsumableEffect in engine/combat.js). Tiered 1-4 like
  // ordinary combat loot so they enter COMBAT_LOOT_POOL and drop naturally;
  // "tier" here is just which loot bucket they fall into, not an
  // equipment-bonus magnitude (bonuses stays empty).
  "a minor healing draught": { slot: "consumable", tier: 1, bonuses: {}, useEffect: { type: "heal", pct: 0.25 }, source: "monster" },
  "a healing tonic": { slot: "consumable", tier: 2, bonuses: {}, useEffect: { type: "heal", pct: 0.4 }, source: "monster" },
  "a vial of blessed water": { slot: "consumable", tier: 3, bonuses: {}, useEffect: { type: "heal", pct: 0.6 }, source: "monster" },
  "a phoenix-down elixir": { slot: "consumable", tier: 4, bonuses: {}, useEffect: { type: "heal", pct: 1.0 }, source: "monster" },

  // Shop-purchasable siblings of the above (see engine/shop.js) — same
  // tiers/pct, distinct names/source so the two pools (random combat loot
  // vs. reliably-buyable stock) stay separate rather than one item double-
  // dipping into both. No `region` tag: ordinary travel potions are
  // generic stock at any location with the "shop" service, not tied to a
  // nation the way gear/weapons often are. No tier 4 sibling — shop stock
  // tops out at tier 3, same as every other shop item; a full heal stays
  // a real (monster-drop) find.
  "a traveler's healing draught": { slot: "consumable", tier: 1, bonuses: {}, useEffect: { type: "heal", pct: 0.25 }, source: "shop" },
  "a physician's tonic": { slot: "consumable", tier: 2, bonuses: {}, useEffect: { type: "heal", pct: 0.4 }, source: "shop" },
  "a sealed vial of restorative draught": { slot: "consumable", tier: 3, bonuses: {}, useEffect: { type: "heal", pct: 0.6 }, source: "shop" },

  // A rare ritual find, not a normal potion — its `slot` deliberately
  // isn't "consumable", since it isn't usable via the plain 'use' command
  // (see useItem); it only means anything at the Sanctuary, via 'revive'
  // (see parser.js's cmdRevive), which consumes it on success. Enters the
  // same tier-4 monster loot pool as everything else that tier, so it's
  // rare the same way any tier-4 drop already is (Unique-only, low
  // dropChance) rather than needing its own bespoke rarity mechanic.
  "a shard of returning breath": { slot: "ritual", tier: 4, bonuses: {}, revives: true, source: "monster" },

  // ---- Companion gear: Hadrian Voric (data/hadrian.js) ----
  // Bound to Hadrian specifically — equipped directly into his
  // ally.equipment at recruitment rather than dropped or bought.
  // source: "companion" matches none of COMBAT_LOOT_POOL/
  // REGIONAL_LOOT_POOL/ARENA_LOOT_POOL/ARENA_CHAMPION_LOOT_POOL's own
  // source filters, so this gear can never enter a loot pool by accident.
  // Named passives (Crushing Impact/Stalwart/Brace/Armor Crack/
  // Surefooted/Executioner) are flavor labels — see data/hadrian.js's
  // header comment on why they aren't wired to new mechanics yet.
  "Bloodbound Champion's Maul": { weaponCategory: "two_handed", damageType: "blunt", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, source: "companion" },
  "Bloodbound Champion Helm": { slot: "helmet", tier: 3, bonuses: { def: 3 }, source: "companion" },
  "Bloodbound Champion Cuirass": { armorWeight: "heavy", slot: "chest", tier: 3, bonuses: { def: 3 }, source: "companion" },
  "Bloodbound Champion Gauntlets": { slot: "gloves", tier: 3, bonuses: { atk: 3 }, source: "companion" },
  "Bloodbound Champion Boots": { slot: "boots", tier: 3, bonuses: { def: 3 }, source: "companion" },
  "Crimson Champion's Sash": { slot: "cloak", tier: 3, bonuses: { atk: 2, agility: 1 }, source: "companion" },

  // ---- Legendary ascension: "The Bloodbound Champion's Regalia" ----
  // (data/hadrianquest.js's HADRIAN_ASCENSION_MAP, Hadrian's Personal
  // Quest "History's Sting") — swapped in wholesale on quest completion,
  // replacing the Superior-tier starting versions above rather than
  // upgrading them in place, so those base items still exist unchanged
  // for a playthrough that hasn't finished the quest yet. Named passives
  // (Unbroken Momentum/Steadfast Gaze/Iron Faith/Champion's Grip/
  // Grounded Resolve/Paid in Blood) and the 6pc set bonus are wired in
  // engine/companion.js, gated on all six pieces being equipped together
  // (see hasAscendedRegalia) — there's no partial 2pc/4pc state to model
  // since the ascension happens atomically, all six at once.
  "Ascended Bloodbound Champion's Maul": { weaponCategory: "two_handed", damageType: "blunt", slot: "mainhand", tier: 5, bonuses: { atk: 8 }, source: "companion" },
  "Ascended Bloodbound Champion Helm": { slot: "helmet", tier: 5, bonuses: { def: 7 }, source: "companion" },
  "Ascended Bloodbound Champion Cuirass": { armorWeight: "heavy", slot: "chest", tier: 5, bonuses: { def: 7 }, source: "companion" },
  "Ascended Bloodbound Champion Gauntlets": { slot: "gloves", tier: 5, bonuses: { atk: 8 }, source: "companion" },
  "Ascended Bloodbound Champion Boots": { slot: "boots", tier: 5, bonuses: { def: 7 }, source: "companion" },
  "Ascended Crimson Champion's Sash": { slot: "cloak", tier: 5, bonuses: { atk: 5, agility: 1, def: 2 }, source: "companion" },

  // ---- Companion Trinkets (Section 11.5) — fill Hadrian's two Trinket
  // slots for the first time, only on Personal Quest completion. ----
  "The Roll of the Ferratum": { slot: "trinkets", tier: 5, bonuses: { def: 3, health: 3 }, source: "companion" },
  "Astra Sa'Lahru's Broken Crest": { slot: "trinkets", tier: 5, bonuses: { atk: 4, def: 4 }, source: "companion" },

  // ---- Crafting system test samples (data/recipes.js, data/schematics.js,
  // data/gathering.js, engine/crafting.js) — a small, deliberately varied
  // set proving the structural pieces (both recipe-unlock paths, both
  // document types, three of the four stats with buff hooks, cleanse),
  // not final content; real recipe/schematic authoring is a separate,
  // parallel pass. `bonuses: {}` on every consumable/document below
  // matches every other consumable above — formatItemBonuses has no
  // null-guard for a missing `bonuses`, so every entry needs it even when
  // empty.
  "a minor fortifying draught": { slot: "consumable", tier: 1, bonuses: {}, useEffect: { type: "buff", stat: "def", amount: 3, turns: 3 }, source: "crafted" },
  "a clearwater tonic": { slot: "consumable", tier: 2, bonuses: {}, useEffect: { type: "cleanse", all: true }, source: "crafted" },
  "a kabal-ward elixir": { slot: "consumable", tier: 3, bonuses: {}, useEffect: { type: "buff", stat: "agi", amount: 5, turns: 3 }, source: "crafted" },
  "a bracing tincture": { slot: "consumable", tier: 1, bonuses: {}, useEffect: { type: "buff", stat: "atk", amount: 3, turns: 3 }, source: "crafted" },
  "a hawkeye elixir": { slot: "consumable", tier: 2, bonuses: {}, useEffect: { type: "buff", stat: "acc", amount: 4, turns: 3 }, source: "crafted" },
  "a swiftwater draught": { slot: "consumable", tier: 3, bonuses: {}, useEffect: { type: "buff", stat: "spd", amount: 5, turns: 3 }, source: "crafted" },
  "a reinforced field kit": { slot: "trinkets", tier: 2, bonuses: { def: 2 }, source: "crafted" },
  "a sharpened trail kit": { slot: "trinkets", tier: 2, bonuses: { accuracy: 2 }, source: "crafted" },

  // Injury System v0.2 (engine/state.js's INJURY_SLOT_DEFS, engine/
  // combat.js's applyRallyItemOnPlayer/applyInjuriesFromDowns) — two new
  // consumable effect types. Both are deliberately placeholder tier/price
  // (the item pass's job), same as every other not-yet-priced item
  // flagged that way in this file.
  // "smelling salts" is the spec's own placeholder name for v1's one
  // rally item (used BY an ally ON the downed player — see
  // resolveOneAllyAction/applyRallyItemOnPlayer — never self-cast).
  // `pct` is the spec's own default get-up amount (ceil(maxHealth*0.25)).
  // Shop + Apothecary recipe (data/recipes.js's smelling_salts), not
  // crafted-only (Tyler, 6 Nov) — recipes are Apothecary-only and neither
  // existing ally is one, so without a shop source most parties could
  // never actually rally a downed player. Tier 2 -> shopBuyPrice's
  // 20*tier^3 = 160 gold, the same price as a physician's tonic's 40%
  // heal; a rally back into the fight at 25% HP is worth at least that.
  // Both the price and tier are placeholders for the economy pass,
  // alongside the injury-cure costs (state.js's injuryCureCost).
  "smelling salts": { slot: "consumable", tier: 2, bonuses: {}, useEffect: { type: "rallyFromDowned", pct: 0.25 }, source: "shop" },
  // Apothecary field treatment (spec §7): turns one severe injury into a
  // minor one, never removes it, once per injury (state.injuries[].
  // fieldTreated), outside combat only. The spec names this category of
  // item "splints" in its own prose but never gives the consumable
  // itself a name — "a field splint kit" is THIS implementation's own
  // placeholder, not the spec's, pending the flavor/naming pass.
  "a field splint kit": { slot: "consumable", tier: 2, bonuses: {}, useEffect: { type: "injuryDowngrade" }, source: "crafted" },

  // Material — shop-purchasable, Thraekor only. Not "consumable" (there's
  // nothing to 'use' it for, only 'craft'/'gather' logic consumes it) and
  // not equipable gear either — `slot: "material"` is a new value, same
  // idea as "a shard of returning breath"'s "ritual" slot above: not in
  // EQUIP_SLOTS and not "consumable", so cmdEquip/cmdDismantle/cmdGive
  // all already fall through cleanly to their existing "not gear"
  // messages with no further changes needed (verified directly, not
  // assumed).
  "a vial of distilled ashroot": { slot: "material", tier: 2, bonuses: {}, region: "thraekor", source: "shop" },

  // Dungeon Delve supplies (data/dungeons.js) — ordinary travel gear, not
  // region-locked. Consumed automatically at dungeon entry (torches) or
  // per floor (rations) by engine/dungeon.js, never via 'use' — same
  // "material" slot reasoning as distilled ashroot above, just without
  // the region gate.
  "a torch": { slot: "material", tier: 1, bonuses: {}, source: "shop" },
  "a ration pack": { slot: "material", tier: 1, bonuses: {}, source: "shop" },

  // Recipe/schematic documents — deliberately slot: "document" (not
  // "consumable"), taught via the 'learn' command (parser.js), not 'use'.
  // teachesRecipe/teachesSchematic name the exact RECIPES/SCHEMATICS
  // unlock key 'learn' adds to state.knownRecipes/knownSchematics.
  "a stained page of Kabal apothecary notes": { slot: "document", tier: 3, bonuses: {}, teachesRecipe: "kabal_ward_recipe", source: "job" },
  "a smith's schematic for a reinforced field kit": { slot: "document", tier: 2, bonuses: {}, teachesSchematic: "field_kit_schematic", source: "job" },
  "a hunter's schematic for a sharpened trail kit": { slot: "document", tier: 2, bonuses: {}, teachesSchematic: "trail_kit_schematic", source: "shop" },
  // Same job-loot path as "a stained page of Kabal apothecary notes" above
  // — also added to LOOT_BY_TIER[3] (data/jobs.js) so it's actually
  // reachable, not just tagged source: "job" with nowhere to drop from.
  "a water-stained page of river-trade notes": { slot: "document", tier: 3, bonuses: {}, teachesRecipe: "swiftwater_recipe", source: "job" },

  // ---- Criminal Underworld (Gate 5B.8 equipment codex, v1) ----
  // 28 new-item proposals for the nine Criminal Underworld bandit/smuggler
  // identities (Street Ruffian through Bandit Warlord) — flat stat bonuses
  // only, no granted effects, per the codex's own item register (Section
  // 5). Not yet wired into any shop/drop/quest acquisition path — data
  // only, per the codex's own "this document does not register new items,
  // finalize loot drops, or modify live game data" authority boundary; the
  // nine BESTIARY entries that would equip these (and the enemy-equipment
  // system needed to let a creature wear them) are deferred until the
  // codex's referenced ability codes (H01-H23) are defined.
  "Sahrimori Alley Shiv": { weaponCategory: "dagger", damageType: "piercing", slot: "offhand", tier: 1, bonuses: { atk: 1 }, source: "monster" },
  "Sahrimori Veilknife": { weaponCategory: "dagger", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, source: "monster" },
  "Desert Fang Parrying Knife": { weaponCategory: "dagger", damageType: "piercing", slot: "offhand", tier: 3, bonuses: { atk: 2, def: 1 }, source: "monster" },
  "Underworld Threadcoat": { slot: "chest", tier: 3, bonuses: { atk: 1, def: 2 }, source: "monster" },
  "Smuggler's Dustcloak": { slot: "cloak", tier: 3, bonuses: { atk: 2, agility: 1 }, source: "monster" },
  "Duskfang Veilknife": { weaponCategory: "dagger", damageType: "piercing", slot: "mainhand", tier: 5, bonuses: { atk: 6 }, source: "enemy_gear" },
  "Sahrimori Reaver's Shiv": { weaponCategory: "dagger", damageType: "piercing", slot: "offhand", tier: 4, bonuses: { atk: 3, def: 1 }, source: "monster" },
  "Nightmarket Shadowcoat": { slot: "chest", tier: 5, bonuses: { atk: 2, def: 4 }, source: "enemy_gear" },
  "Veilrunner Mantle": { slot: "cloak", tier: 5, bonuses: { atk: 3, agility: 1, def: 1 }, source: "enemy_gear" },
  "Nightglass Fang": { weaponCategory: "dagger", damageType: "piercing", slot: "mainhand", tier: 6, bonuses: { atk: 8 }, source: "enemy_gear" },
  "Scorpion-Tail Shiv": { weaponCategory: "dagger", damageType: "piercing", slot: "offhand", tier: 5, bonuses: { atk: 4, def: 2 }, source: "enemy_gear" },
  "Black-Silk Executioner's Coat": { armorWeight: "light", slot: "chest", tier: 6, bonuses: { atk: 2, def: 4 }, source: "enemy_gear" },
  "Hands of the Hidden Blade": { slot: "gloves", tier: 6, bonuses: { atk: 5 }, source: "enemy_gear" },
  "Underworld Blood-Signet": { slot: "rings", tier: 5, bonuses: { atk: 3, health: 2 }, source: "enemy_gear" },
  "Mantle of the Last Witness": { slot: "cloak", tier: 6, bonuses: { atk: 4, agility: 1, def: 1 }, source: "enemy_gear" },
  "Cutthroat's Black Token": { slot: "trinkets", tier: 5, bonuses: { atk: 2 }, source: "enemy_gear" },
  "Enforcer's Knuckle Chain": { slot: "necklace", tier: 4, bonuses: { atk: 4 }, source: "monster" },
  "Smuggler's Night Mantle": { slot: "cloak", tier: 4, bonuses: { atk: 2, agility: 1 }, source: "monster" },
  "Outlaw Command Saber": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 6, bonuses: { atk: 8 }, source: "enemy_gear" },
  "Plundered Sunward Buckler": { weaponCategory: "shield", slot: "offhand", tier: 6, bonuses: { def: 8 }, source: "enemy_gear" },
  "Captain's Duneplate": { slot: "chest", tier: 6, bonuses: { def: 8 }, source: "enemy_gear" },
  "Bandit Chieftain Signet": { slot: "rings", tier: 6, bonuses: { atk: 4, health: 4 }, source: "enemy_gear" },
  "Scourge of the Sandroads": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 6, bonuses: { atk: 10 }, source: "enemy_gear" },
  "Blood-Iron Warlord Crown": { slot: "helmet", tier: 6, bonuses: { atk: 4, def: 5 }, source: "enemy_gear" },
  "Scavenged Warlord Warplate": { slot: "chest", tier: 6, bonuses: { def: 9 }, source: "enemy_gear" },
  "Reaver Grips": { slot: "gloves", tier: 6, bonuses: { atk: 8 }, source: "enemy_gear" },
  "Ring of the Plunder-King": { slot: "rings", tier: 6, bonuses: { atk: 6, def: 3 }, source: "enemy_gear" },
  "Bloodstorm Battlecloak": { slot: "cloak", tier: 6, bonuses: { atk: 5, def: 4 }, source: "enemy_gear" },

  // ---- Independent Armed Groups (Gate 5B.8 equipment codex, v1) ----
  // 16 new-item proposals for the eight Independent Armed Groups
  // identities (Tribal Initiate through Mercenary Commander) — flat stat
  // bonuses only, no granted effects, per the codex's own item register
  // (New-item design register). Same "data only for now" treatment as the
  // Criminal Underworld codex's items: no acquisition path assigned yet.
  "Contract Veteran's Helm": { slot: "helmet", tier: 5, bonuses: { def: 5 }, source: "enemy_gear" },
  "Sellsword's Contract Band": { slot: "rings", tier: 5, bonuses: { atk: 4, health: 2 }, source: "enemy_gear" },
  "Oathsteel Contract Blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 6, bonuses: { atk: 8 }, source: "enemy_gear" },
  "Veteran's Silverguard": { weaponCategory: "shield", slot: "offhand", tier: 6, bonuses: { def: 7 }, source: "enemy_gear" },
  "Indemnity Warcoat": { slot: "chest", tier: 6, bonuses: { atk: 2, def: 7 }, source: "enemy_gear" },
  "Mercenary Oath Chain": { slot: "necklace", tier: 5, bonuses: { atk: 3, def: 3 }, source: "enemy_gear" },
  "Sahrimori Saltwind Bow": { weaponCategory: "bow", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 3 }, source: "monster" },
  "Falcon-Fletched Quiver": { slot: "offhand", tier: 3, bonuses: { atk: 2, accuracy: 1 }, source: "monster" },
  "Campaigner's Blade Chain": { slot: "necklace", tier: 5, bonuses: { atk: 4 }, source: "enemy_gear" },
  "Sunclan Warleader's Khopesh": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 6, bonuses: { atk: 8 }, source: "enemy_gear" },
  "Oathwoven Tribal Warcoat": { slot: "chest", tier: 6, bonuses: { def: 9 }, source: "enemy_gear" },
  "Desert Kinship Torque": { slot: "necklace", tier: 5, bonuses: { def: 3, magic: 3 }, source: "enemy_gear" },
  "Contract Marshal's Warblade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 6, bonuses: { atk: 9 }, source: "enemy_gear" },
  "Marshal's Indemnity Plate": { armorWeight: "heavy", slot: "chest", tier: 6, bonuses: { atk: 2, def: 8 }, source: "enemy_gear" },
  "Commander's Bond Signet": { slot: "rings", tier: 6, bonuses: { atk: 4, def: 4 }, source: "enemy_gear" },
  "Veteran Contract Seal": { slot: "trinkets", tier: 5, bonuses: { atk: 3, health: 3 }, source: "enemy_gear" },

  // ---- Security and Enforcement (Gate 5B.8 equipment codex, v1) ----
  // 14 new-item proposals for the Security and Enforcement roster
  // (Junior Merchant Guard through Merchant Lord Shieldmaster).
  "Merchant Ward Helm": { slot: "helmet", tier: 5, bonuses: { def: 5 }, source: "enemy_gear" },
  "Merchant Guard Oath Signet": { slot: "rings", tier: 5, bonuses: { def: 4 }, source: "enemy_gear" },
  "Merchant Lord Bastion Spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 6, bonuses: { atk: 7, def: 2 }, source: "enemy_gear" },
  "Reinforced Lord's Aegis": { weaponCategory: "shield", slot: "offhand", tier: 6, bonuses: { def: 8 }, source: "enemy_gear" },
  "Lord's Guard Cuirass": { armorWeight: "heavy", slot: "chest", tier: 6, bonuses: { def: 8 }, source: "enemy_gear" },
  "Bulwark Gauntlets": { slot: "gloves", tier: 6, bonuses: { atk: 4, def: 3 }, source: "enemy_gear" },
  "Merchant Lord Suppression Seal": { slot: "rings", tier: 5, bonuses: { atk: 4 }, source: "enemy_gear" },
  "Captain's Edict Saber": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 6, bonuses: { atk: 8 }, source: "enemy_gear" },
  "Merchant Lord Captain's Helm": { slot: "helmet", tier: 6, bonuses: { def: 6 }, source: "enemy_gear" },
  "Merchant Lord Command Plate": { armorWeight: "heavy", slot: "chest", tier: 6, bonuses: { def: 9 }, source: "enemy_gear" },
  "Captain's Authority Signet": { slot: "rings", tier: 5, bonuses: { def: 7 }, source: "enemy_gear" },
  "Oathbound Shieldhammer": { weaponCategory: "one_handed", damageType: "blunt", slot: "mainhand", tier: 6, bonuses: { atk: 7 }, source: "enemy_gear" },
  "Merchant Lord's Grand Shield": { weaponCategory: "shield", slot: "offhand", tier: 6, bonuses: { def: 10 }, source: "enemy_gear" },
  "Shieldmaster Plate": { armorWeight: "heavy", slot: "chest", tier: 6, bonuses: { def: 9 }, source: "enemy_gear" },

  // ---- Sahrimor Military (Gate 5B.8 equipment codex, v1) ----
  // 33 new-item proposals for the Sahrimor Military roster (Fedahl
  // Recruit through Sardarr Army Commander).
  "Bahrun Boarding Hook": { weaponCategory: "one_handed", damageType: "piercing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, source: "monster" },
  "Farahl Scout Lance": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, source: "monster" },
  "Ramahsi Patrol Bow": { weaponCategory: "bow", damageType: "piercing", slot: "mainhand", tier: 2, bonuses: { atk: 2 }, source: "monster" },
  "Fedahl Veteran Visor": { slot: "helmet", tier: 5, bonuses: { def: 5 }, source: "enemy_gear" },
  "Sahrimori Vigil Blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 6, bonuses: { atk: 8 }, source: "enemy_gear" },
  "Fedahl Battle Guard": { weaponCategory: "shield", slot: "offhand", tier: 6, bonuses: { def: 6 }, source: "enemy_gear" },
  "Fedahl Campaign Cuirass": { armorWeight: "heavy", slot: "chest", tier: 6, bonuses: { def: 7 }, source: "enemy_gear" },
  "Fedahl Service Ring": { slot: "rings", tier: 5, bonuses: { atk: 3, def: 3 }, source: "enemy_gear" },
  "Ramahsi Sharpshooter Bow": { weaponCategory: "bow", damageType: "piercing", slot: "mainhand", tier: 4, bonuses: { atk: 4 }, source: "monster" },
  "Ramahsi War Quiver": { slot: "offhand", tier: 4, bonuses: { atk: 4 }, source: "monster" },
  "Filhari Elephant Goad": { weaponCategory: "one_handed", damageType: "piercing", slot: "mainhand", tier: 5, bonuses: { atk: 6 }, source: "enemy_gear" },
  "Filhari Harness Guard": { weaponCategory: "shield", slot: "offhand", tier: 5, bonuses: { def: 5 }, source: "enemy_gear" },
  "Filhari Rider Lamellar": { armorWeight: "heavy", slot: "chest", tier: 6, bonuses: { def: 8 }, source: "enemy_gear" },
  "War Elephant Battle Crest": { slot: "trinkets", tier: 5, bonuses: { atk: 4, def: 2 }, source: "enemy_gear" },
  "Akharul Venom-Lance": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 6, bonuses: { atk: 8 }, source: "enemy_gear" },
  "Akharu Riding Harness": { weaponCategory: "shield", slot: "offhand", tier: 5, bonuses: { def: 5 }, source: "enemy_gear" },
  "Akharul Scorpion Rider Scale": { armorWeight: "heavy", slot: "chest", tier: 5, bonuses: { atk: 2, def: 6 }, source: "enemy_gear" },
  "Qahir Field Saber": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 6, bonuses: { atk: 8 }, source: "enemy_gear" },
  "Qahir Officer Helm": { slot: "helmet", tier: 5, bonuses: { def: 5 }, source: "enemy_gear" },
  "Qahir Command Harness": { armorWeight: "heavy", slot: "chest", tier: 6, bonuses: { def: 9 }, source: "enemy_gear" },
  "Qahir Signet": { slot: "rings", tier: 5, bonuses: { atk: 3, health: 3 }, source: "enemy_gear" },
  "Amahri Marshal Saber": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 6, bonuses: { atk: 9 }, source: "enemy_gear" },
  "Amahri Guard Buckler": { weaponCategory: "shield", slot: "offhand", tier: 6, bonuses: { def: 7 }, source: "enemy_gear" },
  "Amahri Field Plate": { armorWeight: "heavy", slot: "chest", tier: 6, bonuses: { def: 10 }, source: "enemy_gear" },
  "Amahri Command Ring": { slot: "rings", tier: 5, bonuses: { atk: 4, def: 4 }, source: "enemy_gear" },
  "Sardarr War Scimitar": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 6, bonuses: { atk: 10 }, source: "enemy_gear" },
  "Sardarr Command Shield": { weaponCategory: "shield", slot: "offhand", tier: 6, bonuses: { def: 8 }, source: "enemy_gear" },
  "Sardarr War Helm": { slot: "helmet", tier: 6, bonuses: { def: 7 }, source: "enemy_gear" },
  "Sardarr Command Plate": { armorWeight: "heavy", slot: "chest", tier: 6, bonuses: { def: 11 }, source: "enemy_gear" },
  "Sardarr Standard Gauntlets": { slot: "gloves", tier: 5, bonuses: { atk: 5 }, source: "enemy_gear" },
  "Sardarr Signet": { slot: "rings", tier: 6, bonuses: { atk: 5, health: 4 }, source: "enemy_gear" },
  "High Command Torc": { slot: "necklace", tier: 5, bonuses: { def: 7 }, source: "enemy_gear" },
  "Command Banner Fragment": { slot: "trinkets", tier: 5, bonuses: { atk: 4, magic: 4 }, source: "enemy_gear" },

  // ---- Dregnar Ashvein's First Sword's Regalia (World Boss, Step 4
  // Stage B) ---- Ten Mythic pieces, no level requirement (consistent
  // with every other tier-6 entry above — this file has no level-gate
  // field at all). No separate offhand piece: Ashquench is two-handed,
  // per the doc's own "no separate offhand item" note — occupies
  // mainhand only; offhand stays empty. Flat totals (Attack +12,
  // Defense +17, Health +10, Magic +7, Accuracy +3, Agility +2) verified
  // against the catalog's own stated sum.
  Ashquench: { weaponCategory: "two_handed", damageType: "slashing", slot: "mainhand", tier: 6, bonuses: { atk: 6, accuracy: 2 }, effects: ["dra_e01_ice_forged_edge"], source: "world_boss", set: "First Sword's Regalia" }, // DRA-I01
  "First Sword's Crown": { slot: "helmet", tier: 6, bonuses: { def: 3, magic: 2 }, effects: ["dra_e02_unshaken_command"], source: "world_boss", set: "First Sword's Regalia" }, // DRA-I02
  "Kar'Mhal's Silver Plate": { armorWeight: "heavy", slot: "chest", tier: 6, bonuses: { def: 7, health: 3 }, effects: ["dra_e03_flowing_guard"], source: "world_boss", set: "First Sword's Regalia" }, // DRA-I03
  "Vosgard Oathgrips": { slot: "gloves", tier: 6, bonuses: { atk: 2, def: 1 }, effects: ["dra_e04_unbroken_grip"], source: "world_boss", set: "First Sword's Regalia" }, // DRA-I04
  "Stillwater Sabatons": { slot: "boots", tier: 6, bonuses: { def: 2, agility: 2 }, effects: ["dra_e05_sure_foundation"], source: "world_boss", set: "First Sword's Regalia" }, // DRA-I05
  "Seal of the First Sword": { slot: "rings", tier: 6, bonuses: { atk: 2, accuracy: 1 }, effects: ["dra_e06_executioners_seal"], source: "world_boss", set: "First Sword's Regalia" }, // DRA-I06
  "Pendant of the Unquenched": { slot: "necklace", tier: 6, bonuses: { magic: 3, health: 2 }, effects: ["dra_e07_unquenched_focus"], source: "world_boss", set: "First Sword's Regalia" }, // DRA-I07
  "Mantle of the Tower": { slot: "cloak", tier: 6, bonuses: { def: 2, health: 2 }, effects: ["dra_e08_ashward"], source: "world_boss", set: "First Sword's Regalia" }, // DRA-I08
  "Black-Ice Reliquary": { slot: "trinkets", tier: 6, bonuses: { atk: 2, magic: 2 }, effects: ["dra_e09_black_ice_reserve"], source: "world_boss", set: "First Sword's Regalia" }, // DRA-I09
  "Vowstone of Vosgard": { slot: "trinkets", tier: 6, bonuses: { def: 2, health: 3 }, effects: ["dra_e10_venom_tempering"], source: "world_boss", set: "First Sword's Regalia" }, // DRA-I10

  // ---- Sanguivorum Criminal Underworld Division (Codex v0.3, Step 4.B
  // v0.4 owner-approved) — 13 equipment profiles across 11 identities
  // (Highway Cutthroat carries three: V1/V2/V3). Five items are the
  // codex's own cited EXISTING catalog gear (Section 07/Appendix C) and
  // are reused at their real, already-defined keys above rather than
  // duplicated here: "a sanguivorum legionary's side sword", "a
  // sanguivorum infantry shield", "highland march boots", "Sanguivorum
  // courier boots", "Thraekor ash-strider greaves". Bonus keys use
  // "accuracy"/"agility" (full word, not "acc"/"agi") to match
  // equipmentBonus()'s own convention (state.js) — see buildFightCreature
  // (engine/combat.js) for the matching enemy-side read.
  // Street Thug
  "Worn Leather Vest": { armorWeight: "light", slot: "chest", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Scuffed Work Boots": { slot: "boots", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Streetbreaker Club": { weaponCategory: "one_handed", damageType: "blunt", slot: "mainhand", tier: 1, bonuses: { atk: 2 }, source: "monster", region: "sanguivorum" },
  // Market Cutpurse
  "Concealed Street Vest": { armorWeight: "light", slot: "chest", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Pickpocket's Gloves": { slot: "gloves", tier: 1, bonuses: { agility: 1 }, effects: ["sang_cu_ie001_light_fingers"], source: "monster", region: "sanguivorum" },
  "Softstep Boots": { slot: "boots", tier: 1, bonuses: { agility: 2 }, source: "monster", region: "sanguivorum" },
  "Cutpurse's Dagger": { weaponCategory: "dagger", damageType: "piercing", slot: "mainhand", tier: 2, bonuses: { atk: 2, agility: 1 }, source: "monster", region: "sanguivorum" },
  "Street Shiv": { weaponCategory: "dagger", damageType: "piercing", slot: "offhand", tier: 1, bonuses: { atk: 1 }, source: "monster", region: "sanguivorum" },
  // Imperial Road Bandit
  "Road Bandit's Cap": { slot: "helmet", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Reinforced Travel Leather": { armorWeight: "light", slot: "chest", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  // Roadside Lookout
  "Lookout's Hood": { slot: "helmet", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Light Travel Coat": { armorWeight: "light", slot: "chest", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Crossbowman's Gloves": { slot: "gloves", tier: 2, bonuses: { accuracy: 2 }, source: "monster", region: "sanguivorum" },
  "Roadside Spotter's Crossbow": { weaponCategory: "crossbow", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 4 }, source: "monster", region: "sanguivorum" },
  "Spotter's Lens": { slot: "trinkets", tier: 2, bonuses: { accuracy: 2 }, effects: ["sang_cu_ie002_marked_target"], source: "monster", region: "sanguivorum" },
  // Highway Cutthroat V1/V2/V3 (one shared base identity; three loadouts)
  "Cutthroat's Leather Coat": { armorWeight: "light", slot: "chest", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Knife-Fighter's Gloves": { slot: "gloves", tier: 1, bonuses: { agility: 1 }, source: "monster", region: "sanguivorum" },
  "Silent Road Boots": { slot: "boots", tier: 1, bonuses: { agility: 2 }, source: "monster", region: "sanguivorum" },
  "Highway Cutthroat's Blade V1": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 2, bonuses: { atk: 4 }, source: "monster", region: "sanguivorum" },
  "Highway Cutthroat's Shiv V1": { weaponCategory: "dagger", damageType: "piercing", slot: "offhand", tier: 1, bonuses: { atk: 2 }, source: "monster", region: "sanguivorum" },
  "Reinforced Cutthroat Coat": { armorWeight: "light", slot: "chest", tier: 3, bonuses: { def: 4 }, source: "monster", region: "sanguivorum" },
  "Veteran Knife-Fighter's Gloves": { slot: "gloves", tier: 2, bonuses: { agility: 2 }, source: "monster", region: "sanguivorum" },
  "Highway Cutthroat's Blade V2": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 7 }, effects: ["sang_cu_ie003_serrated_opening"], source: "monster", region: "sanguivorum" },
  "Highway Cutthroat's Shiv V2": { weaponCategory: "dagger", damageType: "piercing", slot: "offhand", tier: 3, bonuses: { atk: 5 }, source: "monster", region: "sanguivorum" },
  "Dark Travel Cloak": { slot: "cloak", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Master Cutthroat Coat": { armorWeight: "light", slot: "chest", tier: 4, bonuses: { def: 6 }, source: "monster", region: "sanguivorum" },
  "Master Knife-Fighter's Gloves": { slot: "gloves", tier: 3, bonuses: { agility: 3 }, source: "monster", region: "sanguivorum" },
  "Highway Cutthroat's Blade V3": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 5, bonuses: { atk: 10 }, effects: ["sang_cu_ie003_serrated_opening"], source: "enemy_gear", region: "sanguivorum" },
  "Highway Cutthroat's Shiv V3": { weaponCategory: "dagger", damageType: "piercing", slot: "offhand", tier: 4, bonuses: { atk: 8 }, source: "monster", region: "sanguivorum" },
  "Reinforced Dark Cloak": { slot: "cloak", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  // Caravan Ambusher
  "Iron-Banded Hood": { slot: "helmet", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Reinforced Ambusher's Leather": { armorWeight: "light", slot: "chest", tier: 2, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Heavy Grip Gloves": { slot: "gloves", tier: 1, bonuses: { atk: 1 }, source: "monster", region: "sanguivorum" },
  "Caravan Breaker Maul": { weaponCategory: "two_handed", damageType: "blunt", slot: "mainhand", tier: 3, bonuses: { atk: 6 }, effects: ["sang_cu_ie004_spoils_of_the_road"], source: "monster", region: "sanguivorum" },
  "Dustworn Cloak": { slot: "cloak", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  // Border Smuggler
  "Concealed Leather Hood": { slot: "helmet", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Smuggler's Reinforced Coat": { armorWeight: "light", slot: "chest", tier: 3, bonuses: { def: 5 }, effects: ["sang_cu_ie005_hidden_compartments"], source: "monster", region: "sanguivorum" },
  "Fine Sword Gloves": { slot: "gloves", tier: 2, bonuses: { accuracy: 2 }, source: "monster", region: "sanguivorum" },
  "Border Travel Boots": { slot: "boots", tier: 2, bonuses: { agility: 2 }, source: "monster", region: "sanguivorum" },
  "Border Smuggler's Sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 6 }, source: "monster", region: "sanguivorum" },
  "Smuggler's Guard Buckler": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 5 }, effects: ["sang_cu_ie006_smugglers_guard"], source: "monster", region: "sanguivorum" },
  "Concealment Cloak": { slot: "cloak", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  // Disgraced Ovum Fighter
  "Worn Arena Harness": { armorWeight: "heavy", slot: "chest", tier: 3, bonuses: { def: 5 }, source: "monster", region: "sanguivorum" },
  "Arena Fighting Wraps": { slot: "gloves", tier: 2, bonuses: { atk: 2, agility: 2 }, source: "monster", region: "sanguivorum" },
  "Arena Sandals": { slot: "boots", tier: 2, bonuses: { agility: 3 }, source: "monster", region: "sanguivorum" },
  "Ovum Outcast Primary Blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 5 }, effects: ["sang_cu_ie007_duelists_measure"], source: "monster", region: "sanguivorum" },
  "Ovum Outcast Secondary Blade": { weaponCategory: "dagger", damageType: "slashing", slot: "offhand", tier: 2, bonuses: { atk: 3 }, source: "monster", region: "sanguivorum" },
  "Arena Veteran's Token": { slot: "trinkets", tier: 2, bonuses: { accuracy: 2 }, source: "monster", region: "sanguivorum" },
  // Outlaw Packmaster
  "Handler's Leather Cap": { slot: "helmet", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Packmaster's Leather Vest": { armorWeight: "light", slot: "chest", tier: 3, bonuses: { def: 5, health: 5 }, effects: ["sang_cu_ie008_handlers_resilience"], source: "monster", region: "sanguivorum" },
  "Reinforced Handler Gloves": { slot: "gloves", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Outlaw Hunting Boots": { slot: "boots", tier: 2, bonuses: { def: 2 }, effects: ["trailwise"], source: "monster", region: "sanguivorum" },
  "Outlaw Handler's Spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 5, def: 3 }, source: "monster", region: "sanguivorum" },
  "Weathered Hunting Cloak": { slot: "cloak", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Packmaster's Whistle": { slot: "trinkets", tier: 2, bonuses: { accuracy: 2 }, effects: ["sang_cu_ie009_hunters_call"], source: "monster", region: "sanguivorum" },
  // Highway Captain
  "Highway Officer's Helm": { slot: "helmet", tier: 4, bonuses: { def: 5 }, source: "monster", region: "sanguivorum" },
  "Captain's Reinforced Armor": { slot: "chest", tier: 5, bonuses: { def: 10, health: 8 }, source: "enemy_gear", region: "sanguivorum" },
  "Veteran Officer's Gauntlets": { slot: "gloves", tier: 3, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Captain's Riding Boots": { slot: "boots", tier: 3, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Highway Captain's Sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 5, bonuses: { atk: 10 }, source: "enemy_gear", region: "sanguivorum" },
  "Highway Captain's Command Shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 8, health: 3 }, effects: ["sang_cu_ie010_officers_intercession"], source: "monster", region: "sanguivorum" },
  "Officer's Signet": { slot: "rings", tier: 3, bonuses: { accuracy: 3 }, effects: ["merchants_eye"], source: "monster", region: "sanguivorum" },
  "Captain's Command Cloak": { slot: "cloak", tier: 3, bonuses: { def: 4 }, source: "monster", region: "sanguivorum" },
  "Commander's Insignia": { slot: "trinkets", tier: 3, bonuses: { accuracy: 2 }, effects: ["sang_cu_ie011_commanders_poise"], source: "monster", region: "sanguivorum" },
  // Roadlord
  "Roadlord's War Helm": { slot: "helmet", tier: 5, bonuses: { def: 6 }, source: "enemy_gear", region: "sanguivorum" },
  "Roadlord's Reinforced Cuirass": { armorWeight: "heavy", slot: "chest", tier: 6, bonuses: { def: 12, health: 10 }, source: "enemy_gear", region: "sanguivorum" },
  "Veteran War Gauntlets": { slot: "gloves", tier: 4, bonuses: { def: 4 }, source: "monster", region: "sanguivorum" },
  "Reinforced Warlord Boots": { slot: "boots", tier: 4, bonuses: { def: 4 }, source: "monster", region: "sanguivorum" },
  "Roadlord's Veteran Blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 6, bonuses: { atk: 12 }, effects: ["sang_cu_ie012_tyrants_edge"], source: "enemy_gear", region: "sanguivorum" },
  "Ruthless Lord's Signet": { slot: "rings", tier: 4, bonuses: { atk: 3 }, source: "monster", region: "sanguivorum" },
  "Roadlord's Battle Cloak": { slot: "cloak", tier: 4, bonuses: { def: 5 }, source: "monster", region: "sanguivorum" },
  "Conqueror's Trophy": { slot: "trinkets", tier: 4, bonuses: { health: 5 }, effects: ["sang_cu_ie013_conquerors_resolve"], source: "monster", region: "sanguivorum" },

  // ---- Sanguivorum Imperial Military Division (Codex v0.3, Step 4.B
  // owner-approved) — 20 equipment profiles across 14 identities (Ferratum
  // Veteran V1-V3, Aqualis Marine V1-V2, Gradus Veteran V1-V3, Ductus
  // Section Commander V1-V2 each carry more than one band). Two of the
  // codex's own named items are case-insensitive EXACT duplicates of gear
  // this same engine already added for the Criminal Underworld division
  // (same name, same slot, same bonus) and are reused at their existing
  // keys below rather than re-declared: "Crossbowman's Gloves" (Ingenum
  // Field Engineer) and "Reinforced Handler Gloves" (Legion Houndmaster) —
  // both already exist above. Two of the codex's own cited "existing
  // catalog" items are also reused at their real keys: "a sanguivorum
  // infantry shield" (Ferratum Infantryman's Off Hand) and "Sanguivorum
  // courier boots" (Agilum Scout's Boots); the other two catalog
  // precedents the codex names in Section 01 (a sanguivorum legionary's
  // side sword, highland march boots) aren't actually assigned to any of
  // the 20 individual loadouts below, so nothing forces them in here.
  // Bonus keys use "accuracy"/"agility" (full word), matching
  // equipmentBonus()'s own convention and buildFightCreature's matching
  // enemy-side read (engine/combat.js).
  // Legion Recruit
  "Legion Training Helm": { slot: "helmet", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Basic Legion Vest": { armorWeight: "light", slot: "chest", tier: 1, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Marching Boots": { slot: "boots", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Training Gladius": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 1, bonuses: { atk: 2 }, source: "monster", region: "sanguivorum" },
  "Training Shield": { weaponCategory: "shield", slot: "offhand", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  // Ferratum Infantryman (Off Hand reuses "a sanguivorum infantry shield" above)
  "Ferratum Iron Helm": { slot: "helmet", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Ferratum Cuirass": { armorWeight: "heavy", slot: "chest", tier: 3, bonuses: { def: 4 }, source: "monster", region: "sanguivorum" },
  "March Greaves": { slot: "boots", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Formation Spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 4 }, source: "monster", region: "sanguivorum" },
  // Ferratum Veteran V1/V2/V3 (one shared base identity; three loadouts)
  "Veteran Ferratum Helm V1": { slot: "helmet", tier: 2, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Veteran Cuirass V1": { armorWeight: "heavy", slot: "chest", tier: 3, bonuses: { def: 6 }, source: "monster", region: "sanguivorum" },
  "Veteran Gauntlets V1": { slot: "gloves", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Reinforced Greaves V1": { slot: "boots", tier: 2, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Veteran Legion Blade V1": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 5 }, source: "monster", region: "sanguivorum" },
  "Veteran Tower Shield V1": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 5 }, effects: ["sang_mil_ie001_hardened_formation"], source: "monster", region: "sanguivorum" },
  "Veteran Ferratum Helm V2": { slot: "helmet", tier: 3, bonuses: { def: 4 }, source: "monster", region: "sanguivorum" },
  "Veteran Cuirass V2": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 8 }, source: "monster", region: "sanguivorum" },
  "Veteran Gauntlets V2": { slot: "gloves", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Reinforced Greaves V2": { slot: "boots", tier: 3, bonuses: { def: 4 }, source: "monster", region: "sanguivorum" },
  "Veteran Legion Blade V2": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 7 }, source: "monster", region: "sanguivorum" },
  "Veteran Tower Shield V2": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 7 }, effects: ["sang_mil_ie001_hardened_formation"], source: "monster", region: "sanguivorum" },
  "Veteran Ferratum Helm V3": { slot: "helmet", tier: 4, bonuses: { def: 5 }, source: "monster", region: "sanguivorum" },
  "Veteran Cuirass V3": { armorWeight: "heavy", slot: "chest", tier: 5, bonuses: { def: 10 }, source: "enemy_gear", region: "sanguivorum" },
  "Veteran Gauntlets V3": { slot: "gloves", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Reinforced Greaves V3": { slot: "boots", tier: 4, bonuses: { def: 5 }, source: "monster", region: "sanguivorum" },
  "Veteran Legion Blade V3": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 5, bonuses: { atk: 9 }, source: "enemy_gear", region: "sanguivorum" },
  "Veteran Tower Shield V3": { weaponCategory: "shield", slot: "offhand", tier: 5, bonuses: { def: 9 }, effects: ["sang_mil_ie001_hardened_formation"], source: "enemy_gear", region: "sanguivorum" },
  // Ingenum Field Engineer (Gloves reuses "Crossbowman's Gloves" above)
  "Engineer's Leather Coat": { armorWeight: "light", slot: "chest", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Utility Boots": { slot: "boots", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Calculated Crossbow": { weaponCategory: "crossbow", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 4 }, source: "monster", region: "sanguivorum" },
  "Engineer Sidearm": { weaponCategory: "dagger", damageType: "piercing", slot: "offhand", tier: 1, bonuses: { atk: 1 }, source: "monster", region: "sanguivorum" },
  "Engineer's Toolkit": { slot: "trinkets", tier: 2, bonuses: { accuracy: 2 }, effects: ["sang_mil_ie002_field_salvage"], source: "monster", region: "sanguivorum" },
  // Ingenum Ballistarius
  "Ballistarius Headguard": { slot: "helmet", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Reinforced Engineer Harness": { armorWeight: "heavy", slot: "chest", tier: 3, bonuses: { def: 5 }, source: "monster", region: "sanguivorum" },
  "Ballistarius Gloves": { slot: "gloves", tier: 3, bonuses: { accuracy: 3 }, source: "monster", region: "sanguivorum" },
  "Stabilizer Boots": { slot: "boots", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Ballistarius Crankbow": { weaponCategory: "crossbow", damageType: "piercing", slot: "mainhand", tier: 4, bonuses: { atk: 7 }, source: "monster", region: "sanguivorum" },
  "Ingenum Sidearm": { weaponCategory: "dagger", damageType: "piercing", slot: "offhand", tier: 2, bonuses: { atk: 2 }, source: "monster", region: "sanguivorum" },
  "Calculation Lens": { slot: "trinkets", tier: 3, bonuses: { accuracy: 3 }, effects: ["sang_mil_ie003_calculated_aim"], source: "monster", region: "sanguivorum" },
  "Ballistarius Tool Case": { slot: "trinkets", tier: 2, bonuses: { health: 2 }, source: "monster", region: "sanguivorum" },
  // Agilum Scout (Boots reuses "Sanguivorum courier boots" above)
  "Agilum Scout Vest": { armorWeight: "light", slot: "chest", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Light Rider Gloves": { slot: "gloves", tier: 2, bonuses: { agility: 2 }, source: "monster", region: "sanguivorum" },
  "Scout's Javelin": { weaponCategory: "thrown", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 4 }, source: "monster", region: "sanguivorum" },
  "Light Scout Buckler": { weaponCategory: "shield", slot: "offhand", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Reconnaissance Cloak": { slot: "cloak", tier: 2, bonuses: { speed: 2 }, effects: ["sang_mil_ie004_reconnaissance_insight"], source: "monster", region: "sanguivorum" },
  // Impetum War Rider
  "Impetum War Helm": { slot: "helmet", tier: 3, bonuses: { def: 4 }, source: "monster", region: "sanguivorum" },
  "Heavy Rider Armor": { slot: "chest", tier: 4, bonuses: { def: 7 }, source: "monster", region: "sanguivorum" },
  "Lance Grip Gauntlets": { slot: "gloves", tier: 2, bonuses: { accuracy: 2 }, source: "monster", region: "sanguivorum" },
  "War Rider Greaves": { slot: "boots", tier: 3, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Heavy War Lance": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 4, bonuses: { atk: 8 }, effects: ["sang_mil_ie005_decisive_impact"], source: "monster", region: "sanguivorum" },
  "Reinforced Cavalry Shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 4 }, source: "monster", region: "sanguivorum" },
  // Aqualis Sailor
  "Naval Leather Vest": { armorWeight: "light", slot: "chest", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Deck Boots": { slot: "boots", tier: 2, bonuses: { agility: 2 }, source: "monster", region: "sanguivorum" },
  "Boarding Cutlass": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 4 }, source: "monster", region: "sanguivorum" },
  "Sailor's Hook": { weaponCategory: "dagger", damageType: "piercing", slot: "offhand", tier: 2, bonuses: { atk: 2 }, source: "monster", region: "sanguivorum" },
  "Weather Cloak": { slot: "cloak", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  // Aqualis Marine V1/V2
  "Aqualis War Helm V1": { slot: "helmet", tier: 2, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Marine Cuirass V1": { armorWeight: "heavy", slot: "chest", tier: 3, bonuses: { def: 6 }, source: "monster", region: "sanguivorum" },
  "Boarding Gauntlets V1": { slot: "gloves", tier: 1, bonuses: { accuracy: 1 }, source: "monster", region: "sanguivorum" },
  "Deck Combat Boots V1": { slot: "boots", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Marine Boarding Sword V1": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 6 }, source: "monster", region: "sanguivorum" },
  "Marine Shield V1": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 4 }, source: "monster", region: "sanguivorum" },
  "Boarding Command Whistle V1": { slot: "trinkets", tier: 2, bonuses: { accuracy: 2 }, effects: ["sang_mil_ie006_boarding_discipline"], source: "monster", region: "sanguivorum" },
  "Aqualis War Helm V2": { slot: "helmet", tier: 3, bonuses: { def: 4 }, source: "monster", region: "sanguivorum" },
  "Marine Cuirass V2": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 8 }, source: "monster", region: "sanguivorum" },
  "Boarding Gauntlets V2": { slot: "gloves", tier: 2, bonuses: { accuracy: 2 }, source: "monster", region: "sanguivorum" },
  "Deck Combat Boots V2": { slot: "boots", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Marine Boarding Sword V2": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 8 }, source: "monster", region: "sanguivorum" },
  "Marine Shield V2": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 6 }, source: "monster", region: "sanguivorum" },
  "Boarding Command Whistle V2": { slot: "trinkets", tier: 2, bonuses: { accuracy: 2 }, effects: ["sang_mil_ie006_boarding_discipline"], source: "monster", region: "sanguivorum" },
  // Gradus Veteran V1/V2/V3
  "Gradus Veteran Helm V1": { slot: "helmet", tier: 2, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Veteran Legion Armor V1": { slot: "chest", tier: 3, bonuses: { def: 5 }, source: "monster", region: "sanguivorum" },
  "Veteran March Boots V1": { slot: "boots", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Veteran Gladius V1": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 5 }, source: "monster", region: "sanguivorum" },
  "Veteran Shield V1": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 4 }, source: "monster", region: "sanguivorum" },
  "Gradus Veteran Helm V2": { slot: "helmet", tier: 3, bonuses: { def: 4 }, source: "monster", region: "sanguivorum" },
  "Veteran Legion Armor V2": { slot: "chest", tier: 4, bonuses: { def: 7 }, source: "monster", region: "sanguivorum" },
  "Veteran March Boots V2": { slot: "boots", tier: 3, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Veteran Gladius V2": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 7 }, source: "monster", region: "sanguivorum" },
  "Veteran Shield V2": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 6 }, source: "monster", region: "sanguivorum" },
  "Gradus Veteran Helm V3": { slot: "helmet", tier: 4, bonuses: { def: 5 }, source: "monster", region: "sanguivorum" },
  "Veteran Legion Armor V3": { slot: "chest", tier: 5, bonuses: { def: 9 }, source: "enemy_gear", region: "sanguivorum" },
  "Veteran March Boots V3": { slot: "boots", tier: 4, bonuses: { def: 4 }, source: "monster", region: "sanguivorum" },
  "Veteran Gladius V3": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 5, bonuses: { atk: 9 }, source: "enemy_gear", region: "sanguivorum" },
  "Veteran Shield V3": { weaponCategory: "shield", slot: "offhand", tier: 5, bonuses: { def: 8 }, source: "enemy_gear", region: "sanguivorum" },
  // Ductus Section Commander V1/V2
  "Ductus Officer Helm V1": { slot: "helmet", tier: 2, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Officer Cuirass V1": { armorWeight: "heavy", slot: "chest", tier: 3, bonuses: { def: 6 }, source: "monster", region: "sanguivorum" },
  "Officer Gauntlets V1": { slot: "gloves", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Officer Riding Boots V1": { slot: "boots", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Ductus Command Sword V1": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 6 }, source: "monster", region: "sanguivorum" },
  "Section Command Shield V1": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 5 }, source: "monster", region: "sanguivorum" },
  "Officer Signet V1": { slot: "rings", tier: 2, bonuses: { accuracy: 2 }, effects: ["sang_mil_ie007_officers_bearing"], source: "monster", region: "sanguivorum" },
  "Ductus Officer Helm V2": { slot: "helmet", tier: 3, bonuses: { def: 4 }, source: "monster", region: "sanguivorum" },
  "Officer Cuirass V2": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 8 }, source: "monster", region: "sanguivorum" },
  "Officer Gauntlets V2": { slot: "gloves", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Officer Riding Boots V2": { slot: "boots", tier: 3, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Ductus Command Sword V2": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 5, bonuses: { atk: 8 }, source: "enemy_gear", region: "sanguivorum" },
  "Section Command Shield V2": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 7 }, source: "monster", region: "sanguivorum" },
  "Officer Signet V2": { slot: "rings", tier: 2, bonuses: { accuracy: 2 }, effects: ["sang_mil_ie007_officers_bearing"], source: "monster", region: "sanguivorum" },
  // Vigilis Unit Commander
  "Vigilis War Helm": { slot: "helmet", tier: 4, bonuses: { def: 5 }, source: "monster", region: "sanguivorum" },
  "Commander Armor": { slot: "chest", tier: 5, bonuses: { def: 9 }, source: "enemy_gear", region: "sanguivorum" },
  "Command Gauntlets": { slot: "gloves", tier: 3, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Commander Boots": { slot: "boots", tier: 3, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Vigilis Command Sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 5, bonuses: { atk: 9 }, source: "enemy_gear", region: "sanguivorum" },
  "Reinforced Command Shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 7 }, source: "monster", region: "sanguivorum" },
  "Vigilis Command Cloak": { slot: "cloak", tier: 3, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Unit Command Insignia": { slot: "trinkets", tier: 3, bonuses: { accuracy: 3 }, source: "monster", region: "sanguivorum" },
  // Arbitarius Commander
  "Arbitarius War Helm": { slot: "helmet", tier: 5, bonuses: { def: 6 }, source: "enemy_gear", region: "sanguivorum" },
  "Senior Commander Cuirass": { armorWeight: "heavy", slot: "chest", tier: 6, bonuses: { def: 11 }, source: "enemy_gear", region: "sanguivorum" },
  "Senior Officer Gauntlets": { slot: "gloves", tier: 3, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Arbitarius March Boots": { slot: "boots", tier: 4, bonuses: { def: 4 }, source: "monster", region: "sanguivorum" },
  "Arbitarius Command Blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 6, bonuses: { atk: 11 }, source: "enemy_gear", region: "sanguivorum" },
  "Imperial Command Shield": { weaponCategory: "shield", slot: "offhand", tier: 5, bonuses: { def: 8 }, source: "enemy_gear", region: "sanguivorum" },
  "Commander Signet": { slot: "rings", tier: 3, bonuses: { accuracy: 3 }, source: "monster", region: "sanguivorum" },
  "Arbitarius Command Cloak": { slot: "cloak", tier: 4, bonuses: { def: 4 }, source: "monster", region: "sanguivorum" },
  "Arbitarius Insignia": { slot: "trinkets", tier: 4, bonuses: { accuracy: 3 }, effects: ["sang_mil_ie008_imperial_authority"], source: "monster", region: "sanguivorum" },
  // Legion Houndmaster (Gloves reuses "Reinforced Handler Gloves" above)
  "Handler's Military Helm": { slot: "helmet", tier: 2, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Legion Handler Vest": { armorWeight: "light", slot: "chest", tier: 3, bonuses: { def: 5 }, source: "monster", region: "sanguivorum" },
  "Kennelmaster's Boots": { slot: "boots", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Legion Handler Spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 5 }, source: "monster", region: "sanguivorum" },
  "Military Handler Sidearm": { weaponCategory: "dagger", damageType: "piercing", slot: "offhand", tier: 2, bonuses: { atk: 2 }, source: "monster", region: "sanguivorum" },
  "Handler's Whistle": { slot: "trinkets", tier: 2, bonuses: { accuracy: 2 }, source: "monster", region: "sanguivorum" },

  // ---- Sanguivorum Security and Enforcement Division (Codex v0.1
  // Step4AB owner-approved) — 11 itemized loadouts across 9 identities
  // (Veteran City Guard carries 3 equipment bands, one shared base
  // identity). Four of the codex's own cited "existing verified catalog"
  // items are reused at their real, already-defined (lowercase) keys
  // rather than re-declared: "worn traveler's boots" (Junior City
  // Watchman's Boots), "a sanguivorum infantry shield" (Junior City
  // Watchman's Off Hand), "highland march boots" (Road Warden's Boots,
  // Veteran City Guard V1's Boots) and "border patrol greaves" (Veteran
  // City Guard V2/V3's Boots, Frontier Gatekeeper's Boots) — all
  // case-insensitively verified against the full ITEM_DEFS table before
  // writing anything here. One more exact, case-insensitive duplicate
  // turned up independently during that same check: "Captain's Command
  // Cloak" (+4 DEF, cloak, region sanguivorum) already exists above,
  // originally Highway Captain's own cloak (Criminal Underworld) — reused
  // at its existing key for Watch Captain's identical cloak rather than
  // re-declared. "Veteran Officer Gauntlets" (Watch Captain's Gloves, no
  // possessive) is a near-miss but NOT a duplicate of the existing
  // "Veteran Officer's Gauntlets" (Highway Captain's own gloves,
  // possessive) — a different string, kept as its own new entry per the
  // codex's own exact wording; flagged here for the owner's awareness.
  // Bonus keys use "accuracy"/"agility" (full word), matching
  // equipmentBonus()'s own convention and buildFightCreature's matching
  // enemy-side read (engine/combat.js).
  // Junior City Watchman (Boots reuses "worn traveler's boots"; Off Hand
  // reuses "a sanguivorum infantry shield", both above)
  "Watchman's Iron Cap": { slot: "helmet", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "City Watch Leather Vest": { armorWeight: "light", slot: "chest", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Civic Watch Sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 1, bonuses: { atk: 2 }, source: "monster", region: "sanguivorum" },
  // Market Watchman
  "Market Watch Cap": { slot: "helmet", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Reinforced Watch Tunic": { armorWeight: "light", slot: "chest", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Restraint Gloves": { slot: "gloves", tier: 2, bonuses: { accuracy: 2 }, source: "monster", region: "sanguivorum" },
  "Civic Patrol Boots": { slot: "boots", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Market Enforcement Baton": { weaponCategory: "one_handed", damageType: "blunt", slot: "mainhand", tier: 2, bonuses: { atk: 3 }, source: "monster", region: "sanguivorum" },
  "Watchman's Guard Buckler": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Merchant Inspection Seal": { slot: "trinkets", tier: 1, bonuses: { health: 1 }, effects: ["sang_sec_ie001_merchants_inspection"], source: "monster", region: "sanguivorum" },
  // Road Warden (Boots reuses "highland march boots" above)
  "Road Warden's Helm": { slot: "helmet", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Warden's Reinforced Leather": { armorWeight: "light", slot: "chest", tier: 2, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Warden's Patrol Spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 4 }, source: "monster", region: "sanguivorum" },
  "Road Warden's Shield": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Road Patrol Cloak": { slot: "cloak", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Route Inspection Ledger": { slot: "trinkets", tier: 1, bonuses: { speed: 1 }, effects: ["sang_sec_ie002_roadwise_records"], source: "monster", region: "sanguivorum" },
  // Harbor Watchman
  "Harbor Watch Cap": { slot: "helmet", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Reinforced Dockside Leather": { armorWeight: "light", slot: "chest", tier: 2, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Boarding Grip Gloves": { slot: "gloves", tier: 1, bonuses: { atk: 1 }, source: "monster", region: "sanguivorum" },
  "Deck-Grip Boots": { slot: "boots", tier: 2, bonuses: { agility: 2 }, source: "monster", region: "sanguivorum" },
  "Harbor Boarding Blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 4 }, source: "monster", region: "sanguivorum" },
  "Harbor Watch Buckler": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Weatherproof Harbor Cloak": { slot: "cloak", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Customs Officer's Token": { slot: "trinkets", tier: 1, bonuses: { def: 1 }, effects: ["sang_sec_ie003_customs_appraisal"], source: "monster", region: "sanguivorum" },
  // Veteran City Guard V1 (Boots reuses "highland march boots" above)
  "Veteran Watch Helm": { slot: "helmet", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Reinforced City Guard Armor": { slot: "chest", tier: 2, bonuses: { def: 4 }, source: "monster", region: "sanguivorum" },
  "Guardman's Gauntlets": { slot: "gloves", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Veteran Watch Sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 2, bonuses: { atk: 4 }, source: "monster", region: "sanguivorum" },
  "Veteran Watch Shield": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  // Veteran City Guard V2 (Boots reuses "border patrol greaves" above)
  "Hardened Veteran Helm": { slot: "helmet", tier: 2, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Veteran Guard Cuirass": { armorWeight: "heavy", slot: "chest", tier: 3, bonuses: { def: 6 }, source: "monster", region: "sanguivorum" },
  "Reinforced Guard Gauntlets": { slot: "gloves", tier: 1, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Veteran City Sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 7 }, source: "monster", region: "sanguivorum" },
  "Reinforced Watch Shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 5 }, effects: ["sang_sec_ie004_watchmans_resilience"], source: "monster", region: "sanguivorum" },
  "Veteran Patrol Cloak": { slot: "cloak", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  // Veteran City Guard V3 (Boots reuses "border patrol greaves" above)
  "Master Watch Helm": { slot: "helmet", tier: 3, bonuses: { def: 5 }, source: "monster", region: "sanguivorum" },
  "Master City Guard Armor": { slot: "chest", tier: 4, bonuses: { def: 9 }, source: "monster", region: "sanguivorum" },
  "Master Guard Gauntlets": { slot: "gloves", tier: 2, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Master City Guard Sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 5, bonuses: { atk: 10 }, source: "enemy_gear", region: "sanguivorum" },
  "Master Watch Shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 7 }, effects: ["sang_sec_ie004_watchmans_resilience"], source: "monster", region: "sanguivorum" },
  "Senior Guard Signet": { slot: "rings", tier: 2, bonuses: { accuracy: 2 }, source: "monster", region: "sanguivorum" },
  "Senior Watch Cloak": { slot: "cloak", tier: 2, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  // Frontier Gatekeeper (Boots reuses "border patrol greaves" above)
  "Frontier Gate Helm": { slot: "helmet", tier: 3, bonuses: { def: 4 }, source: "monster", region: "sanguivorum" },
  "Fortified Gatekeeper Armor": { slot: "chest", tier: 4, bonuses: { def: 8 }, source: "monster", region: "sanguivorum" },
  "Reinforced Gate Gauntlets": { slot: "gloves", tier: 1, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Frontier Gate Spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 7 }, source: "monster", region: "sanguivorum" },
  "Frontier Tower Shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 7 }, effects: ["sang_sec_ie005_gatekeepers_stand"], source: "monster", region: "sanguivorum" },
  "Frontier Guard Mantle": { slot: "cloak", tier: 1, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Frontier Inspection Seal": { slot: "trinkets", tier: 2, bonuses: { accuracy: 2 }, source: "monster", region: "sanguivorum" },
  // Imperial Investigator
  "Investigator's Hood": { slot: "helmet", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Concealed Investigator Coat": { armorWeight: "light", slot: "chest", tier: 3, bonuses: { def: 5 }, source: "monster", region: "sanguivorum" },
  "Investigator's Fine Gloves": { slot: "gloves", tier: 2, bonuses: { accuracy: 3 }, source: "monster", region: "sanguivorum" },
  "Quiet Inspection Boots": { slot: "boots", tier: 2, bonuses: { agility: 2 }, source: "monster", region: "sanguivorum" },
  "Investigator's Precision Sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 6 }, source: "monster", region: "sanguivorum" },
  "Concealed Investigator Shiv": { weaponCategory: "dagger", damageType: "piercing", slot: "offhand", tier: 2, bonuses: { atk: 3 }, source: "monster", region: "sanguivorum" },
  "Investigator's Signet": { slot: "rings", tier: 2, bonuses: { accuracy: 2 }, source: "monster", region: "sanguivorum" },
  "Investigator's Concealment Cloak": { slot: "cloak", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Analytical Evidence Lens": { slot: "trinkets", tier: 2, bonuses: { accuracy: 1 }, effects: ["sang_sec_ie006_evidence_assessment"], source: "monster", region: "sanguivorum" },
  // Watch Captain (Cloak reuses "Captain's Command Cloak" above)
  "Watch Captain's War Helm": { slot: "helmet", tier: 3, bonuses: { def: 5 }, source: "monster", region: "sanguivorum" },
  "Captain's Enforcement Armor": { slot: "chest", tier: 4, bonuses: { def: 10, health: 8 }, source: "monster", region: "sanguivorum" },
  "Veteran Officer Gauntlets": { slot: "gloves", tier: 2, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Captain's Patrol Boots": { slot: "boots", tier: 2, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Watch Captain's Sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 4, bonuses: { atk: 10 }, source: "monster", region: "sanguivorum" },
  "Captain's Command Shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 8 }, effects: ["sang_sec_ie010_protective_intercession"], source: "monster", region: "sanguivorum" },
  "Watch Captain's Signet": { slot: "rings", tier: 2, bonuses: { accuracy: 3 }, effects: ["sang_sec_ie008_civic_credentials"], source: "monster", region: "sanguivorum" },
  "Civic Command Insignia": { slot: "trinkets", tier: 2, bonuses: { accuracy: 2 }, source: "monster", region: "sanguivorum" },
  // Ovum Veteran Guard
  "Ovum Veteran Guard Helm": { slot: "helmet", tier: 3, bonuses: { def: 4 }, source: "monster", region: "sanguivorum" },
  "Ovum Veteran Cuirass": { armorWeight: "heavy", slot: "chest", tier: 3, bonuses: { def: 7 }, source: "monster", region: "sanguivorum" },
  "Veteran Arena Gauntlets": { slot: "gloves", tier: 2, bonuses: { atk: 2, agility: 2 }, source: "monster", region: "sanguivorum" },
  "Reinforced Arena Greaves": { slot: "boots", tier: 2, bonuses: { def: 3, agility: 2 }, source: "monster", region: "sanguivorum" },
  "Ovum Veteran Guard Sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 7 }, source: "monster", region: "sanguivorum" },
  "Ovum Veteran Tower Shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 6 }, effects: ["sang_sec_ie007_duelists_bulwark"], source: "monster", region: "sanguivorum" },
  "Veteran Ovum Signet": { slot: "rings", tier: 2, bonuses: { accuracy: 2 }, source: "monster", region: "sanguivorum" },
  "Ovum Veteran Mantle": { slot: "cloak", tier: 1, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Arena Service Token": { slot: "trinkets", tier: 2, bonuses: { health: 2 }, source: "monster", region: "sanguivorum" },

  // ---- Sanguivorum Independent Armed Groups Division (Codex, Step
  // 4.A/4.B owner-approved in full) — 15 itemized loadouts across 12
  // identities (Rural Militia Fighter carries 2 equipment bands, Road
  // Convoy Guard carries 3, each one shared base identity). Four of the
  // codex's own cited "existing verified catalog" items are reused at
  // their real, already-defined (lowercase) keys rather than re-declared:
  // "worn traveler's boots" (Militia Volunteer/Rural Militia Fighter
  // V1/Road Convoy Guard V1's Boots), "highland march boots" (Rural
  // Militia Fighter V2/Road Convoy Guard V2's Boots), "Sanguivorum
  // courier boots" (Independent Scout's Boots), "border patrol greaves"
  // (Road Convoy Guard V3's Boots) — all case-insensitively verified
  // against the full ITEM_DEFS table before writing anything here. Three
  // MORE exact or near-exact duplicates turned up independently during
  // that same full-table check and are reused instead of re-declared:
  // "a highland hunter's mantle" (Independent Scout's Cloak — identical
  // bonuses {def:2, knowledge:1} and identical "trailwise" effect to what
  // the codex's own "Highland Hunter's Mantle" calls for, just this
  // file's own lowercase "a "-prefixed naming convention for this item),
  // "Veteran Knife-Fighter's Gloves" (Contract Blade's Gloves — the
  // codex's own plain "Knife-Fighter's Gloves +2 AGI" collides
  // case-insensitively, exact name, with an existing tier-1 Highway
  // Cutthroat item at +1 AGI; its own tier-2 sibling already carries the
  // +2 AGI the codex actually wants, reused at that key instead of
  // re-declaring a near-duplicate at either tier) and "Reinforced Handler
  // Gloves" (Arena Beastmaster's Gloves — the codex's own "Reinforced
  // Handling Gloves +2 DEF" is a one-word-different near-miss of this
  // already-existing Imperial Military item, itself already +2 DEF).
  // "Archer's Gloves" (Independent Scout's Gloves) is a case-insensitive
  // name collision with an UNRELATED existing "archer's gloves" (Scout
  // Corps set, +2 ATK/patient_aim, no Sanguivorum region tag) — kept as
  // its own distinct new entry per the codex's exact wording and bonus
  // (+2 ACC), the same "near-miss, not a duplicate" call Security and
  // Enforcement's own "Veteran Officer Gauntlets" made, flagged here for
  // the owner's awareness.
  // Militia Volunteer (Boots reuses "worn traveler's boots" above)
  "Rough Militia Tunic": { armorWeight: "light", slot: "chest", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Village Militia Spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 1, bonuses: { atk: 2 }, source: "monster", region: "sanguivorum" },
  "Militia Wooden Shield": { weaponCategory: "shield", slot: "offhand", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  // Rural Militia Fighter V1 (Boots reuses "worn traveler's boots" above)
  "Padded Militia Cap": { slot: "helmet", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Reinforced Work Vest": { armorWeight: "light", slot: "chest", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Rough Fighting Gloves": { slot: "gloves", tier: 1, bonuses: { atk: 1 }, source: "monster", region: "sanguivorum" },
  "Militia Woodcutter Axe": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 2, bonuses: { atk: 3 }, source: "monster", region: "sanguivorum" },
  "Iron-Banded Militia Shield": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  // Rural Militia Fighter V2 (Boots reuses "highland march boots" above)
  "Reinforced Militia Helm": { slot: "helmet", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Hardened Militia Coat": { armorWeight: "light", slot: "chest", tier: 3, bonuses: { def: 4 }, source: "monster", region: "sanguivorum" },
  "Veteran Militia Gloves": { slot: "gloves", tier: 2, bonuses: { atk: 2 }, source: "monster", region: "sanguivorum" },
  "Veteran Militia War Axe": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 6 }, source: "monster", region: "sanguivorum" },
  "Reinforced Militia Shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 4 }, source: "monster", region: "sanguivorum" },
  "Weathered Local Cloak": { slot: "cloak", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  // Independent Scout (Boots reuses "Sanguivorum courier boots" above;
  // Cloak reuses "a highland hunter's mantle" above)
  "Scout's Hood": { slot: "helmet", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Reinforced Hunting Leather": { armorWeight: "light", slot: "chest", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Archer's Gloves": { slot: "gloves", tier: 2, bonuses: { accuracy: 2 }, source: "monster", region: "sanguivorum" },
  "Independent Hunting Bow": { weaponCategory: "bow", damageType: "piercing", slot: "mainhand", tier: 2, bonuses: { atk: 4 }, source: "monster", region: "sanguivorum" },
  "Pathfinder's Compass": { slot: "trinkets", tier: 1, bonuses: { accuracy: 1 }, effects: ["sang_iag_ie001_pathfinders_eye"], source: "monster", region: "sanguivorum" },
  // Road Convoy Guard V1 (Boots reuses "worn traveler's boots" above)
  "Sellsword Iron Cap": { slot: "helmet", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Contract Leather Armor": { armorWeight: "light", slot: "chest", tier: 2, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Leather Sword Gloves": { slot: "gloves", tier: 1, bonuses: { accuracy: 1 }, source: "monster", region: "sanguivorum" },
  "Contract Sellsword Blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 2, bonuses: { atk: 4 }, source: "monster", region: "sanguivorum" },
  "Contract Guard Shield": { weaponCategory: "shield", slot: "offhand", tier: 2, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  // Road Convoy Guard V2 (Boots reuses "highland march boots" above)
  "Reinforced Sellsword Helm": { slot: "helmet", tier: 2, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Professional Mail Coat": { armorWeight: "heavy", slot: "chest", tier: 3, bonuses: { def: 5 }, source: "monster", region: "sanguivorum" },
  "Veteran Sword Gloves": { slot: "gloves", tier: 2, bonuses: { accuracy: 2 }, source: "monster", region: "sanguivorum" },
  "Veteran Contract Sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 7 }, source: "monster", region: "sanguivorum" },
  "Reinforced Contract Shield": { weaponCategory: "shield", slot: "offhand", tier: 3, bonuses: { def: 5 }, effects: ["sang_iag_ie002_contractors_endurance"], source: "monster", region: "sanguivorum" },
  "Travel-Worn Mercenary Cloak": { slot: "cloak", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  // Road Convoy Guard V3 (Boots reuses "border patrol greaves" above)
  "Veteran Mercenary War Helm": { slot: "helmet", tier: 3, bonuses: { def: 5 }, source: "monster", region: "sanguivorum" },
  "Master Sellsword Mail": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 8 }, source: "monster", region: "sanguivorum" },
  "Master Sword Gloves": { slot: "gloves", tier: 3, bonuses: { accuracy: 3 }, source: "monster", region: "sanguivorum" },
  "Master Contract Blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 5, bonuses: { atk: 10 }, source: "enemy_gear", region: "sanguivorum" },
  "Master Contract Shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 7 }, effects: ["sang_iag_ie002_contractors_endurance"], source: "monster", region: "sanguivorum" },
  "Mercenary Oath Ring": { slot: "rings", tier: 1, bonuses: { health: 2 }, source: "monster", region: "sanguivorum" },
  "Veteran Travel Cloak": { slot: "cloak", tier: 2, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  // Contract Marksman
  "Marksman's Hood": { slot: "helmet", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Contract Archer's Leather": { armorWeight: "light", slot: "chest", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Precision Crossbow Gloves": { slot: "gloves", tier: 2, bonuses: { accuracy: 3 }, source: "monster", region: "sanguivorum" },
  "Light Traveler Boots": { slot: "boots", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Contract Heavy Crossbow": { weaponCategory: "crossbow", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 6 }, effects: ["sang_iag_ie003_measured_aim"], source: "monster", region: "sanguivorum" },
  "Dark Marksman's Cloak": { slot: "cloak", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  "Sight Adjustment Kit": { slot: "trinkets", tier: 2, bonuses: { accuracy: 2 }, source: "monster", region: "sanguivorum" },
  // Free Company Captain
  "Free Company Captain's Helm": { slot: "helmet", tier: 3, bonuses: { def: 5 }, source: "monster", region: "sanguivorum" },
  "Captain's Mercenary Armor": { slot: "chest", tier: 4, bonuses: { def: 9, health: 5 }, source: "monster", region: "sanguivorum" },
  "Officer's Sword Gauntlets": { slot: "gloves", tier: 2, bonuses: { atk: 2 }, source: "monster", region: "sanguivorum" },
  "Reinforced Officer Boots": { slot: "boots", tier: 2, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Free Company Command Sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 5, bonuses: { atk: 10 }, source: "enemy_gear", region: "sanguivorum" },
  "Mercenary Captain's Shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 7 }, source: "monster", region: "sanguivorum" },
  "Mercenary Officer Signet": { slot: "rings", tier: 2, bonuses: { accuracy: 3 }, source: "monster", region: "sanguivorum" },
  "Captain's Travel Cloak": { slot: "cloak", tier: 2, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Free Company Standard": { slot: "trinkets", tier: 2, bonuses: { accuracy: 2 }, effects: ["sang_iag_ie004_company_standard"], source: "monster", region: "sanguivorum" },
  // Ovum Prizefighter
  "Prizefighter's Arena Harness": { armorWeight: "heavy", slot: "chest", tier: 3, bonuses: { def: 5 }, source: "monster", region: "sanguivorum" },
  "Arena Grip Wraps": { slot: "gloves", tier: 2, bonuses: { atk: 2, agility: 2 }, source: "monster", region: "sanguivorum" },
  "Arena Fighting Sandals": { slot: "boots", tier: 2, bonuses: { agility: 3 }, source: "monster", region: "sanguivorum" },
  "Ovum Prizefighter Trident": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 6 }, source: "monster", region: "sanguivorum" },
  "Weighted Arena Net": { weaponCategory: "dagger", slot: "offhand", tier: 2, bonuses: { accuracy: 2 }, source: "monster", region: "sanguivorum" },
  "Prizefighter's Token": { slot: "trinkets", tier: 2, bonuses: { health: 2 }, effects: ["sang_iag_ie005_arena_recognition"], source: "monster", region: "sanguivorum" },
  // Ovum Champion
  "Champion's Arena Helm": { slot: "helmet", tier: 3, bonuses: { def: 5 }, source: "monster", region: "sanguivorum" },
  "Ovum Champion Cuirass": { armorWeight: "heavy", slot: "chest", tier: 4, bonuses: { def: 10, health: 8 }, source: "monster", region: "sanguivorum" },
  "Champion's Fighting Gauntlets": { slot: "gloves", tier: 3, bonuses: { atk: 3, agility: 2 }, source: "monster", region: "sanguivorum" },
  "Champion's Arena Greaves": { slot: "boots", tier: 3, bonuses: { def: 3, agility: 2 }, source: "monster", region: "sanguivorum" },
  "Ovum Champion Sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 5, bonuses: { atk: 11 }, source: "enemy_gear", region: "sanguivorum" },
  "Champion's Arena Shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 8 }, effects: ["sang_iag_ie006_champions_poise"], source: "monster", region: "sanguivorum" },
  "Champion's Victory Signet": { slot: "rings", tier: 2, bonuses: { accuracy: 3 }, source: "monster", region: "sanguivorum" },
  "Champion's Victory Mantle": { slot: "cloak", tier: 3, bonuses: { def: 4 }, source: "monster", region: "sanguivorum" },
  "Ovum Championship Medal": { slot: "trinkets", tier: 2, bonuses: { health: 5 }, source: "monster", region: "sanguivorum" },
  // Contract Blade (Gloves reuses "Veteran Knife-Fighter's Gloves" above)
  "Concealed Assassin Leather": { armorWeight: "light", slot: "chest", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Quiet Travel Boots": { slot: "boots", tier: 2, bonuses: { agility: 2 }, source: "monster", region: "sanguivorum" },
  "Contract Killer's Short Sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 2, bonuses: { atk: 5 }, source: "monster", region: "sanguivorum" },
  "Concealed Contract Dagger": { weaponCategory: "dagger", damageType: "piercing", slot: "offhand", tier: 2, bonuses: { atk: 3 }, effects: ["sang_iag_ie007_concealed_edge"], source: "monster", region: "sanguivorum" },
  "Dark Contract Cloak": { slot: "cloak", tier: 1, bonuses: { def: 1 }, source: "monster", region: "sanguivorum" },
  // Veiled Executor
  "Executor's Concealed Hood": { slot: "helmet", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Reinforced Veiled Armor": { slot: "chest", tier: 3, bonuses: { def: 5 }, source: "monster", region: "sanguivorum" },
  "Precision Assassin Gloves": { slot: "gloves", tier: 2, bonuses: { accuracy: 3 }, source: "monster", region: "sanguivorum" },
  "Silent Executor Boots": { slot: "boots", tier: 2, bonuses: { agility: 3 }, source: "monster", region: "sanguivorum" },
  "Veiled Precision Blade": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 3, bonuses: { atk: 8 }, source: "monster", region: "sanguivorum" },
  "Executor's Poisoned Dagger": { weaponCategory: "dagger", damageType: "piercing", slot: "offhand", tier: 3, bonuses: { atk: 5 }, effects: ["sang_iag_ie008_toxic_preparation"], source: "monster", region: "sanguivorum" },
  "Veiled Contract Signet": { slot: "rings", tier: 2, bonuses: { accuracy: 2 }, source: "monster", region: "sanguivorum" },
  "Executor's Concealment Cloak": { slot: "cloak", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  // Arena Beastmaster (Gloves reuses "Reinforced Handler Gloves" above)
  "Arena Handler's Cap": { slot: "helmet", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Beastmaster's Protective Leather": { armorWeight: "light", slot: "chest", tier: 3, bonuses: { def: 5 }, source: "monster", region: "sanguivorum" },
  "Beastkeeper's Boots": { slot: "boots", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Arena Handler's Spear": { weaponCategory: "polearm", damageType: "piercing", slot: "mainhand", tier: 3, bonuses: { atk: 5 }, source: "monster", region: "sanguivorum" },
  "Weathered Arena Handler Cloak": { slot: "cloak", tier: 2, bonuses: { def: 2 }, source: "monster", region: "sanguivorum" },
  "Beastmaster's Whistle": { slot: "trinkets", tier: 2, bonuses: { accuracy: 2 }, effects: ["sang_iag_ie009_beastkeepers_instinct"], source: "monster", region: "sanguivorum" },
  // Militia Warleader
  "Warleader's Iron Helm": { slot: "helmet", tier: 3, bonuses: { def: 5 }, source: "monster", region: "sanguivorum" },
  "Reinforced Militia War Armor": { slot: "chest", tier: 4, bonuses: { def: 9, health: 5 }, source: "monster", region: "sanguivorum" },
  "Warleader's Heavy Gauntlets": { slot: "gloves", tier: 2, bonuses: { atk: 3 }, source: "monster", region: "sanguivorum" },
  "Warleader's Reinforced Boots": { slot: "boots", tier: 2, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Militia Warleader's Sword": { weaponCategory: "one_handed", damageType: "slashing", slot: "mainhand", tier: 5, bonuses: { atk: 10 }, source: "enemy_gear", region: "sanguivorum" },
  "Warleader's Heavy Shield": { weaponCategory: "shield", slot: "offhand", tier: 4, bonuses: { def: 7 }, source: "monster", region: "sanguivorum" },
  "Militia Warleader Cloak": { slot: "cloak", tier: 2, bonuses: { def: 3 }, source: "monster", region: "sanguivorum" },
  "Militia Rallying Standard": { slot: "trinkets", tier: 2, bonuses: { accuracy: 3 }, effects: ["sang_iag_ie010_rallying_standard"], source: "monster", region: "sanguivorum" },

  // Ability Tree Framework step 4 (23 Dec), placeholder: "respec uses
  // a rare item plus gold... a respec_token item and a gold cost of
  // 100 x level, until the Items chat names the real item and price."
  // source "placeholder" (tools/audit.js's own RESERVED_ITEM_SOURCES)
  // -- deliberately no real delivery path yet, same as any other
  // reserved/not-yet-built content tag.
  "a respec token": { slot: "consumable", tier: 1, bonuses: {}, respecToken: true, source: "placeholder" },
};

// Derived at load time: every "monster"-sourced item, grouped by tier, for
// rollCreatureLoot to draw from. Only tiers 1-4 exist here — see file
// header on why Legendary never enters this pool.
const COMBAT_LOOT_POOL = {};
for (const [name, def] of Object.entries(ITEM_DEFS)) {
  if (def.source !== "monster") continue;
  if (!COMBAT_LOOT_POOL[def.tier]) COMBAT_LOOT_POOL[def.tier] = [];
  COMBAT_LOOT_POOL[def.tier].push(name);
}

// Derived at load time: every "monster"-sourced item that also carries a
// `region` (nation) tag, grouped by [region][tier] — the regional sibling
// of COMBAT_LOOT_POOL, consulted by rollCreatureLoot when the defeated
// creature is itself nation-locked (BESTIARY's optional `nations` field).
const REGIONAL_LOOT_POOL = {};
for (const [name, def] of Object.entries(ITEM_DEFS)) {
  if (def.source !== "monster" || !def.region) continue;
  if (!REGIONAL_LOOT_POOL[def.region]) REGIONAL_LOOT_POOL[def.region] = {};
  if (!REGIONAL_LOOT_POOL[def.region][def.tier]) REGIONAL_LOOT_POOL[def.region][def.tier] = [];
  REGIONAL_LOOT_POOL[def.region][def.tier].push(name);
}

// Derived at load time: every "arena"/"arena_champion"-sourced item — the
// Legendary and Mythic rewards reserved specifically for the Grand Ovum
// (engine/arena.js), completely separate from rollCreatureLoot's tier-1-4
// COMBAT_LOOT_POOL above (Legendary+ never drops from an ordinary kill).
const ARENA_LOOT_POOL = [];
const ARENA_CHAMPION_LOOT_POOL = [];
for (const [name, def] of Object.entries(ITEM_DEFS)) {
  if (def.source === "arena") ARENA_LOOT_POOL.push(name);
  if (def.source === "arena_champion") ARENA_CHAMPION_LOOT_POOL.push(name);
}

// Derived at load time: every "job"-sourced item that also carries a
// `region` tag, grouped by [region][tier] — consulted by data/jobs.js's
// rewardForDifficulty so a job posted on a given nation's board can hand
// out that nation's own gear instead of only the generic LOOT_BY_TIER
// list. Defined here (not in jobs.js, which loads first) since ITEM_DEFS
// only exists once this file has parsed; jobs.js reads this global at
// call time, well after both files have loaded.
const REGIONAL_JOB_LOOT_POOL = {};
for (const [name, def] of Object.entries(ITEM_DEFS)) {
  if (def.source !== "job" || !def.region) continue;
  if (!REGIONAL_JOB_LOOT_POOL[def.region]) REGIONAL_JOB_LOOT_POOL[def.region] = {};
  if (!REGIONAL_JOB_LOOT_POOL[def.region][def.tier]) REGIONAL_JOB_LOOT_POOL[def.region][def.tier] = [];
  REGIONAL_JOB_LOOT_POOL[def.region][def.tier].push(name);
}

function getItemDef(itemName) {
  return ITEM_DEFS[itemName] || null;
}

function itemRarityName(tier) {
  return ITEM_RARITY_NAMES[tier] || "Common";
}

// e.g. "Common, +1 Attack" — used to annotate equip/unequip messages and
// the equipment tab; "" for anything with no registry entry (equippable
// via inference alone, but mechanically inert until authored here).
function formatItemBonuses(item) {
  const def = getItemDef(item);
  if (!def) return "";
  const parts = Object.entries(def.bonuses).map(([k, v]) => `+${scaledStat(k, v)} ${STAT_LABELS[k] || k}`); // v0.11: shown at PLAYER_STAT_SCALE, what it really grants
  return parts.length ? `${itemRarityName(def.tier)}, ${parts.join(", ")}` : itemRarityName(def.tier);
}

function formatItemLine(item) {
  const bonusText = formatItemBonuses(item);
  return bonusText ? `${item} (${bonusText})` : item;
}

// Short "what it is, what it does" line for the inventory panel's
// expanded item view — composed entirely from fields the registry
// already carries (slot, tier, bonuses), since no item has hand-authored
// flavor text yet. Falls back to a generic line for anything without a
// registry entry (equippable only via inferEquipSlot's guesswork).
function itemDescription(item) {
  const def = getItemDef(item);
  if (!def) return "An item of uncertain make.";
  if (def.slot === "consumable") return `${itemRarityName(def.tier)} consumable — ${describeUseEffect(def.useEffect)}`;
  const slotLabel = def.slot === "trinkets" ? EQUIP_SLOT_LABELS.trinkets : (EQUIP_SLOT_LABELS[def.slot] || def.slot);
  const bonusParts = Object.entries(def.bonuses || {}).map(([k, v]) => `+${scaledStat(k, v)} ${STAT_LABELS[k] || k}`); // v0.11: PLAYER_STAT_SCALE
  const bonusText = bonusParts.length ? bonusParts.join(", ") : "no stat bonus";
  return `${itemRarityName(def.tier)} ${slotLabel} — ${bonusText}.`;
}

// Mirrors applyConsumableEffect's own branches (combat.js) — kept in sync
// with whatever useEffect.type that function actually knows how to apply.
function describeUseEffect(effect) {
  if (!effect) return "does nothing when used.";
  if (effect.type === "heal") return `restores ${Math.round(effect.pct * 100)}% of max health when used.`;
  if (effect.type === "buff") return `grants +${scaledStat(effect.stat, effect.amount)} ${STAT_LABELS[effect.stat] || effect.stat} for ${effect.turns} turns in combat.`;
  if (effect.type === "cleanse") return effect.all ? "clears every active status effect." : `clears: ${(effect.statuses || []).join(", ")}.`;
  // Injury System v0.2.
  if (effect.type === "rallyFromDowned") return `an ally can use this on you while you're downed, bringing you back into the fight at ${Math.round((effect.pct || 0.25) * 100)}% max health.`;
  if (effect.type === "injuryDowngrade") return "turns one severe injury into a minor one (never removes it), once per injury, outside combat only.";
  return "does something when used.";
}

// Placeholder salvage yield for a generic item with no authored dismantle
// list yet — loosely scaled by tier so higher-tier gear at least LOOKS
// more valuable to break down, pending real per-item components.
function genericDismantleFallback(tier) {
  const t = tier || 1;
  if (t >= 4) return ["a fragment of refined ore", "a handful of scrap components", "a strip of salvaged binding"];
  if (t >= 2) return ["a fragment of refined ore", "a handful of scrap components"];
  return ["a handful of scrap components"];
}

// What dismantling one unit of this item yields — data/items.js's own
// registry entry's `dismantle` field when the item has one (the schema
// each item will eventually get authored per-item components in), else
// the generic tier-scaled placeholder above.
function dismantleComponents(item) {
  const def = getItemDef(item);
  if (def && def.dismantle) return def.dismantle;
  return genericDismantleFallback(def ? def.tier : 1);
}

// Shop pricing (engine/shop.js). Buy price scales CUBICALLY with tier —
// 20/160/540/1,280/2,500/4,320/6,860/10,240 gold for tiers 1-8 — steeper
// than the old quadratic curve on purpose: the economy simulation showed
// tiers 2-4 pricing had income outrunning it (tier-3-across-all-slots
// saturation by level 10, ~29,000g sitting idle at level 25). Tier 1
// deliberately keeps the same value either formula gives it (20g) — early
// game (levels 1-5) was already confirmed healthy and isn't the target
// here. Shop STOCK was only ever tier 1-3 until the tier-4 entries added
// alongside this change (see items above's source:"shop" entries) — a
// player's own tier 4+ loot is still sellable at this same formula's
// rate regardless. Merchant's Eye (a long-authored-but-inert effect on
// several items — "Shop purchase prices -5%, sale prices +5%") and its
// Sahrimor 2pc upgrade to 10% are the only price modifiers.
function shopBuyPrice(itemName, state) {
  const def = getItemDef(itemName);
  if (!def) return null;
  const base = 20 * def.tier * def.tier * def.tier;
  const discount = state ? merchantsEyeRate(state) : 0;
  return Math.max(1, Math.round(base * (1 - discount)));
}

const SHOP_SELL_RATE = 0.4;
// v2 follow-up: sell price deliberately stays on the OLD quadratic base
// (20*tier^2), NOT the new cubic buy-price curve above — the first pass
// let it inherit the cube ("no separate change needed"), and the
// simulation showed that was the actual problem: it made selling a
// displaced item proportionally more lucrative at the same rate buying
// got more expensive, so the greedy upgrade loop's buy-then-sell cycle
// cancelled out most of the intended sink (cumulative resale income came
// in 3.3x higher than the old formula, and idle gold at level 25 rose
// instead of falling). Decoupling this is the fix being tested: buy price
// is the real lever now, sell price no longer moves with it.
// Ritual items (slot: "ritual", e.g. "a shard of returning breath")
// aren't sellable — they're a rare quest resource, not commodity gear;
// see engine/parser.js's cmdEquip for the same exclusion on the equip side.
function shopSellPrice(itemName, state) {
  const def = getItemDef(itemName);
  if (!def || def.slot === "ritual") return null;
  const base = Math.round(20 * def.tier * def.tier * SHOP_SELL_RATE);
  const bonus = state ? merchantsEyeRate(state) : 0;
  return Math.max(1, Math.round(base * (1 + bonus)));
}

function merchantsEyeRate(state) {
  if (!hasEffect(state, "merchants_eye")) return 0;
  return hasSetTier(state, "Sahrimor", 2) ? 0.1 : 0.05;
}

// Sums every equipped item's bonus to a given stat (atk/def/health/magic/
// knowledge). Unlisted items contribute 0 — see file header.
function equipmentBonus(state, statKey) {
  let total = 0;
  for (const slot of EQUIP_SLOTS) {
    const items = slot === "trinkets" ? state.equipment.trinkets : (state.equipment[slot] ? [state.equipment[slot]] : []);
    for (const item of items) {
      const def = ITEM_DEFS[item];
      if (def && def.bonuses && def.bonuses[statKey]) total += def.bonuses[statKey];
    }
  }
  return total;
}

// Flattens resolveEnemyEquipment(creature, creature.level) (engine/
// combat.js — defined later in load order, but only ever CALLED at
// runtime, well after every script has loaded) into a plain list of item
// names, same shape as combat.js's own enemyEquipmentBonus flattening —
// a trinket array counts each item as its own entry. [] for a creature
// with no equipment at all (wildlife), which rollCreatureLoot below
// takes as "fall back to the general/regional wildlife pools."
function wornItemsFor(creature) {
  const equipment = resolveEnemyEquipment(creature, creature.level);
  if (!equipment) return [];
  const items = [];
  for (const value of Object.values(equipment)) {
    for (const item of [].concat(value || [])) items.push(item);
  }
  return items;
}

// Loot Reachability Fixes v2.1 (Tyler, 5 Nov): once a Normal-rank
// wearer's drop roll succeeds, it picks from its own tier-5+ worn items
// only this share of the time, and from its tier <= 4 worn items the
// rest — per-item down-weighting doesn't work here, since several
// Normal bands are MOSTLY tier-5+ (7 of 8, 6 of 9, 5 of 9 items), which
// would still make Legendary/Mythic the common case. Net per-kill rate
// for a Normal wearer with any tier-5+ piece: ~0.8% (8% base drop chance
// x 10% share) for a high-tier piece specifically, ~7.2% for everything
// else, however many high-tier pieces it actually wears. Elite/Boss/
// World Boss are absent (no cap — plain uniform pick), so tightening
// those later is a data change here, not a code change.
const HIGH_TIER_WORN_SHARE = { normal: 0.1 };

// Whether/what a defeated creature drops. Loot Reachability Fixes (v2):
// an equipped creature (every codex humanoid, plus Dregnar Ashvein) drops
// ONLY one random piece of its own worn gear (or, for a `dropsAllWorn`
// creature — Dregnar Ashvein, a one-time endgame World Boss — every
// piece, guaranteed, no roll at all), or nothing — never the general/
// regional wildlife pools below, which stay wildlife-only. Creatures with
// no equipment at all (wildlife, Legion Hound included) are unaffected,
// scaled to Spawn Rarity (common/uncommon/rare/epic/unique) instead of
// the old flat tier number — still capped at item tier 4/Masterwork even
// for Unique kills, since tier 5+ wildlife loot isn't a thing this pool
// has ever carried. Drop chance climbs with rarity (and Danger Class)
// either way, Master Appraiser's 6pc set bonus still raises it by 20%
// (relative) either way, and nation-locked WILDLIFE (BESTIARY's optional
// `nations` field) still has a 50% chance to draw from that nation's
// REGIONAL_LOOT_POOL instead of the generic pool, when one exists at
// this tier — humanoids never reach that check now, since their own
// worn-gear branch returns first.
const ITEM_TIER_BY_SPAWN_RARITY = { common: 1, uncommon: 2, rare: 3, epic: 4, unique: 4 };
function rollCreatureLoot(state, creature) {
  const worn = wornItemsFor(creature); // flattened resolveEnemyEquipment(creature, creature.level); trinket arrays count each item
  if (worn.length) {
    if (creature.dropsAllWorn) return worn.slice();
    let chance = (0.08 + spawnRarityRank(creature) * 0.08) * dangerClassMultiplier(creature.dangerClass);
    if (hasSetTier(state, "Master Appraiser", 6)) chance *= 1.2;
    if (Math.random() >= chance) return null;
    const highShare = HIGH_TIER_WORN_SHARE[creature.dangerClass];
    if (highShare != null) {
      const high = worn.filter((n) => ITEM_DEFS[n] && ITEM_DEFS[n].tier >= 5);
      const low = worn.filter((n) => !(ITEM_DEFS[n] && ITEM_DEFS[n].tier >= 5));
      const pool = !low.length ? high : !high.length ? low : Math.random() < highShare ? high : low;
      return pool[Math.floor(Math.random() * pool.length)];
    }
    return worn[Math.floor(Math.random() * worn.length)];
  }
  const rarity = creature.spawnRarity || DEFAULT_SPAWN_RARITY;
  const tier = ITEM_TIER_BY_SPAWN_RARITY[rarity] || ITEM_TIER_BY_SPAWN_RARITY[DEFAULT_SPAWN_RARITY];
  let dropChance = (0.08 + spawnRarityRank(creature) * 0.08) * dangerClassMultiplier(creature.dangerClass);
  if (hasSetTier(state, "Master Appraiser", 6)) dropChance *= 1.2;
  if (Math.random() >= dropChance) return null;
  if (creature.nations && creature.nations.length) {
    const nation = creature.nations[Math.floor(Math.random() * creature.nations.length)];
    const regionalPool = REGIONAL_LOOT_POOL[nation] && REGIONAL_LOOT_POOL[nation][tier];
    if (regionalPool && regionalPool.length && Math.random() < 0.5) {
      return regionalPool[Math.floor(Math.random() * regionalPool.length)];
    }
  }
  const pool = COMBAT_LOOT_POOL[tier];
  if (!pool || !pool.length) return null;
  return pool[Math.floor(Math.random() * pool.length)];
}
