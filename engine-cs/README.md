# Fragmenta's C# engine

The start of moving the combat engine from JavaScript to C# for Unity. It is a
plain .NET library with no Unity code in it, so it can be tested without the
Unity Editor. The JavaScript game stays the real game, and decides what is
correct, until this one matches it.

## What works

One player, with or without gear and companions, against normal enemies, alone or
in groups of up to five. The ten enemies so far are Gloomhawk (always alone), Stoneback Beetle,
Mirrorfish, Cave Scorpion, Ridgeback Boar, Veilwing, The Turned, A Lesser,
Street Bandit and Hired Blade.

- all five classes, any race and any of its origins, levels 1-25
- enemy level and stats, ambushes, who acts first, hits and misses, damage
- who joins a group, where each enemy stands, and what cover changes
- choosing a target, killing enemies one at a time
- the nine elements: a Mage's or Bruise's attacks, the ability each element has,
  cooldowns, what an ability leaves on an enemy (Burning, Shocked, Corrosion,
  Stagger, Chilled, Frozen), and enemies that are weak or resistant
- the Warrior's six ability trees (Bulwark, Breaker, Onslaught, Kar'Mhal's Rite,
  Berserker, Juggernaut): finding a tree, points, learning, forks, starting
  over, and all 52 abilities in a fight
- the Scout's six (Marksman, Skirmisher, Lancer, The Predator's Way, Hunt
  Master, Nightblade), also with 52 abilities
- the Apothecary's six (Remedies, Tonics, Toxins, Deepfire Alchemy, Plague
  Doctor, Elementist), with another 52: healing, tonics, vials and bombs, and
  passing statuses and elements around
- each enemy's abilities, with Bleeding, Venomed, Disoriented, Drowsy, Asleep
  and Defense penalties
- putting gear on and taking it off, two-handed weapons, what items and sets
  add to stats, 46 item effects and every bonus of the 34 ordinary sets
- Kessa and Hadrian fighting beside the player: stances, formation, who enemies
  attack, Hadrian's abilities, falling, injuries, dying, smelling salts, and
  giving them gear and taking it back
- fleeing, defeat, gold, loot, XP, level-ups, the clock and tiredness

## What doesn't yet

The ability trees of the Mage and the Bruise, a second element, the 12 Divine Regalia sets, First Sword's
Regalia at six pieces, using items, treating injuries, recruiting companions,
what becomes of a dead one, Hadrian's quest and its rewards, enemies that attack from range or have passives, elites and bosses.
The engine stops with an error on a class, enemy, item or data field it doesn't
support.

1,780 of the 1,842 items that can be worn work. The rest are nearly all one of a
kind. `tools/unity/ported_gear.js` lists the effects and set bonuses that are
ported, and those that change nothing yet because they are about travel, shops,
other classes' ability trees or elites, or because the game only reads them for enemies.

For a companion, ten item effects and the bonuses of the ordinary sets are
ported. 1,821 items can be given to one. Items with one of 13 other effects, two
pieces of one Divine Regalia and Hadrian's quest rewards are refused.

## JavaScript bugs it copies

It has to match the JavaScript game, so these are the same in both. Fix them in
`js/` first, then here.

In the Apothecary's ability trees:

- Weakened Host never does anything: it looks for statuses on the creature, but
  they are kept beside it (`weakenedHostDirectApply`).
- Purge does next to no damage. It uses none of the player's Magic, so its bonus
  for each status it clears has nothing to add to.
- The Venom from Venom Vial, Tainted Cloud and Plague Draught and the Burning
  from Velth Charge and Valdrek Charge do no damage each round
  (`inflictStatusOnHit` gives them no amount).
- Elemental Reaction, Chain Reaction, Leech Draught and Black Remedy's healing
  work but print nothing, not even when Chain Reaction kills an enemy and gives
  gold: `rollPlayerDamageCoreForPipeline` drops what `runReactionHook` returns.
- A second Sleeping Draught turns Drowsy into Asleep, which is better for the
  enemy: nothing reads Asleep, and the penalties of Drowsy are gone.
- Bitter Cure and Transfusion can't be used on a companion, although their code
  allows for one (`matchTreeAbilityVerb`, `useTreeUtilityAbility`).
- Elemental Ward does nothing on a companion, because an attack on one doesn't
  say what kind it is.
- The Defense from Fortify and Elixir of the Unbroken does nothing for a
  companion (`effectiveAllyDef`).
- An infused weapon doesn't change the kind of damage, for the player or a
  companion, so weaknesses don't matter, and a companion gets nothing from
  Resonance. With Elemental Communion only companions' attacks give the status.
