using System;
using System.Collections.Generic;
using System.Linq;

namespace Fragmenta.Engine
{
    /// <summary>What a companion with abilities keeps track of during one fight.</summary>
    internal sealed class KitState
    {
        public KitState(int health) => HealthAtStart = health;

        public int HealthAtStart { get; }
        public int Rounds { get; set; }

        /// <summary>The largest part of maximum Health lost since the fight began.</summary>
        public double HealthLost { get; set; }
        public bool ResolveUsed { get; set; }

        public Dictionary<string, int> Cooldowns { get; } = new Dictionary<string, int>();

        // Rounds left, and what each one gives until then.
        public int TauntTurns { get; set; }
        public int DmgReductionTurns { get; set; }
        public double DmgReduction { get; set; }
        public int BonusDefTurns { get; set; }
        public double BonusDef { get; set; }
        public int EmpoweredTurns { get; set; }
        public double Empowered { get; set; }
        public int RetaliateTurns { get; set; }
        public double Retaliate { get; set; }
        public int UltimateTurns { get; set; }
        public double UltimateAtk { get; set; }

        public void NextRound()
        {
            foreach (string id in Cooldowns.Keys.ToArray()) Cooldowns[id] = Math.Max(0, Cooldowns[id] - 1);
            TauntTurns = Math.Max(0, TauntTurns - 1);
            DmgReductionTurns = Math.Max(0, DmgReductionTurns - 1);
            BonusDefTurns = Math.Max(0, BonusDefTurns - 1);
            EmpoweredTurns = Math.Max(0, EmpoweredTurns - 1);
            RetaliateTurns = Math.Max(0, RetaliateTurns - 1);
            UltimateTurns = Math.Max(0, UltimateTurns - 1);
        }
    }

    // Companions with their own abilities, which so far is only Hadrian
    // (js/engine/companion.js, js/data/hadrian.js). His quest reward, the
    // Bloodbound Champion's Regalia, isn't ported.
    //
    // Left out because nothing in the JavaScript game reads them either: the
    // extra Attack of Unbroken Will, everything Arena Incarnate promises besides
    // Attack, and Bloodbound Paragon, which only protects a companion who has
    // abilities too.
    internal sealed partial class Pipeline
    {
        private static readonly string[] DangerRanks = { "normal", "elite", "boss", "world_boss" };

        private void KitTurn(Companion companion, List<string> lines)
        {
            KitState kit = companion.Kit!;
            kit.Rounds += 1;
            List<Enemy> enemies = _combat.Living.ToList();
            if (enemies.Count == 0) return;
            KitAbility? ability = ChooseKitAbility(companion, enemies);
            if (ability != null) UseKitAbility(companion, ability, enemies, lines);
            else KitAttack(companion, KitTarget(enemies), lines);
        }

        private KitAbility? ChooseKitAbility(Companion companion, List<Enemy> enemies)
        {
            KitState kit = companion.Kit!;
            KitAbility? Ready(string id) => companion.Template.Kit!.Actives.Find(a =>
                a.Id == id && companion.Level >= a.Level && !(kit.Cooldowns.TryGetValue(id, out int left) && left > 0));
            bool AnyoneBelow(double part) => (double)_state.Health / _state.MaxHealth < part
                || _state.Party.Exists(c => c.Alive && c != companion && (double)c.Health / c.MaxHealth < part);

            bool opener = kit.Rounds == 1;
            KitAbility? taunt = kit.TauntTurns > 0 ? null : Ready("champions_challenge") ?? Ready("shielding_presence") ?? Ready("last_bastion");
            if (taunt != null && ((opener && enemies.Max(DangerRank) > 0) || AnyoneBelow(0.4))) return taunt;

            KitAbility? crushingBlow = Ready("crushing_blow");
            if (opener && crushingBlow != null) return crushingBlow;

            KitAbility? choice = Ready("last_bastion");
            if (choice != null && (kit.Rounds >= 4 || AnyoneBelow(0.25))) return choice;
            choice = Ready("arena_incarnate");
            if (choice != null && (kit.Rounds >= 5 || AnyoneBelow(0.25))) return choice;
            choice = Ready("unyielding_advance");
            if (choice != null && (double)companion.Health / companion.MaxHealth < 0.7) return choice;
            if (kit.UltimateTurns > 0 && crushingBlow != null) return crushingBlow;

            if (companion.Stance == Companion.Aggressive)
            {
                choice = Ready("groundbreaker");
                if (choice != null && enemies.Count > 1) return choice;
            }
            else if (taunt != null) return taunt;
            return crushingBlow;
        }

