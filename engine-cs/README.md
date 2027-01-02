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
- the Mage's seven (Evocation, Warding, Kabal Discipline, Offerendi,
  Spellblade, Kabal Inquisitor, Summoner), with another 64, a second element,
  and what two elements do after each other
- the Bruise's six (Wildcasting, Slipstream, Hedgecraft, Old Magic,
  Riftwalker, Necromancer), with another 53: Strain and Exhaustion, changing
  rows, and spells that echo
- summons: constructs, familiars and Sul-Keth, where they appear, when they
  attack, who enemies go for, and how they end
- each enemy's abilities, with Bleeding, Venomed, Disoriented, Drowsy, Asleep
  and Defense penalties
- putting gear on and taking it off, two-handed weapons, what items and sets
  add to stats, 47 item effects and every bonus of the 34 ordinary sets
- the 12 Divine Regalia for the player: the bonuses of every set, such as the
  Avatar at six pieces, and the 54 effects only their pieces have
- Kessa and Hadrian fighting beside the player: stances, formation, who enemies
  attack, Hadrian's abilities, falling, injuries, dying, smelling salts, and
  giving them gear and taking it back
- fleeing, defeat, gold, loot, XP, level-ups, the clock and tiredness

## What doesn't yet

Enemies that summon others. A third
element (from the Ring of Endless Rivers), First Sword's
Regalia at six pieces, a Divine Regalia on a companion, using items, treating injuries, recruiting companions,
what becomes of a dead one, Hadrian's quest and its rewards, enemies that attack from range or have passives, elites and bosses.
The engine stops with an error on a class, enemy, item or data field it doesn't
support.

1,834 of the 1,842 items that can be worn work. The other eight each have an
effect of their own. `tools/unity/ported_gear.js` lists the effects and set bonuses that are
ported, and those that change nothing yet because they are about travel, shops,
other classes' ability trees or elites, or because the game only reads them for enemies.

For a companion, ten item effects and the bonuses of the ordinary sets are
ported. 1,821 items can be given to one. Items with one of 13 other effects, two
pieces of one Divine Regalia and Hadrian's quest rewards are refused.

## JavaScript bugs it copies

It has to match the JavaScript game, so these are the same in both. Fix them in
`js/` first, then here.

With the Divine Regalia:

- Two mistakes stop the JavaScript game with an error. C# goes on:
  - Healing outside a fight, such as Regrowth after winning, with Living Current,
    Compassion's Grace or Endless Current (`livingCurrentOnHeal`,
    `compassionsGraceOnHeal`, `endlessCurrentOnHeal`).
  - An element's ability with Wanderer's Reward, or with Ever Forward after three
    different kinds of actions (`runOnActionUsed` in `useElementAbility` passes no
    `state`).
- For the same reason, the first element's ability in a fight counts twice for
  Endless Study and Perfect Memory.
- Soul Ledger counts every kill twice (`resolveKill`).
- Blessing of Acceptance and Mercy of the Veil do nothing: they belong to a set,
  but are looked for on a single item (`applyPlayerStatus`,
  `checkMercyOfTheVeil`).
- Adaptive Tide never lowers damage: it counts in `combat`, and is read from
  `combat.player` (`adaptiveTideGrowth`).
- With Blessing of Creation, everything that lasts a few turns lasts 1.25, which
  is as good as 2. The 1.25 is meant for its strength
  (`threadStatusAppliedDuration`). What Avatar of Knowledge, Chaos or Endurance
  added then also stays until the fight ends (`beginTurn` waits for exactly 0).
- Avatar of Devotion's heal for someone saved from death also comes when nothing
  else saves them, without a word. Often that is enough to survive
  (`checkDeathPrevention`).
- Open Road eases cooldowns twice for one miss
  (`applyEndlessHorizonEvasionBonuses`).
- Fortune's Favor gives the Defense of Ordered Mind without it
  (`applyPlayerStatus`).

With summons (the Mage's Summoner and the Bruise's Necromancer):

- When a familiar kills an enemy other than the one the player faces, the one
  the player faces dies instead, whatever Health it has left. The other fights on
  without any (`resolveKill` only knows `activeIndex`). It is rare, because
  familiars rarely hit and do little damage.
- Summons have 0 Accuracy and 0 Agility, whatever changes them: `createSummon`
  calls them `acc` and `agi`, and they are read as `accuracy` and `agility`.
