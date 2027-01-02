/*
 * FRAGMENTA — Summons
 * Summons and traps spec v0.2 (22 Dec, Tyler-approved), Part 3 step 1:
 * the summon combatant (§1.1-1.2), placement and failure (§1.3),
 * automatic turns after the owner (§1.4's OUTGOING half only -- the
 * summon choosing which enemy to hit; the INCOMING half, how enemies
 * target a summon, is step 2's own §1.5 work), and ending (§1.6), all
 * through combat.js's existing destroySummon.
 *
 * Nothing here is live: no ability creates a summon yet (the Mage
 * Summoner tree / Bruise Necromancer tree aren't built). Every function
 * below is exercised by tools/tests/summons_item1_model_ledger.js using
 * stub ability-shaped opts, per Tyler's own "test everything with stub
 * abilities" instruction.
 *
 * A summon lives on state.party, flagged summon:true (the ability-tree
 * engine rules handoff's own item 2, 18 Dec: "summons are just allies
 * with holder.summon:true" -- pipeline.js/modifiers.js already say this
 * in so many words) -- NOT a fresh state.summons array. Reusing
 * state.party means every existing ally-wide mechanism (position
 * tracking, cover, the enemy-attacks-an-ally pipeline branch, buff/heal/
 * protection hooks that already read "a friendly") already reaches a
 * summon for free; the one thing that does NOT come for free is the
 * party cap (MAX_PARTY_ALLIES), which every recruiting call site must
 * now exclude summons from -- see state.js/parser.js/arena.js, each
 * updated alongside this file with "&& !a.summon".
 */

// §1.2's per-kind factor table. def/acc/agi are read off the OWNER's
// CURRENT stat (via combatant.js's stat()) at the moment of summoning,
// times this factor -- snapshotted once, never re-read later (buffs/
// debuffs on the owner after that don't carry over, per §1.2's own
// words). Health/Attack are NOT listed here -- those come from the
// calling ability (e.g. "a construct at rank 1 has 50% of your max
// Health"), passed into createSummon already computed; this file has
// no opinion on ability-specific numbers.
const SUMMON_KIND_FACTORS = {
  construct: { def: 1.0, acc: 1.0, agi: 0.5 },
  familiar: { def: 0.3, acc: 1.0, agi: 2.0 },
  skeleton: { def: 0.8, acc: 0.9, agi: 0.7 },
};
const SUMMON_KINDS = Object.keys(SUMMON_KIND_FACTORS);

// §1.2's delivery/damage-type defaults. A construct's is explicitly
// ability-dependent ("your weapon's type, or your element with
// Elemental Carvings" -- Elemental Carvings isn't built yet), so
// createSummon lets the caller override either field; these are only
// the fallback when the caller doesn't say.
const SUMMON_KIND_DEFAULT_DELIVERY = { construct: "melee", familiar: "spell", skeleton: "melee" };
const SUMMON_KIND_DEFAULT_DAMAGE_TYPE = { construct: "physical", familiar: "frost", skeleton: "necrotic" };

// §1.3 placement order. Reuses the SAME "column 2 first" fill
// convention defaultPlayerSideFormation (formation.js) already uses for
// the player/ally auto-fill, for consistency -- the spec only commits
// to "front row first, then back" (constructs/skeletons) and "back row
// first" (familiars); which column fills first within a row isn't
// specified, so matching the existing convention is the least
// surprising choice rather than a fresh one.
const SUMMON_FRONT_FILL_ORDER = ["F2", "F1", "F3", "B2", "B1", "B3"];
const SUMMON_BACK_FILL_ORDER = ["B2", "B1", "B3", "F2", "F1", "F3"];

// The shared familiar-group position, if any living familiar already
// holds one -- a NEW familiar joins this SAME slot rather than looking
// for a free one (§1.3: "familiars all share one position"). Only the
// player can own a summon today (§1.1: "the player, for now"), so this
// doesn't yet need to be scoped per-owner.
function livingFamiliarPosition(state) {
  const fam = (state.party || []).find((a) => a.summon && a.alive && a.summonKind === "familiar" && a.position);
  return fam ? fam.position : null;
}

