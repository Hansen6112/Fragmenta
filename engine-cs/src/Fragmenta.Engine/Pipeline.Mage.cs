using System;
using System.Collections.Generic;
using System.Linq;

namespace Fragmenta.Engine
{
    // What only the Mage's ability trees do in a fight, and what using two
    // elements after each other does (js/data/synergy.js).
    //
    // Left out because the JavaScript game doesn't do anything with it either:
    // - Unmaking never does more damage to an enemy whose ability isn't ready: the
    //   calculation of a spell isn't told which ability it is (`rollPlayerDamageCoreForPipeline`).
    //   It doesn't make that ability wait longer either, because the JavaScript looks for it
    //   in a copy of the enemy (`raiseTargetCooldownIfAny`).
    // - Two elements that stun together don't stun: nothing reads `enemyStunned`.
    internal sealed partial class Pipeline
    {
        // JAVASCRIPT BUG, copied: the player can't change this. It is always the element they
        // started with, except during Twinned Cast (nothing calls `switchActiveElement`).
        private string? ActiveElement => _switchedTo ?? _state.Element;

        private string? _switchedTo;

        // "divine" isn't an element with an ability of its own.
        private string DamageTypeOf(string element) => _data.Elements.TryGetValue(element, out Element? known) ? known.DamageType : element;

        private string NameOf(string element) => _data.Elements.TryGetValue(element, out Element? known) ? known.Name : _state.Attuned!.Name;

        // What a basic attack is made of: either element, if there are two.
        private string? PickElement() => _state.SecondElement == null ? _state.Element : _rng.Index(2) == 0 ? _state.Element : _state.SecondElement;

        private string SpellLine(string line, Enemy enemy)
        {
            if (ActiveElement == null || line.IndexOf('{') < 0) return Text.About(line, enemy);
            line = line.Replace("{primary}", NameOf(_state.FirstElement!)).Replace("{secondary}", NameOf(_state.SecondElement ?? _state.FirstElement!)).Replace("{element}", NameOf(ActiveElement));
            return Text.About(line.Contains("{verb}") ? line.Replace("{verb}", _data.Elements[ActiveElement].Verb) : line, enemy);
        }

        // ---- Attacks ----

        private void BasicSpell(Enemy target, string element, List<string> lines)
        {
            int more = Rank("spellstrike") > 0 ? JsMath.Round(PlayerAtk * 0.75) : 0;
            int damage = RollSpellDamage(target, DamageTypeOf(element), new BonusesUsed(), 1, more);
            if (_combat.IsAvatar) damage = AtLeastOne(damage * (1 + ByRank("elemental_avatar", 0.2, 0.3)));
            AfterDamageRoll(damage);
            damage += FromUnifiedTheory;
            _basicDamage = damage;
            Hurt(target, damage, element);
            lines.Add($"{Text.About(_data.Elements[element].Verb, target)} for {damage} damage.");
            if (target.Hp <= 0) return;
            if (Rank("arc_edge") > 0 || _combat.IsAvatar) ElementAnswers(target, damage, _combat.IsAvatar ? 1 : ByRank("arc_edge", 0.15, 0.25), 1, lines);
        }

        // Twinned Cast: one spell of each element. If the first kills, the other goes for the next enemy.
        private bool TwinSpells(TreeAttack attack, Swing swing, List<string> lines)
        {
            bool hit = false;
            // JAVASCRIPT BUG, not copied: using it before choosing a second element stops the
            // JavaScript with an error. Here it uses the first one twice.
            foreach (string element in new[] { _state.FirstElement!, _state.SecondElement ?? _state.FirstElement! })
            {
                if (_state.Combat == null || _combat.Target.Hp <= 0) break;
                _switchedTo = element;
                Enemy target = _combat.Target;
                if (PlayerHits(target))
                {
                    hit = true;
                    Strike(target, swing.With(swing.Magic!.Value, DamageTypeOf(element)), damage => SpellLine(attack.HitLine, target), lines);
                }
                else lines.Add(SpellLine(attack.MissLine, target));
            }
            _switchedTo = null;
            return hit;
        }

