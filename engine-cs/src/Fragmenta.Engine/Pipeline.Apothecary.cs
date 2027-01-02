using System;
using System.Collections.Generic;
using System.Linq;

namespace Fragmenta.Engine
{
    // What only the Apothecary's ability trees do in a fight.
    internal sealed partial class Pipeline
    {
        private static readonly string[] Vials = { "venom_vial", "reagent_flask", "tainted_cloud", "plague_draught" };
        private static readonly string[] Bombs = { "velth_charge", "athek_pot", "valdrek_charge" };
        // The Elementist's. Fire isn't one.
        private static readonly string[] Reactive = { "water", "earth", "air", "frost", "lightning", "acid" };

        private bool LastUsed(string[] abilities) => Array.IndexOf(abilities, _combat.LastAttack) >= 0;

        // ---- Attacks ----

        /// <summary>What an attack does before the round starts.</summary>
        public void Prepare(string name, TreeAttack attack, int rank, List<string> lines)
        {
            PrepareBruise(attack, rank, lines);
            if (attack.Bomb && Rank("volatility") > 0)
            {
                _combat.Volatility = Math.Min(5, _combat.Volatility + 1);
                if (_combat.Volatility == 5)
                {
                    lines.Add("Volatility surges past its limit -- the blaze licks back at you.");
                    PayHealth((int)Math.Ceiling(_state.MaxHealth * 0.05 * (1 - ByRank("skrel", 0.15, 0.3))), lines);
                }
            }
            if (attack.SpendsVolatility)
            {
                _combat.UnboundBonus = _combat.Volatility * (rank == 1 ? 0.15 : 0.2);
                _combat.Volatility = 0;
            }
            if (!attack.Purges) return;
            int removed = _combat.PlayerStatuses.Count;
            Cleanse(null, name, lines);
            foreach (Companion companion in _state.Party.Where(c => c.Alive))
            {
                removed += companion.Statuses.Count;
                Cleanse(companion, name, lines);
            }
            _combat.PurgeBonus = removed * 0.5;
        }

        // Magic of the player's that an ability uses a part of.
        private int RollTreeSpell(Enemy enemy, Swing swing)
        {
            double part = swing.Magic!.Value + Math.Floor(Math.Max(0, 1 - (double)_state.Health / _state.MaxHealth) * 10) * swing.MagicPerMissingTenth;
            if ((double)_state.Health / _state.MaxHealth < swing.DoublesBelowHealth) part *= 2;
            if (_combat.LastAttack == "purge") part += _combat.PurgeBonus;
            int damage = RollSpellDamage(enemy, swing.DamageType!, swing.Used, part, swing.AttackToo > 0 ? JsMath.Round(PlayerAtk * swing.AttackToo) : 0, cover: swing.Melee && !swing.ReachesBehindCover ? CoverReduction(enemy) * (1 - (swing.IsExtra && enemy.Grounded ? ByRank("grounding_rift", 0.2, 0.35) : 0)) : 0);
            // JAVASCRIPT BUG, copied: for Grounding Rift, only an attack's hits on others count, before and
            // now (`groundingRiftMarked` is written to a copy of the enemy the player faces).
            if (swing.IsExtra) enemy.Grounded = true;
            if (swing.Melee && _combat.VeilTurns == 0 && _combat.IsCovered(_combat.PlayerPosition)) damage = AtLeastOne(damage * (1 - _data.Formation.BackRowMeleePenalty));
            AfterDamageRoll(enemy, damage, swing.DamageType);
            return swing.IsSpell ? damage : damage + FromUnifiedTheory;
        }

        // The status an enemy has that this kind of damage sets off.
        private static EnemyStatus? ReactsTo(Enemy enemy, string? damageType) =>
            Array.IndexOf(Reactive, damageType) < 0 ? null : enemy.Statuses.Find(s => s.Effect.DamageType != damageType && Array.IndexOf(Reactive, s.Effect.DamageType) >= 0);

        // What the trees say about a hit, for after the line about the hit.
        private readonly List<string> _afterHit = new List<string>();

        private void TellAfterHit(List<string> lines)
        {
            lines.AddRange(_afterHit);
            _afterHit.Clear();
        }

