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
            State.Combat = new CombatState(enemies) { ForestGuardian = State.ForestGuardianReady ? 2 : 0 };
            State.ForestGuardianReady = false;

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

        /// <summary>Puts on the first carried item whose name contains this text.</summary>
        public List<string> Equip(string name)
        {
            if (State.Combat != null) return Busy();
            string? item = State.Inventory.Find(i => Matches(i, name));
            if (item == null) return new List<string> { $"You aren't carrying \"{name}\"." };
            _data.Items.TryGetValue(item, out Item? defined);
            string? slotId = defined?.Slot;
            if (defined == null) _data.UndefinedItemSlots.TryGetValue(item, out slotId);
            if (slotId == null) return new List<string> { $"{item} isn't something you can equip." };
            if (slotId == "consumable") return new List<string> { $"{item} isn't gear — try 'use {item}' instead." };
            EquipSlot? slot = _data.EquipSlots.Find(s => s.Id == slotId);
            if (slot == null) return new List<string> { $"{item} isn't gear — it's not something you wear or wield." };

            Equipment worn = State.Equipment;
            var lines = new List<string>();
            if (slot.Capacity > 1)
            {
                if (worn.In(slot.Id).Count >= slot.Capacity) return new List<string> { "Both trinket slots are already full. Unequip one first." };
            }
            else
            {
                string? mainhand = worn.In("mainhand").FirstOrDefault();
                if (slot.Id == "offhand" && mainhand != null && IsTwoHanded(mainhand)) return new List<string> { $"You can't equip {item} one-handed — both hands are full with {mainhand}." };
                string? current = worn.In(slot.Id).FirstOrDefault();
                if (current != null)
                {
                    TakeOff(slot.Id, current);
                    lines.Add($"You unequip {current} to make room.");
                }
                string? offhand = worn.In("offhand").FirstOrDefault();
                if (slot.Id == "mainhand" && offhand != null && IsTwoHanded(item))
                {
                    TakeOff("offhand", offhand);
                    lines.Add($"{item} needs both hands — you stow {offhand}.");
                }
            }
            worn.Add(slot.Id, item);
            State.Inventory.Remove(item);
            State.RecomputeStats();
            lines.Add($"You equip {Text.ItemLine(_data, item)}. ({slot.Label})");
            return lines;
        }

        /// <summary>Takes off the first worn item whose name contains this text.</summary>
        public List<string> Unequip(string name)
        {
            if (State.Combat != null) return Busy();
            foreach (EquipSlot slot in _data.EquipSlots)
            {
                string? item = State.Equipment.In(slot.Id).FirstOrDefault(i => Matches(i, name));
                if (item == null) continue;
                TakeOff(slot.Id, item);
                State.RecomputeStats();
                return new List<string> { $"You unequip {item}." };
            }
            return new List<string> { $"You don't have \"{name}\" equipped." };
        }

        private void TakeOff(string slot, string item)
        {
            State.Equipment.Remove(slot, item);
            State.Inventory.Add(item);
        }

        private bool IsTwoHanded(string item) =>
            _data.Items.TryGetValue(item, out Item? defined) && defined.WeaponCategory != null && _data.TwoHandedCategories.Contains(defined.WeaponCategory);

        private List<string> Busy() => new List<string> { $"You're in the middle of an encounter. {Prompt()}" };

        private static string StatusTag(Enemy enemy)
        {
            var tags = new List<string>();
            if (enemy.Bleed != null) tags.Add($"Bleeding {enemy.Bleed.TurnsLeft}");
            if (enemy.HamstrungTurns > 0) tags.Insert(enemy.HamstrungFirst ? 0 : tags.Count, $"Hamstrung {enemy.HamstrungTurns}");
            return tags.Count > 0 ? $" [{string.Join(", ", tags)}]" : "";
        }

        private static bool Matches(string itemOrEnemy, string text) => itemOrEnemy.IndexOf(text, StringComparison.OrdinalIgnoreCase) >= 0;

        public List<string> Attack()
        {
            CombatState combat = RequireFight();
            Pipeline pipeline = NewPipeline();
            var lines = new List<string>();

            Enemy target = combat.Target;
            StartRound(lines);
            if (State.Combat == null || State.Health <= 0) return lines;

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

            bool hit = pipeline.PlayerAttack(target, lines);
            if (combat.Target.Hp <= 0)
            {
                Kill(target, lines);
                if (State.Combat == null) return lines;
                target = combat.Target;
            }

            int guard = hit && State.Equipment.HasEffect("guarded_strike") ? 2 : 0;
            bool targetMissed = false;
            foreach (Enemy enemy in FastestFirst())
            {
                if (State.Health <= 0) break;
                if (enemy.ActedEarly) lines.Add($"{Text.WithThe(enemy.Template.Name, capitalize: true)} already acted first this round and doesn't get a follow-up strike.");
                else if (pipeline.EnemyAttack(enemy, lines, guard) == 0 && enemy == combat.Target) targetMissed = true;
            }
            pipeline.HoldTheLine(lines);
            if (targetMissed && State.Equipment.HasEffect("riposte"))
            {
                pipeline.Riposte(target, lines);
                if (target.Alive && target.Hp <= 0) Kill(target, lines);
            }

            lines.Add(Prompt());
            // The JavaScript game checks for defeat again after the prompt, so
            // falling to an enemy that acts after the player prints this line twice.
            if (State.Health <= 0) lines.Add(pipeline.PlayerFalls());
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
            if (name == null) return living.Select(e => $"{(e == combat.Target ? "-> " : "   ")}{e.Template.Name} ({e.Hp}/{e.Stats.Hp} HP){StatusTag(e)}").ToList();

            Enemy? match = living.Find(e => Matches(e.Template.Name, name));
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
                Regrow(lines);
                lines.AddRange(State.AdvanceTime(_rng.Int(10, 30)));
                return lines;
            }

            StartRound(lines);
            if (State.Combat == null || State.Health <= 0) return lines;
            NewPipeline().EnemyFreeHit(State.Combat.Target, lines);
            // Unlike an attack, a failed escape prints the prompt only when
            // there is more to choose than "fight / flee".
            if (PromptExtras().Count > 0) lines.Add(Prompt());
            return lines;
        }

        // Each enemy bleeds and its cooldowns go down, then the player's
        // statuses take effect. The bleeding can end the fight.
        private void StartRound(List<string> lines)
        {
            CombatState combat = State.Combat!;
            int targetIndex = combat.TargetIndex;
            if (combat.HoldTheLineTurns > 0) combat.HoldTheLineTurns -= 1;
            foreach (Enemy enemy in combat.Enemies)
            {
                if (!enemy.Alive) continue;
                if (enemy.Bleed != null)
                {
                    enemy.Hp -= enemy.Bleed.Damage;
                    enemy.LastHurtByBleed = true;
                    lines.Add($"{Text.WithThe(enemy.Template.Name, capitalize: true)} is still bleeding for {enemy.Bleed.Damage} damage.");
                    if (enemy.Hp <= 0)
                    {
                        enemy.Bleed = null;
                        combat.TargetIndex = combat.Enemies.IndexOf(enemy);
                        Kill(enemy, lines);
                        if (State.Combat == null) return;
                        if (combat.Enemies[targetIndex].Alive) combat.TargetIndex = targetIndex;
                    }
                    else if (--enemy.Bleed.TurnsLeft <= 0) enemy.Bleed = null;
                }
                if (enemy.Alive && enemy.HamstrungThisRound) enemy.HamstrungThisRound = false;
                else if (enemy.Alive && enemy.HamstrungTurns > 0 && --enemy.HamstrungTurns == 0) lines.Add($"{Text.WithThe(enemy.Template.Name, capitalize: true)}'s Hamstrung fades.");
                enemy.SelfDebuffs.RemoveAll(d => --d.Turns <= 0);
                foreach (string id in enemy.Cooldowns.Keys.ToArray()) enemy.Cooldowns[id] = Math.Max(0, enemy.Cooldowns[id] - 1);
            }

            foreach (PlayerStatus status in combat.PlayerStatuses.ToArray())
            {
                if (status.Effect.Dot != null)
                {
                    int damage = JsMath.Round(State.MaxHealth * status.Effect.Dot.PctMaxHp * status.Stacks);
                    State.Health -= damage;
                    lines.Add($"{status.Effect.Name} saps {damage} health.");
                    if (State.Health <= 0) lines.Add(NewPipeline().PlayerFalls());
                }
                status.TurnsLeft -= 1;
                if (status.TurnsLeft <= 0) combat.PlayerStatuses.Remove(status);
            }
            if (State.Health <= 0) return;

            combat.Round += 1;
            if (combat.Round % 3 != 0) return;
            if (State.Equipment.HasSetBonus("heartwood_vitality")) lines.Add($"Heartwood Vitality mends you for {State.Heal((int)Math.Ceiling(State.MaxHealth * 0.02))} health.");
            if (State.Equipment.HasEffect("living_steel") && combat.LivingSteel < 5)
            {
                combat.LivingSteel += 1;
                lines.Add($"Living Steel hardens further — +{State.Scaled(1)} Attack, +{State.Scaled(1)} Defense (now +{State.Scaled(combat.LivingSteel)}/+{State.Scaled(combat.LivingSteel)}).");
            }
        }

        // Equally fast enemies act in the order they arrived.
        private List<Enemy> FastestFirst() => State.Combat!.Living.OrderByDescending(e => e.Stats.Spd).ToList();

        // The current target dies. `enemy` is who is named and paid for: see
        // Pipeline.PlayerAttack. Ends the fight if it was the last one.
        private void Kill(Enemy enemy, List<string> lines)
        {
            CombatState combat = State.Combat!;
            Enemy dead = combat.Target;
            CreatureTemplate template = enemy.Template;
            double danger = _data.DangerClassMultipliers[template.DangerClass];
            lines.Add($"{Text.WithThe(template.Name, capitalize: true)} {(dead.LastHurtByBleed ? "finally bleeds out." : "falls, its wounds finally too much to survive.")} {template.CombatNotes}".Trim());

            int gold = JsMath.Round(_rng.Int(1, 4) * Math.Ceiling(enemy.Level / 5.0) * danger * enemy.Stats.RewardMult);
            State.Gold += gold;
            lines.Add($"You find {gold} gold on/near the creature.");

            string? loot = RollLoot(template, danger);
            if (loot != null)
            {
                State.Inventory.Add(loot);
                lines.Add($"It was also carrying {Text.ItemLine(_data, loot)}.");
            }

            if (State.Equipment.HasEffect("blood_debt") && State.Health < State.MaxHealth)
                lines.Add($"Blood Debt repaid — you're mended for {State.Heal((int)Math.Ceiling(State.MaxHealth * 0.2))} health.");
            dead.Alive = false;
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
            Regrow(lines);
            GainVanguardMomentum(combat, lines);
            lines.AddRange(State.GainXp(JsMath.Round(enemy.Level * 3 * danger * enemy.Stats.RewardMult)));
        }

        // Regrowth heals after every kill, not only at the end of the fight.
        private void Regrow(List<string> lines)
        {
            if (!State.Equipment.HasEffect("regrowth")) return;
            Equipment worn = State.Equipment;
            double part = worn.HasSetBonus("vaeloris_natures_grace") || worn.HasSetBonus("heartwood_regrowth_10") || worn.HasSetBonus("elderbark_regrowth_10") ? 0.1 : 0.05;
            lines.Add($"Regrowth mends you for {State.Heal((int)Math.Ceiling(State.MaxHealth * part))} health.");
            if (worn.HasSetBonus("vaeloris_forest_guardian")) State.ForestGuardianReady = true;
        }

        private void GainVanguardMomentum(CombatState combat, List<string> lines)
        {
            if (!State.Equipment.HasSetBonus("vanguard_momentum")) return;
            bool fightOver = State.Combat == null;
            int stacks = 1 + (fightOver ? State.VanguardMomentumAfterFights : combat.VanguardMomentum);
            if (stacks > 5) return;
            if (fightOver) State.VanguardMomentumAfterFights = stacks;
            else combat.VanguardMomentum = stacks;
            lines.Add($"Vanguard Momentum — the fight sharpens you; +{State.Scaled(1)} Attack ({stacks}/5 this streak).");
        }

        private string? RollLoot(CreatureTemplate template, double danger)
        {
            double chance = (0.08 + _data.SpawnRarityRanks[template.SpawnRarity] * 0.08) * danger;
            if (State.Equipment.HasSetBonus("masterappraiser_loot_120")) chance *= 1.2;
            if (_rng.Next() >= chance) return null;
            List<string> pool = _data.LootPools[_data.ItemTierBySpawnRarity[template.SpawnRarity]];
            return pool[_rng.Index(pool.Count)];
        }

        private bool HasConsumable => State.Inventory.Any(i => _data.Items.TryGetValue(i, out Item? item) && item.Slot == "consumable");

        private List<string> PromptExtras()
        {
            var extras = new List<string>();
            if (State.Combat != null && State.Combat.Living.Count() > 1) extras.Add("target");
            if (HasConsumable) extras.Add("use");
            return extras;
        }

        private string Prompt() => $"({string.Join(" / ", new[] { "fight", "flee" }.Concat(PromptExtras()))})";

        private CombatState RequireFight() => State.Combat ?? throw new InvalidOperationException("There is no fight in progress.");

        private Pipeline NewPipeline() => new Pipeline(_data, State, State.Combat!, _rng);
    }
}
