using System.Collections.Generic;

namespace Fragmenta.Engine
{
    /// <summary>Everything about one fight that is forgotten when it ends.</summary>
    public sealed class CombatState
    {
        public CombatState(Enemy enemy) => Enemy = enemy;

        public Enemy Enemy { get; }

        /// <summary>In the order they were first inflicted, which is the order they take effect.</summary>
        public List<PlayerStatus> PlayerStatuses { get; } = new List<PlayerStatus>();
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
