using System;
using System.Collections.Generic;
using System.Linq;

namespace Fragmenta.Engine
{
    /// <summary>
    /// What the player or a companion is wearing and what it adds (js/data/equipment.js,
    /// js/data/sets.js). Refuses gear that does something that isn't ported.
    /// </summary>
    public sealed class Equipment
    {
        // Must match PORTED_EFFECTS, PARTY_EFFECTS, SPELL_EFFECTS, TREE_EFFECTS and REGALIA_EFFECTS in tools/unity/ported_gear.js.
        private static readonly HashSet<string> PortedEffects = new HashSet<string>
        {
            "guarded_strike", "opening_reach", "crushing_impact", "executioner", "armor_crack", "deep_cut", "regrowth", "hunters_instinct",
            "momentum", "perfect_balance", "corrosionproof", "riposte",
            "hamstring", "last_stand", "blood_debt", "unbreakable", "execution_protocol", "living_steel", "temporal_echo", "guardian_spirit", "soul_leech",
            "unsettling", "weavers_insight",
            // Only with a companion.
            "sang_cu_ie010_officers_intercession", "sang_sec_ie005_gatekeepers_stand", "sang_sec_ie010_protective_intercession",
            // Only for elemental abilities.
            "elemental_focus", "conduit_ease", "surging_conduit", "spell_echo", "rivers_favor", "conduit_mastery", "brace", "patient_aim",
            "feinting_edge", "arcane_overflow", "precision_formula", "twin_rivers", "arcane_convergence", "world_walker", "trailblazer",
            "seedbearer", "living_forge", "hourglass_reserve", "swift_passage", "eureka", "river_harmony",
            // Only for abilities from trees.
            "perfect_recall", "tactical_memory", "perfect_timing", "master_strategist", "evasive_guard",
            // Only on pieces of a Divine Regalia.
            "living_current", "rooted_resolve", "flourishing_soul", "natures_persistence", "endless_bloom", "between_worlds", "passing_whisper", "soul_ledger",
            "foreseen_strike", "every_choice_matters", "guided_footsteps", "worthy_challenge", "unbroken_line", "battle_tempered", "victors_momentum", "clash_of_steel",
            "rally_the_line", "endless_study", "prepared_response", "expanding_mind", "archive_eternal", "compassions_grace", "shared_burden", "unwavering_devotion",
            "faithful_heart", "calming_presence", "love_endures", "loaded_dice", "fortunes_favor", "winds_of_change", "unlikely_outcome", "never_where_expected",
            "stones_patience", "unyielding_wall", "bedrock", "ordered_mind", "lasting_foundation", "momentum_unbound", "open_road", "wanderers_reward",
            "tempered_steel", "reinforced", "work_refines", "master_craftsman", "flowing_waters", "cleansing_current", "adaptive_tide", "mercys_gift",
            "patient_current", "calm_waters", "borrowed_seconds", "timeless_guard", "perfect_memory", "unhurried_step",
        };

        // Must match COMPANION_PORTED_EFFECTS there.
        private static readonly HashSet<string> CompanionPortedEffects = new HashSet<string>
        {
            "guarded_strike", "opening_reach", "executioner", "hunters_instinct", "riposte", "temporal_echo", "guardian_spirit",
            "brace", "feinting_edge", "tactical_memory",
        };

        private readonly GameData _data;
        private readonly Dictionary<string, List<string>> _worn;

        private readonly HashSet<string> _effects = new HashSet<string>();
        private readonly HashSet<string> _setBonuses = new HashSet<string>();
        private readonly Dictionary<string, double> _bonuses = new Dictionary<string, double>();

        private readonly bool _forCompanion;

        public Equipment(GameData data, bool forCompanion = false)
        {
            _forCompanion = forCompanion;
            _data = data;
            _worn = data.EquipSlots.ToDictionary(s => s.Id, s => new List<string>());
        }

        /// <summary>The items in one slot. Only trinkets have more than one.</summary>
        public IReadOnlyList<string> In(string slot) => _worn[slot];

        /// <summary>Everything worn, in slot order.</summary>
        public IEnumerable<string> All => _data.EquipSlots.SelectMany(s => _worn[s.Id]);

