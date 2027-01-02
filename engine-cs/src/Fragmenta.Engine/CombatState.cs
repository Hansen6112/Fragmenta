using System;
using System.Collections.Generic;
using System.Linq;

namespace Fragmenta.Engine
{
    /// <summary>Everything about one fight that is forgotten when it ends.</summary>
    public sealed partial class CombatState
    {
        private readonly GameState _party;

        public CombatState(List<Enemy> enemies, GameState party, string playerPosition)
        {
            Enemies = enemies;
            _party = party;
            PlayerPosition = playerPosition;
        }

        /// <summary>Everyone the fight started with, including the dead.</summary>
        public List<Enemy> Enemies { get; }

        public int TargetIndex { get; set; }

        /// <summary>Front or back row and column, such as "F2".</summary>
        public string PlayerPosition { get; internal set; }

        /// <summary>The kind of damage the player was last hurt by.</summary>
        public string? LastHitType { get; set; }

        /// <summary>What knocked the player down, each time they went down in this fight.</summary>
        public List<string> Downs { get; } = new List<string>();

        public List<Stagger> Staggers { get; } = new List<Stagger>();

        /// <summary>The enemy the player attacks.</summary>
        public Enemy Target => Enemies[TargetIndex];

        public IEnumerable<Enemy> Living => Enemies.Where(e => e.Alive);

        /// <summary>In the order they were first inflicted, which is the order they take effect.</summary>
        public List<ActiveStatus> PlayerStatuses { get; } = new List<ActiveStatus>();

        /// <summary>Rounds the player has started.</summary>
        public int Round { get; set; }

        /// <summary>Hits the player has landed in a row for Momentum, up to 5.</summary>
        public int MomentumStacks { get; set; }

        /// <summary>The player has landed an attack in this fight.</summary>
        public bool FirstHitLanded { get; set; }

        /// <summary>Attack gained so far in this fight, before it is scaled.</summary>
        public int AtkStacks => LastStand + LivingSteel + VanguardMomentum + AtkFromRegalia;

        /// <summary>Defense gained so far in this fight, before it is scaled.</summary>
        public int DefStacks => ForestGuardian + CarapaceStacks + RiposteStacks + LivingSteel + EvasiveGuard + DefFromRegalia;

        public int LastStand { get; set; }
        public int ForestGuardian { get; set; }
        public int CarapaceStacks { get; set; }
        public int RiposteStacks { get; set; }

        /// <summary>Attacks slipped past while Evasive Guard is worn, up to 3.</summary>
        public int EvasiveGuard { get; set; }
        public int LivingSteel { get; set; }
        public int VanguardMomentum { get; set; }

        // Stoneskin and Hold the Line share one Defense bonus. The amount is
        // kept when the turns run out, as in the JavaScript game.
        public int DefenseBuff { get; set; }
        public int DefenseBuffTurns { get; set; }

        // ---- Elemental abilities ----

        /// <summary>Rounds until each element's ability is ready again.</summary>
        public Dictionary<string, int> Cooldowns { get; } = new Dictionary<string, int>();

        /// <summary>Elemental abilities used so far in this fight.</summary>
        public int Casts { get; set; }

        /// <summary>Abilities that Surging Conduit will still strengthen.</summary>
        public int SurgesLeft { get; set; }

        /// <summary>Abilities whose first cooldown Feinting Edge has shortened.</summary>
        public HashSet<string> Feinted { get; } = new HashSet<string>();

        /// <summary>Patient Aim: the next damage roll is higher.</summary>
        public bool Aimed { get; set; }

        /// <summary>Siege Corps: the next weapon hit has more Attack.</summary>
        public bool SiegeCharge { get; set; }

        public bool FreeCastUsed { get; set; }
        public bool TrailblazerUsed { get; set; }
        public bool SwiftPassageReady { get; set; }
        public bool HourglassReady { get; set; }

        // The player's shield softening a blow to a companion: twice a fight.
        public int StepInCooldown { get; set; }
        public int StepIns { get; set; }

        // What can happen only once a fight.
        public bool HoldTheLineUsed { get; set; }
        public bool FirstBlowBlocked { get; set; }
        public bool FirstHitTaken { get; set; }
        public bool UnbreakableUsed { get; set; }
        public bool SavedFromDeath { get; set; }

        /// <summary>In the back row with a living enemy in front of it.</summary>
        public bool IsCovered(Enemy enemy) => enemy.Position[0] == 'B' && Living.Any(e => e.Position == "F" + enemy.Position[1]);

        /// <summary>The same for a position on the player's side. A fading companion covers nobody.</summary>
        public bool IsCovered(string? position)
        {
            if (position == null || position[0] != 'B') return false;
            string front = "F" + position[1];
            return PlayerPosition == front || _party.Party.Exists(c => c.Standing && c.Position == front);
        }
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
            Acc = stats.Acc;
        }

