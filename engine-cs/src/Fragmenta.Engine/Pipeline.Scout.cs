using System;
using System.Collections.Generic;

namespace Fragmenta.Engine
{
    // What only the Scout's ability trees do in a fight.
    //
    // Left out because the JavaScript game doesn't do anything with it either:
    // Silent Reload.
    // Stalker's Patience needs the player to ambush someone, which can't happen yet.
    internal sealed partial class Pipeline
    {
        // ---- Before a hit ----

        private int AimFromTrees => (_combat.Marked == _combat.Target ? 10 : 0) + (_combat.LastAttack == "aimed_shot" ? 15 : 0) + 3 * Rank("focused_mind") + 10 * Rank("shared_sight");

        // The Accuracy an enemy loses. The first attack on the player in a fight loses more.
        private int HarderToHit(string delivery)
        {
            int less = (_combat.Attacked || Rank("unseen_opening") == 0 ? 0 : 20) + (delivery == "melee" ? (int)ByRank("keep_away", 5, 8, 10) : 0);
            _combat.Attacked = true;
            return less;
        }

        private int AgilityFromTrees => (_state.Equipment.IsTwoHanded ? (int)ByRank("balanced_grip", 2, 4, 6) : 0) + (StepsLightly ? (int)ByRank("light_step", 2, 4, 6) : 0);

        private int SpeedFromTrees => StepsLightly ? (int)ByRank("light_step", 1, 2, 3) : 0;

        private bool StepsLightly => _state.Equipment.HasLightWeapon && _state.Equipment.ArmorWeight == "light";

        // The Accuracy enemies lose when the player hides and there is nobody else to attack.
        private int HiddenFrom => _combat.Concealed && !_state.Party.Exists(c => c.Alive) ? 25 : 0;

        private double IgnoredByScout(Enemy enemy) =>
            (enemy.Status("stagger") != null ? ByRank("exploit_the_gap", 0.2, 0.35) : 0) + (_combat.WeakPointCrit == true ? 0.25 : 0);

        // Weak Point has to know whether a hit is critical before its damage is rolled.
        private void DecideCrit(Enemy enemy, Swing swing)
        {
            if (swing.CritMultiplier > 0) _combat.CritMultiplier = swing.CritMultiplier;
            if (Rank("weak_point") > 0 && _state.AttacksFromAfar) _combat.WeakPointCrit = _rng.Next() < (CertainlyCritical(enemy) ? 1 : CritChance());
        }

        // An enemy that was Asleep has lost its turn and woken by then, which counts for one hit.
        private bool CertainlyCritical(Enemy enemy)
        {
            if (_combat.RunsDown(enemy) || enemy.Status("asleep") != null) return true;
            bool caught = enemy.CaughtAsleep;
            enemy.CaughtAsleep = false;
            return caught;
        }

        private bool RollCrit(Enemy enemy, bool isSpell)
        {
            if (_combat.CertainCrit)
            {
                _combat.CertainCrit = false;
                _combat.WeakPointCrit = null;
                _combat.CritMultiplier = 1;
                return true;
            }
            // What Weak Point and Deadeye decided stays for the next hit.
            if (CertainlyCritical(enemy)) return true;
            bool? decided = _combat.WeakPointCrit;
            double chance = CritChance(isSpell);
            _combat.WeakPointCrit = null;
            _combat.CritMultiplier = 1;
            _combat.PartingShot = 0;
            return decided ?? (chance > 0 && _rng.Next() < chance);
        }

        private static bool IsHeld(Enemy enemy) => enemy.Status("rooted") != null || enemy.Status("stagger") != null || enemy.Status("slowed") != null;

        // ---- Hiding ----

        private double OpeningAct()
        {
            if (!_combat.Concealed || _combat.OpeningActUsed || Rank("opening_act") == 0) return 0;
            _combat.OpeningActUsed = true;
            return ByRank("opening_act", 0.3, 0.45);
        }

        // Before the damage is rolled. Shadow Step and Vanishing Act make the next hit Stagger.
        private void StrikeFromHiding(Enemy enemy)
        {
            _combat.StruckFromHiding = _combat.Concealed;
            if (!_combat.Concealed || !_combat.HidingStaggers) return;
            _combat.HidingStaggers = false;
            Afflict(enemy, "stagger", 2);
        }

