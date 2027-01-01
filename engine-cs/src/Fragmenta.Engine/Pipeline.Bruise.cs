using System;
using System.Collections.Generic;
using System.Linq;

namespace Fragmenta.Engine
{
    // What only the Bruise's ability trees do in a fight.
    //
    // Left out because the JavaScript game doesn't do anything with it either:
    // - Scrapper strengthens basic attacks with a weapon, and a Bruise makes none: theirs is a
    //   spell (`isMage` in js/data/classes.js).
    // - Patchwork Casting waits for the player to change elements, which nothing lets them do.
    // - Grounding Rift is about a weapon's hit on someone in the back row.
    // - Purloin takes only what strengthens an enemy, and no ported enemy gives itself any of that.
    internal sealed partial class Pipeline
    {
        // ---- Strain ----

        // It goes down by 1 for every round since the last time it was looked at.
        // JAVASCRIPT BUG, copied: that counts the round an attack is used in, so the 1 from Raw Bolt or
        // Scattershot only makes up for that round, and is gone before it strengthens anything
        // (`currentWildcastingStrain`).
        private double StrainNow()
        {
            int rounds = _combat.Round - _combat.StrainRound;
            if (rounds > 0) _combat.Strain = Math.Max(0, _combat.Strain - rounds * (1 - ByRank("waste_not", 0.2, 0.35)));
            _combat.StrainRound = _combat.Round;
            return _combat.Strain;
        }

        private void GainStrain(int amount, List<string> lines)
        {
            _combat.Strain = StrainNow() + amount;
            int limit = JsMath.Round((5 + Rank("ragged_conduit")) * (1 + ByRank("latent_reservoir", 0.15, 0.25)));
            if (_combat.UnboundTurns > 0 || _combat.Strain < limit) return;
            _combat.Strain = 0;
            if (_combat.OldTricksUsed < Rank("old_tricks"))
            {
                _combat.OldTricksUsed += 1;
                lines.Add("Strain overwhelms you, but old habits catch you before you fall -- Strain resets, and you're still standing.");
                return;
            }
            _combat.Exhausted = true;
            lines.Add("Strain overwhelms you — you're Exhausted.");
        }

        private void NextBruiseRound()
        {
            if (_combat.UnboundTurns > 0 && --_combat.UnboundTurns == 0)
            {
                _combat.Strain = 0;
                _combat.Exhausted = true;
            }
            _combat.VeilTurns = Math.Max(0, _combat.VeilTurns - 1);
            if (_combat.MistTurns > 0 && --_combat.MistTurns == 0) _combat.Concealed = false;
        }

        // ---- Attacks ----

        // JAVASCRIPT BUG, copied: it is meant for attacks with a weapon only, but isn't told what is a
        // spell, so it strengthens every spell (`calculateDamage.outgoingFlatBonus`).
        private int FromUnifiedTheory => JsMath.Round(Math.Max(0, _state.Magic - _state.Atk) * ByRank("unified_theory", 0.5, 0.75));

        // More of the player's Magic for one attack.
        private double _moreMagic;

        private string _turnedType = "physical";

        // Before the round starts.
        private void PrepareBruise(TreeAttack attack, int rank, List<string> lines)
        {
            if (attack.Strain > 0) GainStrain(attack.Strain, lines);
            if (attack.SpendsStrain)
            {
                _moreMagic = StrainNow() * ByRank("overflow", 0.3, 0.4);
                _combat.Strain = 0;
            }
            // JAVASCRIPT BUG, copied: the round that starts now ends Blur at once, so Blur does nothing
            // for Passing Strike, or for shifting in the mist (`performPlayerRowChange`).
            if (attack.ChangesRow) ChangeRow();
            if (attack.Uncounterable) _combat.NextAttack ??= 0;
            if (attack.Turned == null) return;
            if (_combat.LastEnemyAbility is (double strength, string damageType))
            {
                _moreMagic = strength * At(attack.Turned, rank);
                _turnedType = damageType;
            }
            else lines.Add("There's nothing to turn against them yet.");
        }

        /// <summary>To the other row, in the same column. Whoever is there changes
        /// places with the player, or the last of them if a summon stands over someone who has fallen.</summary>
        public void ChangeRow()
        {
            string from = _combat.PlayerPosition, to = (from[0] == 'F' ? "B" : "F") + from.Substring(1);
            Companion? there = _state.Party.FindLast(c => c.Alive && c.Position == to);
            if (there != null) there.Position = from;
            _combat.PlayerPosition = to;
            if (Rank("blur") > 0) _combat.Buffs.Give(BuffKind.Agility, ByRank("blur", 10, 15, 20), 1);
            _combat.PartingShot = Math.Max(_combat.PartingShot, ByRank("parting_shot", 0.15, 0.25));
        }

        // Severing Cut, which works like Dispel.
        private static void Sever(Enemy enemy, List<string> lines)
        {
            int last = enemy.SelfDebuffs.Count - 1;
            if (last < 0) return;
            enemy.Dispelled += enemy.SelfDebuffs[last].Def;
            enemy.SelfDebuffs.RemoveAt(last);
            lines.Add($"The cut unravels something -- a buff tears away from {Text.WithThe(enemy.Template.Name)}.");
        }

        /// <summary>Echo of Elsewhere, when an enemy misses the player.</summary>
        private void EchoStrikes(Enemy enemy, List<string> lines)
        {
            int damage = JsMath.Round(PlayerAtk * 0.3);
            if (damage <= 0) return;
            Hurt(enemy, damage, "physical");
            lines.Add($"A phantom copy of you lashes out from where you no longer stand, striking {Text.WithThe(enemy.Template.Name)} for {damage} damage.");
            if (enemy.Hp <= 0) KillOne(enemy, lines);
        }