// §1.3: where a new summon of `kind` would go, or null if there's no
// room (the caller must then NOT spend the ability's cooldown/once-per-
// fight use -- createSummon below returns created:false for exactly
// this, rather than ever guessing at cooldown bookkeeping itself, since
// no real ability exists yet to own that state).
function placeSummonPosition(state, kind) {
  if (kind === "familiar") {
    const existing = livingFamiliarPosition(state);
    if (existing) return existing;
    const occupied = playerSideLivingPositions(state);
    return SUMMON_BACK_FILL_ORDER.find((p) => !occupied.has(p)) || null;
  }
  const occupied = playerSideLivingPositions(state);
  return SUMMON_FRONT_FILL_ORDER.find((p) => !occupied.has(p)) || null;
}

// §1.2: the owner's CURRENT def/acc/agi, times `kind`'s factor --
// snapshotted once, at summon time, per §1.2's own "stats are
// snapshotted when summoned" rule. `ownerCombatant` is already a
// combatant view (makePlayerCombatant(state) today -- §1.1, "the
// player, for now").
function summonStatsFromOwner(state, ownerCombatant, kind) {
  const factor = SUMMON_KIND_FACTORS[kind];
  return {
    def: stat(state, ownerCombatant, "def") * factor.def,
    acc: stat(state, ownerCombatant, "acc") * factor.acc,
    agi: stat(state, ownerCombatant, "agi") * factor.agi,
  };
}

// Running count of summons ever created this fight, for summonOrder
// (§1.4: "in the order they were summoned") -- reset at startCombat
// alongside everything else per-fight; see combat.js's startCombat.
function nextSummonOrder(state) {
  state.combat.nextSummonOrder = (state.combat.nextSummonOrder || 0) + 1;
  return state.combat.nextSummonOrder;
}

// §1.1-1.3: creates a summon and places it. `opts`:
//   kind          "construct" | "familiar" | "skeleton" (required)
//   name          display name (required)
//   health        current Health -- from the ability's own formula
//   maxHealth     max Health -- from the ability's own formula
//   atk           Attack -- from the ability's own formula
//   delivery      optional override of the kind's default delivery
//   damageType    optional override of the kind's default damage type
//   ownerRole     defaults to "player" -- §1.1, the only owner today
//   expiresInRounds  optional -- a timed summon (Ossuary skeletons: 3)
// Returns { created: false, lines } if no position is free (the
// ability's cooldown/once-per-fight use must NOT be spent -- the
// caller's job, not this function's, since no real ability exists yet
// to own that state) or { created: true, summon, lines }.
function createSummon(state, opts) {
  if (!SUMMON_KINDS.includes(opts.kind)) throw new Error(`createSummon: unknown kind "${opts.kind}"`);
  const ownerRole = opts.ownerRole || "player";
  const position = placeSummonPosition(state, opts.kind);
  if (!position) return { created: false, lines: [`There's no room for ${opts.name} to appear.`] };
  const ownerCombatant = ownerRole === "player" ? makePlayerCombatant(state) : null;
  const snapshotted = summonStatsFromOwner(state, ownerCombatant, opts.kind);
  const summon = {
    defId: null,
    name: opts.name,
    summon: true,
    summonKind: opts.kind,
    owner: ownerRole,
    alive: true,
    health: opts.health,
    maxHealth: opts.maxHealth,
    atk: opts.atk,
    def: snapshotted.def,
    // Bug fix (2 Jan 2027), Bug 95: a summon lives on state.party as a
    // plain ally (this file's own header comment), so its Accuracy/
    // Agility are read through stat()'s ally branch -- effectiveAllyAcc/
    // effectiveAllyAgility (companion.js), which read ally.accuracy/
    // ally.agility, the same full field names every real recruited ally
    // (state.js's recruitAlly) already uses. This object used to store
    // the snapshot under the abbreviated acc/agi keys instead (matching
    // SUMMON_KIND_FACTORS' own naming, fine as scratch-object keys, but
    // wrong as the summon's own stored fields) -- ally.accuracy/
    // ally.agility were always undefined for a summon, so every
    // summon's own attack rolls and defense checks read 0/NaN
    // Accuracy/Agility regardless of the owner's real stats. def is
    // unaffected: effectiveAllyDef already reads the same abbreviated
    // ally.def every other ally uses.
    accuracy: snapshotted.acc,
    agility: snapshotted.agi,
    delivery: opts.delivery || SUMMON_KIND_DEFAULT_DELIVERY[opts.kind],
    damageType: opts.damageType || SUMMON_KIND_DEFAULT_DAMAGE_TYPE[opts.kind],
    position,
    fading: false,
    buffs: {},
    statuses: {},
    expiresInRounds: opts.expiresInRounds != null ? opts.expiresInRounds : null,
    summonOrder: nextSummonOrder(state),
  };
  state.party.push(summon);
  Events.emit("summon.created", { summon, state });
  return { created: true, summon, lines: [`${summon.name} appears.`] };
}

