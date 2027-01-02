using System;
using System.Collections.Generic;
using System.Linq;

namespace Fragmenta.Engine
{
    /// <summary>
    /// One attack, in the same steps as js/engine/pipeline.js: choose the
    /// action, choose the target, roll to hit, calculate damage, apply it.
    /// The player attacks CombatState.Target. Companions are in the other two
    /// parts of this class.
    ///
    /// The JavaScript steps ask every item, set and ability-tree bonus whether
    /// it applies. Here the ported item effects are checked where they matter,
    /// and Equipment refuses the rest.
    /// </summary>
    internal sealed partial class Pipeline
    {
        private readonly GameData _data;
        private readonly GameState _state;
        private readonly CombatState _combat;
        private readonly Rng _rng;
        private readonly Action<Enemy, List<string>> _kill;

        /// <summary>`kill` is Game.Kill, for enemies that die in the middle of someone's turn.</summary>
        public Pipeline(GameData data, GameState state, CombatState combat, Rng rng, Action<Enemy, List<string>> kill)
        {
            _kill = kill;
            _data = data;
            _state = state;
            _combat = combat;
            _rng = rng;
        }

        // ---- The player attacks ----

        /// <summary>Returns whether it hit.</summary>
        public bool PlayerAttack(List<string> lines)
        {
            Enemy target = _combat.Target;
            string name = Text.WithThe(target.Template.Name);
            string? id = PickElement();
            if (!PlayerHits(target))
            {
                lines.Add($"Your attack goes wide — {name} isn't where you expected.");
                return false;
            }
            if (id != null)
            {
                BasicSpell(target, id, lines);
                return true;
            }
            var swing = new Swing { Delivery = _state.AttacksFromAfar ? "ranged" : "melee" };
            Strike(target, swing, damage => $"You strike {name} for {damage} damage.", lines);
            AfterBasicHit(swing, lines);
            return true;
        }

        private int OpeningReach(int damage)
        {
            bool first = !_combat.FirstHitLanded;
            _combat.FirstHitLanded = true;
            return first && Has("opening_reach") ? JsMath.Round(damage * (1 + ((HasSet("norrvael_silent_hunter") ? 1.3 : 1.15) - 1))) : damage;
        }

        // What gear adds to a weapon's hit.
        private void WeaponEffects(Enemy target, List<string> lines)
        {
            if (Has("deep_cut") && _rng.Next() < (HasSet("bonecaller_deepcut_35") ? 0.35 : 0.2))
            {
                target.Give(new EnemyStatus(_data.EnemyStatuses["bleed"], 3) { Damage = Math.Max(1, JsMath.Round(_state.Atk / 6.0)) });
                lines.Add($"{Text.WithThe(target.Template.Name, capitalize: true)} is left bleeding.");
            }
            if (Has("hamstring") && target.Status("hamstrung") == null)
            {
                target.Give(new EnemyStatus(_data.EnemyStatuses["hamstrung"], 3) { Fresh = true });
                lines.Add($"Your strike catches the tendon — {Text.WithThe(target.Template.Name)}'s attacks are weaker for a while.");
            }
        }

        /// <summary>Riposte: a free strike at half damage after the target misses.</summary>
        public void Riposte(Enemy enemy, List<string> lines)
        {
            _combat.StruckFromHiding = false;
            _combat.LastAttack = "riposte";
            if (!PlayerHits(enemy))
            {
                lines.Add("You seize the opening, but the riposte doesn't land.");
                return;
            }
            int full;
            if (_state.Element != null)
            {
                full = RollSpellDamage(enemy, null, new BonusesUsed(), isFree: true);
                AfterDamageRoll(enemy, full, null);
                _afterHit.Clear(); // Nothing is said about it.
                full += FromUnifiedTheory;
            }
            else
            {
                full = FreeStrike(enemy);
            }
            int damage = JsMath.Round(full * RipostePart * (Has("clash_of_steel") ? 1.5 : 1));
            if (HasSet("whitewatch_riposte_def")) _combat.RiposteStacks += 2;
            Hurt(enemy, damage, "physical");
            lines.Add($"You seize the opening — a free riposte for {damage} damage.");
        }

        private double RipostePart => HasSet("whitewatch_riposte_75") ? 0.75 : 0.5;

        // Before what each kind of free strike makes of it.
        private int FreeStrike(Enemy enemy)
        {
            int damage = AtLeastOne(Weakened(enemy, RollPlayerDamage(enemy, new Swing(), WeaponDamageType, out bool critical)) * (1 - CoverReduction(enemy)));
            AfterDamageRoll(enemy, damage, null);
            AfterHitFromTrees(enemy, damage, null, critical);
            _afterHit.Clear(); // Nothing is said about it.
            return damage + AddedToHit();
        }

