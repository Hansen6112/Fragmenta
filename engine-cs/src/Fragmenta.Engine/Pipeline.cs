using System;
using System.Collections.Generic;

namespace Fragmenta.Engine
{
    /// <summary>
    /// One attack, in the same steps as js/engine/pipeline.js: choose the
    /// action, choose the target, roll to hit, calculate damage, apply it.
    /// The player attacks CombatState.Target and enemies attack the player, so
    /// choosing the target has no code here yet.
    ///
    /// The JavaScript steps ask every item, set and ability-tree bonus whether
    /// it applies. Here the ported item effects are checked where they matter,
    /// and Equipment refuses the rest.
    /// </summary>
    internal sealed class Pipeline
    {
        private readonly GameData _data;
        private readonly GameState _state;
        private readonly CombatState _combat;
        private readonly Rng _rng;

        public Pipeline(GameData data, GameState state, CombatState combat, Rng rng)
        {
            _data = data;
            _state = state;
            _combat = combat;
            _rng = rng;
        }

        // ---- The player attacks ----

        /// <summary>
        /// `aimedAt` is the target from when the round began. If it has bled to
        /// death since, the hit lands on the new target but uses the old one's
        /// name and stats, as in the JavaScript game. Returns whether it hit.
        /// </summary>
        public bool PlayerAttack(Enemy aimedAt, List<string> lines)
        {
            string name = Text.WithThe(aimedAt.Template.Name);
            if (!RollToHit(PlayerAccuracy, aimedAt.Stats.Agi))
            {
                lines.Add($"Your attack goes wide — {name} isn't where you expected.");
                return false;
            }
            bool ranged = _state.Equipment.Mainhand?.WeaponCategory == "bow";
            int damage = AtLeastOne(RollPlayerDamage(aimedAt) * (!ranged && _combat.IsCovered(_combat.Target) ? 1 - _data.Formation.CoverDamageReduction : 1));
            AfterDamageRoll(damage);
            if (!_combat.FirstHitLanded && Has("opening_reach")) damage = JsMath.Round(damage * (1 + ((HasSet("norrvael_silent_hunter") ? 1.3 : 1.15) - 1)));
            _combat.FirstHitLanded = true;

            Enemy hit = _combat.Target;
            hit.Hp -= damage;
            hit.LastHurtByBleed = false;
            lines.Add($"You strike {name} for {damage} damage.");
            if (hit.Hp > 0 && Has("deep_cut") && _rng.Next() < (HasSet("bonecaller_deepcut_35") ? 0.35 : 0.2))
            {
                if (hit.Bleed == null) hit.HamstrungFirst = hit.HamstrungTurns > 0;
                hit.Bleed = new Bleed(Math.Max(1, JsMath.Round(_state.Atk / 6.0)));
                lines.Add($"{Text.WithThe(aimedAt.Template.Name, capitalize: true)} is left bleeding.");
            }
            if (hit.Hp > 0 && Has("hamstring") && hit.HamstrungTurns == 0)
            {
                hit.HamstrungTurns = 3;
                hit.HamstrungThisRound = true;
                hit.HamstrungFirst = hit.Bleed == null;
                lines.Add($"Your strike catches the tendon — {name}'s attacks are weaker for a while.");
            }
            return true;
        }

        /// <summary>Riposte: a free strike at half damage after the target misses.</summary>
        public void Riposte(Enemy enemy, List<string> lines)
        {
            if (!RollToHit(PlayerAccuracy, enemy.Stats.Agi))
            {
                lines.Add("You seize the opening, but the riposte doesn't land.");
                return;
            }
            double full = RollPlayerDamage(enemy);
            full = JsMath.Round(full * (1 - (_combat.IsCovered(enemy) ? _data.Formation.CoverDamageReduction : 0)));
            AfterDamageRoll((int)Math.Max(1, full));
            int damage = JsMath.Round(Math.Max(1, full) * (HasSet("whitewatch_riposte_75") ? 0.75 : 0.5));
            if (HasSet("whitewatch_riposte_def")) _combat.RiposteStacks += 2;
            enemy.Hp -= damage;
            enemy.LastHurtByBleed = false;
            lines.Add($"You seize the opening — a free riposte for {damage} damage.");
        }

