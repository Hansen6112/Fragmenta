using System;
using System.Collections.Generic;
using System.Linq;

namespace Fragmenta.Engine
{
    // Companions: what they do on their turn, being attacked, falling and
    // dying (js/engine/combat.js, js/engine/pipeline.js).
    internal sealed partial class Pipeline
    {
        /// <summary>One companion's turn.</summary>
        public void CompanionTurn(Companion companion, List<string> lines)
        {
            _combat.StruckFromHiding = false;
            if (Rally(companion, lines)) return;
            if (companion.Kit != null) KitTurn(companion, lines);
            else if (companion.Stance == Companion.Defensive) Disrupt(companion, lines);
            else if (companion.Stance == Companion.Support) Mend(companion, lines);
            else CompanionAttack(companion, lines);
        }

        // Whoever is down comes first, when there is something to wake them with.
        private bool Rally(Companion companion, List<string> lines)
        {
            Companion? fading = _state.Downed ? null : _state.Party.Find(c => c.Fading);
            if (!_state.Downed && fading == null) return false;
            string? salts = _state.Inventory.Find(i => _data.Items.TryGetValue(i, out Item? item) && item.RallyPct != null);
            if (salts == null) return false;
            _state.Inventory.Remove(salts);
            double part = _data.Items[salts].RallyPct!.Value;
            if (fading == null)
            {
                _state.Downed = false;
                _state.Health = Math.Max(1, (int)Math.Ceiling(_state.MaxHealth * part));
                lines.Add($"{companion.Name} breaks off to kneel at your side, breaking {salts} under your nose — the world snaps back into focus and you're back on your feet at {_state.Health} Health.");
                return true;
            }
            fading.Fading = false;
            fading.FellTo = null;
            fading.Health = Math.Max(1, (int)Math.Ceiling(fading.MaxHealth * part));
            lines.Add($"{companion.Name} breaks off to kneel at {fading.Name}'s side, breaking {salts} under their nose — {fading.Name} is back on their feet at {fading.Health} Health ({fading.Resolve} Resolve left).");
            return true;
        }

        private void Disrupt(Companion companion, List<string> lines)
        {
            Enemy target = _combat.Target;
            if (!target.Alive) return;
            Brace(companion);
            string name = Text.WithThe(target.Template.Name);
            if (target.Disrupted >= 6)
            {
                lines.Add($"{companion.Name} keeps {name} off balance.");
                return;
            }
            target.Disrupted += 1;
            lines.Add($"{companion.Name} disrupts {name}'s footing, weakening its attack.");
        }

        private void Mend(Companion companion, List<string> lines)
        {
            Brace(companion);
            // The player comes first when several are equally hurt.
            Companion? worst = null;
            double lowest = (double)_state.Health / _state.MaxHealth;
            foreach (Companion other in _state.Party.Where(c => c.Alive && c != companion))
            {
                double part = (double)other.Health / other.MaxHealth;
                if (part < lowest) (worst, lowest) = (other, part);
            }
            if (lowest >= 1) lines.Add($"{companion.Name} keeps watch — no one needs mending.");
            else if (worst == null) Tend((int)Math.Ceiling(_state.MaxHealth * 0.15), lines, healed => $"{companion.Name} tends to your wounds, mending {healed} health.", always: true);
            else lines.Add($"{companion.Name} tends to {worst.Name}'s wounds, mending {worst.Heal((int)Math.Ceiling(worst.MaxHealth * 0.15))} health.");
        }

        private void CompanionAttack(Companion companion, List<string> lines)
        {
            if (_combat.Target.Alive) CompanionAttack(companion, _combat.Target, melee: true, lines);
        }

        // Returns the damage, or null for a miss.
        private int? CompanionAttack(Companion companion, Enemy target, bool melee, List<string> lines)
        {
            if (!CompanionHits(companion, target))
            {
                lines.Add($"{companion.Name} lunges at {Text.WithThe(target.Template.Name)} and misses.");
                return null;
            }
            int damage = WithGear(companion, target, CompanionDamage(companion, target, CompanionAtk(companion), melee));
            if (melee && _combat.IsCovered(companion.Position) && _combat.VeilTurns == 0) damage = AtLeastOne(damage * (1 - _data.Formation.BackRowMeleePenalty));
            Hurt(target, damage, StruckBy(companion));
            companion.SiegeCharge = false;
            target.HitsByCompanions += 1;
            lines.Add($"{companion.Name} strikes {Text.WithThe(target.Template.Name)} for {damage} damage.");
            InfusedStrike(companion, target, damage, lines);
            if (companion.Equipment.HasEffect("guarded_strike")) companion.GuardedStrike = 2;
            if (target.Hp <= 0) KillOne(target, lines);
            return damage;
        }

