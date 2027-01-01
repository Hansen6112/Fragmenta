using System;
using System.Collections.Generic;

namespace Fragmenta.Engine
{
    // Damage from magic (js/engine/pipeline.js), and what each element's
    // ability does when it hits (js/data/actions.js). Spells ignore cover.
    internal sealed partial class Pipeline
    {
        private int RollSpellDamage(Enemy enemy, string damageType, BonusesUsed used, double part = 1)
        {
            int magic = JsMath.Round(_state.Magic * part);
            double power = _rng.Int(magic - 2, magic + 2);
            if (Has("arcane_convergence")) power = Math.Max(power, _rng.Int(magic - 2, magic + 2));
            power *= 1 + _state.Magic / _data.SpellPowerDivisor;
            double defense = Math.Max(0, enemy.Defense) * (Has("precision_formula") ? 0.7 : 1);
            double dealt = Mitigate(power, EnemyResistance(enemy, damageType, defense));
            int damage = Math.Max(1, JsMath.Round(dealt * DamageBonuses(enemy, used, defenseIsHigher: false, isSpell: true, damageType, out _)));
            return JsMath.Round(damage * SpellTagMultiplier(enemy, damageType));
        }

        private double EnemyResistance(Enemy enemy, string damageType, double defense) =>
            _data.DamageFamilies[damageType] == "physical" ? defense : (2 * (enemy.Stats.Magic ?? defense) + defense) / 3;

        private double SpellTagMultiplier(Enemy enemy, string damageType)
        {
            double multiplier = _data.DamageTagMultiplier(enemy.Template, damageType);
            if (multiplier == 1 || !HasSet("fragmenta_tag_override")) return multiplier;
            return multiplier > 1 ? 1.75 : 0.75;
        }

        /// <summary>
        /// Uses an elemental ability on the target, or on the player for
        /// Stoneskin. Returns extra Defense until the end of the round.
        /// </summary>
        public int UseElement(string id, List<string> lines)
        {
            Element element = _data.Elements[id];
            Enemy target = _combat.Target;

            // These count towards the same limits as the bonuses every attack
            // gets, and are used up even by a miss.
            var used = new BonusesUsed();
            double focus = Has("elemental_focus") ? 1 + (ElementalFocus - 1) : 1;
            used.Add(BonusKind.Conditional, focus - 1);
            double surge = 1;
            if (Has("surging_conduit") && _combat.SurgesLeft > 0)
            {
                _combat.SurgesLeft -= 1;
                surge = 1.2;
                used.Add(BonusKind.Burst, surge - 1);
            }
            double twin = Has("twin_rivers") && _combat.Casts > 1 ? 1.4 : 1;
            used.Add(BonusKind.Conditional, twin - 1);
            target.LastHurtBy = id;

            if (element.MissLine == null) return Stoneskin(twin, focus > 1, surge > 1, lines);
            if (!PlayerHits(target))
            {
                lines.Add(Text.About(element.MissLine, target));
                return 0;
            }
            int damage = _state.Element != null
                ? RollSpellDamage(target, element.DamageType, used)
                : RollWeapon(target, new Swing { DamageType = element.DamageType, Used = used });
            if (_state.Element != null) AfterDamageRoll(damage);
            damage = JsMath.Round(damage * element.DamageMult * (twin * focus * surge));
            Hurt(target, damage, id);
            ElementHits(id, target, $"{Text.About(element.Verb, target)} for {damage} damage", damage, lines);
            if (Has("spell_echo") && target.Hp > 0 && _rng.Next() < 0.2)
            {
                int echo = AtLeastOne(damage * 0.5);
                Hurt(target, echo, id);
                lines.Add($"The spell echoes — a second casting lands for {echo} damage.");
            }
            return 0;
        }

        private double ElementalFocus =>
            HasSet("prekabal_focus_120") ? 1.2 : HasSet("kabal_elemental_focus_115") ? 1.15 : HasSet("novitiate_focus_112") ? 1.12 : 1.08;

        private int Stoneskin(double twin, bool focused, bool surging, List<string> lines)
        {
            _combat.DefenseBuffTurns = 3;
            _combat.DefenseBuff = Math.Max(_state.Scaled(3), JsMath.Round(_state.Magic / 3.0 * twin)) + (focused ? _state.Scaled(1) : 0) + (surging ? _state.Scaled(3) : 0);
            lines.Add("Your skin hardens to something between flesh and stone — your defenses surge for the next few turns.");
            int guard = BraceForCounter(lines);
            TakeAim();
            return guard;
        }

        /// <summary>What gear does when the player gives up an attack. Returns extra Defense until the end of the round.</summary>
        public int BraceForCounter(List<string> lines)
        {
            int guard = Has("brace") ? HasSet("stonewarden_brace_5") ? 5 : 3 : 0;
            if (HasSet("legion_disciplined_formation"))
            {
                guard += 3;
                lines.Add("Disciplined Formation — your training holds; +3 Defense against the counter.");
            }
            if (Has("brace") && HasSet("siegecorps_brace_atk")) _combat.SiegeCharge = true;
            return guard;
        }

        /// <summary>Patient Aim, for the next attack.</summary>
        public void TakeAim()
        {
            if (Has("patient_aim")) _combat.Aimed = true;
        }

        // `hit` is the start of the line.
        private void ElementHits(string id, Enemy target, string hit, int damage, List<string> lines)
        {
            switch (id)
            {
                case "fire":
                    target.Give(new EnemyStatus(_data.EnemyStatuses["burning"], 3) { Damage = Math.Max(1, JsMath.Round(_state.Magic / 4.0)) });
                    lines.Add($"{hit}, and the flame catches.");
                    break;
                case "water":
                    lines.Add($"{hit}, and the backwash mends you for {_state.Heal(JsMath.Round(damage * (HasSet("leviathan_water_heal_75") ? 0.75 : 0.5)))}.");
                    break;
                case "lightning":
                    Afflict(target, "shocked", 2);
                    lines.Add($"{hit} — the air crackles, and it reels, shocked.");
                    break;
                case "acid":
                    Afflict(target, "corrosion", 3);
                    lines.Add($"{hit} — its defenses will be weaker against you for a while.");
                    break;
                case "force":
                    Afflict(target, "stagger", 2);
                    lines.Add($"{hit} — it staggers, reeling off-balance.");
                    break;
                case "transportation":
                    lines.Add($"{hit} before it can track where you went.");
                    break;
                case "air":
                    _combat.Buffs.Replace(new Buff(BuffKind.Agility, 10, 1));
                    lines.Add($"{hit}, leaving you lighter on your feet.");
                    break;
                case "frost":
                    lines.Add(hit);
                    Chill(target, lines);
                    break;
                default:
                    throw new NotSupportedException($"{id} is not ported yet.");
            }
        }

        private void Chill(Enemy target, List<string> lines)
        {
            EnemyStatus? chilled = target.Status("chilled"), frozen = target.Status("frozen");
            if (chilled != null)
            {
                target.Statuses.Remove(chilled);
                target.Give(new EnemyStatus(_data.EnemyStatuses["frozen"], 2));
                lines.Add("-- already numbed through, it locks up completely, frozen solid.");
                return;
            }
            if (frozen != null) target.Statuses.Remove(frozen);
            target.Give(new EnemyStatus(_data.EnemyStatuses["chilled"], 2));
            lines.Add("-- and the cold sinks in, chilling it.");
        }
    }
}
