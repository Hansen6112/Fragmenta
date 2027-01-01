using System;
using System.Collections.Generic;
using System.Linq;

namespace Fragmenta.Engine
{
    // What the Mage's Summoner and the Bruise's Necromancer call to the
    // player's side for one fight (js/engine/summons.js, and around
    // `destroySummon` in js/engine/combat.js). A summon is in the party like a
    // companion, and enemies choose between them in the same way.
    //
    // JAVASCRIPT BUG, copied: it acts twice in a round in which the player uses a basic attack. Once
    // right after the player, as it should, and once more when it is a companion's turn, like in any
    // other round (`buildInitiativeOrder` doesn't leave summons out).
    //
    // JAVASCRIPT BUG, copied: what abilities give a summon itself does nothing: the protection from
    // Reinforced Carvings and Sigil Bone, and the damage from the second rank of Swarm of Echoes. They are
    // only looked up for someone who has learned them, and a summon has learned nothing (`modifiersFor`).
    internal sealed partial class Pipeline
    {
        private static readonly string[] FrontFirst = { "F2", "F1", "F3", "B2", "B1", "B3" }, BackFirst = { "B2", "B1", "B3", "F2", "F1", "F3" };

        private List<Companion> Summons() => _state.Party.FindAll(c => c.Kind != null && c.Alive);

        // ---- Arriving ----

        private bool Summon(SummonKind kind, string name, double health, double magic, List<string> lines, int? staysFor = null)
        {
            string? position = PlaceFor(kind);
            if (position == null)
            {
                lines.Add($"There's no room for {name} to appear.");
                return false;
            }
            double defense = PlayerDefense * (kind == SummonKind.Construct ? 1 : kind == SummonKind.Familiar ? 0.3 : 0.8);
            _state.Party.Add(new Companion(_data, kind, name, JsMath.Round(health), AtLeastOne(_state.Magic * magic), defense, position) { StaysFor = staysFor });
            lines.Add($"{name} appears.");
            return true;
        }

        // Familiars all share one place. Null if there is no room.
        private string? PlaceFor(SummonKind kind)
        {
            Companion? familiar = kind == SummonKind.Familiar ? Summons().Find(c => c.Kind == kind) : null;
            return familiar != null ? familiar.Position
                : Array.Find(kind == SummonKind.Familiar ? BackFirst : FrontFirst, p => p != _combat.PlayerPosition && !_state.Party.Exists(c => c.Standing && c.Position == p));
        }

        private bool SummonConstruct(List<string> lines)
        {
            int health = AtLeastOne(_state.MaxHealth * ByRank("summon_construct", 0.5, 0.65));
            return Summon(SummonKind.Construct, "Animated Construct", Rank("twin_sentinels") > 1 ? health * 1.2 : health, ByRank("summon_construct", 0.3, 0.4), lines);
        }

        // JAVASCRIPT BUG, copied: without a body to raise, it is still spent for the fight or has to recover
        // (`useTreeUtilityAbility` does that first).
        private bool RaiseSkeleton(double health, double magic, List<string> lines, int? staysFor = null)
        {
            if (_combat.Corpses == 0)
            {
                lines.Add("There's no body left to raise.");
                return false;
            }
            if (!Summon(SummonKind.Skeleton, "Sul-Keth", AtLeastOne(_state.MaxHealth * health), magic, lines, staysFor)) return false;
            _combat.Corpses -= 1;
            return true;
        }

