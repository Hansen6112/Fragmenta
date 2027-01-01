using System;
using System.Collections.Generic;

namespace Fragmenta.Engine
{
    /// <summary>
    /// What six pieces of a Divine Regalia awaken, once a fight, when the player is under a
    /// quarter of their Health. Avatar of Bloom isn't here, because it is over at once.
    /// </summary>
    public enum DivineAvatar
    {
        Passing,
        Fate,
        War,
        Knowledge,
        Devotion,
        Chaos,
        Endurance,
        Freedom,
        Creation,
        Renewal,
        Time,
    }

    // What the Divine Regalia and its pieces keep track of during one fight.
    public sealed partial class CombatState
    {
        // Attack and Magic for a few rounds. Like DefenseBuff, each has one amount
        // that stays when the turns run out, and everything shares it.
        public int AttackBuff { get; internal set; }
        public int AttackBuffTurns { get; internal set; }
        public int MagicBuff { get; internal set; }
        public int MagicBuffTurns { get; internal set; }

        private readonly int[] _avatarTurns = new int[Enum.GetValues(typeof(DivineAvatar)).Length];

        public int TurnsLeft(DivineAvatar avatar) => _avatarTurns[(int)avatar];

        internal bool Is(DivineAvatar avatar) => TurnsLeft(avatar) > 0;

        internal void Awaken(DivineAvatar avatar, int turns) => _avatarTurns[(int)avatar] = turns;

        /// <summary>Effects that work once a fight and have been used.</summary>
        internal HashSet<string> UsedUp { get; } = new HashSet<string>();

        // ---- Stacks that last for the rest of the fight ----

        public int LivingCurrent { get; internal set; }
        public int CompassionsGrace { get; internal set; }
        public int EveryChoice { get; internal set; }
        public int EndlessStudy { get; internal set; }
        public int PerfectMemory { get; internal set; }
        public int BattleTempered { get; internal set; }
        public int UnwaveringDevotion { get; internal set; }
        public int WorkRefines { get; internal set; }
        public int WorthyChallenge { get; internal set; }
        public int TemperedSteel { get; internal set; }
        public int MomentumUnbound { get; internal set; }
        public int Fortune { get; internal set; }
        public int EndlessCurrent { get; internal set; }
        public int WallsEndure { get; internal set; }
        public int Reinforced { get; internal set; }
        public int OrderedMind { get; internal set; }

        /// <summary>From Avatar of Creation.</summary>
        public int CreatedAttack { get; internal set; }
        public int CreatedMagic { get; internal set; }

        /// <summary>From Avatar of Endurance, until it ends.</summary>
        public int EnduranceStacks { get; internal set; }

        /// <summary>What Avatar of Chaos has added to Attack, Defense, Magic and Knowledge, until it ends.</summary>
        public int[] Chaos { get; } = new int[4];

        /// <summary>Which of the same four Winds of Change adds to in this round, or null.</summary>
        public int? Winds { get; internal set; }

        /// <summary>From Avatar of Knowledge. Only Expanding Mind uses it.</summary>
        public int KnowledgeBuff { get; internal set; }

        // ---- Counters ----

        public int CalmWaters { get; internal set; }
        public int CalmWatersTurns { get; internal set; }

        /// <summary>Hits taken since Unbroken Line last answered, and the rounds that it still does.</summary>
        public int UnbrokenHits { get; internal set; }
        public int UnbrokenTurns { get; internal set; }

        // Rounds until they work again.
        public int TimelessGuardCooldown { get; internal set; }
        public int UnyieldingWallCooldown { get; internal set; }

        /// <summary>Endless Bloom: what it heals each round, and for how long.</summary>
        public int BloomHealing { get; internal set; }
        public int BloomTurns { get; internal set; }

        /// <summary>Threads of Consequence: the next hit does more.</summary>
        public bool ThreadsPulled { get; internal set; }

        /// <summary>Unlikely Outcome: the next hit is critical.</summary>
        public bool CertainCrit { get; internal set; }

