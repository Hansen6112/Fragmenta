using System;
using System.Collections.Generic;
using System.Linq;

namespace Fragmenta.Engine
{
    // Commands about companions (js/engine/parser.js, js/engine/formation.js).
    public sealed partial class Game
    {
        private static readonly string[] Stances = { Companion.Aggressive, Companion.Defensive, Companion.Support };
        private static readonly string[] FrontFirst = { "F2", "F1", "F3", "B2", "B1", "B3" }, BackFirst = { "B2", "B1", "B3", "F2", "F1", "F3" };

        /// <summary>Changes how a companion fights. It doesn't use up the round.</summary>
        public List<string> SetStance(string name, string stance)
        {
            if (!Stances.Contains(stance)) return new List<string> { $"\"{stance}\" isn't a stance. Choose one of: {string.Join(", ", Stances)}." };
            Companion? companion = FindCompanion(name);
            if (companion == null) return new List<string> { NobodyMatches(name) };
            companion.Stance = stance;
            return new List<string> { $"{companion.Name} shifts to a {stance} stance." };
        }

        /// <summary>Gives a companion, or "me", a place such as "b1" from the next fight on.</summary>
        public List<string> SetPosition(string name, string position)
        {
            if (State.Combat != null) return new List<string> { "Formation can only be changed outside combat — try again once this fight is over." };
            string place = position.ToUpperInvariant();
            if (!FrontFirst.Contains(place)) return new List<string> { $"\"{position}\" isn't a position. Choose one of: {string.Join(", ", FrontFirst.OrderByDescending(p => p[0]).ThenBy(p => p[1])).ToLowerInvariant()}." };
            bool player = new[] { "player", "me", "you", "myself" }.Contains(name.ToLowerInvariant());
            Companion? companion = player ? null : FindCompanion(name);
            if (!player && companion == null) return new List<string> { $"No one in your party matches \"{name}\", and that's not you either." };
            State.Formation[companion?.Id ?? "player"] = place;
            return new List<string> { $"{companion?.Name ?? "You"} takes position {place}, starting next fight." };
        }

        public List<string> ResetPositions()
        {
            if (State.Combat != null) return new List<string> { "Formation can only be changed outside combat — try again once this fight is over." };
            State.Formation.Clear();
            return new List<string> { "Formation reset to automatic placement." };
        }

        /// <summary>Hands the first carried item whose name contains this text to a companion, who puts it on.</summary>
        public List<string> Give(string itemName, string name)
        {
            if (State.Combat != null) return State.Downed ? DownedRound() : Busy();
            Companion? companion = FindCompanion(name);
            if (companion == null) return new List<string> { NobodyMatches(name) };
            string? item = State.Inventory.Find(i => Matches(i, itemName));
            if (item == null) return new List<string> { $"You aren't carrying \"{itemName}\"." };
            _data.Items.TryGetValue(item, out Item? defined);
            string? slotId = defined?.Slot;
            if (defined == null) _data.UndefinedItemSlots.TryGetValue(item, out slotId);
            if (slotId == null) return new List<string> { $"{item} isn't something {companion.Name} can use." };
            if (slotId == "consumable") return new List<string> { $"{item} isn't gear — it stays in the shared pack for anyone to 'use'." };
            EquipSlot? slot = _data.EquipSlots.Find(s => s.Id == slotId);
            if (slot == null) return new List<string> { $"{item} isn't gear — it's not something {companion.Name} can wear or wield." };

            Equipment worn = companion.Equipment;
            string? mainhand = worn.In("mainhand").FirstOrDefault();
            if (slot.Id == "offhand" && mainhand != null && IsTwoHanded(mainhand)) return new List<string> { $"{companion.Name} can't wield {item} one-handed — both hands are full with {mainhand}." };
            if (slot.Capacity > 1 && worn.In(slot.Id).Count >= slot.Capacity) return new List<string> { $"{companion.Name}'s trinket slots are both full. Reclaim one first." };

            string? current = slot.Capacity > 1 ? null : worn.In(slot.Id).FirstOrDefault();
            string? offhand = slot.Id == "mainhand" && IsTwoHanded(item) ? worn.In("offhand").FirstOrDefault() : null;
            var lines = new List<string>();
            if (current != null)
            {
                worn.Remove(slot.Id, current);
                State.Inventory.Add(current);
                lines.Add($"{companion.Name} hands back {current} to make room.");
            }
            if (offhand != null)
            {
                worn.Remove("offhand", offhand);
                State.Inventory.Add(offhand);
                lines.Add($"{item} needs both hands — {companion.Name} stows {offhand}.");
            }
            worn.Add(slot.Id, item);
            State.Inventory.Remove(item);
            companion.RecomputeStats(companion.Level);
            lines.Add($"You hand {Text.ItemLine(_data, item)} to {companion.Name}. ({slot.Label})");
            return lines;
        }

        /// <summary>Takes back the first item a companion wears whose name contains this text.</summary>
        public List<string> Reclaim(string itemName, string name)
        {
            if (State.Combat != null) return State.Downed ? DownedRound() : Busy();
            Companion? companion = FindCompanion(name);
            if (companion == null) return new List<string> { NobodyMatches(name) };
            foreach (EquipSlot slot in _data.EquipSlots)
            {
                string? item = companion.Equipment.In(slot.Id).FirstOrDefault(i => Matches(i, itemName));
                if (item == null) continue;
                companion.Equipment.Remove(slot.Id, item);
                State.Inventory.Add(item);
                companion.RecomputeStats(companion.Level);
                return new List<string> { $"You reclaim {item} from {companion.Name}." };
            }
            return new List<string> { $"No one in your party has \"{itemName}\" equipped." };
        }

        private Companion? FindCompanion(string name) => State.Party.Find(c => c.Alive && Matches(c.Name, name));

        private static string NobodyMatches(string name) => $"No one in your party matches \"{name}\".";

        // Chosen places first, then the front row for whoever fights up close.
        private Dictionary<string, string> Positions()
        {
            var positions = new Dictionary<string, string>();
            List<string> everyone = new[] { "player" }.Concat(State.Party.Where(c => c.Alive).Select(c => c.Id)).ToList();
            foreach (string id in everyone)
            {
                if (State.Formation.TryGetValue(id, out string? chosen) && !positions.ContainsValue(chosen)) positions[id] = chosen;
            }
            foreach (string id in everyone.Where(id => !positions.ContainsKey(id)).ToList())
            {
                string[] order = id == "player" && (State.AttacksFromAfar || State.Element != null) ? BackFirst : FrontFirst;
                positions[id] = order.First(p => !positions.ContainsValue(p));
            }
            return positions;
        }
    }
}
