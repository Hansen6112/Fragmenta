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
- each enemy's abilities, with Bleeding, Venomed, Disoriented, Drowsy, Asleep
  and Defense penalties
- putting gear on and taking it off, two-handed weapons, what items and sets
  add to stats, 46 item effects and every bonus of the 34 ordinary sets
- Kessa and Hadrian fighting beside the player: stances, formation, who enemies
  attack, Hadrian's abilities, falling, injuries, dying, smelling salts, and
  giving them gear and taking it back
- fleeing, defeat, gold, loot, XP, level-ups, the clock and tiredness

## What doesn't yet

The ability trees of the other four classes, a second element, the 12 Divine Regalia sets, First Sword's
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
`js/` first, then here:

- Six pieces of the Pre-Kabal set multiply every attack by 2.4. The bonus is
  meant for combinations of elements (`set:Pre-Kabal:6` in `js/data/modifiers.js`).
- Vanguard Momentum from the kill that ends a fight is counted apart from the
  rest, carries on between fights and never adds Attack (`modifierStateHost`).
- When Hadrian kills the enemy the player is facing, it dies again as the next
  round starts and gives its gold, loot and XP twice (`killEnemyAsAlly` in
  `js/engine/companion.js`).
- What gear should do once a fight, a companion does once ever: Opening Reach,
  Hunter's Instinct, Hold the Line. Carapace Adaptation's Defense is never lost
  (`startCombat` resets these for the player only).
- When the only companion left is fading, enemies always attack them and never
  the player (`pickEnemyAttackTargetCore`, a division by zero).
- A fading companion still acts when an escape fails (`attemptFlee`).
- Rend hits a companion harder when the player is bleeding, not the companion.
- Attack bonuses and Guarded Strike from gear do nothing for Hadrian. Neither do
  Disciplined Formation (Legion) and Siege Corps' six pieces for any companion.
- Feinting Edge shortens every cooldown of Hadrian's, not the first of each.
- The Agility an enemy loses to Chilled and Frozen doesn't help the player's
  attacks and abilities hit it, only ripostes and companions (`playerAttack` and
  `useElementAbility` pass on a copy of the enemy without its statuses).
- The Defense an enemy loses to Corrode and Concuss doesn't help companions
  (`stat` in `js/engine/combatant.js`).
- Living Forge, Blood Debt and Heartwood Vitality heal a player who is down, and
  they stay down (`healFighter`, where other healing uses `applyHeal`).
- An enemy that burns to death doesn't move its cooldowns on. Nothing shows it.

In the Warrior's ability trees:

- When Cleave or Pyre of Valor kills someone beside the target, the enemy the
  player is facing is marked dead instead. The one that really died is still
  there and pays out again next round (`resolvePlayerSplashTargets` in
  `js/engine/resolver.js`).
- Nothing checks that there is enough Rage for an ability (`useTreeAbility` in
  `js/engine/combat.js`).
- War-Chant, Frenzy and Kar'Mhal's Chosen raise Attack only once stats are worked
  out again, such as after a kill. For companions War-Chant never does
  (`applyTreeUtilityAbilityEffect`).
- The Health from Thick-Skinned and Titan's Stride is lost when stats are worked
  out again, and then taken away a second time by starting over or when Titan's
  Stride ends (`recomputeStats` doesn't add it).
- Shield Training and Throw Caution change Defense twice.
- The extra hits of Butcher's Gamble do full damage (`resolvePlayerExtraHits`).
- A follow-up blow after a kill lands on the next enemy, with the name and
  Defense of the dead one.
- Press the Gap and Breaking Point still change basic attacks after them,
  because `actionIdInFlight` isn't cleared.
- The limits on damage bonuses are shared by all hits of one action
  (`ctx.bucketTotals`).
- Bonebreaker, Endure the Storm and the passive half of Unending Onslaught do
  nothing. Mountain's Weight only adds to ripostes. Iron Hide's bonus for heavy
  armor never applies, because no item is heavy.
- Brace for Impact never doubles Plating: it runs out just before Plating is
  added (`beginTurn` in `js/engine/combat.js`).
- Burning from Ash and Ember and Bleeding from Heavy Mastery do no damage.
- While Kar'Mhal's Chosen lasts, Soul Leech heals 10% of what it healed instead
  of 10% of the damage (`calculateHealIncoming` overwrites `ctx.edmg`).
- Interpose and The Last Wall can take the player's last Health without the
  player falling at that moment (`interposeRedirectedDamage`).
- Frenzy prints the message of Unending Onslaught.

One isn't copied: Frost's ability, Rime, can't be used in the JavaScript game. It
is offered, but the list of words in `js/engine/parser.js` doesn't have it, so the
game answers "You're in the middle of an encounter". The C# engine has no parser.
The recorder uses the ability directly.

Three descriptions in the game promise something the rules don't do. Flurry says
two strikes, but it is one. Concuss says the enemy loses its next action, but it
only gets slower and loses Defense. Corrode says its effect is permanent, but it
lasts three turns.

## Checking it

```
cd engine-cs
dotnet test
```

This needs the .NET 8 SDK. The tests replay fights recorded from the JavaScript
game. After every command they compare the printed lines, the number of random
numbers used, and the state of the character and every enemy.

To check many more fights than the committed ones, from the repository root:

```
node tools/unity/record_fights.js --bulk 10000 --seed 5 --out /tmp/fights.jsonl
FRAGMENTA_FIGHTS=/tmp/fights.jsonl dotnet test engine-cs
```

`--effects 1000` instead of `--bulk` records 1,000 fights for each of the first
12 item effects, and `--sets 100` 100 for each of the others and each set bonus. `--companions
5000` records fights beside companions, and `--companion-gear 100` 100 for each
effect and set bonus that does something for them. `--trees 40` records 40 for
each ability of the Warrior's trees. `--spells 60` records 60 for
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