        // ---- Old Magic ----

        // After an attack from a tree that hurt someone without killing them.
        private void OldMagicAnswers(TreeAttack attack, Enemy enemy, int damage, List<string> lines)
        {
            if (!attack.OfElement)
            {
                Flicker(enemy, damage, lines);
                if (attack.Rune != null) Echo(enemy, damage, At(attack.Rune, Rank("improvised_rune")), _state.FirstElement!, more => $"The rune you scrawled flares, for {more} more damage.", lines);
                return;
            }
            _combat.Remembered.RemoveAll(spell => spell.Name == attack.Name);
            _combat.Remembered.Insert(0, (attack.Name, damage));
            if (_combat.Remembered.Count > 3) _combat.Remembered.RemoveAt(3);
            if (Rank("twin_casting") > 0 && _rng.Next() < ByRank("twin_casting", 0.1, 0.18)) Echo(enemy, damage, 0.4, ActiveElement!, more => $"The cast echoes of its own accord for {more} more damage.", lines);
            // JAVASCRIPT BUG, copied: the same as for the elements, see ElementAnswers.
            if (Rank("arcane_bleed") > 0) Afflict(_combat.Target, "arcane_bleed", 3, AtLeastOne(damage * ByRank("arcane_bleed", 0.15, 0.25)));
        }

        /// <summary>After a basic attack that didn't kill anyone.</summary>
        public void AfterBasicSpell(Enemy target, List<string> lines) => Flicker(target, _basicDamage, lines);

        private int _basicDamage;

        // Flicker of the Old Ways, after anything that isn't of the player's element.
        private void Flicker(Enemy enemy, int damage, List<string> lines)
        {
            if (Rank("flicker_of_the_old_ways") > 0 && _rng.Next() < 0.15) Echo(enemy, damage, 0.5, _state.FirstElement!, more => $"A flicker of the old ways answers, for {more} more damage.", lines);
        }

        // An enemy that dies of it falls when the next round starts.
        private void Echo(Enemy enemy, int damage, double part, string element, Func<int, string> line, List<string> lines)
        {
            int more = AtLeastOne(damage * part);
            Hurt(enemy, more, element);
            lines.Add(line(more));
        }

        private void Recall(int damage, double part, List<string> lines) =>
            Echo(_combat.Target, damage, part, ActiveElement!, more => $"A trace of {NameOf(ActiveElement!).ToLowerInvariant()} lashes out for {more} more damage.", lines);

        // ---- Everything else ----

        // `self` is the number that belongs to the ability at its rank.
        private bool UseBruiseTactic(TreeNode node, double self, int turns, List<string> lines)
        {
            string enemy = Text.WithThe(_combat.Target.Template.Name);
            switch (node.Id)
            {
                case "unbound":
                    _combat.UnboundTurns = turns;
                    lines.Add($"Your magic spills past every limit — for {turns} round(s), Strain cannot cap or Exhaust you.");
                    return true;
                case "slip":
                    ChangeRow();
                    lines.Add("You shift to the other row.");
                    _combat.Slipped = (int)self;
                    lines.Add("You're harder to pin down -- the next attack against you this round is less likely to land.");
                    return true;
                case "gone_in_the_mist":
                    _combat.MistTurns = turns;
                    _combat.Concealed = true;
                    lines.Add($"The mist closes around you -- for {turns} round(s), you're Concealed, and the ground shifts freely beneath you.");
                    return true;
                case "hedge_mending":
                    lines.Add(Mends(node.Name, null, Mend(null, self)));
                    return true;
                case "flash":
                    Afflict(_combat.Target, "disoriented", turns);
                    lines.Add($"{node.Name} dazzles {enemy} -- {_data.EnemyStatuses["disoriented"].Name}.");
                    return true;
                case "purloin":
                    lines.Add($"{Text.WithThe(_combat.Target.Template.Name, capitalize: true)} has no active self-buff to steal.");
                    return true;
                case "recollection":
                    if (_combat.Remembered.Count == 0)
                    {
                        lines.Add("You reach for a memory of magic, but nothing answers -- you haven't cast anything elemental yet this fight.");
                        return true;
                    }
                    lines.Add($"You recall the shape of your last cast, and {_combat.Remembered[0].Name.ToLowerInvariant()} answers again.");
                    Recall(_combat.Remembered[0].Damage, self, lines);
                    return true;
                case "grand_recollection":
                    lines.Add(_combat.Remembered.Count == 0 ? "You reach back through every spell you've cast this fight, but nothing answers -- you haven't cast anything elemental yet."
                        : "You reach back through every spell you've cast this fight, and they answer in turn.");
                    foreach ((string _, int damage) in _combat.Remembered) Recall(damage, self, lines);
                    return true;
                case "step_between":
                    // JAVASCRIPT BUG, copied: the game doesn't understand it with a name after it, so this is
                    // all it ever does (`matchTreeAbilityVerb`).
                    lines.Add("Step between whom? Try \"step between on <ally>.\"");
                    return true;
                case "unbound_step":
                    _combat.StepsUnbound = true;
                    lines.Add("Reality shears open around you -- you can act again this round, unbound by row or position.");
                    return true;
                case "rend_the_veil":
                    // JAVASCRIPT BUG, copied: this only helps companions, because no attack of a Bruise's is
                    // weaker from the back row (`backRowMeleeOutgoingMultiplier`).
                    _combat.VeilTurns = turns;
                    lines.Add("The veil between positions tears open -- for a moment, where you stand no longer matters.");
                    return true;
                default:
                    return false;
            }
        }
    }
}
