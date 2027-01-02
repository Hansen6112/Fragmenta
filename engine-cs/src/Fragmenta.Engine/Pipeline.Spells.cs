using System;
using System.Collections.Generic;

namespace Fragmenta.Engine
{
    // Damage from magic (js/engine/pipeline.js), and what each element's
    // ability does when it hits (js/data/actions.js). Spells ignore cover.
    internal sealed partial class Pipeline
    {
        // With `part` of the player's Magic and a fixed amount more. Without a kind of
        // damage it is one of the player's elements. `cover` is how much weaker that makes it. A free strike doesn't use up Overreach.
        private int RollSpellDamage(Enemy enemy, string? damageType, BonusesUsed used, double part = 1, int more = 0, bool isFree = false, double cover = 0)
        {
            int magic = JsMath.Round(SpellMagic * part) + more;
            double power = _rng.Int(magic - 2, magic + 2);
            if (Has("arcane_convergence")) power = Math.Max(power, _rng.Int(magic - 2, magic + 2));
            for (int i = 0; i < Rank("fervor"); i++) power = Math.Max(power, _rng.Int(magic - 2, magic + 2));
            power *= 1 + SpellMagic / _data.SpellPowerDivisor;
            string kind = damageType ?? DamageTypeOf(PickElement()!);
            double defense = Math.Max(0, enemy.Defense) * (1 - Math.Min(1, IgnoredByRegalia + (Has("precision_formula") ? 0.3 : 0)));
            double dealt = Mitigate(power, EnemyResistance(enemy, kind, defense));
            int damage = Math.Max(1, JsMath.Round(dealt * DamageBonuses(enemy, used, null, defense, kind, out _)));
            damage = AtLeastOne(damage * (1 - cover));
            damage = (int)Weakened(enemy, damage);
            damage = JsMath.Round(damage * SpellTagMultiplier(enemy, kind));
            if (_combat.NextAttack == null || isFree) return damage;
            damage = AtLeastOne(damage * (1 + _combat.NextAttack.Value));
            _combat.NextAttack = null;
            return damage;
        }

        private double EnemyResistance(Enemy enemy, string damageType, double defense) =>
            (!_data.DamageFamilies.TryGetValue(damageType, out string? family) || family == "physical") ? defense : (2 * (enemy.Stats.Magic ?? defense) + defense) / 3;

        // A Mage or Bruise takes less damage of their own element and more of another.
        private double ElementTagMultiplier(string damageType)
        {
            string? first = _state.FirstElement;
            if (first == null) return 1;
            string weakTo = _state.Attuned?.WeakTo ?? _data.Elements[first].WeakTo;
            return damageType == DamageTypeOf(first) ? _data.DamageTagMultipliers["resist"] : damageType == weakTo ? _data.DamageTagMultipliers["weak"] : 1;
        }

        private double SpellTagMultiplier(Enemy enemy, string damageType)
        {
            if (!enemy.Template.DmgTags.TryGetValue(damageType, out string? tag)) return 1;
            // Avatar of Knowledge: a step easier, before anything else changes it.
            if (_combat.Is(DivineAvatar.Knowledge)) tag = tag == "immune" ? "resist" : tag == "resist" ? "normal" : tag;
            double multiplier = _data.DamageTagMultipliers[tag];
            if (tag != "weak" && tag != "resist") return multiplier;
            if (HasSet("fragmenta_tag_override")) return tag == "weak" ? 1.75 : 0.75;
            if (tag == "resist") multiplier += (1 - multiplier) * ByRank("trained_penetration", 0.25, 0.5);
            if (tag == "resist" && damageType == "necrotic") multiplier += (1 - multiplier) * ByRank("old_ways", 0.2, 0.4);
            return multiplier;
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
            string? other = ElementBefore(id);
            _combat.LastCast = id;
            if (other != null) twin = TogetherMultiplier(id, other) * twin;
            target.LastHurtBy = id;

            if (element.MissLine == null)
            {
                int guard = Stoneskin(twin, focus > 1, surge > 1, lines);
                if (other != null) Together(id, other, target, lines);
                return guard;
            }
            if (!PlayerHits(target))
            {
                lines.Add(Text.About(element.MissLine, target));
                if (other != null) Together(id, other, target, lines);
                return 0;
            }
            int damage = _state.Element != null
                ? RollSpellDamage(target, element.DamageType, used)
                : RollWeapon(target, new Swing { DamageType = element.DamageType, Used = used });
            if (_state.Element != null) AfterDamageRoll(target, damage, null);
            damage = JsMath.Round(damage * element.DamageMult * (twin * focus * surge));
            Hurt(target, damage, id);
            ElementHits(id, target, $"{Text.About(element.Verb, target)} for {damage} damage", damage, lines);
            TellAfterHit(lines);
            if (other != null) Together(id, other, target, lines);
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

        // What happens to the enemy the player faces. `hit` is the start of the line.
        // What it gives lasts `longer` times as long.
        private void ElementHits(string id, Enemy target, string hit, int damage, List<string> lines, double longer = 1)
        {
            int For(int turns) => JsMath.Round((turns + (Rank("deepened_element") > 0 ? 1 : 0)) * longer);
            switch (id)
            {
                case "fire":
                    target.Give(new EnemyStatus(_data.EnemyStatuses["burning"], For(3)) { Damage = Math.Max(1, JsMath.Round(_state.Magic / 4.0)) });
                    lines.Add($"{hit}, and the flame catches.");
                    break;
                case "water":
                    Tend(JsMath.Round(damage * (HasSet("leviathan_water_heal_75") ? 0.75 : 0.5)), lines, healed => $"{hit}, and the backwash mends you for {healed}.", always: true);
                    break;
                case "lightning":
                    Afflict(target, "shocked", For(2));
                    lines.Add($"{hit} — the air crackles, and it reels, shocked.");
                    break;
                case "acid":
                    Afflict(target, "corrosion", For(3));
                    lines.Add($"{hit} — its defenses will be weaker against you for a while.");
                    break;
                case "force":
                    Afflict(target, "stagger", For(2));
                    lines.Add($"{hit} — it staggers, reeling off-balance.");
                    break;
                case "earth":
                    Afflict(target, "crushed", For(2));
                    lines.Add($"{hit} — it staggers under the sudden weight, crushed.");
                    break;
                case "transportation":
                    lines.Add($"{hit} before it can track where you went.");
                    break;
                case "air":
                    _combat.Buffs.Replace(new Buff(BuffKind.Agility, 10, For(1)));
                    lines.Add($"{hit}, leaving you lighter on your feet.");
                    break;
                case "frost":
                    lines.Add(hit);
                    Chill(target, For(2), lines);
                    break;
                default:
                    throw new NotSupportedException($"{id} is not ported yet.");
            }
        }

        private void Chill(Enemy target, int turns, List<string> lines)
        {
            EnemyStatus? chilled = target.Status("chilled"), frozen = target.Status("frozen");
            if (chilled != null)
            {
                target.Statuses.Remove(chilled);
                target.Give(new EnemyStatus(_data.EnemyStatuses["frozen"], turns));
                lines.Add("-- already numbed through, it locks up completely, frozen solid.");
                return;
            }
            if (frozen != null) target.Statuses.Remove(frozen);
            target.Give(new EnemyStatus(_data.EnemyStatuses["chilled"], turns));
            lines.Add("-- and the cold sinks in, chilling it.");
        }
    }
}