        public string Id { get; }
        public CreatureTemplate Template { get; }
        public int Level { get; }
        public EnemyStats Stats { get; }
        public int Hp { get; set; }
        public bool Alive { get; set; } = true;

        /// <summary>Front or back row and column, such as "F2".</summary>
        public string Position { get; set; } = "";

        /// <summary>Its Accuracy at the moment, before its statuses.</summary>
        public int Acc { get; set; }

        /// <summary>Attack it has lost to companions on a defensive stance, for the rest of the fight.</summary>
        public int Disrupted { get; set; }

        /// <summary>Rounds until each used ability is ready again.</summary>
        public Dictionary<string, int> Cooldowns { get; } = new Dictionary<string, int>();

        /// <summary>Defense it has lost for now by using its own abilities.</summary>
        public List<SelfDebuff> SelfDebuffs { get; } = new List<SelfDebuff>();

        /// <summary>Its Defense at the moment, before its statuses. Can be below 0.</summary>
        public int Def => Stats.Def + SelfDebuffs.Sum(d => d.Def);

        /// <summary>What the player has given it, in the order it is listed.</summary>
        public List<EnemyStatus> Statuses { get; } = new List<EnemyStatus>();

        public double Defense => Math.Max(0, Def * (1 + StatusPart(d => d.DefPct))) - Eroded + StatusTotal(d => d.Def);

        /// <summary>Defense it has lost to two elements that go together, for the rest of the fight.</summary>
        public int Eroded { get; set; }

        /// <summary>It was Asleep when it lost its turn: the next hit by the player is critical.</summary>
        public bool CaughtAsleep { get; set; }

        /// <summary>An attack has hit it beside its target in this fight, for Grounding Rift.</summary>
        public bool Grounded { get; set; }

        /// <summary>It has used an ability in this fight.</summary>
        public bool UsedAbility { get; set; }

        /// <summary>Attacks on the player, for Reinforced.</summary>
        public int AttacksOnPlayer { get; set; }

        /// <summary>Hits by companions since the round began, for Press the Gap.</summary>
        public int HitsByCompanions { get; set; }
        public int Accuracy => Math.Max(0, Acc + StatusTotal(d => d.Acc));
        public double Agility => Math.Max(0, Stats.Agi * (1 + StatusPart(d => d.AgiPct)) + StatusTotal(d => d.Agi));
        public double Speed => Math.Max(0, Stats.Spd * (1 + StatusPart(d => d.SpdPct)) + StatusTotal(d => d.Spd));

        public int StatusTotal(Func<EnemyDebuff, int> stat) => Statuses.Sum(s => stat(s.Effect.Debuff) * s.Stacks);

        /// <summary>The same for a part of a stat, such as -0.2.</summary>
        public double StatusPart(Func<EnemyDebuff, double> stat) => Statuses.Sum(s => stat(s.Effect.Debuff) * s.Stacks);

        public EnemyStatus? Status(string id) => Statuses.Find(s => s.Effect.Id == id);

        /// <summary>One it already has starts again but keeps its place in the list.</summary>
        public void Give(EnemyStatus status)
        {
            int at = Statuses.FindIndex(s => s.Effect == status.Effect);
            if (at < 0) Statuses.Add(status);
            else Statuses[at] = status;
        }

        /// <summary>What last hurt it: "physical", "bleed" or an element, or null. Decides how its death is described.</summary>
        public string? LastHurtBy { get; set; }

        /// <summary>It acted before the player this round, so it doesn't act again after them.</summary>
        public bool ActedEarly { get; set; }
    }

    /// <summary>Accuracy an enemy loses for a few rounds.</summary>
    public sealed class Stagger
    {
        public Stagger(Enemy enemy, int accuracyLost, int turns)
        {
            Enemy = enemy;
            AccuracyLost = accuracyLost;
            TurnsLeft = turns;
        }

        public Enemy Enemy { get; }
        public int AccuracyLost { get; }
        public int TurnsLeft { get; set; }
    }

    /// <summary>A status the player has given an enemy.</summary>
    public sealed class EnemyStatus
    {
        public EnemyStatus(EnemyStatusEffect effect, int turns)
        {
            Effect = effect;
            TurnsLeft = turns;
        }

        public EnemyStatusEffect Effect { get; }
        public int TurnsLeft { get; set; }
        public int Stacks { get; set; } = 1;

        /// <summary>Damage each round, or 0.</summary>
        public int Damage { get; set; }

        /// <summary>Given since the last round began, so the next one doesn't count down. Null for those that count down at once.</summary>
        public bool? Fresh { get; set; }

        /// <summary>The ability that carried it over from someone else, if one did.</summary>
        public string? Source { get; set; }
    }

    /// <summary>A status the player or a companion has.</summary>
    public sealed class ActiveStatus
    {
        public ActiveStatus(string id, StatusEffect effect)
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