        private bool PlayerHits(Enemy enemy) => _combat.RunsDown(enemy) || RollToHit(PlayerAccuracy + AimFromTrees + CoverAccuracy(_combat.PlayerPosition), enemy.Agility);

        private static void Hurt(Enemy enemy, int damage, string by)
        {
            enemy.Hp -= damage;
            enemy.LastHurtBy = by;
        }

        private string WeaponDamageType => _state.Equipment.Mainhand?.DamageType ?? "blunt";

        // With a weapon. An item can let someone who isn't a mage use an
        // elemental ability, which is this too, but with that damage type.
        private int RollWeapon(Enemy enemy, Swing swing)
        {
            double opening = OpeningAct();
            StrikeFromHiding(enemy);
            DecideCrit(enemy, swing);
            string damageType = _combat.NextAttack != null && _combat.NextAttackBurns ? "fire" : swing.DamageType ?? _combat.Buffs.Find(BuffKind.Infused)?.Element ?? WeaponDamageType;
            bool melee = swing.Delivery == "melee";
            int damage = AtLeastOne(RollPlayerDamage(enemy, swing, damageType, out bool critical) * (melee ? 1 - CoverReduction(_combat.Target) : 1));
            damage = (int)Weakened(enemy, damage);
            damage = JsMath.Round(damage * _data.DamageTagMultiplier(enemy.Template, damageType));
            if (_combat.NextAttack != null)
            {
                damage = AtLeastOne(damage * (1 + _combat.NextAttack.Value));
                _combat.NextAttack = null;
            }
            damage = FromTheDark(damage, opening);
            if (melee && !(Rank("long_reach") > 0 && _state.Equipment.Wields("polearm")) && _combat.IsCovered(_combat.PlayerPosition)) damage = AtLeastOne(damage * (1 - _data.Formation.BackRowMeleePenalty));
            AfterDamageRoll(enemy, damage, damageType);
            AfterHitFromTrees(enemy, damage, damageType, critical);
            return Finish(enemy, damage + AddedToHit(), swing);
        }

        private double RollPlayerDamage(Enemy enemy, Swing swing, string damageType, out bool critical)
        {
            CheckDamageType(_state.Equipment, enemy);

            double part = (swing.AttackRange == null ? swing.Attack : swing.AttackRange[0] + _rng.Next() * (swing.AttackRange[1] - swing.AttackRange[0])) + swing.AttackBonus;
            int attack = JsMath.Round(PlayerAtk * part);
            _combat.SiegeCharge = false;
            double defense = Math.Max(0, enemy.Defense - (Has("armor_crack") ? HasSet("siegecorps_armorcrack_4") ? 4 : 2 : 0)) * (1 - swing.IgnoresDefense) * (1 - Math.Min(1, IgnoredByRegalia + IgnoredByScout(enemy) + (swing.SpendsRage ? ByRank("bonebreaker", 0.15, 0.25) : 0)));
            double dealt = Mitigate(_rng.Int(Math.Max(1, attack - 2), attack + 2), EnemyResistance(enemy, damageType, defense));
            return dealt * DamageBonuses(enemy, swing.Used, attack, defense, damageType, out critical);
        }

        private int PlayerAtk =>
            Math.Max(1, JsMath.Round((_state.Atk + (_combat.AttackBuffTurns > 0 ? _combat.AttackBuff : 0) + _state.Scaled(BalanceStacks + _combat.AtkStacks + PairedSteel + (_combat.SiegeCharge ? 2 : 0))) * (1 + _combat.Buffs.Of(BuffKind.Attack))));

        private enum BonusKind
        {
            Conditional,
            Stacking,
            Burst,
        }

        /// <summary>How much of each kind of damage bonus has been given already: together they can't pass the cap.</summary>
        private sealed class BonusesUsed
        {
            private readonly double[] _used = new double[3];

            public void Add(BonusKind kind, double amount) => _used[(int)kind] += amount;

            /// <summary>What is left of this much under the cap.</summary>
            public double Take(BonusKind kind, double amount, DamageBonusCaps caps)
            {
                double cap = kind == BonusKind.Conditional ? caps.Conditional : kind == BonusKind.Stacking ? caps.Stacking : caps.Burst;
                double taken = Math.Min(amount, Math.Max(0, cap - _used[(int)kind]));
                Add(kind, taken);
                return taken;
            }
        }

        // The kind of roll that DamageBonuses was last used for, for AfterDamageRoll.
        private bool _wasSpell, _wasCritical;

