using System;
using System.Collections.Generic;
using System.Linq;

namespace Fragmenta.Engine
{
    // What the twelve Divine Regalia and their pieces do in a fight
    // (js/data/sets.js, js/data/effects.js, js/data/modifiers.js).
    //
    // Left out because the JavaScript game doesn't do anything with it either: Perfected Craft.
    // Blessing of Insight also names what an enemy's element is weak to, but no enemy that is
    // ported has an element. Companions can't wear any of this yet: see Equipment.
    internal sealed partial class Pipeline
    {
        /// <summary>The player's Magic for the damage of a spell. Everything else uses it without what a fight adds.</summary>
        private int SpellMagic =>
            _state.Magic + (_combat.MagicBuffTurns > 0 ? _combat.MagicBuff : 0) + _state.Scaled(_combat.MagicFromRegalia + ExpandingMind);

        // A fifth of the Knowledge above 50.
        private int ExpandingMind => Has("expanding_mind") ? (int)Math.Floor(Math.Max(0, _state.Knowledge + _combat.KnowledgeFromRegalia - 50) / 5.0) : 0;

        // ---- Healing ----

        /// <summary>For the healing that gear calls being healed: an ability, a potion or a companion. It can also wash a status away.</summary>
        public int Tend(int amount, List<string> lines, Func<int, string> line, bool always = false)
        {
            int healed = _state.Heal(amount, lines, line, always);
            if (healed <= 0) return healed;
            if (_combat.Is(DivineAvatar.Devotion))
            {
                int more = _state.Strengthened(_state.Scaled(5));
                _combat.Strengthen(2, more, more, more);
            }
            if (!Has("cleansing_current") || _combat.PlayerStatuses.Count == 0) return healed;
            ActiveStatus washed = _combat.PlayerStatuses[_rng.Index(_combat.PlayerStatuses.Count)];
            _combat.PlayerStatuses.Remove(washed);
            lines.Add($"Cleansing Current washes away {washed.Effect.Name}.");
            if (!Has("calm_waters")) return healed;
            _combat.CalmWaters = Math.Min(12, _combat.CalmWaters + 4);
            _combat.CalmWatersTurns = 2;
            lines.Add($"Calm Waters settles over you — +{_state.Scaled(4)} Defense, +{_state.Scaled(4)} Magic for 2 rounds.");
            return healed;
        }

        private void HealPart(double part, List<string> lines, Func<int, string> line) => _state.Heal((int)Math.Ceiling(_state.MaxHealth * part), lines, line);

        // ---- When a fight starts ----

        public void BlessingOfTheTide(List<string> lines)
        {
            if (HasSet("blessing_of_the_tide")) HealPart(0.1, lines, healed => $"Blessing of the Tide mends you for {healed} health.");
        }

        public void StartToBloom()
        {
            if (!Has("endless_bloom")) return;
            _combat.BloomTurns = _state.LastsFor(5);
            _combat.BloomHealing = (int)Math.Ceiling(_state.MaxHealth * 0.05);
        }

        // ---- When a round starts ----

        /// <summary>How much every cooldown goes down by.</summary>
        public int CooldownStep =>
            _combat.Is(DivineAvatar.Freedom) || _combat.Is(DivineAvatar.Creation) || (HasSet("blessing_of_the_hour") && (_combat.Round + 1) % 4 == 0) ? 2 : 1;

        /// <summary>Before anything happens to the enemies.</summary>
        public void StartRegaliaRound(List<string> lines)
        {
            _combat.NextRegaliaRound();
            if (Has("battle_tempered")) _combat.BattleTempered = Math.Min(10, _combat.BattleTempered + 1);
            if (Has("unwavering_devotion")) _combat.UnwaveringDevotion = Math.Min(10, _combat.UnwaveringDevotion + 1);
            if (!Has("winds_of_change")) return;
            _combat.Winds = _rng.Index(4);
            lines.Add($"Winds of Change shifts — +6 {new[] { "Attack", "Defense", "Magic", "Knowledge" }[_combat.Winds.Value]} this round.");
            TwistFate(lines);
        }

