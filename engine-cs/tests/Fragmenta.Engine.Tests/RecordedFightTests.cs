using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using NUnit.Framework;

namespace Fragmenta.Engine.Tests;

public sealed class RecordedFightTests
{
    private static readonly GameData Data = Transcript.LoadData();

    [TestCase("warrior-wins")]
    [TestCase("scout-flees")]
    [TestCase("apothecary-falls")]
    [TestCase("warrior-beats-outlaws")]
    [TestCase("scout-fights-five")]
    [TestCase("warrior-in-gear")]
    [TestCase("archer-ignores-cover")]
    [TestCase("venom-too-weak")]
    [TestCase("bleeding-and-hamstrung")]
    [TestCase("mage-burns-outlaws")]
    [TestCase("bruise-freezes-boar")]
    public void Recorded_fight_plays_out_the_same(string name) =>
        Assert.That(Transcript.Parse(File.ReadAllText(Transcript.PathTo("transcripts", name + ".json"))).FirstDifference(Data), Is.Null);

    /// <summary>
    /// Many varied fights. Set FRAGMENTA_FIGHTS to a file made with
    /// record_fights.js --bulk or a similar option to check more than the committed ones.
    /// </summary>
    [TestCase("bulk.jsonl")]
    [TestCase("gear-effects.jsonl")]
    [TestCase("companions.jsonl")]
    [TestCase("spells.jsonl")]
    [TestCase("trees.jsonl")]
    [TestCase("scout-trees.jsonl")]
    [TestCase("apothecary-trees.jsonl")]
    [TestCase("mage-trees.jsonl")]
    [TestCase("bruise-trees.jsonl")]
    [TestCase("summons.jsonl")]
    [TestCase("regalia.jsonl")]
    public void Bulk_recorded_fights_play_out_the_same(string file)
    {
        string path = Environment.GetEnvironmentVariable("FRAGMENTA_FIGHTS") ?? Transcript.PathTo("transcripts", file);
        int count = 0;
        var differences = new List<string>();
        foreach (string line in File.ReadLines(path))
        {
            count++;
            string? difference = Transcript.Parse(line).FirstDifference(Data);
            if (difference != null) differences.Add(difference);
        }
        TestContext.Out.WriteLine($"{count - differences.Count} of {count} recordings match");
        Assert.That(count, Is.GreaterThan(0));
        Assert.That(differences, Is.Empty, string.Join("\n", differences.Take(3)));
    }

    /// <summary>
    /// Every creature at every level from 1 to 30. The solitary one is checked
    /// against every player level too, because only its stats depend on that.
    /// </summary>
    [Test]
    public void Enemy_stats_match_at_every_level()
    {
        var calculator = new EnemyCalculator(Data);
        int count = 0;
        foreach (string line in File.ReadLines(Transcript.PathTo("transcripts", "enemy-stats.jsonl")))
        {
            JArray row = JArray.Parse(line);
            CreatureTemplate creature = Data.Creatures[(string)row[0]!];
            int level = calculator.LevelFor(creature, (int)row[1]);
            EnemyStats s = calculator.Calculate(creature, level, (int)row[2]);
            Assert.That(new[] { level, s.Hp, s.Atk, s.Def, s.Magic ?? 0, s.Acc, s.Agi, s.Spd, s.RewardMult }, Is.EqualTo(row.Skip(3).Select(v => (double)v)), $"{row[0]} level {row[1]}, player level {row[2]}");
            count++;
        }
        Assert.That(count, Is.EqualTo(30 * 25 + 30 * (Data.Creatures.Count - 1)));
    }

    [Test]
    public void Data_with_an_unknown_field_is_refused() =>
        Assert.That(() => GameData.FromJson("{\"creatures\":{\"x\":{\"passives\":[\"thick_hide\"]}}}"), Throws.InstanceOf<JsonSerializationException>());

    [TestCase("Hands of the Seventh Duel")]
    public void Gear_that_is_not_ported_is_refused(string item)
    {
        var state = new GameState(Data, "human", "human_legionary", "warrior");
        state.Inventory.Add(item);
        Assert.That(() => new Game(Data, state, new Rng(1)).Equip(item), Throws.InstanceOf<NotSupportedException>());
        Assert.That(state.Inventory, Does.Contain(item));
    }

    [TestCase("Astra Sa'Lahru's Broken Crest")]
    [TestCase("Verdant Aegis")]
    public void Companion_gear_that_is_not_ported_is_refused(string item)
    {
        var state = new GameState(Data, "human", "human_legionary", "warrior");
        state.Recruit("kessa");
        state.Inventory.Add(item);
        Assert.That(() => new Game(Data, state, new Rng(1)).Give(item, "kessa"), Throws.InstanceOf<NotSupportedException>());
        Assert.That(state.Inventory, Does.Contain(item));
    }

    [Test]
    public void A_second_piece_of_Divine_Regalia_is_refused_for_a_companion()
    {
        var state = new GameState(Data, "human", "human_legionary", "warrior");
        state.Recruit("kessa");
        state.Inventory.AddRange(new[] { "Wayfinder's Compass", "Windstep Boots" });
        var game = new Game(Data, state, new Rng(1));
        game.Give("Wayfinder's Compass", "kessa");
        Assert.That(() => game.Give("Windstep Boots", "kessa"), Throws.InstanceOf<NotSupportedException>());
    }

    [TestCase("mage", null)]
    [TestCase("bruise", "plasma")]
    [TestCase("warrior", "fire")]
    public void A_character_whose_element_does_not_fit_the_class_is_refused(string characterClass, string? element) =>
        Assert.That(() => new GameState(Data, "human", "human_legionary", characterClass, element: element), Throws.ArgumentException);

    // C#'s own rounding gives 2 for 2.5, which would change damage.
    [TestCase(2.5, 3)]
    [TestCase(-2.5, -2)]
    [TestCase(0.49999999999999994, 0)]
    public void Halves_round_up_as_in_JavaScript(double value, int expected) => Assert.That(JsMath.Round(value), Is.EqualTo(expected));
}
