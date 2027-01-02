using System;
using System.Collections.Generic;
using System.Linq;

namespace Fragmenta.Engine
{
    // Ability trees (js/engine/abilitytrees.js, js/data/abilitytrees.js):
    // spending points on them, and using what they teach. What an ability does
    // when it is used is in Pipeline.Trees.cs.
    public sealed partial class Game
    {
        private const string RespecToken = "a respec token";

        private List<AbilityTree> Trees => _data.Trees.TryGetValue(State.Class, out List<AbilityTree>? trees) ? trees : new List<AbilityTree>();

        private AbilityTree Tree(string id) => Trees.Find(t => t.Id == id)!;

        /// <summary>Opens a secret tree. What does this in the world isn't ported.</summary>
        public void DiscoverTree(string id) => State.DiscoveredTrees.Add(id);

        /// <summary>Marks a story moment that an advanced tree waits for. What does this in the world isn't ported.</summary>
        public void ReachStoryMoment(string id) => State.StoryMoments.Add(id);

        /// <summary>Lists the trees and how far along each is.</summary>
        public List<string> ShowTrees()
        {
            if (State.Combat != null) return LosesTurn ? LostTurn() : Busy();
            var lines = new List<string> { "== Ability Trees ==", $"Ability points: {State.AbilityPoints}" };
            if (Trees.Count == 0) throw new NotSupportedException($"The ability trees of the {State.Class} are not ported yet.");
            foreach (AbilityTree tree in Trees)
            {
                if (IsOpen(tree))
                {
                    IEnumerable<int> tiers = tree.TierPoints.Where(t => PointsIn(tree) >= t.Value).Select(t => t.Key).OrderBy(t => t);
                    lines.Add($"{tree.Name}: {PointsIn(tree)} point(s) spent -- tiers open: {string.Join(", ", tiers)}");
                }
                else if (tree.Kind == "secret") lines.Add("??? (an undiscovered tree)");
            }
            lines.Add("(train <ability> to spend a point)");
            return lines;
        }

        /// <summary>Spends a point on the first ability whose name contains this text.</summary>
        public List<string> Train(string name)
        {
            if (State.Combat != null) return LosesTurn ? LostTurn() : Busy();
            foreach (AbilityTree tree in Trees.Where(IsOpen))
            {
                TreeNode? node = tree.Nodes.Find(n => string.Equals(n.Id, name, StringComparison.OrdinalIgnoreCase) || Matches(n.Name, name));
                if (node == null) continue;
                string? refusal = WhyNotLearn(tree, node);
                if (refusal != null) return new List<string> { refusal };
                State.Learn(tree, node);
                var lines = new List<string> { $"{node.Name} advances to rank {State.Rank(node.Id)}/{node.MaxRank}. (Ability points remaining: {State.AbilityPoints})" };
                if (State.PendingElementChoice) lines.Add($"Twin Attunement opens a second discipline -- choose one (type 'choose <element>'), beyond your {FirstElementName}: {AllElements}.");
                return lines;
            }
            return new List<string> { $"No ability matches \"{name}\"." };
        }

        /// <summary>Takes every point back, for a token and gold.</summary>
        public List<string> Respec()
        {
            if (State.Combat != null) return LosesTurn ? LostTurn() : Busy();
            if (State.Learned.Count == 0) return new List<string> { "You haven't spent any ability points yet." };
            if (!State.Inventory.Contains(RespecToken)) return new List<string> { "You need a respec token to do this." };
            int cost = 100 * State.Level;
            if (State.Gold < cost) return new List<string> { $"Respeccing also costs {cost} gold (you have {State.Gold})." };
            State.Inventory.Remove(RespecToken);
            State.Gold -= cost;
            int refund = State.ForgetEverything();
            return new List<string> { $"You respec your ability trees. {refund} point(s) refunded ({State.AbilityPoints} ability points available). Your discoveries remain." };
        }

        private bool IsOpen(AbilityTree tree) => tree.Kind switch
        {
            "visible" => true,
            "secret" => State.DiscoveredTrees.Contains(tree.Id),
            _ => State.StoryMoments.Contains(tree.StoryFlag!) && tree.BaseTrees.Exists(id => PointsIn(Tree(id)) >= tree.BasePoints),
        };