        /// <summary>Before the round is counted.</summary>
        public void HealAsRoundStarts(List<string> lines)
        {
            if (_combat.BloomTurns > 0)
            {
                _combat.BloomTurns -= 1;
                _state.HealOrSayNothing(_combat.BloomHealing, lines, healed => $"Endless Bloom mends you for {healed} health.");
            }
            if (HasSet("blessing_of_renewal")) HealPart(0.03, lines, healed => $"Blessing of Renewal mends you for {healed} health.");
        }

        /// <summary>After the round is counted.</summary>
        public void FinishStartingRound(List<string> lines)
        {
            if (_combat.Round % 3 == 0)
            {
                if (Has("lasting_foundation")) HealPart(0.1, lines, healed => $"Lasting Foundation mends you for {healed} health.");
                if (Has("work_refines")) _combat.WorkRefines = Math.Min(20, _combat.WorkRefines + 2);
            }
            if (Has("flowing_waters")) HealPart(0.03, lines, healed => $"Flowing Waters mends you for {healed} health.");
            if (_combat.Round % 2 == 0 && Has("patient_current")) EaseOne("Patient Current", lines);
            if (_combat.Is(DivineAvatar.Renewal)) HealPart(0.1, lines, healed => $"Avatar of Renewal mends you for {healed} health.");
        }

        // One ability that is recovering, at random.
        private void EaseOne(string why, List<string> lines)
        {
            List<string> cooling = _combat.Cooldowns.Where(c => c.Value > 0).Select(c => c.Key).ToList();
            if (cooling.Count == 0) return;
            string id = cooling[_rng.Index(cooling.Count)];
            _combat.Cooldowns[id] -= 1;
            lines.Add($"{why} eases {AbilityName(id)}'s recovery by a turn.");
        }

        private string AbilityName(string id) =>
            _data.Elements.TryGetValue(id, out Element? element) ? element.Ability : _data.Trees.Values.SelectMany(t => t).SelectMany(t => t.Nodes).First(n => n.Id == id).Name;

        // Twist of Fate, whenever luck is on the player's side.
        private void TwistFate(List<string> lines)
        {
            if (!HasSet("twist_of_fate")) return;
            _state.HealOrSayNothing((int)Math.Ceiling(_state.MaxHealth * 0.05), lines, healed => $"Twist of Fate mends you for {healed} health.");
            EaseOne("Twist of Fate", lines);
        }

        // ---- When the player uses something ----

        /// <summary>
        /// Once the player gets to act. `id` is what they use and `kind` is "attack", "elemental" or "tactic".
        /// </summary>
        public void Acts(string id, string kind, List<string> lines)
        {
            Study(id, lines);
            if (Has("wanderers_reward"))
            {
                if (!_combat.RecentActions.Contains(id))
                {
                    int turns = _state.LastsFor(2), more = _state.Strengthened(_state.Scaled(4));
                    _combat.Strengthen(turns, attack: more, magic: more);
                    lines.Add($"Wanderer's Reward — new ground, new strength; +{_state.Scaled(4)} Attack, +{_state.Scaled(4)} Magic for {Rounds(turns)} rounds.");
                }
                Remember(_combat.RecentActions, id, 2);
            }

            bool changed = _combat.ActionKinds.Count > 0 && _combat.ActionKinds[_combat.ActionKinds.Count - 1] != kind;
            if (changed && Has("momentum_unbound") && _combat.MomentumUnbound < 6)
            {
                _combat.MomentumUnbound += 1;
                lines.Add($"Momentum Unbound builds — the shift in rhythm adds +5% damage (now +{_combat.MomentumUnbound * 5}%).");
            }
            Remember(_combat.ActionKinds, kind, 3);
            _combat.PressAdvance(_state, attacking: kind == "attack");
            if (HasSet("ever_forward") && _combat.ActionKinds.Distinct().Count() == 3)
            {
                int turns = _state.LastsFor(3), more = _state.Strengthened(_state.Scaled(10));
                _combat.Strengthen(turns, attack: more, magic: more);
                lines.Add($"Ever Forward — three strides, three shapes; +{_state.Scaled(10)} Attack, +{_state.Scaled(10)} Magic for {Rounds(turns)} rounds.");
            }
        }