        // What comes with a spell from a tree that hurt someone without killing them.
        private void SpellHits(TreeAttack attack, Enemy enemy, int damage, List<string> lines)
        {
            if (attack.ShieldFrom != null && Rank("warded_strikes") > 0) GainShield(JsMath.Round(damage * At(attack.ShieldFrom, Rank("warded_strikes"))));
            if (attack.ElementHits != null) AnswerWithElement(attack, enemy, damage, lines);
            OldMagicAnswers(attack, enemy, damage, lines);
        }

        private void AnswerWithElement(TreeAttack attack, Enemy enemy, int damage, List<string> lines)
        {
            bool surely = attack.ElementHitsSurely != null && Rank(attack.ElementHitsSurely.Node) >= attack.ElementHitsSurely.Rank;
            ElementAnswers(enemy, damage, surely ? 1 : attack.ElementHits!.Value, attack.ElementTurns, lines);
        }

        // JAVASCRIPT BUG, copied: what happens to an enemy always happens to the one the player faces,
        // although a spell can hit others and the text names those (`activeEnemySlot` in `fireOnHit` and the rest).
        private void ElementAnswers(Enemy enemy, int damage, double chance, double longer, List<string> lines)
        {
            if (_rng.Next() < chance) Answer(ActiveElement!);
            if (_combat.HandTurns > 0 && _state.SecondElement != null) Answer(ActiveElement == _state.FirstElement ? _state.SecondElement : _state.FirstElement!);

            void Answer(string element)
            {
                if (_data.Elements.TryGetValue(element, out Element? known)) ElementHits(element, _combat.Target, $"{Text.About(known.Verb, enemy)} for {damage} damage", damage, lines, longer);
            }
        }

        private double Duress
        {
            get
            {
                double left = (double)_state.Health / _state.MaxHealth;
                return left <= 0.25 ? ByRank("duress", 0.12, 0.2) : left <= 0.5 ? ByRank("duress", 0.06, 0.1) : 0;
            }
        }

        private void AddMageBonuses(Enemy enemy, bool isSpell, string? damageType, Action<double> add)
        {
            if (enemy.Template.DmgTags.TryGetValue(DamageTypeOf(ActiveElement!), out string? tag) && tag == "weak") add(ByRank("exploit_attunement", 0.1, 0.15, 0.2));
            if (isSpell && _combat.HandTurns > 0) add(ByRank("hand_of_the_kabal", 0.15, 0.25));
            if (damageType == "necrotic") add(0.05 * Rank("grave_learning"));
            if (enemy.UsedAbility) add(0.1 * Rank("kabal_writ"));
            if (enemy.Template.Actives.Exists(id => _data.Abilities[id].DamageType != "inherit" && IsMagical(_data.Abilities[id].DamageType))) add(ByRank("mage_hunter", 0.1, 0.2));
        }

        private bool IsMagical(string? damageType) => damageType != null && (_data.DamageFamilies[damageType] == "elemental" || _data.DamageFamilies[damageType] == "metaphysical");

        // ---- Enemies' abilities ----

        private static void Delay(Enemy enemy, string ability, int rounds) => enemy.Cooldowns[ability] = (enemy.Cooldowns.TryGetValue(ability, out int left) ? left : 0) + rounds;

        // JAVASCRIPT BUG, copied: it is meant to make them wait longer, but the numbers are
        // added to a copy of the enemy (`raiseTargetCooldownsOnHit`).
        private static void Suppress(Enemy enemy, List<string> lines)
        {
            if (enemy.Template.Actives.Count > 0) lines.Add($"{Text.WithThe(enemy.Template.Name)}'s readiness falters under the suppression.");
        }

