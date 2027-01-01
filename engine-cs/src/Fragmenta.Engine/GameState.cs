using System;
using System.Collections.Generic;
using System.Linq;

namespace Fragmenta.Engine
{
    /// <summary>
    /// The player's character (js/engine/state.js).
    /// </summary>
    public sealed class GameState
    {
        private readonly GameData _data;
        private readonly Race _race;
        private readonly Origin _origin;
        private readonly CharacterClass _class;
        private readonly StatTable _pointBuy;

        /// <summary>`element` is for a Mage or Bruise, who always has one.</summary>
        public GameState(GameData data, string race, string origin, string characterClass, StatTable? pointBuy = null, int level = 1, string? element = null)
        {
            if (!data.Classes.ContainsKey(characterClass)) throw new NotSupportedException($"The {characterClass} class is not ported yet.");
            _data = data;
            _race = data.Races[race];
            _origin = data.Origins[origin];
            _class = data.Classes[characterClass];
            _pointBuy = pointBuy ?? new StatTable();
            if (_class.IsMage != (element != null)) throw new ArgumentException(_class.IsMage ? $"A {_class.Name} needs an element." : $"A {_class.Name} has no element.", nameof(element));
            if (element != null && !data.Elements.ContainsKey(element)) throw new ArgumentException($"There is no element called {element}.", nameof(element));
            Element = ActiveElement = element;
            Class = characterClass;
            Level = level;
            Gold = _origin.Gold;
            Inventory = new List<string>(_origin.Inventory);
            Equipment = new Equipment(data);
            RecomputeStats();
            Health = MaxHealth;
        }

        public string Class { get; }

        /// <summary>What a Mage or Bruise attacks with, or null.</summary>
        public string? Element { get; }

        /// <summary>A second one, from Twin Attunement.</summary>
        public string? SecondElement { get; internal set; }

        /// <summary>The one that spells from trees are made of. The player can change it.</summary>
        public string? ActiveElement { get; internal set; }

        /// <summary>A Mage still has to choose it.</summary>
        public bool PendingElementChoice { get; internal set; }

        /// <summary>What a tree has made of the first one, such as "divine".</summary>
        public Attunement? Attuned { get; private set; }

        /// <summary>The one whose ability the player can use, if it has one.</summary>
        public string? FirstElement => Attuned?.Element ?? Element;
        public int Level { get; private set; }
        public int Xp { get; set; }
        public int SkillPoints { get; private set; } = 1;
        public int AbilityPoints { get; set; }
        public int Gold { get; set; }
        public List<string> Inventory { get; }
        public Equipment Equipment { get; }

        public int Health { get; set; }
        public int MaxHealth { get; private set; }
        public int Atk { get; private set; }
        public int Def { get; private set; }
        public int Magic { get; private set; }
        public int Knowledge { get; private set; }
        public int Speed { get; private set; }
        public int Accuracy { get; private set; }
        public int Agility { get; private set; }

        // ---- Ability trees ----

        /// <summary>What has been learned, to its rank, in the order it was learned.</summary>
        public Dictionary<string, int> Learned { get; } = new Dictionary<string, int>();

        public HashSet<string> DiscoveredTrees { get; } = new HashSet<string>();
        public HashSet<string> StoryMoments { get; } = new HashSet<string>();
        internal HashSet<string> ImmuneTo { get; } = new HashSet<string>();
        private int _healthFromTrees;
        private int _magicFromTrees, _speedFromTrees;

        internal int Rank(string node) => Learned.TryGetValue(node, out int rank) ? rank : 0;

        internal void Learn(AbilityTree tree, TreeNode node)
        {
            AbilityPoints -= 1;
            Learned[node.Id] = Rank(node.Id) + 1;
            if (tree.Attunement != null && Attuned == null && tree.Nodes.Sum(n => Rank(n.Id)) >= tree.TierPoints[tree.Attunement.Tier]) Attuned = tree.Attunement;
            if ((node.Id == "twin_attunement" || node.Id == "borrowed_element") && SecondElement == null) PendingElementChoice = true;
            if (node.MagicBonus != null) _magicFromTrees = node.MagicBonus[Rank(node.Id) - 1];
            if (node.SpeedBonus != null) _speedFromTrees = node.SpeedBonus[Rank(node.Id) - 1];
            ImmuneTo.UnionWith(node.ImmuneTo);
            if (node.MaxHealthPctBonus != 0)
            {
                int bonus = JsMath.Round(MaxHealth * node.MaxHealthPctBonus);
                AddMaxHealth(bonus);
                _healthFromTrees += bonus;
            }
            RecomputeStats();
        }

