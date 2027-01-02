using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Fragmenta.Engine.Tests;

/// <summary>A fight recorded from the JavaScript game by tools/unity/record_fights.js.</summary>
public sealed class Transcript
{
    public string Name = "";
    public uint Seed;
    public RecordedCharacter Character = new();
    public List<RecordedStep> Steps = new();

    public static Transcript Parse(string json) => JsonConvert.DeserializeObject<Transcript>(json)!;

    public static string PathTo(params string[] parts) => Path.Combine(new[] { AppContext.BaseDirectory }.Concat(parts).ToArray());

    public static GameData LoadData() => GameData.FromJson(File.ReadAllText(PathTo("data", "basic_fight.json")), File.ReadAllText(PathTo("data", "items.json")));

    /// <summary>Plays the same commands in C#. Returns null, or a description of the first difference.</summary>
    public string? FirstDifference(GameData data)
    {
        if (Character.Pretend != null) data = Pretending(Character.Pretend);
        var state = new GameState(data, Character.Race, Character.Origin, Character.Class, Character.PointBuy, Character.Level, Character.Element)
        {
            Xp = Character.Xp,
            Hour = Character.Hour,
        };
        if (Character.AbilityPoints != null) state.AbilityPoints = Character.AbilityPoints.Value;
        if (Character.Souls != null) state.Souls = Character.Souls.Value;
        if (Character.Gold != null) state.Gold = Character.Gold.Value;
        state.Inventory.AddRange(Character.Items);
        foreach (string id in Character.Companions) state.Recruit(id);
        var rng = new Rng(Seed);
        var game = new Game(data, state, rng);

        for (int i = 0; i < Steps.Count; i++)
        {
            RecordedStep step = Steps[i];
            string where = $"{Name}, step {i + 1} ({step.Command})";
            List<string> lines = Run(game, data, step.Command);
            for (int n = 0; n < Math.Max(lines.Count, step.Lines.Count); n++)
            {
                string expected = n < step.Lines.Count ? step.Lines[n] : "(nothing)", actual = n < lines.Count ? lines[n] : "(nothing)";
                if (expected != actual) return $"{where}, line {n + 1}\n  JavaScript: {expected}\n  C#:         {actual}";
            }
            if (rng.Draws != step.Draws) return $"{where}: JavaScript had used {step.Draws} random numbers, C# {rng.Draws}";
            string? stateDifference = Compare(step.State, Snapshot(state, Character.Souls != null), "state");
            if (stateDifference != null) return $"{where}: {stateDifference}";
        }
        return null;
    }

    private static readonly Dictionary<string, GameData> Pretended = new();

    private static GameData Pretending(Pretend pretend)
    {
        string key = $"{pretend.AttackType} {pretend.WeakTo} {pretend.Resists} {pretend.AbilityType}";
        lock (Pretended)
        {
            if (Pretended.TryGetValue(key, out GameData? data)) return data;
            data = Pretended[key] = LoadData();
            foreach (CreatureTemplate creature in data.Creatures.Values)
            {
                creature.AttackType = pretend.AttackType ?? creature.AttackType;
                if (pretend.WeakTo != null) creature.DmgTags[pretend.WeakTo] = "weak";
                if (pretend.Resists != null) creature.DmgTags[pretend.Resists] = "resist";
            }
            if (pretend.AbilityType != null) foreach (EnemyAbility ability in data.Abilities.Values) ability.DamageType = pretend.AbilityType;
            return data;
        }
    }

