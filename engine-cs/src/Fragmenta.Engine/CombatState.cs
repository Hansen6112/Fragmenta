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

        /// <summary>It was faster than the player this round, so it doesn't act again after them.</summary>
        public bool ActedEarly { get; set; }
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
