using System;
using System.Collections.Generic;
using System.Linq;

namespace Fragmenta.Engine
{
    // What the ability trees do in a fight (js/data/abilitytrees.js,
    // js/engine/resolver.js). Numbers by rank that belong to an ability come
    // from the data; those of passive abilities are written here.
    internal sealed partial class Pipeline
    {
        /// <summary>One swing of the player's weapon.</summary>
        private sealed class Swing
        {
            /// <summary>The part of the player's Attack it uses.</summary>
            public double Attack = 1;
            /// <summary>Instead, the part of their Magic.</summary>
            public double? Magic;
            /// <summary>Meant to use their Magic, and not just because a Bruise's attacks are all spells.</summary>
            public bool IsSpell;
            /// <summary>The same as a random number between two.</summary>
            public double[]? AttackRange;
            /// <summary>Null for the weapon's own.</summary>
            public string? DamageType;
            /// <summary>Added to that for every hit: Worldbreaker's Rage.</summary>
            public double AttackBonus;
            public double IgnoresDefense;
            // For a spell: see TreeAttack.
            public double MagicPerMissingTenth, DoublesBelowHealth, AttackToo;
            public bool SpendsRage;
            public double CritMultiplier;
            public double ExecutesBelow;
            /// <summary>A basic attack's. "melee" is weaker against and from behind cover.</summary>
            public string? Delivery;
            /// <summary>The same for an ability. Only a Bruise's are, and Spatial reaches behind cover.</summary>
            public bool Melee, ReachesBehindCover;
            /// <summary>It hits someone else than the enemy the attack is aimed at, or is another bolt.</summary>
            public bool IsExtra;
            /// <summary>What the ability does to someone it hits.</summary>
            public Action<Enemy, int, List<string>>? OnHit;
            public BonusesUsed Used = new BonusesUsed();