        private int PointsIn(AbilityTree tree) => tree.Nodes.Sum(n => State.Rank(n.Id));

        private string? WhyNotLearn(AbilityTree tree, TreeNode node)
        {
            int rank = State.Rank(node.Id), spent = PointsIn(tree);
            if (rank >= node.MaxRank) return $"{node.Name} is already at its maximum rank.";
            if (spent < tree.TierPoints[node.Tier]) return $"{node.Name} needs {tree.TierPoints[node.Tier]} point(s) spent in {tree.Name} first (you have {spent}).";
            if (node.Prereq != null && State.Rank(node.Prereq) == 0) return $"{node.Name} requires {tree.Nodes.Find(n => n.Id == node.Prereq)!.Name} first.";
            if (node.CrossTreePrereq != null)
            {
                AbilityTree other = Tree(node.CrossTreePrereq.TreeId);
                if (PointsIn(other) < node.CrossTreePrereq.Points)
                    return $"{node.Name} needs {node.CrossTreePrereq.Points} point(s) spent in {other.Name} first (you have {PointsIn(other)}).";
            }
            if (rank == 0 && node.ExclusiveWith.Exists(other => State.Rank(other) > 0))
                return $"{node.Name} is locked by an exclusive choice you've already made -- respec to free it.";
            if (rank == 0 && node.Fork != null && tree.Nodes.Exists(n => n.Fork != null && n.Fork != node.Fork && State.Rank(n.Id) > 0))
                return $"{node.Name} is on the fork you didn't commit to -- respec to free it.";
            return State.AbilityPoints < 1 ? "No ability point to spend." : null;
        }

        // ---- Using abilities in a fight ----

        /// <summary>
        /// Uses a learned ability, such as "shield_slam". Being refused doesn't
        /// use up the round. Some can be used on the first companion whose name
        /// contains `friend` instead of on the player, and some let the player
        /// choose an element, such as "frost".
        /// </summary>
        public List<string> UseAbility(string id, string? friend = null, string? element = null)
        {
            CombatState combat = RequireFight();
            if (LosesTurn) return LostTurn();
            AbilityTree? tree = Trees.Find(t => t.Nodes.Exists(n => n.Id == id && n.Ability != null));
            if (tree == null || State.Rank(id) == 0) throw new ArgumentException($"{id} isn't an ability this character has learned.", nameof(id));
            if (combat.FrenzyTurns > 0)
            {
                if (tree.Id != "berserker") return new List<string> { "Frenzy leaves no room for anything but Berserker's own fury -- no other tree's abilities, not while it holds you." };
                List<string>? seized = SeizedByFrenzy();
                if (seized != null) return seized;
            }
            TreeNode node = tree.Nodes.Find(n => n.Id == id)!;
            return node.Ability!.Attack != null ? UseAttack(node, node.Ability, node.Ability.Attack, element) : UseTactic(node, node.Ability, friend, element);
        }

        // Frenzy: any attack can turn into a basic attack on a random enemy.
        private List<string>? SeizedByFrenzy()
        {
            CombatState combat = State.Combat!;
            if (_rng.Next() >= 0.3) return null;
            int facing = combat.TargetIndex;
            List<Enemy> living = combat.Living.ToList();
            Enemy target = living[_rng.Index(living.Count)];
            combat.TargetIndex = combat.Enemies.IndexOf(target);
            var lines = new List<string> { $"The red mist seizes your arm -- you strike out at {Text.WithThe(target.Template.Name)} instead." };
            combat.FrenzyStrikes = true;
            lines.AddRange(BasicAttack());
            combat.FrenzyStrikes = false;
            if (State.Combat != null && combat.Enemies[facing].Alive) combat.TargetIndex = facing;
            return lines;
        }