        // The abilities that summon someone, and Rot.
        private bool UseSummonerTactic(TreeNode node, TreeAbility ability, int rank, double self, List<string> lines)
        {
            switch (node.Id)
            {
                case "summon_construct":
                    if (SummonConstruct(lines) && Rank("twin_sentinels") > 0) SummonConstruct(lines);
                    return true;
                case "bind_familiars":
                    double magic = Rank("deepened_bond") > 0 ? ByRank("deepened_bond", 0.25, 0.3) : 0.2;
                    for (int left = rank + (Rank("swarm_of_echoes") > 0 ? 1 : 0); left > 0; left--)
                        if (!Summon(SummonKind.Familiar, "Spirit Familiar", AtLeastOne(_state.MaxHealth * 0.15), magic, lines)) break;
                    return true;
                case "raise_sul_keth":
                    RaiseSkeleton(self, At(ability.Allies!, rank), lines);
                    return true;
                case "ossuary":
                    for (int left = 3; left > 0; left--) if (!RaiseSkeleton(self, At(ability.Allies!, rank), lines, staysFor: 3)) break;
                    return true;
                case "rot":
                    foreach (Enemy enemy in _combat.Living.Where(e => e.Position[0] == _combat.Target.Position[0]))
                    {
                        // JAVASCRIPT BUG, copied: this Blight does no damage either, like the one from Withering Touch.
                        Afflict(enemy, "blight");
                        if (rank > 1) Afflict(enemy, "corpse_rot");
                    }
                    lines.Add($"{node.Name} spreads grave-cold rot through the row.");
                    return true;
                default:
                    return false;
            }
        }

        // ---- Acting ----

        /// <summary>Every summon attacks, right after the player's basic attack.</summary>
        public void SummonsAct(List<string> lines)
        {
            // JAVASCRIPT BUG, copied: this only happens after a basic attack. So do the rest of a summon's
            // round, such as how long it stays and a construct's repairs (`playerAttack` has
            // all of these, and `usePlayerAction` and the others don't).
            foreach (Companion summon in Summons())
            {
                if (_state.Combat == null || _state.Health <= 0 || !_combat.Living.Any()) return;
                if (summon.Alive) SummonAttacks(summon, lines);
            }
        }

        private void SummonAttacks(Companion summon, List<string> lines)
        {
            Enemy target = TargetOf(summon);
            int carvings = summon.Kind == SummonKind.Construct ? Rank("elemental_carvings") : 0;
            // JAVASCRIPT BUG, copied: with Spatial its attacks stay physical, because this is the element's
            // id, "transportation", and not its kind of damage (`elementKeyToDamageType`).
            if (carvings > 0) summon.Buffs.Replace(new Buff(BuffKind.Infused, 0, 0, element: ActiveElement));
            // JAVASCRIPT BUG, copied: when a familiar kills someone else than the enemy the player faces, the
            // one the player faces dies instead (`resolveKill` only knows `activeIndex`).
            int? damage = CompanionAttack(summon, target, summon.Kind != SummonKind.Familiar, lines);
            if (damage == null || !target.Alive) return;
            if (carvings > 0 && _rng.Next() < ByRank("elemental_carvings", 0.25, 0.5))
                ElementHits(ActiveElement!, _combat.Target, $"{Text.About(_data.Elements[ActiveElement!].Verb, target)} for {damage} damage", damage.Value, lines);
            if (summon.Kind == SummonKind.Familiar && Rank("breath_that_remains") > 0 && _rng.Next() < ByRank("breath_that_remains", 0.25, 0.5))
            {
                Afflict(target, "chilled");
                lines.Add($"{summon.Name}'s touch leaves {Text.WithThe(target.Template.Name)} Chilled.");
            }
        }

        // A familiar goes for anyone. The others help the player, or prefer the front row: a companion who
        // strikes back can kill the one the player faces before the player chooses another.
        private Enemy TargetOf(Companion summon)
        {
            List<Enemy> living = _combat.Living.ToList();
            if (summon.Kind != SummonKind.Familiar)
            {
                if (_combat.Target.Alive) return _combat.Target;
                List<Enemy> front = living.FindAll(e => e.Position[0] == 'F');
                if (front.Count > 0) living = front;
            }
            return living[_rng.Index(living.Count)];
        }

