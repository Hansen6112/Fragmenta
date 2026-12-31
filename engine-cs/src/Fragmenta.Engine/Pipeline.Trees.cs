using System;
using System.Collections.Generic;
using System.Linq;

namespace Fragmenta.Engine
{
    // What the Warrior's ability trees do in a fight (js/data/abilitytrees.js,
    // js/engine/resolver.js). Numbers by rank that belong to an ability come
    // from the data; those of passive abilities are written here.
    internal sealed partial class Pipeline
    {
        /// <summary>One swing of the player's weapon.</summary>
        private sealed class Swing
        {
            /// <summary>The part of the player's Attack it uses.</summary>
            public double Attack = 1;
            /// <summary>The same as a random number between two.</summary>
            public double[]? AttackRange;
            /// <summary>Null for the weapon's own.</summary>
            public string? DamageType;
            /// <summary>Added to that for every hit: Worldbreaker's Rage.</summary>
            public double AttackBonus;
            public double IgnoresDefense;
            /// <summary>"melee" is weaker against and from behind cover. Abilities aren't: they have none.</summary>
            public string? Delivery;
            /// <summary>What the ability does to someone it hits.</summary>
            public Action<Enemy, List<string>>? OnHit;
            /// <summary>Shared by every hit of one action.</summary>
            public BonusesUsed Used = new BonusesUsed();

            public Swing With(double attack, string? damageType = null)
            {
                var copy = (Swing)MemberwiseClone();
                copy.Attack = attack;
                copy.DamageType = damageType ?? DamageType;
                return copy;
            }
        }

        private int Rank(string node) => _state.Rank(node);

        // The first number is for rank 1. 0 when it isn't learned.
        private double ByRank(string node, params double[] amounts) => Rank(node) == 0 ? 0 : amounts[Rank(node) - 1];

        private static T At<T>(List<T> byRank, int rank) => byRank[Math.Min(rank, byRank.Count) - 1];

        // ---- Attacks ----

        public void SpendRage(TreeAttack attack, int rank)
        {
            if (attack.RageCost > 0 && _combat.Rage >= attack.RageCost) _combat.Rage -= attack.RageCost;
            _rageSpent = 0;
            if ((attack.DamagePerRage != null || attack.RagePerHit > 0) && _combat.Rage >= attack.LeastRage)
            {
                _rageSpent = _combat.Rage;
                _combat.Rage = 0;
            }
            _combat.CritBonus = attack.CritChance;
            if (attack.StaggersAll > 0) foreach (Enemy enemy in _combat.Living) Afflict(enemy, "stagger", attack.StaggersAll);
        }

        private int _rageSpent;

        /// <summary>Returns whether any of it hit. `killed` is true when somebody died.</summary>
        public bool AbilityAttack(TreeAttack attack, int rank, List<string> lines, out bool killed)
        {
            int deaths = _deaths;
            bool hit = AbilityHits(attack, rank, lines);
            killed = _deaths > deaths;
            return hit;
        }

        private int _deaths;