// §1.6: every living summon owned by `ownerRole`, oldest-created first
// -- the order both resolveSummonActions (§1.4) and fallOwnerSummons
// (§1.6) iterate in.
function livingSummonsForOwner(state, ownerRole) {
  return (state.party || [])
    .filter((a) => a.summon && a.alive && a.owner === ownerRole)
    .sort((a, b) => a.summonOrder - b.summonOrder);
}

// §1.4: which enemy a summon's own automatic basic attack targets.
// Constructs/skeletons: the owner's own currently-active enemy
// (state.combat.activeIndex) if it's alive, else a random front-row
// enemy, else (front row empty) any living enemy. Familiars: a random
// enemy outright. Returns an index into state.combat.enemies, or null
// if nothing is alive to hit at all.
function pickSummonAttackTarget(state, summon) {
  const enemies = state.combat.enemies;
  const aliveIndices = enemies.map((e, i) => i).filter((i) => enemies[i].alive);
  if (aliveIndices.length === 0) return null;
  if (summon.summonKind === "familiar") return aliveIndices[randInt(0, aliveIndices.length - 1)];
  const activeIdx = state.combat.activeIndex;
  if (enemies[activeIdx] && enemies[activeIdx].alive) return activeIdx;
  const frontAlive = aliveIndices.filter((i) => enemies[i].position && enemies[i].position[0] === "F");
  const pool = frontAlive.length > 0 ? frontAlive : aliveIndices;
  return pool[randInt(0, pool.length - 1)];
}