        private double RollPlayerDamage(Enemy enemy)
        {
            string damageType = _state.Equipment.Mainhand?.DamageType ?? "blunt";
            if (_data.DamageFamilies[damageType] != "physical" || enemy.Template.DmgTags.ContainsKey(damageType))
                throw new NotSupportedException($"{damageType} damage against {enemy.Template.Name} is not ported yet.");

            int attack = Math.Max(1, _state.Atk + _state.Scaled(BalanceStacks + _combat.AtkStacks));
            double defense = Math.Max(0, enemy.Def - (Has("armor_crack") ? HasSet("siegecorps_armorcrack_4") ? 4 : 2 : 0));
            double dealt = Mitigate(_rng.Int(Math.Max(1, attack - 2), attack + 2), defense);

            // Bonuses of one kind add up, and the kinds multiply each other.
            // Written as 1.2 - 1 because 0.2 rounds differently.
            double conditional = 0;
            if (Has("crushing_impact") && defense > attack) conditional += (HasSet("ashforged_crushing_140") ? 1.4 : HasSet("thraekor_forgeborn") || HasSet("vanguard_crushing_135") ? 1.35 : 1.2) - 1;
            if (Has("executioner") && _combat.Target.Hp <= _combat.Target.Stats.Hp * ExecutionerThreshold) conditional += 0.2;
            if (HasSet("bleed_exploitation") && _combat.Target.Bleed != null) conditional += 1.2 - 1;
            if (Has("hunters_instinct") && _combat.Round == 1) conditional += 1.3 - 1;
            double stacking = Has("momentum") ? 1 + _combat.MomentumStacks * 0.1 - 1 : 0;
            double burst = 0;
            if (Has("execution_protocol") && _combat.Target.Hp <= _combat.Target.Stats.Hp * 0.2) burst += 1;
            if (Has("temporal_echo") && _combat.Round > 0 && _combat.Round % 5 == 0) burst += 1;
            // JAVASCRIPT BUG, copied: this bonus is meant for combinations of
            // elements, but the entry in js/data/modifiers.js applies to every
            // attack, and as 1 + 1.4.
            double multiplier = HasSet("prekabal_generic_synergy_140") ? 1 + 1.4 : 1;
            multiplier *= 1 + Math.Min(conditional, _data.DamageBonusCaps.Conditional);
            multiplier *= 1 + Math.Min(stacking, _data.DamageBonusCaps.Stacking);
            multiplier *= 1 + Math.Min(burst, _data.DamageBonusCaps.Burst);
            return dealt * multiplier;
        }

        private double ExecutionerThreshold =>
            HasSet("vanguard_executioner_40") || HasSet("contracthunter_executioner_40") || HasSet("drakehunter_executioner_40") ? 0.4 : 0.3;

        private void AfterDamageRoll(int damage)
        {
            _combat.MomentumStacks = Math.Min(5, _combat.MomentumStacks + 1);
            if (Has("soul_leech")) _state.Heal(JsMath.Round(damage * 0.1));
        }

        // ---- The enemy attacks ----