        private bool AbilityHits(TreeAttack attack, int rank, List<string> lines)
        {
            var swing = new Swing
            {
                Attack = attack.Damage == null ? 1 : At(attack.Damage, rank),
                AttackBonus = attack.DamagePerRage == null ? 0 : _rageSpent * At(attack.DamagePerRage, rank),
                AttackRange = attack.DamageRange, DamageType = attack.DamageType,
                IgnoresDefense = attack.IgnoresDefense == null ? 0 : At(attack.IgnoresDefense, rank),
                OnHit = OnHit(attack, rank),
            };
            if (attack.Spread != null) return RandomSwings(attack, swing.With(attack.SpreadDamage), At(attack.Spread, rank), lines);

            Enemy target = _combat.Target;
            List<Enemy> others = attack.HitsOthers && (attack.OthersBelowHealth == null || (double)_state.Health / _state.MaxHealth < attack.OthersBelowHealth)
                ? _combat.Living.Where(e => e != target).ToList() : new List<Enemy>();
            int hits = attack.Hits != null ? At(attack.Hits, rank) : attack.RagePerHit > 0 ? _rageSpent / attack.RagePerHit : 1;
            if (!PlayerHits(target, target.Stats.Agi))
            {
                lines.Add(Text.About(attack.MissLine, target));
                return false;
            }
            Strike(target, null, swing, damage => Text.About(attack.HitLine, target), lines);
            foreach (Enemy other in others)
            {
                if (_state.Combat == null) return true;
                if (other.Hp > 0) Strike(other, other, swing.With(At(attack.Others!, rank)), damage => ForceCatches(other, damage), lines);
            }
            // JAVASCRIPT BUG, copied: the extra hits of Butcher's Gamble do full
            // damage. They use the amount for other enemies, which it doesn't have.
            for (int i = 1; i < hits && _state.Combat != null; i++) Strike(target, null, swing.With(1), damage => ForceCatches(target, damage), lines);
            if (others.Count > 0 || hits > 1) return true;
            if (attack.FollowUp != null) FollowUp(target, swing.With(At(attack.FollowUp, rank)), lines);
            else if (_combat.OnslaughtTurns > 0) FollowUp(target, swing.With(ByRank("unending_onslaught", 0.5, 0.7)), lines);
            return true;
        }

        private static string ForceCatches(Enemy enemy, int damage) => $"The blow's force catches {Text.WithThe(enemy.Template.Name)} for {damage} damage.";

        // Storm of Steel. Each swing is at anyone, and sees the Agility they have lost.
        private bool RandomSwings(TreeAttack attack, Swing swing, int count, List<string> lines)
        {
            bool hit = false;
            for (int i = 0; i < count && _state.Combat != null; i++)
            {
                List<Enemy> living = _combat.Living.ToList();
                Enemy target = living[_rng.Index(living.Count)];
                if (!PlayerHits(target, target.Agility))
                {
                    lines.Add(Text.About(attack.MissLine, target));
                    continue;
                }
                hit = true;
                Strike(target, target, swing, damage => Text.About(attack.HitLine, target), lines);
            }
            return hit;
        }

        /// <summary>What comes with a basic attack: the off-hand weapon, or a second strike during Unending Onslaught.</summary>
        private void AfterBasicHit(Enemy target, Swing swing, List<string> lines)
        {
            if (_state.Combat == null) return;
            if (Rank("dual_wield_training") > 0 && _state.Equipment.HasOffhandWeapon)
                FollowUp(target, swing.With(ByRank("dual_wield_training", 0.15, 0.25, 0.35), _state.Equipment.Offhand!.DamageType), lines);
            else if (_combat.OnslaughtTurns > 0) FollowUp(target, swing.With(ByRank("unending_onslaught", 0.5, 0.7)), lines);
        }

        private void FollowUp(Enemy target, Swing swing, List<string> lines)
        {
            if (_state.Combat == null || _combat.Target.Hp <= 0) return;
            Strike(target, null, swing, damage => $"A follow-up blow catches {Text.WithThe(target.Template.Name)} for {damage} damage.", lines);
        }

        // JAVASCRIPT BUG, copied: whoever the player faces is hurt when
        // `struck` is null. After a kill that is the next enemy, but the blow
        // still has the name and Defense of `target`, who is dead. If it
        // kills, `target` dies and pays out again, and the next enemy stays in
        // the fight until the next round starts.
        private void Strike(Enemy target, Enemy? struck, Swing swing, Func<int, string> line, List<string> lines)
        {
            int damage = RollWeapon(target, swing);
            if (swing.Delivery != null) damage = OpeningReach(damage);
            struck ??= _combat.Target;
            Hurt(struck, damage, "physical");
            lines.Add(line(damage));
            if (struck.Hp <= 0)
            {
                _deaths += 1;
                KillOne(target, lines);
                return;
            }
            WeaponEffects(target, lines);
            swing.OnHit?.Invoke(target, lines);
        }