// §1.4: one summon's own automatic basic attack -- same pipeline shape
// as a plain ally's own attack (pipeline.js's allyAggressiveAction),
// reused rather than duplicated, since a summon IS a plain-ally-kind
// combatant (makeAllyCombatant doesn't care that .summon is set). The
// owner's own "when you hit" effects (Rage, gear procs) never fire here
// because those are gated on kind === "player" at their own hook sites,
// never reached by an "ally" kind actor -- exactly the attribution rule
// §1.4 states, with nothing new needed to enforce it at this step (step
// 2 revisits this once a real on-hit-gear/kill-counting path needs it).
function resolveOneSummonAction(state, summon) {
  if (!summon.alive) return [];
  const targetIndex = pickSummonAttackTarget(state, summon);
  if (targetIndex == null) return [];
  const enemySlot = state.combat.enemies[targetIndex];
  const actor = makeAllyCombatant(summon);
  const target = makeEnemyCombatant(state, enemySlot, targetIndex);
  const action = { kit: null, ability: null, formula: "allyPlain", delivery: summon.delivery };
  const ctx = { state, pendingAction: action, target };

  // Summoner's Elemental Carvings (Mage advanced, 24 Dec): "Your
  // constructs hit in your active element" -- unconditional, every
  // hit, read dynamically (not snapshotted at summon time) since the
  // player's own active element can switch mid-fight. Reuses the SAME
  // infusedElement bag/consumer Elementist's Infuse Weapon/Elemental
  // Communion already built (allyInfusedDamageType, pipeline.js) --
  // appliesStatusOnHit stays false here on purpose; the "chance of your
  // rider" half (below, after the hit resolves) is a materially
  // different shape (several riders grant something to the PLAYER, not
  // a status on the target -- Water's self-heal, Air's self-buff -- so
  // it dispatches through applyActiveElementRider, the player's own
  // real rider hooks, rather than infusedElement's single-statusId
  // field, which can't express those).
  const elementalCarvingsRank = (summon.summonKind === "construct" && summon.owner === "player") ? ((state.learnedNodes && state.learnedNodes.elemental_carvings) || 0) : 0;
  if (elementalCarvingsRank > 0 && state.activeElement) {
    summon.buffs = summon.buffs || {};
    // Bug fix (2 Jan 2027), Bug 107: infusedElement.damageType is a
    // real damage-type-family key (e.g. "spatial"), read back by
    // allyInfusedDamageType/Resonance/infused_element_bonus against
    // dmgTags and DAMAGE_TYPES_FAMILIES -- NOT the raw element key
    // (e.g. "transportation"), which Infuse Weapon/Elemental
    // Communion's own writers (combat.js) never have to convert only
    // because neither of their curated vocabularies happens to include
    // a Spatial-family element. state.activeElement is the full set,
    // so a Spatial Mage's construct stored the unconverted
    // "transportation" here, which matched no damage-type family at
    // all and fell through to physical.
    summon.buffs.infusedElement = { damageType: elementKeyToDamageType(state.activeElement), pctBonus: 0, turns: null, statusId: null, appliesStatusOnHit: false };
  }

  const chosen = chooseAction(actor, ctx);
  const targets = chooseTargets(actor, chosen, ctx);
  const hitInfo = rollToHit(actor, targets[0], chosen, ctx);
  if (!hitInfo.hit) return hitInfo.result.lines;

  const dmgInfo = calculateDamage(actor, targets[0], chosen, ctx, hitInfo);
  const result = applyAndReact(actor, targets[0], dmgInfo, ctx, chosen);
  if (elementalCarvingsRank > 0 && dmgInfo.edmg > 0 && enemySlot.alive) {
    const chance = [0.25, 0.5][Math.min(elementalCarvingsRank, 2) - 1];
    if (Math.random() < chance) {
      result.lines.push(...applyActiveElementRider({ state, actor, target, enemySlot, creature: enemySlot.creatureObj, edmg: dmgInfo.edmg, action, dmgInfo, pipelineCtx: ctx }).lines);
    }
  }
  // Summoner's Breath That Remains (Mage advanced, 24 Dec): "Familiar
  // hits have a 25%/50% chance to apply Chilled" -- the SAME real
  // STATUS_EFFECTS entry the Mage's own Frost rider already uses, via
  // the generic applyEnemyStatus entry point every other tree's own
  // direct status application (Rot/Tainted Cloud/etc.) goes through.
  const breathThatRemainsRank = (summon.summonKind === "familiar" && summon.owner === "player") ? ((state.learnedNodes && state.learnedNodes.breath_that_remains) || 0) : 0;
  if (breathThatRemainsRank > 0 && dmgInfo.edmg > 0 && enemySlot.alive) {
    const chance = [0.25, 0.5][Math.min(breathThatRemainsRank, 2) - 1];
    if (Math.random() < chance) {
      const statusResult = applyEnemyStatus(enemySlot, "chilled", { appliedBy: "player" });
      if (statusResult.applied) result.lines.push(`${summon.name}'s touch leaves ${withThe(enemySlot.creatureObj.name, false)} Chilled.`);
    }
  }
  return result.lines;
}

// §1.4: every living summon owned by `ownerRole` acts, right after the
// owner's own turn, in creation order -- called once per owner action
// from pipeline.js's playerAttack, right after the player's own attack
// resolves. Stops early if the fight itself ends mid-loop (a summon's
// own kill can end the fight), same guard resolveRemainingInitiativeActions
// already uses for the same reason.
function resolveSummonActions(state, ownerRole) {
  const lines = [];
  for (const summon of livingSummonsForOwner(state, ownerRole)) {
    if (!combatOngoing(state)) break;
    lines.push(...resolveOneSummonAction(state, summon));
  }
  return lines;
}

// §1.6 row 2: "the owner falls (death or defeat) -- all the owner's
// summons fall." Reuses destroySummon (not a parallel ending path) so
// a future Bone Burst-style ability, which the spec's own footnote says
// must treat this identically to a 0-HP death, has exactly one event to
// listen for either way. Called from resolvePlayerDefeatOrDowned's own
// down/death branches (combat.js).
function fallOwnerSummons(state, ownerRole) {
  const lines = [];
  for (const summon of livingSummonsForOwner(state, ownerRole)) {
    lines.push(...destroySummon(state, summon, { reason: "ownerFell", line: `${summon.name} falls with ${ownerRole === "player" ? "you" : ownerRole}.` }));
  }
  return lines;
}

