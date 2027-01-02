using System;
using System.Collections.Generic;
using System.Linq;

namespace Fragmenta.Engine
{
    // What a companion's items and sets do besides adding to their stats. Some
    // of what these do for the player doesn't work for a companion in the
    // JavaScript game either, so it is left out here:
    //  - Opening Reach does nothing for a companion with abilities, and no
    //    attack bonus counts for the shockwave of Groundbreaker.
    //  - Brace, Disciplined Formation (6 pieces of Legion) and the Attack from 6
    //    pieces of Siege Corps only come from the defensive and support stances
    //    of a companion without abilities.
    internal sealed partial class Pipeline
    {
        /// <summary>What happens to a companion at the start of each round.</summary>
        public void StartCompanionRound(Companion companion, List<string> lines)
        {
            foreach (Buff buff in companion.Buffs.All.ToArray())
            {
                EaseFromSalve(companion, buff, lines);
                companion.Buffs.Tick(buff);
            }
            if (companion.HoldTheLineTurns > 0) companion.HoldTheLineTurns -= 1;
            companion.RoundsFought += 1;
            if (companion.RoundsFought % 3 == 0 && companion.Equipment.HasSetBonus("heartwood_vitality"))
                lines.Add($"Heartwood Vitality mends you for {companion.Heal((int)Math.Ceiling(companion.MaxHealth * 0.02))} health.");
            TickCompanionStatuses(companion, lines);
        }

        private int WithGear(Companion companion, Enemy target, int damage)
        {
            Equipment gear = companion.Equipment;
            if (!companion.FirstHitLanded && gear.HasEffect("opening_reach"))
                damage = JsMath.Round(damage * (1 + ((gear.HasSetBonus("norrvael_silent_hunter") ? 1.3 : 1.15) - 1)));
            companion.FirstHitLanded = true;
            return WithBonuses(companion, target, damage);
        }

        private int WithBonuses(Companion companion, Enemy target, int damage)
        {
            Equipment gear = companion.Equipment;
            double conditional = 0;
            bool widened = gear.HasSetBonus("vanguard_executioner_40") || gear.HasSetBonus("contracthunter_executioner_40") || gear.HasSetBonus("drakehunter_executioner_40");
            if (gear.HasEffect("executioner") && target.Hp <= target.Stats.Hp * (widened ? 0.4 : 0.3)) conditional += 0.2;
            if (gear.HasSetBonus("bleed_exploitation") && target.Status("bleed") != null) conditional += 1.2 - 1;
            string damageType = DamageTypeOf(companion);
            conditional += Resonance(companion.Buffs, damageType);
            conditional += companion.Buffs.Of(BuffKind.Infused);
            if (companion.Kind == SummonKind.Familiar) conditional += ByRank("swarm_of_echoes", 0, 0.25);
            if (gear.HasEffect("hunters_instinct") && companion.RoundsFought == 1) conditional += 1.3 - 1;
            double burst = gear.HasEffect("temporal_echo") && companion.RoundsFought % 5 == 0 ? 1 : 0;
            damage = JsMath.Round(damage * ((1 + Math.Min(conditional, _data.DamageBonusCaps.Conditional)) * (1 + Math.Min(burst, _data.DamageBonusCaps.Burst))));
            return JsMath.Round(damage * _data.DamageTagMultiplier(target.Template, damageType));
        }

        private static void Brace(Companion companion)
        {
            Equipment gear = companion.Equipment;
            if (gear.HasSetBonus("legion_disciplined_formation")) companion.Formation = 3;
            if (!gear.HasEffect("brace")) return;
            companion.Brace = gear.HasSetBonus("stonewarden_brace_5") ? 5 : 3;
            if (gear.HasSetBonus("siegecorps_brace_atk")) companion.SiegeCharge = true;
        }

        private int CooldownWithGear(Companion companion, string ability, int cooldown)
        {
            if (companion.Equipment.HasEffect("feinting_edge") && companion.Feinted.Add(ability)) cooldown -= 1;
            if (cooldown > 0 && !companion.TacticalMemoryUsed && companion.Equipment.HasEffect("tactical_memory") && _rng.Next() < 0.2)
            {
                companion.TacticalMemoryUsed = true;
                cooldown -= 1;
            }
            return cooldown;
        }

        // ---- Being attacked ----

        private double CompanionDefense(Companion companion)
        {
            double stronger = 1 + companion.Buffs.Of(BuffKind.Defense);
            if (companion.Kind != null) return JsMath.Round(companion.SummonDefense * stronger) + StatusTotal(companion.Statuses, d => d.Def);
            double extra = (companion.Kit != null && companion.Kit.BonusDefTurns > 0 ? companion.Kit.BonusDef : 0) + companion.CarapaceStacks;
            return JsMath.Round((companion.Def + _state.Scaled(extra) + (companion.HoldTheLineTurns > 0 ? _state.Scaled(6) : 0)) * stronger) + StatusTotal(companion.Statuses, d => d.Def);
        }

        /// <summary>Riposte always hits for a companion, once a round and twice a fight.</summary>
        private void CompanionRiposte(Companion companion, Enemy attacker, List<string> lines)
        {
            if (!attacker.Alive || !companion.RiposteReady || companion.Ripostes >= 2 || !companion.Equipment.HasEffect("riposte")) return;
            companion.RiposteReady = false;
            companion.Ripostes += 1;
            int attack = Strengthened(companion, companion.Atk);
            double power = _rng.Int(Math.Max(1, JsMath.Round(attack * 0.85)), JsMath.Round(attack * 1.15));
            int damage = AtLeastOne(Mitigate(power, attacker.Def) * 0.5 * (1 - CoverReduction(attacker)));
            KitStrike(companion, attacker, damage, $"{companion.Name} seizes the opening — a free riposte on {Text.WithThe(attacker.Template.Name)} for {damage} damage.", lines);
        }

        private void CompanionHoldsTheLine(Companion companion, List<string> lines)
        {
            if (companion.HoldTheLineUsed || !companion.Equipment.HasSetBonus("hold_the_line") || companion.Health <= 0 || companion.Health >= companion.MaxHealth * 0.3) return;
            companion.HoldTheLineUsed = true;
            companion.HoldTheLineTurns = 2;
            lines.Add($"Hold the Line — your training snaps into place as your Health falls; +{_state.Scaled(6)} Defense for 2 turns.");
        }
    }
}
