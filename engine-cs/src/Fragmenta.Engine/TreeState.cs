using System;
using System.Collections.Generic;

namespace Fragmenta.Engine
{
    /// <summary>What an ability changes for a number of rounds.</summary>
    public enum BuffKind
    {
        /// <summary>Takes this much less damage.</summary>
        TakesLess,
        TakesMore,
        Attack,
        Defense,
    }

    public sealed class Buff
    {
        internal Buff(BuffKind kind, double amount, int turns, double healthCost)
        {
            Kind = kind;
            Amount = amount;
            TurnsLeft = turns;
            HealthCost = healthCost;
        }

        public BuffKind Kind { get; }

        /// <summary>0.2 for 20%.</summary>
        public double Amount { get; }
        public int TurnsLeft { get; internal set; }

        /// <summary>The part of maximum Health it costs each round.</summary>
        public double HealthCost { get; }
    }

    /// <summary>The buffs one person has, in the order they were first given. There is one of each kind.</summary>
    public sealed class Buffs
    {
        private readonly List<Buff> _buffs = new List<Buff>();

        public IReadOnlyList<Buff> All => _buffs;

        public double Of(BuffKind kind) => _buffs.Find(b => b.Kind == kind)?.Amount ?? 0;

        /// <summary>One they already have keeps the higher amount, and lasts as long as the new one.</summary>
        internal void Give(BuffKind kind, double amount, int turns, double healthCost = 0)
        {
            int at = _buffs.FindIndex(b => b.Kind == kind);
            var buff = new Buff(kind, Math.Max(Of(kind), amount), turns, healthCost);
            if (at < 0) _buffs.Add(buff);
            else _buffs[at] = buff;
        }

        internal void Tick(Buff buff)
        {
            if (--buff.TurnsLeft <= 0) _buffs.Remove(buff);
        }
    }

    // What ability trees keep track of during one fight.
    public sealed partial class CombatState
    {
        /// <summary>Attacks in a row, up to 5, for Pressing Advance and Battle Rhythm.</summary>
        public int Advance { get; private set; }

        /// <summary>Hits taken while taunting, up to 3, for Punishing Block.</summary>
        public int Blocks { get; set; }

        /// <summary>From 0 to 100.</summary>
        public int Rage { get; set; }

        /// <summary>Damage it takes before Health does. The Juggernaut's Plating.</summary>
        public int TempHealth { get; set; }

        public Buffs Buffs { get; } = new Buffs();

        // Rounds left.
        public int TauntTurns { get; set; }
        public int SingleTauntTurns { get; set; }
        public int OnslaughtTurns { get; set; }
        public int ChosenTurns { get; set; }
        public int FrenzyTurns { get; set; }
        public int BracedTurns { get; set; }
        public int IronMountainTurns { get; set; }
        public int TitanTurns { get; set; }

        /// <summary>The one enemy that has to attack the player.</summary>
        public Enemy? SingleTaunt { get; set; }

        /// <summary>Red Tithe: how much more the next attack does, and that it burns.</summary>
        public double? NextAttack { get; set; }

        /// <summary>
        /// The last attack from a tree. JAVASCRIPT BUG, copied: it isn't cleared,
        /// so Press the Gap and Breaking Point still change basic attacks after it.
        /// </summary>
        public string? LastAbility { get; set; }

        /// <summary>A random attack because of Frenzy, for Unbowed.</summary>
        public bool FrenzyStrikes { get; set; }

        /// <summary>Added to the chance of a critical hit while Butcher's Gamble lasts.</summary>
        public double CritBonus { get; set; }

        /// <summary>Maximum Health from Titan's Stride.</summary>
        public int TitanHealth { get; set; }

        public bool SworeNotToFlee { get; set; }

        /// <summary>Abilities that work once a fight and have been used.</summary>
        public HashSet<string> Spent { get; } = new HashSet<string>();

        public int IronMountainUses { get; set; }
        public int LastWallUses { get; set; }
        public bool PerfectTimingUsed { get; set; }
        public bool TacticalMemoryUsed { get; set; }

        // Once a round.
        public bool InterposeUsed { get; set; }
        public bool BloodiedResolveUsed { get; set; }

        internal void PressAdvance(GameState state, bool attacking)
        {
            if (state.Rank("pressing_advance") == 0) return;
            if (attacking) Advance = Math.Min(5, Advance + 1);
            else if (OnslaughtTurns == 0) Advance = 0;
        }

        internal void GainRage(int amount) => Rage = Math.Min(100, Rage + amount);
    }
}