        /// <summary>Gives every point back. Returns how many that was.</summary>
        internal int ForgetEverything()
        {
            int refund = Learned.Values.Sum();
            // JAVASCRIPT BUG, copied: a Bruise keeps the one from Borrowed Element, or can still choose it. And
            // whoever made the second one active keeps using it (`respecAbilityTrees` leaves `activeElement`).
            if (Rank("twin_attunement") > 0)
            {
                SecondElement = null;
                PendingElementChoice = false;
            }
            Attuned = null;
            _magicFromTrees = _speedFromTrees = 0;
            AddMaxHealth(-_healthFromTrees);
            _healthFromTrees = 0;
            AbilityPoints += refund;
            Learned.Clear();
            ImmuneTo.Clear();
            RecomputeStats();
            return refund;
        }

        /// <summary>More maximum Health comes with as much Health. Less only takes what no longer fits.</summary>
        internal void AddMaxHealth(int amount)
        {
            MaxHealth += amount;
            Health = amount > 0 ? Health + amount : Math.Min(Health, MaxHealth);
        }

        internal int WithDefenseTraining(int defense)
        {
            defense = JsMath.Round(defense * (1 + Combat!.Buffs.Of(BuffKind.Defense)));
            if (Equipment.HasShield) defense = JsMath.Round(defense * (1 + 0.05 * Rank("shield_training")));
            return Rank("throw_caution") > 0 ? JsMath.Round(defense * 0.8) : defense;
        }

        /// <summary>Everyone who travels with the player, in the order they joined. The dead stay in it.</summary>
        public List<Companion> Party { get; } = new List<Companion>();

        public List<Injury> Injuries { get; } = new List<Injury>();

        /// <summary>Out of Health while companions fight on. The player can't act, and wakes if they win.</summary>
        public bool Downed { get; set; }

        /// <summary>Positions chosen with the formation command, by companion id or "player".</summary>
        public Dictionary<string, string> Formation { get; } = new Dictionary<string, string>();

        public int Day { get; private set; } = 1;
        public int Hour { get; set; } = 8;
        public int Minute { get; private set; }
        public int LastSleptDay { get; } = 1;

        /// <summary>A Scout reached level 15 and still has to choose how to specialize.</summary>
        public bool PendingScoutChoice { get; private set; }

        /// <summary>The fight in progress, or null.</summary>
        public CombatState? Combat { get; set; }

        /// <summary>Ends the fight. Whoever was summoned for it is gone.</summary>
        internal void EndCombat()
        {
            Combat = null;
            foreach (Companion summon in Party.FindAll(c => c.Kind != null)) summon.Alive = false;
            Party.RemoveAll(c => c.Kind != null);
        }

        /// <summary>Forest Guardian: Regrowth has healed, so the next fight starts with extra Defense.</summary>
        public bool ForestGuardianReady { get; set; }

        /// <summary>Swift Passage: an enemy has died, so the first ability of the next fight has no cooldown.</summary>
        public bool SwiftPassageReady { get; set; }

        /// <summary>A fixed amount of Attack, Defense, Magic or Health on the scale the player sees.</summary>
        internal int Scaled(double value) => JsMath.Round(value * _data.Player.StatScale);

        /// <summary>Someone joins the party. Who can be recruited, and how, isn't ported.</summary>
        public Companion Recruit(string id)
        {
            var companion = new Companion(_data, id, Level);
            Party.Add(companion);
            return companion;
        }

        internal bool AttacksFromAfar => Equipment.Wields("bow");

        public double StealthMod => _class.StealthMod;