        private void Study(string id, List<string> lines)
        {
            if (!Has("endless_study") || _combat.EndlessStudy >= 20 || !_combat.Studied.Add(id)) return;
            _combat.EndlessStudy += 2;
            lines.Add($"Endless Study — a new technique, understood; +{_state.Scaled(2)} Magic (now +{_state.Scaled(_combat.EndlessStudy)}).");
        }

        /// <summary>Before Acts, for an element's ability.</summary>
        // JAVASCRIPT BUG, copied: the first one in a fight counts twice for Endless Study and Perfect Memory,
        // once without a name (`runOnActionUsed` in `useElementAbility`).
        // JAVASCRIPT BUG, not copied: the same mistake stops the game for whoever wears Wanderer's
        // Reward, or has Ever Forward and did three different things before.
        public void CastsWithoutName(List<string> lines)
        {
            Study("", lines);
            Memorize("", lines);
        }

        // See LastsFor.
        private string Rounds(int turns) => HasSet("blessing_of_creation") ? "1.25" : turns.ToString();

        private static void Remember(List<string> last, string next, int howMany)
        {
            last.Add(next);
            if (last.Count > howMany) last.RemoveAt(0);
        }

        /// <summary>Perfect Memory: an ability, but not a plain attack, for the first time.</summary>
        public void Memorize(string id, List<string> lines)
        {
            if (!Has("perfect_memory") || _combat.PerfectMemory >= 8 || !_combat.Memorized.Add(id)) return;
            _combat.PerfectMemory += 1;
            lines.Add($"Perfect Memory — a new technique, remembered; +1 Magic (now +{_combat.PerfectMemory}).");
        }

        /// <summary>Every fourth round.</summary>
        public bool BorrowsSeconds => Has("borrowed_seconds") && _combat.Round > 0 && _combat.Round % 4 == 0;

        // A plain attack has no cooldown, so it does more damage instead.
        private int WithBorrowedSeconds(int damage, BonusesUsed used) =>
            _combat.LastAttack == "basic_attack" && BorrowsSeconds ? JsMath.Round(damage * (1 + used.Take(BonusKind.Burst, 1.15 - 1, _data.DamageBonusCaps))) : damage;

        /// <summary>Universal Understanding: using one element's ability makes the other recover.</summary>
        public void EaseOtherElement(string used, List<string> lines)
        {
            if (!HasSet("universal_understanding")) return;
            List<string> others = new[] { _state.FirstElement, _state.SecondElement }.Where(e => e != null && e != used && _combat.Cooldowns.TryGetValue(e, out int left) && left > 0).Select(e => e!).ToList();
            if (others.Count == 0) return;
            string other = others[_rng.Index(others.Count)];
            _combat.Cooldowns[other] = Math.Max(0, _combat.Cooldowns[other] - 2);
            lines.Add($"Universal Understanding — the insight carries over; {_data.Elements[other].Ability}'s cooldown eases.");
        }

        // ---- The player hits ----

        private double IgnoredByRegalia =>
            _combat.Round > 0 && _combat.Round % 3 == 0 ? (Has("foreseen_strike") ? 1 - 0.5 : 0) + (HasSet("commanding_presence") ? 1 : 0) : 0;

        // Loaded Dice and Avatar of Chaos. This has no limit.
        private double Luck()
        {
            double luck = 1;
            if (Has("loaded_dice") && _rng.Next() < 0.2)
            {
                bool good = _rng.Next() < 0.5;
                if (good) TwistFate(new List<string>()); // Nothing is said about it.
                luck = good ? 2 : 0.5;
            }
            if (_combat.Is(DivineAvatar.Chaos)) luck *= 0.75 + _rng.Next();
            return luck;
        }

        private void GrowFromHit(bool spell, bool critical)
        {
            if (_combat.Is(DivineAvatar.Creation))
            {
                if (spell) _combat.CreatedMagic += 2;
                else _combat.CreatedAttack += 2;
            }
            if (Has("tempered_steel")) _combat.TemperedSteel = Math.Min(15, _combat.TemperedSteel + 1);
            if (Has("worthy_challenge")) _combat.WorthyChallenge = Math.Min(10, _combat.WorthyChallenge + 1);
            _combat.ThreadsPulled = false;
            _combat.EnemyActedFirst = false;
            if (!critical) return;
            if (HasSet("blessing_of_fortune")) _combat.Fortune = Math.Min(5, _combat.Fortune + 1);
            if (!_combat.Is(DivineAvatar.Chaos)) return;
            int stat = _rng.Index(4);
            _combat.Chaos[stat] = Math.Min(30, _combat.Chaos[stat] + 10);
        }