    private static List<string> Run(Game game, GameData data, string command) => command.Split(' ', 2) switch
    {
        ["attack"] => game.Attack(),
        ["flee"] => game.Flee(),
        ["target"] => game.Target(null),
        ["target", var name] => game.Target(name),
        ["discover", var id] => Quietly(() => game.DiscoverTree(id)),
        ["hurt", var health] => Quietly(() => game.State.Health = int.Parse(health)),
        ["souls", var count] => Quietly(() => game.State.Souls = int.Parse(count)),
        ["moment", var id] => Quietly(() => game.ReachStoryMoment(id)),
        ["trees"] => game.ShowTrees(),
        ["train", var name] => game.Train(name),
        ["choose", "health" or "magic" or "defense" or "wisdom"] => game.ChooseGift(command[7..]),
        ["choose", var name] => game.ChooseElement(name),
        ["shift"] => game.Shift(),
        ["respec"] => game.Respec(),
        ["equip", var name] when name.EndsWith(" offhand") => game.Equip(name[..^8], inOffhand: true),
        ["equip", var name] => game.Equip(name),
        ["unequip", var name] => game.Unequip(name),
        ["give", var rest] => game.Give(rest.Split(" to ")[0], rest.Split(" to ")[1]),
        ["reclaim", var rest] => game.Reclaim(rest.Split(" from ")[0], rest.Split(" from ")[1]),
        ["stance", var rest] => game.SetStance(rest.Split(' ')[0], rest.Split(' ')[1]),
        ["formation", "auto"] => game.ResetPositions(),
        ["formation", var rest] => game.SetPosition(rest.Split(' ')[0], rest.Split(' ')[1]),
        ["encounter", var id] => game.StartFight(id),
        [var ability] when data.Elements.Any(e => e.Value.Ability.ToLowerInvariant() == ability) => game.UseElement(data.Elements.First(e => e.Value.Ability.ToLowerInvariant() == ability).Key),
        _ when AbilityNamed(data, command) is TreeNode node => game.UseAbility(node.Id),
        _ when Choices.Match(command) is { Success: true } m && AbilityNamed(data, m.Groups[1].Value) is TreeNode node => game.UseAbility(node.Id, Chosen(m.Groups[2]), Chosen(m.Groups[3])),
        _ => throw new InvalidDataException($"Unknown command in transcript: {command}"),
    };

    // "infuse weapon on kessa as frost"
    private static readonly Regex Choices = new("^(.+?)(?: on (.+?))?(?: as (\\S+))?$");

    private static string? Chosen(Group group) => group.Success ? group.Value : null;

    private static List<string> Quietly(Action action)
    {
        action();
        return new List<string>();
    }

    private static TreeNode? AbilityNamed(GameData data, string name) =>
        data.Trees.Values.SelectMany(trees => trees).SelectMany(t => t.Nodes).FirstOrDefault(n => n.Ability != null && n.Name.ToLowerInvariant() == name);

    private static readonly Dictionary<BuffKind, string> BuffNames = new()
    {
        [BuffKind.TakesLess] = "incomingDmgReductionPct", [BuffKind.TakesMore] = "incomingDmgIncreasePct", [BuffKind.Attack] = "atkPctBuff", [BuffKind.Defense] = "defPctBuff", [BuffKind.Dodge] = "dodgeChanceBuff",
        [BuffKind.Agility] = "agi", [BuffKind.Speed] = "spd", [BuffKind.LingeringSalve] = "lingeringSalveRegen", [BuffKind.BracingSalve] = "tonicActiveMarker", [BuffKind.Infused] = "infusedElement", [BuffKind.Ward] = "elementalWardPct",
        [BuffKind.NullField] = "nullFieldReductionPct", [BuffKind.RiverLight] = "bastionBarrier",
    };

    private static IEnumerable<string> Shown(Buffs buffs) => buffs.All.Select(b => FormattableString.Invariant($"{BuffNames[b.Kind]} {b.Amount} {b.TurnsLeft} {b.Element} {b.Status}").TrimEnd());