        /// <summary>
        /// Works out every stat from race, origin, class, level, gear and tiredness.
        /// A higher maximum Health also adds that much Health.
        /// </summary>
        public void RecomputeStats()
        {
            int oldMaxHealth = MaxHealth;
            StatTable b = _data.Player.Base, growth = _data.Player.GrowthBase, cls = _class.GrowthMult, second = _class.SecondaryMult, org = _origin.GrowthMult;
            double rate = _data.Player.SecondaryGrowthRate;
            int n = Level - 1;

            // The order of the multiplications matters for exact rounding.
            double Total(string stat, double? start, int race, double? bought, double? growthRate, double? classMult, double? originMult) =>
                start!.Value + race + (bought ?? 0) + JsMath.Round(growthRate!.Value * classMult!.Value * (originMult ?? 1) * n) + Equipment.Bonus(stat);

            Atk = Scaled(Total("atk", b.Atk, _race.AtkMod, _pointBuy.Atk, growth.Atk, cls.Atk, org.Atk));
            Def = Scaled(Total("def", b.Def, _race.DefMod, _pointBuy.Def, growth.Def, cls.Def, org.Def));
            MaxHealth = Scaled(Total("health", b.Health, _race.HealthMod, _pointBuy.Health, growth.Health, cls.Health, org.Health)) + _healthFromTrees + (Combat?.TitanHealth ?? 0);
            Magic = Scaled(Total("magic", b.Magic, _race.MagicMod, _pointBuy.Magic, growth.Magic, cls.Magic, org.Magic) + _magicFromTrees);
            Knowledge = (int)Total("knowledge", b.Knowledge, _race.KnowledgeMod, _pointBuy.Knowledge, growth.Knowledge, cls.Knowledge, org.Knowledge);
            Speed = (int)Total("speed", b.Speed, _race.SpeedMod, _pointBuy.Speed, rate, second.Speed, org.Speed) + _speedFromTrees;
            Accuracy = (int)Total("accuracy", b.Accuracy, _race.AccuracyMod, _pointBuy.Accuracy, rate, second.Accuracy, org.Accuracy);
            Agility = (int)Total("agility", b.Agility, _race.AgilityMod, _pointBuy.Agility, rate, second.Agility, org.Agility);

            FatigueTier? tired = FatigueTierFor(Day - LastSleptDay);
            if (tired != null)
            {
                Atk = JsMath.Round(Atk * tired.Mult);
                Def = JsMath.Round(Def * tired.Mult);
                Magic = JsMath.Round(Magic * tired.Mult);
                Knowledge = JsMath.Round(Knowledge * tired.Mult);
                Speed = JsMath.Round(Speed * tired.Mult);
                Accuracy = JsMath.Round(Accuracy * tired.Mult);
                Agility = JsMath.Round(Agility * tired.Mult);
            }

            Atk = Injury.Reduce(_data, Injuries, "atk", Atk);
            Def = Injury.Reduce(_data, Injuries, "def", Def);
            Magic = Injury.Reduce(_data, Injuries, "magic", Magic);
            Speed = Injury.Reduce(_data, Injuries, "speed", Speed);
            Accuracy = Injury.Reduce(_data, Injuries, "accuracy", Accuracy);
            Agility = Injury.Reduce(_data, Injuries, "agility", Agility);
            MaxHealth = Injury.Reduce(_data, Injuries, "maxHealth", MaxHealth);

            Health = Math.Min(Health + Math.Max(0, MaxHealth - oldMaxHealth), MaxHealth);
        }

        /// <summary>Heals up to the maximum. Returns how much Health that was, which is 0 while down.</summary>
        internal int Heal(int amount)
        {
            if (Downed) return 0;
            int healed = Math.Min(amount, MaxHealth - Health);
            Health += healed;
            return healed;
        }

        /// <summary>Adds XP and any levels it earns. Returns the lines to print.</summary>
        public List<string> GainXp(int amount)
        {
            var lines = new List<string>();
            if (Level >= _data.Player.LevelCap || amount <= 0) return lines;
            Xp += amount;
            lines.Add($"(+{amount} XP)");
            while (Level < _data.Player.LevelCap && Xp >= Level * 100)
            {
                Xp -= Level * 100;
                Level += 1;
                if (Level >= 3 && Level <= 25 && Level % 2 == 1) SkillPoints += 1;
                if (Level == 10 || Level == 12) SkillPoints += 1;
                if (Level >= 2 && Level <= 25) AbilityPoints += 1;
                RecomputeStats();
                foreach (Companion companion in Party) companion.RecomputeStats(Level);
                lines.Add($"*** Level up! You are now level {Level}. ***");
                if (Level == 15 && Class == "scout")
                {
                    PendingScoutChoice = true;
                    lines.Add("You've reached a threshold few scouts ever feel coming. Deepen your instincts permanently (type 'choose deepen'), " +
                        "or learn to vanish at the first sign of a fight (type 'choose branch').");
                }
            }
            return lines;
        }

        /// <summary>Moves the world clock (js/engine/time.js). Returns the lines to print.</summary>
        public List<string> AdvanceTime(int minutes)
        {
            var lines = new List<string>();
            int previousDay = Day;
            Daypart previousPart = DaypartAt(Hour);

            Minute += minutes;
            while (Minute >= 60) { Minute -= 60; Hour += 1; }
            while (Hour >= 24) { Hour -= 24; Day += 1; }

            if (Day != previousDay)
            {
                FatigueTier? current = FatigueTierFor(Day - LastSleptDay);
                if (current != null && current != FatigueTierFor(previousDay - LastSleptDay))
                {
                    RecomputeStats();
                    lines.Add($"You haven't slept in {Day - LastSleptDay} day(s). You feel {current.Label.ToLowerInvariant()}.");
                }
            }
            Daypart part = DaypartAt(Hour);
            if (part != previousPart) lines.Add(part.Line);
            return lines;
        }

        private FatigueTier? FatigueTierFor(int daysAwake) => _data.Player.FatigueTiers.FirstOrDefault(t => daysAwake >= t.MinDays);

        // Night starts late and ends early, so it wraps past midnight.
        private Daypart DaypartAt(int hour) => _data.Dayparts.First(p =>
            p.Start < p.End ? hour >= p.Start && hour < p.End : hour >= p.Start || hour < p.End);
    }
}