        /// <summary>Returns the damage done, which is 0 for a miss.</summary>
        public int EnemyAttack(Enemy enemy, List<string> lines, int extraDefense = 0)
        {
            string name = Text.WithThe(enemy.Template.Name, capitalize: true);
            EnemyAbility? ability = ChooseAbility(enemy);
            if (ability?.SelfDebuff != null) enemy.SelfDebuffs.Add(new SelfDebuff { Def = ability.SelfDebuff.Def, Turns = ability.SelfDebuff.Turns });

            bool covered = _combat.IsCovered(enemy);
            int accuracyBonus = (ability?.AccBonus ?? 0) + (covered ? _data.Formation.CoverAccuracyBonus : 0);
            if (!RollToHit(enemy.Stats.Acc + accuracyBonus, _state.Agility))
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

            string damageType = ability == null || ability.DamageType == "inherit" ? enemy.Template.AttackType : ability.DamageType;
            int damage = AtLeastOne(Mitigate(ability != null ? AbilityPower(EnemyAtk(enemy), ability) : BasicPower(EnemyAtk(enemy), 2), PlayerResistance(damageType, extraDefense)));
            damage = SoftenFirstHit(damage);
            // Rounded twice, as in the JavaScript game.
            if (covered && (ability?.Delivery ?? enemy.Template.Delivery) == "melee") damage = AtLeastOne(damage * (1 - _data.Formation.BackRowMeleePenalty));
            damage = HitPlayer(damage);
            lines.Add(ability != null ? $"{name} uses {ability.Name} on you for {damage} damage." : $"{name} hits back for {damage} damage.");
            if (ability?.Inflict != null) TryInflict(ability.Inflict, enemy, lines);
            if (_state.Health <= 0) lines.Add(PlayerFalls());
            return damage;
        }

        /// <summary>The hit the player takes for failing to flee. It never misses and never uses an ability.</summary>
        public void EnemyFreeHit(Enemy enemy, List<string> lines)
        {
            int damage = HitPlayer(SoftenFirstHit(AtLeastOne(Mitigate(BasicPower(EnemyAtk(enemy), 1), PlayerDefense))));
            lines.Add($"You fail to get clear. {Text.WithThe(enemy.Template.Name, capitalize: true)} catches you for {damage} damage as you turn.");
            if (_state.Health <= 0) lines.Add(PlayerFalls());
            else HoldTheLine(lines);
        }

        // Stonewarden: the first hit of a fight does a quarter less.
        private int SoftenFirstHit(int damage)
        {
            if (_combat.FirstHitTaken) return damage;
            _combat.FirstHitTaken = true;
            return HasSet("stonewarden_first_hit_75") ? JsMath.Round(damage * 0.75) : damage;
        }

        // Returns the damage that is left after Shield Wall.
        private int HitPlayer(int damage)
        {
            if (HasSet("legion_shield_wall")) damage = JsMath.Round(damage * 0.9);
            _state.Health -= damage;
            if (damage > 0 && HasSet("carapace_adaptation")) _combat.CarapaceStacks = Math.Min(9, _combat.CarapaceStacks + 3);
            return damage;
        }

        /// <summary>
        /// What happens when the player is out of Health: a set or item can
        /// save them, once a fight. Returns the line to print.
        /// </summary>
        public string PlayerFalls()
        {
            if (!_combat.SavedFromDeath && HasSet("elderbark_survive_1hp"))
            {
                _combat.SavedFromDeath = true;
                _state.Health = 1;
                return "The oldest wood remembers you yet — you survive this at 1 Health.";
            }
            if (!_combat.SavedFromDeath && Has("last_stand"))
            {
                _combat.SavedFromDeath = true;
                _state.Health = 1;
                _combat.LastStand = 5;
                return $"Last Stand — you refuse to fall. 1 Health, and +{_state.Scaled(5)} Attack for what's left of this fight.";
            }
            return Text.PlayerFalls;
        }

        /// <summary>Legion: extra Defense for 2 rounds, the first time Health is under 30%.</summary>
        public void HoldTheLine(List<string> lines)
        {
            if (_combat.HoldTheLineUsed || !HasSet("hold_the_line") || _state.Health <= 0 || _state.Health >= _state.MaxHealth * 0.3) return;
            _combat.HoldTheLineUsed = true;
            _combat.HoldTheLineTurns = 2;
            lines.Add($"Hold the Line — your training snaps into place as your Health falls; +{_state.Scaled(6)} Defense for 2 turns.");
        }