        private List<string> UseAttack(TreeNode node, TreeAbility ability, TreeAttack attack, string? element)
        {
            CombatState combat = State.Combat!;
            string? refusal = StillRecovering(node.Id, node.Name) ?? NeedsRage(ability, node.Name);
            if (refusal != null) return new List<string> { refusal };
            int rank = State.Rank(node.Id);
            Pipeline pipeline = NewPipeline();
            pipeline.SpendRage(attack, rank);

            refusal = NeedsShield(ability, attack.Name);
            if (refusal != null)
            {
                combat.CritBonus = 0;
                return new List<string> { refusal };
            }
            if (attack.Elements != null && (element == null || !attack.Elements.ContainsKey(element))) element = attack.DefaultElement;
            var lines = new List<string>();
            pipeline.Prepare(node.Name, attack, rank, lines);
            combat.LastAttack = node.Id;
            if (ReachPlayersTurn(pipeline, lines))
            {
                pipeline.Acts(node.Id, "attack", lines);
                pipeline.Memorize(node.Id, lines);
                if (Cooldown(ability, rank) is int cooldown) combat.Cooldowns[node.Id] = CooldownAfterAttack(node.Id, attack, cooldown, lines);
                if (attack.TakesMore > 0) combat.Buffs.Give(BuffKind.TakesMore, attack.TakesMore, 1);
                if (attack.Dodge > 0) combat.Buffs.Give(BuffKind.Dodge, attack.Dodge, 1);
                Enemy target = combat.Target;
                Enemy? decoyed = attack.Decoys ? target : null;
                bool hit = pipeline.AbilityAttack(attack, rank, attack.Elements == null ? null : element, lines, out bool killed);
                if (State.Combat != null)
                {
                    if (killed) target = combat.Target;
                    FinishRound(pipeline, target, GuardAfter(hit && attack.Magic == null), lines, afterAttack: false, attack.HoldsTheLine, decoyed);
                }
            }
            combat.CritBonus = 0;
            if (node.Id == "blade_channel" && State.Rank("flicker_step") > 0 && State.Combat != null) combat.Buffs.Give(BuffKind.Agility, 15, 2);
            return lines;
        }

        // Anything that isn't an attack.
        private List<string> UseTactic(TreeNode node, TreeAbility ability, string? friend, string? element)
        {
            CombatState combat = State.Combat!;
            if (ability.OncePerFight && combat.Spent.Contains(node.Id)) return new List<string> { $"{node.Name} has already been spent this fight." };
            string? refusal = StillRecovering(node.Id, node.Name) ?? NeedsShield(ability, node.Name) ?? NeedsRage(ability, node.Name);
            if (refusal != null) return new List<string> { refusal };

            Companion? companion = null;
            if (ability.OnFriend && friend != null)
            {
                companion = State.Party.Find(c => c.Alive && Matches(c.Name, friend));
                if (companion == null) return new List<string> { $"No one in your party matches \"{friend}\"." };
            }

            // Nobody else acts in this round, so the player does again. JAVASCRIPT BUG, copied: by then it
            // is over, and the back row makes the second action weaker after all
            // (`resolveSpeedInitiative` clears `unboundStepPendingExtraAction` in the first).
            bool again = node.Id == "unbound_step";
            List<Companion> party = State.Party.ToList();
            Pipeline pipeline = NewPipeline();
            pipeline.ChosenElement = element;
            var lines = new List<string>();
            int rank = State.Rank(node.Id);
            int? cooldown = CooldownOf(node, rank);
            bool quick = ability.FreeOnceWith != null && State.Rank(ability.FreeOnceWith) > 0 && combat.Spent.Add(ability.FreeOnceWith);
            if (ability.FreeAction || quick)
            {
                if (ability.OncePerFight) combat.Spent.Add(node.Id);
                if (quick) combat.Cooldowns[node.Id] = Feint(node.Id, cooldown!.Value);
                pipeline.TakeAim();
                pipeline.Memorize(node.Id, lines);
                pipeline.UseTactic(node, ability, rank, companion, lines);
                return lines;
            }
            if (!ReachPlayersTurn(pipeline, lines, nobodyElse: again)) return lines;
            pipeline.Acts(node.Id, "tactic", lines);
            pipeline.Memorize(node.Id, lines);
            int guard = pipeline.BraceForCounter(lines);
            pipeline.TakeAim();
            combat.TrailblazerUsed = true;
            Enemy target = combat.Target;
            int corpses = combat.Corpses;
            pipeline.UseTactic(node, ability, rank, companion, lines);
            if (corpses > combat.Corpses || (node.Id != "raise_sul_keth" && node.Id != "ossuary"))
            {
                if (cooldown != null) combat.Cooldowns[node.Id] = Feint(node.Id, cooldown.Value);
                if (ability.OncePerFight) combat.Spent.Add(node.Id);
            }
            if (State.Combat == null || State.Health <= 0) return lines;
            if (target.Hp <= 0 && target.Alive)
            {
                Kill(target, lines);
                if (State.Combat == null || State.Health <= 0) return lines;
                target = combat.Target;
            }
            if (again) return lines;
            FinishRound(pipeline, target, guard, lines, afterAttack: false, summonsBefore: party);
            return lines;
        }