        public Item? Mainhand => Defined(_worn["mainhand"]).FirstOrDefault();

        public Item? Offhand => Defined(_worn["offhand"]).FirstOrDefault();

        public bool HasShield => Offhand?.WeaponCategory == "shield";

        /// <summary>A second weapon, not a shield or a focus.</summary>
        public bool HasOffhandWeapon => Offhand?.WeaponCategory != null && _data.OffhandWeaponCategories.Contains(Offhand.WeaponCategory);

        /// <summary>A mainhand weapon that could be used in the other hand too, for Light Step.</summary>
        public bool HasLightWeapon => Mainhand?.WeaponCategory != null && _data.OffhandWeaponCategories.Contains(Mainhand.WeaponCategory);

        public bool IsTwoHanded => Mainhand?.WeaponCategory != null && _data.TwoHandedCategories.Contains(Mainhand.WeaponCategory);

        public string? ArmorWeight => Defined(_worn["chest"]).FirstOrDefault()?.ArmorWeight;

        public bool Wields(string weaponCategory) => Mainhand?.WeaponCategory == weaponCategory;

        public bool HasEffect(string id) => _effects.Contains(id);

        /// <summary>Whether enough pieces of a set are worn for one of ItemSet.Specials.</summary>
        public bool HasSetBonus(string id) => _setBonuses.Contains(id);

        /// <summary>What items and sets add to a stat, before it is scaled.</summary>
        public double Bonus(string stat)
        {
            if (_bonuses.TryGetValue(stat, out double total)) return total;
            total = ItemBonus(stat);
            foreach (KeyValuePair<string, ItemSet> set in _data.Sets)
            {
                int pieces = Pieces(set.Key);
                foreach (KeyValuePair<int, Dictionary<string, double>> tier in set.Value.Bonuses)
                {
                    if (pieces >= tier.Key && tier.Value.TryGetValue(stat, out double amount)) total += amount;
                }
            }
            return _bonuses[stat] = total;
        }

        /// <summary>What the items add without their sets.</summary>
        public double ItemBonus(string stat) => Defined(All).SelectMany(i => i.Bonuses).Where(b => b.Stat == stat).Sum(b => b.Amount);

        internal void Add(string slot, string name)
        {
            if (_forCompanion && _data.CompanionUnportedItems.Contains(name)) throw new NotSupportedException($"{name} is not ported yet.");
            if (_data.Items.TryGetValue(name, out Item? item))
            {
                string? effect = item.Effects.Find(e => _forCompanion ? !CompanionPortedEffects.Contains(e) && !_data.CompanionInertEffects.Contains(e) : !PortedEffects.Contains(e) && !_data.InertEffects.Contains(e));
                if (effect != null) throw new NotSupportedException($"{name}: the {effect} effect is not ported yet{(_forCompanion ? " for companions" : "")}.");
                int? stop = item.Set == null ? null : _forCompanion ? _data.Sets[item.Set].CompanionFirstUnportedTier : _data.Sets[item.Set].FirstUnportedTier;
                if (stop != null && Pieces(item.Set!) + 1 >= stop) throw new NotSupportedException($"{name}: this many pieces of the {item.Set} set are not ported yet.");
            }
            _worn[slot].Add(name);
            FindEffects();
        }

        internal void Remove(string slot, string name)
        {
            _worn[slot].Remove(name);
            FindEffects();
        }

        // Kept, because a single attack asks for many of them.
        private void FindEffects()
        {
            _bonuses.Clear();
            _effects.Clear();
            _effects.UnionWith(Defined(All).SelectMany(i => i.Effects));
            _setBonuses.Clear();
            _setBonuses.UnionWith(_data.Sets.SelectMany(s => s.Value.Specials.Where(special => Pieces(s.Key) >= special.Value)).Select(special => special.Key));
        }

        private int Pieces(string set) => Defined(All).Count(i => i.Set == set);

        private IEnumerable<Item> Defined(IEnumerable<string> names) => names.Where(_data.Items.ContainsKey).Select(n => _data.Items[n]);
    }
}