        private static int EnemyAtk(Enemy enemy) => Math.Max(1, enemy.Stats.Atk - (enemy.HamstrungTurns > 0 ? 1 : 0));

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
            // Rolled even when the chance is certain, as in the JavaScript game.
            if (_rng.Next() >= inflict.Chance) return;
            string enemyName = Text.WithThe(enemy.Template.Name, capitalize: true);
            string id;
            StatusEffect effect;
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
            if (effect.Debuff?.Def < 0 && Has("unbreakable") && !_combat.UnbreakableUsed)
            {
                _combat.UnbreakableUsed = true;
                lines.Add($"Unbreakable ignores the Defense loss from {effect.Name} entirely.");
                return;
            }
            if (effect.Debuff?.Def < 0 && Has("corrosionproof")) effect = effect.WithDefensePenalty(Math.Min(0, effect.Debuff.Def + 2));

            PlayerStatus? status = _combat.PlayerStatuses.Find(s => s.Id == id);
            if (status != null && !effect.Stackable && effect.EscalatesTo != null)
            {
                _combat.PlayerStatuses.Remove(status);
                StatusEffect next = _data.Statuses[effect.EscalatesTo];
                SetStatus(effect.EscalatesTo, next, next.Turns, 1);
                lines.Add($"{enemyName} inflicts {next.Name} as {effect.Name} intensifies.");
                return;
            }
            SetStatus(id, effect, effect.Turns, effect.Stackable ? Math.Min(effect.MaxStacks, (status?.Stacks ?? 0) + 1) : 1);
            lines.Add($"{enemyName} inflicts {effect.Name}.");
        }

        // One the player already has keeps its place in the order.
        private void SetStatus(string id, StatusEffect effect, int turns, int stacks)
        {
            PlayerStatus? status = _combat.PlayerStatuses.Find(s => s.Id == id);
            if (status == null)
            {
                status = new PlayerStatus(id, effect);
                _combat.PlayerStatuses.Add(status);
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
            _state.Def + (_combat.HoldTheLineTurns > 0 ? _state.Scaled(6) : 0) + _state.Scaled(BalanceStacks + _combat.DefStacks) + StatusTotal(d => d.Def);

        // Magic does most of the work against anything that isn't physical.
        private double PlayerResistance(string damageType, int extraDefense)
        {
            double defense = PlayerDefense + extraDefense;
            return _data.DamageFamilies[damageType] == "physical" ? defense : (2 * _state.Magic + defense) / 3;
        }

        public double PlayerAccuracy => Math.Max(0, _state.Accuracy + StatusTotal(d => d.Acc));

        public double PlayerSpeed => Math.Max(0, _state.Speed + StatusTotal(d => d.Spd));

        private int StatusTotal(Func<Debuff, int> stat)
        {
            int total = 0;
            foreach (PlayerStatus status in _combat.PlayerStatuses)
            {
                if (status.Effect.Debuff != null) total += stat(status.Effect.Debuff) * status.Stacks;
            }
            return total;
        }

        private bool RollToHit(double accuracy, double agility) =>
            _rng.Next() < JsMath.Clamp(0.5 + (accuracy - agility) * 0.03, 0.10, 0.90);

        private double BasicPower(int atk, int spread) => _rng.Int(Math.Max(1, atk - 1), atk + spread);

        private double AbilityPower(int atk, EnemyAbility ability)
        {
            BonusVsStatus? bonus = ability.BonusVsStatus;
            double multiplier = ability.DmgMult * (bonus != null && _combat.PlayerStatuses.Exists(s => s.Id == bonus.Status) ? bonus.Mult : 1);
            return atk * multiplier * (0.9 + _rng.Next() * 0.2);
        }

        private static double Mitigate(double power, double defense) => power * power / (power + Math.Max(0, defense));

        private static int AtLeastOne(double damage) => Math.Max(1, JsMath.Round(damage));
    }
}