        // `damageType` is null for a free strike. This comes before the damage is done.
        private void AfterApothecaryHit(Enemy enemy, int damage, string? damageType)
        {
            if (Rank("elemental_reaction") > 0 && ReactsTo(enemy, damageType) is EnemyStatus status) React(enemy, status, damage, damageType!, _afterHit);
            if (Rank("leech_draught") > 0 && LastUsed(Vials))
            {
                Companion? worst = MostHurt();
                Heal(worst, AtLeastOne(damage * ByRank("leech_draught", 0.15, 0.25)), _afterHit, healed => $"Leech Draught siphons {healed} Health to {worst?.Name ?? "you"}.");
            }
            if (_combat.LastAttack != "black_remedy") return;
            int share = AtLeastOne((double)damage / (1 + _state.Party.Count(c => c.Alive)));
            foreach (Companion? friend in Everyone()) Heal(friend, share, _afterHit, healed => Mends("Black Remedy", friend, healed));
        }

        // Weakened Host: an enemy with two of the player's statuses takes more damage.
        private double Weakened(Enemy enemy, double damage) => Rank("weakened_host") > 0 && enemy.Statuses.Count >= 2 ? JsMath.Round(damage * 1.1) : damage;

        private void React(Enemy enemy, EnemyStatus status, int damage, string damageType, List<string> lines)
        {
            string name = Text.WithThe(enemy.Template.Name);
            lines.Add($"{Text.WithThe(enemy.Template.Name, capitalize: true)}'s {status.Effect.Name} erupts into a reaction!");
            enemy.Statuses.Remove(status);
            List<Enemy> row = _combat.Living.Where(e => e.Position[0] == enemy.Position[0]).ToList();
            if (status.Effect.Id == "drenched" && damageType == "lightning")
            {
                foreach (Enemy each in row) Afflict(each, "shocked", 1);
                lines.Add("Conduction crackles across the row -- every enemy there is Shocked.");
            }
            if (status.Effect.Id == "drenched" && damageType == "frost")
            {
                Afflict(enemy, "frozen", 1);
                lines.Add($"Flash Freeze locks {name} in place -- Frozen.");
            }
            row.Remove(enemy);
            foreach (Enemy next in row.Take(Rank("chain_reaction")))
                Detonate(next, AtLeastOne(damage * ByRank("elemental_reaction", 0.2, 0.3) * 0.5), dealt => $"The reaction arcs out, striking {Text.WithThe(next.Template.Name)} for {dealt} damage.", lines);
        }

        private void Detonate(Enemy enemy, int damage, Func<int, string> line, List<string> lines)
        {
            damage = JsMath.Round(damage * _data.DamageTagMultiplier(enemy.Template, "blunt"));
            Hurt(enemy, damage, "physical");
            lines.Add(line(damage));
            if (enemy.Hp <= 0) KillOne(enemy, lines);
        }

        /// <summary>Spreading Sickness, when an enemy dies with the player's Venom.</summary>
        public void SpreadSickness(Enemy dead, List<string> lines)
        {
            if (Rank("spreading_sickness") == 0 || !(dead.Status("venom") is EnemyStatus venom)) return;
            List<Enemy> others = _combat.Living.Where(e => e != dead && e.Position[0] == dead.Position[0]).Take(Rank("spreading_sickness")).ToList();
            foreach (Enemy other in others) Pass(venom, other, venom.TurnsLeft, "Spreading Sickness");
            if (others.Count > 0) lines.Add("Spreading Sickness carries the venom to the rest of the row.");
        }

        private void Pass(EnemyStatus status, Enemy to, int turns, string source) => Afflict(to, status.Effect.Id, turns, status.Damage, status.Stacks, source: source);

        // Festering: the Venom and Corrosion of an ability last longer, and Venom adds up further.
        // But not the Corrosion from Plague Draught, which comes second.
        private void AfflictWithFestering(Enemy enemy, string id, int? turns, int damage)
        {
            int rank = id == "venom" || id == "corrosion" ? Rank("festering") : 0;
            if (rank == 0) Afflict(enemy, id, turns, damage);
            else Afflict(enemy, id, (turns ?? _data.EnemyStatuses[id].Turns) + 1, damage, maxStacks: id == "venom" ? 3 + rank : (int?)null);
        }

        // ---- Healing. Null is the player. ----

        private IEnumerable<Companion?> Everyone() => new Companion?[] { null }.Concat(_state.Party.Where(c => c.Alive)).ToList();