    // The same shape as snapshot() in record_fights.js.
    private static JObject Snapshot(GameState s, bool withRegalia)
    {
        JObject snapshot = SnapshotWithoutParty(s);
        if (withRegalia) snapshot["regalia"] = Regalia(s);
        CombatState? c = s.Combat;
        if (c != null && (s.Element != null || c.Casts > 0))
        {
            snapshot["combat"]!["casting"] = JObject.FromObject(new
            {
                casts = c.Casts, cooldowns = c.Cooldowns, defense = c.DefenseBuff, defenseTurns = c.DefenseBuffTurns, agility = c.Buffs.Of(BuffKind.Agility), aimed = c.Aimed,
            });
        }
        if (s.Learned.Count > 0)
        {
            var learned = s.Learned.Select(n => $"{n.Key} {n.Value}");
            snapshot["trees"] = c == null ? JObject.FromObject(new { learned }) : JObject.FromObject(new
            {
                learned, cooldowns = c.Cooldowns, advance = c.Advance, blocks = c.Blocks, rage = c.Rage, shield = c.TempHealth,
                turns = new[] { c.TauntTurns, c.SingleTauntTurns, c.OnslaughtTurns, c.ChosenTurns, c.FrenzyTurns, c.BracedTurns, c.IronMountainTurns, c.TitanTurns },
                nextAttack = c.NextAttack, buffs = Shown(c.Buffs), companionBuffs = s.Party.Select(p => Shown(p.Buffs)),
            });
            if (c != null && s.Class == "scout")
            {
                snapshot["trees"]!["scout"] = JObject.FromObject(new
                {
                    concealed = c.Concealed, marked = c.Marked == null ? (int?)null : c.Enemies.IndexOf(c.Marked), turns = new[] { c.UntouchableTurns, c.ShadowTurns, c.RunDownTurns },
                    hurt = c.TookDamage, draw = c.Draw, strikeBonus = c.StrikeBonus, packBonus = c.PackBonus, secondKnife = c.SecondKnife, apexUses = c.ApexUses,
                    staggers = c.HidingStaggers, struckFromHiding = c.StruckFromHiding,
                });
            }
            if (s.Element != null) snapshot["trees"]!["elements"] = new JArray(s.FirstElement!, s.SecondElement!, s.PendingElementChoice, s.ActiveElement!);
            if (c != null && s.Class == "mage")
            {
                snapshot["trees"]!["mage"] = JObject.FromObject(new
                {
                    turns = new[] { c.HandTurns, c.EvasionTurns }, avatar = c.AvatarTurns, counterspell = c.Counterspell, last = c.LastCast,
                    warded = new[] { c.Warded }.Concat(s.Party.Select(p => p.Warded)), shields = s.Party.Select(p => p.TempHealth), eroded = c.Enemies.Select(e => e.Eroded), constructsReturnIn = c.ConstructsReturnIn,
                });
            }
            if (c != null && s.Class == "bruise")
            {
                snapshot["trees"]!["bruise"] = JObject.FromObject(new
                {
                    strain = c.Strain, exhausted = c.Exhausted, turns = new[] { c.UnboundTurns, c.MistTurns, c.VeilTurns }, concealed = c.Concealed, position = c.PlayerPosition,
                    oldTricksUsed = c.OldTricksUsed, slipped = c.Slipped, partingShot = c.PartingShot, corpses = c.Corpses, grounded = c.Enemies.Select(e => e.Grounded && s.Learned.ContainsKey("grounding_rift")),
                    remembered = c.Remembered.Select(r => $"{r.Name} {r.Damage} {r.Element}"),
                });
            }
            if (c != null && s.Class == "apothecary")
            {
                snapshot["trees"]!["apothecary"] = JObject.FromObject(new
                {
                    volatility = c.Volatility, unbound = c.UnboundBonus, purge = c.PurgeBonus,
                    shields = s.Party.Select(p => p.TempHealth), freeActionsUsed = c.Spent,
                });
            }
        }
        if (s.Party.Count == 0) return snapshot;
        snapshot["party"] = JObject.FromObject(new
        {
            downed = s.Downed, injuries = Injuries(s.Injuries), position = s.Combat?.PlayerPosition, disrupted = s.Combat?.Enemies.Select(e => e.Disrupted),
            companions = s.Party.Select(c => c.Kind != null ? (object)new
            {
                summon = c.Kind.ToString()!.ToLowerInvariant(), name = c.Name, alive = c.Alive, position = c.Position, health = c.Health, maxHealth = c.MaxHealth, atk = c.Atk, def = c.SummonDefense, accuracy = c.SummonAccuracy, agility = c.SummonAgility, staysFor = c.StaysFor,
                statuses = c.Statuses.Select(p => new { id = p.Id, turnsLeft = p.TurnsLeft, stacks = p.Stacks }),
            } : new
            {
                id = c.Id, stance = c.Stance, alive = c.Alive, fading = c.Fading, resolve = c.Resolve, position = c.Position,
                health = c.Health, maxHealth = c.MaxHealth, atk = c.Atk, def = c.Def, magic = c.Magic, knowledge = c.Knowledge,
                speed = c.Speed, accuracy = c.Accuracy, agility = c.Agility, level = c.Level,
                equipment = Data(c.Equipment), injuries = Injuries(c.Injuries),
                statuses = c.Statuses.Select(p => new { id = p.Id, turnsLeft = p.TurnsLeft, stacks = p.Stacks }),
            }),
        });
        return snapshot;
    }

