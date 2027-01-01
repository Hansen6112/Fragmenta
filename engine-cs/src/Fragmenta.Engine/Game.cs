using System;
using System.Collections.Generic;
using System.Linq;

namespace Fragmenta.Engine
{
    /// <summary>
    /// Runs a fight, round by round (js/engine/combat.js). Each method
    /// is one player command and returns the lines to print.
    /// </summary>
    public sealed partial class Game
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
            RefuseThirdElement();
            CreatureTemplate template = _data.Creatures[creatureId];
            int highest = State.Level <= _data.NoHigherEnemiesThroughLevel ? 0 : 3;
            int rolled = Math.Max(1, State.Level + _rng.Int(-3, highest));
            List<Enemy> enemies = new GroupBuilder(_data, _calculator, _rng).Build(creatureId, rolled, State.Level);
            State.Downed = false;
            Dictionary<string, string> positions = Positions();
            State.Combat = new CombatState(enemies, State, positions["player"]) { ForestGuardian = State.ForestGuardianReady ? 2 : 0 };
            State.ForestGuardianReady = false;
            State.Combat.SurgesLeft = State.Equipment.HasSetBonus("conduitmaster_surging_twice") || State.Equipment.HasSetBonus("fragmenta_surging_twice") ? 2 : 1;
            State.Combat.HourglassReady = State.Equipment.HasEffect("hourglass_reserve");
            State.Combat.SwiftPassageReady = State.SwiftPassageReady;
            State.SwiftPassageReady = false;
            foreach (Companion companion in State.Party) companion.StartFight(companion.Alive ? positions[companion.Id] : null);

            var lines = new List<string> { $"{Text.Articled(template.Name)} blocks your path.", template.Description };
            if (enemies.Count > 1)
            {
                string others = string.Join(", ", enemies.Skip(1).Select(e => e.Template.Name));
                lines.Add($"It isn't alone — {others} {(enemies.Count == 2 ? "stands" : "stand")} with it.");
            }
            Enemy first = State.Combat.Target;
            NewPipeline().BlessingOfTheTide(lines);
            if (State.Equipment.HasEffect("weavers_insight"))
                lines.Add($"Weaver's Insight unravels the moment: {Text.WithThe(template.Name)} has {first.Stats.Hp} Health, {first.Stats.Def} Defense, {first.Stats.Atk} Attack.");
            NewPipeline().StartToBloom();
            if (State.Equipment.HasEffect("unsettling") && _rng.Next() < 0.2)
            {
                first.Disrupted += 2;
                lines.Add("Something about you unsettles it before the fight even starts — its guard is already down.");
            }