- An element chosen for Infuse Weapon, Elemental Ward or Elemental Communion is
  used again the next time none is chosen (`pendingUtilityElementChoice`).
- A free strike, such as Riposte, still gets the bonuses of the last vial, bomb
  or Purge, even rounds later (`actionIdInFlight`).

In the Scout's ability trees:

- With Pack Instinct or Kill Zone, a basic attack or a free strike (Riposte,
  Countercut, Set the Spear) that hits stops the game with an error:
  `applyOpeningReach` and the others leave `state` out of what they pass to
  `calculateLateOutgoingMultiplier`. This is the one thing the C# doesn't copy.
  Recordings end just before it.
- Pack Instinct and Kill Zone double the damage instead of adding 10% and 15% or
  25%. Their values are 1.1 and 1.15 where 0.1 and 0.15 belong.
- Balanced Grip and Light Step do nothing, because nothing reads the Agility and
  Speed they give (`effectivePlayerAgility`).
- Hiding does nothing without a companion. Enemies should lose 25 Accuracy, but
  nothing reads `concealedAccuracyPenalty`.
- Shrouded Execution only works during Master of Shadows, because attacking has
  already ended hiding when it looks. So does Grim Harvest, except that with
  Aunel, which hides the player after a kill, it always works.
- An attack strengthened by Feint or Aunel ends hiding before the Nightblade's
  own rule does, so Twice the Knife gets nothing, and Master of Shadows ends
  early.
- Exploit the Gap needs a Staggered enemy, but nothing the Scout has Staggers
  one. Only Concuss, from an item with Trailblazer, does.
- Relentless Tracking counts up to three stacks, but only one lowers Defense
  (`enemyStatusStatTotalImpl`).
- Slowed doesn't slow enemies: nothing reads `spdPct` and `agiPct` for them.
- The Bleed from Thoren does no damage (`inflictStatusOnHit` gives it no
  amount).
- When Volley, Sweep or Impaler hits several enemies, Apex Hunter limits the
  damage to all of them by the Health of the one the player faces.
- Aimed Shot's Accuracy also counts for Riposte, Countercut and Set the Spear
  until the next attack.
- Master of Shadows prints the line of Unending Onslaught: its own is outside
  `selfTimedField`.

In the Warrior's ability trees:

- War-Chant makes a companion's basic attack stronger, but not Hadrian's attacks
  or anyone's ripostes: those read `ally.atk` (`js/data/actions.js`).

## Checking it

```
cd engine-cs
dotnet test
```

This needs the .NET 8 SDK. The tests replay fights recorded from the JavaScript
game. After every command they compare the printed lines, the number of random
numbers used, and the state of the character and every enemy.

None of the enemies so far attacks with fire, and few are weak to an element. To
check what depends on that, some of the Apothecary's fights pretend otherwise:
`"pretend": {"attackType": "fire", "weakTo": "water"}`.

To check many more fights than the committed ones, from the repository root:

```
node tools/unity/record_fights.js --bulk 10000 --seed 5 --out /tmp/fights.jsonl
FRAGMENTA_FIGHTS=/tmp/fights.jsonl dotnet test engine-cs
```

`--effects 1000` instead of `--bulk` records 1,000 fights for each of the first
12 item effects, and `--sets 100` 100 for each of the others and each set bonus. `--companions
5000` records fights beside companions, and `--companion-gear 100` 100 for each
effect and set bonus that does something for them. `--trees 40` records 40 for
each ability of the Warrior's trees, and with `--class scout` or `--class apothecary` of theirs. `--spells 60` records 60 for
each element and for each effect and set bonus that matters to them.

## When the JavaScript game changes

```
node tools/unity/export_data.js --check
node tools/unity/record_fights.js --check
```

If either says it is out of date, run it again without `--check`, then
`dotnet test`. A number that changed in `js/data` needs nothing more. If tests
fail, a rule changed and the C# needs the same change.

The saved fights can also stop showing what they were chosen for. After a rule
changes, break each item effect in C# on purpose and see that a test fails. If
none does, record more with the options above, find one that fails, and add its
line to the matching file in `transcripts/`.

## Where things are

| Path | What it is |
|---|---|
| `src/Fragmenta.Engine` | the library (netstandard2.1 and C# 9, which Unity accepts) |
| `tests/Fragmenta.Engine.Tests` | the tests |
| `data/` | exported from `js/data`; don't edit by hand |
| `transcripts/` | recorded fights; don't edit by hand |
| `../tools/unity` | the exporter and the recorder |