        private bool CompanionHits(Companion companion, Enemy target, double extraChance = 0) =>
            RollToHit((companion.Kind != null ? companion.SummonAccuracy : companion.Accuracy) + StatusTotal(companion.Statuses, d => d.Acc) + CoverAccuracy(companion.Position), target.Agility, extraChance);

        private static int CompanionAtk(Companion companion) =>
            Strengthened(companion, companion.Atk + (companion.SiegeCharge ? 2 : 0));

        private static int Strengthened(Companion companion, int attack) => JsMath.Round(attack * (1 + companion.Buffs.Of(BuffKind.Attack)));

        private int CompanionDamage(Companion companion, Enemy target, int attack, bool melee = true)
        {
            CheckDamageType(companion.Equipment, target);
            double power = _rng.Int(JsMath.Round(attack * 0.85), JsMath.Round(attack * 1.15));
            return AtLeastOne(Mitigate(power, EnemyResistance(target, DamageTypeOf(companion), target.Defense)) * (1 - (melee ? CoverReduction(target) : 0)));
        }

        // ---- Being attacked ----

        /// <summary>
        /// Who an enemy goes for, or null for the player. Not even, because the
        /// player draws more attention than one companion does.
        /// </summary>
        private Companion? PickTarget(Enemy enemy, string delivery) => StandGuard(PickAnyTarget(enemy, delivery));

        private Companion? PickAnyTarget(Enemy enemy, string delivery)
        {
            if (_combat.TauntTurns > 0 || _combat.SingleTaunt == enemy) return null;
            Companion? taunting = _state.Party.Find(c => c.Alive && c.Kit != null && c.Kit.TauntTurns > 0);
            if (taunting != null) return taunting;
            List<Companion> companions = WithOneFamiliar(_state.Party.FindAll(c => c.Alive));
            if (companions.Count == 0) return null;

            double weight = companions.Count(c => !c.Fading);
            foreach (Companion c in companions) if (c.Fading) weight += c.Template.FadingTargetWeight;
            double companionsWeight = 0;
            foreach (Companion c in companions) companionsWeight += TargetWeight(c, delivery);
            if (_state.Downed || _combat.Concealed) return CompanionAt(companions, _rng.Next() * companionsWeight, delivery);

            double share = Math.Max(_data.Formation.PlayerTargetShareFloor, _data.Formation.PlayerTargetShareWeight / (weight + 1));
            if (share >= 1) return null;
            double playerWeight = weight * share / (1 - share) * PositionFactor(_combat.PlayerPosition, delivery);
            double roll = _rng.Next() * (playerWeight + companionsWeight);
            return roll < playerWeight ? null : CompanionAt(companions, roll - playerWeight, delivery);
        }

        private Companion CompanionAt(List<Companion> companions, double at, string delivery)
        {
            double sum = 0;
            foreach (Companion c in companions)
            {
                sum += TargetWeight(c, delivery);
                if (at < sum) return AnyFamiliar(c);
            }
            return AnyFamiliar(companions[companions.Count - 1]);
        }

        private double TargetWeight(Companion c, string delivery) => (c.Fading ? c.Template.FadingTargetWeight : 1) * PositionFactor(c.Position, delivery);

        private double PositionFactor(string? position, string delivery)
        {
            TargetPositionFactors factors = _data.Formation.TargetPositionFactors[delivery];
            return position == null || position[0] == 'F' ? factors.Front : _combat.IsCovered(position) ? factors.BackCovered : factors.BackUncovered;
        }

