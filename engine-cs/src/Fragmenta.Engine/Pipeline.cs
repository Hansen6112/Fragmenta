using System;
using System.Collections.Generic;

namespace Fragmenta.Engine
{
    /// <summary>
    /// One attack, in the same steps as js/engine/pipeline.js: choose the
    /// action, choose the target, roll to hit, calculate damage, apply it.
    /// With one player and one enemy the target is always the other side, so
    /// that step has no code here yet.
    ///
    /// The JavaScript steps also ask every gear, set and ability-tree bonus
    /// whether it applies. For a character with none of those, each answer is
    /// "no change", so those checks are left out until the bonuses are ported.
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

        /// <summary>Returns true if the enemy's Health reached 0.</summary>
        public bool PlayerAttack(List<string> lines)
        {
            Enemy enemy = _combat.Enemy;
            string name = Text.WithThe(enemy.Template.Name);
            if (!RollToHit(PlayerAccuracy, enemy.Stats.Agi))
            {
                lines.Add($"Your attack goes wide — {name} isn't where you expected.");
                return false;
            }
            int damage = AtLeastOne(Mitigate(_rng.Int(Math.Max(1, _state.Atk - 2), _state.Atk + 2), enemy.Stats.Def));
            enemy.Hp -= damage;
            lines.Add($"You strike {name} for {damage} damage.");
            return enemy.Hp <= 0;
        }

        // ---- The enemy attacks ----

        public void EnemyAttack(List<string> lines)
        {
            Enemy enemy = _combat.Enemy;
            string name = Text.WithThe(enemy.Template.Name, capitalize: true);
            EnemyAbility? ability = ChooseAbility(enemy);

            if (!RollToHit(enemy.Stats.Acc, _state.Agility))
            {
                lines.Add($"{name} attacks, but you're not where it expected you to be.");
                return;
            }

            int damage = AtLeastOne(Mitigate(ability != null ? AbilityPower(enemy.Stats.Atk, ability) : BasicPower(enemy.Stats.Atk, 2), _state.Def));
            _state.Health -= damage;
            lines.Add(ability != null ? $"{name} uses {ability.Name} on you for {damage} damage." : $"{name} hits back for {damage} damage.");
            if (ability?.Inflict != null) TryInflict(ability.Inflict, name, lines);
            if (_state.Health <= 0) lines.Add(Text.PlayerFalls);
        }

        /// <summary>The hit the player takes for failing to flee. It never misses and never uses an ability.</summary>
        public void EnemyFreeHit(List<string> lines)
        {
            Enemy enemy = _combat.Enemy;
            int damage = AtLeastOne(Mitigate(BasicPower(enemy.Stats.Atk, 1), _state.Def));
            _state.Health -= damage;
            lines.Add($"You fail to get clear. {Text.WithThe(enemy.Template.Name, capitalize: true)} catches you for {damage} damage as you turn.");
            if (_state.Health <= 0) lines.Add(Text.PlayerFalls);
        }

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

        private void TryInflict(Inflict inflict, string enemyName, List<string> lines)
        {
            // Rolled even when the chance is certain, as in the JavaScript game.
            if (_rng.Next() >= inflict.Chance) return;
            StatusEffect effect = _data.Statuses[inflict.Status];
            PlayerStatus? status = _combat.PlayerStatuses.Find(s => s.Id == inflict.Status);
            if (status == null)
            {
                status = new PlayerStatus(inflict.Status, effect);
                _combat.PlayerStatuses.Add(status);
            }
            status.TurnsLeft = effect.Turns;
            status.Stacks = effect.Stackable ? Math.Min(effect.MaxStacks, status.Stacks + 1) : 1;
            lines.Add($"{enemyName} inflicts {effect.Name}.");
        }

        // ---- Shared arithmetic ----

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

        private double AbilityPower(int atk, EnemyAbility ability) => atk * ability.DmgMult * (0.9 + _rng.Next() * 0.2);

        private static double Mitigate(double power, double defense) => power * power / (power + Math.Max(0, defense));

        private static int AtLeastOne(double damage) => Math.Max(1, JsMath.Round(damage));
    }
}
