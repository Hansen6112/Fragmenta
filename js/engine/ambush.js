/*
 * FRAGMENTA — Formation/Ambush spec v0.2, step 6 (Part 2): the three
 * encounter states (neither surprised, party ambushes, enemy
 * ambushes), the surprise round, and the three placeholder hooks
 * (ambush.beAmbushedChance/detectChance/slipCaughtChance) SKL-009
 * Scouting and gear register to later. Loaded (index.html) right
 * after formation.js, before combat.js -- combat.js's own startCombat
 * calls into this file; this file never calls back into combat.js at
 * load time (only resolveEnemyAmbushSurpriseRound, called FROM
 * startCombat, reaches into combat.js's own helpers, all plain
 * function declarations so load order among these three files doesn't
 * matter — same reasoning formation.js's header already documents for
 * its own combat.js references).
 */

// ---- the ambusher tag: a plain boolean field on a BESTIARY creature,
// same "wired for a future source, nothing sets it yet" shape as
// isConcealed/isMultiPositionEntity (engine/formation.js). The
// candidate CSV (tools/generate_ambusher_candidates.js) is generated,
// not loaded -- the spec's own instruction ("don't load it until
// confirmed"), same precedent as the enemy delivery CSV in step 2. ----
function isAmbusher(creature) {
  return !!(creature && creature.ambusher);
}
function enemyGroupHasAmbusher(enemies) {
  return (enemies || []).some((e) => isAmbusher(e.creatureObj));
}

// ---- the three placeholder hooks. All percentages are placeholders
// per the spec's own words; SKL-009 Scouting and gear register to
// detectChance/slipCaughtChance later -- nothing does today, so
// detectChance is always 0 (party ambush is unreachable in live play
// until Scouting exists) and slipCaughtChance's value is never
// actually rolled outside a direct test of resolvePartyAmbushChoice
// below. ----
function ambushBeAmbushedChance(enemies) {
  return enemyGroupHasAmbusher(enemies) ? 0.15 : 0.05;
}
function ambushDetectChance(state) {
  return 0; // no Scouting rank, no gear effect exists yet
}
function ambushSlipCaughtChance() {
  return 0.25;
}

// ---- harness/test-only forced-state override, read by
// determineAmbushState below. Lives here (not sim_common.js) because,
// unlike sim_common's own VM-sandbox-only hooks (pickElementVariant's
// __forceVariantId), formation_item6's own direct unit tests need the
// exact same override to drive "party ambushes"/"enemy ambushes"
// deterministically without fishing for a lucky seed -- same
// "nothing sets this yet, something can force it" shape as
// isConcealed/isMultiPositionEntity, just a per-encounter override
// instead of a per-unit flag. sim_common.js's balance-gate callers
// reach it the same way they reach any other sandboxed global:
// sb.G("setForcedAmbushState")(...). ----
// Playwright fixtures (tools/tests/seed_rng.js's seedPageRandom) set
// window.__forcedAmbushState = "none" via an addInitScript, BEFORE this
// script runs, to protect every pre-existing frozen/seeded ledger from
// the ambush roll's Math.random() consumption without touching each
// test file individually -- same blanket-default spirit as
// sim_common.js's own buildSandbox fix. Real gameplay never sets that
// window property, so this is a no-op there (falls through to null,
// meaning "roll normally").
let __forcedAmbushState = (typeof window !== "undefined" && window.__forcedAmbushState !== undefined) ? window.__forcedAmbushState : null;
function setForcedAmbushState(v) {
  __forcedAmbushState = v || null;
}

