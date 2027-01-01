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
            if (LosesTurn) return LostTurn();
            bool free = combat.Is(DivineAvatar.Freedom);
            bool known = free || id == State.Element || id == State.SecondElement || Trailblazing || (id == "transportation" && State.Equipment.HasEffect("world_walker"));
            if (!known) return new List<string> { $"You haven't opened yourself to {element.Name}." };
            if (!KnowsEnough(element)) return new List<string> { $"You don't have the Knowledge for that yet. (needs Knowledge {element.KnowledgeRequired}+)" };
            if (CooldownOf(id) > 0) return new List<string> { $"{element.Ability} is still recovering — {CooldownOf(id)} more turn(s)." };

            Pipeline pipeline = NewPipeline();
            var lines = new List<string>();
            combat.LastAttack = id;
            if (!ReachPlayersTurn(pipeline, lines)) return lines;

            combat.Casts += 1;
            if (combat.Casts % 3 == 0 && State.Equipment.HasEffect("seedbearer"))
            {
                var mended = new List<string>();
                if (pipeline.Tend((int)Math.Ceiling(State.MaxHealth * 0.1), mended, healed => $"Seedbearer blooms — you're mended for {healed} health.") > 0) lines.AddRange(mended);
            }
            pipeline.CastsWithoutName(lines);
            pipeline.Acts(id, "elemental", lines);
            pipeline.Memorize(id, lines);
            combat.TrailblazerUsed = true;
            combat.Cooldowns[id] = CooldownFor(id, element, lines);
            pipeline.EaseOtherElement(id, lines);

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

        /// <summary>Chooses the second element that Twin Attunement gives, and later which of the two is active.</summary>
        public List<string> ChooseElement(string name)
        {
            RefuseThirdElement();
            string? id = _data.Elements.Where(e => Is(e.Key, name) || Is(e.Value.Name, name)).Select(e => e.Key).FirstOrDefault();
            if (!State.PendingElementChoice) return new List<string> { id == null ? "There's nothing to choose right now." : SwitchTo(id) };
            if (id == null) return new List<string> { $"Choose a second element, beyond {FirstElementName}: {AllElements}." };
            if (id == State.FirstElement) return new List<string> { "That's already your primary element. Choose a different one." };
            State.SecondElement = id;
            State.PendingElementChoice = false;
            return new List<string> { $"Twin Attunement opens a second discipline: {_data.Elements[id].Name}. Your spells can now draw from either, each carrying its own rider." };
        }

        private void RefuseThirdElement()
        {
            if (State.SecondElement != null && State.Equipment.HasEffect("conduit_ascendant")) throw new NotSupportedException("A third element is not ported yet.");
        }

        // Once in a round. It doesn't use up the round.
        private string SwitchTo(string id)
        {
            string name = _data.Elements[id].Name;
            if (id != State.FirstElement && id != State.SecondElement) return $"You haven't opened yourself to {name}.";
            if (id == State.ActiveElement) return $"{name} is already your active element.";
            if (State.Combat != null)
            {
                if (State.Combat.SwitchedFor == State.Combat.Round + 1) return "You've already changed your active element this turn.";
                State.Combat.SwitchedFor = State.Combat.Round + 1;
            }
            State.ActiveElement = id;
            return $"Your active element shifts to {name}.";
        }

        private static bool Is(string a, string b) => string.Equals(a, b.Trim(), StringComparison.OrdinalIgnoreCase);

        private string FirstElementName => State.Attuned?.Name ?? _data.Elements[State.Element!].Name;

        private string AllElements => string.Join(", ", _data.Elements.Values.Select(e => e.Name));

        private bool CanCast(string? id) => id != null && _data.Elements.ContainsKey(id) && KnowsEnough(_data.Elements[id]) && CooldownOf(id) <= 0;

        // Trailblazer: the first ability of a fight ignores every limit but its cooldown.
        private bool Trailblazing => State.Equipment.HasEffect("trailblazer") && !State.Combat!.TrailblazerUsed;

        private bool KnowsEnough(Element element) => State.Knowledge >= element.KnowledgeRequired || Trailblazing || State.Combat!.Is(DivineAvatar.Freedom);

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
            if (combat.Is(DivineAvatar.Knowledge) || combat.Is(DivineAvatar.Time)) cooldown = 0;
            if (combat.SwiftPassageReady || combat.HourglassReady) cooldown = 0;
            combat.SwiftPassageReady = false;
            combat.HourglassReady = false;
            if (NewPipeline().BorrowsSeconds) cooldown = JsMath.Round(cooldown / 2.0);
            return Feint(id, cooldown);
        }

        // Feinting Edge shortens the first cooldown of each ability.
        private int Feint(string id, int cooldown) =>
            cooldown > 0 && State.Equipment.HasEffect("feinting_edge") && State.Combat!.Feinted.Add(id) ? Math.Max(1, cooldown - 1) : cooldown;

        // Practiced Forms: a slow ability from a tree, but not one of the last tier, is ready sooner.
        private bool IsPracticed(string id)
        {
            int rank = State.Rank("practiced_forms");
            TreeNode? node = rank == 0 ? null : Trees.SelectMany(t => t.Nodes).FirstOrDefault(n => n.Id == id);
            return node?.Ability != null && node.Tier < 4 && Cooldown(node.Ability, 1) >= (rank == 1 ? 5 : 4);
        }

        private void CoolDown(CombatState combat, List<string> lines)
        {
            int ready = 0, step = NewPipeline().CooldownStep;
            foreach (string id in combat.Cooldowns.Keys.ToArray())
            {
                if (combat.Cooldowns[id] == 0) continue;
                combat.Cooldowns[id] = Math.Max(0, combat.Cooldowns[id] - step - (IsPracticed(id) ? 1 : 0));
                if (combat.Cooldowns[id] == 0) ready += 1;
            }
            if (ready == 0 || !State.Equipment.HasEffect("living_forge")) return;
            State.HealOrSayNothing((int)Math.Ceiling(State.MaxHealth * 0.03) * ready, lines, healed => $"Living Forge mends you for {healed} health.");
        }
    }
}