            public Swing With(double attack, string? damageType = null)
            {
                var copy = (Swing)MemberwiseClone();
                if (Magic == null) copy.Attack = attack;
                else copy.Magic = attack;
                copy.DamageType = damageType ?? DamageType;
                copy.Used = new BonusesUsed();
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
            _combat.Rage -= attack.RageCost;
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
        public bool AbilityAttack(TreeAttack attack, int rank, string? element, List<string> lines, out bool killed)
        {
            int deaths = _deaths;
            bool hit = AbilityHits(attack, rank, element, lines);
            killed = _deaths > deaths;
            return hit;
        }

        private int _deaths;

        // `element` is the one chosen for it, if it has a choice.
        private bool AbilityHits(TreeAttack attack, int rank, string? element, List<string> lines)
        {
            var swing = new Swing
            {
                Attack = attack.Damage == null ? 1 : At(attack.Damage, rank),
                AttackBonus = attack.DamagePerRage == null ? 0 : _rageSpent * At(attack.DamagePerRage, rank),
                AttackRange = attack.DamageRange, DamageType = element ?? attack.DamageType, Magic = attack.Magic == null ? (double?)null : At(attack.Magic, rank), IsSpell = attack.Magic != null,
                IgnoresDefense = attack.IgnoresDefense == null ? 0 : At(attack.IgnoresDefense, rank),
                SpendsRage = attack.SpendsRage, CritMultiplier = attack.CritMultiplier,
                ExecutesBelow = attack.ExecutesBelow == null ? 0 : At(attack.ExecutesBelow, rank), OnHit = OnHit(attack, rank, element),
            };
            // JAVASCRIPT BUG, copied: everything a Bruise does is a spell, so an attack that is meant to use
            // their Attack uses their Magic, and the part it is meant to use is ignored (`isSpell` in
            // `rollPlayerDamageCoreForPipeline`).
            if (_state.Element != null) swing.Magic = (swing.Magic ?? 1) + _moreMagic;
            if (attack.Turned != null) swing.DamageType = _turnedType;
            else if (attack.Magic != null && element == null && attack.DamageType == null) swing.DamageType = DamageTypeOf(ActiveElement!);
            if (attack.MagicPerMissingTenth != null) swing.MagicPerMissingTenth = At(attack.MagicPerMissingTenth, rank);
            if (attack.AttackToo != null) swing.AttackToo = At(attack.AttackToo, rank);
            swing.DoublesBelowHealth = attack.DoublesBelowHealth;
            swing.Melee = attack.Melee;
            swing.ReachesBehindCover = attack.ElementHits != null && ActiveElement == "transportation";
            if (attack.Twin) return TwinSpells(attack, swing, lines);
            if (attack.Spread != null) return RandomSwings(attack, swing, At(attack.Spread, rank), lines);

            Enemy target = _combat.Target;
            double powder = attack.PackedPowder ? ByRank("packed_powder", 0.1, 0.15, 0.2) : 0;
            List<Enemy> others = (attack.HitsOthers || powder > 0) && (attack.OthersBelowHealth == null || (double)_state.Health / _state.MaxHealth < attack.OthersBelowHealth)
                ? _combat.Living.Where(e => e != target && (!attack.OthersInFront || e.Position[0] == 'F') && (!attack.OthersInRow || e.Position[0] == target.Position[0]) && (!attack.OthersBehind || e.Position == "B" + target.Position[1])).ToList() : new List<Enemy>();
            int bolts = attack.BoltRange == null ? attack.Bolts : _rng.Int(attack.BoltRange[0], attack.BoltRange[1]);
            if (bolts > 0) others = Enumerable.Range(1, bolts - 1).Select(_ => _combat.Living.ElementAt(_rng.Index(_combat.Living.Count()))).ToList();
            int hits = attack.Hits != null ? At(attack.Hits, rank) : attack.RagePerHit > 0 ? _rageSpent / attack.RagePerHit : 1;
            if (!attack.NeverMisses && !PlayerHits(target))
            {
                lines.Add(Text.About(attack.MissLine, target));
                return false;
            }
            Strike(target, swing, damage => SpellLine(attack.HitLine, target), lines);
            foreach (Enemy other in others)
            {
                if (_state.Combat == null) return true;
                if (other.Hp <= 0) continue;
                Swing extra = swing.With(powder > 0 ? swing.Magic!.Value * powder : At(attack.Others!, rank));
                extra.IsExtra = true;
                Strike(other, extra, damage => ForceCatches(other, damage), lines);
            }
            for (int i = 1; i < hits && _state.Combat != null; i++)
            {
                // After a kill, the next enemy.
                Enemy next = _combat.Target;
                Strike(next, swing.With(attack.Others == null ? swing.Attack : At(attack.Others, rank)), damage => ForceCatches(next, damage), lines);
            }
            if (others.Count > 0 || hits > 1) return true;
            for (int i = 0, deaths = _deaths; i < attack.FollowUps && _deaths == deaths; i++) FollowUp(swing.With(At(attack.FollowUp!, rank)), lines);
            if (attack.FollowUps > 0) return true;
            if (_combat.OnslaughtTurns > 0) FollowUp(swing.With(ByRank("unending_onslaught", 0.5, 0.7)), lines);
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
                if (!PlayerHits(target))
                {
                    lines.Add(Text.About(attack.MissLine, target));
                    continue;
                }
                hit = true;
                Strike(target, swing.With(attack.SpreadDamage), damage => Text.About(attack.HitLine, target), lines);
            }
            return hit;
        }

        /// <summary>What comes with a basic attack: the off-hand weapon, or a second strike during Unending Onslaught.</summary>
        private void AfterBasicHit(Swing swing, List<string> lines)
        {
            if (_state.Combat == null) return;
            if (Rank("dual_wield_training") > 0 && _state.Equipment.HasOffhandWeapon)
                FollowUp(swing.With(ByRank("dual_wield_training", 0.15, 0.25, 0.35), _state.Equipment.Offhand!.DamageType), lines);
            else if (_combat.OnslaughtTurns > 0) FollowUp(swing.With(ByRank("unending_onslaught", 0.5, 0.7)), lines);
        }

        // At the next enemy when the first hit killed.
        private void FollowUp(Swing swing, List<string> lines)
        {
            if (_state.Combat == null) return;
            Enemy target = _combat.Target;
            Strike(target, swing, damage => $"A follow-up blow catches {Text.WithThe(target.Template.Name)} for {damage} damage.", lines);
        }

        private void Strike(Enemy target, Swing swing, Func<int, string> line, List<string> lines)
        {
            int damage = swing.Magic != null ? RollTreeSpell(target, swing) : RollWeapon(target, swing);
            if (swing.Delivery != null) damage = OpeningReach(damage);
            damage = WithBorrowedSeconds(damage, swing.Used);
            Hurt(target, damage, "physical");
            lines.Add(line(damage));
            TellAfterHit(lines);
            if (target.Hp > 0) InfusedStrike(null, target, damage, lines);
            if (target.Hp <= 0)
            {
                _deaths += 1;
                KillOne(target, lines);
                return;
            }
            if (swing.Magic == null) WeaponEffects(target, lines);
            swing.OnHit?.Invoke(target, damage, lines);
        }

