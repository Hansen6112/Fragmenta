using System;
using System.Collections.Generic;
using System.Linq;

namespace Fragmenta.Engine
{
    /// <summary>
    /// Runs a basic fight, round by round (js/engine/combat.js). Each method
    /// is one player command and returns the lines to print.
    /// </summary>
    public sealed class Game
    {
        private readonly GameData _data;
        private readonly Rng _rng;
        private readonly EnemyCalculator _calculator;

        public Game(GameData data, GameState state, Rng rng)
        {
            _data = data;
            State = state;
            _rng = rng;
            _calculator = new EnemyCalculator(data);
        }

        public GameState State { get; }

        /// <summary>Starts a fight with this creature at a level near the player's.</summary>
        public List<string> StartFight(string creatureId)
        {
            CreatureTemplate template = _data.Creatures[creatureId];
            if (template.SpawnGroup != "solitary") throw new NotSupportedException($"{template.Name}: fights with several enemies are not ported yet.");

            int highest = State.Level <= _data.NoHigherEnemiesThroughLevel ? 0 : 3;
            int rolled = Math.Max(1, State.Level + _rng.Int(-3, highest));
            int lowest = Math.Max(template.LevelRange[0], _data.SpawnRarityUnlockLevels[template.SpawnRarity]);
            int level = Math.Max(lowest, Math.Min(template.LevelRange[1], rolled));
            var enemy = new Enemy(creatureId, template, level, _calculator.Calculate(template, level, State.Level));
            State.Combat = new CombatState(enemy);

            var lines = new List<string> { $"{Text.Articled(template.Name)} blocks your path.", template.Description };
            bool ambushed = _rng.Next() < 0.05;
            if (ambushed)
            {
                lines.Add("Out of nowhere, your enemies strike first!");
                NewPipeline().EnemyAttack(lines);
            }
            else
            {
                // The player's own chance to ambush. It is 0 for now, but the
                // JavaScript game still rolls for it.
                _rng.Next();
            }
            lines.Add(Prompt());
            return lines;
        }

        public List<string> Attack()
        {
            CombatState combat = RequireFight();
            Pipeline pipeline = NewPipeline();
            var lines = new List<string>();

            StartRound(lines);
            if (State.Health <= 0) return lines;

            Enemy enemy = combat.Enemy;
            string name = Text.WithThe(enemy.Template.Name, capitalize: true);
            enemy.ActedEarly = enemy.Stats.Spd > pipeline.PlayerSpeed;
            if (enemy.ActedEarly)
            {
                lines.Add($"{name} is faster than you and acts first this round!");
                pipeline.EnemyAttack(lines);
                if (State.Health <= 0) return lines;
            }

            if (pipeline.PlayerAttack(lines))
            {
                Win(enemy, lines);
                return lines;
            }

            if (enemy.ActedEarly) lines.Add($"{name} already acted first this round and doesn't get a follow-up strike.");
            else pipeline.EnemyAttack(lines);

            lines.Add(Prompt());
            // The JavaScript game checks for defeat again after the prompt, so
            // falling to an enemy that acts second prints this line twice.
            if (State.Health <= 0) lines.Add(Text.PlayerFalls);
            return lines;
        }

        public List<string> Flee()
        {
            Enemy enemy = RequireFight().Enemy;
            var lines = new List<string>();
            double dangerPenalty = (_data.DangerClassMultipliers[enemy.Template.DangerClass] - 1) * 0.1;
            double chance = JsMath.Clamp(0.6 - (enemy.Level - State.Level) * 0.03 - dangerPenalty + State.StealthMod, 0.05, 0.9);
            if (_rng.Next() < chance)
            {
                State.Combat = null;
                lines.Add($"You break away from {Text.WithThe(enemy.Template.Name)} and put distance between you.");
                lines.AddRange(State.AdvanceTime(_rng.Int(10, 30)));
                return lines;
            }

            StartRound(lines);
            if (State.Health <= 0) return lines;
            NewPipeline().EnemyFreeHit(lines);
            // Unlike an attack, a failed escape prints the prompt only when
            // there is more to choose than "fight / flee".
            if (HasConsumable) lines.Add(Prompt());
            return lines;
        }

        // Cooldowns go down, then the player's statuses take effect.
        private void StartRound(List<string> lines)
        {
            CombatState combat = State.Combat!;
            Dictionary<string, int> cooldowns = combat.Enemy.Cooldowns;
            foreach (string id in cooldowns.Keys.ToArray()) cooldowns[id] = Math.Max(0, cooldowns[id] - 1);

            foreach (PlayerStatus status in combat.PlayerStatuses.ToArray())
            {
                if (status.Effect.Dot != null)
                {
                    int damage = JsMath.Round(State.MaxHealth * status.Effect.Dot.PctMaxHp * status.Stacks);
                    State.Health -= damage;
                    lines.Add($"{status.Effect.Name} saps {damage} health.");
                    if (State.Health <= 0) lines.Add(Text.PlayerFalls);
                }
                status.TurnsLeft -= 1;
                if (status.TurnsLeft <= 0) combat.PlayerStatuses.Remove(status);
            }
        }

        private void Win(Enemy enemy, List<string> lines)
        {
            CreatureTemplate template = enemy.Template;
            double danger = _data.DangerClassMultipliers[template.DangerClass];
            lines.Add($"{Text.WithThe(template.Name, capitalize: true)} falls, its wounds finally too much to survive. {template.CombatNotes}".Trim());

            int gold = JsMath.Round(_rng.Int(1, 4) * Math.Ceiling(enemy.Level / 5.0) * danger * enemy.Stats.RewardMult);
            State.Gold += gold;
            lines.Add($"You find {gold} gold on/near the creature.");

            string? loot = RollLoot(template, danger);
            if (loot != null)
            {
                State.Inventory.Add(loot);
                lines.Add($"It was also carrying {Text.ItemLine(_data, loot)}.");
            }

            State.Combat = null;
            lines.AddRange(State.AdvanceTime(_rng.Int(10, 30)));
            State.RecomputeStats();
            lines.AddRange(State.GainXp(JsMath.Round(enemy.Level * 3 * danger * enemy.Stats.RewardMult)));
        }

        private string? RollLoot(CreatureTemplate template, double danger)
        {
            double chance = (0.08 + _data.SpawnRarityRanks[template.SpawnRarity] * 0.08) * danger;
            if (_rng.Next() >= chance) return null;
            List<string> pool = _data.LootPools[_data.ItemTierBySpawnRarity[template.SpawnRarity]];
            return pool[_rng.Index(pool.Count)];
        }

        private bool HasConsumable => State.Inventory.Any(i => _data.Items.TryGetValue(i, out Item? item) && item.Slot == "consumable");

        private string Prompt() => HasConsumable ? "(fight / flee / use)" : "(fight / flee)";

        private CombatState RequireFight() => State.Combat ?? throw new InvalidOperationException("There is no fight in progress.");

        private Pipeline NewPipeline() => new Pipeline(_data, State, State.Combat!, _rng);
    }
}