        /// <summary>To the other row, while Gone in the Mist lasts. It doesn't take the player's turn.</summary>
        public List<string> Shift()
        {
            if (State.Combat == null) return new List<string> { "There's nothing here to do that." };
            if (LosesTurn) return LostTurn();
            if (State.Combat.MistTurns == 0) return new List<string> { "There's nothing to shift away from right now." };
            NewPipeline().ChangeRow();
            return new List<string> { "You drift silently to the other row." };
        }

        private static int? Cooldown(TreeAbility ability, int rank) => ability.Cooldowns == null ? ability.Cooldown : ability.Cooldowns[rank - 1];

        private int? CooldownOf(TreeNode node, int rank) => Cooldown(node.Ability!, rank) - (node.Id == "counterspell" && State.Rank("quickened_counter") > 0 ? 1 : 0);

        private string? StillRecovering(string id, string name) =>
            CooldownOf(id) > 0 && !State.Equipment.HasEffect("perfect_recall") ? $"{name} is still recovering — {CooldownOf(id)} more turn(s)." : null;

        private string? NeedsShield(TreeAbility ability, string name) => ability.NeedsShield && !State.Equipment.HasShield ? $"{name} needs a shield in your off-hand." : null;

        private string? NeedsRage(TreeAbility ability, string name) => State.Combat!.Rage < ability.NeedsRage ? $"{name} needs at least {ability.NeedsRage} Rage." : null;

        private int CooldownAfterAttack(string id, TreeAttack attack, int cooldown, List<string> lines)
        {
            CombatState combat = State.Combat!;
            Equipment worn = State.Equipment;
            if (combat.Is(DivineAvatar.Time)) cooldown = 0;
            else if (worn.HasEffect("perfect_timing") && !combat.PerfectTimingUsed)
            {
                combat.PerfectTimingUsed = true;
                cooldown = 0;
            }
            else if (combat.SwiftPassageReady)
            {
                combat.SwiftPassageReady = false;
                cooldown = 0;
            }
            else if (combat.HourglassReady)
            {
                combat.HourglassReady = false;
                cooldown = 0;
            }
            else
            {
                if (worn.HasSetBonus("firstkingdom_cooldowns") || worn.HasEffect("master_strategist")) cooldown = Math.Max(1, cooldown - 1);
                double chance = worn.HasSetBonus("examiner_tacticalmemory_50") || worn.HasSetBonus("firstkingdom_tacticalmemory_50") ? 0.5 : 0.2;
                if (worn.HasEffect("tactical_memory") && !combat.TacticalMemoryUsed && _rng.Next() < chance)
                {
                    combat.TacticalMemoryUsed = true;
                    cooldown = Math.Max(1, cooldown - 1);
                    lines.Add($"Old instincts kick in — {attack.Name} recovers faster this time.");
                }
            }
            if (NewPipeline().BorrowsSeconds) cooldown = JsMath.Round(cooldown / 2.0);
            if (attack.OfElement && State.Rank("battle_scholar") > 0) cooldown = JsMath.Round(cooldown * (1 - (State.Rank("battle_scholar") == 1 ? 0.15 : 0.25)));
            if (cooldown == 0) lines.Add("Perfect Timing — this move cost nothing.");
            return Feint(id, cooldown);
        }

        // What the prompt offers besides fighting and fleeing, in the order it was learned.
        private IEnumerable<string> ReadyAbilities()
        {
            foreach (string id in State.Learned.Keys)
            {
                TreeNode node = Trees.SelectMany(t => t.Nodes).First(n => n.Id == id);
                TreeAbility? ability = node.Ability;
                if (ability == null || StillRecovering(id, "") != null || NeedsShield(ability, "") != null || NeedsRage(ability, "") != null) continue;
                yield return node.Name.ToLowerInvariant();
            }
        }
    }
}