        // Whoever the player is facing stays the target if they are still alive.
        private void KillOne(Enemy enemy, List<string> lines)
        {
            int facing = _combat.TargetIndex;
            _combat.TargetIndex = _combat.Enemies.IndexOf(enemy);
            _kill(enemy, lines);
            if (_combat.Enemies[facing].Alive) _combat.TargetIndex = facing;
        }

        private Action<Enemy, int, List<string>>? OnHit(TreeAttack attack, int rank, string? element)
        {
            bool spell = _state.Element != null;
            if (attack.Statuses == null && element == null && attack.Special == null && !spell) return null;
            return (enemy, damage, lines) =>
            {
                if (damage == 0) return;
                if (attack.Statuses == null && element == null && attack.Special == null)
                {
                    SpellHits(attack, enemy, damage, lines);
                    return;
                }
                _rng.Next(); // The chance is always 100%.
                if (attack.Statuses != null || element != null)
                {
                    string status = attack.Statuses != null ? At(attack.Statuses, rank) : attack.Elements![element!]!;
                    AfflictWithFestering(enemy, status, attack.StatusTurns == null ? (int?)null : At(attack.StatusTurns, rank), status == "bleed" || status == "venom" || status == "burning" ? AtLeastOne(damage * 0.2) : 0);
                    if (attack.AlsoStatus != null && rank >= attack.AlsoStatusRank) Afflict(enemy, attack.AlsoStatus, attack.AlsoStatusTurns == null ? (int?)null : At(attack.AlsoStatusTurns, rank));
                    lines.Add($"{Text.WithThe(enemy.Template.Name, capitalize: true)} reels under the blow -- {_data.EnemyStatuses[status].Name} takes hold.");
                }
                else if (attack.Special == "heavyMasteryOnHit") HeavyMastery(enemy, damage, attack.DamageType, lines);
                else if (attack.Special == "juggernautBullRush")
                {
                    if (enemy.Status("stagger") != null) Afflict(_combat.Target, "stunned", 1);
                }
                else if (attack.Special == "raiseTargetCooldownsOnHit") Suppress(enemy, lines);
                else if (attack.Special == "riftwalkerSeveringCut") Sever(enemy, lines);
                else if (attack.Special == "raiseTargetCooldownIfAny") Unmake(enemy, lines);
                else throw new NotSupportedException($"{attack.Name}: {attack.Special} is not ported yet.");
                if (spell) SpellHits(attack, enemy, damage, lines);
            };
        }

        private void HeavyMastery(Enemy enemy, int damage, string? damageType, List<string> lines)
        {
            if (Rank("heavy_mastery") == 0 || _rng.Next() >= ByRank("heavy_mastery", 0.15, 0.25, 0.35)) return;
            string? status = (damageType ?? WeaponDamageType) switch { "blunt" => "stagger", "slashing" => "bleed", "piercing" => "heavy_mastery_sunder", _ => null };
            if (status == null) return;
            Afflict(enemy, status, damage: status == "bleed" ? AtLeastOne(damage * 0.2) : 0);
            lines.Add($"A heavy blow leaves its mark -- {Text.WithThe(enemy.Template.Name, capitalize: true)} suffers {_data.EnemyStatuses[status].Name}.");
        }

        // One it already has lasts as long as the longer of the two.
        // Some turn into another one instead.
        private void Afflict(Enemy enemy, string id, int? turns = null, int damage = 0, int? stacks = null, int? maxStacks = null, string? source = null)
        {
            EnemyStatusEffect effect = _data.EnemyStatuses[id];
            EnemyStatus? had = enemy.Status(id);
            if (had != null && effect.EscalatesTo != null)
            {
                enemy.Statuses.Remove(had);
                effect = _data.EnemyStatuses[effect.EscalatesTo];
                had = null;
            }
            enemy.Give(new EnemyStatus(effect, Math.Max(turns ?? effect.Turns, had?.TurnsLeft ?? 0))
            {
                Damage = damage, Fresh = true, Stacks = Math.Min(maxStacks ?? effect.MaxStacks, stacks ?? (had?.Stacks ?? 0) + 1), Source = source,
            });
        }