// §1.6 row 3: "a timed summon expires -- removed at the end of the
// owner's turn." Ticks every living, timed summon owned by `ownerRole`
// down by one and removes whichever reaches 0 -- called once, at the
// END of the owner's own turn (pipeline.js's playerAttack, after
// resolveSummonActions so an expiring summon still gets its final
// round's own attack first). A non-timed summon (expiresInRounds null)
// is untouched.
// maxSummonOrder (Bug fix, 2 Jan 2027, Bug 98): optional -- when set,
// skips any summon created AFTER that point (summonOrder is assigned
// once, at creation, strictly increasing -- see nextSummonOrder above).
// useTreeUtilityAbility's own tail (combat.js) passes its pre-ability
// snapshot here so a summon this SAME cast just created (Summon
// Construct/Bind Familiars/Raise Sul-Keth/Ossuary all route through
// it) isn't immediately ticked down on its own creation action.
// playerAttack/useElementAbility/usePlayerAction never create a
// summon mid-call, so they never pass this -- undefined skips no one,
// exactly today's behavior.
function tickSummonExpiries(state, ownerRole, maxSummonOrder) {
  const lines = [];
  for (const summon of livingSummonsForOwner(state, ownerRole)) {
    if (maxSummonOrder != null && summon.summonOrder > maxSummonOrder) continue;
    if (summon.expiresInRounds == null) continue;
    summon.expiresInRounds -= 1;
    if (summon.expiresInRounds <= 0) {
      lines.push(...destroySummon(state, summon, { reason: "expired", line: `${summon.name}'s time is up, and it crumbles away.` }));
    }
  }
  return lines;
}

// Summoner's Construct path (Mage advanced, 24 Dec): companion tick to
// the one above, for combat.js's own constructResummonTimers queue
// (started by triggerConstructResummonTimerIfConstructFell, combat.js,
// whenever a player-owned construct is destroyed in combat). Ticks
// every pending timer down by 1; when one reaches 0, attempts ONE
// resummon via summonOnePlayerConstruct (combat.js) -- a resummon that
// fails for lack of a free formation position is simply dropped, same
// "failure doesn't retry" convention createSummon's own position check
// already follows everywhere else in this file, rather than leaving
// the timer queued forever waiting for room. ownerRole-scoped the same
// way tickSummonExpiries is, though only "player" can own anything
// today (§1.1).
// Summoner's Reinforced Carvings (Mage advanced, 24 Dec): "repair 5% of
// their Health each round" -- flat 5%, same at either rank (only the
// damage-reduction half of this node scales by rank, see its own
// calculateDamage.incoming entry, abilitytrees.js); gated on rank > 0
// so either rank grants it. Ticked alongside the other two per-round
// summon effects (same pipeline.js call site).
// maxSummonOrder: see tickSummonExpiries' own header just above --
// same exclusion, same reason (a construct Summon Construct itself
// just created shouldn't repair on that same cast).
function tickConstructRegen(state, ownerRole, maxSummonOrder) {
  if (!((state.learnedNodes && state.learnedNodes.reinforced_carvings) > 0)) return [];
  const lines = [];
  for (const summon of livingSummonsForOwner(state, ownerRole)) {
    if (maxSummonOrder != null && summon.summonOrder > maxSummonOrder) continue;
    if (summon.summonKind !== "construct") continue;
    if (summon.health >= summon.maxHealth) continue;
    const healed = Math.max(1, Math.round(summon.maxHealth * 0.05));
    summon.health = Math.min(summon.maxHealth, summon.health + healed);
    lines.push(`${summon.name} knits itself back together, repairing ${healed} Health.`);
  }
  return lines;
}

function tickConstructResummonTimers(state, ownerRole) {
  if (ownerRole !== "player" || !state.combat || !state.combat.player) return [];
  const timers = state.combat.player.constructResummonTimers;
  if (!timers || !timers.length) return [];
  const lines = [];
  const remaining = [];
  for (const timer of timers) {
    timer.roundsLeft -= 1;
    if (timer.roundsLeft > 0) {
      remaining.push(timer);
      continue;
    }
    const result = summonOnePlayerConstruct(state);
    lines.push(...result.lines);
  }
  state.combat.player.constructResummonTimers = remaining;
  return lines;
}