- Reinforced Carvings and Sigil Bone don't protect a summon, and the second rank
  of Swarm of Echoes doesn't make familiars hit harder. They are only looked up
  for someone who has learned them (`modifiersFor`).
- Summons attack twice in a round in which the player uses a basic attack: right
  after the player, and when it is a companion's turn (`buildInitiativeOrder`).
- After an ability or an element, a construct isn't repaired and the time Ossuary's
  skeletons have doesn't pass. Only `playerAttack` does that.
- A construct that is destroyed never comes back after 5 rounds: `destroySummon`
  doesn't pass on why it fell.
- Raise Sul-Keth and Ossuary are spent even if there is no body to raise, or no
  room (`useTreeUtilityAbility` counts the use first).
- Blight from Withering Touch and Rot does no damage each round
  (`inflictStatusOnHit` gives an amount to Bleeding, Venom and Burning only).
- With Elemental Carvings, a Spatial Mage's constructs still do physical damage
  (`infusedElement` gets "transportation" instead of "spatial").
- Nothing is printed when summons fall with the player, not even the damage
  from Bone Burst (`resolvePlayerDefeatOrDowned` drops the lines).

In the Bruise's ability trees:

- Every attack of a Bruise's is a spell, so Improvised Rune, Rift Strike and
  Severing Cut use their Magic instead of their Attack, and a higher rank does
  no more damage (`isSpell` in `rollPlayerDamageCoreForPipeline`).
- Unified Theory, meant for attacks that aren't spells, still adds its damage to
  the elements' abilities, such as Ignite (they have no `magicPctByRank`).
- Strain also goes down in the round it is gained, so 1 from Raw Bolt or
  Scattershot only makes up for that round. From none, it is gone before
  Untamed counts it. Without Waste Not, being Exhausted by it takes 13 rounds
  of nothing but these attacks and Wild Surge (`currentWildcastingStrain`).
- Hard Lessons helps in the round that ends in Exhaustion, but not in the one
  that is lost to it (`mustSkipNextAction` is cleared first).
- Blur does nothing for Passing Strike or `shift`: the next round starts, and
  ends it, before anyone attacks (`performPlayerRowChange`).
- Step Between can't be used: the game doesn't understand it with a name after
  it, and without one it asks for a name (`matchTreeAbilityVerb`).
- Unbound Step doesn't let the player act twice. Everyone still acts after it,
  and only nobody goes first in the next round. A companion who went first in
  the round it is used doesn't act in the next (`resolveSpeedInitiative`).
- Rend the Veil only helps companions, and Grounding Rift nobody: both are about
  a weapon's hit and rows, and a Bruise's spells ignore those.
- The second element from Borrowed Element stays after starting over
  (`respecAbilityTrees` only knows Twin Attunement).
- Arcane Bleed always happens to the enemy the player faces, also when the spell
  hit another (`activeEnemySlot` in `applyAndReactPlayerActor`).
- An enemy that dies of Twin Casting, a Flicker of the Old Ways, Improvised Rune
  or a Recollection still acts, and falls when the next round starts
  (`deferKillCheck` in `resolveOldMagicElementalProc`).

In the Mage's ability trees:

- Starting over leaves the second element active when it was, although the Mage
  no longer has it, so their spells keep using it (`respecAbilityTrees` leaves
  `activeElement`).
- Once Offerendi makes their magic divine, a Mage who changes to their second
  element can't change back to the one they started with (`switchActiveElement`
  doesn't know `originalElement`). The same goes for a Bruise with Necromancer.

In the Apothecary's ability trees:

- Every hit on an enemy that is Asleep should be critical, but that never comes up:
  it wakes when it loses its turn, before the player can attack again
  (`consumeEnemySleepCharge`).

## Checking it

```
cd engine-cs
dotnet test
```

This needs the .NET 8 SDK. The tests replay fights recorded from the JavaScript
game. After every command they compare the printed lines, the number of random
numbers used, and the state of the character and every enemy.

None of the enemies so far attacks with fire, and few are weak to an element. To
check what depends on that, some of the Apothecary's, the Mage's and the Bruise's
fights pretend otherwise:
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
each ability of the Warrior's trees, and with `--class scout`, `apothecary`, `mage` or `bruise` of theirs. `--spells 60` records 60 for
each element and for each effect and set bonus that matters to them. `--regalia
15` records 15 for each effect and bonus of the Divine Regalia.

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