        // Unending Onslaught: an off-hand weapon adds half its Attack again, or three quarters.
        private double PairedSteel => _state.Equipment.HasOffhandWeapon ? ByRank("unending_onslaught", 0.5, 0.75) * _state.Equipment.Offhand!.Bonuses.Where(b => b.Stat == "atk").Sum(b => b.Amount) : 0;

        private double CritChance(bool isSpell = false) => Math.Min(0.5, ((HasSet("blessing_of_guidance") && _combat.Round == 1 ? 0.25 : 0) + _combat.PartingShot + (_combat.Marked == _combat.Target ? 0.1 : 0)
            + (isSpell && HasSet("blessing_of_insight") ? 0.2 : 0) + (HasSet("blessing_of_fortune") ? _combat.Fortune * 0.05 : 0) + (_state.AttacksFromAfar ? ByRank("weak_point", 0.05, 0.1, 0.15) : 0) + ByRank("throw_caution", 0.15, 0.25) + _combat.CritBonus) * (_combat.Is(DivineAvatar.Chaos) ? 2 : 1) * _combat.CritMultiplier);

        // After every damage roll of the player's. `damageType` is null for a riposte.
        private void AfterHitFromTrees(Enemy enemy, int damage, string? damageType, bool critical)
        {
            if (damageType == "fire" && Rank("ash_and_ember") > 0 && _rng.Next() < 0.2)
            {
                Afflict(enemy, "burning", 2, AtLeastOne(damage * 0.2));
                _afterHit.Add($"{Text.WithThe(enemy.Template.Name, capitalize: true)} catches fire -- Burning takes hold.");
            }
            if (Rank("rising_rage") > 0) _combat.GainRage(Rank("rising_rage") == 1 ? 5 : 8);
            if (critical && Rank("bloodlust") > 0) _combat.GainRage(10);
            if (critical && Rank("relentless_tracking") > 0 && _combat.Marked == _combat.Target) Afflict(_combat.Target, Rank("relentless_tracking") == 1 ? "relentless_tracking_r1" : "relentless_tracking_r2");
            if (IsHeld(_combat.Target)) _combat.PackBonus += ByRank("press_the_advantage", 0.05, 0.08);
            if (_combat.Advance >= 5 && Rank("battle_rhythm") > 0) _state.Heal(JsMath.Round(_state.MaxHealth * ByRank("battle_rhythm", 0.02, 0.03, 0.04)), _afterHit);
        }

        private int MountainsWeight => JsMath.Round(_state.MaxHealth * (ByRank("mountains_weight", 0.03, 0.05) * (_combat.TitanTurns > 0 ? 2 : 1)));

        // ---- Everything else ----