        // `attack` is null for a spell.
        private double DamageBonuses(Enemy enemy, BonusesUsed used, int? attack, double defense, string? damageType, out bool critical)
        {
            bool isSpell = attack == null;
            // Bonuses of one kind add up, and the kinds multiply each other.
            // Written as 1.2 - 1 because 0.2 rounds differently.
            // The kinds are multiplied in the order they first come up, which
            // matters for exact rounding.
            var kinds = new List<BonusKind>();
            var sums = new double[3];
            void Add(BonusKind kind, double amount)
            {
                if (!kinds.Contains(kind)) kinds.Add(kind);
                sums[(int)kind] += amount;
            }
            const BonusKind conditional = BonusKind.Conditional, stacking = BonusKind.Stacking, burst = BonusKind.Burst;
            Enemy faced = _combat.Target;
            if (Has("crushing_impact") && defense > attack) Add(conditional, (HasSet("ashforged_crushing_140") ? 1.4 : HasSet("thraekor_forgeborn") || HasSet("vanguard_crushing_135") || HasSet("commanding_presence") ? 1.35 : 1.2) - 1);
            if (Has("executioner")) Add(conditional, faced.Hp <= faced.Stats.Hp * ExecutionerThreshold ? 0.2 : 0);
            if (HasSet("bleed_exploitation")) Add(conditional, enemy.Status("bleed") != null ? 1.2 - 1 : 0);
            // Added even when it is nothing, because the kinds have an order.
            Add(stacking, Math.Floor(Math.Max(0, 1 - (double)_state.Health / _state.MaxHealth) * 10) * ByRank("the_blooding", 0.02, 0.03, 0.04));
            if (Rank("punishing_block") > 0)
            {
                Add(stacking, _combat.Blocks * ByRank("punishing_block", 0.1, 0.15, 0.2));
                _combat.Blocks = 0;
            }
            Add(stacking, isSpell ? ByRank("channeling", 0.05, 0.1, 0.15) : 0);
            if (isSpell && Rank("untamed") > 0) Add(stacking, StrainNow() * ByRank("untamed", 0.04, 0.06, 0.08));
            if (_combat.LastAttack == "basic_attack") Add(stacking, ByRank("scrapper", 0.1, 0.2));
            if (isSpell && _combat.SwitchedFor == _combat.Round) Add(stacking, ByRank("patchwork_casting", 0.1, 0.15, 0.2));
            Add(conditional, _combat.SworeNotToFlee ? 0.15 : 0);
            if (Rank("attuned_reagents") > 0 && Array.IndexOf(Reactive, damageType) >= 0) Add(conditional, 0.05);
            if (LastUsed(Vials)) Add(conditional, ByRank("strong_brew", 0.05, 0.1, 0.15));
            if (LastUsed(Bombs)) Add(stacking, _combat.Volatility * ByRank("volatility", 0.02, 0.03, 0.04));
            Add(conditional, Duress);
            if (_combat.LastAttack == "gethak_unbound") Add(burst, _combat.UnboundBonus);
            if (Rank("ash_and_ember") > 0) Add(conditional, damageType == "fire" ? ByRank("ash_and_ember", 0.1, 0.15, 0.2) : 0);
            if (Rank("scent_of_blood") > 0) Add(conditional, faced.Hp < faced.Stats.Hp * 0.5 ? 0.15 : 0);
            if (isSpell && _state.Health > _state.MaxHealth * 0.5) Add(conditional, ByRank("kabal_composure", 0.04, 0.07, 0.1));
            if (Rank("first_move") > 1 && _combat.Round == 1) Add(conditional, 0.1);
            if (_state.AttacksFromAfar) Add(conditional, ByRank("bow_training", 0.05, 0.1, 0.15));
            if (Rank("elemental_reaction") > 0 && ReactsTo(faced, damageType) != null) Add(conditional, ByRank("elemental_reaction", 0.2, 0.3));
            if (_state.Element != null) AddMageBonuses(enemy, isSpell, damageType, amount => Add(conditional, amount));
            if (_combat.Aimed) Add(stacking, 0.1);
            _combat.Aimed = false;
            Add(stacking, _combat.Draw * ByRank("patient_draw", 0.1, 0.12, 0.15));
            _combat.Draw = 0;
            if (_combat.Buffs.Find(BuffKind.Infused) is Buff infused)
            {
                Add(conditional, Resonance(_combat.Buffs, damageType));
                Add(conditional, infused.Amount);
            }
            Add(conditional, Math.Min(3, faced.Statuses.Count) * ByRank("compound_toxicity", 0.05, 0.08, 0.1));
            if (isSpell && _combat.TempHealth > 0) Add(conditional, 0.1 * Rank("unbroken_focus"));
            if (_combat.LastAttack == "unmaking" && Recovering(enemy).Any()) Add(conditional, 0.5);
            if (Has("hunters_instinct")) Add(conditional, _combat.Round == 1 ? 1.3 - 1 : 0);
            if (_state.Equipment.IsTwoHanded) Add(conditional, 0.05 * Rank("two_handed_training"));
            if (enemy.Status("stagger") != null) Add(conditional, ByRank("weight_of_iron", 0.1, 0.15, 0.2));
            if (Rank("pressing_advance") > 0) Add(stacking, _combat.Advance * ByRank("pressing_advance", 0.03, 0.04, 0.05));
            if (_combat.LastAttack == "press_the_gap" && enemy.HitsByCompanions > 0) Add(conditional, ByRank("press_the_gap", 0.3, 0.5));
            if (Rank("kill_zone") > 0 && IsHeld(faced)) Add(conditional, ByRank("kill_zone", 0.15, 0.25));
            if (Rank("pack_instinct") > 0 && _state.Party.Exists(c => c.Alive)) Add(conditional, 0.1 + _combat.PackBonus);
            if (_combat.FrenzyStrikes && Rank("unbowed") > 0) Add(conditional, 0.25);
            if (Has("momentum")) Add(stacking, 1 + _combat.MomentumStacks * 0.1 - 1);
            if (Has("execution_protocol")) Add(burst, faced.Hp <= faced.Stats.Hp * 0.2 ? 1 : 0);
            if (Has("temporal_echo")) Add(burst, _combat.Round > 0 && _combat.Round % 5 == 0 ? 1 : 0);
            if (Has("arcane_overflow") && isSpell) Add(burst, 1.5 - 1);
            if (HasSet("threads_of_consequence")) Add(burst, _combat.ThreadsPulled ? 1.4 - 1 : 0);
            if (Has("worthy_challenge")) Add(stacking, 1 + _combat.WorthyChallenge * 0.05 - 1);
            if (HasSet("blessing_of_valor")) Add(conditional, _combat.Round == 1 ? 1.3 - 1 : 0);
            if (Has("momentum_unbound")) Add(stacking, 1 + _combat.MomentumUnbound * 0.05 - 1);
            if (Has("tempered_steel")) Add(stacking, 1 + _combat.TemperedSteel * 0.02 - 1);
            if (Has("master_craftsman") && attack != null) Add(conditional, attack - enemy.Def >= _state.Scaled(10) ? 1.2 - 1 : 0);
            if (HasSet("avatar_of_time")) Add(burst, _combat.Is(DivineAvatar.Time) ? 1.25 - 1 : 0);
            if (Has("stones_patience")) Add(conditional, _combat.EnemyActedFirst ? 1.3 - 1 : 0);
            double multiplier = 1;
            critical = RollCrit(enemy, isSpell);
            if (critical) multiplier *= _combat.Is(DivineAvatar.Fate) ? 2 : 1.5;
            multiplier *= Luck();
            (_wasSpell, _wasCritical) = (isSpell, critical);
            foreach (BonusKind kind in kinds) multiplier *= 1 + used.Take(kind, sums[(int)kind], _data.DamageBonusCaps);
            return multiplier;
        }