            bool ambushed = _rng.Next() < 0.05;
            if (ambushed)
            {
                lines.Add("Out of nowhere, your enemies strike first!");
                Pipeline pipeline = NewPipeline();
                foreach (Enemy enemy in TurnOrder().OfType<Enemy>())
                {
                    if (!FightGoesOn) break;
                    if (enemy.Alive) EnemyTurn(pipeline, enemy, lines, 0);
                }
            }
            else
            {
                // The player's own chance to ambush. It is 0 for now, but the
                // JavaScript game still rolls for it.
                _rng.Next();
            }
            if (State.Combat != null) NewPipeline().ThaunsShadow(lines);
            if (State.Combat != null) NewPipeline().WeaveSelfWard(lines);
            if (State.Combat != null) lines.Add(Prompt());
            return lines;
        }

        /// <summary>Puts on the first carried item whose name contains this text.</summary>
        /// <summary>`inOffhand` holds a second one-handed weapon, which takes Twin Fury.</summary>
        public List<string> Equip(string name, bool inOffhand = false)
        {
            if (State.Combat != null) return LosesTurn ? LostTurn() : Busy();
            string? item = State.Inventory.Find(i => Matches(i, name));
            if (item == null) return new List<string> { $"You aren't carrying \"{name}\"." };
            _data.Items.TryGetValue(item, out Item? defined);
            string? slotId = defined?.Slot;
            if (defined == null) _data.UndefinedItemSlots.TryGetValue(item, out slotId);
            if (slotId == null) return new List<string> { $"{item} isn't something you can equip." };
            if (slotId == "consumable") return new List<string> { $"{item} isn't gear — try 'use {item}' instead." };
            if (inOffhand && slotId == "mainhand" && State.Rank("twin_fury") > 0 && !IsTwoHanded(item)) slotId = "offhand";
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
            if (State.Combat != null) return LosesTurn ? LostTurn() : Busy();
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
            if (enemy.Statuses.Count == 0) return "";
            return $" [{string.Join(", ", enemy.Statuses.Select(s => $"{s.Effect.Name}{(s.Stacks > 1 ? $" ×{s.Stacks}" : "")} {s.TurnsLeft}"))}]";
        }

        private static bool Matches(string itemOrEnemy, string text) => itemOrEnemy.IndexOf(text, StringComparison.OrdinalIgnoreCase) >= 0;

        public List<string> Attack()
        {
            CombatState combat = RequireFight();
            if (LosesTurn) return LostTurn();
            return (combat.FrenzyTurns > 0 ? SeizedByFrenzy() : null) ?? BasicAttack();
        }

        private List<string> BasicAttack()
        {
            CombatState combat = State.Combat!;
            Pipeline pipeline = NewPipeline();
            var lines = new List<string>();
            combat.LastAttack = "basic_attack";
            if (!ReachPlayersTurn(pipeline, lines)) return lines;

            pipeline.Acts("attack", "attack", lines);
            Enemy target = combat.Target;
            bool hit = pipeline.PlayerAttack(lines);
            if (hit && State.Element != null)
            {
                if (combat.Target.Hp <= 0) Kill(target, lines);
                else pipeline.AfterBasicSpell(target, lines);
            }
            if (State.Combat == null) return lines;
            if (!target.Alive) target = combat.Target;
            pipeline.SummonsAct(lines);
            if (State.Combat == null)
            {
                lines.Add(Prompt());
                return lines;
            }
            FinishRound(pipeline, target, GuardAfter(hit), lines, afterAttack: true);
            return lines;
        }

        private int GuardAfter(bool hit) => hit && State.Element == null && State.Equipment.HasEffect("guarded_strike") ? 2 : 0;

        /// <summary>Everything that happens before the player acts. Returns false if they don't get to.</summary>
        private bool ReachPlayersTurn(Pipeline pipeline, List<string> lines)
        {
            CombatState combat = State.Combat!;
            Enemy target = combat.Target;
            StartRound(lines);
            if (State.Combat == null) return false;
            if (combat.Target.Hp <= 0)
            {
                Kill(target, lines);
                if (State.Combat == null || State.Health <= 0) return false;
            }
            ActBeforePlayer(pipeline, lines);
            return State.Combat != null && State.Health > 0;
        }

        /// <summary>
        /// Everything that happens after the player acts. `guard` is extra
        /// Defense until then. Only an attack always prints the prompt: after
        /// anything else, there has to be more to choose than "fight / flee".
        /// </summary>
        private void FinishRound(Pipeline pipeline, Enemy target, int guard, List<string> lines, bool afterAttack, bool holdsTheLine = true, Enemy? decoyed = null)
        {
            CombatState combat = State.Combat!;
            var after = new List<string>();
            bool targetMissed = ActAfterPlayer(pipeline, after, guard, decoyed);
            if (decoyed != null && State.Combat != null && decoyed.Alive) lines.Add($"{Text.WithThe(decoyed.Template.Name, capitalize: true)} wastes its attack on the decoy -- you take no damage from it this turn.");
            lines.AddRange(after);
            if (holdsTheLine) pipeline.AnswerLowHealth(lines);
            if (targetMissed && State.Combat != null) pipeline.AnswerMiss(lines);
            if ((targetMissed || combat.Is(DivineAvatar.War)) && State.Combat != null && combat.Target.Hp > 0)
            {
                pipeline.StrikeBack(target, lines);
                if (target.Alive && target.Hp <= 0) Kill(target, lines);
            }

            if (afterAttack || PromptExtras().Count > 0) lines.Add(Prompt());
            if (afterAttack && State.Combat != null) pipeline.EndSummonsRound(lines);
            // The JavaScript game checks for defeat again after the prompt, so
            // falling to an enemy that acts after the player prints this line twice.
            if (State.Health <= 0)
            {
                if (State.Combat != null) pipeline.PlayerFalls(lines);
                else lines.Add(Text.PlayerFalls);
            }
        }

        private bool LosesTurn => State.Downed || State.Combat!.Exhausted;

        /// <summary>Whatever the player tries while down or Exhausted, the others fight a round without them.</summary>
        private List<string> LostTurn()
        {
            CombatState combat = State.Combat!;
            Pipeline pipeline = NewPipeline();
            var lines = new List<string> { State.Downed ? "You can only watch — the fight isn't yours to finish anymore." : "You're Exhausted — your body won't answer this round." };
            if (!State.Downed) combat.Exhausted = false;
            Enemy target = combat.Target;
            StartRound(lines);
            if (State.Combat == null) return lines;
            if (combat.Target.Hp <= 0)
            {
                Kill(target, lines);
                if (State.Combat == null) return lines;
            }
            ActBeforePlayer(pipeline, lines);
            if (State.Combat != null) ActAfterPlayer(pipeline, lines, 0);
            return lines;
        }

        // Everyone faster than the player, and companions who are as fast. The
        // order is set before anyone acts: being slowed by the first enemy
        // doesn't let the next one go early as well.
        private void ActBeforePlayer(Pipeline pipeline, List<string> lines)
        {
            CombatState combat = State.Combat!;
            // JAVASCRIPT BUG, copied: this only keeps faster enemies from going first. They all still act
            // after the player, in this round and the one before, so the player doesn't get to act twice.
            // A companion who went first in the round before doesn't act at all, because that is forgotten
            // only here (`unboundStepPendingExtraAction` in `resolveSpeedInitiative`).
            if (combat.StepsUnbound)
            {
                combat.StepsUnbound = false;
                return;
            }
            combat.EnemyActedFirst = false;
            pipeline.DrawPatiently();
            combat.InterposeUsed = false;
            combat.BloodiedResolveUsed = false;
            foreach (Enemy enemy in combat.Enemies)
            {
                enemy.ActedEarly = false;
                enemy.HitsByCompanions = 0;
            }
            foreach (Companion companion in State.Party)
            {
                companion.ActedEarly = false;
                companion.RiposteReady = true;
            }
            foreach (object? next in TurnOrder().TakeWhile(t => t != null))
            {
                if (!FightGoesOn) break;
                if (next is Companion companion)
                {
                    if (!companion.Alive) continue;
                    companion.ActedEarly = true;
                    pipeline.CompanionTurn(companion, lines);
                }
                else if (next is Enemy enemy && enemy.Alive)
                {
                    enemy.ActedEarly = combat.EnemyActedFirst = true;
                    lines.Add($"{Text.WithThe(enemy.Template.Name, capitalize: true)} is faster than you and acts first this round!");
                    EnemyTurn(pipeline, enemy, lines, 0);
                }
            }
        }

        // Everyone who hasn't acted yet, except an enemy with a decoy. Returns whether the target attacked the player and missed.
        private bool ActAfterPlayer(Pipeline pipeline, List<string> lines, int guard, Enemy? decoyed = null)
        {
            Enemy target = State.Combat!.Target;
            bool targetMissed = false;
            foreach (object? next in TurnOrder())
            {
                if (!FightGoesOn) break;
                if (next is Companion companion)
                {
                    if (companion.Alive && !companion.ActedEarly) pipeline.CompanionTurn(companion, lines);
                }
                else if (next is Enemy enemy && enemy.Alive && enemy != decoyed)
                {
                    int? damage = null;
                    if (enemy.ActedEarly) lines.Add($"{Text.WithThe(enemy.Template.Name, capitalize: true)} already acted first this round and doesn't get a follow-up strike.");
                    else damage = EnemyTurn(pipeline, enemy, lines, guard);
                    enemy.ActedEarly = false;
                    if (enemy == target) targetMissed = damage == 0;
                }
            }
            return targetMissed;
        }

        private int? EnemyTurn(Pipeline pipeline, Enemy enemy, List<string> lines, int guard)
        {
            // It can die on its own turn, when a companion hits back.
            CombatState combat = State.Combat!;
            int facing = combat.TargetIndex;
            int? damage = pipeline.EnemyAttack(enemy, lines, guard);
            combat.TargetIndex = facing;
            return damage;
        }

        // Fastest first, with null for the player. When equally fast, companions
        // act before the player and enemies last, each in the order they arrived.
        private List<object?> TurnOrder()
        {
            var turns = new List<(object? Who, double Speed, bool IsEnemy)>();
            foreach (Companion c in State.Party) if (c.Standing) turns.Add((c, Pipeline.CompanionSpeed(c), false));
            turns.Add((null, NewPipeline().PlayerSpeed, false));
            foreach (Enemy e in State.Combat!.Living) turns.Add((e, e.Speed, true));
            bool first = (State.Combat.Round == 1 && State.Rank("first_move") > 0) || State.Equipment.HasEffect("unhurried_step");
            return turns.OrderByDescending(t => first && t.Who == null).ThenByDescending(t => t.Speed).ThenBy(t => t.IsEnemy).Select(t => t.Who).ToList();
        }

        private bool FightGoesOn => State.Combat != null && (State.Health > 0 || State.Downed) && State.Combat.Living.Any();

        /// <summary>
        /// Turns to the first living enemy whose name contains this text, or
        /// lists the enemies when it is null. It doesn't use up the round.
        /// </summary>
        public List<string> Target(string? name)
        {
            CombatState combat = RequireFight();
            if (LosesTurn) return LostTurn();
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
            if (LosesTurn) return LostTurn();
            if (State.Combat!.SworeNotToFlee) return new List<string> { "You swore the Oath of Conviction — there is no fleeing this fight now." };
            var lines = new List<string>();
            double dangerPenalty = (_data.DangerClassMultipliers[enemy.Template.DangerClass] - 1) * 0.1;
            double chance = JsMath.Clamp(0.6 - (enemy.Level - State.Level) * 0.03 - dangerPenalty + State.StealthMod + (State.Rank("fleetfoot_escape") == 0 ? 0 : State.Rank("fleetfoot_escape") == 1 ? 0.2 : 0.35), 0.05, 0.9);
            if (_rng.Next() < chance)
            {
                CombatState fled = State.Combat!;
                State.EndCombat();
                lines.Add($"You break away from {Text.WithThe(enemy.Template.Name)} and put distance between you.");
                CountTheCost(fled, lines);
                Regrow(lines);
                lines.AddRange(State.AdvanceTime(_rng.Int(10, 30)));
                return lines;
            }

            StartRound(lines);
            if (State.Combat == null) return lines;
            if (State.Combat.Target.Hp <= 0)
            {
                Kill(enemy, lines);
                if (State.Combat == null || State.Health <= 0) return lines;
            }
            Pipeline pipeline = NewPipeline();
            foreach (Companion companion in State.Party.FindAll(c => c.Standing))
            {
                if (State.Combat == null || !State.Combat.Living.Any()) break;
                pipeline.CompanionTurn(companion, lines);
            }
            if (State.Combat == null || State.Health <= 0) return lines;
            pipeline.EnemyFreeHit(State.Combat.Target, lines);
            if (State.Combat != null && PromptExtras().Count > 0) lines.Add(Prompt());
            return lines;
        }

        // An enemy's statuses hurt it and run out. Dying of one can end the fight.
        private void NextStatusRound(Enemy enemy, int targetIndex, List<string> lines)
        {
            CombatState combat = State.Combat!;
            string name = Text.WithThe(enemy.Template.Name, capitalize: true);
            foreach (EnemyStatus status in enemy.Statuses.OrderBy(s => StatusOrder(s.Effect.Id)).ToList())
            {
                string id = status.Effect.Id;
                if (status.Damage > 0)
                {
                    int damage = JsMath.Round(status.Damage * _data.DamageTagMultiplier(enemy.Template, status.Effect.DamageType!));
                    enemy.Hp -= damage;
                    enemy.LastHurtBy = id == "burning" ? "fire" : id == "bleed" ? id : "physical";
                    lines.Add(id == "burning" ? $"The flames still burn {Text.WithThe(enemy.Template.Name)} for {damage} damage."
                        : id == "bleed" ? $"{name} is still bleeding for {damage} damage." : $"{status.Effect.Name} saps {Text.WithThe(enemy.Template.Name)} for {damage} damage.");
                    if (enemy.Hp <= 0)
                    {
                        combat.TargetIndex = combat.Enemies.IndexOf(enemy);
                        Kill(enemy, lines);
                        enemy.Statuses.Remove(status);
                        if (combat.Enemies[targetIndex].Alive) combat.TargetIndex = targetIndex;
                        return;
                    }
                }
                if (status.Effect.SkipsTurn) continue;
                if (status.Fresh == true)
                {
                    status.Fresh = false;
                    continue;
                }
                if (--status.TurnsLeft > 0) continue;
                enemy.Statuses.Remove(status);
                if (id == "chilled") lines.Add($"{name} shakes off the cold.");
                else if (id == "frozen") lines.Add($"{name} thaws out.");
                else if (id != "burning" && id != "bleed") lines.Add($"{name}'s {status.Effect.Name} fades.");
            }
        }

        // The rest follow in the order they were given.
        private static int StatusOrder(string id)
        {
            int at = Array.IndexOf(new[] { "burning", "bleed", "chilled", "frozen" }, id);
            return at < 0 ? 4 : at;
        }

        private string DeathLine(Enemy enemy, string? hurtBy)
        {
            string name = Text.WithThe(enemy.Template.Name, capitalize: true);
            return hurtBy switch
            {
                null => $"{name} falls.",
                "physical" => $"{name} falls, its wounds finally too much to survive.",
                "bleed" => $"{name} finally bleeds out.",
                _ => _data.Elements.TryGetValue(hurtBy, out Element? element) ? Text.About(element.DeathLine, enemy) : $"{name} falls.",
            };
        }

        // Each enemy bleeds and its cooldowns go down, then the player's
        // statuses take effect. The bleeding can end the fight.
        private void StartRound(List<string> lines)
        {
            CombatState combat = State.Combat!;
            int targetIndex = combat.TargetIndex;
            combat.Counterspell = false;
            CoolDown(combat, lines);
            combat.EvasionTurns = Math.Max(0, combat.EvasionTurns - 1);
            NewPipeline().StartRegaliaRound(lines);
            foreach (Enemy enemy in combat.Enemies)
            {
                if (!enemy.Alive) continue;
                NextStatusRound(enemy, targetIndex, lines);
                if (State.Combat == null) return;
                enemy.SelfDebuffs.RemoveAll(d => --d.Turns <= 0);
                foreach (string id in enemy.Cooldowns.Keys.ToArray()) enemy.Cooldowns[id] = Math.Max(0, enemy.Cooldowns[id] - 1);
                // Killed by a blow that wasn't aimed at it: see Pipeline.Strike.
                if (enemy.Hp > 0 || !enemy.Alive) continue;
                combat.TargetIndex = combat.Enemies.IndexOf(enemy);
                Kill(enemy, lines);
                if (State.Combat == null) return;
                if (combat.Enemies[targetIndex].Alive) combat.TargetIndex = targetIndex;
            }

            foreach (ActiveStatus status in combat.PlayerStatuses.ToArray())
            {
                if (status.Effect.Dot != null)
                {
                    int damage = JsMath.Round(State.MaxHealth * status.Effect.Dot.PctMaxHp * status.Stacks);
                    if (damage > 0)
                    {
                        NewPipeline().LoseHealth(damage, overTime: true);
                        combat.TookDamage = true;
                        lines.Add($"{status.Effect.Name} saps {damage} health.");
                        combat.LastHitType = status.Effect.DamageType;
                    }
                    if (State.Health <= 0) NewPipeline().PlayerFalls(lines);
                }
                status.TurnsLeft -= 1;
                if (status.TurnsLeft <= 0) combat.PlayerStatuses.Remove(status);
            }
            if (!FightGoesOn) return;
            combat.StepInCooldown = Math.Max(0, combat.StepInCooldown - 1);
            Pipeline pipeline = NewPipeline();
            pipeline.NextTreeRound(lines);
            foreach (Companion companion in State.Party.ToArray()) if (companion.Alive) pipeline.StartCompanionRound(companion, lines);
            if (!FightGoesOn) return;
            pipeline.NextKitRound();
            pipeline.HealAsRoundStarts(lines);

            combat.Round += 1;
            if (combat.Round % 3 == 0)
            {
                if (State.Equipment.HasSetBonus("heartwood_vitality")) State.Heal((int)Math.Ceiling(State.MaxHealth * 0.02), lines, healed => $"Heartwood Vitality mends you for {healed} health.", always: true);
                if (State.Equipment.HasEffect("living_steel") && combat.LivingSteel < 5)
                {
                    combat.LivingSteel += 1;
                    lines.Add($"Living Steel hardens further — +{State.Scaled(1)} Attack, +{State.Scaled(1)} Defense (now +{State.Scaled(combat.LivingSteel)}/+{State.Scaled(combat.LivingSteel)}).");
                }
            }
            pipeline.FinishStartingRound(lines);
        }

        // The current target dies. `enemy` is who is named and paid for: see
        // Pipeline.PlayerAttack. Ends the fight if it was the last one.
        private void Kill(Enemy enemy, List<string> lines)
        {
            CombatState combat = State.Combat!;
            Enemy dead = combat.Target;
            CreatureTemplate template = enemy.Template;
            double danger = _data.DangerClassMultipliers[template.DangerClass];
            if (combat.LastAttack == "breaking_point") combat.Cooldowns["breaking_point"] = 0;
            lines.Add($"{DeathLine(enemy, dead.LastHurtBy)} {template.CombatNotes}".Trim());
            NewPipeline().SpreadSickness(dead, lines);
            combat.Corpses += 1;

            int gold = JsMath.Round(_rng.Int(1, 4) * Math.Ceiling(enemy.Level / 5.0) * danger * enemy.Stats.RewardMult);
            State.Gold += gold;
            lines.Add($"You find {gold} gold on/near the creature.");

            string? loot = RollLoot(template, danger);
            if (loot != null)
            {
                State.Inventory.Add(loot);
                lines.Add($"It was also carrying {Text.ItemLine(_data, loot)}.");
            }

            bool wasHurt = State.Health < State.MaxHealth;
            if (State.Equipment.HasEffect("blood_debt") && wasHurt) State.Heal((int)Math.Ceiling(State.MaxHealth * 0.2), lines, healed => $"Blood Debt repaid — you're mended for {healed} health.", always: true);
            NewPipeline().AnswerKill(dead, wasHurt, lines);
            if (State.Equipment.HasEffect("swift_passage")) State.SwiftPassageReady = true;
            NewPipeline().AfterKill(enemy, lines);
            NewPipeline().CountSoul(lines);
            GainVanguardMomentum(combat, lines);
            HearPassingWhisper(lines);
            dead.Alive = false;
            int remaining = combat.Living.Count();
            if (remaining > 0)
            {
                combat.TargetIndex = combat.Enemies.FindIndex(e => e.Alive);
                lines.Add($"{remaining} more {(remaining == 1 ? "enemy stands" : "enemies stand")} against you.");
            }
            else
            {
                State.EndCombat();
                if (State.Downed)
                {
                    State.Downed = false;
                    State.Health = (int)Math.Ceiling(State.MaxHealth * 0.25);
                    lines.Add($"You come to as the last of them falls — your allies carried this one. Bruised and unsteady, but back on your feet at {State.Health} Health.");
                }
                CountTheCost(combat, lines);
                lines.AddRange(State.AdvanceTime(_rng.Int(10, 30)));
                Regrow(lines);
            }
            State.RecomputeStats();
            // JAVASCRIPT BUG, copied: Soul Ledger counts every kill twice (`resolveKill`: once with
            // everything else that answers a kill, then once more by name).
            NewPipeline().CountSoul(lines);
            lines.AddRange(State.GainXp(JsMath.Round(enemy.Level * 3 * danger * enemy.Stats.RewardMult)));
        }

        // When a fight is over, everyone who went down in it is injured.
        private void CountTheCost(CombatState combat, List<string> lines)
        {
            foreach (string damageType in combat.Downs) Injury.Inflict(_data, _rng, State.Injuries, damageType, null, lines);
            foreach (Companion companion in State.Party.Where(c => c.Fading))
            {
                Injury.Inflict(_data, _rng, companion.Injuries, companion.FellTo!, companion.Name, lines);
                companion.Fading = false;
                companion.FellTo = null;
                companion.Health = 1;
                lines.Add($"{companion.Name} is carried out, battered but breathing.");
            }
        }

        // Regrowth, once a fight is won.
        private void Regrow(List<string> lines)
        {
            if (!State.Equipment.HasEffect("regrowth")) return;
            Equipment worn = State.Equipment;
            double part = worn.HasSetBonus("vaeloris_natures_grace") || worn.HasSetBonus("heartwood_regrowth_10") || worn.HasSetBonus("elderbark_regrowth_10") ? 0.1 : 0.05;
            State.Heal((int)Math.Ceiling(State.MaxHealth * part), lines, healed => $"Regrowth mends you for {healed} health.", always: true);
            if (worn.HasSetBonus("vaeloris_forest_guardian")) State.ForestGuardianReady = true;
        }

        private void GainVanguardMomentum(CombatState combat, List<string> lines)
        {
            if (!State.Equipment.HasSetBonus("vanguard_momentum")) return;
            if (combat.VanguardMomentum == 5) return;
            combat.VanguardMomentum += 1;
            lines.Add($"Vanguard Momentum — the fight sharpens you; +{State.Scaled(1)} Attack ({combat.VanguardMomentum}/5 this streak).");
        }

        private void HearPassingWhisper(List<string> lines)
        {
            if (!State.Equipment.HasEffect("passing_whisper") || State.PassingWhisper >= 15) return;
            State.PassingWhisper += 1;
            State.RecomputeStats();
            lines.Add($"Passing Whisper — a departing breath lends you strength; +{State.Scaled(1)} Magic ({State.PassingWhisper}/15 this streak).");
        }

        /// <summary>Soul Ledger's gift for a hundred kills: "health", "magic" or "defense".</summary>
        public List<string> ChooseGift(string gift) =>
            new List<string> { State.PendingSoulChoice ? State.TakeSoulGift(gift) : "There's nothing to choose right now." };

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
            if (State.Combat == null) return extras;
            foreach (string? id in new[] { State.Element, State.SecondElement }) if (CanCast(id)) extras.Add(_data.Elements[id!].Ability.ToLowerInvariant());
            extras.AddRange(ReadyAbilities());
            if (State.Combat.Living.Count() > 1) extras.Add("target");
            if (HasConsumable) extras.Add("use");
            return extras;
        }

        private string Prompt() => $"({string.Join(" / ", new[] { "fight", "flee" }.Concat(PromptExtras()))})";

        private CombatState RequireFight() => State.Combat ?? throw new InvalidOperationException("There is no fight in progress.");

        private Pipeline NewPipeline() => new Pipeline(_data, State, State.Combat!, _rng, Kill);
    }
}