        // Whoever the player is facing stays the target if they are still alive.
        private void KillOne(Enemy enemy, List<string> lines)
        {
            int facing = _combat.TargetIndex;
            _combat.TargetIndex = _combat.Enemies.IndexOf(enemy);
            _kill(enemy, lines);
            if (_combat.Enemies[facing].Alive) _combat.TargetIndex = facing;
        }

        private Action<Enemy, List<string>>? OnHit(TreeAttack attack, int rank)
        {
            if (attack.Statuses == null && attack.Special == null) return null;
            return (enemy, lines) =>
            {
                _rng.Next(); // The chance is always 100%.
                if (attack.Statuses != null)
                {
                    string status = At(attack.Statuses, rank);
                    Afflict(enemy, status, At(attack.StatusTurns!, rank));
                    lines.Add($"{Text.WithThe(enemy.Template.Name, capitalize: true)} reels under the blow -- {_data.EnemyStatuses[status].Name} takes hold.");
                }
                else if (attack.Special == "heavyMasteryOnHit") HeavyMastery(enemy, attack.DamageType, lines);
                else if (attack.Special == "juggernautBullRush")
                {
                    if (enemy.Status("stagger") != null) Afflict(_combat.Target, "stunned", 1);
                }
                else throw new NotSupportedException($"{attack.Name}: {attack.Special} is not ported yet.");
            };
        }

        private void HeavyMastery(Enemy enemy, string? damageType, List<string> lines)
        {
            if (Rank("heavy_mastery") == 0 || _rng.Next() >= ByRank("heavy_mastery", 0.15, 0.25, 0.35)) return;
            // JAVASCRIPT BUG, copied: this Bleed has no damage.
            string? status = (damageType ?? WeaponDamageType) switch { "blunt" => "stagger", "slashing" => "bleed", "piercing" => "heavy_mastery_sunder", _ => null };
            if (status == null) return;
            Afflict(enemy, status);
            lines.Add($"A heavy blow leaves its mark -- {Text.WithThe(enemy.Template.Name, capitalize: true)} suffers {_data.EnemyStatuses[status].Name}.");
        }

        // One it already has lasts as long as the longer of the two.
        private void Afflict(Enemy enemy, string id, int? turns = null)
        {
            EnemyStatusEffect effect = _data.EnemyStatuses[id];
            EnemyStatus? had = enemy.Status(id);
            enemy.Give(new EnemyStatus(effect, Math.Max(turns ?? effect.Turns, had?.TurnsLeft ?? 0)) { Fresh = true, Stacks = Math.Min(effect.MaxStacks, (had?.Stacks ?? 0) + 1) });
        }

        private double CritChance() => Math.Min(0.5, ByRank("throw_caution", 0.15, 0.25) + _combat.CritBonus);

        // After every damage roll of the player's. `damageType` is null for a riposte.
        private void AfterHitFromTrees(Enemy enemy, int damage, string? damageType, bool critical)
        {
            // JAVASCRIPT BUG, copied: this Burn has no damage.
            if (damageType == "fire" && Rank("ash_and_ember") > 0 && _rng.Next() < 0.2) Afflict(enemy, "burning", 2);
            if (Rank("rising_rage") > 0) _combat.GainRage(Rank("rising_rage") == 1 ? 5 : 8);
            if (critical && Rank("bloodlust") > 0) _combat.GainRage(10);
            if (_combat.Advance >= 5 && Rank("battle_rhythm") > 0) _state.HealEvenIfDown(JsMath.Round(_state.MaxHealth * ByRank("battle_rhythm", 0.02, 0.03, 0.04)));
        }

        // JAVASCRIPT BUG, copied: Mountain's Weight only adds to ripostes.
        private int MountainsWeight => JsMath.Round(_state.MaxHealth * (ByRank("mountains_weight", 0.03, 0.05) * (_combat.TitanTurns > 0 ? 2 : 1)));

        // ---- Everything else ----