        private void AttackCompanion(Enemy enemy, EnemyAbility? ability, Companion companion, List<string> lines)
        {
            string name = Text.WithThe(enemy.Template.Name, capitalize: true);
            bool covered = _combat.IsCovered(enemy);
            if (!RollToHit(enemy.Accuracy + (ability?.AccBonus ?? 0) + (covered ? _data.Formation.CoverAccuracyBonus : 0), (companion.Kind != null ? JsMath.Round(companion.SummonAgility) : companion.Agility) + companion.Buffs.Of(BuffKind.Agility)))
            {
                lines.Add($"{name} lunges at {companion.Name} and misses.");
                CompanionRiposte(companion, enemy, lines);
                return;
            }
            if (!companion.GuardianSpiritUsed && companion.Equipment.HasEffect("guardian_spirit"))
            {
                companion.GuardianSpiritUsed = true;
                lines.Add("Guardian Spirit turns the first blow aside completely.");
                return;
            }

            string damageType = DamageTypeOf(enemy, ability);
            double defense = Resistance(damageType, CompanionDefense(companion) + companion.GuardedStrike + companion.Brace + companion.Formation, companion.Magic, magicIsDefense: companion.Kind != null);
            companion.GuardedStrike = 0;
            companion.Brace = 0;
            companion.Formation = 0;
            double power = ability != null ? AbilityPower(EnemyAtk(enemy), ability, companion) : BasicPower(EnemyAtk(enemy), 1);
            int damage = AtLeastOne(Mitigate(power, defense));
            bool melee = (ability?.Delivery ?? enemy.Template.Delivery) == "melee";
            if (covered && melee) damage = JsMath.Round(damage * (1 - _data.Formation.BackRowMeleePenalty));
            if (companion.Equipment.HasSetBonus("legion_shield_wall")) damage = JsMath.Round(damage * 0.9);
            double less = (melee && _combat.IsCovered(companion.Position) ? _data.Formation.CoverDamageReduction : 0) + companion.Buffs.Of(BuffKind.TakesLess) + TemperedBlood(companion.Buffs) + WardAgainst(companion.Buffs, damageType) + (IsMagical(damageType) ? 1 - (1 - companion.Buffs.Of(BuffKind.NullField)) : 0)
                + (companion.Kind == SummonKind.Construct ? ByRank("reinforced_carvings", 1 - (1 - 0.1), 1 - (1 - 0.2)) : companion.Kind == SummonKind.Skeleton ? ByRank("sigil_bone", 1 - (1 - 0.15), 1 - (1 - 0.25)) : 0);
            damage = JsMath.Round(damage * (1 - Math.Min(less, _data.DamageBonusCaps.IncomingMitigation)));

            var saved = new List<string>();
            damage = StepIn(companion, damage, saved);
            damage = TakeTheBlow(companion, damage, saved);
            if (_state.Health <= 0) PlayerFalls(saved);
            if (companion.Kit != null) damage = SoftenForKit(companion, damage, saved);
            int barrier = companion.TempHealth;
            damage = AbsorbFor(companion, damage, saved);
            if (companion.Warded && barrier > 0 && companion.TempHealth == 0) companion.Warded = !LashBack(enemy, saved);
            companion.Health = Math.Max(0, companion.Health - damage);
            if (Rank("alphas_resolve") > 0 && (double)companion.Health / companion.MaxHealth < 0.3) _combat.Buffs.Give(BuffKind.Defense, 0.15, 2);
            if (damage > 0 && companion.Equipment.HasSetBonus("carapace_adaptation")) companion.CarapaceStacks = Math.Min(9, companion.CarapaceStacks + 3);
            lines.Add($"{name} {(ability != null ? $"uses {ability.Name} on" : "strikes")} {companion.Name} for {damage} damage.");
            lines.AddRange(saved);
            if (ability?.Inflict != null && Inflicts(ability.Inflict, enemy, out string id, out StatusEffect effect))
                AddStatus(companion.Statuses, id, effect, name, $" on {companion.Name}", lines);
            if (companion.Kit != null) Retaliate(companion, enemy, lines);
            CompanionHurt(companion, damageType, lines);
            if (companion.Alive) CompanionHoldsTheLine(companion, lines);
        }

