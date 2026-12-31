using System;
using System.Collections.Generic;
using System.Linq;

namespace Fragmenta.Engine
{
    /// <summary>
    /// Decides who a creature appears with and where they stand
    /// (rollEncounterGroup in js/data/creaturetags.js, js/engine/formation.js).
    /// A fight is worth a number of points, and members join while there are
    /// points left to pay for them.
    /// </summary>
    internal sealed class GroupBuilder
    {
        private static readonly string[] FrontRowFirst = { "F2", "F1", "F3", "B2", "B1", "B3" };

        private readonly GameData _data;
        private readonly EnemyCalculator _calculator;
        private readonly Rng _rng;

        public GroupBuilder(GameData data, EnemyCalculator calculator, Rng rng)
        {
            _data = data;
            _calculator = calculator;
            _rng = rng;
        }

        public List<Enemy> Build(string leaderId, int rolledLevel, int playerLevel)
        {
            List<Enemy> enemies = ChooseMembers(leaderId, rolledLevel, playerLevel).Select(id => Create(id, rolledLevel, playerLevel)).ToList();
            for (int i = 0; i < enemies.Count; i++)
            {
                CreatureTemplate template = enemies[i].Template;
                if (template.Delivery != "melee" || template.Archetype == "tank" || template.Archetype == "juggernaut")
                    throw new NotSupportedException($"{template.Name}: only melee enemies that aren't tanks can be placed so far.");
                enemies[i].Position = FrontRowFirst[i];
            }
            return enemies;
        }

        private List<string> ChooseMembers(string leaderId, int rolledLevel, int playerLevel)
        {
            var members = new List<string> { leaderId };
            CreatureTemplate leader = _data.Creatures[leaderId];
            if (leader.SpawnGroup == "solitary") return members;
            List<string> pool = _data.Packmates[leaderId].FindAll(id => rolledLevel >= _data.Creatures[id].LevelRange[0] && rolledLevel <= _data.Creatures[id].LevelRange[1]);
            if (pool.Count == 0) return members;

            EncounterRules rules = _data.Encounters;
            int cap = Math.Min(rules.GroupSizeCaps.First(r => r.MaxLevel == null || playerLevel <= r.MaxLevel).Cap, leader.MaxGroupSize ?? int.MaxValue);
            double[] fill = _rng.Next() < rules.LightChance ? rules.LightFill : rules.NormalFill;
            double share = fill[0] + _rng.Next() * (fill[1] - fill[0]);

            Dictionary<string, double> prices = pool.Append(leaderId).Distinct().ToDictionary(id => id, id =>
            {
                Enemy enemy = Create(id, rolledLevel, playerLevel);
                return _calculator.Price(enemy.Template, enemy.Stats, playerLevel);
            });
            double points = _calculator.FightPoints(playerLevel) * share - prices[leaderId];
            double cheapest = pool.Min(id => prices[id]);

            // A pick that can't join still uses up one attempt.
            for (int attempts = pool.Count * 10 + 10; attempts > 0 && members.Count < cap && points >= cheapest; attempts--)
            {
                string pick = pool[_rng.Index(pool.Count)];
                if (members.Count(id => id == pick) >= (_data.Creatures[pick].MaxGroupSize ?? int.MaxValue) || prices[pick] > points) continue;
                members.Add(pick);
                points -= prices[pick];
            }
            return members;
        }

        private Enemy Create(string id, int rolledLevel, int playerLevel)
        {
            CreatureTemplate template = _data.Creatures[id];
            int level = _calculator.LevelFor(template, rolledLevel);
            return new Enemy(id, template, level, _calculator.Calculate(template, level, playerLevel));
        }
    }
}