        private double ExecutionerThreshold =>
            HasSet("vanguard_executioner_40") || HasSet("contracthunter_executioner_40") || HasSet("drakehunter_executioner_40") || HasSet("avatar_of_war") ? 0.4 : 0.3;

        // `damageType` is null for a free strike. Healing isn't mentioned, only what doesn't fit.
        private void AfterDamageRoll(Enemy enemy, int damage, string? damageType)
        {
            _combat.MomentumStacks = Math.Min(5, _combat.MomentumStacks + 1);
            GrowFromHit(_wasSpell, _wasCritical);
            if (_combat.Is(DivineAvatar.War)) _state.Heal(JsMath.Round(damage * 0.1), _afterHit);
            if (_combat.ChosenTurns > 0) _state.Heal(JsMath.Round(damage * 0.25), _afterHit);
            if (Has("soul_leech") && _state.Health < _state.MaxHealth) _state.Heal(JsMath.Round(damage * 0.1), _afterHit);
            AfterApothecaryHit(enemy, damage, damageType);
            if (_combat.Is(DivineAvatar.Passing)) _state.Heal(JsMath.Round(damage * 0.3), _afterHit);
        }

        // ---- The enemy attacks ----

        /// <summary>Returns the damage done to the player, which is 0 for a miss, or null if a companion was attacked.</summary>
        public int? EnemyAttack(Enemy enemy, List<string> lines, int extraDefense = 0)
        {
            string name = Text.WithThe(enemy.Template.Name, capitalize: true);
            EnemyStatus? stunned = enemy.Status("stunned");
            if (stunned != null)
            {
                if (--stunned.Stacks <= 0) enemy.Statuses.Remove(stunned);
                lines.Add($"{name} is still reeling and doesn't attack.");
                return 0;
            }
            if (enemy.Status("asleep") is EnemyStatus asleep)
            {
                enemy.Statuses.Remove(asleep);
                enemy.CaughtAsleep = true;
                lines.Add($"{name} is fast asleep and doesn't attack.");
                return 0;
            }
            EnemyAbility? ability = ChooseAbility(enemy);
            if (ability?.SelfDebuff != null) enemy.SelfDebuffs.Add(new SelfDebuff { Def = ability.SelfDebuff.Def, Turns = ability.SelfDebuff.Turns });

            if (ability != null) _combat.LastEnemyAbility = (ability.DmgMult * BonusAgainst(ability, _combat.PlayerStatuses), ability.DamageType ?? "physical");

            if (ability != null && _combat.Counterspell)
            {
                Unravel(enemy, ability, lines);
                return null;
            }

            string delivery = ability?.Delivery ?? enemy.Template.Delivery;
            Companion? companion = PickTarget(enemy, delivery);
            if (companion != null)
            {
                AttackCompanion(enemy, ability, companion, lines);
                return null;
            }
            CountAttack(enemy);

            if (ability != null && ability.ChargeOrPounce && Rank("set_the_spear") > 0 && SetTheSpear(enemy, lines)) return 0;
            bool covered = _combat.IsCovered(enemy);
            int accuracyBonus = (ability?.AccBonus ?? 0) - HarderToHit(delivery) - HiddenFrom - _combat.Slipped + (covered ? _data.Formation.CoverAccuracyBonus : 0);
            _combat.Slipped = 0;
            if (!RollToHit(enemy.Accuracy + accuracyBonus, PlayerAgility, -ChanceToDodge)) return Missed($"{name} attacks, but you're not where it expected you to be.");
            if (TimelesslyGuarded()) return Missed("Timeless Guard — for a moment, time itself refuses to let the blow land.");
            if (Has("guardian_spirit") && !_combat.FirstBlowBlocked)
            {
                _combat.FirstBlowBlocked = true;
                return Missed("Guardian Spirit turns the first blow aside completely.");
            }
            if (OnceWith(Has("guided_footsteps"), "guided_footsteps") && _rng.Next() < 0.75) return Missed("Guided Footsteps — you're already a step from where it lands.");
            if (Has("never_where_expected") && _rng.Next() < 0.15) return Missed("Never Where Expected — it swings, and finds nothing there.");
            if (HasSet("blessing_of_freedom") && _rng.Next() < 0.15) return Missed("Blessing of Freedom carries you clear of the blow.", evaded: true);
            if (Rank("momentary_absence") > 0 && _rng.Next() < ByRank("momentary_absence", 0.2, 0.35)) return Missed("You blink a half-step out of the attack's way entirely.");
            if (_combat.Is(DivineAvatar.Freedom) && _rng.Next() < 0.5) return Missed("Avatar of Freedom carries you beyond its reach entirely.", evaded: true);
            if (_combat.EvasionTurns > 0 && _rng.Next() < 0.5)
            {
                if (Has("evasive_guard")) _combat.EvasiveGuard = Math.Min(3, _combat.EvasiveGuard + 1);
                return Missed($"You slip past {Text.WithThe(enemy.Template.Name)}'s counter entirely.", evaded: true);
            }

            string damageType = DamageTypeOf(enemy, ability);
            int damage = AtLeastOne(Mitigate(ability != null ? AbilityPower(EnemyAtk(enemy), ability, null) : BasicPower(EnemyAtk(enemy), 2), PlayerResistance(damageType, extraDefense)));
            damage = JsMath.Round(damage * ElementTagMultiplier(damageType));
            damage = SoftenFirstHit(damage, out double softened);
            // Rounded twice, as in the JavaScript game.
            if (covered && delivery == "melee") damage = AtLeastOne(damage * (1 - _data.Formation.BackRowMeleePenalty));
            int plating = _combat.TempHealth;
            var absorbed = new List<string>();
            damage = HitPlayer(damage, delivery, damageType, softened, absorbed);
            if (_combat.Warded && plating > 0 && _combat.TempHealth == 0) _combat.Warded = !LashBack(enemy, absorbed);
            PlatingAnswers(enemy, plating, delivery, absorbed);
            lines.Add(damage == 0 ? "You take no damage from its counter." : ability != null ? $"{name} uses {ability.Name} on you for {damage} damage." : $"{name} hits back for {damage} damage.");
            lines.AddRange(absorbed);
            if (ability?.Inflict != null) TryInflict(ability.Inflict, enemy, lines);
            if (_state.Health <= 0) PlayerFalls(lines);
            return damage;

            int Missed(string line, bool evaded = false)
            {
                lines.Add(line);
                if (evaded) Evaded(lines);
                if (Rank("echo_of_elsewhere") > 0) EchoStrikes(enemy, lines);
                return 0;
            }
        }