        private static int DangerRank(Enemy enemy) => Array.IndexOf(DangerRanks, enemy.Template.DangerClass);

        // The most dangerous kind of enemy, and of those the one closest to death.
        private static Enemy KitTarget(List<Enemy> enemies) => enemies.OrderByDescending(DangerRank).ThenBy(e => e.Hp).First();

        private void KitAttack(Companion companion, Enemy target, List<string> lines)
        {
            string name = Text.WithThe(target.Template.Name);
            if (!CompanionHits(companion, target, Veteran(companion)))
            {
                lines.Add($"{companion.Name} lunges at {name} and misses.");
                return;
            }
            int damage = WithBonuses(companion, target, CompanionDamage(companion, target, Strengthened(companion, companion.Atk)));
            KitStrike(companion, target, damage, $"{companion.Name} strikes {name} for {damage} damage.", lines);
        }

        private void UseKitAbility(Companion companion, KitAbility ability, List<Enemy> enemies, List<string> lines)
        {
            KitState kit = companion.Kit!;
            kit.Cooldowns[ability.Id] = CooldownWithGear(companion, ability.Id, ability.Cooldown);
            if (ability.TauntTurns > 0)
            {
                kit.TauntTurns = ability.TauntTurns;
                if (ability.DmgReductionPct > 0) (kit.DmgReduction, kit.DmgReductionTurns) = (ability.DmgReductionPct, ability.DmgReductionTurns);
                if (ability.BonusDef > 0) (kit.BonusDef, kit.BonusDefTurns) = (ability.BonusDef, ability.BonusDefTurns);
                if (ability.RetaliatePct > 0) (kit.Retaliate, kit.RetaliateTurns) = (ability.RetaliatePct, ability.RetaliateTurns);
                lines.Add($"{companion.Name} plants himself between the party and the fight, daring every enemy present to come through him instead.");
                return;
            }
            if (ability.HealPct > 0)
            {
                int amount = JsMath.Round(companion.MaxHealth * ability.HealPct);
                companion.Heal(amount);
                (kit.Empowered, kit.EmpoweredTurns) = (ability.EmpoweredStrikePct, ability.EmpoweredStrikeTurns);
                lines.Add($"{companion.Name} plants his maul and steadies himself, mending for {amount} health.");
                return;
            }
            if (ability.UltimateTurns > 0)
            {
                (kit.UltimateAtk, kit.UltimateTurns) = (ability.UltimateAtkPct, ability.UltimateTurns);
                lines.Add($"{companion.Name} plants his feet — for a moment he fights like the Ovum's undefeated Champion all over again.");
                return;
            }

            Enemy target = KitTarget(enemies);
            if (!CompanionHits(companion, target, Veteran(companion)))
            {
                lines.Add($"{companion.Name} swings {ability.Name} and misses.");
                return;
            }
            double attack = Strengthened(companion, companion.Atk) * (1 + (kit.UltimateTurns > 0 ? kit.UltimateAtk : 0));
            if (ability.ConsumesEmpoweredStrike && kit.EmpoweredTurns > 0)
            {
                attack *= 1 + kit.Empowered;
                kit.EmpoweredTurns = 0;
            }
            int damage = WithBonuses(companion, target, KitAbilityDamage(companion, target, attack * ability.AtkMult, target.Defense * (1 - ability.DefIgnorePct)));
            KitStrike(companion, target, damage, $"{companion.Name} lands {ability.Name} on {Text.WithThe(target.Template.Name)} for {damage} damage.", lines);
            if (!ability.SplashAll) return;
            foreach (Enemy other in enemies.Where(e => e != target))
            {
                damage = KitAbilityDamage(companion, other, attack * ability.SplashAtkMult, other.Defense);
                damage = JsMath.Round(damage * _data.DamageTagMultiplier(other.Template, DamageTypeOf(companion)));
                Stagger(other, ability);
                KitStrike(companion, other, damage, $"The blow's shockwave catches {Text.WithThe(other.Template.Name)} for {damage} damage.", lines);
            }
            if (target.Alive) Stagger(target, ability);
        }