        // Attacking ends hiding, except for Master of Shadows.
        private int FromTheDark(int damage, double opening)
        {
            if (opening > 0) damage = AtLeastOne(damage * (1 + opening));
            if (_combat.SecondKnife) damage = AtLeastOne(damage * 1.5);
            _combat.SecondKnife = false;
            if (!_combat.Concealed || _combat.ShadowTurns > 0) return damage;
            _combat.Concealed = false;
            _combat.SecondKnife = Rank("twice_the_knife") > 0;
            return damage;
        }

        // ---- After a hit is rolled ----

        private int AddedToHit()
        {
            int bonus = _combat.StrikeBonus;
            _combat.StrikeBonus = 0;
            return MountainsWeight + bonus;
        }

        private int Finish(Enemy enemy, int damage, Swing swing)
        {
            if (swing.ExecutesBelow > 0)
            {
                double below = swing.ExecutesBelow + (_combat.StruckFromHiding ? ByRank("shrouded_execution", 0.05, 0.1) : 0);
                if ((double)enemy.Hp / enemy.Stats.Hp < below) return Math.Max(damage, enemy.Hp);
            }
            // Apex Hunter: the marked enemy stops at a fifth of its Health, once or twice.
            int floor = JsMath.Round(enemy.Stats.Hp * 0.2);
            if (_combat.Marked != enemy || _combat.ApexUses >= Rank("apex_predator") || enemy.Hp - damage >= floor) return damage;
            _combat.ApexUses += 1;
            return Math.Max(0, enemy.Hp - floor);
        }

        /// <summary>What a kill gives. `named` is who the kill is put down to: see Game.Kill.</summary>
        public void AfterKill(Enemy named, List<string> lines)
        {
            if (Rank("wraelu") > 0) HealPart(ByRank("wraelu", 0.05, 0.08, 0.1), lines, healed => $"Wraelu answers the kill -- you're mended for {healed} health.");
            if (Rank("aunel") > 0)
            {
                _combat.NextAttack = ByRank("aunel", 0.4, 0.6);
                _combat.Concealed = true;
                lines.Add("Aunel settles over you -- your next strike will fall from Concealment.");
            }
            if (Rank("kaeven_breaker") > 0)
            {
                foreach (Enemy enemy in _combat.Living)
                {
                    if (enemy == named) continue;
                    Afflict(enemy, "fear", Rank("kaeven_breaker"));
                    lines.Add($"{Text.WithThe(enemy.Template.Name, capitalize: true)} recoils in terror at the kill -- Feared.");
                }
            }
            if (Rank("grim_harvest") == 0 || !_combat.StruckFromHiding) return;
            _combat.StruckFromHiding = false;
            _combat.Cooldowns["shadow_step"] = 0;
            _combat.Cooldowns["vanishing_act"] = 0;
            lines.Add("Grim Harvest answers the kill -- taken from the shadows, it pays your escape back in full.");
        }

        // ---- Striking back ----

        /// <summary>When the target misses: Countercut or gear's Riposte, whichever does more.</summary>
        public void StrikeBack(Enemy enemy, List<string> lines)
        {
            double cut = ByRank("countercut", 0.4, 0.5, 0.6);
            if (cut > 0 && _combat.UntouchableTurns > 0) cut = 1;
            bool riposte = Has("riposte");
            if (cut <= (riposte ? RipostePart : 0))
            {
                if (riposte) Riposte(enemy, lines);
                return;
            }
            _combat.StruckFromHiding = false;
            _combat.LastAttack = "countercut";
            if (!PlayerHits(enemy))
            {
                lines.Add("You try to strike back, but the opening closes too fast.");
                return;
            }
            int damage = JsMath.Round(FreeStrike(enemy) * cut);
            Hurt(enemy, damage, "physical");
            lines.Add($"You strike back on the opening -- Countercut lands for {damage} damage.");
        }