        /// <summary>
        /// The enemy's attack after a failed escape. Against the player it never
        /// misses, and it is never an ability.
        /// </summary>
        public void EnemyFreeHit(Enemy enemy, List<string> lines)
        {
            string delivery = enemy.Template.Delivery;
            Companion? companion = PickTarget(enemy, delivery);
            if (companion != null)
            {
                lines.Add("You fail to get clear —");
                AttackCompanion(enemy, null, companion, lines);
                return;
            }
            var absorbed = new List<string>();
            int damage = SoftenFirstHit(AtLeastOne(Mitigate(BasicPower(EnemyAtk(enemy), 1), PlayerDefense)), out double softened);
            damage = HitPlayer(damage, delivery, "blunt", softened, absorbed);
            lines.Add($"You fail to get clear. {Text.WithThe(enemy.Template.Name, capitalize: true)} catches you for {damage} damage as you turn.");
            lines.AddRange(absorbed);
            if (_state.Health <= 0) PlayerFalls(lines);
            else AnswerLowHealth(lines);
        }

        // Stonewarden: the first hit of a fight does a quarter less.
        // `less` counts towards the most that damage can be lowered.
        private int SoftenFirstHit(int damage, out double less)
        {
            less = !_combat.FirstHitTaken && HasSet("stonewarden_first_hit_75") ? 0.25 : 0;
            _combat.FirstHitTaken = true;
            return less > 0 ? JsMath.Round(damage * 0.75) : damage;
        }