        private int KitAbilityDamage(Companion companion, Enemy target, double power, double defense)
        {
            CheckDamageType(companion.Equipment, target);
            return AtLeastOne(Mitigate(power, EnemyResistance(target, DamageTypeOf(companion), defense)) * (1 - CoverReduction(target)));
        }

        private void KitStrike(Companion companion, Enemy target, int damage, string line, List<string> lines)
        {
            Hurt(target, damage, StruckBy(companion));
            if (damage > 0) target.HitsByCompanions += 1;
            if (companion.Equipment.HasEffect("guarded_strike")) companion.GuardedStrike = 2;
            lines.Add(line);
            InfusedStrike(companion, target, damage, lines);
            if (target.Hp > 0 || !target.Alive) return;
            KillOne(target, lines);
        }

        private void Stagger(Enemy enemy, KitAbility ability)
        {
            int lost = Math.Min(enemy.Acc, ability.AccuracyDebuff);
            enemy.Acc -= lost;
            _combat.Staggers.Add(new Stagger(enemy, lost, ability.AccuracyDebuffTurns));
        }

        /// <summary>Counts down everything that lasts a number of rounds.</summary>
        public void NextKitRound()
        {
            foreach (Companion c in _state.Party) if (c.Alive) c.Kit?.NextRound();
            foreach (Stagger s in _combat.Staggers.ToArray())
            {
                if (--s.TurnsLeft > 0) continue;
                if (s.Enemy.Alive) s.Enemy.Acc += s.AccuracyLost;
                _combat.Staggers.Remove(s);
            }
        }

        // ---- Being attacked ----

        private int SoftenForKit(Companion companion, int damage, List<string> lines)
        {
            KitState kit = companion.Kit!;
            double reduction = kit.DmgReductionTurns > 0 ? kit.DmgReduction : 0;
            KitPassive? passive = Passive(companion, "unbroken_will");
            if (passive != null && (double)companion.Health / companion.MaxHealth < passive.Threshold) reduction += passive.DmgReductionPct;
            damage = JsMath.Round(damage * (1 - Math.Min(0.9, reduction)));

            passive = Passive(companion, "champions_resolve");
            int left = companion.Health - damage;
            if (passive != null && !kit.ResolveUsed && left > 0 && left < companion.MaxHealth * passive.FloorPct)
            {
                kit.ResolveUsed = true;
                damage = Math.Max(0, companion.Health - (int)Math.Ceiling(companion.MaxHealth * passive.FloorPct));
                lines.Add($"{companion.Name} refuses to go down that easily — Champion's Resolve holds the line.");
            }
            kit.HealthLost = Math.Min(1, Math.Max(kit.HealthLost, (double)(kit.HealthAtStart - (companion.Health - damage)) / companion.MaxHealth));
            return damage;
        }

        private void Retaliate(Companion companion, Enemy attacker, List<string> lines)
        {
            KitState kit = companion.Kit!;
            if (kit.RetaliateTurns <= 0 || !attacker.Alive) return;
            int damage = AtLeastOne(Mitigate(Strengthened(companion, companion.Atk) * (kit.Retaliate + Veteran(companion)), attacker.Def) * (1 - CoverReduction(attacker)));
            KitStrike(companion, attacker, damage, $"{companion.Name} answers the blow, retaliating against {Text.WithThe(attacker.Template.Name)} for {damage} damage.", lines);
        }

        // Veteran of a Hundred Battles: a better aim and harder retaliation for every tenth of Health lost.
        private static double Veteran(Companion companion)
        {
            KitPassive? passive = Passive(companion, "veteran_of_a_hundred_battles");
            return passive == null ? 0 : Math.Min(passive.CapPct, Math.Floor(companion.Kit!.HealthLost / 0.1) * passive.PctPer10);
        }

        private static KitPassive? Passive(Companion companion, string id) => companion.Template.Kit!.Passives.Find(p => p.Id == id && companion.Level >= p.Level);
    }
}