        // Three shields, all with this one effect.
        private int StepIn(Companion companion, int damage, List<string> lines)
        {
            if (_state.Downed || _combat.StepInCooldown > 0 || _combat.StepIns >= 2) return damage;
            if (!Has("sang_sec_ie005_gatekeepers_stand") && !Has("sang_sec_ie010_protective_intercession") && !Has("sang_cu_ie010_officers_intercession")) return damage;
            _combat.StepInCooldown = 5;
            _combat.StepIns += 1;
            lines.Add($"You step in to take the edge off the blow aimed at {companion.Name}.");
            return JsMath.Round(damage * 0.9);
        }

        /// <summary>
        /// Statuses take effect at the start of a round. One that makes the
        /// companion fall doesn't stop the others from hurting them further.
        /// </summary>
        private void TickCompanionStatuses(Companion companion, List<string> lines)
        {
            List<ActiveStatus> statuses = companion.Statuses;
            foreach (ActiveStatus status in statuses.ToArray())
            {
                if (status.Effect.Dot != null && companion.Alive)
                {
                    int damage = JsMath.Round(companion.MaxHealth * status.Effect.Dot.PctMaxHp * status.Stacks);
                    CompanionVulnerability? weak = companion.Template.Kit?.Vulnerability;
                    if (weak != null && weak.Statuses.Contains(status.Id)) damage = JsMath.Round(damage * weak.Multiplier);
                    if (damage > 0)
                    {
                        var absorbed = new List<string>();
                        damage = AbsorbFor(companion, damage, absorbed);
                        companion.Health = Math.Max(0, companion.Health - damage);
                        lines.Add($"{status.Effect.Name} saps {companion.Name}'s health for {damage}.");
                        lines.AddRange(absorbed);
                        CompanionHurt(companion, status.Effect.DamageType!, lines);
                    }
                }
                if (--status.TurnsLeft <= 0) statuses.Remove(status);
            }
        }

        // ---- Falling ----

        private void CompanionHurt(Companion companion, string damageType, List<string> lines)
        {
            if (companion.Kind != null)
            {
                if (companion.Alive && companion.Health <= 0) DestroySummon(companion, lines);
                return;
            }
            if (companion.Fading)
            {
                if (companion.Resolve > 0)
                {
                    companion.Resolve -= 1;
                    Injury.Inflict(_data, _rng, companion.Injuries, damageType, companion.Name, lines);
                    lines.Add($"{companion.Name} is still fading ({companion.Resolve} Resolve left).");
                }
                else CompanionDies(companion, lines);
                return;
            }
            if (companion.Health > 0) return;
            companion.Fading = true;
            companion.FellTo = damageType;
            companion.Statuses = new List<ActiveStatus>();
            if (companion.Kit != null) companion.Kit.TauntTurns = 0;
            lines.Add(companion.Resolve > 0
                ? $"{companion.Name} falls and begins to fade (Resolve {companion.Resolve})."
                : $"{companion.Name} falls and begins to fade. The next hit will kill them.");
            EndIfNobodyStands(lines);
        }

        private void CompanionDies(Companion companion, List<string> lines)
        {
            companion.Alive = false;
            companion.Fading = false;
            // The JavaScript game makes an id for its record of deaths.
            _rng.Next();
            foreach (EquipSlot slot in _data.EquipSlots)
            {
                foreach (string item in companion.Equipment.In(slot.Id).ToArray())
                {
                    companion.Equipment.Remove(slot.Id, item);
                    _state.Inventory.Add(item);
                }
            }
            lines.Add($"{companion.Name} falls.");
            if (EndIfNobodyStands(lines)) return;
            string first = companion.Name.Split(' ')[0];
            lines.Add($"You'll need to decide what becomes of them — 'send {first} home' to carry the body to the Sanctuary, or 'leave {first}' to let them go. Revival won't be easy, but it isn't impossible ('sanctuary' explains how).");
        }

        private bool EndIfNobodyStands(List<string> lines)
        {
            if (!_state.Downed || _state.Combat == null || _state.Party.Exists(c => c.Standing && c.Kind == null)) return false;
            _state.Downed = false;
            _state.EndCombat();
            lines.Add("Through the haze, you watch the last of them go down. There's no one left to carry you out of this, and nothing left in you to carry yourself.");
            return true;
        }
    }
}