        // ---- Being attacked ----

        /// <summary>Reinforced counts every attack by the same enemy.</summary>
        private void CountAttack(Enemy enemy)
        {
            if (!Has("reinforced")) return;
            enemy.AttacksOnPlayer += 1;
            if (enemy.AttacksOnPlayer % 3 == 0) _combat.Reinforced = Math.Min(20, _combat.Reinforced + 2);
        }

        private bool TimelesslyGuarded()
        {
            if (!Has("timeless_guard") || _combat.TimelessGuardCooldown > 0) return false;
            _combat.TimelessGuardCooldown = 3;
            return true;
        }

        // Blessing of Freedom heals whenever an attack is slipped past. Not every miss is that.
        private void Evaded(List<string> lines)
        {
            if (HasSet("blessing_of_freedom")) HealPart(0.05, lines, healed => $"Blessing of Freedom mends you for {healed} health.");
        }

        private int HoldUnbroken(int damage)
        {
            if (!Has("unbroken_line")) return damage;
            int left = _combat.UnbrokenTurns > 0 ? JsMath.Round(damage * 0.75) : damage;
            if (damage > 0 && ++_combat.UnbrokenHits >= 3)
            {
                _combat.UnbrokenHits = 0;
                _combat.UnbrokenTurns = _state.LastsFor(2);
            }
            return left;
        }

        // Before the trees in the order, and after them. Each is a part of the damage.
        private double PreparedFor()
        {
            double less = 0;
            if (Has("prepared_response") && !_combat.UsedUp.Add("prepared_response")) less += 1 - 0.75;
            if (Has("calming_presence") && _combat.Round > 0 && _combat.Round <= 3) less += 1 - 0.9;
            return less;
        }

        private double ShieldedBy(int damage)
        {
            double less = 0;
            if (_combat.Is(DivineAvatar.Devotion)) less += 1 - 0.65;
            if (HasSet("blessing_of_stone") && _state.Health > _state.MaxHealth * 0.5) less += 1 - 0.85;
            if (_combat.Is(DivineAvatar.Endurance)) less += 1 - 0.5;
            if (_combat.Is(DivineAvatar.Renewal)) less += 1 - 0.7;
            // JAVASCRIPT BUG, copied: Adaptive Tide never lowers damage. What it counts is not where it
            // is read (`adaptiveTideGrowth`).
            if (Has("shared_burden") && damage > _state.MaxHealth * 0.3 && _combat.UsedUp.Add("shared_burden")) less += 1 - 0.6;
            return less;
        }

        private int StopAtWall(int damage)
        {
            int most = JsMath.Round(_state.MaxHealth * 0.25);
            if (!Has("unyielding_wall") || _combat.UnyieldingWallCooldown > 0 || damage <= most) return damage;
            _combat.UnyieldingWallCooldown = 3;
            return most;
        }

        private void GrowFromDamage()
        {
            if (HasSet("walls_endure")) _combat.WallsEndure = Math.Min(20, _combat.WallsEndure + 1);
            if (_combat.Is(DivineAvatar.Endurance)) _combat.EnduranceStacks = Math.Min(20, _combat.EnduranceStacks + 2);
        }

        /// <summary>Whether gear keeps a status away from the player.</summary>
        private bool TurnsAside(StatusEffect effect, List<string> lines)
        {
            // JAVASCRIPT BUG, copied: Fortune's Favor gives the Defense of Ordered Mind without it (`applyPlayerStatus`).
            if (Has("fortunes_favor") && _rng.Next() < 0.35)
            {
                _combat.OrderedMind = Math.Min(12, _combat.OrderedMind + 2);
                lines.Add($"Fortune's Favor lets {effect.Name} simply fail to take hold.");
                return true;
            }
            if (!Has("natures_persistence") || effect.Debuff == null || effect.Dot != null || !_combat.UsedUp.Add("natures_persistence")) return false;
            if (Has("ordered_mind")) _combat.OrderedMind = Math.Min(12, _combat.OrderedMind + 2);
            lines.Add($"Nature's Persistence shrugs off {effect.Name} entirely.");
            return true;
        }