        public void UseTactic(TreeNode node, TreeAbility ability, int rank, Companion? friend, List<string> lines)
        {
            Enemy target = _combat.Target;
            double self = ability.Self == null ? 0 : At(ability.Self, rank);
            int turns = (ability.TurnsByRank == null ? ability.Turns : At(ability.TurnsByRank, rank)) + (ability.BonusTurnsFrom != null && Rank(ability.BonusTurnsFrom) > 0 ? 1 : 0);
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
                    _combat.OnslaughtTurns = turns;
                    lines.Add($"{node.Name} surges through you -- for {turns} round(s), every attack strikes twice.");
                    break;
                case "red_tithe":
                    int cost = Math.Max(1, JsMath.Round(_state.Health * ability.HealthCost));
                    PayHealth(cost, lines);
                    if (_state.Combat == null || _state.Health <= 0) return;
                    _combat.NextAttack = self;
                    _combat.NextAttackBurns = true;
                    lines.Add($"{node.Name} draws on your own blood for {cost} Health -- your next attack strikes harder and burns.");
                    break;
                case "war_chant":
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
                    lines.Add($"The red mist takes you -- for {turns} round(s) your blows land harder, but so do theirs, and your mind may slip the leash.");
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
                    if (!UseScoutTactic(node, self, turns, lines) && !UseApothecaryTactic(node, ability, rank, self, turns, friend, lines)) throw new NotSupportedException($"{node.Name} is not ported yet.");
                    break;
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
                EaseFromSalve(null, buff, lines);
                if (buff.Kind == BuffKind.RiverLight) GainShield(JsMath.Round(_state.MaxHealth * buff.Amount));
                _combat.Buffs.Tick(buff);
            }
            _combat.TauntTurns = Math.Max(0, _combat.TauntTurns - 1);
            _combat.SingleTauntTurns = Math.Max(0, _combat.SingleTauntTurns - 1);
            if (_combat.SingleTauntTurns == 0) _combat.SingleTaunt = null;
            _combat.OnslaughtTurns = Math.Max(0, _combat.OnslaughtTurns - 1);
            _combat.HandTurns = Math.Max(0, _combat.HandTurns - 1);
            _combat.AvatarTurns = Math.Max(0, _combat.AvatarTurns - 1);
            if (_combat.ChosenTurns > 0 && --_combat.ChosenTurns == 0) PayHealth((int)Math.Ceiling(_state.MaxHealth * 0.2), lines);
            NextBruiseRound();
            NextScoutRound();
            if (_combat.FrenzyTurns > 0 && --_combat.FrenzyTurns == 0) _combat.Rage = 0;
            _combat.IronMountainTurns = Math.Max(0, _combat.IronMountainTurns - 1);
            if (Rank("iron_hide") > 0)
            {
                double gain = _state.MaxHealth * ByRank("iron_hide", 0.04, 0.06) * (_state.Equipment.ArmorWeight == "heavy" ? 1.5 : 1) * (_combat.BracedTurns > 0 ? 2 : 1) * (_combat.TitanTurns > 0 ? 2 : 1);
                _combat.TempHealth = Math.Min(JsMath.Round(_state.MaxHealth * 0.2), _combat.TempHealth + JsMath.Round(gain));
            }
            _combat.BracedTurns = Math.Max(0, _combat.BracedTurns - 1);
            if (_combat.TitanTurns > 0 && --_combat.TitanTurns == 0)
            {
                _state.AddMaxHealth(-_combat.TitanHealth);
                _combat.TitanHealth = 0;
            }
        }

        // ---- Being attacked ----

        /// <summary>Takes damage, from Temporary Health first. Returns the lines about it.</summary>
        public List<string> LoseHealth(int damage, bool overTime = false)
        {
            var lines = new List<string>();
            if (damage <= 0) return lines;
            // Endure the Storm: damage over time uses up only half as much.
            int absorbs = overTime && Rank("endure_the_storm") > 0 ? 2 : 1;
            int absorbed = Math.Min(_combat.TempHealth * absorbs, damage);
            if (absorbed > 0)
            {
                _combat.TempHealth -= Math.Min(_combat.TempHealth, JsMath.Round((double)absorbed / absorbs));
                lines.Add($"Your Temporary Health absorbs {absorbed} of it.");
            }
            _state.Health -= damage - absorbed;
            GrowFromDamage();
            if (Rank("bloodied_resolve") > 0 && !_combat.BloodiedResolveUsed && (double)_state.Health / _state.MaxHealth < 0.3)
            {
                _combat.BloodiedResolveUsed = true;
                _state.Heal(JsMath.Round(_state.MaxHealth * ByRank("bloodied_resolve", 0.03, 0.04, 0.05)), lines);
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
        private int Soften(int damage, double cover, double used, string? damageType = null)
        {
            if (HasSet("legion_shield_wall")) damage = JsMath.Round(damage * 0.9);
            damage = HoldUnbroken(damage);
            if (Rank("punishing_block") > 0 && damage > 0 && (_combat.TauntTurns > 0 || _combat.SingleTauntTurns > 0)) _combat.Blocks = Math.Min(3, _combat.Blocks + 1);
            double less = cover + PreparedFor();
            double pct = _combat.Buffs.Of(BuffKind.TakesLess);
            if (pct > 0) less += 1 - (1 - pct);
            less += 1 - (1 + _combat.Buffs.Of(BuffKind.TakesMore));
            less += TemperedBlood(_combat.Buffs);
            if (_combat.IronMountainTurns > 0) less += 1 - 0.8;
            if (_combat.Exhausted) less += 1 - (1 - ByRank("hard_lessons", 0.15, 0.3));
            if (damageType == "fire") less += 1 - (1 - ByRank("skrel", 0.15, 0.3));
            if (Rank("attunement_mastery") > 0 && damageType == DamageTypeOf(ActiveElement!)) less += 0.25;
            less += WardAgainst(_combat.Buffs, damageType);
            if (IsMagical(damageType)) less += 1 - (1 - _combat.Buffs.Of(BuffKind.NullField));
            less += ShieldedBy(damage);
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
        // companion.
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