// Bug fix (2 Jan 2027), Bug 98: tickSummonExpiries/tickConstructResummonTimers/
// tickConstructRegen were only ever called from ONE place -- playerAttack's
// own end-of-turn tail (pipeline.js) -- so a timed summon (Ossuary
// skeletons) never expired, a destroyed construct's resummon timer
// never counted down, and a construct never repaired its flat 5%
// Health, on any round where the player cast an element ability or a
// tree ability instead of a plain basic attack. Factored into one
// shared per-round upkeep call, now also invoked at the other 3 real
// end-of-round exit points (useElementAbility/pipeline.js,
// usePlayerAction/resolver.js, useTreeUtilityAbility/combat.js) --
// everywhere playerAttack's own tacticsLine/checkReflectDeath tail is
// independently duplicated. NOT called from useTreeUtilityAbility's
// own Unbound Step short-circuit (unboundStepShortCircuitedThisCast),
// since that branch's own header is explicit the round hasn't
// genuinely ended there.
function tickSummonUpkeep(state, ownerRole, maxSummonOrder) {
  if (!state.combat) return [];
  return [...tickSummonExpiries(state, ownerRole, maxSummonOrder), ...tickConstructResummonTimers(state, ownerRole), ...tickConstructRegen(state, ownerRole, maxSummonOrder)];
}

// §1.6 row 4: "the fight ends -- all summons removed." Silent (no
// narrative line per summon -- this runs alongside a win/flee/defeat
// message that already covers the moment), but still dispatches
// destroySummon's own event for every summon so nothing that listens
// for a summon's end misses one just because the fight, not a hit,
// ended it. Splices every summon (alive or already-destroyed-this-
// fight) out of state.party outright -- unlike a fallen companion/
// mercenary, a summon has no "send home"/"leave" resolution command and
// isn't a party member the rest of the engine expects to find there
// once combat is over (§1.1: "not a party member").
function clearAllSummons(state) {
  const lines = [];
  for (const summon of (state.party || []).filter((a) => a.summon)) {
    if (summon.alive) lines.push(...destroySummon(state, summon, { silent: true, reason: "fightEnded" }));
  }
  state.party = (state.party || []).filter((a) => !a.summon);
  return lines;
}

// §1.7 (Necromancer): called from combat.js's resolveKill for every
// enemy death -- "each enemy that dies this fight leaves a corpse
// record: its id, its position at death, and whether it's been used."
// A `creature.noCorpse` entry (the Codex-confirmed candidate CSV, see
// tools/generate_nocorpse_candidates.js -- generated, not loaded yet)
// leaves none: "constructs, spirits and other bodiless creatures (no
// flesh or bone)." Until the Codex confirms real noCorpse tags, no
// BESTIARY entry has one, so every death leaves a corpse today -- a
// dormant check, same as the ambusher tag before IT was confirmed.
function recordCorpse(state, creature, position) {
  if (creature.noCorpse) return;
  state.combat.corpses = state.combat.corpses || [];
  state.combat.corpses.push({ id: creature.bestiaryKey || creature.id || creature.name, position, used: false });
}

function unusedCorpses(state) {
  return (state.combat.corpses || []).filter((c) => !c.used);
}

// §1.7: "Raise Sul-Keth uses one unused corpse; it does nothing if
// there are none." Raises the oldest unused corpse as a skeleton
// summon (createSummon handles placement/failure itself -- §1.3's
// "front row first, then back", one free position). The corpse is only
// marked used once the summon is ACTUALLY placed: a failed placement
// (no room) leaves it available for a later attempt, the same
// "failure doesn't spend a limited resource" rule createSummon's own
// position check already follows for an ability's cooldown.
function raiseCorpseAsSkeleton(state, opts) {
  const corpse = unusedCorpses(state)[0];
  if (!corpse) return { created: false, lines: [`There's no body left to raise.`] };
  const result = createSummon(state, Object.assign({ kind: "skeleton" }, opts));
  if (result.created) corpse.used = true;
  return result;
}

// §1.7: "Ossuary uses up to 3 unused corpses, one skeleton each, each
// needing a free position." Stops at the first failure -- out of
// unused corpses, or out of room -- rather than scanning past it;
// raiseCorpseAsSkeleton's own created:false already covers both cases
// uniformly (and either way, no further corpse is consumed that round).
function raiseCorpsesAsSkeletons(state, maxCount, opts) {
  const lines = [];
  const summons = [];
  for (let i = 0; i < maxCount; i++) {
    const result = raiseCorpseAsSkeleton(state, opts);
    lines.push(...result.lines);
    if (!result.created) break;
    summons.push(result.summon);
  }
  return { summons, lines };
}