        // The last thing it gave itself, or all of them.
        // JAVASCRIPT BUG, copied: only its end is taken away, so what it did to the enemy's stats
        // stays for the rest of the fight (`removeEnemySelfBuff`). No ported enemy gives itself
        // anything good, only less Defense for Committed Assault.
        private void Dispel(string name, bool all, List<string> lines)
        {
            List<SelfDebuff> gave = _combat.Target.SelfDebuffs;
            string enemy = _combat.Target.Template.Name;
            if (gave.Count == 0)
            {
                lines.Add($"{Text.WithThe(enemy, capitalize: true)} has no active self-buff to strip away.");
                return;
            }
            int first = all ? 0 : gave.Count - 1;
            _combat.Target.Dispelled += gave.Skip(first).Sum(d => d.Def);
            gave.RemoveRange(first, gave.Count - first);
            lines.Add(all ? $"{name} tears every active self-buff from {Text.WithThe(enemy)}." : $"{name} strips a self-buff from {Text.WithThe(enemy)}.");
            if (Rank("siphon_ward") == 0) return;
            int amount = AtLeastOne(_state.MaxHealth * ByRank("siphon_ward", 0.1, 0.15) * BarrierStrength);
            GainShield(amount);
            lines.Add($"Siphon Ward wraps you in {amount} Temporary Health.");
        }

        // Counterspell. The ability is used up, but nobody is attacked.
        private void Unravel(Enemy enemy, EnemyAbility ability, List<string> lines)
        {
            _combat.Counterspell = false;
            lines.Add($"Counterspell unravels {Text.WithThe(enemy.Template.Name)}'s {ability.Name} before it ever takes shape.");
            if (Rank("reflective_counter") == 0) return;
            int damage = AtLeastOne(AbilityPower(EnemyAtk(enemy), ability, null) * ByRank("reflective_counter", 0.5, 0.8));
            Hurt(enemy, damage, "physical");
            lines.Add($"Reflective Counter turns the cancelled casting back on {Text.WithThe(enemy.Template.Name)} for {damage} damage.");
            if (enemy.Hp <= 0) KillOne(enemy, lines);
        }

        // ---- Temporary Health ----

        private double BarrierStrength => 1 + ByRank("steady_will", 0.1, 0.2, 0.3);

        private void GainShield(int amount) => _combat.TempHealth = Math.Max(_combat.TempHealth, amount);

        // Null is the player. Returns how much it is.
        private int Shield(Companion? friend, double part)
        {
            int amount = AtLeastOne(MaxHealthOf(friend) * part * BarrierStrength);
            if (friend == null)
            {
                GainShield(amount);
                _combat.Warded = true;
            }
            else
            {
                friend.TempHealth = Math.Max(friend.TempHealth, amount);
                friend.Warded = true;
            }
            return amount;
        }

        /// <summary>Self-Ward, when a fight starts.</summary>
        public void WeaveSelfWard(List<string> lines)
        {
            if (Rank("self_ward") == 0) return;
            GainShield(JsMath.Round(_state.MaxHealth * ByRank("self_ward", 0.1, 0.15)));
            lines.Add("A ward you wove before the fight even began settles over you.");
        }

        // Retaliating Ward, when a hit breaks what Ward or Sanctum gave. Returns whether it did anything.
        private bool LashBack(Enemy attacker, List<string> lines)
        {
            if (Rank("retaliating_ward") == 0) return false;
            int damage = AtLeastOne(_state.Magic * ByRank("retaliating_ward", 0.4, 0.6, 0.8));
            Hurt(attacker, damage, "physical");
            lines.Add($"Your shattered ward lashes back at {Text.WithThe(attacker.Template.Name)} for {damage} damage.");
            if (attacker.Hp <= 0) KillOne(attacker, lines);
            return true;
        }

        // ---- Two elements after each other ----

