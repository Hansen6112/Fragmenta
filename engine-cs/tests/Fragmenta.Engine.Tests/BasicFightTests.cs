using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json;
using NUnit.Framework;

namespace Fragmenta.Engine.Tests;

public sealed class BasicFightTests
{
    private static readonly GameData Data = Transcript.LoadData();

    [TestCase("warrior-wins")]
    [TestCase("scout-flees")]
    [TestCase("apothecary-falls")]
    public void Recorded_fight_plays_out_the_same(string name) =>
        Assert.That(Transcript.Parse(File.ReadAllText(Transcript.PathTo("transcripts", name + ".json"))).FirstDifference(Data), Is.Null);

    /// <summary>
    /// Many varied fights. Set FRAGMENTA_FIGHTS to a file made with
    /// record_fights.js --bulk to check more than the committed ones.
    /// </summary>
    [Test]
    public void Bulk_recorded_fights_play_out_the_same()
    {
        string path = Environment.GetEnvironmentVariable("FRAGMENTA_FIGHTS") ?? Transcript.PathTo("transcripts", "bulk.jsonl");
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

    /// <summary>Every enemy level from 1 to 30 against every player level from 1 to 25.</summary>
    [Test]
    public void Enemy_stats_match_at_every_level()
    {
        var calculator = new EnemyCalculator(Data);
        int count = 0;
        foreach (string line in File.ReadLines(Transcript.PathTo("transcripts", "gloomhawk-stats.jsonl")))
        {
            double[] row = JsonConvert.DeserializeObject<double[]>(line)!;
            EnemyStats s = calculator.Calculate(Data.Creatures["gloomhawk"], (int)row[0], (int)row[1]);
            Assert.That(new[] { s.Hp, s.Atk, s.Def, s.Magic, s.Acc, s.Agi, s.Spd, s.RewardMult }, Is.EqualTo(row.Skip(2)), $"enemy level {row[0]}, player level {row[1]}");
            count++;
        }
        Assert.That(count, Is.EqualTo(30 * 25));
    }

    [Test]
    public void Data_with_an_unknown_field_is_refused() =>
        Assert.That(() => GameData.FromJson("{\"creatures\":{\"x\":{\"passives\":[\"thick_hide\"]}}}"), Throws.InstanceOf<JsonSerializationException>());

    // C#'s own rounding gives 2 for 2.5, which would change damage.
    [TestCase(2.5, 3)]
    [TestCase(-2.5, -2)]
    [TestCase(0.49999999999999994, 0)]
    public void Halves_round_up_as_in_JavaScript(double value, int expected) => Assert.That(JsMath.Round(value), Is.EqualTo(expected));
}