        public void UseTactic(TreeNode node, TreeAbility ability, int rank, List<string> lines)
        {
            Enemy target = _combat.Target;
            double self = ability.Self == null ? 0 : At(ability.Self, rank);
            int turns = ability.Turns + (ability.BonusTurnsFrom != null && Rank(ability.BonusTurnsFrom) > 0 ? 1 : 0);
            switch (node.Id)
            {
                case "challenge":
                    if (At(ability.TauntsAll!, rank))
                    {
                        _combat.TauntTurns = turns;
                        lines.Add($"Every enemy's attention locks onto you -- {node.Name} forces the whole pack to target you for {turns} round(s).");
                        break;
                    }
                    _combat.SingleTaunt = target;
                    _combat.SingleTauntTurns = turns;
                    lines.Add($"{Text.WithThe(target.Template.Name, capitalize: true)}'s attention locks onto you -- {node.Name} forces its attack onto you for {turns} round(s).");
                    break;
                case "hold_fast":
                    GiveParty(BuffKind.TakesLess, self, At(ability.Allies!, rank), turns, 0);
                    lines.Add($"{node.Name} braces the party -- you take {Percent(self)}% less damage, your allies {Percent(At(ability.Allies!, rank))}% less, for {turns} round(s).");
                    break;
                case "unending_onslaught":
                    // JAVASCRIPT BUG, copied: its passive bonus, more Attack from
                    // an off-hand weapon, is never added to anything.
                    _combat.OnslaughtTurns = turns;
                    lines.Add($"{node.Name} surges through you -- for {turns} round(s), every attack strikes twice.");
                    break;
                case "red_tithe":
                    int cost = Math.Max(1, JsMath.Round(_state.Health * ability.HealthCost));
                    PayHealth(cost, lines);
                    if (_state.Combat == null || _state.Health <= 0) return;
                    _combat.NextAttack = self;
                    lines.Add($"{node.Name} draws on your own blood for {cost} Health -- your next attack strikes harder and burns.");
                    break;
                case "war_chant":
                    // JAVASCRIPT BUG, copied: more Attack only counts once stats
                    // are worked out again, after a kill. For companions it never does.
                    GiveParty(BuffKind.Attack, self, At(ability.Allies!, rank), turns, ability.HealthCost);
                    lines.Add($"{node.Name} surges through the party -- everyone's Attack rises {Percent(self)}% for {turns} round(s), paid for in your own blood.");
                    break;
                case "oath_of_conviction":
                    _combat.SworeNotToFlee = true;
                    lines.Add($"{node.Name} -- you swear not to flee. There is no retreat now, only victory.");
                    break;
                case "kar_mhals_chosen":
                    _combat.ChosenTurns = turns;
                    _combat.Buffs.Give(BuffKind.Attack, self, turns);
                    lines.Add($"{node.Name} answers -- for {turns} round(s) you fight like a cornered beast, healing on every blow you land.");
                    break;
                case "frenzy":
                    _combat.FrenzyTurns = turns;
                    _combat.Buffs.Give(BuffKind.Attack, self, turns);
                    _combat.Buffs.Give(BuffKind.TakesMore, ability.TakesMore, turns);
                    // JAVASCRIPT BUG, copied: this isn't what Frenzy does. It has
                    // its own line, but in a place where nothing reads it.
                    lines.Add($"{node.Name} surges through you -- for {turns} round(s), every attack strikes twice.");
                    break;
                case "brace_for_impact":
                    _combat.BracedTurns = turns;
                    _combat.Buffs.Give(BuffKind.Defense, self, turns);
                    lines.Add("You brace for the next blow -- your Plating surges, your guard hardening.");
                    break;
                case "titans_stride":
                    int bonus = JsMath.Round(_state.MaxHealth * self);
                    _state.AddMaxHealth(bonus);
                    _combat.TitanHealth += bonus;
                    _combat.TitanTurns = turns;
                    lines.Add($"{node.Name} surges through you -- for {turns} round(s), you grow larger, your Health swelling, Plating and Mountain's Weight redoubled.");
                    break;
                default:
                    throw new NotSupportedException($"{node.Name} is not ported yet.");
            }
        }

