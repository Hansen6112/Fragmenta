using System;
using System.Collections.Generic;
using System.Linq;

namespace Fragmenta.Engine
{
    /// <summary>
    /// Runs a fight, round by round (js/engine/combat.js). Each method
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

        /// <summary>
        /// Starts a fight with this creature, and any others that join it, at a
        /// level near the player's.
        /// </summary>
        public List<string> StartFight(string creatureId)
        {
            CreatureTemplate template = _data.Creatures[creatureId];
            int highest = State.Level <= _data.NoHigherEnemiesThroughLevel ? 0 : 3;
            int rolled = Math.Max(1, State.Level + _rng.Int(-3, highest));
            List<Enemy> enemies = new GroupBuilder(_data, _calculator, _rng).Build(creatureId, rolled, State.Level);
            State.Combat = new CombatState(enemies);

            var lines = new List<string> { $"{Text.Articled(template.Name)} blocks your path.", template.Description };
            if (enemies.Count > 1)
            {
                string others = string.Join(", ", enemies.Skip(1).Select(e => e.Template.Name));
                lines.Add($"It isn't alone — {others} {(enemies.Count == 2 ? "stands" : "stand")} with it.");
            }
            bool ambushed = _rng.Next() < 0.05;
            if (ambushed)
            {
                lines.Add("Out of nowhere, your enemies strike first!");
                Pipeline pipeline = NewPipeline();
                foreach (Enemy enemy in FastestFirst())
                {
                    if (State.Health <= 0) break;
                    pipeline.EnemyAttack(enemy, lines);
                }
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

            // Decided once, before anyone acts: being slowed by the first
            // enemy doesn't let the next one go early as well.
            double playerSpeed = pipeline.PlayerSpeed;
            foreach (Enemy enemy in combat.Enemies) enemy.ActedEarly = false;
            foreach (Enemy enemy in FastestFirst().Where(e => e.Stats.Spd > playerSpeed))
            {
                enemy.ActedEarly = true;
                lines.Add($"{Text.WithThe(enemy.Template.Name, capitalize: true)} is faster than you and acts first this round!");
                pipeline.EnemyAttack(enemy, lines);
                if (State.Health <= 0) return lines;
            }

            if (pipeline.PlayerAttack(lines))
            {
                Kill(combat.Target, lines);
                if (State.Combat == null) return lines;
            }

            foreach (Enemy enemy in FastestFirst())
            {
                if (State.Health <= 0) break;
                if (enemy.ActedEarly) lines.Add($"{Text.WithThe(enemy.Template.Name, capitalize: true)} already acted first this round and doesn't get a follow-up strike.");
                else pipeline.EnemyAttack(enemy, lines);
            }

            lines.Add(Prompt());
            // The JavaScript game checks for defeat again after the prompt, so
            // falling to an enemy that acts after the player prints this line twice.
            if (State.Health <= 0) lines.Add(Text.PlayerFalls);
            return lines;
        }

        /// <summary>
        /// Turns to the first living enemy whose name contains this text, or
        /// lists the enemies when it is null. It doesn't use up the round.
        /// </summary>
        public List<string> Target(string? name)
        {
            CombatState combat = RequireFight();
            List<Enemy> living = combat.Living.ToList();
            if (living.Count <= 1) return new List<string> { "There's only one thing to fight here." };
            if (name == null) return living.Select(e => $"{(e == combat.Target ? "-> " : "   ")}{e.Template.Name} ({e.Hp}/{e.Stats.Hp} HP)").ToList();

            Enemy? match = living.Find(e => e.Template.Name.IndexOf(name, StringComparison.OrdinalIgnoreCase) >= 0);
            if (match == null) return new List<string> { $"Nothing here matches \"{name}\"." };
            combat.TargetIndex = combat.Enemies.IndexOf(match);
            return new List<string> { $"You turn your attention to {Text.WithThe(match.Template.Name)}." };
        }

        public List<string> Flee()
        {
            Enemy enemy = RequireFight().Target;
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
            NewPipeline().EnemyFreeHit(enemy, lines);
            // Unlike an attack, a failed escape prints the prompt only when
            // there is more to choose than "fight / flee".
            if (PromptExtras().Count > 0) lines.Add(Prompt());
            return lines;
        }

        // Cooldowns go down, then the player's statuses take effect.
        private void StartRound(List<string> lines)
        {
            CombatState combat = State.Combat!;
            foreach (Enemy enemy in combat.Living)
            {
                foreach (string id in enemy.Cooldowns.Keys.ToArray()) enemy.Cooldowns[id] = Math.Max(0, enemy.Cooldowns[id] - 1);
            }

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

        // Equally fast enemies act in the order they arrived.
        private List<Enemy> FastestFirst() => State.Combat!.Living.OrderByDescending(e => e.Stats.Spd).ToList();

        // Ends the fight if this was the last enemy.
        private void Kill(Enemy enemy, List<string> lines)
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

            CombatState combat = State.Combat!;
            enemy.Alive = false;
            int remaining = combat.Living.Count();
            if (remaining > 0)
            {
                combat.TargetIndex = combat.Enemies.FindIndex(e => e.Alive);
                lines.Add($"{remaining} more {(remaining == 1 ? "enemy stands" : "enemies stand")} against you.");
            }
            else
            {
                State.Combat = null;
                lines.AddRange(State.AdvanceTime(_rng.Int(10, 30)));
            }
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

        private List<string> PromptExtras()
        {
            var extras = new List<string>();
            if (State.Combat!.Living.Count() > 1) extras.Add("target");
            if (HasConsumable) extras.Add("use");
            return extras;
        }

        private string Prompt() => $"({string.Join(" / ", new[] { "fight", "flee" }.Concat(PromptExtras()))})";

        private CombatState RequireFight() => State.Combat ?? throw new InvalidOperationException("There is no fight in progress.");

        private Pipeline NewPipeline() => new Pipeline(_data, State, State.Combat!, _rng);
    }
}
