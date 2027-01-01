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
        /// <summary>A chance to avoid any attack.</summary>
        Dodge,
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

        /// <summary>How much more the next attack does, from Red Tithe, Feint or Aunel.</summary>
        public double? NextAttack { get; set; }

        /// <summary>And that it burns, from Red Tithe.</summary>
        public bool NextAttackBurns { get; set; }

        /// <summary>
        /// The last attack or elemental ability, for Press the Gap and Breaking Point.
        /// Other abilities don't change it.
        /// </summary>
        public string? LastAttack { get; set; }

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

        // ---- The Scout ----

        /// <summary>Hidden. Enemies attack someone else if they can.</summary>
        public bool Concealed { get; set; }

        /// <summary>The enemy under Hunter's Mark.</summary>
        public Enemy? Marked { get; set; }

        // Rounds left.
        public int UntouchableTurns { get; set; }
        public int ShadowTurns { get; set; }
        public int RunDownTurns { get; set; }

        /// <summary>Hurt since the last round began, so Patient Draw gains nothing.</summary>
        public bool TookDamage { get; set; }

        /// <summary>Rounds without being hurt, up to 3, for Patient Draw.</summary>
        public int Draw { get; set; }

        /// <summary>Weak Point decides early whether a hit is critical. Null when it hasn't.</summary>
        public bool? WeakPointCrit { get; set; }

        /// <summary>What the chance of a critical hit is multiplied by, until one is rolled for.</summary>
        public double CritMultiplier { get; set; } = 1;

        /// <summary>An enemy has attacked the player in this fight, hit or miss.</summary>
        public bool Attacked { get; set; }

        /// <summary>Added to the next hit by Pre-Planned Strike.</summary>
        public int StrikeBonus { get; set; }

        /// <summary>What Seize the Opening has added to Pack Instinct in this fight.</summary>
        public double PackBonus { get; set; }

        /// <summary>Twice the Knife strengthens the next hit.</summary>
        public bool SecondKnife { get; set; }

        public bool OpeningActUsed { get; set; }
        public int ApexUses { get; set; }

        /// <summary>Once a round.</summary>

        /// <summary>The player faces the enemy they run down: every attack hits, and is critical.</summary>
        internal bool RunsDownTarget => RunDownTurns > 0 && Target == Marked;

        internal void PressAdvance(GameState state, bool attacking)
        {
            if (state.Rank("pressing_advance") == 0) return;
            if (attacking) Advance = Math.Min(5, Advance + 1);
            else if (OnslaughtTurns == 0) Advance = 0;
        }

        internal void GainRage(int amount) => Rage = Math.Min(100, Rage + amount);
    }
}