        // See GameState.Heal. Nothing makes a companion's healing stronger.
        private int Heal(Companion? friend, int amount, List<string> lines, Func<int, string>? line, bool always = false)
        {
            if (friend == null) return _state.Heal(amount, lines, line, always);
            int healed = friend.Heal(amount);
            if (line != null && (healed > 0 || always)) lines.Add(line(healed));
            return healed;
        }

        private double HealthLeft(Companion? friend) => friend == null ? (double)_state.Health / _state.MaxHealth : (double)friend.Health / friend.MaxHealth;

        private int MaxHealthOf(Companion? friend) => friend?.MaxHealth ?? _state.MaxHealth;

        private Buffs BuffsOf(Companion? friend) => friend?.Buffs ?? _combat.Buffs;

        // The player, when several are equally hurt.
        private Companion? MostHurt()
        {
            Companion? worst = null;
            foreach (Companion companion in _state.Party.Where(c => c.Alive)) if (HealthLeft(companion) < HealthLeft(worst)) worst = companion;
            return worst;
        }

        private int Mend(Companion? friend, double part, List<string> lines, Func<int, string> line)
        {
            double critical = HealthLeft(friend) < 0.35 ? ByRank("critical_care", 0.15, 0.25, 0.35) : 0;
            int amount = JsMath.Round(AtLeastOne(MaxHealthOf(friend) * part) * (1 + 0.05 * Rank("steady_hands")));
            amount = JsMath.Round(amount * (1 + critical));
            if (Rank(friend == null ? "self_reliant" : "attendants_instinct") > 0) amount = JsMath.Round(amount * 1.2);
            return Heal(friend, amount, lines, line, always: true);
        }

        private static string Mends(string name, Companion? friend, int healed, string also = "") =>
            $"{name}{also} mends {(friend == null ? "your own" : friend.Name + "'s")} wounds, recovering {healed} Health.";

        private void Cleanse(Companion? friend, string name, List<string> lines)
        {
            List<ActiveStatus> statuses = friend?.Statuses ?? _combat.PlayerStatuses;
            List<string> cleared = statuses.Select(s => s.Id).ToList();
            statuses.Clear();
            string whom = friend?.Name ?? "you";
            lines.Add(cleared.Count > 0 ? $"{name} clears {whom}: {string.Join(", ", cleared)}." : $"{name}, but nothing needed clearing on {whom}.");
            Bloodletting(friend, cleared, lines);
        }

        private void Bloodletting(Companion? friend, List<string> removed, List<string> lines)
        {
            if (Rank("bloodletting") == 0 || !(removed.Contains("bleed") || removed.Contains("venom"))) return;
            Heal(friend, AtLeastOne(MaxHealthOf(friend) * 0.1), lines, healed => $"Bloodletting mends {friend?.Name ?? "you"} for {healed} Health as the sickness leaves.");
        }

        // Lingering Salve, at the start of a round. Only a companion's is printed.
        private void EaseFromSalve(Companion? friend, Buff buff, List<string> lines)
        {
            if (buff.Kind != BuffKind.LingeringSalve || (friend == null && _state.Downed)) return;
            Func<int, string>? line = null;
            if (friend != null) line = healed => $"{friend.Name} eases from the lingering salve, recovering {healed} Health.";
            Heal(friend, AtLeastOne(MaxHealthOf(friend) * buff.Amount), lines, line);
        }

        // ---- Being attacked ----

        // Written as 1 - (1 - x), like the JavaScript, so that it rounds the same way.
        private double TemperedBlood(Buffs buffs) => buffs.All.Any(b => b.Tonic) ? 1 - (1 - ByRank("tempered_blood", 0.05, 0.08, 0.1)) : 0;

        private static double WardAgainst(Buffs buffs, string? damageType) =>
            buffs.Find(BuffKind.Ward) is Buff ward && ward.Element == damageType ? 1 - (1 - ward.Amount) : 0;

        /// <summary>Takes this from Temporary Health first. Returns what is left.</summary>
        private static int AbsorbFor(Companion companion, int damage, List<string> lines)
        {
            int absorbed = Math.Min(companion.TempHealth, damage);
            if (absorbed <= 0) return damage;
            companion.TempHealth -= absorbed;
            lines.Add($"{companion.Name}'s Temporary Health absorbs {absorbed} of it.");
            return damage - absorbed;
        }