        // The other element, when the last elemental ability was of that one.
        private string? ElementBefore(string id)
        {
            string?[] known = { _state.FirstElement, _state.SecondElement };
            if (Array.IndexOf(known, id) < 0) return null;
            string? before = _combat.LastCast;
            // River Harmony: every one counts as coming after the other.
            if (Has("river_harmony") && (before == null || before == id)) before = Array.Find(known, e => e != null && e != id);
            return before != null && before != id && Array.IndexOf(known, before) >= 0 ? before : null;
        }

        private static string Pair(string a, string b) => string.CompareOrdinal(a, b) < 0 ? $"{a}+{b}" : $"{b}+{a}";

        private double TogetherMultiplier(string id, string other) => Pair(id, other) switch
        {
            "fire+water" or "acid+fire" => 1.15,
            "air+fire" or "earth+fire" or "acid+earth" or "air+transportation" => 1.1,
            "lightning+water" => 1.25,
            "earth+water" => 1.05,
            "force+transportation" => 1.3,
            "force+lightning" => 1.2,
            _ => HasSet("prekabal_generic_synergy_140") ? 1.4 : 1.25,
        };

        // After a miss as well.
        private void Together(string id, string other, Enemy enemy, List<string> lines)
        {
            string name = Text.WithThe(enemy.Template.Name);
            switch (Pair(id, other))
            {
                case "fire+water":
                    _combat.EvasionTurns = Math.Max(_combat.EvasionTurns, 2);
                    lines.Add($"Fire and water collide into a wall of scalding steam — {name} can barely track you through it.");
                    break;
                case "air+fire":
                    if (enemy.Status("burning") is EnemyStatus burning)
                    {
                        burning.Damage = JsMath.Round(burning.Damage * 1.5);
                        burning.TurnsLeft = Math.Max(burning.TurnsLeft, 2) + 1;
                    }
                    else Ignite(3);
                    lines.Add("The wind catches the flame and it roars up into a wildfire.");
                    break;
                case "acid+fire":
                    if (enemy.Status("burning") == null) Ignite(2);
                    enemy.Eroded += 3;
                    lines.Add($"Flame and acid fuse — {name} burns and dissolves at once.");
                    break;
                case "earth+fire":
                    if (enemy.Status("burning") == null) Ignite(2);
                    _combat.DefenseBuffTurns = Math.Max(_combat.DefenseBuffTurns, 2);
                    _combat.DefenseBuff = Math.Max(_combat.DefenseBuff, Math.Max(2, JsMath.Round(_state.Magic / 4.0)));
                    lines.Add("Molten rock sheathes you as it sheathes them — armor and injury from the same casting.");
                    break;
                case "lightning+water":
                    lines.Add($"The water carries the charge through every part of {name} at once.");
                    break;
                case "earth+water":
                    enemy.Disrupted += 3;
                    lines.Add($"The ground turns to mud and swallows {name}'s footing.");
                    break;
                case "acid+earth":
                    enemy.Eroded += 5;
                    lines.Add($"Stone and acid together — {name}'s defenses erode like a cliff face.");
                    break;
                case "force+transportation":
                    lines.Add($"You arrive already swinging — {name} is hit before it registers you've moved.");
                    break;
                case "force+lightning":
                    lines.Add($"Sound and force arrive on top of each other — {name} reels from both.");
                    break;
                case "air+transportation":
                    _combat.EvasionTurns = Math.Max(_combat.EvasionTurns, 3);
                    lines.Add("You're already somewhere else by the time the air finishes moving.");
                    break;
                default:
                    // JAVASCRIPT BUG, not copied: with River Harmony and divine magic this stops the
                    // JavaScript with an error (`genericSynergy`).
                    lines.Add($"Your mastery of {NameOf(id)} and {NameOf(other)} resonates — this cast lands harder.");
                    break;
            }

            void Ignite(int turns) => enemy.Give(new EnemyStatus(_data.EnemyStatuses["burning"], turns) { Damage = Math.Max(1, JsMath.Round(_state.Magic / 5.0)) });
        }