        // Returns the damage that is left after everything that protects the
        // player, before Temporary Health.
        private int HitPlayer(int damage, string delivery, string damageType, double softened, List<string> lines)
        {
            damage = Soften(damage, delivery == "melee" && _combat.IsCovered(_combat.PlayerPosition) ? _data.Formation.CoverDamageReduction : 0, softened, damageType);
            damage = StopAtWall(damage);
            if (Rank("immovable") > 0) damage = Math.Min(damage, JsMath.Round(_state.MaxHealth * 0.25));
            _combat.TookDamage = true;
            if (damage > 0) _combat.LastHitType = damageType;
            lines.AddRange(LoseHealth(damage));
            GainRageFromHit(damage);
            if (damage > 0 && HasSet("carapace_adaptation")) _combat.CarapaceStacks = Math.Min(9, _combat.CarapaceStacks + 3);
            return damage;
        }

        /// <summary>
        /// What happens when the player is out of Health: a set or item can
        /// save them, once a fight. Otherwise they go down if a companion can
        /// fight on, and lose if not.
        /// </summary>
        public void PlayerFalls(List<string> lines)
        {
            // A shattered ward can have won the fight first. Then Game.FinishRound has the last word.
            if (_state.Combat == null) return;
            if (SavedFromDeath() is string saved)
            {
                lines.Add(saved);
                return;
            }
            if (_state.Health > 0 || _state.Downed) return;
            if (Injury.Load(_state.Injuries) + _combat.Downs.Count >= _data.Injuries.MaxLoad) lines.Add(Text.InjuriesKill);
            else if (_state.Party.Exists(c => c.Standing && c.Kind == null))
            {
                _state.Downed = true;
                _combat.Downs.Add(_combat.LastHitType ?? "physical");
                var fall = new List<string> { Text.PlayerDown };
                SummonsFallWithPlayer(fall);
                lines.Add(string.Join(" ", fall));
            }
            else lines.Add(Text.PlayerFalls);
        }

        // Once a fight. Null if nothing does.
        private string? SavedFromDeath()
        {
            if (_combat.SavedFromDeath) return null;
            string saved;
            if (HasSet("elderbark_survive_1hp")) saved = "The oldest wood remembers you yet — you survive this at 1 Health.";
            else if (Has("last_stand"))
            {
                _combat.LastStand = 5;
                saved = $"Last Stand — you refuse to fall. 1 Health, and +{_state.Scaled(5)} Attack for what's left of this fight.";
            }
            else if (Has("between_worlds")) saved = "Between Worlds — the Ferryman's veil catches you at the threshold. 1 Health, nothing more.";
            else if (_combat.Is(DivineAvatar.Fate)) saved = "Avatar of Fate — fate itself refuses to let you fall. 1 Health.";
            else if (Rank("martyrs_resolve") > 0) saved = "Martyr's Resolve — your faith refuses to let this be the end. 1 Health.";
            else
            {
                // JAVASCRIPT BUG, copied: this heal is for whoever something else saved, but it also comes
                // without that, and then nothing says so (`checkDeathPrevention`).
                DevotionAnswers(new List<string>());
                return null;
            }
            _combat.SavedFromDeath = true;
            _state.Health = 1;
            var also = new List<string>();
            DevotionAnswers(also);
            return string.Join(" ", also.Prepend(saved));
        }

        // Once a fight.
        private void DevotionAnswers(List<string> lines)
        {
            if (!OnceWith(_combat.Is(DivineAvatar.Devotion), "devotion_answers")) return;
            Tend((int)Math.Ceiling(_state.MaxHealth * 0.2), lines, amount => $"Avatar of Devotion answers in turn — mended for {amount} health.");
        }

