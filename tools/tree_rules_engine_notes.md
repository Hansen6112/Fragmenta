# Fragmenta: notes for the ability-tree engine rules handoff (17 Dec)

Source: the "Fragmenta Combat: ability-tree engine rules (coder
handoff)" doc, approved by Tyler 17 Dec, checked at `4737848`. Seven
engine rules the ability trees depend on, built before the tree
abilities that use them. Per-item report: commit, one-line summary,
tests/audit counts, boss_sweep before/after for items marked live.

## Item 1: lethal-hit resolution order + hook points (live)

**Today's six-step order, before this item:** only steps 1
(`calculateDamage.incoming`, the incoming-mitigation bucket, capped at
60%), 4 (Temporary Health, `applyPlayerDamage`) and 6 (Fading/death,
`resolvePlayerDefeatOrDowned`) had content, dispatched from
`mitigateAndApplyHitOnPlayer` (js/engine/combat.js). Step 3 (the
per-hit cap) already existed too, just not named in the handoff's own
list of what's missing -- `calculateDamage.cap`/`applyDamageCap`
(js/data/modifiers.js) is a real, already-dispatched hook (Unyielding
Wall is its one real member today).

**What was actually missing:** step 2 (intercepts for a friendly) had
no hook point at all, and step 5 (the survive-at-1 floor) existed as
FIVE separate per-source saves (Elder Bark:6, Last Stand, Between
Worlds, Avatar of Fate, Avatar of Devotion -- the `cheatDeath` chain,
`firstStop`-dispatched from `checkDeathPrevention`), each with its own
"already used" flag, but nothing stopped a SECOND, different source
from firing after a first one already saved the player this same
fight -- not "once per fight per combatant, across all sources" as
the handoff requires.