    private static JObject Regalia(GameState s)
    {
        object[] lasting = { s.VictorsMomentum, s.PassingWhisper, s.Souls, s.PendingSoulChoice, s.HealthFromSouls, s.MagicFromSouls, s.DefenseFromSouls };
        CombatState? c = s.Combat;
        return c == null ? JObject.FromObject(new { lasting, species = s.SpeciesRecorded }) : JObject.FromObject(new
        {
            lasting, species = s.SpeciesRecorded, round = c.Round, shield = c.TempHealth, cooldowns = c.Cooldowns,
            buffs = new[] { c.AttackBuff, c.AttackBuffTurns, c.MagicBuff, c.MagicBuffTurns, c.DefenseBuff, c.DefenseBuffTurns, c.KnowledgeBuff },
            avatars = Enum.GetValues<DivineAvatar>().Select(c.TurnsLeft),
            stacks = new[]
            {
                c.LivingCurrent, c.CompassionsGrace, c.EveryChoice, c.EndlessStudy, c.PerfectMemory, c.BattleTempered, c.UnwaveringDevotion, c.WorkRefines,
                c.WorthyChallenge, c.TemperedSteel, c.MomentumUnbound, c.Fortune, c.EndlessCurrent, c.WallsEndure, c.Reinforced, c.OrderedMind,
                c.CreatedAttack, c.CreatedMagic, c.EnduranceStacks,
            },
            chaos = c.Chaos, winds = c.Winds ?? -1,
            counters = new[] { c.CalmWaters, c.CalmWatersTurns, c.UnbrokenHits, c.UnbrokenTurns, c.TimelessGuardCooldown, c.UnyieldingWallCooldown, c.BloomTurns },
            pending = new[] { c.ThreadsPulled, c.CertainCrit, c.EnemyActedFirst },
        });
    }

    private static IEnumerable<string> Injuries(List<Injury> injuries) => (injuries.Select(i => $"{i.Id} {(i.Severe ? "severe" : "minor")}"));