        // ---- Everything else ----

        // `self` is the number that belongs to the ability at its rank.
        private bool UseMageTactic(TreeNode node, TreeAbility ability, int rank, double self, int turns, Companion? friend, List<string> lines)
        {
            string whom = friend?.Name ?? "you";
            switch (node.Id)
            {
                case "elemental_skin":
                    BuffsOf(friend).Give(BuffKind.Defense, self, turns);
                    lines.Add($"{node.Name} takes hold in {whom}, for {turns} round(s).");
                    BuffsOf(friend).Give(BuffKind.Ward, At(ability.Ward!, rank), turns, element: DamageTypeOf(ActiveElement!));
                    lines.Add($"A ward of {NameOf(ActiveElement!)} settles over {whom}, for {turns} round(s).");
                    return true;
                case "dispel":
                    Dispel(node.Name, rank > 1, lines);
                    return true;
                case "sanctum":
                case "null_field":
                    GiveParty(node.Id == "sanctum" ? BuffKind.TakesLess : BuffKind.NullField, self, At(ability.Allies!, rank), turns, 0);
                    lines.Add($"{node.Name} braces the party -- you take {Percent(self)}% less damage, your allies {Percent(At(ability.Allies!, rank))}% less, for {turns} round(s).");
                    if (ability.Barrier == null) return true;
                    foreach (Companion? each in Everyone()) Shield(each, At(ability.Barrier, rank));
                    lines.Add($"{node.Name} wraps the whole party in shimmering wards of Temporary Health.");
                    return true;
                case "counterspell":
                    _combat.Counterspell = true;
                    lines.Add($"{node.Name} wreathes your senses -- the next enemy ability aimed at your party will be unraveled before it lands.");
                    return true;
                case "hand_of_the_kabal":
                    _combat.HandTurns = turns;
                    lines.Add($"Both elements blaze through your hands — for {turns} round(s), every spell carries both riders and deals {(rank == 1 ? 15 : 25)}% more damage.");
                    return true;
                case "elemental_avatar":
                    _combat.IsAvatar = true;
                    lines.Add($"Your blade becomes an extension of the primary element — for {turns} round(s), every basic attack carries your rider and deals {(rank == 1 ? 20 : 30)}% more damage.");
                    return true;
                case "overreach":
                    if (_rng.Next() < ability.Chance)
                    {
                        int cost = AtLeastOne(_state.Health * ability.HealthCost);
                        PayHealth(cost, lines);
                        if (_state.Combat == null || _state.Health <= 0) return true;
                        lines.Add($"{node.Name} overdraws your own power -- it burns for {cost} Health.");
                    }
                    _combat.NextAttack = self;
                    lines.Add($"{node.Name} charges your next spell to strike harder.");
                    return true;
                case "bastion_of_the_rivers":
                    _combat.TauntTurns = turns;
                    lines.Add($"Every enemy's attention locks onto you -- {node.Name} forces the whole pack to target you for {turns} round(s).");
                    double barrier = At(ability.Barrier!, rank);
                    GainShield(JsMath.Round(_state.MaxHealth * barrier));
                    _combat.Buffs.Replace(new Buff(BuffKind.RiverLight, barrier, turns));
                    lines.Add($"A barrier of river-light settles over you -- it renews itself for {turns} more round(s).");
                    return true;
                case "edict_of_silence":
                    foreach (Enemy enemy in _combat.Living) foreach (string id in enemy.Template.Actives) Delay(enemy, id, (int)self);
                    lines.Add(_combat.Living.Any(e => e.Template.Actives.Count > 0) ? $"{node.Name} unravels every enemy's readiness at once." : $"{node.Name} finds nothing left to delay.");
                    return true;
                default:
                    return UseBruiseTactic(node, self, turns, lines) || UseSummonerTactic(node, ability, rank, self, lines);
            }
        }
    }
}