**The fix:**
1. New hook `calculateDamage.intercept` (declared in MOD_HOOKS,
   dispatched via a new `applyDamageIntercept`, same `firstStop`
   "first one that fires wins" shape as `cheatDeath`/
   `rollToHit.defender`'s own miss chain). Wired into
   `mitigateAndApplyHitOnPlayer` between the incoming-mitigation step
   and the cap step -- the real six-step order now exists end to end.
   No entry registers to it yet (The Last Wall/Interpose aren't built)
   -- a pure no-op pass-through today, confirmed by the order test
   below using dummy entries, since nothing real exists to drive it.
2. The per-hit cap's own hook point already existed; confirmed its
   position (step 3, between the new intercept and Temporary Health)
   is unchanged.
3. `checkDeathPrevention` now checks (and, on a save, sets) ONE shared
   flag, `combat.player.cheatDeathFloorUsed`, before even running the
   `cheatDeath` hook -- closing the cross-source gap without touching
   any of the five existing entries' own `when`/`behavior`. Read/write
   directly against `combat.player` (not the generic
   `modifierStateHost`, since this function is player-only and a few
   narrow unit-test fixtures build a bare `combat` stub with no
   `.player` sub-object -- treated as "nothing to track" rather than
   thrown on, since real gameplay always has one from `startCombat`
   onward).

**Test** (`tools/tests/treerules_item1_lethal_hit_order_ledger.js`,
4/4): a dummy `calculateDamage.intercept` entry (subtracts 100) and a
dummy `calculateDamage.cap` entry (always forces exactly 50) composed
so the two possible orderings produce different, distinguishable
final health deltas (right order: -50 HP; wrong order: 0 HP, since a
negative edmg no-ops) -- proves intercept really runs before cap, not
just that both dispatch. Two dummy `cheatDeath` entries (own
used-flags, same shape as the five real ones) prove the shared floor:
the first lethal hit of a fight uses one of them; a second lethal hit
the same fight gets no save from either, even though the SECOND
dummy's own per-source flag was never touched. A fourth test confirms
an ordinary, source-free lethal hit still resolves as a real death,
unchanged.

**boss_sweep before/after** (`--rows existing`, `--n 200 --seed 42`,
160 cells): **0 of 160 cells changed.** Root cause, confirmed directly
(not assumed): `gearFor` (boss_sweep's own gear mode) never selects
Elder Bark:6, Last Stand, Between Worlds, Regalia of the Woven
Thread:6, or Regalia of the Eternal Heart:6 at any level checked (L10/
L20/L25/L28/L30) -- same "gearFor's raw-stat scoring never once
selects a set/effect item" finding Build C's own design is already
built around (29 Nov, Tyler's own ruling). `gearExpected` (checked the
same way) doesn't select any of them either. So no fight any existing
harness can run ever reaches a scenario where even ONE cheat-death
source is active, let alone two -- the fix is correct and tested
directly (above), but genuinely unreachable from today's own
simulated gear profiles. This mirrors the earlier `--rows new`
zero-diff finding from the ally-debuff fix: a real, honest "no
existing harness scenario exercises this" result, not a diffing bug.

Suite 920/920 (908 Phase-4-close baseline + 2 level-range-loader + 6
ally-debuff + 4 this item), audit 0 errors.

**Flagged for Tyler:** none -- the order and the floor are both now
real and tested; nothing here needed a judgment call.

## Item 2: summons don't Fade

Not marked live -- no summon system exists in js/ yet, so there's
nothing today's own fights can measure.

No summon system exists in js/ yet, per the handoff's own "if no
summon system exists yet, add the flag and the rule... with a test
using a stub summon." `resolveAllyHitOutcome` (js/engine/combat.js) is
the one real dispatcher every ally-damage call site already routes
through (its own header comment: "replaces the bare `if (ally.health
<= 0) killAlly(...)` check at all three ally-damage call sites") --
checking `ally.summon` there, ahead of the ordinary Fading/death
routing, covers every path into `startAllyFading`/`killAlly` at once;
neither of those two functions needed its own separate edit.

A flagged summon reaching 0 Health now calls a new `destroySummon`
instead: `alive = false`, no Fading, no injury roll, no body-choice
narrative (Sanctuary/leave is a companion/mercenary-only mechanic),
and deliberately a DIFFERENT event (`summon.destroyed`, not
`killAlly`'s own `ally.died`) -- every ally-loss tally (the deathLog's
`recordDeath`, the gear-return listener, and every sim harness's own
`companionDeaths`/`mercenaryDeaths` counters) is wired to `ally.died`
specifically, so a summon's death structurally can't reach any of
them. A later hit against an already-destroyed summon no-ops, same
guard `ally.fading` already gives a real ally against a double-kill.

**Test** (`tools/tests/treerules_item2_summons_dont_fade_ledger.js`,
6/6, stub summon objects): destroyed-not-fading at 0 HP, no injury
rolled, `ally.died` never fires (only `summon.destroyed` does), a
second hit on a dead summon no-ops, a summon above 0 HP is untouched,
and -- the regression check -- an ordinary (non-summon) ally dropping
to 0 HP still begins Fading exactly as before, proving the summon
check doesn't leak onto real allies.

Suite 926/926, audit 0 errors.

**Flagged for Tyler:** none.

## Item 3: dodgeChance stat, capped 0.50, subtracted before the clamp

Marked live ONLY once dodge sources exist -- none do yet, so no
boss_sweep run was needed (see below for why that's provable, not
just likely).

`effectiveDodgeChance(holder, holderRole)` (js/data/modifiers.js) sums
every `stat.dodgeChance` `statBonus` entry via the SAME
`calculateStatBonus` every other additive derived stat already uses
(Perfect Balance, Expanding Mind, ...) -- no new hook needed in
MOD_HOOKS, since `isKnownHook` already accepts any `stat.<word>` hook
by pattern. Capped at 0.50.

`hitChance`/`attackConnects` (js/engine/combat.js) take a new, optional
4th `dodge` argument, subtracted from the RAW formula (`0.5 +
(acc-agi)*0.03 + extraChance - dodge`) BEFORE the existing [0.10,
0.90] clamp -- not from the clamp's own already-bounded output, which
would silently waste dodge against a high-accuracy attacker and would
never let dodge matter at all once the attacker's raw accuracy alone
already clamps to 90%. Wired into the two real "enemy attacks a
defender" call sites inside `rollToHit` (js/engine/pipeline.js): enemy
vs. player (`effectiveDodgeChance(state, "player")`) and enemy vs.
ally (`effectiveDodgeChance(ally, "ally")` -- this one call site
already covers a future summon too, since item 2 made a summon just
an ally with `summon:true`, no separate kind). The player's/ally's OWN
offensive rolls, and the "simple" `toHit` reaction variant (already
documented as deliberately skipping evasion-related effects), are
untouched -- dodge is a defender-side stat, and enemies don't get it
yet ("Enemies get it later if the Codex wants it").

**Test** (`tools/tests/treerules_item3_dodge_chance_ledger.js`, 7/7):
the handoff's own two literal examples (80%/dodge 0.30 -> 50%; 30%/
dodge 0.50 -> clamped to 10%), a third case proving the subtraction
really happens before the clamp (not after -- the two orders would
diverge at a raw hit chance above 90%, and the test picks dodge/
accuracy values where they provably do), a byte-identical check for
every existing 3-arg caller that never passes a dodge value at all,
the 0.50 cap against a dummy source that contributes more,
confirmation `effectiveDodgeChance` is exactly 0 for both a player and
an ally with nothing registered, and a statistical end-to-end check
(300 seeded trials) that a dummy dodge source measurably lowers the
real enemy-vs-player hit rate through the actual pipeline, not just
the isolated formula.

**Why no boss_sweep run:** `effectiveDodgeChance` is 0 for every
holder whenever no `stat.dodgeChance` entry is registered -- confirmed
directly above, and provably true for every existing fight, since no
registry entry anywhere in js/data/modifiers.js registers one yet
(items 1-7 don't add tree abilities; "not in scope: any tree ability
itself"). With `dodge` always 0, `hitChance`'s new formula reduces
algebraically to the exact old one (`... - 0` is a no-op), so
EVERY existing fight's own hit rolls are mathematically unchanged --
not a sampled "zero diff" the way item 1's own boss_sweep check found
one, but a provable one, the same way a function that only changes
behavior behind a flag that's never set can't change output.

Suite 933/933, audit 0 errors.

**Flagged for Tyler:** none.

## Item 4: crit chance capped at 0.50 after all doubling (live)

`critMultiplier` (js/engine/combat.js) now clamps the summed
`stat.critChance` total to 0.50 AFTER Avatar of Chaos's own x2
doubling, right before the roll. Guaranteed crits
(`unlikelyOutcomeGuaranteedCrit`, and later Backstab from Concealment)
already bypass this entirely -- they `return` before `chance` is even
computed, so nothing needed to change there. The x1.5/x2.0
multipliers themselves are untouched; only the chance of rolling one
is capped.

**Test** (`tools/tests/treerules_item4_crit_cap_ledger.js`, 5/5): a
dummy 0.80 pre-cap chance rolls at a measured ~0.50 rate (800 seeded
trials); a chance that only exceeds 0.50 AFTER Avatar of Chaos's own
doubling (0.30 pre-double, 0.60 post-double) still caps to ~0.50,
proving the cap applies post-doubling, not pre; the guaranteed-crit
flag always crits regardless; the x1.5/x2.0 multipliers are confirmed
unchanged.

**Whether any current gear combination actually reached 0.50 before
the cap:** yes, exactly 0.50 -- confirmed with real, legal gear, not a
dummy entry. The three real `stat.critChance` sources are Blessing of
Guidance (Regalia of the Woven Thread:2, +0.25 on the first action),
Blessing of Insight (Regalia of the Endless Archive:2, +0.20 on a
spell), and Blessing of Fortune (Regalia of the Laughing Gale:2,
+0.05/stack, capped at 5 stacks = +0.25); Avatar of Chaos (Regalia of
the Laughing Gale:6) doubles the sum. Checked every item's own slot
directly (`ITEM_DEFS`): Woven Thread and Laughing Gale occupy the
exact same 6 slots (mainhand/offhand/chest/rings/boots/trinkets), and
Endless Archive collides with 5 of those 6 (every slot but gloves) --
so neither Guidance nor Insight can ever be worn alongside a full 6pc
Laughing Gale at all. The one combination that IS legal is Laughing
Gale's own two tiers together (no slot conflict with itself): Fortune
maxed at 5 stacks (0.25) doubled by Avatar of Chaos (also its own
6pc) lands at exactly 0.50 -- today's real ceiling, matching the cap
precisely rather than exceeding it.

**boss_sweep before/after** (`--rows existing`, `--n 200 --seed 42`,
160 cells): **0/160 changed.** Consistent with the ceiling being
exactly 0.50, not above it (so the cap changes nothing even where
reachable) AND with `gearFor` (boss_sweep's own gear mode) never
selecting a set/effect item at all -- same finding items 1/3 already
confirmed, so no simulated fight here ever equips 6pc Laughing Gale in
the first place either way.

Suite 938/938, audit 0 errors.

**Flagged for Tyler:** none -- the cap sits exactly at today's own
real ceiling, so nothing needs retuning; it only stops a future tree
ability from pushing a kit above it.

## Item 5: boss control resistance (live)

One rule, `isControlResistant(creature)` (js/engine/combat.js, keyed
on `dangerClass === "boss" || "world_boss"`), plus a small family of
pure filter functions around it -- each covering one clause of the
handoff's own rule, each proven with stub creature objects since (per
direct search, not assumed) no mechanic in js/ inflicts the 8 named
statuses, Drowsy/Asleep, an execute, or a cooldown raise onto an
ENEMY at all today:

- `controlResistStatusTurns(creature, turns, statusId)`: caps Rooted/
  Pinned/Stagger/Feared/Disoriented/Intimidated/Off Balance/Frozen to
  1 round against a boss/world_boss, for any duration requested (and
  leaves it alone if already <= 1, or if the status isn't one of the
  8). Keyed on the TARGET only, per "this includes statuses moved or
  copied onto a boss."
- `controlResistStatusId(creature, statusId)`: substitutes `drowsy`
  for `asleep` on a control-resistant creature -- "can be Drowsy but
  never Asleep." A separate check from the duration cap above, since
  Asleep's own real duration (1 round) already sits at the cap, so
  capping duration alone would never catch it.
- `isImmuneToExecute(creature)` / `capCooldownRaise(creature, amount)`:
  straightforward hook points for mechanics that don't exist yet.
- `isBossKitAbilityProtected(creature)`: true only for a boss/
  world_boss with an actual pending windup (`creature.bossState.
  pendingWindup`, bosskits.js) -- the one boss-kit-specific state
  there is to protect; a future non-stun cancel/delay/dispel
  mechanic checks this before acting on one.

**The one real mechanism this item changes:** `tryApplyEnemyStun`
(Concuss, the Force element ability -- the only existing stun source)
now checks `isControlResistant` AFTER Unshaken Command's own
per-wearer 2-charge pool (Dregnar Ashvein's own gear, DRA-E02) but
BEFORE granting a stun charge. This single check covers two of the
handoff's own clauses at once for this one mechanism: "immune to
lose-next-action effects" (a stun charge always skips the enemy's
current action slot) and "boss-kit abilities can't be cancelled, ...
Ordinary boss abilities and self-buffs can" (a stun charge
consumption also cancels a PENDING WINDUP when one happens to exist,
bosskits.js's own `cancelledByStun` -- a stun that's never granted
can't cancel anything either). Checked AFTER Unshaken Command, not
before: that item's own specific, documented, charge-limited
mechanic predates this rule and must keep working exactly as
written for its own first 2 charges; reordering it after the blanket
boss check would make Unshaken Command permanently unreachable (dead
code) for the only creature class it was ever built for.

This narrows an EXISTING test's own expectations: `dregnar_stage_b_
ledger.js`'s `DRA-B-E02-01` previously asserted that a 3rd stun
attempt against Dregnar (a world_boss) -- beyond Unshaken Command's
own 2 charges -- finally lands. That's no longer true: Dregnar is now
immune outright once those 2 charges are spent, same as any other
boss/world_boss. Updated the test's own assertion to match (the
first 2 charges, and Unshaken Command's own text, are unchanged).

**Test** (`tools/tests/treerules_item5_boss_control_resist_ledger.js`,
9/9, stub creatures): `isControlResistant` true only for boss/
world_boss; all 8 named statuses capped to 1 round on a boss, for any
requested duration, unchanged on normal/elite, unchanged if already
<=1, and unaffected for a status outside the named 8 (including Drowsy
itself); Asleep substitutes to Drowsy on a boss; execute immunity and
the cooldown-raise cap both behave correctly; the boss-kit windup
protection is true only with an actual pending windup on a boss/
world_boss. The real `tryApplyEnemyStun` wiring is covered by the
updated Dregnar test above, not duplicated here.

**boss_sweep before/after** (`--rows existing`, `--n 200 --seed 42`,
160 cells): **0/160 changed.** Confirmed the mechanistic reason, not
just the number: `boss_sweep.js`'s own harness (`runFight`,
sim_common.js) is basic-attack-only by its own documented design --
it never calls Concuss or any other active ability at all, so the
one real mechanism this item changes can never be exercised by it,
regardless of which bosses are in the roster. Checked
`tools/sim/reference_policy.js` too (the "sensible player" policy
`balance_gate.js`'s own harness uses): no Force/Concuss entry exists
in any class's own priority list either, so even that harness
couldn't have shown a diff. The fix is real and tested directly
(above, plus the updated Dregnar ledger), but genuinely unreachable
from any of today's own simulated policies.

Suite 947/947, audit 0 errors.

**Flagged for Tyler:** none.

## Item 7: registry damage-modifier buckets (audit)

New rule **M6** (`tools/audit.js`, after M5, before "save coverage"),
following the file's own existing M1-M5 numbering and warning-level
convention (M3's own "declares a bucket" check is the closest
precedent, also a warning): every `calculateDamage.outgoing` entry's
own bucket (when present) is one of `conditional`/`stacking`/`burst`/
`variance` (the handoff's own 4-way sorting table) or `crit` --
`always:crit`'s pre-existing, deliberately uncapped special case,
which the handoff's own table isn't reclassifying (it's sorting
guidance for a NEW tree entry's own multiplier). Every
`calculateDamage.incoming` entry's own bucket (when present) is
exactly `incomingMitigation` -- "every damage reduction uses
incomingMitigation." Both checks skip a null bucket (M3 already
owns that case, e.g. for `upgrades`/`amplifies` entries) -- M6 only
catches a WRONG bucket name, not a missing one.

Checked every bucket value actually in use today before writing the
rule, not after: every real `calculateDamage.outgoing` entry already
uses one of conditional/stacking/burst/variance/crit (or null, M3's
own case), and every real `calculateDamage.incoming` entry already
uses incomingMitigation (or null) -- so M6 starts at 0 findings
against the real registry, confirmed by running `tools/audit.js`
directly (same 82 warnings as before this item, 0 new). No dedicated
test file: `tools/audit.js` has no `module.exports` (it calls
`process.exit()` at its own end, so requiring it runs the whole
audit as a side effect) and M1-M5 have no dedicated test files
either -- same established precedent, verified against the real
registry rather than a synthetic fixture.

**Element-switch limit (not implemented, by design):** the handoff's
own closing paragraph says to put "the switch is a free action, once
per turn" and "Patchwork Casting triggers at most once every 3
rounds" into the active-element implementation's own spec "when it's
built" -- that system doesn't exist yet, and there's no spec document
for it to land in. Recorded here instead, so it isn't lost before
that spec exists: **free action, once per turn** for the active-
element switch itself; **Patchwork Casting fires at most once every
3 rounds.** Whoever writes that spec should carry these two numbers
over verbatim.

Suite 947/947, audit 0 errors (82 warnings, unchanged).

**Flagged for Tyler:** none for the audit rule itself. The element-
switch limits above are recorded, not built -- flagging only so they
aren't lost before the active-element spec exists.

## Item 6a: Mage/Bruise/Apothecary magic growthMult (live)

Tyler's own split of item 6 (18 Dec): the live `growthMult.magic`
change lands now; removing Knowledge growth/the stat itself (6b)
waits on Tyler's own decision for what replaces Knowledge in the
profession rank gates (SKL-003/007/008 still read it) and is NOT
started. `js/data/classes.js`:

| Class | magic growthMult, before | after |
|---|---|---|
| Apothecary | 0.7 | 1.1 |
| Mage | 1.2 | 1.6 |
| Bruise | 1.0 | 1.35 |

`knowledge` is untouched on all three (still 1.3/1.2/0.9
respectively) -- deliberately, per 6a's own scope.

**boss_sweep before/after** (`--rows existing`, `--n 200 --seed 42`,
160 cells), per-class win rate (weighted across all 160 cells):

| Class | before | after | delta |
|---|---|---|---|
| Apothecary | 66.94% | 66.94% | **0.00pt** |
| Bruise | 69.61% | 70.66% | +1.05pt |
| Mage | 69.59% | 70.50% | +0.91pt |
| Scout (unaffected) | 67.47% | 67.47% | 0.00pt |
| Warrior (unaffected) | 68.06% | 68.06% | 0.00pt |

36 of 160 cells changed. **Apothecary's own 0.00pt is not a bug --
confirmed why:** Apothecary is `isMage: false` (sim_common.js's own
header comment: "a Mage/Bruise's basic attack auto-picks one of their
known elements" -- Apothecary's basic attack is physical). A higher
magic stat only feeds Apothecary's OWN abilities (healing, tactics),
which `boss_sweep.js`'s basic-attack-only harness never calls, so its
own magic growth change is structurally invisible to this harness --
same "wrong harness for this mechanic" finding as item 5's own
Concuss check, not a sign the change did nothing in real play.
Mage/Bruise (`isMage: true`) move because their own basic attack IS a
magic cast, so the stronger magic stat raises that attack's own
damage directly. The biggest single-cell moves: `vigilis_unit_
commander:asSpawned:bruise` +13.0pt, `arbitarius_commander:asSpawned:
mage` +9.5pt, `militia_warleader:alone:mage` +9.5pt; one cell moved
the "wrong" direction (`highway_captain:asSpawned:mage` -7.0pt),
consistent with a stat change shifting round-by-round RNG draws in
either direction for a specific matchup at n=200, not a bug (same
non-monotonic-noise pattern the ally-debuff fix's own boss_sweep
report already documented).

No creature retunes, per Tyler's own instruction.

Suite 947/947, audit 0 errors.

**Flagged for Tyler:** none for 6a itself. 6b (the full Knowledge
removal) stays blocked exactly as scoped -- not started, waiting on
your own decision for the profession rank gates.

## Item 6b: Knowledge removal, step 1 (inventory, no behavior change)

Spec: "Fragmenta: Knowledge removal (item 6b), spec v0.2" (18 Dec, Tyler's decisions: no general replacement stat; profession ranks use skill points; dungeon/puzzle checks use a per-room stat; race/origin bonuses dropped; ability points unchanged). Order of work: inventory now, replacement per category, removal last. This section covers step 1 only.

**New file `tools/knowledge_inventory.js`**: scans every `.js` file under `js/` for a non-comment reference to `knowledge`/`knowledgeReq`/`knowledgeMod`/any Knowledge-bonus field (same comment-stripping convention `tools/audit.js`'s own M1/M3/M4/B3/B4/P1/P3 checks already use), tags each hit by category using a hand-reviewed table (`FILE_RULES`), and writes `tools/knowledge_inventory.csv`. Categorization is deliberately NOT re-derived by keyword each run — which category a line belongs to is a question about what the code does, which only a human read of it can answer; a line found with no table entry prints as `UNCLASSIFIED` rather than being guessed at, so a new reference added later gets caught, not silently mis-filed.

**Read all 161 non-comment hits across 24 files by hand** (the spec's own "~140 in 21 files" was already flagged as approximate) and tagged each by category:

| Category | Count | Notes |
| --- | --- | --- |
| A (profession rank gates) | **0** | SKL-003/007/008 don't exist in code yet — the only place that names them is `classes.js`'s own comment ("not started"), which doesn't even reach the code scan (comments are stripped). Nothing to migrate for A until Player Skills builds the profession system itself. |
| B (recipe gates) | 9 | `recipes.js`'s `knowledgeReq` (6), `crafting.js`'s gate check (2), one `help` line (1). |
| C (combat gates/scaling) | 46 | `tactics.js` (17: universal tactics + every Apothecary ability's `knowledgeReq`), `elementabilities.js` (9: every element's signature-ability gate), `parser.js` (10: the skills/tactics/apothecary menus' "locked — needs Knowledge N" display), `combat.js` (6: gate enforcement + the Apothecary potency formula, `3 + knowledge/4`), `pipeline.js` (4: Decoy/Ambush/Disarm/element gate enforcement). |
| D (non-combat checks) | 3 | `dungeons.js` (1: one puzzle room already has a `stat: "knowledge"` field — see item 6b-3 below), `jobs.js` (2: the investigation-chance formula). |
| E (race/origin identity) | 8 | `races.js`'s 5 `knowledgeMod` fields (2 zero, 3 nonzero — +2/+2/+3), `origins.js`'s 3 `growthMult.knowledge: 1.1`. |
| F (gear/set effects) | 65 | Battle Scholar, Archive Eternal, Expanding Mind, Avatar of Knowledge, Winds of Change, Avatar of Chaos, Perfect Memory, Trailblazer (`effects.js`/`modifiers.js`/`combat.js`/`pipeline.js`), plus `state.js`'s own bookkeeping for Battle Scholar's/Archive Eternal's tracked bonuses. |
| STAT (the stat itself) | 23 | `PLAYER_GROWTH_BASE`/`growthMult.knowledge`/`BASE_KNOWLEDGE`/the recompute formula/the save field/the generic stat accessor (`combatant.js`)/point-buy (`main.js`)/the status display — removed last, step 3. Includes one confirmed-inert field, `creatureObj.equipmentKnowledge` (computed, never added to any live stat — `combat.js`'s own comment already calls this out). |
| NARRATIVE (not a stat reference) | 7 | `world.js`/`lore.js`/`sets.js` flavor text that happens to contain the word "knowledge" (Guild Historia, the Grand Archive, a set's theme line) — false positives from the keyword scan, not code that reads the stat. |

**Audit warning (M7)**: added to `tools/audit.js`, right after M6, reusing `knowledge_inventory.js`'s exported `scanKnowledgeReferences()`. Warns with the current A-F total (131) and its per-category breakdown; per the spec's own step 3 ("the audit warning reaches zero and becomes an error"), the check is already written to flip to an **error** the moment A-F hits zero, so that flip doesn't need its own future commit.

No behavior change. Suite 947/947 (confirmed stable — two concurrent `run_all.js` invocations briefly produced flaky 946/947 and spurious "FAILED TO PARSE" results from colliding on the same test webserver port; a clean, single run is 947/947 every time). Audit: 0 errors, 83 warnings (82 + the new M7).

**Flagged for Tyler**: Category A is empty today — there's nothing to migrate onto skill points yet because the profession-rank system itself (SKL-003/007/008) hasn't been built. Item 6b-2 below builds the skill-point pool and spending rules now, as asked, but the actual rank GATES it feeds (`ALLY/recipes/whatever reads a profession rank today`) don't exist either — flagging this now rather than assuming scope that isn't there.

## Item 6b-2: Category A skill points (profession ranks)

**Decided by Tyler (18 Dec)**: a new `skillPoints` pool, separate from ability points. Earned: 1 at creation, 1 at every odd level 3-25, plus 1 extra each at levels 10 and 12 (15 total by level 25). Each profession rank costs 1 point, no level minimums; rank 5 keeps its own quest gate. Existing saves: grant the points their level has earned; keep any ranks they already have for free.

**New file `js/data/professions.js`**: `PROFESSIONS` (artificing/SKL-003, medicine/SKL-007, beastHandling/SKL-008) and `PROFESSION_MAX_RANK` (5) — 3 professions × 5 ranks × 1 point = 15, exactly the total `skillPointsEarnedAtLevel(25)` grants; not a coincidence, so if either number ever changes the other needs re-deriving from it.

**`js/engine/leveling.js`**: `skillPointsEarnedAtLevel(level)` — the pure formula, used by `gainXp`'s own incremental awards (cross-checked against it by test, never computed from it at runtime) and by `fromJSON`'s save migration.

**`js/engine/state.js`**: `skillPoints` (starts at 1), `professionRanks` (`{}`), `professionRank5Quests` (`{}`) added to the constructor, `toJSON`, and `gainXp`'s level-up loop (awards 1 at every odd level 3-25, plus 1 extra each at 10 and 12). `fromJSON` migration: a save with no `skillPoints` key gets `skillPointsEarnedAtLevel(s.level)` granted; nothing to carry over for free since `professionRanks` didn't exist before this field either.

**`js/engine/parser.js`**: new `profession` command (`cmdProfession`) — no argument shows skill points + every profession's rank; `profession <name>` spends a point to raise that profession's rank by 1, refusing with no point to spend, an unknown name, a profession already at max rank, or (for the 4→5 step specifically) no completed `professionRank5Quests` flag — there's no such quest yet, so every rank 5 is unreachable today, which is the system correctly waiting on content, not a bug.

**What Category A's own gates still don't do**: "Profession rank checks (SKL-003/007/008 and any others gated on Knowledge) read ranks bought with points instead of Knowledge" — there's nothing to redirect. `tools/knowledge_inventory.js`'s Category A count is 0; no code anywhere checks a profession rank today (confirmed by a repo-wide search for "profession"/"Artificing"/"Beast Handling"/"rank" — the only hit is `classes.js`'s own "not started" comment). This step builds the economy Category A will spend against, once Player Skills builds the gates themselves.

**Tests**: `tools/tests/knowledge_6b_skillpoints_ledger.js` (11 tests) — the earning formula at 12 checkpoint levels, a fresh character's starting state, a full level-1-to-25 climb landing on exactly 15, an incremental climb through 3/9/10/11/12/13 cross-checked against the formula at each step, spending (success, no-points, unknown-name), the rank-5 quest gate (blocked then unlocked), max-rank refusal, and both save-migration cases (pre-existing save gets the level-appropriate grant; a post-6b save's real values are never overridden).

**Not live** (no combat effect) — no boss_sweep needed. Suite 958/958 (+11), audit 0 errors / 83 warnings (unchanged; re-ran `tools/knowledge_inventory.js` after this step and confirmed the A-F total is still 131 — nothing about the real Knowledge references changed, only line numbers, which the inventory's content-pattern matching (fixed this same step, see below) is immune to).

**Fixed, not a design call**: `knowledge_inventory.js`'s own per-line category overrides were keyed by raw line number, which broke the moment this step's unrelated edits shifted lines in `state.js`/`parser.js` above them — several references silently landed in the wrong category (and the A-F total moved from 131 to 130) with nothing about the real Knowledge references having changed. Rewritten to match by the line's own content (a regex unique to that one reference) instead of its position, which doesn't drift when unrelated code moves around it.

**Flagged for Tyler**: none new for 6b-2.

## Item 6b-3: Category D dungeon/job Knowledge removal (live)

**Decided by Tyler (18 Dec)**: dungeon puzzle and investigation checks use "the stat that fits each room," not Knowledge; the job investigation chance drops its Knowledge term outright, keeping base chance and the Investigate bonus.

**Dungeon puzzle traps** (`js/data/dungeons.js`'s `TRAP_TYPES`): there's no per-instance "puzzle room" content yet — every trap room is still procedural (`generateDungeon` picks a random `trapType` from physical/puzzle/environmental; no dungeon has hand-authored rooms with their own stat choice). So this is the mechanism the decision asks for (per-room override + a fallback), not a retune of real authored content: `trapSuccessChance(trapType, difficulty, state, statOverride)` now takes an optional 4th arg, read from a new `room.stat` field (`engine/dungeon.js`'s `resolveTrapRoom`) before falling back to `TRAP_TYPES[trapType].stat`. No room sets `room.stat` today, so every puzzle trap uses the fallback — moved off Knowledge onto **Accuracy** (a sharp eye for a trick or a trap, read evenly across every class, unlike Magic, which only Mage/Bruise ever meaningfully raise). **Flagged for Tyler**: Accuracy is my pick; Magic was the other candidate considered and set aside specifically because it's class-biased in a way the puzzle check never was.

**Job investigation chance** (`js/engine/jobs.js`'s `trackSuccessChance`): the `(knowledge - 6) * 0.015` term is deleted outright, per Tyler's own "assumed, to confirm." `option.baseChance` and the Investigate mini-game's bonus are both untouched.

**Live impact (real stat values via the sandbox, `recomputeStats`)**:

Puzzle trap, difficulty 1 (before = Knowledge-based, after = Accuracy-based):
| Class | L1 | L10 | L25 |
| --- | --- | --- | --- |
| Warrior | +0.02 | +0.03 | +0.03 |
| Scout | +0.02 | +0.02 | 0.00 |
| Apothecary | +0.02 | +0.01 | **-0.02** |
| Mage | +0.02 | +0.01 | -0.01 |
| Bruise | +0.02 | +0.02 | +0.02 |

Small moves either way — Accuracy and Knowledge grow at similar rates for most classes at low-to-mid level; Apothecary/Mage (the highest Knowledge growth multipliers) end up very slightly worse at the puzzle trap by level 25, everyone else very slightly better.

Hunt/Track roll, baseChance 0.55 ("Follow the most obvious trail" — the other 3 options move by the same formula, just added to a different base):
| Class | L1 | L10 | L25 |
| --- | --- | --- | --- |
| Warrior | +0.015 | -0.030 | -0.120 |
| Scout | +0.015 | -0.045 | -0.165 |
| Apothecary | +0.015 | -0.060 | **-0.195** |
| Mage | +0.015 | -0.060 | -0.180 |
| Bruise | +0.015 | -0.045 | -0.135 |

This one moves a lot more, and consistently in one direction past the earliest levels: Knowledge was an unbounded, ever-growing bonus (no cap of its own beyond the formula's overall [0.15, 0.9] clamp), so a veteran character had been getting a real, large boost from it that a fresh level-1 character never had. Removing it levels every Hunt/Track roll back down to the option's own bare `baseChance` regardless of level or class — a level-25 Apothecary loses just under 20 points of success chance on this specific roll. Flagging this one specifically: it's the largest number in this whole handoff, and worth Tyler's explicit sign-off before calling it done rather than just noted.

**Tests**: `tools/tests/knowledge_6b_category_d_ledger.js` (5 tests) — the puzzle trap reads Accuracy not Knowledge by default, a room-level override works, the other two trap types are untouched, the track roll no longer reads Knowledge at all, and the Investigate bonus still applies on top.

Suite 963/963 (+5), audit 0 errors / 83 warnings (the M7 count dropped from 131 to 128 — Category D's own 3 references are gone, nothing else moved).

**Flagged for Tyler**: (1) Accuracy as the puzzle-trap fallback, Magic as the considered alternative — needs a decision, not an assumption. (2) The Hunt/Track roll's real-number impact above, specifically the ~-0.20 swing for a veteran Apothecary — please confirm this is the intended size of the change before treating it as settled.