    private static JObject SnapshotWithoutParty(GameState s) => JObject.FromObject(new
    {
        level = s.Level, xp = s.Xp, skillPoints = s.SkillPoints, abilityPoints = s.AbilityPoints, gold = s.Gold, inventory = s.Inventory,
        health = s.Health, maxHealth = s.MaxHealth, atk = s.Atk, def = s.Def, magic = s.Magic, knowledge = s.Knowledge,
        speed = s.Speed, accuracy = s.Accuracy, agility = s.Agility,
        equipment = Data(s.Equipment),
        day = s.Day, hour = s.Hour, minute = s.Minute,
        combat = s.Combat == null ? null : new
        {
            target = s.Combat.TargetIndex,
            enemies = s.Combat.Enemies.Select(e => new
            {
                id = e.Id, level = e.Level, alive = e.Alive, position = e.Position, hp = e.Hp, maxHp = e.Stats.Hp,
                atk = e.Stats.Atk, def = e.Def, magic = e.Stats.Magic ?? 0, spd = e.Stats.Spd, acc = e.Acc, agi = e.Stats.Agi,
                rewardMult = e.Stats.RewardMult, cooldowns = e.Cooldowns,
                statuses = Statuses(e),
            }),
            playerStatuses = s.Combat.PlayerStatuses.Select(p => new { id = p.Id, turnsLeft = p.TurnsLeft, stacks = p.Stacks }),
        },
    });

    private static Dictionary<string, object> Statuses(Enemy e)
    {
        var statuses = new Dictionary<string, object>();
        foreach (EnemyStatus s in e.Statuses)
        {
            var status = new Dictionary<string, object> { ["turnsLeft"] = s.TurnsLeft, ["stacks"] = s.Stacks, ["appliedBy"] = "player" };
            if (s.Damage > 0) status["dotPerTurn"] = s.Damage;
            if (s.Source != null) status["source"] = s.Source;
            if (s.Fresh != null) status["appliedThisTurn"] = s.Fresh;
            statuses[s.Effect.Id] = status;
        }
        return statuses;
    }

    private static readonly string[] Slots = { "mainhand", "offhand", "helmet", "chest", "gloves", "boots", "rings", "necklace", "cloak", "trinkets" };

    private static Dictionary<string, object?> Data(Equipment worn) =>
        Slots.ToDictionary(s => s, s => s == "trinkets" ? worn.In(s) : (object?)worn.In(s).FirstOrDefault());

    private static string? Compare(JToken expected, JToken actual, string path)
    {
        if (expected is JObject eo && actual is JObject ao)
        {
            foreach (string key in eo.Properties().Select(p => p.Name).Union(ao.Properties().Select(p => p.Name)))
            {
                string? d = Compare(eo[key] ?? JValue.CreateUndefined(), ao[key] ?? JValue.CreateUndefined(), $"{path}.{key}");
                if (d != null) return d;
            }
            return null;
        }
        if (expected is JArray ea && actual is JArray aa && ea.Count == aa.Count)
            return ea.Select((item, i) => Compare(item, aa[i], $"{path}[{i}]")).FirstOrDefault(d => d != null);
        // Whole numbers and decimals are one kind of number in JavaScript.
        bool same = IsNumber(expected) && IsNumber(actual) ? (double)expected == (double)actual : JToken.DeepEquals(expected, actual);
        return same ? null : $"{path} is {expected.ToString(Formatting.None)} in JavaScript, {actual.ToString(Formatting.None)} in C#";
    }

    private static bool IsNumber(JToken t) => t.Type is JTokenType.Integer or JTokenType.Float;
}

public sealed class RecordedCharacter
{
    public string Race = "", Origin = "", Class = "";
    public string? Element;
    public StatTable PointBuy = new();
    public int Level, Xp, Hour;
    public Pretend? Pretend;
    public int? AbilityPoints;
    public int? Gold;
    /// <summary>Kills that Soul Ledger has counted before. Only for fights about the Divine Regalia.</summary>
    public int? Souls;
    public List<string> Items = new();
    public List<string> Companions = new();
}

/// <summary>Changes to every creature, for what none of the ported ones can show.</summary>
public sealed class Pretend
{
    public string? AttackType, WeakTo, Resists, AbilityType;
}

public sealed class RecordedStep
{
    public string Command = "";
    public List<string> Lines = new();
    public int Draws;
    public JObject State = new();
}
