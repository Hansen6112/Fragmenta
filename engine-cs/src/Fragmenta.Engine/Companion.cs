using System;
using System.Collections.Generic;
using System.Linq;

namespace Fragmenta.Engine
{
    /// <summary>
    /// Someone who fights beside the player (state.party in the JavaScript
    /// game). Always the player's level. Most of what a companion does in a
    /// fight is in Pipeline.Companions.cs, and Hadrian's abilities are in
    /// Pipeline.Kit.cs.
    /// </summary>
    public sealed class Companion
    {
        public const string Aggressive = "aggressive", Defensive = "defensive", Support = "support";

        private readonly GameData _data;

        internal Companion(GameData data, string id, int level)
        {
            _data = data;
            Id = id;
            Template = data.Companions[id];
            Equipment = new Equipment(data, forCompanion: true);
            foreach (KeyValuePair<string, string> piece in Template.StartingEquipment) Equipment.Add(piece.Key, piece.Value);
            Resolve = Template.Resolve;
            RecomputeStats(level);
            Health = MaxHealth;
        }

        /// <summary>
        /// One the player has summoned, for the rest of the fight. It has the
        /// player's Defense times a number, and doesn't fade: without Health it is gone.
        /// </summary>
        // JAVASCRIPT BUG, copied: it is given Accuracy and Agility as well, but under other names than
        // what a companion's are read from (`acc` and `agi` in `createSummon`), so it has 0 of both,
        // and nothing that would change them (a status, a buff or cover) does.
        internal Companion(GameData data, SummonKind kind, string name, int maxHealth, int atk, double defense, string position)
        {
            _data = data;
            Id = "";
            Kind = kind;
            Template = new CompanionTemplate { Name = name };
            Equipment = new Equipment(data, forCompanion: true);
            Health = MaxHealth = maxHealth;
            Atk = atk;
            SummonDefense = defense;
            Position = position;
        }

        /// <summary>What was summoned, or null for someone who travels with the player.</summary>
        public SummonKind? Kind { get; }

        /// <summary>A summon's Defense, which isn't always a whole number.</summary>
        public double SummonDefense { get; }

        /// <summary>How many more of the player's basic attacks it stays for, or null if it doesn't leave.</summary>
        public int? StaysFor { get; internal set; }

        public string Id { get; }
        public CompanionTemplate Template { get; }
        public string Name => Template.Name;
        public Equipment Equipment { get; }
        public string Stance { get; set; } = Aggressive;

        public int Level { get; private set; }
        public int Health { get; set; }
        public int MaxHealth { get; private set; }
        public int Atk { get; private set; }
        public int Def { get; private set; }
        public int Magic { get; private set; }
        public int Knowledge { get; private set; }
        public int Speed { get; private set; }
        public int Accuracy { get; private set; }
        public int Agility { get; private set; }

        public bool Alive { get; internal set; } = true;

        /// <summary>
        /// Out of Health but not dead yet. Every further hit costs one Resolve
        /// and injures them, and a hit without any Resolve left kills them.
        /// </summary>
        public bool Fading { get; internal set; }
        public int Resolve { get; internal set; }

        /// <summary>Alive and not fading, so able to act.</summary>
        public bool Standing => Alive && !Fading;

        public List<Injury> Injuries { get; } = new List<Injury>();

        /// <summary>In the order they were first inflicted, which is the order they take effect.</summary>
        public List<ActiveStatus> Statuses { get; internal set; } = new List<ActiveStatus>();

        /// <summary>From the player's abilities. They carry on after a fight, as in the JavaScript game.</summary>
        public Buffs Buffs { get; } = new Buffs();

        /// <summary>Damage it takes before Health does, in one fight.</summary>
        public int TempHealth { get; internal set; }

        /// <summary>It came from the player's Ward or Sanctum, for Retaliating Ward.</summary>
        public bool Warded { get; internal set; }

        /// <summary>Front or back row and column in the current or last fight, or null if dead when it began.</summary>
        public string? Position { get; internal set; }

        /// <summary>The kind of damage that made them fall.</summary>
        internal string? FellTo { get; set; }

        /// <summary>They acted before the player this round, so they don't act again.</summary>
        internal bool ActedEarly { get; set; }

        /// <summary>What a companion with abilities keeps track of in one fight, or null.</summary>
        internal KitState? Kit { get; set; }

        // ---- What their gear keeps track of ----

        internal int RoundsFought { get; set; }
        internal bool FirstHitLanded { get; set; }
        internal bool HoldTheLineUsed { get; set; }
        internal int HoldTheLineTurns { get; set; }

        // Extra Defense against the next hit.
        internal int GuardedStrike { get; set; }
        internal int Brace { get; set; }
        internal int Formation { get; set; }

        // The first of these starts over with each round too.
        internal bool RiposteReady { get; set; }
        internal int CarapaceStacks { get; set; }
        internal HashSet<string> Feinted { get; } = new HashSet<string>();

        /// <summary>Siege Corps: the next hit has more Attack.</summary>
        internal bool SiegeCharge { get; set; }
        internal int Ripostes { get; set; }
        internal bool TacticalMemoryUsed { get; set; }
        internal bool GuardianSpiritUsed { get; set; }

