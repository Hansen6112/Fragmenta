using System;
using System.Collections.Generic;
using Newtonsoft.Json;

namespace Fragmenta.Engine
{
    /// <summary>
    /// The game's data, exported from js/data by tools/unity/export_data.js.
    /// Never edit the JSON by hand: change js/data and export again.
    /// </summary>
    public sealed class GameData
    {
        public PlayerRules Player = new PlayerRules();
        public Dictionary<string, Race> Races = new Dictionary<string, Race>();
        public Dictionary<string, Origin> Origins = new Dictionary<string, Origin>();
        public Dictionary<string, CharacterClass> Classes = new Dictionary<string, CharacterClass>();
        public Dictionary<string, CreatureTemplate> Creatures = new Dictionary<string, CreatureTemplate>();
        public Dictionary<string, EnemyAbility> Abilities = new Dictionary<string, EnemyAbility>();
        public Dictionary<string, StatusEffect> Statuses = new Dictionary<string, StatusEffect>();
        public Dictionary<string, Item> Items = new Dictionary<string, Item>();
        public Dictionary<int, List<string>> LootPools = new Dictionary<int, List<string>>();
        public Dictionary<int, string> ItemTierNames = new Dictionary<int, string>();
        public Dictionary<string, int> ItemTierBySpawnRarity = new Dictionary<string, int>();
        public Dictionary<string, string> StatLabels = new Dictionary<string, string>();
        public Dictionary<string, double> DangerClassMultipliers = new Dictionary<string, double>();
        public Dictionary<string, int> SpawnRarityRanks = new Dictionary<string, int>();
        public Dictionary<string, int> SpawnRarityUnlockLevels = new Dictionary<string, int>();
        public int NoHigherEnemiesThroughLevel;
        public List<Daypart> Dayparts = new List<Daypart>();
        public CalculatorRules Calculator = new CalculatorRules();

        /// <summary>
        /// Reads the exported JSON. A field this engine doesn't know is an
        /// error, so a mechanic that hasn't been ported can't be skipped silently.
        /// </summary>
        public static GameData FromJson(string json) =>
            JsonConvert.DeserializeObject<GameData>(json, new JsonSerializerSettings { MissingMemberHandling = MissingMemberHandling.Error })
            ?? throw new ArgumentException("The game data is empty.", nameof(json));
    }

    /// <summary>One number per stat. Growth tables leave out the stats they don't change.</summary>
    public sealed class StatTable
    {
        public double? Atk, Def, Health, Magic, Knowledge, Speed, Accuracy, Agility;
    }

    public sealed class PlayerRules
    {
        public StatTable Base = new StatTable();
        public StatTable GrowthBase = new StatTable();
        public double SecondaryGrowthRate;
        public double StatScale;
        public int LevelCap;
        public List<FatigueTier> FatigueTiers = new List<FatigueTier>();
    }

    public sealed class FatigueTier
    {
        public int MinDays;
        public string Id = "";
        public string Label = "";
        public double Mult;
    }

    public sealed class Race
    {
        public string Name = "";
        public int AtkMod, DefMod, HealthMod, MagicMod, KnowledgeMod, SpeedMod, AccuracyMod, AgilityMod;
    }

    public sealed class Origin
    {
        public string RaceKey = "";
        public int Gold;
        public List<string> Inventory = new List<string>();
        public StatTable GrowthMult = new StatTable();
    }

    public sealed class CharacterClass
    {
        public string Name = "";
        public StatTable GrowthMult = new StatTable();
        public StatTable SecondaryMult = new StatTable();
        /// <summary>Added to the chance to flee.</summary>
        public double StealthMod;
    }

    public sealed class CreatureTemplate
    {
        public string Name = "";
        public string Description = "";
        public string CombatNotes = "";
        public string DangerClass = "";
        public string SpawnRarity = "";
        public string SpawnGroup = "";
        public string Archetype = "";
        public string AttackType = "";
        public string Delivery = "";
        public string Faction = "";
        public string Group = "";
        public int[] LevelRange = Array.Empty<int>();
        public CreatureChart Chart = new CreatureChart();
        public List<string> Actives = new List<string>();
        /// <summary>Hand-written stats. The calculator's stats replace them, as in the JavaScript game.</summary>
        public int Hp, Atk, Def, Spd, Acc, Agi;
    }

    public sealed class CreatureChart
    {
        public string Archetype = "";
    }

    public sealed class EnemyAbility
    {
        public string Name = "";
        public string Type = "";
        public string DamageType = "";
        public int Cooldown;
        public double DmgMult;
        public Inflict? Inflict;
    }

    public sealed class Inflict
    {
        public string Status = "";
        public double Chance;
    }

    public sealed class StatusEffect
    {
        public string Name = "";
        public bool General;
        public string? DamageType;
        public DamageOverTime? Dot;
        public Debuff? Debuff;
        public bool Stackable;
        public int MaxStacks = 1;
        public int Turns;
    }

    public sealed class DamageOverTime
    {
        public double PctMaxHp;
    }

    public sealed class Debuff
    {
        public int Acc, Spd;
    }

    public sealed class Item
    {
        public string Slot = "";
        public int Tier;
        public List<ItemBonus> Bonuses = new List<ItemBonus>();
    }

    public sealed class ItemBonus
    {
        public string Stat = "";
        public double Amount;
    }

    public sealed class Daypart
    {
        public string Id = "";
        public int Start, End;
        public string Line = "";
    }

    public sealed class CalculatorRules
    {
        public int PlayerLevelCap, EnemyLevelCap;
        public Dictionary<string, ArchetypeChart> Chart = new Dictionary<string, ArchetypeChart>();
        public ArchetypeStats SharedGrowth = new ArchetypeStats();
        public double AbilityAllowance, MagicFromDefense;
        public double SolitaryShare, SolitaryAttackLimit;
        public List<FightPoints> NormalPointsByLevel = new List<FightPoints>();
        public double ThreatScale, SpeedValue;
        /// <summary>One row per level: health, attack, defense, magic, accuracy, agility, speed.</summary>
        public List<double[]> TypicalPlayer = new List<double[]>();
        public Dictionary<string, double> AbilityPrices = new Dictionary<string, double>();
        public double AccuracyBonusPrice, AccuracyBonusPriceMax, ExtraAbilityShare, HeavyHitTestedMax;
    }

    public sealed class ArchetypeChart
    {
        public ArchetypeStats Base = new ArchetypeStats();
        public ArchetypeStats Growth = new ArchetypeStats();
    }

    public sealed class ArchetypeStats
    {
        public double Health, Attack, Defense, Accuracy, Agility, Speed;
    }

    public sealed class FightPoints
    {
        /// <summary>Null on the last row, which covers every higher level.</summary>
        public int? MaxLevel;
        public double Points;
    }
}