        private static int Percent(double part) => JsMath.Round(part * 100);

        private void GiveParty(BuffKind kind, double self, double allies, int turns, double healthCost)
        {
            _combat.Buffs.Give(kind, self, turns, healthCost);
            foreach (Companion companion in _state.Party) if (companion.Alive) companion.Buffs.Give(kind, allies, turns);
        }

        /// <summary>Counts down what the trees gave, when a round starts.</summary>
        public void NextTreeRound(List<string> lines)
        {
            foreach (Buff buff in _combat.Buffs.All.ToArray())
            {
                if (buff.HealthCost > 0) PayHealth((int)Math.Ceiling(_state.MaxHealth * buff.HealthCost), lines);
                _combat.Buffs.Tick(buff);
            }
            _combat.TauntTurns = Math.Max(0, _combat.TauntTurns - 1);
            _combat.SingleTauntTurns = Math.Max(0, _combat.SingleTauntTurns - 1);
            if (_combat.SingleTauntTurns == 0) _combat.SingleTaunt = null;
            _combat.OnslaughtTurns = Math.Max(0, _combat.OnslaughtTurns - 1);
            if (_combat.ChosenTurns > 0 && --_combat.ChosenTurns == 0) PayHealth((int)Math.Ceiling(_state.MaxHealth * 0.2), lines);
            if (_combat.FrenzyTurns > 0 && --_combat.FrenzyTurns == 0) _combat.Rage = 0;
            _combat.BracedTurns = Math.Max(0, _combat.BracedTurns - 1);
            _combat.IronMountainTurns = Math.Max(0, _combat.IronMountainTurns - 1);
            if (Rank("iron_hide") > 0)
            {
                // JAVASCRIPT BUG, copied: Brace for Impact should double this, but
                // it lasts one round and has just run out (`beginTurn`).
                double gain = _state.MaxHealth * ByRank("iron_hide", 0.04, 0.06) * (_combat.BracedTurns > 0 ? 2 : 1) * (_combat.TitanTurns > 0 ? 2 : 1);
                _combat.TempHealth = Math.Min(JsMath.Round(_state.MaxHealth * 0.2), _combat.TempHealth + JsMath.Round(gain));
            }
            if (_combat.TitanTurns > 0 && --_combat.TitanTurns == 0)
            {
                // JAVASCRIPT BUG, copied: after a kill, this Health was already
                // lost when stats were worked out again. It is taken away twice.
                _state.AddMaxHealth(-_combat.TitanHealth);
                _combat.TitanHealth = 0;
            }
        }

        // ---- Being attacked ----

        /// <summary>Takes damage, from Temporary Health first. Returns the lines about it.</summary>
        public List<string> LoseHealth(int damage)
        {
            var lines = new List<string>();
            if (damage <= 0) return lines;
            int absorbed = Math.Min(_combat.TempHealth, damage);
            if (absorbed > 0)
            {
                _combat.TempHealth -= absorbed;
                lines.Add($"Your Temporary Health absorbs {absorbed} of it.");
            }
            _state.Health -= damage - absorbed;
            if (Rank("bloodied_resolve") > 0 && !_combat.BloodiedResolveUsed && (double)_state.Health / _state.MaxHealth < 0.3)
            {
                _combat.BloodiedResolveUsed = true;
                _state.HealEvenIfDown(JsMath.Round(_state.MaxHealth * ByRank("bloodied_resolve", 0.03, 0.04, 0.05)));
            }
            return lines;
        }

        private void PayHealth(int amount, List<string> lines)
        {
            lines.AddRange(LoseHealth(amount));
            if (_state.Health <= 0) PlayerFalls(lines);
        }

