using System;
using System.Collections.Generic;

namespace Fragmenta.Engine
{
    // What only the Scout's ability trees do in a fight.
    //
    // Left out because the JavaScript game doesn't do anything with them either:
    // Balanced Grip and Light Step (nothing reads the Agility and Speed they
    // give), Silent Reload, and Sidestep, which needs light armor that no item is.
    // Stalker's Patience needs the player to ambush someone, which can't happen yet.
    internal sealed partial class Pipeline
    {
        // ---- Before a hit ----

        // JAVASCRIPT BUG, copied: a free strike gets Aimed Shot's Accuracy too when
        // that was the last attack, even rounds later (`actionIdInFlight`).
        private int AimFromTrees => (_combat.Marked == _combat.Target ? 10 : 0) + (_combat.LastAttack == "aimed_shot" ? 15 : 0);

        // The Accuracy an enemy loses. The first attack on the player in a fight loses more.
        private int HarderToHit(string delivery)
        {
            int less = (_combat.Attacked || Rank("unseen_opening") == 0 ? 0 : 20) + (delivery == "melee" ? (int)ByRank("keep_away", 5, 8, 10) : 0);
            _combat.Attacked = true;
            return less;
        }

        private double IgnoredByScout(Enemy enemy) =>
            (enemy.Status("stagger") != null ? ByRank("exploit_the_gap", 0.2, 0.35) : 0) + (_combat.WeakPointCrit == true ? 0.25 : 0);

        // Weak Point has to know whether a hit is critical before its damage is rolled.
        private void DecideCrit(Swing swing)
        {
            if (swing.CritMultiplier > 0) _combat.CritMultiplier = swing.CritMultiplier;
            if (Rank("weak_point") > 0 && _state.AttacksFromAfar) _combat.WeakPointCrit = _rng.Next() < (_combat.RunsDownTarget ? 1 : CritChance());
        }

        private bool RollCrit()
        {
            // What Weak Point and Deadeye decided stays for the next hit.
            if (_combat.RunsDownTarget) return true;
            bool? decided = _combat.WeakPointCrit;
            double chance = CritChance();
            _combat.WeakPointCrit = null;
            _combat.CritMultiplier = 1;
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

        // Attacking ends hiding, except for Master of Shadows.
        // JAVASCRIPT BUG, copied: Feint and Aunel have already ended it by now, even that,
        // so Twice the Knife gets nothing (`pendingNextAttackBuff` in `rollPlayerDamageCoreForPipeline`).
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

        // JAVASCRIPT BUG, copied: these look at the enemy the player faces, also when a
        // hit is on another one. And hiding has usually ended by now, so Shrouded
        // Execution only works during Master of Shadows.
        private int Finish(int damage, Swing swing)
        {
            Enemy faced = _combat.Target;
            double below = swing.ExecutesBelow > 0 ? swing.ExecutesBelow + (_combat.Concealed ? ByRank("shrouded_execution", 0.05, 0.1) : 0) : 0;
            if ((double)faced.Hp / faced.Stats.Hp < below) return Math.Max(damage, faced.Hp);
            // Apex Hunter: the marked enemy stops at a fifth of its Health, once or twice.
            int floor = JsMath.Round(faced.Stats.Hp * 0.2);
            if (_combat.Marked != faced || _combat.ApexUses >= Rank("apex_predator") || faced.Hp - damage >= floor) return damage;
            _combat.ApexUses += 1;
            return Math.Max(0, faced.Hp - floor);
        }

        /// <summary>What a kill gives. `named` is who the kill is put down to: see Game.Kill.</summary>
        public void AfterKill(Enemy named, List<string> lines)
        {
            int healed = _state.Heal((int)Math.Ceiling(_state.MaxHealth * ByRank("wraelu", 0.05, 0.08, 0.1)));
            if (healed > 0) lines.Add($"Wraelu answers the kill -- you're mended for {healed} health.");
            if (Rank("aunel") > 0)
            {
                // JAVASCRIPT BUG, copied: this hides the player before Grim Harvest looks.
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
            if (Rank("grim_harvest") == 0 || !_combat.Concealed) return;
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
                    _combat.StrikeBonus = AtLeastOne((companion.Atk + (companion.SiegeCharge ? 2 : 0)) * self);
                    lines.Add($"You call out to {companion.Name} -- the two of you strike as one.");
                    return true;
                case "run_them_down":
                    _combat.RunDownTurns = turns;
                    lines.Add($"You run the Marked target down -- for {turns} rounds, your attacks against it cannot miss, and always find the kill-spot.");
                    return true;
                case "shadow_step":
                    _combat.Concealed = true;
                    lines.Add($"{node.Name} -- you slip from sight, vanishing into Concealment.");
                    return true;
                case "vanishing_act":
                    bool hidden = _rng.Next() < self;
                    if (hidden) _combat.Concealed = true;
                    lines.Add(hidden ? $"{node.Name} -- you slip from sight, vanishing into Concealment." : $"{node.Name} fails to find the shadows this time.");
                    return true;
                case "master_of_shadows":
                    _combat.ShadowTurns = turns;
                    _combat.Concealed = true;
                    // JAVASCRIPT BUG, copied: this is Unending Onslaught's line. Its own is in the wrong place in the data.
                    lines.Add($"{node.Name} surges through you -- for {turns} round(s), every attack strikes twice.");
                    return true;
                default:
                    return false;
            }
        }
    }
}