        // ---- An infused weapon ----

        /// <summary>The kind of damage a companion's attacks do.</summary>
        private static string DamageTypeOf(Companion companion) => companion.Buffs.Find(BuffKind.Infused)?.Element ?? companion.Equipment.Mainhand?.DamageType ?? "blunt";

        // Resonance: a little more when the enemy is weak to the element.
        private double Resonance(Buffs buffs, string? damageType) =>
            Rank("resonance") > 0 && buffs.Find(BuffKind.Infused)?.Element == damageType && _combat.Target.Template.DmgTags.TryGetValue(damageType!, out string? tag) && tag == "weak" ? 0.05 : 0;

        // How an enemy's death is described.
        private static string StruckBy(Companion companion) => companion.Buffs.Find(BuffKind.Infused)?.Element ?? "physical";

        // Elemental Communion, which Infuse Weapon is the same as but without this.
        private void InfusedStrike(Companion? companion, Enemy enemy, int damage, List<string> lines)
        {
            string? status = BuffsOf(companion).Find(BuffKind.Infused)?.Status;
            if (status == null || damage <= 0) return;
            Afflict(enemy, status, 1);
            lines.Add($"{(companion == null ? "Your" : companion.Name + "'s")} infused strike leaves {Text.WithThe(enemy.Template.Name)} {_data.EnemyStatuses[status].Name}.");
        }

        // ---- Everything else ----

        /// <summary>The element chosen for an ability that isn't an attack.</summary>
        public string? ChosenElement { get; set; }

        // Or the ability's usual one.
        private string ElementFor(TreeAbility ability) =>
            ChosenElement != null && ability.Elements!.ContainsKey(ChosenElement) ? ChosenElement : ability.DefaultElement!;

        private static string Capitalized(string element) => char.ToUpperInvariant(element[0]) + element.Substring(1);

        // `self` is the number that belongs to the ability at its rank.
        private bool UseApothecaryTactic(TreeNode node, TreeAbility ability, int rank, double self, int turns, Companion? friend, List<string> lines)
        {
            Enemy target = _combat.Target;
            string name = Text.WithThe(target.Template.Name), whom = friend?.Name ?? "you";
            if (ability.Tonic) turns += Rank("long_brew");
            switch (node.Id)
            {
                case "mending_draught":
                case "panacea":
                    foreach (Companion? each in node.Id == "panacea" ? Everyone() : new[] { friend })
                    {
                        int mended = Mend(each, self, lines, healed => Mends(node.Name, each, healed));
                        if (node.Id == "panacea") Cleanse(each, node.Name, lines);
                        if (mended > 0 && Rank("lingering_salve") > 0) BuffsOf(each).Give(BuffKind.LingeringSalve, ByRank("lingering_salve", 0.03, 0.04, 0.05), 2);
                    }
                    return true;
                case "field_triage":
                case "benediction":
                    Cleanse(friend, node.Name, lines);
                    if (self > 0) Mend(friend, self, lines, healed => Mends(node.Name, friend, healed, " also"));
                    return true;
                case "rousing_tonic":
                case "fortify":
                case "quickening_draught":
                    BuffKind kind = node.Id == "rousing_tonic" ? BuffKind.Attack : node.Id == "fortify" ? BuffKind.Defense : BuffKind.Agility;
                    bool both = friend != null && ability.SecondDose > 0 && Rank("double_dose") >= ability.SecondDose;
                    foreach (Companion? each in both ? new[] { null, friend } : new[] { friend })
                    {
                        BuffsOf(each).Give(kind, self, turns, tonic: true);
                        lines.Add($"{node.Name} takes hold in {each?.Name ?? "you"}, for {turns} round(s).");
                    }
                    if (ability.SelfSpeed != null && friend == null) _combat.Buffs.Give(BuffKind.Speed, At(ability.SelfSpeed, rank), turns, tonic: true);
                    return true;
                case "bracing_salve":
                case "ward":
                case "jury_rigged_ward":
                    int shield = Shield(friend, self);
                    lines.Add($"{node.Name} wraps {whom} in a shimmering ward of {shield} Temporary Health.");
                    BuffsOf(friend).Give(BuffKind.BracingSalve, 0, 3 + Rank("long_brew"), tonic: true);
                    return true;
                case "elixir_of_the_unbroken":
                    foreach (Companion? each in Everyone()) BuffsOf(each).Give(BuffKind.Attack, self, turns, tonic: true);
                    foreach (Companion? each in Everyone()) BuffsOf(each).Give(BuffKind.Defense, At(ability.AlsoDefense!, rank), turns, tonic: true);
                    lines.Add($"{node.Name} surges through the party -- everyone's Attack and Defense rise for {turns} round(s).");
                    return true;
                case "bitter_cure":
                    List<ActiveStatus> carried = friend?.Statuses ?? _combat.PlayerStatuses;
                    List<ActiveStatus> moved = carried.Where(s => s.Effect.General).Take((int)self).ToList();
                    foreach (ActiveStatus status in moved)
                    {
                        carried.Remove(status);
                        int damage = status.Effect.Dot == null ? 0 : AtLeastOne(MaxHealthOf(friend) * status.Effect.Dot.PctMaxHp * status.Stacks);
                        Afflict(target, status.Id, status.TurnsLeft, damage, status.Stacks, source: node.Name);
                    }
                    lines.Add(moved.Count > 0 ? $"{node.Name} draws the sickness from {whom} and lashes it onto {name}."
                        : $"{(friend == null ? "You have" : Text.WithThe(friend.Name, capitalize: true) + " has")} nothing to cure.");
                    Bloodletting(friend, moved.Select(s => s.Id).ToList(), lines);
                    return true;
                case "pandemic":
                    List<Enemy> others = _combat.Living.Where(e => e != target).ToList();
                    foreach (Enemy other in others)
                        foreach (EnemyStatus status in target.Statuses) Pass(status, other, AtLeastOne(status.TurnsLeft * self), node.Name);
                    lines.Add(others.Count > 0 && target.Statuses.Count > 0 ? $"{node.Name} unleashes every sickness clinging to {name} across the whole enemy line."
                        : $"{Text.WithThe(target.Template.Name, capitalize: true)} carries nothing of yours to spread.");
                    return true;
                case "transfusion":
                    PayHealth(AtLeastOne(_state.MaxHealth * ability.HealthCost), lines);
                    // What makes the player's other healing stronger doesn't count here.
                    if (_state.Health > 0) Heal(friend, AtLeastOne(MaxHealthOf(friend) * self), lines, healed => Mends(node.Name, friend, healed), always: true);
                    return true;
                case "cataclysm":
                    List<Enemy> marked = _combat.Living.Where(e => e.Statuses.Exists(s => Array.IndexOf(Reactive, s.Effect.DamageType) >= 0)).ToList();
                    foreach (Enemy enemy in marked)
                    {
                        EnemyStatus primed = enemy.Statuses.Find(s => Array.IndexOf(Reactive, s.Effect.DamageType) >= 0)!;
                        enemy.Statuses.Remove(primed);
                        Detonate(enemy, AtLeastOne(SpellMagic * self), damage => $"{Text.WithThe(enemy.Template.Name, capitalize: true)}'s {primed.Effect.Name} detonates for {damage} damage.", lines);
                    }
                    if (marked.Count == 0) lines.Add("Nothing out there is primed to react.");
                    return true;
                case "infuse_weapon":
                    string element = ElementFor(ability);
                    BuffsOf(friend).Replace(new Buff(BuffKind.Infused, self, turns, element: element));
                    lines.Add($"{(friend == null ? "Your" : friend.Name + "'s")} weapon hums with infused {Capitalized(element)}, for {turns} round(s).");
                    return true;
                case "elemental_ward":
                    element = ElementFor(ability);
                    BuffsOf(friend).Give(BuffKind.Ward, self, turns, element: element);
                    lines.Add($"A ward of {Capitalized(element)} settles over {whom}, for {turns} round(s).");
                    return true;
                case "elemental_communion":
                    element = ElementFor(ability);
                    foreach (Companion? each in Everyone()) BuffsOf(each).Replace(new Buff(BuffKind.Infused, self, turns, element: element, status: ability.Elements![element]));
                    lines.Add($"{node.Name} infuses the whole party with {Capitalized(element)}, for {turns} round(s).");
                    return true;
                default:
                    return UseMageTactic(node, ability, rank, self, turns, friend, lines);
            }
        }
    }
}
