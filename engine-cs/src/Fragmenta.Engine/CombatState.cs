using System.Collections.Generic;
using System.Linq;

namespace Fragmenta.Engine
{
    /// <summary>Everything about one fight that is forgotten when it ends.</summary>
    public sealed class CombatState
    {
        public CombatState(List<Enemy> enemies) => Enemies = enemies;

        /// <summary>Everyone the fight started with, including the dead.</summary>
        public List<Enemy> Enemies { get; }

        public int TargetIndex { get; set; }

        /// <summary>The enemy the player attacks.</summary>
        public Enemy Target => Enemies[TargetIndex];

        public IEnumerable<Enemy> Living => Enemies.Where(e => e.Alive);

        /// <summary>In the order they were first inflicted, which is the order they take effect.</summary>
        public List<PlayerStatus> PlayerStatuses { get; } = new List<PlayerStatus>();

        /// <summary>Rounds the player has started.</summary>
        public int Round { get; set; }

        /// <summary>Hits the player has landed in a row for Momentum, up to 5.</summary>
        public int MomentumStacks { get; set; }

        /// <summary>The player has landed an attack in this fight.</summary>
        public bool FirstHitLanded { get; set; }

        /// <summary>Attack gained so far in this fight, before it is scaled.</summary>
        public int AtkStacks => LastStand + LivingSteel + VanguardMomentum;

        /// <summary>Defense gained so far in this fight, before it is scaled.</summary>
        public int DefStacks => ForestGuardian + CarapaceStacks + RiposteStacks + LivingSteel;

        public int LastStand { get; set; }
        public int ForestGuardian { get; set; }
        public int CarapaceStacks { get; set; }
        public int RiposteStacks { get; set; }
        public int LivingSteel { get; set; }
        public int VanguardMomentum { get; set; }

        /// <summary>Rounds left of Hold the Line's Defense.</summary>
        public int HoldTheLineTurns { get; set; }

        // What can happen only once a fight.
        public bool HoldTheLineUsed { get; set; }
        public bool FirstBlowBlocked { get; set; }
        public bool FirstHitTaken { get; set; }
        public bool UnbreakableUsed { get; set; }
        public bool SavedFromDeath { get; set; }

        /// <summary>In the back row with a living enemy in front of it.</summary>
        public bool IsCovered(Enemy enemy) => enemy.Position[0] == 'B' && Living.Any(e => e.Position == "F" + enemy.Position[1]);
    }

    public sealed class Enemy
    {
        public Enemy(string id, CreatureTemplate template, int level, EnemyStats stats)
        {
            Id = id;
            Template = template;
            Level = level;
            Stats = stats;
            Hp = stats.Hp;
        }

        public string Id { get; }
        public CreatureTemplate Template { get; }
        public int Level { get; }
        public EnemyStats Stats { get; }
        public int Hp { get; set; }
        public bool Alive { get; set; } = true;

        /// <summary>Front or back row and column, such as "F2".</summary>
        public string Position { get; set; } = "";

        /// <summary>Rounds until each used ability is ready again.</summary>
        public Dictionary<string, int> Cooldowns { get; } = new Dictionary<string, int>();

        /// <summary>Defense it has lost for now by using its own abilities.</summary>
        public List<SelfDebuff> SelfDebuffs { get; } = new List<SelfDebuff>();

        /// <summary>Its Defense at the moment, which can be below 0.</summary>
        public int Def => Stats.Def + SelfDebuffs.Sum(d => d.Def);

        /// <summary>The bleeding the player has given it, or null.</summary>
        public Bleed? Bleed { get; set; }

        /// <summary>Rounds left of the weaker attacks Hamstring causes, or 0.</summary>
        public int HamstrungTurns { get; set; }

        /// <summary>Hamstrung since the last round began, so the next one doesn't count down.</summary>
        public bool HamstrungThisRound { get; set; }

        /// <summary>It was hamstrung before it started bleeding, and is listed that way.</summary>
        public bool HamstrungFirst { get; set; }

        /// <summary>The last damage it took was from bleeding.</summary>
        public bool LastHurtByBleed { get; set; }

        /// <summary>It was faster than the player this round, so it doesn't act again after them.</summary>
        public bool ActedEarly { get; set; }
    }

    public sealed class Bleed
    {
        public Bleed(int damage) => Damage = damage;

        public int Damage { get; }
        public int TurnsLeft { get; set; } = 3;
    }

    public sealed class PlayerStatus
    {
        public PlayerStatus(string id, StatusEffect effect)
        {
            Id = id;
            Effect = effect;
        }

        public string Id { get; }
        public StatusEffect Effect { get; }
        public int TurnsLeft { get; set; }
        public int Stacks { get; set; }
    }
}