        // ---- After the others have acted ----

        private bool IsUnder(double part) => _state.Health > 0 && _state.Health < _state.MaxHealth * part;

        private bool OnceWith(bool worn, string id) => worn && _combat.UsedUp.Add(id);

        /// <summary>Everything that answers low Health, each once a fight.</summary>
        public void AnswerLowHealth(List<string> lines)
        {
            if (_state.Combat == null) return;
            // Decided before any of them heals.
            bool blooms = IsUnder(0.25) && OnceWith(HasSet("avatar_of_bloom"), "avatar_of_bloom");
            bool isLoved = IsUnder(0.2) && OnceWith(Has("love_endures"), "love_endures");
            HoldTheLine(lines);
            if (IsUnder(0.5) && OnceWith(Has("rooted_resolve"), "rooted_resolve"))
            {
                _combat.Strengthen(_state.LastsFor(3), defense: _state.Strengthened(_state.Scaled(8)));
                lines.Add($"Rooted Resolve — you plant yourself as your Health falls; +{_state.Scaled(8)} Defense for 3 turns.");
            }
            if (blooms)
            {
                var overflow = new List<string>();
                int healed = _state.Heal((int)Math.Ceiling(_state.MaxHealth * 0.5), overflow);
                _combat.Strengthen(_state.LastsFor(3), PartOf(_state.Atk, 0.25), PartOf(_state.Magic, 0.25), PartOf(_state.Def, 0.25));
                lines.Add($"Avatar of Bloom awakens — you're mended for {healed} health, and bloom with +25% Attack/Magic/Defense for 3 turns.");
                lines.AddRange(overflow);
            }
            if (Awakens(DivineAvatar.Passing, "avatar_of_passing")) lines.Add("Avatar of Passing awakens — for 4 rounds, the damage you deal returns to you as life.");
            if (Awakens(DivineAvatar.Fate, "avatar_of_fate")) lines.Add("Avatar of Fate awakens — for 4 rounds, fate bends further in your favor.");
            if (IsUnder(0.5) && OnceWith(Has("rally_the_line"), "rally_the_line"))
            {
                int more = _state.Scaled(10);
                _combat.Strengthen(_state.LastsFor(4), attack: _state.Strengthened(more), defense: _state.Strengthened(more));
                lines.Add($"Rally the Line — your Health falls, and the line holds; +{more} Attack, +{more} Defense for 4 rounds.");
            }
            if (Awakens(DivineAvatar.War, "avatar_of_war"))
            {
                _combat.Strengthen(_combat.TurnsLeft(DivineAvatar.War), attack: PartOf(_state.Atk, 0.5));
                lines.Add("Avatar of War awakens — for 4 rounds, you fight like the battle itself.");
            }
            if (Awakens(DivineAvatar.Knowledge, "avatar_of_knowledge"))
            {
                _combat.Strengthen(_combat.TurnsLeft(DivineAvatar.Knowledge), magic: PartOf(_state.Magic, 0.5));
                _combat.KnowledgeBuff = _state.Strengthened(_state.Scaled(25));
                Enemy enemy = _combat.Target;
                lines.Add($"Avatar of Knowledge awakens — for 4 rounds, every secret of the fight lies open. {Text.WithThe(enemy.Template.Name)} has {enemy.Hp} Health remaining, {enemy.Def} Defense, {enemy.Stats.Atk} Attack.");
            }
            if (isLoved) _state.HealOrSayNothing((int)Math.Ceiling(_state.MaxHealth * 0.15), lines, healed => $"Love Endures — even now, it holds you up; mended for {healed} health.");
            if (Awakens(DivineAvatar.Devotion, "avatar_of_devotion")) lines.Add("Avatar of Devotion awakens — for 4 rounds, your heart shields you as much as your steel does.");
            if (Awakens(DivineAvatar.Chaos, "avatar_of_chaos")) lines.Add("Avatar of Chaos awakens — for 4 rounds, fortune bends entirely to your whims.");
            if (Awakens(DivineAvatar.Endurance, "avatar_of_endurance")) lines.Add("Avatar of Endurance awakens — for 4 rounds, you become an unmoving wall.");
            if (Awakens(DivineAvatar.Freedom, "avatar_of_freedom")) lines.Add("Avatar of Freedom awakens — for 4 rounds, nothing can hold you.");
            if (Awakens(DivineAvatar.Creation, "avatar_of_creation"))
            {
                _combat.Strengthen(_combat.TurnsLeft(DivineAvatar.Creation), attack: PartOf(_state.Atk, 0.4), magic: PartOf(_state.Magic, 0.4));
                lines.Add("Avatar of Creation awakens — for 4 rounds, every strike and every cast reforges you anew.");
            }
            if (Awakens(DivineAvatar.Renewal, "avatar_of_renewal")) lines.Add("Avatar of Renewal awakens — for 4 rounds, the tide itself mends you.");
            if (Awakens(DivineAvatar.Time, "avatar_of_time", 3))
            {
                foreach (string id in _combat.Cooldowns.Keys.ToArray()) _combat.Cooldowns[id] = 0;
                lines.Add("Avatar of Time awakens — for 3 rounds, every clock in the world bends to yours.");
            }
        }