// ---- the three-state roll itself, called once per encounter from
// startCombat. Limits (§ the spec's own words, plus the 18 Dec ruling
// on arena/scripted/story encounters below):
// - World bosses never ambush or get ambushed unless scripted -- no
//   scripted override exists today, so a world_boss roster always
//   resolves to "none".
// - Bosses CAN be ambushed; a boss that's surprised simply takes no
//   action during the surprise round (same as every other surprised
//   unit), so its own round-1 kit opening fires exactly as if there
//   had been no ambush at all -- automatic, nothing to special-case.
// - A scriptedOnly BESTIARY entry (e.g. kabal_enforcer) never rolls --
//   startCombat (engine/combat.js) skips calling this function at all
//   for one, so this function never even sees that case.
// - Arena bouts and other story-triggered fights (an ordinary creature
//   id used in a scripted/quest context -- Akharu/Thalvora, Hadrian's
//   quest finale, the arena's own duels) force "none" via
//   roomAmbushOverride from their own caller, for the same "no roll
//   unless the encounter authors one" reason -- their own isArenaFight/
//   isHadrianQuestFinale-style flags aren't set until AFTER startCombat
//   returns, too late for this function to read directly.
// - A dungeon room may force "enemy" or "none" via roomAmbushOverride
//   too (engine/dungeon.js's resolveCombatRoom, reading an optional
//   room.ambush field); every other startCombat call site (the ordinary
//   random-wander encounter, a Hunt/Track job's tracked target) passes
//   `undefined`, which this function treats as "no override, roll
//   normally". ----
function determineAmbushState(state, enemies, roomAmbushOverride) {
  if (__forcedAmbushState) return __forcedAmbushState;
  if (roomAmbushOverride === "none") return "none";
  const isWorldBoss = (enemies || []).some((e) => e.creatureObj && e.creatureObj.dangerClass === "world_boss");
  if (isWorldBoss) return "none";
  if (roomAmbushOverride === "enemy") return "enemy";
  if (Math.random() < ambushBeAmbushedChance(enemies)) return "enemy";
  // Keen Senses: a group with one of these in it is never caught off guard.
  const alert = (enemies || []).some((e) => liveEnemyPassives(e.creatureObj, "ignoresAmbush").length);
  if (Math.random() < ambushDetectChance(state) && !alert) {
    // Detected the group -- the spec's own next step is a 3-way player
    // choice (ambush/engage/slip away), with slip's own slipCaughtChance
    // roll. No command surfaces that choice yet (detectChance is always
    // 0 today, so this branch is unreachable in live play) -- defaults
    // to the ambush choice rather than guessing at a UI that doesn't
    // exist. See resolvePartyAmbushChoice below for the real decision
    // logic, tested directly ahead of whatever command wires it in.
    return "party";
  }
  return "none";
}

// Pure decision helper for the detected-the-group branch above --
// not called from determineAmbushState or anywhere live; the spec's
// own 3-way choice is real logic worth having right and tested, ahead
// of whatever future command actually presents it to the player.
// "escaped" (slip away, not caught) means the encounter never starts
// at all -- that's a bigger flow change (startCombat deciding not to
// spawn a fight) than this unreachable branch needs today; the caller
// that eventually wires this in decides what "escaped" does.
function resolvePartyAmbushChoice(choice, slipRoll) {
  if (choice === "ambush") return "party";
  if (choice === "engage") return "none";
  if (choice === "slip") return slipRoll < ambushSlipCaughtChance() ? "none" : "escaped";
  return "none";
}

// ---- the surprise round itself, enemy-ambush only (party-ambush's
// own "surprise round" is just the party's own next action with the
// enemy side suppressed for one round -- see combat.js's
// resolveSpeedInitiative/resolveRemainingInitiativeActions, which
// check combat.partySurpriseRoundPending directly; nothing here
// resolves it). Each living enemy acts once, in Speed order --
// buildInitiativeOrder's own enemy entries, same order
// resolveSpeedInitiative already uses for an ordinary early strike.
// The player/allies do nothing and get no reactions: this calls
// resolveEnemyActionWithFlurry directly, the same low-level dispatch
// resolveSpeedInitiative's own early-strike loop uses, which never
// reaches maybeRiposte at all (that only fires from inside a PLAYER
// action function, after its own resolveRemainingInitiativeActions
// call -- not reachable from here). Countercut/Interpose/Set the
// Spear are the spec's own named future reactions, same "named but
// unbuilt" status as step 5's Slip/Wheel and Strike/Passing Strike --
// nothing to suppress because nothing exists yet. No fleeing during a
// surprise round is enforced in attemptFlee itself, gated on
// combat.partySurpriseRoundPending -- not relevant here either, since
// the player isn't taking any action at all during an enemy-ambush
// surprise round until round 1 begins.
function resolveEnemyAmbushSurpriseRound(state) {
  const combat = state.combat;
  const lines = ["Out of nowhere, your enemies strike first!"];
  const order = buildInitiativeOrder(state).filter((entry) => entry.kind === "enemy");
  for (const entry of order) {
    if (!combatOngoing(state)) break;
    const e = combat.enemies[entry.index];
    if (!e.alive) continue;
    const prevActive = combat.activeIndex;
    combat.activeIndex = entry.index;
    const result = resolveEnemyActionWithFlurry(state, e.creatureObj, 2, 0);
    combat.activeIndex = prevActive;
    lines.push(...result.lines);
  }
  return lines;
}
