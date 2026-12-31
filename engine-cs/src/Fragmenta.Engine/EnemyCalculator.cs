using System;
using System.Collections.Generic;
using System.Linq;

namespace Fragmenta.Engine
{
    /// <summary>An enemy's finished stats for one fight.</summary>
    public sealed class EnemyStats
    {
        public int Hp, Atk, Def, Acc, Agi, Spd;
        /// <summary>Null when it has none of its own: its Defense counts instead.</summary>
        public int? Magic;
        /// <summary>How much more XP and gold it gives for being strengthened to fight alone.</summary>
        public double RewardMult = 1;
    }

    /// <summary>
    /// Turns a normal enemy's level, archetype and abilities into stats
    /// (js/data/combatcalc.js), and prices it for building groups. Elites and
    /// bosses are not ported yet.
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

        /// <summary>The level it really gets: its own range limits the one rolled for the fight.</summary>
        public int LevelFor(CreatureTemplate template, int rolledLevel)
        {
            int lowest = Math.Max(template.LevelRange[0], _data.SpawnRarityUnlockLevels[template.SpawnRarity]);
            return Math.Max(lowest, Math.Min(template.LevelRange[1], rolledLevel));
        }

        public EnemyStats Calculate(CreatureTemplate template, int enemyLevel, int forPlayerLevel)
        {
            if (template.DangerClass != "normal") throw new NotSupportedException($"{template.Name}: only normal enemies are ported.");
            if (template.Chart == null) return HandWritten(template, enemyLevel);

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

        // js/data/creaturetags.js: enemies the calculator doesn't cover yet.
        private EnemyStats HandWritten(CreatureTemplate template, int level)
        {
            if (template.SpawnGroup == "solitary") throw new NotSupportedException($"{template.Name}: a solitary enemy without a chart is not ported.");
            HandWrittenStatRules rules = _data.HandWrittenStats;
            ArchetypeStats archetype = rules.Archetypes[template.Archetype];
            double growth = (level - 1) * rules.GrowthPerLevel, secondaryGrowth = (level - 1) * rules.SecondaryGrowthPerLevel;
            return new EnemyStats
            {
                Hp = Math.Max(1, JsMath.Round((template.Hp + growth) * archetype.Health)),
                Atk = Math.Max(0, JsMath.Round((template.Atk + growth) * archetype.Attack)),
                Def = Math.Max(0, JsMath.Round((template.Def + growth) * archetype.Defense)),
                Spd = Math.Max(0, JsMath.Round((template.Spd + secondaryGrowth) * archetype.Speed)),
                Acc = Math.Max(0, JsMath.Round((template.Acc + secondaryGrowth) * archetype.Accuracy)),
                Agi = Math.Max(0, JsMath.Round((template.Agi + secondaryGrowth) * archetype.Agility)),
            };
        }

        /// <summary>How many points a normal fight is worth to a player of this level.</summary>
        public double FightPoints(int playerLevel)
        {
            int level = ClampLevel(playerLevel, _rules.PlayerLevelCap);
            return _rules.NormalPointsByLevel.First(r => r.MaxLevel == null || level <= r.MaxLevel).Points;
        }

        /// <summary>How many of those points one enemy uses up.</summary>
        public double Price(CreatureTemplate template, EnemyStats stats, int playerLevel) =>
            Threat(stats, ClampLevel(playerLevel, _rules.PlayerLevelCap)) * (1 + AbilityPrice(template.Actives.Select(id => _data.Abilities[id])));

        // An enemy that never has company gets more Attack, then more Health,
        // until it is worth a fixed share of a whole fight.
        private void StrengthenSolitary(EnemyStats stats, CreatureTemplate template, int sizeLevel)
        {
            double CurrentPrice() => Price(template, stats, sizeLevel);

            double unsized = CurrentPrice();
            double target = FightPoints(sizeLevel) * _rules.SolitaryShare;
            if (unsized >= target) return;

            int before = stats.Atk;
            stats.Atk = JsMath.Round(before * _rules.SolitaryAttackLimit);
            while (stats.Atk > before && CurrentPrice() > target) stats.Atk -= 1;
            stats.Hp = JsMath.Round(stats.Hp * Math.Max(1, Math.Pow(target / CurrentPrice(), 2)));
            stats.RewardMult = CurrentPrice() / unsized;
        }

        private double AbilityPrice(IEnumerable<EnemyAbility> abilities)
        {
            double best = 0, total = 0;
            foreach (EnemyAbility ability in abilities)
            {
                double price = _rules.AbilityPrices[AbilityGroup(ability)] + Math.Min(_rules.AccuracyBonusPriceMax, Math.Max(0, ability.AccBonus) * _rules.AccuracyBonusPrice);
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
