using System;
using System.Collections.Generic;
using System.Linq;

namespace Fragmenta.Engine
{
    /// <summary>An enemy's finished stats for one fight.</summary>
    public sealed class EnemyStats
    {
        public int Hp, Atk, Def, Magic, Acc, Agi, Spd;
        /// <summary>How much more XP and gold it gives for being strengthened to fight alone.</summary>
        public double RewardMult = 1;
    }

    /// <summary>
    /// js/data/combatcalc.js: turns a normal enemy's level, archetype and
    /// abilities into stats. Elites and bosses are not ported yet.
    /// </summary>
    public sealed class EnemyCalculator
    {
        private readonly GameData _data;
        private readonly CalculatorRules _rules;

        public EnemyCalculator(GameData data)
        {
            _data = data;
            _rules = data.Calculator;
        }

        public EnemyStats Calculate(CreatureTemplate template, int enemyLevel, int forPlayerLevel)
        {
            if (template.DangerClass != "normal") throw new NotSupportedException($"{template.Name}: only normal enemies are ported.");

            int level = ClampLevel(enemyLevel, _rules.EnemyLevelCap);
            int playerLevel = ClampLevel(forPlayerLevel, _rules.PlayerLevelCap);
            ArchetypeChart row = _rules.Chart[template.Chart.Archetype];
            int n = level - 1;

            double defense = (row.Base.Defense + row.Growth.Defense * n) * _rules.AbilityAllowance;
            var stats = new EnemyStats
            {
                Hp = Math.Max(1, JsMath.Round((row.Base.Health + row.Growth.Health * n) * _rules.AbilityAllowance)),
                Atk = JsMath.Round((row.Base.Attack + row.Growth.Attack * n) * _rules.AbilityAllowance),
                Def = JsMath.Round(defense),
                Magic = JsMath.Round(defense * _rules.MagicFromDefense),
                Acc = JsMath.Round(row.Base.Accuracy + _rules.SharedGrowth.Accuracy * n),
                Agi = JsMath.Round(row.Base.Agility + _rules.SharedGrowth.Agility * n),
                Spd = JsMath.Round(row.Base.Speed + _rules.SharedGrowth.Speed * n),
            };

            if (template.SpawnGroup == "solitary") StrengthenSolitary(stats, template, Math.Min(Math.Min(level, _rules.PlayerLevelCap), playerLevel));
            return stats;
        }

        // An enemy that never has company gets more Attack, then more Health,
        // until it is worth a fixed share of a whole fight.
        private void StrengthenSolitary(EnemyStats stats, CreatureTemplate template, int sizeLevel)
        {
            double abilityPrice = AbilityPrice(template.Actives.Select(id => _data.Abilities[id]));
            double Price() => Threat(stats, sizeLevel) * (1 + abilityPrice);

            double unsized = Price();
            double target = _rules.NormalPointsByLevel.First(r => r.MaxLevel == null || sizeLevel <= r.MaxLevel).Points * _rules.SolitaryShare;
            if (unsized >= target) return;

            int before = stats.Atk;
            stats.Atk = JsMath.Round(before * _rules.SolitaryAttackLimit);
            while (stats.Atk > before && Price() > target) stats.Atk -= 1;
            stats.Hp = JsMath.Round(stats.Hp * Math.Max(1, Math.Pow(target / Price(), 2)));
            stats.RewardMult = Price() / unsized;
        }

        private double AbilityPrice(IEnumerable<EnemyAbility> abilities)
        {
            double best = 0, total = 0;
            foreach (EnemyAbility ability in abilities)
            {
                double price = _rules.AbilityPrices[AbilityGroup(ability)];
                best = Math.Max(best, price);
                total += price;
            }
            return best + (total - best) * _rules.ExtraAbilityShare;
        }

        private string AbilityGroup(EnemyAbility ability)
        {
            if (ability.DmgMult > _rules.HeavyHitTestedMax) throw new NotSupportedException($"{ability.Name}: the calculator has no price for a hit this heavy.");
            if (ability.DmgMult < 1) return "utility";
            if (ability.Inflict != null) return ability.DmgMult > 1 ? "afflicting" : "basic";
            return ability.DmgMult >= 1.3 ? "heavy" : "basic";
        }

        private double Threat(EnemyStats stats, int playerLevel)
        {
            double[] p = _rules.TypicalPlayer[playerLevel - 1];
            double health = p[0], attack = p[1], defense = p[2], accuracy = p[4], agility = p[5], speed = p[6];
            double hitsSurvived = stats.Hp / Damage(attack, stats.Def);
            double hurt = Damage(stats.Atk, defense);
            double hitFactor = HitChance(stats.Acc, agility) / HitChance(accuracy, stats.Agi);
            double speedFactor = Math.Max(0.1, 1 + _rules.SpeedValue * (stats.Spd - speed));
            return _rules.ThreatScale * Math.Sqrt(hitsSurvived * (hurt / health) * hitFactor) * speedFactor;
        }

        private static double Damage(double power, double defense) => power > 0 ? power * power / (power + Math.Max(0, defense)) : 0;

        private static double HitChance(double accuracy, double agility) => JsMath.Clamp(0.5 + 0.03 * (accuracy - agility), 0.1, 0.9);

        private static int ClampLevel(int level, int cap) => Math.Max(1, Math.Min(cap, level));
    }
}