        // Legion: extra Defense for 2 rounds, the first time Health is under 30%.
        private void HoldTheLine(List<string> lines)
        {
            if (_combat.HoldTheLineUsed || !HasSet("hold_the_line") || !IsUnder(0.3)) return;
            _combat.HoldTheLineUsed = true;
            _combat.Strengthen(_state.LastsFor(2), defense: _state.Strengthened(_state.Scaled(6)));
            lines.Add($"Hold the Line — your training snaps into place as your Health falls; +{_state.Scaled(6)} Defense for 2 turns.");
        }

        private static double EnemyAtk(Enemy enemy) => Math.Max(1, enemy.Stats.Atk * (1 + enemy.StatusPart(d => d.AtkPct)) - enemy.Disrupted + enemy.StatusTotal(d => d.Atk));

        // An enemy always uses an ability when one is ready.
        private EnemyAbility? ChooseAbility(Enemy enemy)
        {
            List<string> ready = enemy.Template.Actives.FindAll(id => !enemy.Cooldowns.TryGetValue(id, out int left) || left <= 0);
            if (ready.Count == 0) return null;
            string chosen = ready[_rng.Index(ready.Count)];
            EnemyAbility ability = _data.Abilities[chosen];
            enemy.Cooldowns[chosen] = ability.Cooldown;
            enemy.UsedAbility = true;
            return ability;
        }

        private void TryInflict(Inflict inflict, Enemy enemy, List<string> lines)
        {
            if (!Inflicts(inflict, enemy, out string id, out StatusEffect effect) || _state.Combat == null) return;
            if (_state.ImmuneTo.Contains(id))
            {
                lines.Add($"You're immune to {effect.Name}.");
                return;
            }
            if (TurnsAside(effect, lines)) return;
            if (effect.Debuff?.Def < 0 && Has("unbreakable") && !_combat.UnbreakableUsed)
            {
                _combat.UnbreakableUsed = true;
                lines.Add($"Unbreakable ignores the Defense loss from {effect.Name} entirely.");
                return;
            }
            if (effect.Debuff?.Def < 0 && Has("corrosionproof")) effect = effect.WithDefensePenalty(Math.Min(0, effect.Debuff.Def + 2));
            AddStatus(_combat.PlayerStatuses, id, effect, Text.WithThe(enemy.Template.Name, capitalize: true), "", lines);
        }

        private bool Inflicts(Inflict inflict, Enemy enemy, out string id, out StatusEffect effect)
        {
            if (inflict.Custom != null)
            {
                // Named after the creature, so this prints "The Stoneback
                // Beetle inflicts Stoneback Beetle.", as in the JavaScript game.
                id = $"custom:{enemy.Template.Name}:def";
                effect = new StatusEffect { Name = enemy.Template.Name, Debuff = new Debuff { Def = inflict.Custom.Def }, Turns = inflict.Custom.Turns };
            }
            else
            {
                id = inflict.Status!;
                effect = _data.Statuses[id];
            }
            // Rolled even when the chance is certain, as in the JavaScript game.
            return _rng.Next() < inflict.Chance;
        }

        // JAVASCRIPT BUG, copied: two bonuses of the Regalia of the Final Veil do nothing, because the game
        // looks for them on a single item: Blessing of Acceptance (statuses end a turn sooner,
        // `applyPlayerStatus`) and Mercy of the Veil (low Health removes them, `checkMercyOfTheVeil`).
        // `onWhom` is empty for the player.
        private void AddStatus(List<ActiveStatus> statuses, string id, StatusEffect effect, string enemyName, string onWhom, List<string> lines)
        {
            ActiveStatus? status = statuses.Find(s => s.Id == id);
            if (status != null && !effect.Stackable && effect.EscalatesTo != null)
            {
                statuses.Remove(status);
                StatusEffect next = _data.Statuses[effect.EscalatesTo];
                SetStatus(statuses, effect.EscalatesTo, next, next.Turns, 1);
                lines.Add($"{enemyName} inflicts {next.Name}{onWhom} as {effect.Name} intensifies.");
                return;
            }
            SetStatus(statuses, id, effect, effect.Turns, effect.Stackable ? Math.Min(effect.MaxStacks, (status?.Stacks ?? 0) + 1) : 1);
            lines.Add($"{enemyName} inflicts {effect.Name}{onWhom}.");
        }

        // One they already have keeps its place in the order.
        private static void SetStatus(List<ActiveStatus> statuses, string id, StatusEffect effect, int turns, int stacks)
        {
            ActiveStatus? status = statuses.Find(s => s.Id == id);
            if (status == null)
            {
                status = new ActiveStatus(id, effect);
                statuses.Add(status);
            }
            status.TurnsLeft = turns;
            status.Stacks = stacks;
        }