        // Before a charge or a pounce reaches the player. Returns whether that killed it.
        private bool SetTheSpear(Enemy enemy, List<string> lines)
        {
            // Game.EnemyTurn turns the player back.
            _combat.TargetIndex = _combat.Enemies.IndexOf(enemy);
            _combat.StruckFromHiding = false;
            _combat.LastAttack = "set_the_spear";
            if (!PlayerHits(enemy))
            {
                lines.Add($"You set your spear, but {Text.WithThe(enemy.Template.Name)} is too quick.");
                return false;
            }
            int damage = JsMath.Round(FreeStrike(enemy) * ByRank("set_the_spear", 0.6, 0.8, 1));
            Hurt(enemy, damage, "physical");
            lines.Add($"You set your spear and strike first -- Set the Spear lands for {damage} damage.");
            if (enemy.Hp > 0) return false;
            _kill(enemy, lines);
            return true;
        }

        // ---- Rounds ----

        /// <summary>Thaun's Shadow, when a fight starts.</summary>
        public void ThaunsShadow(List<string> lines)
        {
            if (Rank("thauns_shadow") == 0) return;
            foreach (Enemy enemy in _combat.Living)
            {
                Afflict(enemy, "intimidated", Rank("thauns_shadow"));
                lines.Add($"{Text.WithThe(enemy.Template.Name, capitalize: true)} flinches at the shadow stalking it -- Intimidated.");
            }
        }

        /// <summary>Patient Draw, before anyone acts in a round.</summary>
        public void DrawPatiently()
        {
            if (Rank("patient_draw") > 0 && !_combat.TookDamage) _combat.Draw = Math.Min(3, _combat.Draw + 1);
            _combat.TookDamage = false;
        }

        private void NextScoutRound()
        {
            _combat.UntouchableTurns = Math.Max(0, _combat.UntouchableTurns - 1);
            _combat.RunDownTurns = Math.Max(0, _combat.RunDownTurns - 1);
            if (_combat.ShadowTurns > 0 && --_combat.ShadowTurns == 0) _combat.Concealed = false;
            if (_combat.Concealed && Rank("creeping_dread") > 0) Afflict(_combat.Target, Rank("creeping_dread") == 1 ? "creeping_dread" : "creeping_dread_2", 2);
        }

        // `self` is the number that belongs to the ability at its rank.
        private bool UseScoutTactic(TreeNode node, double self, int turns, List<string> lines)
        {
            switch (node.Id)
            {
                case "feint":
                    _combat.NextAttack = self;
                    lines.Add($"You feint, giving up this strike to set up the next one -- your next attack will hit {Percent(self)}% harder.");
                    return true;
                case "untouchable":
                    _combat.UntouchableTurns = turns;
                    _combat.Buffs.Give(BuffKind.Dodge, self, turns);
                    lines.Add($"You become Untouchable -- for {turns} round(s), you're far harder to hit, and every dodge answers with Countercut at full force.");
                    return true;
                case "hunters_mark":
                    if (!_combat.Target.Alive)
                    {
                        lines.Add("There's nothing here to Mark.");
                        return true;
                    }
                    _combat.Marked = _combat.Target;
                    lines.Add($"You Mark {Text.WithThe(_combat.Target.Template.Name)} -- your every strike against it will find true.");
                    return true;
                case "coordinated_strike":
                    Companion? companion = _state.Party.Find(c => c.Alive);
                    if (companion == null)
                    {
                        lines.Add("You have no one to call on.");
                        return true;
                    }
                    _combat.StrikeBonus = AtLeastOne(CompanionAtk(companion) * self);
                    lines.Add($"You call out to {companion.Name} -- the two of you strike as one.");
                    return true;
                case "run_them_down":
                    _combat.RunDownTurns = turns;
                    lines.Add($"You run the Marked target down -- for {turns} rounds, your attacks against it cannot miss, and always find the kill-spot.");
                    return true;
                case "shadow_step":
                    _combat.Concealed = true;
                    _combat.HidingStaggers = true;
                    lines.Add($"{node.Name} -- you slip from sight, vanishing into Concealment.");
                    return true;
                case "vanishing_act":
                    bool hidden = _rng.Next() < self;
                    if (hidden) _combat.Concealed = _combat.HidingStaggers = true;
                    lines.Add(hidden ? $"{node.Name} -- you slip from sight, vanishing into Concealment." : $"{node.Name} fails to find the shadows this time.");
                    return true;
                case "master_of_shadows":
                    _combat.ShadowTurns = turns;
                    _combat.Concealed = true;
                    lines.Add($"{node.Name} falls over you -- for {turns} round(s), every strike comes from the dark, and the dark will not let you go.");
                    return true;
                default:
                    return false;
            }
        }
    }
}
