/*
 * FRAGMENTA -- shared sandbox + sim plumbing for the Damage Types Step 4
 * Layer 2 harnesses (boss_sweep.js, plus3_run.js).
 *
 * NEITHER of those two files exists anywhere in git history or in any
 * prior session's surviving output -- confirmed by a full `git log --all`
 * grep and a filesystem search before writing this. The project's own
 * docs (tools/combat_unify_switch_rollout.md: "Lives in the scratchpad's
 * ... directory ... not git-tracked, same as post_phase0_baseline...
 * itself never was") establish that this was always a scratch-only
 * convention, not an oversight -- so this is a RECONSTRUCTION from the
 * methodology those same docs describe (tools/phase1_acceptance.md,
 * tools/combat_unify_switch_rollout.md, tools/combat_1e_completion_gapfix_tables.md,
 * tools/groundbreaker_accuracy_fix_before_after.md), done with Tyler's
 * sign-off (session decision: "rebuild from the docs"), not a claim that
 * this is byte-for-byte the original. Reconstruction judgment calls are
 * flagged inline and summarized in the Step 4 report.
 *
 * Player turn policy: every round calls the real `playerAttack(state)` --
 * the same single-call-per-round convention tools/combatsim.js's own
 * `--party` mode already uses, and it already covers every class: a
 * Mage/Bruise's basic attack auto-picks one of their known elements
 * (actions.js's own `picksElement` comment), so "today's harnesses have
 * no non-physical damage" (the Step 4 handoff's own framing) reads as
 * "no ENEMY in the current roster deals non-physical damage" (consistent
 * with the rollout doc's own U1-measured-zero explanation: Dregnar has no
 * `element` field), not "Mages never cast." No tactic/active-ability AI
 * is reconstructed on top of that -- none of the Part B rows' own "what
 * it tests" column needs one; they all exercise enemy-side damage types/
 * resists/variants, which fire automatically off playerAttack's own call
 * chain (beginTurn + resolveRemainingInitiativeActions already drives
 * every ally's and enemy's turn inside that one call).
 *
 * Ally/enemy AI is the real engine's own code (companion.js's
 * resolveCompanionAction, combat.js's resolveEnemyActiveAbility) -- not
 * reconstructed at all, since it's already live and unaffected by this
 * harness being new.
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { pickSeed } = require("../tests/seed_rng");
const { expectedGear } = require("./gear_expected");
const { REFERENCE_POLICY } = require("./reference_policy");

const ROOT = path.join(__dirname, "..", "..");

// Same algorithm tools/tests/seed_rng.js already uses for the Playwright
// ledgers (mulberry32) -- kept identical so "seeded" means one thing
// across this whole project, not two different PRNGs by accident.
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Derives one cell's own seed from a master seed (printed/recorded once
// per run, so a rerun with the same --seed reproduces every cell) and
// that cell's own key string, so cells don't have to be visited in the
// same order to get the same seeds, and adding/removing a cell doesn't
// shift every cell after it the way a shared, threaded-through generator
// would.
function cellSeed(masterSeed, key) {
  let h = masterSeed >>> 0;
  for (let i = 0; i < key.length; i++) {
    h = Math.imul(h ^ key.charCodeAt(i), 2654435761) >>> 0;
    h ^= h >>> 15;
  }
  return h >>> 0;
}

// Shared "representative level to fight this anchor at" helper (Step
// 1b, 26 Dec handoff) -- previously duplicated almost verbatim in
// balance_gate_core.js and boss_sweep.js. In the live game an enemy's
// level is the player's own level +/-3, so the highest level anyone
// can actually meet while exploring is LEVEL_CAP+3; capping the top of
// a wide levelRange there before taking the midpoint (rather than the
// raw, unbounded hi, which can run to 30) keeps this a level a real
// player could actually be measured against -- the enemy itself still
// fights at this returned level uncapped, only the player/party side
// (runFight/runFightSensible's own playerL) is separately capped at
// LEVEL_CAP.
function levelFor(sb, id) {
  const t = sb.BESTIARY[id];
  const meetableCeiling = sb.G("LEVEL_CAP") + 3;
  if (t.levelRange) return Math.round((t.levelRange[0] + Math.min(t.levelRange[1], meetableCeiling)) / 2);
  const SPAWN_RARITIES = sb.G("SPAWN_RARITIES");
  const r = SPAWN_RARITIES[t.spawnRarity || "common"];
  return Math.round((r.levelMin + Math.min(r.levelMax, 25)) / 2);
}

let _sandboxSeed = null;
function sandboxDefaultSeed() {
  if (_sandboxSeed == null) {
    const given = process.env.TEST_SEED;
    _sandboxSeed = given != null && given !== "" ? Number(given) >>> 0 : Math.floor(Math.random() * 0xffffffff) >>> 0;
    process.on("exit", (code) => { if (code || /[\\/]tests[\\/]/.test(process.argv[1] || "")) console.error(`seed: ${_sandboxSeed}`); });
  }
  return _sandboxSeed;
}

function buildSandbox(switchOn) {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  function el() {
    return {
      style: {}, dataset: {}, children: [], hidden: true, value: "", textContent: "", innerHTML: "",
      classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
      appendChild(c) { return c; }, append() {}, prepend() {}, remove() {}, addEventListener() {}, setAttribute() {},
      getAttribute() { return null; }, querySelector() { return el(); }, querySelectorAll() { return []; }, focus() {},
      scrollIntoView() {}, replaceChildren() {}, closest() { return null; },
    };
  }
  const store = {};
  // A standalone copy of Math, not the real global object -- ctx.Math
  // used to just BE Math (same reference), so seeding it by overwriting
  // ctx.Math.random would have overwritten the real Node process's own
  // Math.random too (every other `require`d module in this same process
  // shares that one object). Copying every own property once, up front,
  // decouples the sandbox's Math from the host's.
  const simMath = {};
  for (const k of Object.getOwnPropertyNames(Math)) simMath[k] = Math[k];
  function seedRandom(seed) { simMath.random = mulberry32(seed); }
  // Every sandbox starts from a known seed, so a test that fails now and then
  // can be repeated: TEST_SEED=<printed number> node tools/tests/<file>.js.
  // The seed is only printed when the process exits with a failure.
  seedRandom(sandboxDefaultSeed());
  const ctx = {
    console: { log() {}, warn() {}, error() {} }, Math: simMath, JSON, Date, setTimeout: () => 0, clearTimeout() {},
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    document: { getElementById: () => el(), createElement: () => el(), querySelector: () => el(), querySelectorAll: () => [], addEventListener() {}, body: el() },
    addEventListener() {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  // Direction-agnostic: the real committed switch is permanently true as
  // of Part C (09d4131), so "off" now means patching true->false, not the
  // other way around. Detects whichever literal is actually committed and
  // replaces it with whichever this call wants, rather than assuming which
  // way the default runs (the same fix the 4 VM-sandbox ledgers needed).
  const SWITCH_LINE_RE = /const DAMAGE_TYPES_V2 = (true|false);/;
  for (const s of scripts) {
    let src = fs.readFileSync(path.join(ROOT, s), "utf8");
    if (s === "js/data/damagetypes.js") {
      if (!SWITCH_LINE_RE.test(src)) throw new Error("sim_common: could not find the DAMAGE_TYPES_V2 switch line to patch -- source shape changed");
      src = src.replace(SWITCH_LINE_RE, `const DAMAGE_TYPES_V2 = ${!!switchOn};`);
    }
    vm.runInContext(src, ctx, { filename: s });
  }
  const G = (name) => vm.runInContext(name, ctx);

  // ---- blanket ambush-roll protection for every sandbox this file builds.
  // startCombat's step-6 ambush roll consumes Math.random() calls that
  // pre-existing frozen/seeded fixtures (anywhere across tools/tests/*.js,
  // not just runFight/runFightSensible callers) never accounted for. Every
  // sandbox defaults to ambush "none" the moment it's built; a caller that
  // wants the real roll opts back in explicitly (runFight/runFightSensible's
  // own opts.ambush, or a test written for step 6 itself).
  G("setForcedAmbushState")("none");

  // ---- harness-only variant-pin hook (lives only in this file, never
  // touches js/ -- the Step 4 handoff's own "audit or a test confirms
  // nothing in js/ passes it" is trivially true since nothing is added
  // to js/ at all). ----
  vm.runInContext(
    `var __origPickElementVariant = pickElementVariant;
     var __forceVariantId = null;
     pickElementVariant = function (variants, locationTags) {
       if (__forceVariantId) {
         var found = variants.find(function (v) { return v.id === __forceVariantId; });
         if (found) return found;
       }
       return __origPickElementVariant(variants, locationTags);
     };`,
    ctx
  );
  function setForceVariant(id) { ctx.__forceVariantId = id || null; }

  // ---- harness-only forced-presence hook (R1 measurement, 27 Nov) --
  // same "lives only in this file, never touches js/" discipline as the
  // variant-pin hook just above. gearFor/gearForTierOffset's own "best
  // raw stat per slot" scoring never happens to select any of R1's
  // touched kind-B/set items (confirmed by direct inspection across all
  // 5 classes, all 3 gear tiers, and a wide level range -- see this
  // step's own writeup), so neither existing harness can measure R1's
  // real impact at all: dispatch never even reaches these entries. This
  // hook forces hasEffect/hasSetTier to report present for ONE chosen
  // holder (by strict object identity, same as the Amendment 1 proof's
  // own withMockedPresence helper) and a fixed list of effect ids /
  // "setName:tier" keys, regardless of that holder's real equipped
  // items -- letting a fight be run as if that holder genuinely wore
  // all of them, without needing matching ITEM_DEFS entries to exist.
  vm.runInContext(
    `var __origHasEffect = hasEffect;
     var __origHasSetTier = hasSetTier;
     var __forcedHolder = null;
     var __forcedEffectIds = null;
     var __forcedSetTierKeys = null;
     hasEffect = function (obj, id) {
       if (__forcedHolder && obj === __forcedHolder && __forcedEffectIds && __forcedEffectIds.indexOf(id) !== -1) return true;
       return __origHasEffect(obj, id);
     };
     hasSetTier = function (obj, setName, tier) {
       if (__forcedHolder && obj === __forcedHolder && __forcedSetTierKeys && __forcedSetTierKeys.indexOf(setName + ":" + tier) !== -1) return true;
       return __origHasSetTier(obj, setName, tier);
     };`,
    ctx
  );
  function setForcedPresence(holder, effectIds, setTierKeys) {
    ctx.__forcedHolder = holder || null;
    ctx.__forcedEffectIds = effectIds || null;
    ctx.__forcedSetTierKeys = setTierKeys || null;
  }

  // ---- harness-only power-scale hook (Phase 4 Step 4c, 15 Dec; widened
  // to a whole family 14 Dec per §4's own follow-up ruling): same "lives
  // only in this file, never touches js/" discipline as the two hooks
  // above. The spec's own §4 4a: "keep the creature's shape... scale its
  // overall power" -- "power" is hp/atk/def specifically
  // (computeCreatureStats's own header: Speed/Accuracy/Agility
  // deliberately never scale off Danger Class at all, so scaling them
  // too would change a creature's shape, not just its power).
  //
  // §4 (14 Dec): "The scale applies to the anchor creature, and to
  // pack/squad members of the same `group` together, so a family moves
  // as one." The first 4c cut scaled by bare bestiaryId (one creature
  // at a time, correct only for something that always spawns alone);
  // now the hook matches by FAMILY KEY -- a creature's own BESTIARY
  // `group` field if it has one (every poolmatesFor-eligible packmate
  // shares that same string), falling back to its own bestiaryId
  // otherwise (a creature with no group is its own family of one,
  // e.g. anything spawnGroup "solitary" or simply untagged for pooling).
  // Patches buildFightCreature post-computation, for exactly the one
  // family solve.js is iterating on at a time -- never js/'s own
  // formula, so nothing here can leak into any other harness or into
  // real play.
  vm.runInContext(
    `var __origBuildFightCreature = buildFightCreature;
     var __powerScaleFamily = null;
     var __powerScaleMult = 1;
     function __familyKeyFor(bestiaryId, template) { return (template && template.group) ? template.group : bestiaryId; }
     buildFightCreature = function (template, level, dangerClassOverride, bestiaryId, locationTags, playerLevel) {
       var creature = __origBuildFightCreature(template, level, dangerClassOverride, bestiaryId, locationTags, playerLevel);
       if (__powerScaleFamily && __familyKeyFor(bestiaryId, template) === __powerScaleFamily && __powerScaleMult !== 1) {
         creature.hp = Math.max(1, Math.round(creature.hp * __powerScaleMult));
         creature.atk = Math.max(0, Math.round(creature.atk * __powerScaleMult));
         creature.def = Math.max(0, Math.round(creature.def * __powerScaleMult));
       }
       return creature;
     };`,
    ctx
  );
  // `familyKey` is a creature's own BESTIARY `group` field (shared by
  // every packmate), or that one creature's own bestiaryId when it has
  // no `group` -- callers compute this the same way (template.group ||
  // anchorId) rather than this function guessing it from an id alone.
  function setPowerScale(familyKey, mult) {
    ctx.__powerScaleFamily = familyKey || null;
    ctx.__powerScaleMult = mult == null ? 1 : mult;
  }

  // Step 3 (26 Dec handoff, item 2): "one scale per creature" -- a
  // second, independent power-scale hook keyed by bestiaryId directly
  // (never by `group`), so the solver can give an anchor and its
  // escorts each their OWN scale (an escort already solved as its own
  // anchor in an earlier tier keeps that exact scale; an unsolved one
  // defaults to 1) instead of moving a whole family together. Wraps
  // buildFightCreature a second time -- __origBuildFightCreature2
  // captures the FAMILY-scale wrap above, so the two compose safely in
  // series; in practice only one of the two globals is ever non-default
  // at a time (the solver now uses only this one, the family hook stays
  // for its own existing tests), so there is no double-scaling in
  // practice, only in theory if a caller mixed both at once.
  vm.runInContext(
    `var __origBuildFightCreature2 = buildFightCreature;
     var __powerScaleMap = null;
     buildFightCreature = function (template, level, dangerClassOverride, bestiaryId, locationTags, playerLevel) {
       var creature = __origBuildFightCreature2(template, level, dangerClassOverride, bestiaryId, locationTags, playerLevel);
       var mult = (__powerScaleMap && bestiaryId && __powerScaleMap[bestiaryId] != null) ? __powerScaleMap[bestiaryId] : 1;
       if (mult !== 1) {
         creature.hp = Math.max(1, Math.round(creature.hp * mult));
         creature.atk = Math.max(0, Math.round(creature.atk * mult));
         creature.def = Math.max(0, Math.round(creature.def * mult));
       }
       return creature;
     };`,
    ctx
  );
  // `map`: a plain object of { [bestiaryId]: scale }. A creature with no
  // entry (or mapped to 1) is unaffected -- the same "unsolved escort
  // defaults to today's stats" behavior the handoff's own item 2
  // describes. Pass null/undefined to clear.
  function setPowerScaleMap(map) {
    ctx.__powerScaleMap = map || null;
  }

  const origRollEncounterGroup = G("rollEncounterGroup");
  // Phase 4 Step 4d §2 (14 Dec): rollEncounterGroup's own return value
  // carries an `isLightEncounter` property (whether this roll used
  // ENCOUNTER_FILL's light fill band instead of the normal one) -- read
  // here, harness-side only, by wrapping the real function exactly like
  // every other sandbox-only hook in this file (setForceVariant,
  // setForcedPresence, setPowerScale). Deliberately NOT stashed
  // anywhere on real game state (state.combat, etc.): several ledger
  // tests elsewhere in this suite do a full state.combat snapshot
  // comparison against a pre-frozen string, so adding ANY new flat
  // field there breaks every one of them on shape alone, independent
  // of real behavior -- confirmed the hard way before landing on this
  // harness-only approach instead.
  let lastEncounterWasLight = null;
  function rollEncounterGroupTrackingFill(anchorId, level, playerLevel) {
    const result = origRollEncounterGroup(anchorId, level, playerLevel);
    lastEncounterWasLight = result.isLightEncounter === true;
    return result;
  }
  function getLastEncounterWasLight() { return lastEncounterWasLight; }
  function setSpawnMode(mode) {
    // "alone": force a group of exactly the anchor creature, no escort --
    // same override shape tools/combatsim.js already uses for its own
    // solo sim. "asSpawned": the real, unmodified roll (natural pack),
    // wrapped only to observe isLightEncounter (see above) -- never
    // changes what it returns.
    if (mode === "alone") {
      lastEncounterWasLight = null;
      vm.runInContext(
        `rollEncounterGroup = function (id) { var t = BESTIARY[id]; return [{ id: id, dangerClass: (t && t.dangerClass) || "normal" }]; };`,
        ctx
      );
    } else {
      ctx.rollEncounterGroup = rollEncounterGroupTrackingFill;
    }
  }

  // 17 Dec handoff, item 4: status-attribution counters for the gate
  // (prep for 4e -- no balance change, counters only). There is no
  // persisted combat log to scan (every engine function returns
  // transient `lines: string[]` for the UI, discarded by this whole
  // file already) -- so these wrap the real engine functions exactly
  // like rollEncounterGroupTrackingFill/setForcedPresence above, the
  // established pattern for sandbox-only observation with zero js/
  // changes. Reset once per fight (runFightSensible calls
  // resetStatusCounters() at its own start) and read once at the end
  // (getStatusCounters()).
  //
  // Shocked (js/data/enemyabilities.js's own "shocked": a plain
  // { spd: -10, acc: -10 } debuff, NOT a skip-turn/stun effect -- no
  // such mechanic exists for it anywhere in js/, confirmed by reading
  // every caller). "Applications" counts every successful
  // apply{Player,Ally}Status(..., "shocked", ...) call (the status
  // entry exists in playerStatuses/ally.statuses immediately after --
  // immunity/Immutable/Fortune's Favor/Nature's Persistence can all
  // still block it, same as any other status, so a blocked attempt
  // doesn't count). "Rounds lost to it" is a defined PROXY, not a
  // direct engine signal: a round where the PLAYER's own attack missed
  // while Shocked was active, read by wrapping rollToHit (its acc
  // debuff IS read by effectivePlayerAccuracy, confirmed directly).
  // The SAME check for an ally is wired but will always read 0 today:
  // rollToHitAllyActor computes an ally's own hit chance from
  // `ally.accuracy` directly, never from allyStatusStatTotal(ally,
  // "acc") -- an ally's Shocked debuff currently has NO effect on the
  // ally's own attack roll at all. Kept in, not deleted: a real,
  // reportable finding for Tyler's own 4e pass, not a reason to assume
  // 0 forever if that ever changes.
  //
  // "Heated Mist" is a bestiary VARIANT (js/data/bestiary.js's own
  // "heated_mist" entry, status: "burning"), not a distinct status id
  // -- Burning itself is generic and shared by many other sources, and
  // nothing in js/ records which creature inflicted a given status, so
  // a burning tick can't be attributed to Heated Mist specifically from
  // state alone. These counters track burning-tick damage and total
  // incoming damage on EVERY fight regardless (burningDamage/
  // totalIncomingDamage, both read from calculateDamage's own returned
  // edmg -- the one universal chokepoint reached by both ordinary
  // enemy-vs-party hits and DOT ticks); attributing them to Heated
  // Mist specifically is the CALLER's job, done by only ever reading
  // these two fields from a fight where the enemy's variant was pinned
  // via forceVariant: "heated_mist" (balance_gate.js's own dedicated
  // pass, mirroring boss_sweep.js's existing "variant_ancientSkrelDrak_
  // heatedmist" cell) -- the only way to be SURE every burning tick in
  // that fight came from Heated Mist and nothing else. burningKillingBlow/
  // burningFade are read the same way, from resolvePlayerDotTick/
  // resolveAllyDotTick's own before/after state.
  //
  // Healing: applyHealing(target, amount, source, ctx) is the one true
  // universal choke point for every heal in the engine (healFighter and
  // every bypass caller -- ally consumables, ally-support, Hadrian's
  // companion heal, enemy self-heal/regen -- all funnel through it),
  // confirmed by reading every caller. Its return value is the real,
  // post-clamp healed amount.
  let statusCounters = null;
  function resetStatusCounters() {
    statusCounters = {
      shockedApplications: 0, shockedRoundsLost: 0,
      burningDamage: 0, totalIncomingDamage: 0, burningKillingBlow: false, burningFade: false,
      healingTotal: 0, healingMax: 0,
    };
  }
  resetStatusCounters();
  function getStatusCounters() { return { ...statusCounters }; }

  const origApplyPlayerStatus = G("applyPlayerStatus");
  function applyPlayerStatusTracking(holder, key, spec, sourceName) {
    const result = origApplyPlayerStatus(holder, key, spec, sourceName);
    if (key === "shocked" && holder.combat && holder.combat.player.playerStatuses.shocked) statusCounters.shockedApplications++;
    return result;
  }
  ctx.applyPlayerStatus = applyPlayerStatusTracking;

  const origApplyAllyStatus = G("applyAllyStatus");
  function applyAllyStatusTracking(ally, key, spec, sourceName) {
    const result = origApplyAllyStatus(ally, key, spec, sourceName);
    if (key === "shocked" && ally.statuses && ally.statuses.shocked) statusCounters.shockedApplications++;
    return result;
  }
  ctx.applyAllyStatus = applyAllyStatusTracking;

  const origRollToHit = G("rollToHit");
  function rollToHitTrackingShocked(actor, target, action, rollCtx) {
    const result = origRollToHit(actor, target, action, rollCtx);
    if (!result.hit) {
      const state = rollCtx.state;
      if (actor.kind === "player" && state.combat && state.combat.player.playerStatuses.shocked) statusCounters.shockedRoundsLost++;
      else if (actor.kind === "ally" && actor.ref && actor.ref.statuses && actor.ref.statuses.shocked) statusCounters.shockedRoundsLost++;
    }
    return result;
  }
  ctx.rollToHit = rollToHitTrackingShocked;

  const origCalculateDamage = G("calculateDamage");
  function calculateDamageTrackingIncoming(actor, target, action, dmgCtx, hitInfo) {
    const result = origCalculateDamage(actor, target, action, dmgCtx, hitInfo);
    if (!result || !(result.edmg > 0)) return result;
    // A DOT tick is self-targeted (actor === target, kind "player" or
    // "ally" -- never "enemy"), so it never matches the ordinary
    // enemy-vs-party branch below; it's still damage the PARTY took,
    // so it counts toward the total (and toward burningDamage) the
    // same as any other hit. An enemy's own self-tick (actor.kind
    // "enemy") is deliberately excluded -- that's damage TO the enemy,
    // not the party.
    const isIncomingToParty =
      (actor.kind === "enemy" && (target.kind === "player" || target.kind === "ally")) ||
      (action.isTick && (actor.kind === "player" || actor.kind === "ally"));
    if (isIncomingToParty) {
      statusCounters.totalIncomingDamage += result.edmg;
      if (action.isTick && action.key === "burning") statusCounters.burningDamage += result.edmg;
    }
    return result;
  }
  ctx.calculateDamage = calculateDamageTrackingIncoming;

  const origResolvePlayerDotTick = G("resolvePlayerDotTick");
  function resolvePlayerDotTickTracking(state, key, rawDmg, entryName) {
    const healthBefore = state.health;
    const result = origResolvePlayerDotTick(state, key, rawDmg, entryName);
    if (key === "burning" && healthBefore > 0 && state.health <= 0) statusCounters.burningKillingBlow = true;
    return result;
  }
  ctx.resolvePlayerDotTick = resolvePlayerDotTickTracking;

  const origResolveAllyDotTick = G("resolveAllyDotTick");
  function resolveAllyDotTickTracking(state, ally, key, rawDmg, entryName) {
    const wasFading = !!ally.fading;
    const result = origResolveAllyDotTick(state, ally, key, rawDmg, entryName);
    if (key === "burning" && !wasFading && ally.fading) statusCounters.burningFade = true;
    return result;
  }
  ctx.resolveAllyDotTick = resolveAllyDotTickTracking;

  const origApplyHealing = G("applyHealing");
  function applyHealingTracking(target, amount, source, healCtx) {
    const healed = origApplyHealing(target, amount, source, healCtx);
    if (healed > 0 && (target.kind === "player" || target.kind === "ally")) {
      statusCounters.healingTotal += healed;
      statusCounters.healingMax = Math.max(statusCounters.healingMax, healed);
    }
    return healed;
  }
  ctx.applyHealing = applyHealingTracking;

  const BESTIARY = G("BESTIARY"), ITEM_DEFS = G("ITEM_DEFS"), EQUIP_SLOTS = G("EQUIP_SLOTS"), EQUIP_SLOT_CAPACITY = G("EQUIP_SLOT_CAPACITY"), GameState = G("GameState");
  const LOOT_BY_TIER = G("LOOT_BY_TIER");
  const ORIGINS = G("ORIGINS"), ALLY_DEFS = G("ALLY_DEFS"), INJURY_SLOT_DEFS = G("INJURY_SLOT_DEFS"), FADING_RESOLVE = G("FADING_RESOLVE");
  const CLASS_IDS = ["warrior", "scout", "apothecary", "mage", "bruise"];
  const ELEMENTS_FOR_SIM = ["fire", "water", "earth", "air", "lightning"]; // same roster tools/combatsim.js uses -- unaffected either side of the switch (Frost has no player-usable signature ability; A3 is pending Tyler and explicitly NOT implemented this step)

  const gearTier = (L) => (L < 6 ? 1 : L < 12 ? 2 : L < 18 ? 3 : 4);
  const gearCache = {};
  function gearFor(L, primary) {
    const key = gearTier(L) + primary;
    if (gearCache[key]) return gearCache[key];
    const eq = {};
    for (const slot of EQUIP_SLOTS) {
      if (slot === "trinkets") continue;
      let best = null, bestScore = -1;
      for (const [id, d] of Object.entries(ITEM_DEFS)) {
        if (d.slot !== slot || !d.bonuses || Number(d.rarity || d.tier) !== gearTier(L)) continue;
        const sc = (d.bonuses[primary] || 0) + (d.bonuses.def || 0) + (d.bonuses.health || 0) * 0.5;
        if (sc > bestScore) { bestScore = sc; best = id; }
      }
      if (best) eq[slot] = best;
    }
    return (gearCache[key] = eq);
  }
  // plus3_run.js's own "3 gear tiers" (tools/combat_1e_completion_gapfix_tables.md
  // line 8, tools/groundbreaker_accuracy_fix_before_after.md line 37):
  // undocumented beyond the name itself in every surviving doc -- reconstructed
  // here as one level-band below / at-level / one level-band above the
  // target's own gear tier, which is the natural reading of "3 gear tiers"
  // against a single fixed boss level. Flagged as a reconstruction choice.
  function gearForTierOffset(L, primary, offset) {
    const t = Math.max(1, Math.min(4, gearTier(L) + offset));
    const key = "tier" + t + primary;
    if (gearCache[key]) return gearCache[key];
    const eq = {};
    for (const slot of EQUIP_SLOTS) {
      if (slot === "trinkets") continue;
      let best = null, bestScore = -1;
      for (const [id, d] of Object.entries(ITEM_DEFS)) {
        if (d.slot !== slot || !d.bonuses || Number(d.rarity || d.tier) !== t) continue;
        const sc = (d.bonuses[primary] || 0) + (d.bonuses.def || 0) + (d.bonuses.health || 0) * 0.5;
        if (sc > bestScore) { bestScore = sc; best = id; }
      }
      if (best) eq[slot] = best;
    }
    return (gearCache[key] = eq);
  }

  // R1 measurement re-do (28 Nov, Tyler's own request item 2): gearFor/
  // gearForTierOffset above always pick the single BEST-scoring real
  // item per slot -- raw-stat optimization that never once equips a
  // set/effect item for its own sake (see tools/expectedgear.js's own
  // header for why that's exactly why neither harness could ever
  // measure R1). gearExpected picks the MEDIAN-scoring item per
  // slot+tier instead, restricted to REACHABLE gear (gear_expected.js's
  // own filter, mirroring tools/expectedgear.js's -- 29 Nov, Tyler's
  // "separate consumer, not a replacement" instruction) -- "typical
  // obtainable gear," not an optimized build, so effect gear actually
  // shows up.
  // Tree-matched gear (Tyler, 25 Dec): gearExpected gave every martial
  // build the same loadout, including an illegal two-hander + shield
  // combo at gear tier 3 (task #35's own audit). treeId (a real visible-
  // tree id, e.g. "bulwark" -- the same id balance_gate's own
  // --abilityBuild already uses) looks up a weapon profile below;
  // omitted (every existing caller, and every tree not in this table),
  // byte-identical to today's unprofiled per-slot pick (still gets the
  // generic two-handed-exclusivity guard now built into expectedGear
  // itself -- see gear_expected.js).
  const TREE_WEAPON_PROFILE = {
    bulwark: "shield_1h",
    breaker: "two_handed",
    onslaught: "dual_wield",
    skirmisher: "dual_wield",
    marksman: "bow",
    lancer: "polearm",
  };
  const expectedGearCache = {};
  function gearExpected(L, primary, treeId) {
    const t = gearTier(L);
    const weaponProfile = treeId && TREE_WEAPON_PROFILE[treeId];
    const key = "expected" + t + primary + (weaponProfile || "");
    if (expectedGearCache[key]) return expectedGearCache[key];
    return (expectedGearCache[key] = expectedGear(ITEM_DEFS, LOOT_BY_TIER, EQUIP_SLOTS, EQUIP_SLOT_CAPACITY, t, primary, weaponProfile));
  }

  // forcePrimaryElement (task #36, the real milestone run): omitted
  // (every existing caller), byte-identical to today's seeded-random
  // pick. Passed, it overrides that pick outright -- Tyler's own
  // ruling for this run is the SAME fixed element across every Mage/
  // Bruise build, to isolate each tree's own effect from elemental
  // variance; a later pass looks at per-element differences
  // separately. Same "off unless a caller opts in" shape as
  // coverMitigation/buildVariants/abilityBuild already use.
  function makePlayer(cls, L, forcePrimaryElement) {
    const s = new GameState();
    s.race = "human";
    s.class = cls;
    s.origin = Object.keys(ORIGINS)[0];
    s.level = L;
    if (cls === "mage" || cls === "bruise") {
      s.flags.isMage = true;
      // simMath, not the bare Math.random() this read before -- makePlayer
      // runs as plain Node code in sim_common.js's own closure, OUTSIDE
      // the vm sandbox, so it was never touched by seedRandom()'s own
      // mutation of ctx.Math.random; it drew from the real, unseeded
      // Math.random every fight, which is exactly the kind of leak that
      // made two --seed-identical runs of a mage/bruise cell disagree.
      s.primaryElement = forcePrimaryElement || ELEMENTS_FOR_SIM[Math.floor(simMath.random() * ELEMENTS_FOR_SIM.length)];
      s.activeElement = s.primaryElement; // Player Abilities Engine Build List item 4: mirrors beginCharacter's own assignment
    }
    return s;
  }
  // treeId (tree-matched gear, 25 Dec): forwarded to gearFn as a 3rd
  // argument so a tree-aware gearFn (gearExpected) can pick this
  // build's own weapon profile; a gearFn with only 2 formal params
  // (gearFor, or any existing 2-arg closure) just ignores the extra
  // argument, byte-identical. buildLegalParty below deliberately never
  // forwards a treeId -- allies get the generic (profile-less) pick,
  // not the player's own tree-specific one (Tyler's own "allies don't
  // need the full tree-specific profile" instruction).
  function equipPlayer(s, L, gearFn, treeId) {
    for (const [slot, item] of Object.entries(gearFn(L, s.flags.isMage ? "magic" : "atk", treeId))) s.equipment[slot] = item;
    s.recomputeStats(false);
  }

  if (!ALLY_DEFS.__sim_merc_fill) {
    ALLY_DEFS.__sim_merc_fill = Object.assign({}, ALLY_DEFS.kessa, { name: "Mercenary", abilityKit: undefined, allyType: "mercenary" });
  }
  const MERC_QUALITY = 0.725; // same scaling tools/combatsim.js's own --party mode already uses for a generic merc
  // "legal full party" (task #56's own documented composition): player +
  // Kessa + Hadrian + 1 generic merc filling the 3rd MAX_PARTY_ALLIES slot.
  // Using the REAL named allies (not 3 generic mercs, unlike combatsim.js's
  // own --party mode) matters here specifically because Hadrian's own kit
  // is one of this handoff's own named expected movers (Part C step 4:
  // "Hadrian and the Warriors... take more from spells").
  function buildLegalParty(s, L, gearFn) {
    const kessa = s.recruitAlly("kessa");
    for (const [slot, item] of Object.entries(gearFn(L, "atk"))) kessa.equipment[slot] = item;
    G("recomputeAllyStats")(kessa, L);
    const hadrian = s.recruitAlly("hadrian");
    for (const [slot, item] of Object.entries(gearFn(L, "atk"))) hadrian.equipment[slot] = item;
    G("recomputeAllyStats")(hadrian, L);
    const merc = s.recruitAlly("__sim_merc_fill");
    for (const [slot, item] of Object.entries(gearFn(L, "atk"))) merc.equipment[slot] = item;
    G("recomputeAllyStats")(merc, L);
    merc.atk = Math.round(merc.atk * MERC_QUALITY);
    merc.def = Math.round(merc.def * MERC_QUALITY);
    merc.maxHealth = Math.round(merc.maxHealth * MERC_QUALITY);
    merc.health = merc.maxHealth;
  }

  // 17 Dec handoff, item 3: "Build C", the spec's (P4-4) "strongest
  // legal party" for the world-boss ceiling rule ("world bosses stay
  // below 90% against Build C") -- the legal-loadout path from Phase 2
  // R1 (tools/sim/r1_legal_loadout_measure.js's own C_offensive_mix),
  // not gearFor's raw best-in-tier picks. Tyler's own 29 Nov ruling
  // (tools/combat_rebuild_phase4_notes.md's "Build C" section) accepted
  // this exact build as the "strongest legal ally build a real player
  // can assemble today" -- kept verbatim here as the one source of
  // truth; r1_legal_loadout_measure.js's own BUILDS.C_offensive_mix
  // isn't re-exported from there (that file is a one-off measurement
  // script, not a shared module) so this is a deliberate, documented
  // duplicate, not a second, drifting definition.
  //
  // What buildC(s, L) equips:
  //   - player: gearFor(L, ...) -- best-in-tier, every slot.
  //   - Hadrian + the generic Mercenary: gearFor(L, ...), same as
  //     buildLegalParty's own default -- Build C's whole point (below)
  //     is Kessa's own curated loadout; Hadrian/the merc stay on
  //     ordinary best-in-tier gear, same as every other legal-party
  //     measurement in this file.
  //   - Kessa: BUILD_C_KESSA_LOADOUT below, NOT gearFor -- per the 30
  //     Nov finding this build is drawn from, gearFor's raw-stat
  //     scoring never once selects a set/effect item at endgame tiers,
  //     so a gearFor-geared Kessa never exercises any of what makes a
  //     real legal build dangerous.
  const BUILD_C_KESSA_LOADOUT = {
    mainhand: "Loom of Destinies", offhand: "Verdant Aegis",
    helmet: "Warden's Vigil", chest: "Armor of the First Legion",
    gloves: "Voidwoven Gloves", boots: "Boots of the Hidden Path",
    rings: "Ring of Unbroken Consequence", necklace: "a legion honor chain",
    cloak: "Cloak of Gentle Light",
    trinkets: ["General's Standard", "Keystone of Endurance"],
  };
  // Validated against the REAL ITEM_DEFS/EQUIP_SLOT_CAPACITY this
  // sandbox loaded, not a hand-checked assumption -- same discipline
  // r1_legal_loadout_measure.js's own validateLoadout uses. Throws
  // loudly at sandbox build time if a future items.js rename or slot
  // change ever makes this specific, hand-picked build illegal, rather
  // than silently equipping nothing for that slot.
  (function validateBuildCLoadout() {
    const ITEM_DEFS = G("ITEM_DEFS");
    const EQUIP_SLOT_CAPACITY = G("EQUIP_SLOT_CAPACITY");
    for (const [slot, val] of Object.entries(BUILD_C_KESSA_LOADOUT)) {
      if (!EQUIP_SLOT_CAPACITY || !(slot in EQUIP_SLOT_CAPACITY)) throw new Error(`Build C loadout: "${slot}" is not a real equip slot`);
      const items = Array.isArray(val) ? val : [val];
      if (items.length > EQUIP_SLOT_CAPACITY[slot]) throw new Error(`Build C loadout: slot "${slot}" given ${items.length} items but capacity is ${EQUIP_SLOT_CAPACITY[slot]}`);
      for (const item of items) {
        const def = ITEM_DEFS[item];
        if (!def) throw new Error(`Build C loadout: item "${item}" does not exist in ITEM_DEFS`);
        if (def.slot !== slot) throw new Error(`Build C loadout: item "${item}" belongs in slot "${def.slot}", not "${slot}"`);
      }
    }
  })();
  function buildC(s, L) {
    equipPlayer(s, L, gearFor);
    buildLegalParty(s, L, gearFor);
    const kessa = s.party.find((a) => a.defId === "kessa");
    for (const [slot, val] of Object.entries(BUILD_C_KESSA_LOADOUT)) {
      if (slot === "trinkets") kessa.equipment.trinkets = val.slice();
      else kessa.equipment[slot] = val;
    }
    G("recomputeAllyStats")(kessa, L);
  }

  // Summons and traps spec v0.2 (22 Dec), Part 3 step 5: named ceiling
  // builds for balance_gate's own world-boss ceiling pass (scenario
  // d), once the Mage Summoner/Bruise Necromancer trees exist --
  // "Twin Sentinels" (two permanent construct summons) and "Ossuary"
  // (corpse-raising skeletons). Both stubs delegate to buildC
  // unchanged today -- there's no real summon-granting or corpse-
  // raising gear/ability to build them around yet -- but they're
  // already selectable by name (BUILD_VARIANTS, runFightSensible's own
  // buildVariant opt, balance_gate_core.js's runAnchorClassCell), so
  // swapping in each one's real loadout once its tree lands is a
  // change to just this one function, not new plumbing.
  function buildTwinSentinels(s, L) {
    buildC(s, L);
  }
  function buildOssuary(s, L) {
    buildC(s, L);
  }
  const BUILD_VARIANTS = { buildC, twinSentinels: buildTwinSentinels, ossuary: buildOssuary };

  function injuryGroupsOf(s) {
    const out = {};
    for (const inj of s.injuries || []) {
      const def = INJURY_SLOT_DEFS[inj.id];
      const g = def ? def.group : "unknown";
      out[g] = (out[g] || 0) + 1;
    }
    return out;
  }

  // Phase 4 4a §5: the ally-injury counterpart to injuryGroupsOf above --
  // every party member's own injuries (not the player's), by group,
  // summed across the whole party for this one fight.
  function allyInjuryGroupsOf(s) {
    const out = {};
    for (const ally of s.party || []) {
      for (const inj of ally.injuries || []) {
        const def = INJURY_SLOT_DEFS[inj.id];
        const g = def ? def.group : "unknown";
        out[g] = (out[g] || 0) + 1;
      }
    }
    return out;
  }

  // one call to playerAttack == one full round: beginTurn + resolveRemainingInitiativeActions
  // already drive every ally's and every enemy's turn inside that single call
  // (confirmed by reading js/engine/pipeline.js's own playerAttack body).
  function runFight(opts) {
    const { cls, L, spawn, party, forceVariant, spawnMode, maxRounds, afterParty, afterCombatStart } = opts;
    setSpawnMode(spawnMode || "asSpawned");
    // Step 1b (26 Dec handoff): same player/enemy level split as
    // runFightSensible above -- see its own comment.
    const playerL = Math.min(G("LEVEL_CAP"), L);
    const s = makePlayer(cls, playerL);
    equipPlayer(s, playerL, opts.gearFn || gearFor);
    if (party) {
      buildLegalParty(s, playerL, opts.gearFn || gearFor);
      // Optional per-fight hook (R1 measurement, 27 Nov): runs right
      // after this fight's OWN freshly-recruited party exists, so a
      // caller can arm setForcedPresence (or similar) on this fight's
      // real Kessa/Hadrian/merc objects -- buildLegalParty rebuilds the
      // whole party from scratch every call, so there's no party object
      // from a previous fight to reuse or patch ahead of time.
      if (afterParty) afterParty(s);
    }
    setForceVariant(forceVariant || null);
    // Formation/Ambush spec v0.2 step 6: default every sim-driven fight
    // to NO ambush roll (same "off unless a caller opts in" shape as
    // forceVariant just above) -- every pre-existing seeded/frozen
    // sim fixture predates this feature and has no way to account for
    // the 1-2 extra Math.random() calls a live roll would consume.
    // opts.ambush lets a caller force a specific state ("enemy"/
    // "party") or pass null explicitly to let the real dice decide
    // (boss_sweep.js's own step 6 measurement, balance_gate.js's
    // informational cells) -- undefined (the default) means "none".
    G("setForcedAmbushState")(opts.ambush !== undefined ? opts.ambush : "none");
    G("startCombat")(s, spawn, L);
    // Back to the sandbox-wide default, not null/live -- a sandbox is
    // reused across many fights (balance_gate.js cells, repeated test
    // calls), so an opt-in here must not leave every later direct
    // startCombat call in this same sandbox exposed to a live roll.
    G("setForcedAmbushState")("none");
    if (!s.combat) return null;
    // Optional per-fight hook (R2 legal-enemy-loadout measurement, 29
    // Nov): runs right after THIS fight's own enemy roster exists --
    // startCombat builds it fresh every call, so there's no enemy
    // object from a previous fight to equip ahead of time, the same
    // reasoning afterParty's own comment gives for allies.
    if (afterCombatStart) afterCombatStart(s);
    let rounds = 0;
    const cap = maxRounds || 200;
    // A downed-but-not-dead player (state.playerDowned -- "downed, not
    // dead", task #40) stays `alive` per combatant.js's own definition
    // and the fight keeps going without them, resolved each round by
    // resolveDownedRound (js/engine/parser.js's own dispatch, line
    // ~140-144: any verb while downed just advances the round) instead
    // of playerAttack. Missing this the first time this file was
    // written silently zeroed every injury-group tally (a fight lost
    // outright never logs an injury -- only one survived while downed
    // does, per resolvePlayerDefeatOrDowned's own comment) -- caught
    // and fixed before any real N=1000 run.
    while (s.combat && (s.health > 0 || s.playerDowned) && rounds < cap && s.combat.enemies.some((e) => e.alive && e.hp > 0)) {
      if (s.playerDowned) G("resolveDownedRound")(s);
      else G("playerAttack")(s);
      rounds++;
    }
    const enemiesAlive = s.combat && s.combat.enemies.some((e) => e.alive && e.hp > 0);
    const won = (s.health > 0 || s.playerDowned) && !enemiesAlive;
    const allyDeaths = (s.party || []).filter((a) => !a.alive).length;
    // Phase 4 4a §5: "Mercenaries killed/fight and Companions killed/fight
    // separately" -- a dead ally's own allyType (set at recruit, never
    // cleared by killAlly) tells which bucket it belongs in.
    const companionDeaths = (s.party || []).filter((a) => !a.alive && a.allyType === "companion").length;
    const mercenaryDeaths = (s.party || []).filter((a) => !a.alive && a.allyType === "mercenary").length;
    // Phase 4 4a §5: "Resolve lost/fight" -- FADING_RESOLVE[allyType] minus
    // whatever Resolve is left on each party member at fight's end (0 for
    // an ally who died outright, since resolveFadingHit's own death
    // branch only ever fires once Resolve is already 0; unchanged, so 0
    // lost, for an ally who was never hit down to Fading at all this
    // fight). A rescued-alive-while-fading ally (resolveFadingAlliesAtFightEnd)
    // keeps whatever Resolve it had left, same as a real rally would.
    const resolveLost = (s.party || []).reduce((sum, a) => sum + (FADING_RESOLVE[a.allyType] || 0) - (a.resolve || 0), 0);
    // Mean ally health remaining (Step 4 2nd follow-up): averaged over
    // every ally THIS fight actually had (a dead one counts as 0%, not
    // excluded) -- null, not 0, for a solo cell with no party at all, so
    // the two don't get averaged together downstream as if "no allies"
    // meant "allies at 0%."
    const allyHpFrac = (s.party && s.party.length) ? s.party.reduce((sum, a) => sum + Math.max(0, a.health) / a.maxHealth, 0) / s.party.length : null;
    return {
      rounds, won, timedOut: rounds >= cap, allyDeaths, companionDeaths, mercenaryDeaths, resolveLost,
      playerHpFrac: Math.max(0, s.health) / s.maxHealth, allyHpFrac, wasDowned: !!s.playerDowned,
      injuryGroups: injuryGroupsOf(s), allyInjuryGroups: allyInjuryGroupsOf(s),
    };
  }

  // Phase 4 P4-9: "a level-appropriate stock of healing and rally items
  // (the expected-gear profile extended to consumables)" -- same
  // gearTier(L) band gearFor/gearExpected already key off of, mapped to
  // the one shop-purchasable healing potion and the one shop rally item
  // ("smelling salts") at that tier (js/data/items.js). The shop tops
  // out at tier 3 -- a tier-4 reference player still carries the tier-3
  // potion, the same clamp shape gearForTierOffset above already uses.
  const HEALING_POTION_BY_TIER = {
    1: "a traveler's healing draught",
    2: "a physician's tonic",
    3: "a sealed vial of restorative draught",
  };
  const HEALING_STOCK = 3;
  const RALLY_ITEM = "smelling salts";
  const RALLY_STOCK = 2;
  function expectedConsumables(L) {
    const tier = Math.min(3, gearTier(L));
    const healingItem = HEALING_POTION_BY_TIER[tier];
    const inventory = [];
    for (let i = 0; i < HEALING_STOCK; i++) inventory.push(healingItem);
    for (let i = 0; i < RALLY_STOCK; i++) inventory.push(RALLY_ITEM);
    return { healingItem, healingCount: HEALING_STOCK, rallyItem: RALLY_ITEM, rallyCount: RALLY_STOCK, inventory };
  }

  // Phase 4 4b: strongest-member encounter class off the REAL
  // post-startCombat roster -- P4-1's own framing ("the strongest
  // member's danger class, not per-creature-in-isolation"), not the
  // anchor's own dangerClass in isolation (a pack can out-rank its own
  // anchor, e.g. a Normal anchor with a Boss-tagged leader underling).
  const DANGER_CLASS_RANK = G("DANGER_CLASS_RANK");
  function determineEncounterClass(s) {
    if (!s.combat) return null;
    let best = "normal", bestRank = -1;
    for (const e of s.combat.enemies) {
      const dc = (e.creatureObj && e.creatureObj.dangerClass) || "normal";
      const rank = DANGER_CLASS_RANK[dc] ?? 0;
      if (rank > bestRank) { bestRank = rank; best = dc; }
    }
    return best;
  }

  // Phase 4 P4-9: the "sensible reference player" policy. A per-class
  // action, chosen by replicating each real gate's own eligibility check
  // (knowledge + cooldown + the handful of special conditions below) via
  // the same tables/helpers the engine itself gates on, rather than
  // guessing from a rejection string -- every gate below early-returns
  // BEFORE calling beginTurn (confirmed by direct reading of
  // js/engine/combat.js's useTreeUtilityAbility and js/engine/pipeline.
  // js's useElementAbility), so a correctly pre-checked call always
  // actually executes -- no wasted, free round for the enemy.
  //
  // 17 Dec handoff, item 2: the priority list itself now lives as data
  // in reference_policy.js, not hand-coded per class here -- see
  // REFERENCE_POLICY and the evaluator helpers below. Proven
  // byte-for-byte behavior-equivalent to the old hand-coded version
  // across 1000 simulated fights / 3712 decision points (all 5 classes
  // x 8 levels x 5 anchors x 5 seeds, 0 mismatches) before the swap,
  // and pinned going forward by
  // tools/tests/phase4_reference_policy_ledger.js.
  //
  // Tier 1 item 1 (24 Dec): TACTICS (the legacy Feint/Decoy/Ambush/
  // Disarm table) is gone -- every class now reaches those abilities
  // (where it still has them at all) through its own ability tree,
  // dispatched by the classTreeNode branch in referenceAbilityFn below,
  // same as any other tree active. Nothing here falls back to a TACTICS
  // lookup table anymore. Second pass, same day: APOTHECARY_ABILITIES
  // (Rousing Tonic/Field Triage/Fortify/Clear Focus/Fleet Step/Steady
  // Grip) is gone the same way -- Apothecary now reaches all of its
  // actives through Remedies/Tonics/Toxins' own tree nodes, same as
  // every other class, so this lookup only ever needs ELEMENT_ABILITIES
  // now.
  const ELEMENT_ABILITIES_T = G("ELEMENT_ABILITIES");
  const ABILITY_LOOKUP_TABLES = [ELEMENT_ABILITIES_T];
  function abilityDefForId(abilityId) {
    for (const table of ABILITY_LOOKUP_TABLES) if (table[abilityId]) return table[abilityId];
    return null;
  }
  // referenceKnows(s, abilityId): does the reference player currently
  // have access to this ability? Today that's still Knowledge >=
  // knowledgeReq for element abilities -- the real engine's
  // own gate (js/engine/pipeline.js's useElementAbility) -- or, for a
  // tree-granted ability, rank >= 1. Kept behind this one name so
  // swapping it for a real ability-tree check, once Player Abilities
  // lands, is a one-line change here, not a rewrite of every row in
  // reference_policy.js.
  // Ability Tree Framework step 2: a tree-granted ability (one whose
  // id is an actual node in CLASS_TREES[s.class]) is "known" the
  // moment its rank is >= 1, regardless of Knowledge -- the
  // knowledgeReq path below is only for element abilities.
  // Tier 1 item 1 (24 Dec): the legacy TACTICS table (Feint/Decoy/
  // Ambush/Disarm, Knowledge-gated with no tree involved) is gone --
  // Skirmisher/Lancer's own Feint/Decoy/Disarm tree nodes are the only
  // way to know those ids now, and Ambush has no replacement at all, so
  // abilityDefForId never resolves any of the four anymore. Second
  // pass, same day: Apothecary's Rousing Tonic/Field Triage/Fortify ids
  // are gone from here the same way -- Tonics/Remedies' own tree nodes
  // are the only way to know those ids now.
  function referenceKnows(s, abilityId) {
    const treeNode = G("findClassTreeNode")(s.class, abilityId);
    // Skirmisher's Feint/Decoy (23 Dec): the first real case where a
    // tree node's own id collides with a pre-existing Knowledge-gated
    // ability's id (same collision flagged on getActionDef, js/data/
    // actions.js) -- a reference build that hasn't learned the NODE
    // yet must still fall through to the legacy Knowledge check below,
    // not read as "unknown" outright, since those are two different
    // capabilities that only happen to share a name. Once the node
    // IS learned, it wins outright (stronger/no-Knowledge-needed),
    // same "absorbs" direction as the live engine's own getActionDef.
    if (treeNode && s.learnedNodes && s.learnedNodes[treeNode.id] > 0) return true;
    if (treeNode && !abilityDefForId(abilityId)) return false;
    const def = abilityDefForId(abilityId);
    return !!def && s.knowledge >= (def.knowledgeReq || 0);
  }
  function referenceConditionHolds(s, condition) {
    switch (condition.type) {
      case "always": return true;
      case "firstTurn": return !s.combat.turnTaken;
      // Scout class trees (23 Dec): Skirmisher's own tree Feint reuses
      // pendingNextAttackBuff (Red Tithe's slot), a DIFFERENT field than
      // the legacy tactic's nextAttackBonus -- same id ("feint"),
      // different state once dispatched through the tree path
      // (referenceAbilityFn/referenceKnows above). `fields` (plural, an
      // array) checks every listed field and is "no pending buff" only
      // if ALL are falsy, so one condition row covers a tree-path OR
      // legacy-path cast correctly regardless of which one a given
      // reference build actually has learned. `field` (singular) stays
      // supported unchanged for rows (Warrior's own "feint") that only
      // ever run the legacy path.
      case "noPendingBuff": {
        const fields = condition.fields || [condition.field];
        return fields.every((f) => !s.combat.player[f]);
      }
      // Enemy status system spec v0.2 step 3 (LIVE, Tyler 22 Dec):
      // Disarm's own permanent "disarmed" slot field is gone -- the tag
      // now names a status bag id, checked via enemyHasStatus, which is
      // also correctly "currently active" rather than "ever applied"
      // (matching Disarm's own reapplicable-once-expired behavior).
      // Lancer's own tree Disarm (23 Dec) inflicts a DIFFERENT status id
      // (lancer_disarm_r1/r2, not "disarmed") -- same id collision as
      // Feint above; `tags` (plural, an array) checks every listed tag
      // and reports "debuffed" if ANY is active, so the same row covers
      // a tree-path OR legacy-path cast. `tag` (singular) stays
      // supported unchanged for any row that only ever runs one path.
      case "enemyNotDebuffed": {
        const tags = condition.tags || [condition.tag];
        return !tags.some((t) => G("enemyHasStatus")(G("activeEnemySlot")(s.combat), t));
      }
      case "selfHpBelow": return Math.max(0, s.health) / s.maxHealth < condition.pct;
      case "allyHpBelow": return (s.party || []).some((a) => a.alive && Math.max(0, a.health) / a.maxHealth < condition.pct);
      case "allyFading": return (s.party || []).some((a) => a.alive && a.fading);
      default: return false;
    }
  }

  // Ability Tree Framework step 6 (23 Dec), "sim support": tree review
  // Section 4's own reference-build recipe -- "each visible tree as
  // primary, next tree's tier-1 nodes with leftover points" -- as a
  // level-agnostic ORDERED LIST of {treeId, nodeId} entries: the Nth
  // entry is the Nth point a reference build of this kind would spend,
  // however many points a given level actually grants (leveling.js's
  // abilityPointsEarnedAtLevel). Built by actually calling the real
  // canLearnNode/learnNode against a throwaway scratch state (never a
  // hand-authored guess) so tier gates, prereqs, max rank, and
  // exclusive-pair/fork locking are all respected exactly as real play
  // would enforce them -- the scratch state's own abilityPoints is
  // left at Infinity (this function answers "what order", never "how
  // many of these are affordable"; applyReferenceAbilityBuild below is
  // what actually spends a real, level-limited pool against this
  // order). tierFilter null walks every tier in the tree (the primary
  // tree's own full climb); tierFilter 1 only ever touches tier-1
  // nodes (a non-primary tree's "leftover points" allotment, per the
  // handoff). Repeats the full node list pass-to-pass until one pass
  // learns nothing new, so a tier-3 node that isn't legal yet on pass
  // 1 (not enough points spent below it) becomes legal once an earlier
  // pass clears its own gate -- no node order needs to be hand-sorted
  // by tier for this to work.
  function greedySpendInTree(scratch, classId, treeId, tierFilter) {
    const tree = G("getTreeById")(classId, treeId);
    if (!tree) return [];
    const order = [];
    let progressed = true;
    while (progressed) {
      progressed = false;
      for (const node of tree.nodes) {
        if (tierFilter != null && node.tier !== tierFilter) continue;
        while (G("canLearnNode")(scratch, classId, treeId, node.id).ok) {
          scratch.learnedNodes[node.id] = (scratch.learnedNodes[node.id] || 0) + 1;
          order.push({ treeId, nodeId: node.id });
          progressed = true;
        }
      }
    }
    return order;
  }
  function freshAbilityScratchState() {
    // Only the fields canLearnNode/isTreeAvailable actually read --
    // abilityPoints: Infinity means "every gate but the point-cost
    // itself", exactly what a level-agnostic order needs.
    return { abilityPoints: Infinity, learnedNodes: {}, unlockedAdvanced: {}, discoveredTrees: {} };
  }
  // One reference build: primaryTreeId's own tree, climbed in full,
  // followed by every OTHER visible tree's tier-1 nodes (in
  // getClassTrees' own declared order) -- same shared scratch state
  // throughout, so a later tree's own gate checks see the primary
  // tree's points already spent (irrelevant to any of today's stub
  // trees, whose tier-1 gate is always 0, but correct regardless of
  // what a real tree's own tier-1 ever turns out to need).
  function buildReferenceAbilityBuild(classId, primaryTreeId) {
    const scratch = freshAbilityScratchState();
    // Predator's Way (23 Dec): the first secret-tree PRIMARY this
    // function is actually asked to build (Kar'Mhal's Rite's own
    // --abilityBuild warrior:karmhals_rite run never exercised this
    // path either, same gap). A fresh scratch state's discoveredTrees
    // is always {} (freshAbilityScratchState's own comment), so
    // canLearnNode's isTreeAvailable check would refuse every node in
    // a secret primary tree, silently degrading the whole build to
    // just "1 point in each other visible tree" -- marking the
    // PRIMARY discovered here is a no-op for a visible tree (that
    // branch of isTreeAvailable never reads discoveredTrees at all)
    // and the obviously-correct fix for a secret one: this generator
    // exists specifically to answer "what does a build centered on
    // this tree look like," discovery included.
    scratch.discoveredTrees[primaryTreeId] = true;
    // Plague Doctor (24 Dec): the exact same gap as Predator's Way's
    // own comment above, just on an ADVANCED primary tree instead of a
    // secret one -- isTreeAvailable's own "advanced" branch calls
    // isAdvancedTreeUnlocked (abilitytrees.js), which needs BOTH
    // state.unlockedAdvanced[storyFlag] (never set by anything above)
    // AND enough points already spent in one of tree.unlock.baseTrees/
    // baseTree. Neither half existed before this tree, so every prior
    // --abilityBuild run against an advanced tree (warrior:berserker,
    // warrior:juggernaut, scout:nightblade, scout:hunt_master,
    // bruise:old_magic, bruise:riftwalker) silently degraded to this
    // exact same "0 points in the primary tree" fallback -- confirmed
    // directly against canLearnNode, not assumed; flagged to Tyler in
    // this tree's own commit report, not silently left for the next
    // advanced tree to rediscover. Fixed the same way as the secret-
    // tree half: mark the story flag unlocked (a no-op for a non-
    // advanced primaryTreeId, same "irrelevant branch" shape
    // discoveredTrees already has), then pre-spend real points into
    // the FIRST listed base tree (a deterministic, arbitrary-but-
    // reasonable choice when baseTrees lists more than one) up to
    // exactly basePoints -- not a full climb of that base tree, so the
    // later finite-budget apply (applyReferenceAbilityBuild) still
    // spends the rest on the advanced tree itself, which is the whole
    // point of asking for THIS tree as primary.
    const primaryTree = G("getTreeById")(classId, primaryTreeId);
    if (primaryTree && primaryTree.unlock && primaryTree.unlock.type === "advanced") {
      scratch.unlockedAdvanced[primaryTree.unlock.storyFlag] = true;
      const baseTreeId = primaryTree.unlock.baseTrees ? primaryTree.unlock.baseTrees[0] : primaryTree.unlock.baseTree;
      const basePoints = primaryTree.unlock.basePoints || 0;
      const baseTree = G("getTreeById")(classId, baseTreeId);
      if (baseTree) {
        let progressed = true;
        while (progressed && G("pointsSpentInTree")(scratch, classId, baseTreeId) < basePoints) {
          progressed = false;
          for (const node of baseTree.nodes) {
            if (G("pointsSpentInTree")(scratch, classId, baseTreeId) >= basePoints) break;
            if (G("canLearnNode")(scratch, classId, baseTreeId, node.id).ok) {
              scratch.learnedNodes[node.id] = (scratch.learnedNodes[node.id] || 0) + 1;
              progressed = true;
            }
          }
        }
      }
    }
    const order = greedySpendInTree(scratch, classId, primaryTreeId, null);
    const visible = G("getClassTrees")(classId).filter((t) => t.kind === "visible" && t.id !== primaryTreeId);
    for (const tree of visible) order.push(...greedySpendInTree(scratch, classId, tree.id, 1));
    return order;
  }
  // "balance_gate builds the 15 reference builds from that list" --
  // one per (class, visible tree chosen as primary) pair, across every
  // class CLASS_TREES actually has data for. 5 real classes x 3
  // visible trees each = 15, once the six class tree documents land;
  // today only stub_class has any entry (2 visible trees), so this
  // returns 2, not 15 -- the count is never hardcoded anywhere, so it
  // grows to 15 on its own the moment real content lands, with no
  // change needed here.
  function referenceAbilityBuildSpecs() {
    const specs = [];
    for (const classId of Object.keys(G("CLASS_TREES"))) {
      for (const tree of G("getClassTrees")(classId).filter((t) => t.kind === "visible")) {
        specs.push({ classId, primaryTreeId: tree.id, label: `${classId}:${tree.id}` });
      }
    }
    return specs;
  }
  // Applies one reference build to a real player state: grants the
  // level's own earned ability points (leveling.js's
  // abilityPointsEarnedAtLevel -- makePlayer sets s.level directly
  // without calling gainXp, so abilityPoints stays at its constructor
  // default of 0 until this runs, the same pre-existing sim-harness
  // gap skillPoints has always had), then spends them through the
  // REAL learnNode, in order, stopping the moment a point can't be
  // spent (out of points, or -- defensively, since the order was built
  // to always be legal in sequence -- a gate that somehow doesn't
  // hold). Mutates `s` in place; returns nothing.
  function applyReferenceAbilityBuild(s, classId, order) {
    s.abilityPoints = G("abilityPointsEarnedAtLevel")(s.level);
    // Predator's Way (23 Dec): same discovery gap buildReferenceAbilityBuild's
    // own scratch state just had (see that function's comment) -- here
    // it's worse, since this loop `break`s on the FIRST learnNode that
    // isn't ok, so an undiscovered secret tree's first node would
    // silently cut off every LATER legal spend too, not just its own
    // tree's points. s.discoveredTrees doesn't exist yet on a fresh
    // makePlayer state; create it the same way discoverTree itself
    // would, for every distinct tree this order actually touches --
    // a no-op for a visible tree, same reasoning as above.
    if (!s.discoveredTrees) s.discoveredTrees = {};
    for (const { treeId } of order) s.discoveredTrees[treeId] = true;
    // Berserker (24 Dec): the first advanced tree, and the same
    // upfront-unlock-gap shape as discoveredTrees just above --
    // isAdvancedTreeUnlocked (engine/abilitytrees.js) also requires
    // state.unlockedAdvanced[storyFlag], which nothing in a fresh
    // makePlayer state ever sets (no story content exists to set it
    // for real). Auto-unlock every distinct advanced tree this order
    // touches, the same "a no-op for every tree that isn't one" shape.
    if (!s.unlockedAdvanced) s.unlockedAdvanced = {};
    for (const { treeId } of order) {
      const tree = G("getTreeById")(classId, treeId);
      if (tree && tree.unlock && tree.unlock.type === "advanced") s.unlockedAdvanced[tree.unlock.storyFlag] = true;
    }
    for (const { treeId, nodeId } of order) {
      if (s.abilityPoints <= 0) break;
      const result = G("learnNode")(s, classId, treeId, nodeId);
      if (!result.ok) break;
      // Kabal Discipline's Twin Attunement (24 Dec): same shape as the
      // discoveredTrees gap above, but reactive instead of upfront --
      // learning this ONE node sets state.flags.pendingTwinAttunementChoice,
      // which real play resolves via "choose <element>" (parser.js)
      // before anything reads s.secondaryElement. Nothing in this sim
      // ever sends that command, so a build that includes Twin
      // Attunement left it unset -- Twinned Cast/Hand of the Kabal then
      // crash on ELEMENTS[undefined] the first time either fires.
      // Auto-resolve it here the same way makePlayer already auto-rolls
      // primaryElement, off the same restricted ELEMENTS_FOR_SIM roster.
      if (s.flags.pendingTwinAttunementChoice) {
        const choices = ELEMENTS_FOR_SIM.filter((el) => el !== s.primaryElement);
        s.secondaryElement = choices[Math.floor(simMath.random() * choices.length)];
        s.flags.pendingTwinAttunementChoice = false;
      }
    }
  }
  // Zero-arg closures over s, matching the call site's own convention
  // (runFightSensible calls picked.fn() with no argument, same as the
  // old hand-coded sensibleClassAction's own fn closures did).
  function referenceAbilityFn(s, abilityId) {
    // Warrior class trees (23 Dec), reference-build wiring: a real
    // class-tree node id (findClassTreeNode's own lookup, the same one
    // referenceKnows already uses to decide "known") dispatches through
    // the SAME generic useTreeAbility a real player's own combat menu
    // uses (AT Framework step 5) -- covers every ability shape a tree
    // node can carry (roll-based attacks, taunt, partyBuff,
    // selfTimedField) with no per-ability sim code, same "no sim code
    // change" promise this function's header already makes for every
    // other row. Checked first since a tree-node id lives in a
    // different namespace than ELEMENT_ABILITIES_T below and would
    // otherwise silently fall through to the useElementAbility default
    // at the very bottom.
    // Skirmisher's Feint/Decoy (23 Dec): same collision as
    // referenceKnows above -- only dispatch through the tree path once
    // the node is ACTUALLY learned (rank > 0); an id that exists as a
    // tree node but was reached here via the legacy Knowledge gate
    // falls through below, same as any other not-yet-learned id (Tier 1
    // item 1, 24 Dec: that used to mean the TACTICS dispatch just below
    // -- TACTICS is gone with no fallback, so an unlearned Feint/Decoy/
    // Disarm node id now simply dispatches nowhere, same ability the
    // engine itself would actually run for a character who hasn't
    // learned that tree node).
    const classTreeNode = G("findClassTreeNode")(s.class, abilityId);
    if (classTreeNode && s.learnedNodes && s.learnedNodes[classTreeNode.id] > 0) return () => G("useTreeAbility")(s, abilityId);
    // Summons and traps spec v0.2 (22 Dec), Part 3 step 5: "the
    // reference policy can cast a summon or set a trap from a policy
    // row" -- infrastructure only, since no real ELEMENT_ABILITIES
    // entry carries a .summon/.trap field yet (no
    // Mage Summoner/Scout Trapper/Bruise Necromancer tree is built).
    // Checked first, ahead of the table-specific dispatch below,
    // so whichever table a future summon/trap-granting ability ends up
    // living in, this one check recognizes it -- adding that ability
    // later is just its own row in REFERENCE_POLICY naming a real id
    // (same "no sim code change" promise this file's header already
    // makes for every other row), not a change here.
    //
    // Enemy status system spec v0.2 (22 Dec), step 5: same pattern for
    // "the reference policy can apply a status from a policy row" --
    // .status names the statusId plus any applyEnemyStatus opts
    // (turns/stacks/...); id, infrastructure only, no real ability
    // table entry carries it yet.
    const def = abilityDefForId(abilityId);
    if (def && def.summon) return () => G("createSummon")(s, Object.assign({ ownerRole: "player" }, def.summon));
    if (def && def.trap) return () => G("setTrap")(s, Object.assign({ ownerRole: "player" }, def.trap));
    if (def && def.status) return () => G("applyEnemyStatus")(G("activeEnemySlot")(s.combat), def.status.id, Object.assign({ appliedBy: "player" }, def.status));
    return () => G("useElementAbility")(s, abilityId);
  }
  // Tyler, 26 Dec (Interpose balance follow-up): REFERENCE_POLICY's
  // per-class array deliberately covers all three of a class's visible
  // trees in one list (buildReferenceAbilityBuild gives every build 1
  // incidental point in each OTHER visible tree, on top of its own
  // primary tree's full climb) -- but with every row sharing the same
  // "always" condition, array position alone decided which one fired.
  // A primary tree's own actives could sit behind an off-tree row that
  // happens to need nothing but requiresHostileEnemy, crowding the
  // build's own kit out of play far more than 1 incidental point should.
  // Tyler's own 26 Dec measurement ruled this out as the explanation
  // for the (separately resolved -- a measurement mistake, not a real
  // effect) Interpose discrepancy, but asked for the ordering fixed
  // anyway as "tidier." A build's own primary-tree actives (plus any
  // row that isn't a real tree node at all -- $primaryElement, legacy
  // Knowledge, summon/trap/status rows, none of which belong to any one
  // tree) now always outrank a row from one of its two OTHER trees,
  // with each group's own existing relative order preserved. Opt-in via
  // primaryTreeId: omitted (every existing caller), this is a no-op --
  // rows stay in their original, unpartitioned order.
  function treeIdForAbility(cls, abilityId) {
    for (const tree of G("getClassTrees")(cls)) {
      if (tree.nodes.some((n) => n.id === abilityId)) return tree.id;
    }
    return null;
  }
  // orderMode (task #42, the --orderSensitivity comparison; "no wider
  // AI work now" -- this is the ordering knob alone, nothing smarter):
  //   "primaryFirst" (default once primaryTreeId is given): the fix
  //     above -- primary-tree/non-tree rows, then off-tree rows, each
  //     group's own relative order kept.
  //   "offTreeFirst": the same partition, inverted -- a deliberate
  //     worst case, not a real candidate ordering.
  //   "reversed": REFERENCE_POLICY's raw row order, reversed, ignoring
  //     the primary/off-tree partition entirely.
  //   "basicOnly": sensibleClassAction never returns a row at all, so
  //     runFightSensible's own fallback (a plain attack) is every
  //     round's action -- the floor this build's full kit is compared
  //     against.
  const policyRowsCache = {};
  function policyRowsForMode(cls, primaryTreeId, mode, rows) {
    if (mode === "reversed") return [...rows].reverse();
    const cacheKey = `${cls}:${primaryTreeId}:${mode}`;
    if (policyRowsCache[cacheKey]) return policyRowsCache[cacheKey];
    const inTree = [], offTree = [];
    for (const row of rows) {
      const treeId = row.ability === "$primaryElement" ? null : treeIdForAbility(cls, row.ability);
      (treeId && treeId !== primaryTreeId ? offTree : inTree).push(row);
    }
    const ordered = mode === "offTreeFirst" ? [...offTree, ...inTree] : [...inTree, ...offTree];
    return (policyRowsCache[cacheKey] = ordered);
  }
  function sensibleClassAction(s, cls, primaryTreeId, orderMode) {
    if (orderMode === "basicOnly") return null;
    const baseRows = REFERENCE_POLICY[cls];
    if (!baseRows) return null;
    const rows = primaryTreeId ? policyRowsForMode(cls, primaryTreeId, orderMode || "primaryFirst", baseRows) : baseRows;
    for (const row of rows) {
      const abilityId = row.ability === "$primaryElement" ? s.primaryElement : row.ability;
      if (!abilityId) continue;
      if (row.requiresHostileEnemy && G("getCombatCreature")(s).friendly) return null; // matches the original's own short-circuit of the WHOLE class, not just this row
      if (!referenceKnows(s, abilityId)) continue;
      if ((s.combat.cooldowns[abilityId] || 0) !== 0) continue;
      if (!referenceConditionHolds(s, row.condition)) continue;
      // Refused casts (Tyler, 25 Dec item 2): a KNOWN, off-cooldown tree
      // active can still be unusable right now (Bulwark's Shield Slam
      // with no shield equipped) -- the real dispatch (resolver.js's
      // requiresShield gate) refuses it with a flavor line and returns
      // BEFORE beginTurn, so no real game-time passes; picking the same
      // refused row every call just burns this sim's own round counter
      // forever with zero progress (confirmed: a Breaker reference-build
      // fight ran 47 rounds this way). treeAbilityAvailable is the SAME
      // generic gate the real combat menu already filters rows through
      // (availableActionNames/buildCombatMenu) -- only applied when
      // abilityId actually names a real tree node (findClassTreeNode),
      // so $primaryElement/legacy-Knowledge/summon-trap-status rows
      // (never tree nodes) are untouched.
      const classTreeNode = G("findClassTreeNode")(s.class, abilityId);
      if (classTreeNode && !G("treeAbilityAvailable")(s, abilityId)) continue;
      return { key: abilityId, fn: referenceAbilityFn(s, abilityId) };
    }
    return null;
  }

  // Phase 4 4b (P4-9): a NEW function, parallel to runFight above, never
  // a modification of it -- runFight's own basic-attack-only loop is
  // relied on, byte-for-byte, by boss_sweep.js/plus3_run.js's own
  // reproducibility guarantee (this file's own header comment), so a
  // smarter player belongs in its own function, never grafted onto that
  // one.
  //
  // Per-round decision order (P4-9's own wording): flee when the fight
  // is clearly lost (player below 25% HP with no healing left, or 2+
  // allies fading) > heal below 35% HP with a carried item > rally a
  // fading ally with a carried item > the class's own ability (a simple
  // per-class priority, sensibleClassAction above) > a basic attack.
  function runFightSensible(opts) {
    const { cls, L, spawn, party, forceVariant, spawnMode, maxRounds, afterParty, afterCombatStart, useBuildC, forcePrimaryElement } = opts;
    resetStatusCounters(); // 17 Dec handoff, item 4 -- fresh per fight
    setSpawnMode(spawnMode || "asSpawned");
    // Step 1b (26 Dec handoff): players stop at LEVEL_CAP, but L here can
    // be an anchor's own level (levelFor's new min(hi,28) midpoint can
    // still exceed 25). Build and gear the player and allies at the
    // capped level; the enemy below (startCombat) keeps the real L.
    const playerL = Math.min(G("LEVEL_CAP"), L);
    const s = makePlayer(cls, playerL, forcePrimaryElement);
    // Warrior class trees (23 Dec), reference-build wiring: opts.
    // abilityBuildPrimaryTree names a real visible-tree id on this
    // class (e.g. "breaker") -- applies that tree's own reference
    // ability build (AT Framework step 6's buildReferenceAbilityBuild/
    // applyReferenceAbilityBuild, already proven generic and unused by
    // any real caller until now) before gear/party setup, so
    // sensibleClassAction's own REFERENCE_POLICY rows for this class's
    // real tree actives have something learned to find. Omitted (the
    // default for every class without real tree data, and for every
    // existing caller of this function), s.learnedNodes stays empty,
    // today's exact unchanged behavior.
    if (opts.abilityBuildPrimaryTree) {
      const order = buildReferenceAbilityBuild(cls, opts.abilityBuildPrimaryTree);
      applyReferenceAbilityBuild(s, cls, order);
    }
    // 17 Dec handoff, item 3: useBuildC equips the player AND the full
    // legal party itself (buildC above) -- opts.gearFn/opts.party are
    // meaningless combined with Build C (Build C defines its own gear
    // for everyone) and are ignored when this is set.
    // Step 5: buildVariant (a BUILD_VARIANTS name) supersedes the
    // older boolean useBuildC -- "useBuildC: true" is kept as its
    // exact shorthand ("buildC" variant) for every existing caller,
    // byte-identical behavior.
    const buildVariantName = opts.buildVariant || (useBuildC ? "buildC" : null);
    if (buildVariantName) {
      const buildVariantFn = BUILD_VARIANTS[buildVariantName];
      if (!buildVariantFn) throw new Error(`runFightSensible: unknown buildVariant "${buildVariantName}"`);
      buildVariantFn(s, playerL);
      if (afterParty) afterParty(s);
    } else {
      equipPlayer(s, playerL, opts.gearFn || gearFor, opts.abilityBuildPrimaryTree);
      if (party) {
        buildLegalParty(s, playerL, opts.gearFn || gearFor);
        if (afterParty) afterParty(s);
      }
    }
    const stock = opts.consumables || expectedConsumables(playerL);
    s.inventory = s.inventory.concat(stock.inventory);
    setForceVariant(forceVariant || null);
    // Formation/Ambush spec v0.2 step 6: same "off unless a caller
    // opts in" default as runFight's own identical block above.
    G("setForcedAmbushState")(opts.ambush !== undefined ? opts.ambush : "none");
    G("startCombat")(s, spawn, L);
    G("setForcedAmbushState")("none");
    setForceVariant(null);
    if (!s.combat) return null;
    if (afterCombatStart) afterCombatStart(s);
    const encounterClass = determineEncounterClass(s);
    const encounterWasLight = getLastEncounterWasLight(); // Phase 4 Step 4d §2 -- see the wrap above setSpawnMode, near origRollEncounterGroup
    let rounds = 0;
    const cap = maxRounds || 200;
    let fledAttempted = false, fledSuccessfully = false, healsUsed = 0, ralliesUsed = 0;
    const abilityUses = {};
    while (s.combat && (s.health > 0 || s.playerDowned) && rounds < cap && s.combat.enemies.some((e) => e.alive && e.hp > 0)) {
      if (s.playerDowned) {
        G("resolveDownedRound")(s);
        rounds++;
        continue;
      }
      const hpFrac = Math.max(0, s.health) / s.maxHealth;
      const fadingCount = (s.party || []).filter((a) => a.fading).length;
      const hasHealing = s.inventory.includes(stock.healingItem);
      const hasRally = s.inventory.includes(stock.rallyItem);
      const fightLooksLost = (hpFrac < 0.25 && !hasHealing) || fadingCount >= 2;
      if (fightLooksLost) {
        fledAttempted = true;
        G("attemptFlee")(s);
        if (!s.combat) { fledSuccessfully = true; break; }
        rounds++;
        continue;
      }
      if (hpFrac < 0.35 && hasHealing) {
        G("useItem")(s, stock.healingItem);
        healsUsed++;
        rounds++;
        continue;
      }
      const fadingAlly = (s.party || []).find((a) => a.fading);
      if (fadingAlly && hasRally) {
        G("rallyAlly")(s, fadingAlly.name);
        ralliesUsed++;
        rounds++;
        continue;
      }
      const picked = sensibleClassAction(s, cls, opts.abilityBuildPrimaryTree, opts.policyOrderMode);
      if (picked) {
        abilityUses[picked.key] = (abilityUses[picked.key] || 0) + 1;
        picked.fn();
      } else {
        G("playerAttack")(s);
      }
      rounds++;
    }
    const enemiesAlive = s.combat && s.combat.enemies.some((e) => e.alive && e.hp > 0);
    const won = !fledSuccessfully && (s.health > 0 || s.playerDowned) && !enemiesAlive;
    // A permanent, non-dungeon defeat sets pendingDeathCause right before
    // nulling state.combat (js/engine/combat.js's resolvePlayerDefeatOrDowned/
    // killAlly) -- a dungeon rescue also nulls state.combat but never sets
    // it, and this harness never sets state.activeDungeon at all (no sim
    // fight runs "inside a dungeon"), so every true defeat here takes that
    // non-dungeon branch and this read is unambiguous.
    const diedThisFight = !!(s.flags && s.flags.pendingDeathCause === "combat");
    const allyDeaths = (s.party || []).filter((a) => !a.alive).length;
    const companionDeaths = (s.party || []).filter((a) => !a.alive && a.allyType === "companion").length;
    const mercenaryDeaths = (s.party || []).filter((a) => !a.alive && a.allyType === "mercenary").length;
    const resolveLost = (s.party || []).reduce((sum, a) => sum + (FADING_RESOLVE[a.allyType] || 0) - (a.resolve || 0), 0);
    const allyHpFrac = (s.party && s.party.length) ? s.party.reduce((sum, a) => sum + Math.max(0, a.health) / a.maxHealth, 0) / s.party.length : null;
    return {
      rounds, won, timedOut: rounds >= cap, fledAttempted, fledSuccessfully, diedThisFight,
      deathWithRetreat: fledAttempted && diedThisFight,
      encounterClass, encounterWasLight, allyDeaths, companionDeaths, mercenaryDeaths, resolveLost,
      playerHpFrac: Math.max(0, s.health) / s.maxHealth, allyHpFrac, wasDowned: !!s.playerDowned,
      injuryGroups: injuryGroupsOf(s), allyInjuryGroups: allyInjuryGroupsOf(s),
      healsUsed, ralliesUsed, abilityUses,
      statusCounters: getStatusCounters(), // 17 Dec handoff, item 4
    };
  }

  function spawnEnemyMage(nationId, level, element) {
    const tier = Math.max(1, Math.min(5, Math.ceil(level / 5)));
    const mage = G("generateEnemyMage")(nationId, tier, level);
    mage.element = element; // direct override on the already-built dynamic creature object -- no js/ change needed, same technique as the variant-pin hook above
    return mage;
  }

  return {
    G, BESTIARY, CLASS_IDS, gearFor, gearForTierOffset, gearExpected, gearTier, makePlayer, equipPlayer,
    buildLegalParty, runFight, injuryGroupsOf, allyInjuryGroupsOf, spawnEnemyMage, setForceVariant, setSpawnMode,
    seedRandom, setForcedPresence, expectedConsumables, determineEncounterClass, runFightSensible, setPowerScale, setPowerScaleMap,
    getLastEncounterWasLight,
    sensibleClassAction, referenceKnows, referenceConditionHolds,
    buildC,
    BUILD_VARIANTS,
    getStatusCounters, resetStatusCounters,
    buildReferenceAbilityBuild, referenceAbilityBuildSpecs, applyReferenceAbilityBuild,
  };
}

// Shared by boss_sweep.js and its worker_threads workers (sweep_worker.js)
// -- identical to boss_sweep.js's own former inline runCell, just with
// masterSeed/n taken as explicit parameters instead of closed over that
// file's own module-level SEED/N constants, so a worker thread (which
// gets its own masterSeed/n via workerData, not those globals) can call
// it unchanged. Behavior is byte-identical given the same masterSeed/n:
// cellSeed(masterSeed, key) is a pure function of its two arguments, not
// of call order, so splitting cells across workers changes nothing about
// any individual cell's own seed or outcome.
function runCell(sb, cls, L, cellSpec, key, masterSeed, n) {
  const seed = cellSeed(masterSeed, key);
  sb.seedRandom(seed);
  let wins = 0, allyDeaths = 0, cnt = 0, roundsSum = 0, playerHpSum = 0, allyHpSum = 0, allyHpCells = 0;
  // Phase 4 4a §5: companion/mercenary deaths split out, Resolve lost,
  // and ally injuries tallied the same way injuryTotals already tallies
  // the player's own. Bugfix (12 Dec, Tyler): companion/mercenary
  // deaths are ALSO split by outcome -- a loss outside a dungeon is
  // game over, so those deaths never count toward the ally-death
  // problem 4a is targeting (a full party kill isn't "an ally died
  // mid-fight," it's the run ending). r.won covers a successful flee
  // too (this harness's own basic-attack loop never calls attemptFlee,
  // so "wonOrFled" only ever observes wins here -- the field is named
  // for what it MEANS, not what this specific harness can produce).
  let companionDeaths = 0, mercenaryDeaths = 0, resolveLost = 0;
  let cntWonOrFled = 0, companionDeathsWonOrFled = 0, mercenaryDeathsWonOrFled = 0;
  let cntLost = 0, companionDeathsLost = 0, mercenaryDeathsLost = 0;
  const injuryTotals = {};
  const allyInjuryTotals = {};
  for (let i = 0; i < n; i++) {
    let spawnArg = cellSpec.spawn;
    if (cellSpec.enemyMageElement) {
      spawnArg = sb.spawnEnemyMage("norrvael", L, cellSpec.enemyMageElement);
    }
    const r = sb.runFight({
      cls, L, spawn: spawnArg, party: cellSpec.party, spawnMode: cellSpec.spawnMode || "asSpawned",
      forceVariant: cellSpec.forceVariant || null,
      gearFn: cellSpec.gearMode === "expected" ? (lvl, primary) => sb.gearExpected(lvl, primary) : undefined,
      // Formation/Ambush spec v0.2 step 6: undefined here falls through
      // to runFight's own "none" default (every pre-existing sweep is
      // unaffected unless a caller explicitly opts in via cellSpec.ambush
      // -- boss_sweep.js's own --ambush on, for the step 6 before/after).
      ambush: cellSpec.ambush,
    });
    if (!r) continue;
    cnt++;
    companionDeaths += r.companionDeaths || 0;
    mercenaryDeaths += r.mercenaryDeaths || 0;
    resolveLost += r.resolveLost || 0;
    if (r.won) {
      cntWonOrFled++;
      companionDeathsWonOrFled += r.companionDeaths || 0;
      mercenaryDeathsWonOrFled += r.mercenaryDeaths || 0;
    } else {
      cntLost++;
      companionDeathsLost += r.companionDeaths || 0;
      mercenaryDeathsLost += r.mercenaryDeaths || 0;
    }
    for (const [g, c] of Object.entries(r.allyInjuryGroups || {})) allyInjuryTotals[g] = (allyInjuryTotals[g] || 0) + c;
    wins += r.won ? 1 : 0;
    allyDeaths += r.allyDeaths;
    roundsSum += r.rounds;
    playerHpSum += r.playerHpFrac;
    if (r.allyHpFrac != null) { allyHpSum += r.allyHpFrac; allyHpCells++; }
    for (const [g, c] of Object.entries(r.injuryGroups)) injuryTotals[g] = (injuryTotals[g] || 0) + c;
  }
  return {
    n: cnt, winRate: cnt ? wins / cnt : null, allyDeathsPerFight: cnt ? allyDeaths / cnt : null, injuryTotals,
    // Phase 4 4a §5 fields.
    companionDeathsPerFight: cnt ? companionDeaths / cnt : null,
    mercenaryDeathsPerFight: cnt ? mercenaryDeaths / cnt : null,
    resolveLostPerFight: cnt ? resolveLost / cnt : null,
    allyInjuryTotals,
    // Bugfix (12 Dec): same two per-fight rates, split by outcome.
    companionDeathsPerFightWonOrFled: cntWonOrFled ? companionDeathsWonOrFled / cntWonOrFled : null,
    mercenaryDeathsPerFightWonOrFled: cntWonOrFled ? mercenaryDeathsWonOrFled / cntWonOrFled : null,
    companionDeathsPerFightLost: cntLost ? companionDeathsLost / cntLost : null,
    mercenaryDeathsPerFightLost: cntLost ? mercenaryDeathsLost / cntLost : null,
    nWonOrFled: cntWonOrFled, nLost: cntLost,
    meanRounds: cnt ? roundsSum / cnt : null,
    meanPlayerHpPct: cnt ? (playerHpSum / cnt) * 100 : null,
    meanAllyHpPct: allyHpCells ? (allyHpSum / allyHpCells) * 100 : null,
    seed,
  };
}

module.exports = { buildSandbox, ROOT, mulberry32, cellSeed, pickSeed, runCell, levelFor };