        /// <summary>The end of a round in which the player used a basic attack.</summary>
        public void EndSummonsRound(List<string> lines)
        {
            foreach (Companion summon in Summons())
            {
                if (summon.StaysFor == null || --summon.StaysFor > 0) continue;
                EndSummon(summon, $"{summon.Name}'s time is up, and it crumbles away.", lines);
            }
            if (_state.Combat == null) return;
            if (Rank("reinforced_carvings") == 0) return;
            foreach (Companion construct in Summons().Where(c => c.Kind == SummonKind.Construct && c.Health < c.MaxHealth))
            {
                int repaired = AtLeastOne(construct.MaxHealth * 0.05);
                construct.Heal(repaired);
                lines.Add($"{construct.Name} knits itself back together, repairing {repaired} Health.");
            }
        }

        // ---- Being attacked ----

        // Familiars are as likely to be attacked as one of them would be.
        private static List<Companion> WithOneFamiliar(List<Companion> companions)
        {
            List<Companion> familiars = companions.FindAll(c => c.Kind == SummonKind.Familiar);
            return familiars.Count < 2 ? companions : companions.FindAll(c => c.Kind != SummonKind.Familiar).Append(familiars[0]).ToList();
        }

        private Companion AnyFamiliar(Companion chosen)
        {
            if (chosen.Kind != SummonKind.Familiar) return chosen;
            List<Companion> familiars = Summons().FindAll(c => c.Kind == SummonKind.Familiar);
            return familiars[_rng.Index(familiars.Count)];
        }

        // Standing Guard: the oldest construct takes an attack meant for whoever has the least Health left.
        private Companion? StandGuard(Companion? target)
        {
            Companion? guard = Rank("standing_guard") > 0 ? Summons().Find(c => c.Kind == SummonKind.Construct) : null;
            if (guard == null) return target;
            Companion? weakest = null;
            double least = _state.Downed ? double.PositiveInfinity : HealthLeft(null);
            foreach (Companion companion in _state.Party.Where(c => c.Alive)) if (HealthLeft(companion) < least) (weakest, least) = (companion, HealthLeft(companion));
            return target == weakest ? guard : target;
        }

        // ---- Ending ----

        private void EndSummon(Companion summon, string line, List<string> lines)
        {
            summon.Alive = false;
            summon.Health = 0;
            lines.Add(line);
            if (_state.Combat == null) return;
            if (summon.Kind == SummonKind.Skeleton && Rank("bone_burst") > 0) BurstApart(summon, lines);
            // JAVASCRIPT BUG, copied: a new one never comes. It should after 5 rounds, but that only starts
            // for a reason nobody gives (`destroySummon` passes its `opts` on without the default reason).
        }

        private void BurstApart(Companion skeleton, List<string> lines)
        {
            int power = AtLeastOne(_state.Magic * 0.6);
            lines.Add($"{skeleton.Name} bursts apart in a wave of grave-cold rot.");
            foreach (Enemy enemy in _combat.Enemies.Where(e => e.Position[0] == skeleton.Position![0]))
            {
                if (_state.Combat == null) return;
                if (!enemy.Alive) continue;
                int damage = JsMath.Round(power * _data.DamageTagMultiplier(enemy.Template, "necrotic"));
                Hurt(enemy, damage, "physical");
                lines.Add($"{Text.WithThe(enemy.Template.Name, capitalize: true)} takes {damage} necrotic damage from the blast.");
                if (enemy.Hp <= 0) KillOne(enemy, lines);
            }
        }

        // JAVASCRIPT BUG, copied: nobody is told that they fall, or what their bones do to the enemies
        // (`resolvePlayerDefeatOrDowned` drops those lines). And with only summons beside them the player goes
        // down instead of losing, although nobody is left to fight on. That fight can't end: nothing the
        // player does works, and no enemy can finish them (`standingAllies` counts summons).
        private void SummonsFallWithPlayer()
        {
            foreach (Companion summon in Summons()) EndSummon(summon, "", new List<string>());
        }
    }
}
