using System;
using System.Collections.Generic;
using System.Linq;

namespace Fragmenta.Engine
{
    // Elemental abilities (js/data/elementabilities.js, useElementAbility in
    // js/engine/pipeline.js). A Mage or Bruise has the one for their element.
    // Two items let anyone use others: Trailblazer and World Walker.
    public sealed partial class Game
    {
        // JAVASCRIPT BUG, not copied: the parser doesn't know the word "rime", so
        // Frost's ability is offered but always refused. There is no parser here,
        // and the recorded fights use it directly.
        /// <summary>Uses the ability of an element, such as Ignite for "fire". Being refused doesn't use up the round.</summary>
        public List<string> UseElement(string id)
        {
            Element element = _data.Elements[id];
            CombatState? combat = State.Combat;
            if (combat == null) return new List<string> { $"Nothing to {element.Ability.ToLowerInvariant()} outside a fight. Try 'explore' if you're looking for one." };
            if (State.Downed) return DownedRound();
            bool known = id == State.Element || Trailblazing || (id == "transportation" && State.Equipment.HasEffect("world_walker"));
            if (!known) return new List<string> { $"You haven't opened yourself to {element.Name}." };
            if (!KnowsEnough(element)) return new List<string> { $"You don't have the Knowledge for that yet. (needs Knowledge {element.KnowledgeRequired}+)" };
            if (AlreadyCorroded(id)) return new List<string> { "It's already lost whatever defenses you could corrode." };
            if (CooldownOf(id) > 0) return new List<string> { $"{element.Ability} is still recovering — {CooldownOf(id)} more turn(s)." };

            Pipeline pipeline = NewPipeline();
            var lines = new List<string>();
            combat.LastAttack = id;
            if (!ReachPlayersTurn(pipeline, lines)) return lines;

            combat.PressAdvance(State, attacking: false);
            combat.Casts += 1;
            if (combat.Casts % 3 == 0 && State.Equipment.HasEffect("seedbearer"))
            {
                int healed = State.Heal((int)Math.Ceiling(State.MaxHealth * 0.1));
                if (healed > 0) lines.Add($"Seedbearer blooms — you're mended for {healed} health.");
            }
            combat.TrailblazerUsed = true;
            combat.Cooldowns[id] = CooldownFor(id, element, lines);

            Enemy target = combat.Target;
            int guard = pipeline.UseElement(id, lines);
            if (target.Hp <= 0)
            {
                Kill(target, lines);
                if (State.Combat == null) return lines;
                target = combat.Target;
            }
            FinishRound(pipeline, target, guard, lines, afterAttack: false);
            return lines;
        }

        private bool CanCast(string id) => KnowsEnough(_data.Elements[id]) && !AlreadyCorroded(id) && CooldownOf(id) <= 0;

        // Trailblazer: the first ability of a fight ignores every limit but its cooldown.
        private bool Trailblazing => State.Equipment.HasEffect("trailblazer") && !State.Combat!.TrailblazerUsed;

        private bool KnowsEnough(Element element) => State.Knowledge >= element.KnowledgeRequired || Trailblazing;

        private bool AlreadyCorroded(string id) => id == "acid" && State.Combat!.Target.Status("corrosion") != null && !Trailblazing;

        private int CooldownOf(string id) => State.Combat!.Cooldowns.TryGetValue(id, out int left) ? left : 0;

        // Later items change what earlier ones left. The order matters, because
        // some are used up by it and one rolls the dice.
        private int CooldownFor(string id, Element element, List<string> lines)
        {
            CombatState combat = State.Combat!;
            Equipment worn = State.Equipment;
            int cooldown = element.Cooldown;
            if (worn.HasEffect("conduit_mastery")) cooldown = Math.Max(1, cooldown - 1);
            if (!combat.FreeCastUsed && (worn.HasEffect("rivers_favor") || worn.HasSetBonus("novitiate_free_first_cast")))
            {
                combat.FreeCastUsed = true;
                cooldown = 0;
                lines.Add("First casting's free — the conduit hasn't tired yet.");
            }
            else if (worn.HasEffect("conduit_ease") && _rng.Next() < (worn.HasSetBonus("kabal_river_mastery") || worn.HasSetBonus("conduitmaster_ease_40") ? 0.4 : 0.2))
            {
                cooldown = Math.Max(1, cooldown - 1);
                lines.Add($"The conduit answers easier than expected — {element.Ability} will recover faster this time.");
            }
            if (worn.HasEffect("eureka") && combat.Casts % 4 == 0)
            {
                cooldown = 0;
                lines.Add("Eureka — the insight arrives before the cost does.");
            }
            if (combat.SwiftPassageReady || combat.HourglassReady) cooldown = 0;
            combat.SwiftPassageReady = false;
            combat.HourglassReady = false;
            return Feint(id, cooldown);
        }

        // Feinting Edge shortens the first cooldown of each ability.
        private int Feint(string id, int cooldown) =>
            cooldown > 0 && State.Equipment.HasEffect("feinting_edge") && State.Combat!.Feinted.Add(id) ? Math.Max(1, cooldown - 1) : cooldown;

        private void CoolDown(CombatState combat, List<string> lines)
        {
            int ready = 0;
            foreach (string id in combat.Cooldowns.Keys.ToArray())
            {
                if (combat.Cooldowns[id] == 0) continue;
                combat.Cooldowns[id] -= 1;
                if (combat.Cooldowns[id] == 0) ready += 1;
            }
            if (ready == 0 || !State.Equipment.HasEffect("living_forge")) return;
            int healed = State.Heal((int)Math.Ceiling(State.MaxHealth * 0.03) * ready);
            if (healed > 0) lines.Add($"Living Forge mends you for {healed} health.");
        }
    }
}