        // Everything that makes a hit on the player weaker or stronger. `cover`
        // is what cover takes off, and `used` what has been taken off already.
        private int Soften(int damage, double cover, double used)
        {
            if (HasSet("legion_shield_wall")) damage = JsMath.Round(damage * 0.9);
            if (Rank("punishing_block") > 0 && damage > 0 && (_combat.TauntTurns > 0 || _combat.SingleTauntTurns > 0)) _combat.Blocks = Math.Min(3, _combat.Blocks + 1);
            double less = cover;
            double pct = _combat.Buffs.Of(BuffKind.TakesLess);
            if (pct > 0) less += 1 - (1 - pct);
            less += 1 - (1 + _combat.Buffs.Of(BuffKind.TakesMore));
            if (_combat.IronMountainTurns > 0) less += 1 - 0.8;
            less = Math.Min(less, Math.Max(0, _data.DamageBonusCaps.IncomingMitigation - used));
            return JsMath.Round(damage * (1 - less));
        }

        // Plating hurts whoever strikes it, and can hold once it breaks.
        private void PlatingAnswers(Enemy attacker, int before, string delivery, List<string> lines)
        {
            int absorbed = before - _combat.TempHealth;
            if (absorbed > 0 && delivery == "melee" && Rank("spiked_plating") > 0)
            {
                int damage = Math.Max(1, JsMath.Round(absorbed * ByRank("spiked_plating", 0.1, 0.2)));
                Hurt(attacker, damage, "physical");
                lines.Add($"Your Plating bristles with spikes -- {Text.WithThe(attacker.Template.Name)} takes {damage} damage for the strike.");
                if (attacker.Hp <= 0)
                {
                    KillOne(attacker, lines);
                }
            }
            if (before <= 0 || _combat.TempHealth > 0 || _combat.IronMountainUses >= Rank("iron_mountain")) return;
            _combat.IronMountainUses += 1;
            _combat.IronMountainTurns = 2;
            _combat.TempHealth = JsMath.Round(_state.MaxHealth * 0.1);
            lines.Add("Your Plating shatters, but Iron Mountain holds -- the impact staggers you upright, damage reduction surging in its place.");
        }

        private void GainRageFromHit(int damage)
        {
            if (Rank("rising_rage") == 0 || damage <= 0) return;
            _combat.GainRage((int)Math.Floor((double)damage / _state.MaxHealth * 100 / 2 * (Rank("rising_rage") == 1 ? 1 : 1.5)));
        }

        // Interpose and The Last Wall: the player takes a blow meant for a
        // companion. JAVASCRIPT BUG, copied: nothing checks here whether that
        // takes the player's last Health.
        private int TakeTheBlow(Companion companion, int damage, List<string> lines)
        {
            if (damage <= 0 || _state.Health <= 0 || !_state.Equipment.HasShield) return damage;
            if (Rank("interpose") > 0 && !_combat.InterposeUsed && _rng.Next() < ByRank("interpose", 0.1, 0.2, 0.3))
            {
                _combat.InterposeUsed = true;
                // What the same blow would have done to the player.
                double defense = Math.Max(0, CompanionDefense(companion));
                double power = (damage + Math.Sqrt((double)damage * damage + 4 * damage * defense)) / 2;
                int taken = AtLeastOne(AtLeastOne(Mitigate(power, PlayerDefense)) * 0.5);
                lines.Add($"You interpose -- the blow meant for {companion.Name} lands on you instead.");
                lines.AddRange(LoseHealth(Soften(taken, 0, 0)));
                return 0;
            }
            if (_combat.LastWallUses >= Rank("the_last_wall") || companion.Health - damage > 0) return damage;
            _combat.LastWallUses += 1;
            lines.Add($"The Last Wall -- you take the blow meant to fell {companion.Name} instead.");
            lines.AddRange(LoseHealth(Soften(JsMath.Round(damage * 0.5), 0, 0)));
            _combat.TauntTurns = 1;
            lines.Add("Every enemy's fury turns on you.");
            return 0;
        }
    }
}