        /// <summary>An enemy acted before the player, who hasn't hit anything since.</summary>
        public bool EnemyActedFirst { get; internal set; }

        /// <summary>The kinds of the last three actions, oldest first: "attack", "elemental" or "tactic".</summary>
        internal List<string> ActionKinds { get; } = new List<string>();

        /// <summary>The last two actions, for Wanderer's Reward.</summary>
        internal List<string> RecentActions { get; } = new List<string>();

        internal HashSet<string> Studied { get; } = new HashSet<string>();
        internal HashSet<string> Memorized { get; } = new HashSet<string>();

        // What all of it adds to each stat, before it is scaled.
        private int AtkFromRegalia => EveryChoice * 2 + BattleTempered + WindsOn(0) + Chaos[0] + EnduranceStacks + WorkRefines + CreatedAttack;

        private int DefFromRegalia => BattleTempered + CompassionsGrace * 2 + WindsOn(1) + Chaos[1] + WallsEndure + EnduranceStacks + Reinforced + OrderedMind + CalmWatersNow;

        /// <summary>Only for the damage of spells.</summary>
        internal int MagicFromRegalia => LivingCurrent * 2 + EveryChoice * 2 + EndlessStudy + UnwaveringDevotion * 2 + WindsOn(2) + Chaos[2] + WorkRefines + CreatedMagic + CalmWatersNow + PerfectMemory;

        internal int KnowledgeFromRegalia => KnowledgeBuff + WindsOn(3) + Chaos[3];

        private int CalmWatersNow => CalmWatersTurns > 0 ? CalmWaters : 0;

        private int WindsOn(int stat) => Winds == stat ? 6 : 0;

        /// <summary>The highest amount and the most turns are kept, even when they come from different things.</summary>
        internal void Strengthen(int turns, int? attack = null, int? magic = null, int? defense = null)
        {
            if (attack != null)
            {
                AttackBuff = Math.Max(AttackBuff, attack.Value);
                AttackBuffTurns = Math.Max(AttackBuffTurns, turns);
            }
            if (magic != null)
            {
                MagicBuff = Math.Max(MagicBuff, magic.Value);
                MagicBuffTurns = Math.Max(MagicBuffTurns, turns);
            }
            if (defense != null)
            {
                DefenseBuff = Math.Max(DefenseBuff, defense.Value);
                DefenseBuffTurns = Math.Max(DefenseBuffTurns, turns);
            }
        }

        /// <summary>See GameState.LastsFor.</summary>
        internal bool TurnsAreUneven { get; set; }

        /// <summary>Counts down what the Regalia gave, when a round starts.</summary>
        internal void NextRegaliaRound()
        {
            // Avatar of Time: nothing that strengthens the player runs out.
            if (!Is(DivineAvatar.Time))
            {
                AttackBuffTurns = Math.Max(0, AttackBuffTurns - 1);
                MagicBuffTurns = Math.Max(0, MagicBuffTurns - 1);
                DefenseBuffTurns = Math.Max(0, DefenseBuffTurns - 1);
            }
            for (int i = 0; i < _avatarTurns.Length; i++)
            {
                if (_avatarTurns[i] == 0 || --_avatarTurns[i] > 0) continue;
                // JAVASCRIPT BUG, copied: what the Avatar gave then stays, because 1.25 turns never come
                // down to exactly 0 (`beginTurn`).
                if (TurnsAreUneven) continue;
                if (i == (int)DivineAvatar.Knowledge) KnowledgeBuff = 0;
                if (i == (int)DivineAvatar.Chaos) Array.Clear(Chaos, 0, Chaos.Length);
                if (i == (int)DivineAvatar.Endurance) EnduranceStacks = 0;
            }
            UnyieldingWallCooldown = Math.Max(0, UnyieldingWallCooldown - 1);
            TimelessGuardCooldown = Math.Max(0, TimelessGuardCooldown - 1);
            UnbrokenTurns = Math.Max(0, UnbrokenTurns - 1);
            CalmWatersTurns = Math.Max(0, CalmWatersTurns - 1);
        }
    }
}
