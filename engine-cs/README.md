# Fragmenta's C# engine

The start of moving the combat engine from JavaScript to C# for Unity. It is a
plain .NET library with no Unity code in it, so it can be tested without the
Unity Editor. The JavaScript game stays the real game, and decides what is
correct, until this one matches it.

## What works

One player without gear against one Gloomhawk, a normal enemy that always
fights alone:

- Warrior, Scout and Apothecary, any race and any of its origins, levels 1-25
- enemy level and stats, ambushes, who acts first, hits and misses, damage
- Rending Peck and Gloom Dive, Bleeding and Disoriented
- fleeing, defeat, gold, loot, XP, level-ups, the clock and tiredness

## What doesn't yet

Mage and Bruise (they attack with elements), gear, companions, ability trees,
using items, injuries, groups of enemies, enemy passives, elites and bosses.
The engine stops with an error on a class, enemy group or data field it doesn't
support.

## Checking it

```
cd engine-cs
dotnet test
```

This needs the .NET 8 SDK. The tests replay fights recorded from the JavaScript
game. After every command they compare the printed lines, the number of random
numbers used, and the state of the character and the enemy.

To check many more fights than the committed ones, from the repository root:

```
node tools/unity/record_fights.js --bulk 10000 --seed 5 --out /tmp/fights.jsonl
FRAGMENTA_FIGHTS=/tmp/fights.jsonl dotnet test engine-cs
```

## When the JavaScript game changes

```
node tools/unity/export_data.js --check
node tools/unity/record_fights.js --check
```

If either says it is out of date, run it again without `--check`, then
`dotnet test`. A number that changed in `js/data` needs nothing more. If tests
fail, a rule changed and the C# needs the same change.

## Where things are

| Path | What it is |
|---|---|
| `src/Fragmenta.Engine` | the library (netstandard2.1 and C# 9, which Unity accepts) |
| `tests/Fragmenta.Engine.Tests` | the tests |
| `data/` | exported from `js/data`; don't edit by hand |
| `transcripts/` | recorded fights; don't edit by hand |
| `../tools/unity` | the exporter and the recorder |