        private int PartOf(int stat, double part) => _state.Strengthened(JsMath.Round(stat * part));

        private bool Awakens(DivineAvatar avatar, string id, int turns = 4)
        {
            if (!IsUnder(0.25) || !OnceWith(HasSet(id), id)) return false;
            _combat.Awaken(avatar, _state.LastsFor(turns));
            return true;
        }

        /// <summary>When the target attacked and did no damage.</summary>
        public void AnswerMiss(List<string> lines)
        {
            if (Has("every_choice_matters") && _combat.EveryChoice < 5)
            {
                int each = _state.Scaled(2), now = _state.Scaled(++_combat.EveryChoice * 2);
                lines.Add($"Every Choice Matters — the near miss sharpens you; +{each} Attack, +{each} Magic (now +{now}/+{now}).");
            }
            if (HasSet("threads_of_consequence") && !_combat.ThreadsPulled)
            {
                _combat.ThreadsPulled = true;
                lines.Add("Threads of Consequence — your next strike will land harder for it.");
            }
            OpenRoad(lines);
            if (Has("unlikely_outcome") && !_combat.CertainCrit)
            {
                _combat.CertainCrit = true;
                lines.Add("Unlikely Outcome — the miss steadies your hand; your next strike is a guaranteed critical hit.");
            }
            TwistFate(lines);
            // JAVASCRIPT BUG, copied: this happens twice for one miss (`applyEndlessHorizonEvasionBonuses`).
            OpenRoad(lines);
        }

        private void OpenRoad(List<string> lines)
        {
            if (!Has("open_road")) return;
            string[] cooling = _combat.Cooldowns.Where(c => c.Value > 0).Select(c => c.Key).ToArray();
            foreach (string id in cooling) _combat.Cooldowns[id] -= 1;
            if (cooling.Length > 0) lines.Add("Open Road — the path clears; every active cooldown eases by a turn.");
        }

        // ---- Kills ----

        /// <summary>`wasHurt` is whether the player had lost Health before anything else answered the kill.</summary>
        public void AnswerKill(Enemy dead, bool wasHurt, List<string> lines)
        {
            if (HasSet("blessing_of_valor") && _combat.Round == 1) HealPart(0.15, lines, healed => $"Blessing of Valor — a killing opening blow steadies you; mended for {healed} health.");
            if (HasSet("keeper_of_history") && wasHurt) HealPart(0.1, lines, healed => $"Keeper of History mends you for {healed} health.");
            if (Has("archive_eternal") && _state.SpeciesRecorded.Add(dead.Id)) lines.Add("Archive Eternal — a new species recorded; +1 permanent Knowledge.");
            if (Has("victors_momentum")) _state.VictorsMomentum += 3;
        }

        /// <summary>After the trees have answered it.</summary>
        public void CountSoul(List<string> lines)
        {
            if (!Has("soul_ledger")) return;
            _state.Souls += 1;
            if (_state.Souls % 100 != 0) return;
            _state.PendingSoulChoice = true;
            lines.Add("Soul Ledger — the 100th soul is recorded. Choose a permanent gift: 'choose health', 'choose magic', or 'choose defense'.");
        }
    }
}