        // ---- Shared arithmetic ----

        private bool Has(string effect) => _state.Equipment.HasEffect(effect);

        private bool HasSet(string bonus) => _state.Equipment.HasSetBonus(bonus);

        // Perfect Balance: more Attack and Defense while the two are close.
        private int BalanceStacks => Has("perfect_balance") && Math.Abs(_state.Atk - _state.Def) <= 2 * _data.Player.StatScale ? 2 : 0;

        private double PlayerDefense
        {
            get
            {
                int defense = _state.WithDefenseTraining(_state.Def + (_combat.DefenseBuffTurns > 0 ? _combat.DefenseBuff : 0) + _state.Scaled(BalanceStacks + _combat.DefStacks));
                int lost = StatusTotal(d => d.Def);
                return lost < 0 && Has("bedrock") ? Math.Max(defense + lost, JsMath.Round(defense * 0.75)) : defense + lost;
            }
        }

        private double PlayerResistance(string damageType, int extraDefense) => Resistance(damageType, PlayerDefense + extraDefense, _state.Magic);

        // Magic does most of the work against anything that isn't physical.
        private double Resistance(string damageType, double defense, int magic, bool magicIsDefense = false) =>
            _data.DamageFamilies[damageType] == "physical" || magicIsDefense ? defense : (2 * magic + defense) / 3;

        private static string DamageTypeOf(Enemy enemy, EnemyAbility? ability) =>
            ability == null || ability.DamageType == "inherit" ? enemy.Template.AttackType : ability.DamageType;

        private void CheckDamageType(Equipment worn, Enemy enemy)
        {
            string damageType = worn.Mainhand?.DamageType ?? "blunt";
            if (_data.DamageFamilies[damageType] != "physical" || enemy.Template.DmgTags.ContainsKey(damageType))
                throw new NotSupportedException($"{damageType} damage against {enemy.Template.Name} is not ported yet.");
        }

        private double CoverReduction(Enemy enemy) => _combat.IsCovered(enemy) ? _data.Formation.CoverDamageReduction : 0;

        private int CoverAccuracy(string? position) => _combat.IsCovered(position) ? _data.Formation.CoverAccuracyBonus : 0;

        public double PlayerAccuracy => Math.Max(0, _state.Accuracy + StatusTotal(d => d.Acc));

        private double ChanceToDodge => Math.Min(0.75, (_state.Equipment.ArmorWeight == "light" ? ByRank("sidestep", 0.05, 0.08, 0.12) : 0) + (_combat.PlayerPosition[0] == 'B' ? ByRank("untouchable_footing", 0.1) : 0) + _combat.Buffs.Of(BuffKind.Dodge));

        private double PlayerAgility => Math.Max(0, _state.Agility + AgilityFromTrees + _combat.Buffs.Of(BuffKind.Agility));

        public double PlayerSpeed => Math.Max(0, _state.Speed + SpeedFromTrees + StatusTotal(d => d.Spd) + _combat.Buffs.Of(BuffKind.Speed));

        public static double CompanionSpeed(Companion companion) => Math.Max(0, companion.Speed + StatusTotal(companion.Statuses, d => d.Spd));

        private int StatusTotal(Func<Debuff, int> stat) => StatusTotal(_combat.PlayerStatuses, stat);

        private static int StatusTotal(List<ActiveStatus> statuses, Func<Debuff, int> stat)
        {
            int total = 0;
            foreach (ActiveStatus status in statuses)
            {
                if (status.Effect.Debuff != null) total += stat(status.Effect.Debuff) * status.Stacks;
            }
            return total;
        }

        private bool RollToHit(double accuracy, double agility, double extraChance = 0) =>
            _rng.Next() < JsMath.Clamp(0.5 + (accuracy - agility) * 0.03 + extraChance, 0.10, 0.90);

        private double BasicPower(double atk, int spread) => _rng.Between(Math.Max(1, atk - 1), atk + spread);

        private double AbilityPower(double atk, EnemyAbility ability, Companion? companion)
        {
            double multiplier = ability.DmgMult * BonusAgainst(ability, companion?.Statuses ?? _combat.PlayerStatuses);
            return atk * multiplier * (0.9 + _rng.Next() * 0.2);
        }

        private static double BonusAgainst(EnemyAbility ability, List<ActiveStatus> statuses) =>
            ability.BonusVsStatus is BonusVsStatus bonus && statuses.Exists(s => s.Id == bonus.Status) ? bonus.Mult : 1;

        private static double Mitigate(double power, double defense) => power > 0 ? power * power / (power + Math.Max(0, defense)) : 0;

        private static int AtLeastOne(double damage) => Math.Max(1, JsMath.Round(damage));
    }
}