        internal void StartFight(string? position)
        {
            RoundsFought = 0;
            TempHealth = 0;
            FirstHitLanded = false;
            HoldTheLineUsed = false;
            RiposteReady = true;
            Ripostes = 0;
            TacticalMemoryUsed = false;
            GuardianSpiritUsed = false;
            CarapaceStacks = 0;
            Feinted.Clear();
            SiegeCharge = false;
            Position = position;
            Fading = false;
            FellTo = null;
            Resolve = Template.Resolve;
            Statuses = new List<ActiveStatus>();
            if (Alive && Template.Kit != null) Kit = new KitState(Health);
        }

        /// <summary>Set bonuses don't add to a companion's stats, as in the JavaScript game.</summary>
        internal void RecomputeStats(int level)
        {
            if (Kind != null) return; // a summon keeps the stats it was called with
            int oldMaxHealth = MaxHealth;
            Level = level;
            StatTable b = _data.Player.Base, mod = Template.Mods, growth = Template.Growth;
            double Total(double? start, double? change, double? perLevel, string stat) =>
                start!.Value + (change ?? 0) + JsMath.Round((perLevel ?? 0) * (level - 1)) + Equipment.ItemBonus(stat);
            int Scaled(double value) => JsMath.Round(value * _data.Player.StatScale);

            Atk = Scaled(Total(b.Atk, mod.Atk, growth.Atk, "atk"));
            Def = Scaled(Total(b.Def, mod.Def, growth.Def, "def"));
            MaxHealth = Scaled(Total(b.Health, mod.Health, growth.Health, "health"));
            Magic = Scaled(Total(b.Magic, mod.Magic, growth.Magic, "magic"));
            Knowledge = (int)Total(b.Knowledge, mod.Knowledge, growth.Knowledge, "knowledge");
            Speed = (int)Total(b.Speed, mod.Speed, growth.Speed, "speed");
            Accuracy = (int)Total(b.Accuracy, mod.Accuracy, growth.Accuracy, "accuracy");
            Agility = (int)Total(b.Agility, mod.Agility, growth.Agility, "agility");

            Atk = Injury.Reduce(_data, Injuries, "atk", Atk);
            Def = Injury.Reduce(_data, Injuries, "def", Def);
            MaxHealth = Injury.Reduce(_data, Injuries, "maxHealth", MaxHealth);
            Magic = Injury.Reduce(_data, Injuries, "magic", Magic);
            Speed = Injury.Reduce(_data, Injuries, "speed", Speed);
            Accuracy = Injury.Reduce(_data, Injuries, "accuracy", Accuracy);
            Agility = Injury.Reduce(_data, Injuries, "agility", Agility);

            Health = Math.Min(Health + Math.Max(0, MaxHealth - oldMaxHealth), MaxHealth);
        }

        internal int Heal(int amount)
        {
            int healed = Math.Min(amount, MaxHealth - Health);
            Health += healed;
            return healed;
        }
    }

    public enum SummonKind
    {
        Construct,
        Familiar,
        Skeleton,
    }

    /// <summary>A lasting injury from being knocked down. It lowers one stat until it is treated.</summary>
    public sealed class Injury
    {
        internal Injury(string id) => Id = id;

        public string Id { get; }
        public bool Severe { get; internal set; }

        internal static int Reduce(GameData data, List<Injury> injuries, string stat, int value)
        {
            double multiplier = 1;
            foreach (Injury injury in injuries.Where(i => data.Injuries.Slots[i.Id].Stat == stat))
                multiplier *= 1 - (injury.Severe ? data.Injuries.SeverePenalty : data.Injuries.MinorPenalty);
            return multiplier == 1 ? value : JsMath.Round(value * multiplier);
        }

        /// <summary>How close to a fatal fall someone is: a severe injury counts twice.</summary>
        internal static int Load(IEnumerable<Injury> injuries) => injuries.Sum(i => i.Severe ? 2 : 1);

        /// <summary>
        /// Gives one injury of the kind this damage causes, or makes one they
        /// already have worse.
        /// </summary>
        internal static void Inflict(GameData data, Rng rng, List<Injury> injuries, string damageType, string? companionName, List<string> lines)
        {
            string whose = companionName == null ? "Your" : companionName + "'s";
            if (!data.Injuries.SlotsByDamageType.TryGetValue(damageType, out List<string>? possible)) possible = data.Injuries.SlotsByDamageType["blunt"];

            Injury? worsens = injuries.Find(i => !i.Severe && possible.Contains(i.Id));
            if (worsens == null && injuries.Count < data.Injuries.MaxSlots)
            {
                List<string> free = possible.FindAll(id => !injuries.Exists(i => i.Id == id));
                if (free.Count > 0)
                {
                    string id = free[rng.Index(free.Count)];
                    injuries.Add(new Injury(id));
                    lines.Add($"{(companionName == null ? "You come" : companionName + " comes")} away with a new injury: {data.Injuries.Slots[id].Name} (minor).");
                    return;
                }
            }
            if (worsens == null)
            {
                List<Injury> minor = injuries.FindAll(i => !i.Severe);
                if (minor.Count == 0) return;
                worsens = minor[rng.Index(minor.Count)];
            }
            worsens.Severe = true;
            lines.Add($"{whose} {data.Injuries.Slots[worsens.Id].Name.ToLowerInvariant()} worsens — it's severe now.");
        }
    }
}
