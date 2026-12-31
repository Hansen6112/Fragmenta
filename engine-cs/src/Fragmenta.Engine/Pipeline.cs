using System;
using System.Collections.Generic;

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
            if (!PlayerHits(target, target.Stats.Agi))
            {
                lines.Add($"Your attack goes wide — {name} isn't where you expected.");
                return false;
            }
            if (_state.Element != null)
            {
                Element element = _data.Elements[_state.Element];
                int spell = RollSpellDamage(target, element.DamageType, new BonusesUsed());
                AfterDamageRoll(spell);
                Hurt(target, spell, _state.Element);
                lines.Add($"{Text.About(element.Verb, target)} for {spell} damage.");
                return true;
            }
            bool ranged = _state.AttacksFromAfar;
            int damage = AtLeastOne(RollPlayerDamage(target, WeaponDamageType, new BonusesUsed()) * (ranged ? 1 : 1 - CoverReduction(target)));
            if (!ranged && _combat.IsCovered(_combat.PlayerPosition)) damage = AtLeastOne(damage * (1 - _data.Formation.BackRowMeleePenalty));
            AfterDamageRoll(damage);
            if (!_combat.FirstHitLanded && Has("opening_reach")) damage = JsMath.Round(damage * (1 + ((HasSet("norrvael_silent_hunter") ? 1.3 : 1.15) - 1)));
            _combat.FirstHitLanded = true;

            Hurt(target, damage, "physical");
            lines.Add($"You strike {name} for {damage} damage.");
            if (target.Hp > 0 && Has("deep_cut") && _rng.Next() < (HasSet("bonecaller_deepcut_35") ? 0.35 : 0.2))
            {
                target.Give(new EnemyStatus(_data.EnemyStatuses["bleed"], 3) { Damage = Math.Max(1, JsMath.Round(_state.Atk / 6.0)) });
                lines.Add($"{Text.WithThe(target.Template.Name, capitalize: true)} is left bleeding.");
            }
            if (target.Hp > 0 && Has("hamstring") && target.Status("hamstrung") == null)
            {
                target.Give(new EnemyStatus(_data.EnemyStatuses["hamstrung"], 3) { Fresh = true });
                lines.Add($"Your strike catches the tendon — {name}'s attacks are weaker for a while.");
            }
            return true;
        }

        /// <summary>Riposte: a free strike at half damage after the target misses.</summary>
        public void Riposte(Enemy enemy, List<string> lines)
        {
            if (!PlayerHits(enemy, enemy.Agility))
            {
                lines.Add("You seize the opening, but the riposte doesn't land.");
                return;
            }
            int full = _state.Element != null
                ? RollSpellDamage(enemy, _data.Elements[_state.Element].DamageType, new BonusesUsed())
                : AtLeastOne(RollPlayerDamage(enemy, WeaponDamageType, new BonusesUsed()) * (1 - CoverReduction(enemy)));
            AfterDamageRoll(full);
            int damage = JsMath.Round(full * (HasSet("whitewatch_riposte_75") ? 0.75 : 0.5));
            if (HasSet("whitewatch_riposte_def")) _combat.RiposteStacks += 2;
            Hurt(enemy, damage, "physical");
            lines.Add($"You seize the opening — a free riposte for {damage} damage.");
        }

        // JAVASCRIPT BUG, copied: the player's attacks and abilities don't see
        // the Agility an enemy loses to Chilled and Frozen, because playerAttack
        // and useElementAbility pass on a copy of the enemy without its statuses.
        // Ripostes and companions do.
        private bool PlayerHits(Enemy enemy, int agility) => RollToHit(PlayerAccuracy + CoverAccuracy(_combat.PlayerPosition), agility);

        private static void Hurt(Enemy enemy, int damage, string by)
        {
            enemy.Hp -= damage;
            enemy.LastHurtBy = by;
        }

        private string WeaponDamageType => _state.Equipment.Mainhand?.DamageType ?? "blunt";

        // With a weapon. An item can let someone who isn't a mage use an
        // elemental ability, which is this too, but with that damage type.
        private double RollPlayerDamage(Enemy enemy, string damageType, BonusesUsed used)
        {
            CheckDamageType(_state.Equipment, enemy);

            int attack = Math.Max(1, _state.Atk + _state.Scaled(BalanceStacks + _combat.AtkStacks + (_combat.SiegeCharge ? 2 : 0)));
            _combat.SiegeCharge = false;
            double defense = Math.Max(0, enemy.Defense - (Has("armor_crack") ? HasSet("siegecorps_armorcrack_4") ? 4 : 2 : 0));
            double dealt = Mitigate(_rng.Int(Math.Max(1, attack - 2), attack + 2), EnemyResistance(enemy, damageType, defense));
            return dealt * DamageBonuses(used, defense > attack, isSpell: false);
        }

        /// <summary>How much of each kind of damage bonus has been given already: together they can't pass the cap.</summary>
        private sealed class BonusesUsed
        {
            public double Conditional, Burst;
        }

        private double DamageBonuses(BonusesUsed used, bool defenseIsHigher, bool isSpell)
        {
            // Bonuses of one kind add up, and the kinds multiply each other.
            // Written as 1.2 - 1 because 0.2 rounds differently.
            double conditional = 0;
            if (Has("crushing_impact") && !isSpell && defenseIsHigher) conditional += (HasSet("ashforged_crushing_140") ? 1.4 : HasSet("thraekor_forgeborn") || HasSet("vanguard_crushing_135") ? 1.35 : 1.2) - 1;
            if (Has("executioner") && _combat.Target.Hp <= _combat.Target.Stats.Hp * ExecutionerThreshold) conditional += 0.2;
            if (HasSet("bleed_exploitation") && _combat.Target.Status("bleed") != null) conditional += 1.2 - 1;
            if (Has("hunters_instinct") && _combat.Round == 1) conditional += 1.3 - 1;
            double stacking = _combat.Aimed ? 0.1 : 0;
            _combat.Aimed = false;
            if (Has("momentum")) stacking += 1 + _combat.MomentumStacks * 0.1 - 1;
            double burst = 0;
            if (Has("execution_protocol") && _combat.Target.Hp <= _combat.Target.Stats.Hp * 0.2) burst += 1;
            if (Has("temporal_echo") && _combat.Round > 0 && _combat.Round % 5 == 0) burst += 1;
            if (Has("arcane_overflow") && isSpell) burst += 1.5 - 1;
            // JAVASCRIPT BUG, copied: this bonus is meant for combinations of
            // elements, but the entry in js/data/modifiers.js applies to every
            // attack, and as 1 + 1.4.
            double multiplier = HasSet("prekabal_generic_synergy_140") ? 1 + 1.4 : 1;
            multiplier *= 1 + Math.Min(conditional, Math.Max(0, _data.DamageBonusCaps.Conditional - used.Conditional));
            multiplier *= 1 + Math.Min(stacking, _data.DamageBonusCaps.Stacking);
            multiplier *= 1 + Math.Min(burst, Math.Max(0, _data.DamageBonusCaps.Burst - used.Burst));
            return multiplier;
        }

        private double ExecutionerThreshold =>
            HasSet("vanguard_executioner_40") || HasSet("contracthunter_executioner_40") || HasSet("drakehunter_executioner_40") ? 0.4 : 0.3;

        private void AfterDamageRoll(int damage)
        {
            _combat.MomentumStacks = Math.Min(5, _combat.MomentumStacks + 1);
            if (Has("soul_leech")) _state.Heal(JsMath.Round(damage * 0.1));
        }

        // ---- The enemy attacks ----

        /// <summary>Returns the damage done to the player, which is 0 for a miss, or null if a companion was attacked.</summary>
        public int? EnemyAttack(Enemy enemy, List<string> lines, int extraDefense = 0)
        {
            string name = Text.WithThe(enemy.Template.Name, capitalize: true);
            EnemyAbility? ability = ChooseAbility(enemy);
            if (ability?.SelfDebuff != null) enemy.SelfDebuffs.Add(new SelfDebuff { Def = ability.SelfDebuff.Def, Turns = ability.SelfDebuff.Turns });

            string delivery = ability?.Delivery ?? enemy.Template.Delivery;
            Companion? companion = PickTarget(delivery);
            if (companion != null)
            {
                AttackCompanion(enemy, ability, companion, lines);
                return null;
            }

            bool covered = _combat.IsCovered(enemy);
            int accuracyBonus = (ability?.AccBonus ?? 0) + (covered ? _data.Formation.CoverAccuracyBonus : 0);
            if (!RollToHit(enemy.Accuracy + accuracyBonus, _state.Agility + _combat.AgilityBuff))
            {
                lines.Add($"{name} attacks, but you're not where it expected you to be.");
                return 0;
            }
            if (Has("guardian_spirit") && !_combat.FirstBlowBlocked)
            {
                _combat.FirstBlowBlocked = true;
                lines.Add("Guardian Spirit turns the first blow aside completely.");
                return 0;
            }

            string damageType = DamageTypeOf(enemy, ability);
            int damage = AtLeastOne(Mitigate(ability != null ? AbilityPower(EnemyAtk(enemy), ability) : BasicPower(EnemyAtk(enemy), 2), PlayerResistance(damageType, extraDefense)));
            damage = SoftenFirstHit(damage);
            // Rounded twice, as in the JavaScript game.
            if (covered && delivery == "melee") damage = AtLeastOne(damage * (1 - _data.Formation.BackRowMeleePenalty));
            damage = HitPlayer(damage, delivery, damageType);
            lines.Add(ability != null ? $"{name} uses {ability.Name} on you for {damage} damage." : $"{name} hits back for {damage} damage.");
            if (ability?.Inflict != null) TryInflict(ability.Inflict, enemy, lines);
            if (_state.Health <= 0) PlayerFalls(lines);
            return damage;
        }

        /// <summary>
        /// The enemy's attack after a failed escape. Against the player it never
        /// misses, and it is never an ability.
        /// </summary>
        public void EnemyFreeHit(Enemy enemy, List<string> lines)
        {
            string delivery = enemy.Template.Delivery;
            Companion? companion = PickTarget(delivery);
            if (companion != null)
            {
                lines.Add("You fail to get clear —");
                AttackCompanion(enemy, null, companion, lines);
                return;
            }
            int damage = HitPlayer(SoftenFirstHit(AtLeastOne(Mitigate(BasicPower(EnemyAtk(enemy), 1), PlayerDefense))), delivery, "blunt");
            lines.Add($"You fail to get clear. {Text.WithThe(enemy.Template.Name, capitalize: true)} catches you for {damage} damage as you turn.");
            if (_state.Health <= 0) PlayerFalls(lines);
            else HoldTheLine(lines);
        }

        // Stonewarden: the first hit of a fight does a quarter less.
        private int SoftenFirstHit(int damage)
        {
            if (_combat.FirstHitTaken) return damage;
            _combat.FirstHitTaken = true;
            return HasSet("stonewarden_first_hit_75") ? JsMath.Round(damage * 0.75) : damage;
        }

        // Returns the damage that is left after Shield Wall and cover.
        private int HitPlayer(int damage, string delivery, string damageType)
        {
            if (HasSet("legion_shield_wall")) damage = JsMath.Round(damage * 0.9);
            if (delivery == "melee" && _combat.IsCovered(_combat.PlayerPosition)) damage = JsMath.Round(damage * (1 - _data.Formation.CoverDamageReduction));
            if (damage > 0) _combat.LastHitType = damageType;
            _state.Health -= damage;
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
            if (!_combat.SavedFromDeath && HasSet("elderbark_survive_1hp"))
            {
                _combat.SavedFromDeath = true;
                _state.Health = 1;
                lines.Add("The oldest wood remembers you yet — you survive this at 1 Health.");
                return;
            }
            if (!_combat.SavedFromDeath && Has("last_stand"))
            {
                _combat.SavedFromDeath = true;
                _state.Health = 1;
                _combat.LastStand = 5;
                lines.Add($"Last Stand — you refuse to fall. 1 Health, and +{_state.Scaled(5)} Attack for what's left of this fight.");
                return;
            }
            if (_state.Downed) return;
            if (Injury.Load(_state.Injuries) + _combat.Downs.Count >= _data.Injuries.MaxLoad) lines.Add(Text.InjuriesKill);
            else if (_state.Party.Exists(c => c.Standing))
            {
                _state.Downed = true;
                _combat.Downs.Add(_combat.LastHitType ?? "blunt");
                lines.Add(Text.PlayerDown);
            }
            else lines.Add(Text.PlayerFalls);
        }

        /// <summary>Legion: extra Defense for 2 rounds, the first time Health is under 30%.</summary>
        public void HoldTheLine(List<string> lines)
        {
            if (_combat.HoldTheLineUsed || !HasSet("hold_the_line") || _state.Health <= 0 || _state.Health >= _state.MaxHealth * 0.3) return;
            _combat.HoldTheLineUsed = true;
            _combat.DefenseBuffTurns = Math.Max(_combat.DefenseBuffTurns, 2);
            _combat.DefenseBuff = Math.Max(_combat.DefenseBuff, _state.Scaled(6));
            lines.Add($"Hold the Line — your training snaps into place as your Health falls; +{_state.Scaled(6)} Defense for 2 turns.");
        }

        private static int EnemyAtk(Enemy enemy) => Math.Max(1, enemy.Stats.Atk - enemy.Disrupted + enemy.StatusTotal(d => d.Atk));

        // An enemy always uses an ability when one is ready.
        private EnemyAbility? ChooseAbility(Enemy enemy)
        {
            List<string> ready = enemy.Template.Actives.FindAll(id => !enemy.Cooldowns.TryGetValue(id, out int left) || left <= 0);
            if (ready.Count == 0) return null;
            string chosen = ready[_rng.Index(ready.Count)];
            EnemyAbility ability = _data.Abilities[chosen];
            enemy.Cooldowns[chosen] = ability.Cooldown;
            return ability;
        }

        private void TryInflict(Inflict inflict, Enemy enemy, List<string> lines)
        {
            if (!Inflicts(inflict, enemy, out string id, out StatusEffect effect)) return;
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

        private double PlayerDefense =>
            _state.Def + (_combat.DefenseBuffTurns > 0 ? _combat.DefenseBuff : 0) + _state.Scaled(BalanceStacks + _combat.DefStacks) + StatusTotal(d => d.Def);

        private double PlayerResistance(string damageType, int extraDefense) => Resistance(damageType, PlayerDefense + extraDefense, _state.Magic);

        // Magic does most of the work against anything that isn't physical.
        private double Resistance(string damageType, double defense, int magic) =>
            _data.DamageFamilies[damageType] == "physical" ? defense : (2 * magic + defense) / 3;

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

        public double PlayerSpeed => Math.Max(0, _state.Speed + StatusTotal(d => d.Spd));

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

        private double BasicPower(int atk, int spread) => _rng.Int(Math.Max(1, atk - 1), atk + spread);

        private double AbilityPower(int atk, EnemyAbility ability)
        {
            // JAVASCRIPT BUG, copied: an attack on a companion checks the player's
            // statuses for this bonus, not the companion's own.
            BonusVsStatus? bonus = ability.BonusVsStatus;
            double multiplier = ability.DmgMult * (bonus != null && _combat.PlayerStatuses.Exists(s => s.Id == bonus.Status) ? bonus.Mult : 1);
            return atk * multiplier * (0.9 + _rng.Next() * 0.2);
        }

        private static double Mitigate(double power, double defense) => power > 0 ? power * power / (power + Math.Max(0, defense)) : 0;

        private static int AtLeastOne(double damage) => Math.Max(1, JsMath.Round(damage));
    }
}
