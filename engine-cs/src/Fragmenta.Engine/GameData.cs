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
        /// <summary>Who can join each creature's group, itself included. The order matters: groups are picked by position.</summary>
        public Dictionary<string, List<string>> Packmates = new Dictionary<string, List<string>>();
        public Dictionary<string, EnemyAbility> Abilities = new Dictionary<string, EnemyAbility>();
        public Dictionary<string, StatusEffect> Statuses = new Dictionary<string, StatusEffect>();
        public Dictionary<string, Element> Elements = new Dictionary<string, Element>();
        /// <summary>Statuses the player can give an enemy.</summary>
        public Dictionary<string, EnemyStatusEffect> EnemyStatuses = new Dictionary<string, EnemyStatusEffect>();
        /// <summary>Class to its ability trees.</summary>
        public Dictionary<string, List<AbilityTree>> Trees = new Dictionary<string, List<AbilityTree>>();
        /// <summary>What "resist" or "weak" to a damage type multiplies it by.</summary>
        public Dictionary<string, double> DamageTagMultipliers = new Dictionary<string, double>();
        /// <summary>Magic that adds 100% to a spell's damage.</summary>
        public double SpellPowerDivisor;
        /// <summary>Damage type to family, such as "poison" to "corrosive".</summary>
        public Dictionary<string, string> DamageFamilies = new Dictionary<string, string>();
        public Dictionary<string, CompanionTemplate> Companions = new Dictionary<string, CompanionTemplate>();
        public InjuryRules Injuries = new InjuryRules();
        public Dictionary<string, Item> Items = new Dictionary<string, Item>();
        /// <summary>Slots for starting belongings that have no Item.</summary>
        public Dictionary<string, string> UndefinedItemSlots = new Dictionary<string, string>();
        public Dictionary<string, ItemSet> Sets = new Dictionary<string, ItemSet>();
        /// <summary>Item effects that change nothing that has been ported so far.</summary>
        public List<string> InertEffects = new List<string>();
        /// <summary>Item effects that change nothing when a companion wears the item.</summary>
        public List<string> CompanionInertEffects = new List<string>();
        public List<string> CompanionUnportedItems = new List<string>();
        public List<EquipSlot> EquipSlots = new List<EquipSlot>();
        public List<string> TwoHandedCategories = new List<string>();
        /// <summary>Weapons that can be held in the off hand.</summary>
        public List<string> OffhandWeaponCategories = new List<string>();
        /// <summary>The most that several damage bonuses of one kind can add up to.</summary>
        public DamageBonusCaps DamageBonusCaps = new DamageBonusCaps();
        public Dictionary<int, List<string>> LootPools = new Dictionary<int, List<string>>();
        public Dictionary<int, string> ItemTierNames = new Dictionary<int, string>();
        public Dictionary<string, int> ItemTierBySpawnRarity = new Dictionary<string, int>();
        public Dictionary<string, string> StatLabels = new Dictionary<string, string>();
        public Dictionary<string, double> DangerClassMultipliers = new Dictionary<string, double>();
        public Dictionary<string, int> SpawnRarityRanks = new Dictionary<string, int>();
        public Dictionary<string, int> SpawnRarityUnlockLevels = new Dictionary<string, int>();
        public EncounterRules Encounters = new EncounterRules();
        public FormationRules Formation = new FormationRules();
        public HandWrittenStatRules HandWrittenStats = new HandWrittenStatRules();
        public int NoHigherEnemiesThroughLevel;
        public List<Daypart> Dayparts = new List<Daypart>();
        public CalculatorRules Calculator = new CalculatorRules();

        /// <summary>1, unless the creature resists or is weak to this type of damage.</summary>
        internal double DamageTagMultiplier(CreatureTemplate creature, string damageType) =>
            creature.DmgTags.TryGetValue(damageType, out string? tag) ? DamageTagMultipliers[tag] : 1;

        /// <summary>
        /// Reads the exported JSON files. A field this engine doesn't know is an
        /// error, so a mechanic that hasn't been ported can't be skipped silently.
        /// </summary>
        public static GameData FromJson(params string[] files)
        {
            var data = new GameData();
            foreach (string json in files) JsonConvert.PopulateObject(json, data, new JsonSerializerSettings { MissingMemberHandling = MissingMemberHandling.Error });
            return data;
        }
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
        /// <summary>Attacks with an element instead of a weapon.</summary>
        public bool IsMage;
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
        /// <summary>The largest group it leads, and how many of it can join another's.</summary>
        public int? MaxGroupSize;
        /// <summary>Null for an enemy the calculator doesn't cover yet: its hand-written stats are used.</summary>
        public CreatureChart? Chart;
        public List<string> Actives = new List<string>();
        /// <summary>Damage types it resists or is weak to.</summary>
        public Dictionary<string, string> DmgTags = new Dictionary<string, string>();
        /// <summary>Hand-written stats. With a Chart, the calculator's stats replace them.</summary>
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
        /// <summary>Null when it is delivered the same way as the creature's basic attack.</summary>
        public string? Delivery;
        public int Cooldown;
        public double DmgMult;
        public int AccBonus;
        /// <summary>Set the Spear answers it.</summary>
        public bool ChargeOrPounce;
        public Inflict? Inflict;
        /// <summary>Hits harder when the player has this status.</summary>
        public BonusVsStatus? BonusVsStatus;
        /// <summary>What using it costs the creature, whether or not it hits.</summary>
        public SelfDebuff? SelfDebuff;
    }

    public sealed class BonusVsStatus
    {
        public string Status = "";
        public double Mult;
    }

    public sealed class SelfDebuff
    {
        public int Def;
        public int Turns;
    }

    public sealed class Inflict
    {
        /// <summary>Null when Custom is used instead.</summary>
        public string? Status;
        public CustomInflict? Custom;
        public double Chance = 1;
    }

    /// <summary>A stat penalty that isn't one of the named statuses.</summary>
    public sealed class CustomInflict
    {
        public int Def;
        public int Turns;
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

        internal StatusEffect WithDefensePenalty(int def)
        {
            var copy = (StatusEffect)MemberwiseClone();
            copy.Debuff = new Debuff { Acc = Debuff!.Acc, Spd = Debuff.Spd, Def = def };
            return copy;
        }

        /// <summary>What it becomes when it is inflicted again before it ends.</summary>
        public string? EscalatesTo;
    }

    public sealed class DamageOverTime
    {
        public double PctMaxHp;
    }

    public sealed class Debuff
    {
        public int Acc, Spd, Def;
    }

    /// <summary>An element and the ability that comes with it. "{target}" in the text is the enemy's name without its article.</summary>
    public sealed class Element
    {
        public string Name = "", DamageType = "";
        /// <summary>The kind of damage that someone with this element takes more of.</summary>
        public string WeakTo = "";
        /// <summary>The start of the line for a hit, up to the damage.</summary>
        public string Verb = "";
        public string DeathLine = "";
        public string Ability = "";
        /// <summary>Null for an ability that isn't aimed at an enemy.</summary>
        public string? MissLine;
        public int KnowledgeRequired, Cooldown;
        public double DamageMult = 1;
    }

    public sealed class EnemyStatusEffect
    {
        public string Id = "", Name = "";
        public string? DamageType;
        public int Turns, MaxStacks = 1;
        /// <summary>It loses its turn instead of a round of this.</summary>
        public bool SkipsTurn;
        /// <summary>What it becomes when it is given again before it ends.</summary>
        public string? EscalatesTo;
        public EnemyDebuff Debuff = new EnemyDebuff();
    }

    public sealed class EnemyDebuff
    {
        public int Atk, Def, Acc, Agi, Spd;
        /// <summary>The part of a stat it loses, such as -0.15.</summary>
        public double DefPct, AtkPct, AgiPct, SpdPct;
    }

    public sealed class Item
    {
        public string Slot = "";
        public int Tier;
        public List<ItemBonus> Bonuses = new List<ItemBonus>();
        public List<string> Effects = new List<string>();
        public string? Set;
        public string? WeaponCategory;
        /// <summary>"light" or "heavy", for some armor worn on the chest.</summary>
        public string? ArmorWeight;
        public string? DamageType;
        /// <summary>For something that gets a fallen companion or player back up: the part of their Health they get.</summary>
        public double? RallyPct;
    }

    public sealed class ItemSet
    {
        /// <summary>Number of pieces to the stats they add.</summary>
        public Dictionary<int, Dictionary<string, double>> Bonuses = new Dictionary<int, Dictionary<string, double>>();
        /// <summary>What it does besides adding to stats, to the number of pieces that takes.</summary>
        public Dictionary<string, int> Specials = new Dictionary<string, int>();
        /// <summary>The number of pieces at which it does something that isn't ported.</summary>
        public int? FirstUnportedTier;
        /// <summary>The same when a companion wears it.</summary>
        public int? CompanionFirstUnportedTier;
    }

    public sealed class EquipSlot
    {
        public string Id = "", Label = "";
        public int Capacity;
    }

    public sealed class DamageBonusCaps
    {
        public double Conditional, Stacking, Burst;
        /// <summary>The same for what makes the player take less damage.</summary>
        public double IncomingMitigation;
    }

    public sealed class AbilityTree
    {
        public string Id = "", Name = "";
        /// <summary>"visible", "secret" (has to be discovered) or "advanced".</summary>
        public string Kind = "";
        // What opens an advanced tree: a story moment, and points in one of the others.
        public string? StoryFlag;
        public List<string> BaseTrees = new List<string>();
        public int BasePoints;
        /// <summary>Points in a tier of it change the element of the player's magic.</summary>
        public Attunement? Attunement;
        /// <summary>Tier to the points in this tree that open it.</summary>
        public Dictionary<int, int> TierPoints = new Dictionary<int, int>();
        public List<TreeNode> Nodes = new List<TreeNode>();
    }

    public sealed class TreeNode
    {
        public string Id = "", Name = "";
        public int Tier, MaxRank;
        /// <summary>The one to learn first.</summary>
        public string? Prereq;
        /// <summary>Learning one side of a fork closes the other.</summary>
        public string? Fork;
        /// <summary>Learning any of these closes this.</summary>
        public List<string> ExclusiveWith = new List<string>();
        public PointsNeeded? CrossTreePrereq;
        public double MaxHealthPctBonus;
        /// <summary>Magic it adds at each rank, before it is scaled.</summary>
        public List<int>? MagicBonus;
        /// <summary>The same for Speed, which isn't scaled.</summary>
        public List<int>? SpeedBonus;
        /// <summary>Statuses nobody can give the player any more.</summary>
        public List<string> ImmuneTo = new List<string>();
        /// <summary>Null for a passive one.</summary>
        public TreeAbility? Ability;
    }

    public sealed class Attunement
    {
        public int Tier;
        public string Element = "", Name = "";
        /// <summary>The kind of damage it makes the player take more of.</summary>
        public string WeakTo = "";
    }

    public sealed class RankNeeded
    {
        public string Node = "";
        public int Rank;
    }

    public sealed class PointsNeeded
    {
        public string TreeId = "";
        public int Points;
    }

    /// <summary>An ability from a tree. Lists have one entry for each rank.</summary>
    public sealed class TreeAbility
    {
        public int? Cooldown;
        /// <summary>Instead, when it depends on the rank.</summary>
        public List<int>? Cooldowns;
        public bool NeedsShield, OncePerFight;
        /// <summary>Using it doesn't take the player's turn.</summary>
        public bool FreeAction;
        public int NeedsRage;
        public int Turns;
        /// <summary>Instead, when it depends on the rank.</summary>
        public List<int>? TurnsByRank;
        /// <summary>It lasts a round longer when this is learned.</summary>
        public string? BonusTurnsFrom;
        public List<bool>? TauntsAll;
        /// <summary>What it gives the player, and each companion.</summary>
        public List<double>? Self, Allies;
        /// <summary>The part of the player's Health it costs.</summary>
        public double HealthCost;
        /// <summary>How much more damage the player takes.</summary>
        public double TakesMore;
        /// <summary>How likely it is to cost that Health.</summary>
        public double Chance;
        /// <summary>How much less damage of the player's element it lets someone take.</summary>
        public List<double>? Ward;
        /// <summary>The part of maximum Health that is given as Temporary Health.</summary>
        public List<double>? Barrier;
        /// <summary>It can be used on a companion instead. For Panacea, which heals everyone, that changes nothing.</summary>
        public bool OnFriend;
        /// <summary>One of the Apothecary's tonics, which Long Brew makes last longer.</summary>
        public bool Tonic;
        /// <summary>The rank of Double Dose at which the player gets it too when it is for a companion.</summary>
        public int SecondDose;
        /// <summary>What else it gives: Speed to the player, or Defense to everyone.</summary>
        public List<double>? SelfSpeed, AlsoDefense;
        /// <summary>It doesn't take the player's turn the first time in a fight when this is learned.</summary>
        public string? FreeOnceWith;
        /// <summary>The elements to choose from, each with the status that comes with it, if any.</summary>
        public Dictionary<string, string?>? Elements;
        public string? DefaultElement;
        /// <summary>Null for anything that isn't an attack.</summary>
        public TreeAttack? Attack;
    }

    /// <summary>"{target}" in the text is the enemy's name without its article.</summary>
    public sealed class TreeAttack
    {
        public string Name = "", MissLine = "", HitLine = "";
        /// <summary>Null for the weapon's own.</summary>
        public string? DamageType;
        /// <summary>The part of the player's Attack it uses, or a random part between two.</summary>
        public List<double>? Damage;
        public double[]? DamageRange;
        /// <summary>Instead, the part of their Magic, which makes it a spell. `Others` is then too.</summary>
        public List<double>? Magic;
        /// <summary>The Mage's: one hit for each of their two elements.</summary>
        public bool Twin;
        /// <summary>How many bolts, the first at the target and the others at anyone.</summary>
        public int Bolts;
        /// <summary>Instead, a random number of them between two.</summary>
        public int[]? BoltRange;
        /// <summary>Its damage is of the player's element, and not of a kind of its own.</summary>
        public bool OfElement;
        /// <summary>The Strain it adds.</summary>
        public int Strain;
        /// <summary>It spends all Strain, for more damage.</summary>
        public bool SpendsStrain;
        /// <summary>Cover and the back row make it weaker, like a weapon's hit. Only a Bruise's are.</summary>
        public bool Melee;
        /// <summary>An enemy can't counter it. No ported enemy counters.</summary>
        public bool Uncounterable;
        /// <summary>The player changes rows before it.</summary>
        public bool ChangesRow;
        /// <summary>The part of the last enemy ability's strength that it uses, with the same kind of damage.</summary>
        public List<double>? Turned;
        /// <summary>The part of its damage that the player's element adds after it.</summary>
        public List<double>? Rune;
        /// <summary>More Magic for every tenth of the player's Health that is missing.</summary>
        public List<double>? MagicPerMissingTenth;
        /// <summary>It uses twice the Magic when the player has less than this part of their Health.</summary>
        public double DoublesBelowHealth;
        /// <summary>The part of their Attack that is added to their Magic.</summary>
        public List<double>? AttackToo;
        /// <summary>The chance that the player's element does to an enemy what its own ability would.</summary>
        public double? ElementHits;
        /// <summary>It always does when this is learned.</summary>
        public RankNeeded? ElementHitsSurely;
        /// <summary>What that lasts is multiplied by this.</summary>
        public double ElementTurns = 1;
        /// <summary>With Warded Strikes, the part of the damage that becomes Temporary Health.</summary>
        public List<double>? ShieldFrom;
        /// <summary>The elements to choose its damage from, each with its status.</summary>
        public Dictionary<string, string?>? Elements;
        public string? DefaultElement;
        /// <summary>It builds up Volatility, and Packed Powder lets it reach everyone.</summary>
        public bool Bomb, PackedPowder;
        public bool SpendsVolatility;
        /// <summary>It first takes every status from the player's side.</summary>
        public bool Purges;
        public List<double>? IgnoresDefense;
        /// <summary>For everyone else, always or only when the player's Health is below a part.</summary>
        public List<double>? Others;
        public bool HitsOthers;
        public double? OthersBelowHealth;
        /// <summary>The others are only those in the front row, or only whoever stands behind the target.</summary>
        public bool OthersInFront, OthersBehind;
        /// <summary>The others are only those in the same row.</summary>
        public bool OthersInRow;
        /// <summary>What each hit after the first does, and how many there are.</summary>
        public List<double>? FollowUp;
        public int FollowUps;
        /// <summary>The number of swings, each at a random enemy, and what each does.</summary>
        public List<int>? Spread;
        public double SpreadDamage;
        /// <summary>The number of hits on one enemy.</summary>
        public List<int>? Hits;
        public List<string>? Statuses;
        /// <summary>Null for as long as the status usually lasts.</summary>
        public List<int>? StatusTurns;
        /// <summary>One more status, which isn't mentioned.</summary>
        public string? AlsoStatus;
        public int AlsoStatusRank;
        public List<int>? AlsoStatusTurns;
        /// <summary>The name of a rule that is written in C#.</summary>
        public string? Special;
        /// <summary>How much more damage the player takes for a round.</summary>
        public double TakesMore;
        /// <summary>A better chance to dodge for a round.</summary>
        public double Dodge;
        /// <summary>A Legion set can answer low Health after it, as after a basic attack.</summary>
        public bool HoldsTheLine;
        public int RageCost;
        /// <summary>Bonebreaker makes it ignore some Defense.</summary>
        public bool SpendsRage;
        /// <summary>Spends all Rage for this much damage each, if there is enough.</summary>
        public List<double>? DamagePerRage;
        public int LeastRage;
        /// <summary>Spends all Rage for one hit for every so many.</summary>
        public int RagePerHit;
        public double CritChance;
        /// <summary>What it multiplies the chance of a critical hit by, if anything.</summary>
        public double CritMultiplier;
        public bool NeverMisses;
        /// <summary>The target doesn't act after it this round.</summary>
        public bool Decoys;
        /// <summary>It kills an enemy with less than this part of its Health.</summary>
        public List<double>? ExecutesBelow;
        /// <summary>Rounds that every enemy is staggered for.</summary>
        public int StaggersAll;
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

    public sealed class EncounterRules
    {
        /// <summary>The largest group for each player level.</summary>
        public List<GroupSizeCap> GroupSizeCaps = new List<GroupSizeCap>();
        /// <summary>The lowest and highest share of the fight's points a group is worth.</summary>
        public double[] NormalFill = Array.Empty<double>(), LightFill = Array.Empty<double>();
        public double LightChance;
    }

    public sealed class GroupSizeCap
    {
        /// <summary>Null on the last row, which covers every higher level.</summary>
        public int? MaxLevel;
        public int Cap;
    }

    public sealed class FormationRules
    {
        // For anyone in the back row with somebody standing in front of them.
        public int CoverAccuracyBonus;
        public double CoverDamageReduction, BackRowMeleePenalty;

        /// <summary>How likely enemies are to go for the player rather than a companion.</summary>
        public double PlayerTargetShareWeight, PlayerTargetShareFloor;
        /// <summary>How an attack's delivery, such as "melee", changes who it is aimed at.</summary>
        public Dictionary<string, TargetPositionFactors> TargetPositionFactors = new Dictionary<string, TargetPositionFactors>();
    }

    public sealed class TargetPositionFactors
    {
        public double Front, BackUncovered, BackCovered;
    }

    public sealed class CompanionTemplate
    {
        public string Name = "";
        /// <summary>Added to the same base stats the player has.</summary>
        public StatTable Mods = new StatTable();
        public StatTable Growth = new StatTable();
        /// <summary>Hits they survive after falling.</summary>
        public int Resolve;
        /// <summary>How likely an enemy is to go for them once they have fallen: 1 is as likely as before.</summary>
        public double FadingTargetWeight;
        public Dictionary<string, string> StartingEquipment = new Dictionary<string, string>();
        /// <summary>Their own abilities, or null for one who only follows a stance.</summary>
        public CompanionKit? Kit;
    }

    public sealed class CompanionKit
    {
        public List<KitAbility> Actives = new List<KitAbility>();
        public List<KitPassive> Passives = new List<KitPassive>();
        public CompanionVulnerability Vulnerability = new CompanionVulnerability();
    }

    public sealed class CompanionVulnerability
    {
        public List<string> Statuses = new List<string>();
        public double Multiplier;
    }

    public sealed class KitAbility
    {
        public string Id = "", Name = "";
        public int Level, Cooldown;
        public double AtkMult, DefIgnorePct, SplashAtkMult;
        public bool SplashAll, ConsumesEmpoweredStrike;
        public int AccuracyDebuff, AccuracyDebuffTurns;
        public int TauntTurns, DmgReductionTurns, BonusDefTurns, RetaliateTurns;
        public double DmgReductionPct, BonusDef, RetaliatePct;
        public double HealPct, EmpoweredStrikePct, UltimateAtkPct;
        public int EmpoweredStrikeTurns, UltimateTurns;
    }

    public sealed class KitPassive
    {
        public string Id = "", Name = "";
        public int Level;
        public double FloorPct, Threshold, DmgReductionPct, PctPer10, CapPct;
    }

    public sealed class InjuryRules
    {
        public double MinorPenalty, SeverePenalty;
        /// <summary>The most injuries one person can have.</summary>
        public int MaxSlots;
        /// <summary>A fall is fatal at this many, counting severe ones twice.</summary>
        public int MaxLoad;
        public Dictionary<string, InjurySlot> Slots = new Dictionary<string, InjurySlot>();
        public Dictionary<string, List<string>> SlotsByDamageType = new Dictionary<string, List<string>>();
    }

    public sealed class InjurySlot
    {
        public string Name = "", Stat = "";
    }

    public sealed class HandWrittenStatRules
    {
        public Dictionary<string, ArchetypeStats> Archetypes = new Dictionary<string, ArchetypeStats>();
        public double GrowthPerLevel, SecondaryGrowthPerLevel;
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
