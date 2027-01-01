using System;
using System.Collections.Generic;

namespace Fragmenta.Engine
{
    // Healing, and what the Divine Regalia and its pieces leave behind after a fight.
    public sealed partial class GameState
    {
        // ---- Healing ----

        /// <summary>
        /// Heals up to the maximum, or not at all while down, and returns how much that was. `line`
        /// says so, unless it was nothing and that isn't worth saying. What happens to healing
        /// that doesn't fit is always said.
        /// </summary>
        internal int Heal(int amount, List<string> lines, Func<int, string>? line = null, bool always = false)
        {
            int wanted = Downed || amount <= 0 ? 0 : WithStrongerHealing(amount);
            int healed = Math.Min(wanted, MaxHealth - Health);
            Health += healed;
            if (healed > 0 && Combat != null) GrowFromHealing(Combat);
            if (line != null && (healed > 0 || always)) lines.Add(line(healed));
            if (wanted > healed && Combat != null && Equipment.HasSetBonus("overflowing_life")) Overflow(Combat, wanted - healed, lines);
            return healed;
        }

        /// <summary>The same, but says nothing at all when nothing was healed.</summary>
        internal int HealOrSayNothing(int amount, List<string> lines, Func<int, string> line)
        {
            var said = new List<string>();
            int healed = Heal(amount, said, line);
            if (healed > 0) lines.AddRange(said);
            return healed;
        }

        // Each is rounded before the next.
        private int WithStrongerHealing(int amount)
        {
            if (Equipment.HasEffect("flourishing_soul")) amount = JsMath.Round(amount * 1.5);
            if (Equipment.HasSetBonus("blessing_of_compassion")) amount = JsMath.Round(amount * 1.25);
            if (Combat != null && Combat.Is(DivineAvatar.Devotion)) amount *= 2;
            if (Combat != null && Combat.Is(DivineAvatar.Endurance)) amount = JsMath.Round(amount * 1.5);
            if (Equipment.HasEffect("mercys_gift") && Health < MaxHealth * 0.5) amount = JsMath.Round(amount * 1.5);
            return amount;
        }

        // JAVASCRIPT BUG, not copied: with Living Current, Compassion's Grace or Endless Current, healing
        // outside a fight stops the JavaScript game (`livingCurrentOnHeal`).
        private void GrowFromHealing(CombatState combat)
        {
            if (Equipment.HasEffect("living_current")) combat.LivingCurrent = Math.Min(5, combat.LivingCurrent + 1);
            if (Equipment.HasEffect("compassions_grace")) combat.CompassionsGrace = Math.Min(5, combat.CompassionsGrace + 1);
            if (!Equipment.HasSetBonus("endless_current")) return;
            combat.EndlessCurrent = Math.Min(5, combat.EndlessCurrent + 1);
            int turns = LastsFor(3), amount = Strengthened(Scaled(combat.EndlessCurrent * 2));
            combat.Strengthen(turns, attack: amount, magic: amount, defense: amount);
        }

        private void Overflow(CombatState combat, int extra, List<string> lines)
        {
            int had = combat.TempHealth;
            combat.TempHealth = Math.Max(had, Math.Min(JsMath.Round(MaxHealth * 0.3), had + extra));
            if (combat.TempHealth > had) lines.Add($"Overflowing Life — the excess crystallizes into {combat.TempHealth - had} Temporary Health.");
        }

        // ---- Something good that the player gives themselves for a few rounds ----

        /// <summary>How long it lasts. Heartward Bond gives a little more of everything for as long.</summary>
        internal int LastsFor(int turns)
        {
            if (Equipment.HasEffect("faithful_heart")) turns += 1;
            if (Equipment.HasSetBonus("heartward_bond")) Combat!.Strengthen(turns, Scaled(2), Scaled(2), Scaled(2));
            // JAVASCRIPT BUG, copied: with Blessing of Creation everything lasts 1.25 turns, which is as
            // good as 2. Its 1.25 is meant for the amount (`threadStatusAppliedDuration`).
            Combat!.TurnsAreUneven = Equipment.HasSetBonus("blessing_of_creation");
            return Combat.TurnsAreUneven ? 2 : turns;
        }

        /// <summary>Blessing of Creation: Attack, Defense, Magic or Knowledge for a few rounds is a quarter more.</summary>
        internal int Strengthened(int amount) => Equipment.HasSetBonus("blessing_of_creation") ? JsMath.Round(amount * 1.25) : amount;

        // ---- After a fight. Sleeping ends the first two, but isn't ported. ----

        /// <summary>Attack from Victor's Momentum, before it is scaled.</summary>
        public int VictorsMomentum { get; internal set; }

        /// <summary>Magic from Passing Whisper, before it is scaled. Up to 15.</summary>
        public int PassingWhisper { get; internal set; }

        /// <summary>Archive Eternal: kinds of creature killed while it was worn. Each gives 1 Knowledge.</summary>
        public HashSet<string> SpeciesRecorded { get; } = new HashSet<string>();

        /// <summary>Enemies killed while Soul Ledger was worn. Each hundredth gives a choice.</summary>
        public int Souls { get; set; }

        public bool PendingSoulChoice { get; internal set; }
        public int HealthFromSouls { get; private set; }
        public int MagicFromSouls { get; private set; }
        public int DefenseFromSouls { get; private set; }

        /// <summary>Soul Ledger's gift: "health", "magic" or "defense".</summary>
        internal string TakeSoulGift(string gift)
        {
            switch (gift)
            {
                case "health": HealthFromSouls += 1; break;
                case "magic": MagicFromSouls += 1; break;
                case "defense": DefenseFromSouls += 1; break;
                default: return "Choose 'health', 'magic', or 'defense' for the Soul Ledger's permanent gift.";
            }
            PendingSoulChoice = false;
            RecomputeStats();
            return $"Soul Ledger — a permanent gift. +{Scaled(1)} {(gift == "health" ? "max Health" : gift == "magic" ? "Magic" : "Defense")}.";
        }
    }
}
