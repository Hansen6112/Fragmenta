// Layer 1 (forced-roll unit parity): resolveEnemyRetaliation (the kept,
// unchanged oracle) vs resolveEnemyAttackOnPlayer (the new pipeline) must
// produce IDENTICAL {lines, damage} and resulting state, under forced
// Math.random and stubbed hasEffect/hasSetTier, across every named branch.
//
// Step 1h-i: resolveEnemyRetaliation is one of the 15 functions step 1h
// deletes. FREEZE_LEGACY_ORACLES=1 runs this file in "freeze" mode
// instead of its normal verify mode -- it still calls the live oracle
// (so this only works BEFORE 1h-ii deletes it) but writes each
// scenario's oldRun (what checkParity would have compared against) to
// tools/tests/fixtures/phase1_step1b_pipeline_parity.json instead of
// comparing it. After that fixture exists, normal runs read oldRun from
// it instead of calling resolveEnemyRetaliation, so the suite keeps
// working once the function is gone.
const { chromium } = require('playwright');
const { seedPageRandom } = require('./seed_rng');
const fs = require('fs');
const path = require('path');
const FREEZE = process.env.FREEZE_LEGACY_ORACLES === '1';
const FIXTURE_PATH = path.join(__dirname, 'fixtures', 'phase1_step1b_pipeline_parity.json');
const frozenIn = FREEZE ? {} : JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8'));
(async () => {
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const seed = await seedPageRandom(page);
  console.log(`seed: ${seed}`);
  await page.goto('http://localhost:8949/index.html');
  await page.waitForSelector('#input');
  // 26 Dec level-range load (Tyler-approved) gave stoneback_beetle a real
  // levelRange ([1,30]); this frozen fixture pre-dates that and hardcodes
  // its old, silently-clamped-to-L5 output. Strip the levelRange back off
  // in this page only so this fight keeps resolving the way the frozen
  // snapshot expects -- the snapshot itself also captures the levelRange
  // field, so just changing the requested level isn't enough.
  await page.evaluate(() => { delete BESTIARY.stoneback_beetle.levelRange; });

  const out = await page.evaluate(({ FREEZE, frozenIn }) => {
    // Phase 2 close-out (2 Dec, Tyler's own instruction): R1/R2/R3 ship
    // as true in pipeline.js now. This file's entire premise is
    // "the new pipeline function (resolveEnemyAttackOnPlayer) produces
    // IDENTICAL output to the frozen legacy oracle (resolveEnemyRetaliation,
    // captured before R1/R2/R3 existed at all) under forced Math.random" --
    // a Phase 1 refactor-correctness check, not a statement about what
    // ships live. Forced off here so this comparison keeps testing
    // exactly what it was built to test; real R1/R2/R3 behavior is
    // covered by its own measurement (tools/baselines/
    // post_phase2_baseline_feb1d0a.json), not this file.
    COMBAT_UNIFY.R1 = false; COMBAT_UNIFY.R2 = false; COMBAT_UNIFY.R3 = false;
    // This file's whole premise is a byte-exact comparison against a
    // frozen legacy-oracle snapshot (tools/tests/fixtures/*.json, never
    // regenerated after step 1h-ii deleted the oracle functions). Any
    // enemy this file spawns must stay alone, forever, regardless of
    // what spawnGroup/faction/group content the anchor creature picks
    // up later -- the fixture can't be rebuilt to account for escorts,
    // and a stray draw changes the enemy roster the oracle never saw
    // (confirmed directly: giving stoneback_beetle a real escort group
    // broke every case in this file on a real roster change, not just
    // a field-shape diff). Overriding it here, in this test's own page
    // scope, never touches js/data/creaturetags.js or any committed
    // file -- same "wrap the real function" convention sim_common.js
    // already uses for harness-only needs, just applied in the browser
    // instead of the vm sandbox.
    // FIRST ATTEMPT (wrong, left here as a note): slicing the real
    // function's own return value down to one member still calls the
    // real function first, which still rolls the escort draw's random
    // numbers (fillFraction, each pickNatural pick) even though their
    // RESULT gets discarded here -- that shifts every Math.random()
    // call AFTER this point for the rest of the fight, which broke
    // this file's own randCallCount check even once snapMatch (state
    // shape) was fixed. The actual fix has to never call the real
    // rollEncounterGroup at all: reimplementing just its anchor-only
    // return (its own lines up to the "if (!fullPool.length) return
    // members" early-out) consumes zero random calls, exactly matching
    // what the frozen oracle's own capture consumed back when
    // stoneback_beetle had no group to draw from in the first place.
    rollEncounterGroup = function (anchorId) {
      const template = BESTIARY[anchorId];
      const anchorDangerClass = (template && template.dangerClass) || DEFAULT_DANGER_CLASS;
      return [{ id: anchorId, dangerClass: anchorDangerClass }];
    };
    const ledger = [];
    const frozenOut = {};
    function record(code, description, fn) {
      let passed = false, errors = 0, detail = null;
      try {
        const ok = fn();
        passed = ok && typeof ok === 'object' && 'pass' in ok ? !!ok.pass : !!ok;
        detail = ok;
      } catch (e) {
        errors++;
        detail = { error: e.message, stack: (e.stack || '').split('\n').slice(0, 5).join(' / ') };
      }
      ledger.push({ code, description, pass: passed && errors === 0, errors, detail });
    }

    function makeWarrior() {
      const s = new GameState();
      s.playerName = 'T'; s.race = 'human'; s.class = 'warrior';
      s.origin = Object.keys(ORIGINS)[0]; s.level = 25;
      s.recomputeStats(false);
      return s;
    }

    // Step 1h-iii flattened the 130 PLAYER_FIELDS entries out of
    // state.combat's own top level into state.combat.player, and step
    // 1h-iv did the same for the 24 PER_ENEMY_FIELDS entries (deleting
    // wireActiveEnemyProxy, so combat.<field> no longer mirrors
    // combat.enemies[combat.activeIndex][field]) -- this fixture was
    // frozen in step 1h-i, before either of those existed, so its own
    // snap strings still have both sets of fields flat. Reconstructing
    // that same flat shape here (merging .player back up and copying the
    // active enemy's own PER_ENEMY_FIELDS values back onto the top
    // level, dropping .player) keeps this snapshot DATA-equivalent to the
    // frozen one; stableStringify (used wherever a snap is actually
    // compared, not here) is what makes the two comparable despite the
    // now-different property insertion order neither side can undo.
    function snapshot(s) {
      let combat = s.combat;
      if (combat) {
        combat = Object.assign({}, combat);
        if (combat.player) {
          Object.assign(combat, combat.player);
          delete combat.player;
        }
        if (Array.isArray(combat.enemies) && combat.enemies[combat.activeIndex]) {
          const slot = combat.enemies[combat.activeIndex];
          PER_ENEMY_FIELDS.forEach((f) => { combat[f] = slot[f]; });
        }
        // Formation spec v0.1 step 1: `position` is new (engine/
        // formation.js), not part of this frozen-era fixture -- stripped
        // from every shape it can appear in (flattened onto combat by
        // the player-field merge above, and each enemy's own slot) so
        // this snapshot stays DATA-equivalent to the frozen one, same
        // reasoning as the player/enemy-field reconciliation just above.
        delete combat.position;
        // Formation/Ambush spec v0.2 step 6: ambushState/partySurpriseRoundPending
        // are new (engine/combat.js startCombat), same reasoning as the
        // position strip just above.
        delete combat.ambushState;
        delete combat.partySurpriseRoundPending;
        // Summons and traps spec v0.2 (22 Dec), Part 3 step 2: enemyDiedThisFight
        // is new (engine/combat.js's resolveKill), same reasoning as the
        // ambushState/partySurpriseRoundPending strip just above.
        delete combat.enemyDiedThisFight;
        // Part 3 step 3: corpses is new (engine/combat.js's resolveKill),
        // same reasoning as enemyDiedThisFight just above.
        delete combat.corpses;
        // Enemy status system spec v0.2 step 1: statuses is new
        // (PER_ENEMY_FIELDS), same reasoning as position/corpses above --
        // always {} until step 2/3 populate it, so stripping it keeps
        // this snapshot DATA-equivalent to the frozen one.
        delete combat.statuses;
        // Ability Tree Framework step 5 (23 Dec): abilityMenuPage is
        // new (engine/combat.js's startCombat) -- always 0 until the
        // `abilities`/`next` combat commands touch it, same reasoning
        // as position/corpses/statuses above.
        delete combat.abilityMenuPage;
        if (Array.isArray(combat.enemies)) {
          combat.enemies = combat.enemies.map((e) => { const c = Object.assign({}, e); delete c.position; delete c.statuses; return c; });
        }
      }
      return JSON.stringify({
        health: s.health, maxHealth: s.maxHealth, playerDowned: s.playerDowned,
        injuries: s.injuries, combat: combat,
      });
    }
    function stableStringify(x) {
      if (x === null || typeof x !== 'object') return JSON.stringify(x);
      if (Array.isArray(x)) return '[' + x.map(stableStringify).join(',') + ']';
      const keys = Object.keys(x).sort();
      return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(x[k])).join(',') + '}';
    }
    // creatureObj is the BESTIARY template, copied in whole onto every
    // enemy slot (once flattened onto combat's own top level by
    // snapshot() above, and again inside each entry of combat.enemies) --
    // it ALSO carries genuine per-fight dynamic state mutated during an
    // attack (bankedAttackAccBonus, duelistMeasurePendingTarget, ...),
    // which this comparison does need, so it can't simply be collapsed
    // to an identity. Only the purely-static BESTIARY content fields the
    // Damage Types content load adds (never read anywhere but as a
    // read-only input to resolveDamageType/dmgTagMultiplier/
    // isStatusImmune, never mutated by either function under test) are
    // stripped -- the frozen (pre-1h-ii) half of this comparison can
    // never pick these up on Stoneback Beetle (this fixture's subject
    // creature) since no live oracle is left to regenerate it from.
    // Not just the `creatureObj` key: the exact same object is ALSO
    // reachable as exposedTarget.by (Marked Target's own "who exposed
    // this target" reference) -- shape-tested (bestiaryKey present, the
    // one field every creatureObj and only a creatureObj has) rather than
    // keyed by property name, so every reachable copy gets the same
    // treatment regardless of which field holds the reference.
    // 'modifierState' added (Phase 2 Amendment 1, 18 Nov): the container
    // itself is new infrastructure the frozen oracle has no way to
    // produce, so it's still omitted here same as the three content-load
    // fields above -- but as of the 18 Nov follow-up, mapMovedFieldsBack
    // (below) copies its one relevant sub-value, creature.modifierState
    // ['enemy:calculatedAim'].used, onto creature.calculatedAimUsed
    // BEFORE this function runs, so calculatedAimUsed itself is no longer
    // in this list: it's now actually compared, not skipped.
    // 'delivery' added (Enemies audit, 18 Dec): same reasoning as spawnGroup/
    // faction/group just above -- static BESTIARY content the frozen oracle
    // predates and resolveEnemyAttackOnPlayer/OnAlly never mutate.
    const CONTENT_ONLY_CREATURE_FIELDS = ['attackType', 'dmgTags', 'statusImmune', 'modifierState', 'spawnGroup', 'faction', 'group', 'delivery'];
    // Damage Types Step 4, A7: playerLastHitType is a damage-type STRING
    // (physical/an ELEMENTS key pre-switch, a real DAMAGE_TYPES member
    // once DAMAGE_TYPES_V2 is permanently on in the committed source --
    // Part C) -- a Bleed tick alone now legitimately records "slashing"
    // instead of "physical", a Fire spell "fire" either way, and so on.
    // Pipeline-migration parity (this whole file's own subject) was
    // never about which exact string gets banked, only that the new
    // pipeline path banks THE SAME one the kept oracle does -- a claim
    // this field can't test at all once the switch is permanently on,
    // since the frozen half of the comparison predates the switch
    // existing and can never pick up its own resolved value. Nulled out
    // on both sides rather than compared, same treatment as creatureObj
    // above and for the same reason.
    // Phase 2 Amendment 1 (18 Nov): combat.player.modifierState is new
    // infrastructure the frozen pre-Phase-2 oracle has no way to produce,
    // so the container itself stays omitted here. guardianSpiritUsed/
    // guidedFootstepsUsed/timelessGuardCooldown/evasiveGuardBonus/
    // riverWardenMagicBonus moved OFF combat.player onto their own
    // registry entries' state -- the 18 Nov follow-up to Amendment 1
    // found that omitting them here (the first pass's fix) stops
    // actually checking them at all, and that list only grows with every
    // later step, so mapMovedFieldsBack (below) copies each one's live
    // modifierState value back onto its pre-Amendment-1 flat name before
    // this function runs, and they're no longer in this list: the frozen
    // fixture's own value at that flat name is genuinely compared again.
    // Enemy status system spec v0.2 step 2: burn/bleed/enemyStunCharges
    // moved into the statuses bag (chill too, already handled above) --
    // this frozen-era fixture still has their old flat values on the OLD
    // side, the live run no longer produces them on the NEW side, so
    // they get the exact same "only one side can ever have it" omit
    // treatment chill already has, for the same reason.
    // enemyAtkPenalty/enemyDefPenalty: step 3 (LIVE) moved Disarm/Corrode/
    // Hamstring's own writes to these off the raw field entirely, into
    // the status bag -- the OLD frozen value (from Disarm/Hamstring's
    // own +1/+3 writes) and the NEW value (0, untouched) now genuinely
    // differ on exactly the scenarios these fixtures exercise. None of
    // these six files' own scenarios exercise Unsettling/synergy.js/
    // allyDefensiveAction (this field's only other, still-permanent
    // writers), so omitting it here is safe.
    // activeElement/lastElementSwitchRound: Player Abilities Engine Build
    // List item 4 (23 Dec) added these two brand-new fields -- the frozen
    // OLD side never has either key at all, so they get the same "only
    // one side can ever have it" omit treatment as every field above.
    // concealed: Tier 2 item 2 (23 Dec) added this brand-new field the
    // same way -- the frozen OLD side never has it either.
    // tauntTurnsLeft: Tier 2 item 4 (23 Dec) added combat.player's own
    // copy of this field name -- the ally side already had its own
    // tauntTurnsLeft (unaffected, unchanged), so omitting the key name
    // here also skips comparing THAT one recursively; acceptable since
    // nothing in this item touches ally.tauntTurnsLeft's own behavior.
    // Class Tree Framework (23 Dec - 24 Dec): every class/advanced tree
    // landed since this fixture was frozen added its own per-fight
    // combat.player tracking fields (PLAYER_FIELDS grew from 130 to
    // 175 entries) -- none of them existed when the frozen oracle was
    // captured, so each is a key only the NEW side of this comparison
    // can ever have, same "only one side can ever have it" treatment
    // concealed/tauntTurnsLeft/activeElement already got above. Full
    // list below; this doesn't assert anything about correctness of
    // these fields' own values (the per-tree ledger tests do that) --
    // it only keeps THIS comparison, whose whole point is the pre-tree
    // pipeline's behavior, from failing on their mere presence.
    const PHASE2_AMENDMENT1_OMIT_KEYS = ['chill', 'modifierState', 'burn', 'bleed', 'enemyStunCharges', 'disarmed', 'corroded', 'hamstringApplied', 'enemyAtkPenalty', 'enemyDefPenalty', 'activeElement', 'lastElementSwitchRound', 'concealed', 'tauntTurnsLeft', 'pendingPartingShotCritPct', 'unboundStepPendingExtraAction', 'rendTheVeilTurns', 'pendingPurgeBonusPct', 'pendingUtilityElementChoice', 'singleTauntCreature', 'singleTauntTurnsLeft', 'punishingBlockStacks', 'interposeUsedThisRound', 'lastWallUsesThisCombat', 'pressingAdvanceStacks', 'unendingOnslaughtTurnsLeft', 'pendingNextAttackBuff', 'nextAttackBonus', 'karMhalChosenTurnsLeft', 'oathOfConvictionSworn', 'bloodiedResolveUsedThisRound', 'tookDamageThisRound', 'patientDrawStacks', 'weakPointCritPreroll', 'pendingCritChanceMultiplier', 'countercutUsedThisRound', 'firstEnemyAttackResolved', 'untouchableTurnsLeft', 'deepfireVolatilityStacks', 'packedPowderFraction', 'pendingGethakUnboundBonusPct', 'wildcastingStrain', 'wildcastingStrainLastRound', 'mustSkipNextAction', 'unboundTurnsLeft', 'pendingOverflowMagicPctBonus', 'pendingSlipAccDebuffPts', 'goneInTheMistTurnsLeft', 'rage', 'frenzyTurnsLeft', 'frenzyAutoAttackInFlight', 'pendingBerserkerRageBonusPct', 'pendingBerserkerGambleHits', 'perHitCritChanceBonusInFlight', 'bracedForImpactTurns', 'ironMountainUsedThisFight', 'ironMountainTurns', 'titansStrideTurns', 'titansStrideHealthBonusApplied', 'openingActUsedThisFight', 'pendingOpeningActBonusPct', 'pendingTwiceTheKnifeFollowup', 'masterOfShadowsTurnsLeft', 'wasConcealedThisAttack', 'huntersMarkTargetIndex', 'pendingCoordinatedStrikeBonusDmg', 'packInstinctBonusPct', 'apexPredatorUsedThisFight', 'runThemDownTurns', 'counterspellArmed', 'alliesHitCountThisRound', 'patientAimPrimed', 'feintingEdgeUsed', 'perfectMemoryMagicBonus', 'perfectMemoryKnowledgeBonus'];
    // Maps a Phase 2 Amendment 1 registry entry's live modifierState
    // value back onto the flat field name it replaced, so normalizeSnap
    // actually compares it against the frozen oracle's own value at that
    // name instead of the two sides silently agreeing to skip it (the 18
    // Nov follow-up to Amendment 1's own first-pass fix, which only
    // omitted them). Runs on both the frozen (old) and live (new) parsed
    // snapshot: the frozen side never has a `modifierState` key at any
    // level, so every lookup below is a no-op there and its own flat
    // field is left exactly as it was frozen; only the live side has
    // anything to map.
    const MODIFIER_STATE_FIELD_MAP = [
      ['effect:guardian_spirit', 'used', 'guardianSpiritUsed'],
      ['effect:guided_footsteps', 'used', 'guidedFootstepsUsed'],
      ['effect:timeless_guard', 'cooldown', 'timelessGuardCooldown'],
      ['effect:evasive_guard', 'stacks', 'evasiveGuardBonus'],
      ['set:River Warden:6', 'stacks', 'riverWardenMagicBonus'],
      ['set:Siege Corps:6', 'charge', 'siegeCorpsAtkCharge'],
      // Phase 3 3c (11 Dec): Black-Ice Reserve's pending/ticks moved off
      // creatureObj's own flat fields onto this registry entry's own
      // holderState -- same "map it back before the whole modifierState
      // container gets stripped" treatment as the six fields above.
      ['effect:dra_e09_black_ice_reserve', 'pending', 'blackIceReservePending'],
      ['effect:dra_e09_black_ice_reserve', 'ticks', 'blackIceReserveTurnsLeft'],
      ["set:First Sword's Regalia:6", 'pending', 'flowingDisciplinePending'],
      ["set:First Sword's Regalia:6", 'ticks', 'flowingDisciplineTurnsLeft'],
    ];
    function mapMovedFieldsBack(x) {
      if (Array.isArray(x)) return x.map(mapMovedFieldsBack);
      if (x === null || typeof x !== 'object') return x;
      if (x.modifierState && typeof x.modifierState === 'object') {
        for (const [key, field, oldName] of MODIFIER_STATE_FIELD_MAP) {
          if (x.modifierState[key] && field in x.modifierState[key] && !(oldName in x)) {
            x[oldName] = x.modifierState[key][field];
          }
        }
        // Calculated Aim / Concealed Edge share one state slot on the
        // ENEMY creature (sharedStateKey: "enemy:calculatedAim"), not on
        // combat.player -- this is the only one of the six relocated
        // fields that lives on a creatureObj instead.
        if (x.modifierState['enemy:calculatedAim'] && 'used' in x.modifierState['enemy:calculatedAim'] && !('calculatedAimUsed' in x)) {
          x.calculatedAimUsed = x.modifierState['enemy:calculatedAim'].used;
        }
      }
      for (const k of Object.keys(x)) x[k] = mapMovedFieldsBack(x[k]);
      return x;
    }
    function stripCreatureObj(x) {
      if (Array.isArray(x)) return x.map(stripCreatureObj);
      if (x === null || typeof x !== 'object') return x;
      if ('bestiaryKey' in x) {
        const inner = {};
        for (const k of Object.keys(x)) {
          if (!CONTENT_ONLY_CREATURE_FIELDS.includes(k)) inner[k] = x[k];
        }
        return inner;
      }
      const out = {};
      for (const k of Object.keys(x)) {
        if (PHASE2_AMENDMENT1_OMIT_KEYS.includes(k)) continue; // omitted, not nulled -- same treatment chill always got: a key only one side of the frozen-fixture comparison can ever have
        out[k] = k === 'playerLastHitType' ? null : stripCreatureObj(x[k]);
      }
      return out;
    }
    function normalizeSnap(snapStr) {
      return stableStringify(stripCreatureObj(mapMovedFieldsBack(JSON.parse(snapStr))));
    }

    // scenario: { effects: [ids], sets: ["Name:tier"], mutate(s, creature, slot),
    //   args: (creature) => [atkSpread, extraDef, abilityCtx, basicFirstBonus], seq: [randoms] }
    function runOne(fn, scenario) {
      const origRandom = Math.random;
      const origHasEffect = window.hasEffect;
      const origHasSetTier = window.hasSetTier;
      const effects = new Set(scenario.effects || []);
      const sets = new Set(scenario.sets || []);
      window.hasEffect = (obj, id) => effects.has(id);
      window.hasSetTier = (obj, setName, tier) => sets.has(`${setName}:${tier}`);
      let i = 0, randomCount = 0;
      const seq = scenario.seq && scenario.seq.length ? scenario.seq : [0.5];
      Math.random = () => { randomCount++; return seq[i++ % seq.length]; };
      try {
        const s = makeWarrior();
        setForcedAmbushState('none'); // Formation/Ambush spec v0.2 step 6 -- this fixture is about the attack-resolution pipeline, not ambush; a LOW-forced seq (0.02) would otherwise satisfy the 5% enemy-ambush roll and run an extra, unintended surprise round
        startCombat(s, 'stoneback_beetle', 25);
        const slot = s.combat.enemies[0];
        const creature = slot.creatureObj;
        if (scenario.mutate) scenario.mutate(s, creature, slot);
        const args = scenario.args ? scenario.args(creature) : [2, 0, null, null];
        const result = fn(s, creature, ...args);
        return { result, randomCount, snap: snapshot(s) };
      } finally {
        Math.random = origRandom;
        setForcedAmbushState(null);
        window.hasEffect = origHasEffect;
        window.hasSetTier = origHasSetTier;
      }
    }

    // "Effect changed something" control (prompted by the Spell Ward bug:
    // that scenario stubbed field names spellWardMultiplier never reads,
    // so the gear-on and gear-off runs were IDENTICAL -- both did nothing
    // -- and old-vs-new parity passed for the wrong reason). For every
    // scenario naming a gear effect/set, also run it with effects/sets
    // stripped to [] and assert the outcome actually differs from the
    // gear-on run. scenario.expectEffectMatters: false opts out, for the
    // handful of scenarios whose whole POINT is that the gear is present
    // but something else (already consumed, wrong pending state) keeps it
    // from mattering -- those assert the opposite on purpose.
    function effectControlCheck(scenario) {
      const hasToggle = (scenario.effects && scenario.effects.length) || (scenario.sets && scenario.sets.length);
      if (!hasToggle) return { applicable: false, mattered: null };
      if (scenario.expectEffectMatters === false) return { applicable: true, expectMatters: false, mattered: null, skippedCheck: true };
      const bare = Object.assign({}, scenario, { effects: [], sets: [] });
      const withoutEffect = runOne(resolveEnemyAttackOnPlayer, bare);
      const withEffect = runOne(resolveEnemyAttackOnPlayer, scenario);
      const mattered = JSON.stringify(withEffect.result) !== JSON.stringify(withoutEffect.result) || withEffect.snap !== withoutEffect.snap;
      return { applicable: true, expectMatters: true, mattered, withoutEffect: withoutEffect.result, withEffect: withEffect.result };
    }

    function checkParity(code, description, scenario) {
      record(code, description, () => {
        const oldRun = FREEZE ? runOne(resolveEnemyRetaliation, scenario) : frozenIn[code];
        if (FREEZE) frozenOut[code] = { result: oldRun.result, randomCount: oldRun.randomCount, snap: oldRun.snap };
        const newRun = runOne(resolveEnemyAttackOnPlayer, scenario);
        const resultMatch = JSON.stringify(oldRun.result) === JSON.stringify(newRun.result);
        const snapMatch = normalizeSnap(oldRun.snap) === normalizeSnap(newRun.snap);
        const countMatch = oldRun.randomCount === newRun.randomCount;
        const control = effectControlCheck(scenario);
        // For expectEffectMatters:false scenarios we deliberately skip
        // re-running to prove "didn't matter" (several of them depend on
        // combat state set up by `mutate`, like a pending-target string,
        // that the bare/with-effect pair would both still carry -- the
        // assertion that it doesn't matter is already encoded in the
        // scenario's own description and in what it sets up, not in a
        // second automated run here).
        const controlOk = !control.applicable || control.skippedCheck || control.mattered === control.expectMatters;
        return {
          pass: resultMatch && snapMatch && countMatch && controlOk,
          resultMatch, snapMatch, countMatch, controlOk,
          oldResult: oldRun.result, newResult: newRun.result,
          oldCount: oldRun.randomCount, newCount: newRun.randomCount,
          snapDiffHint: snapMatch ? null : { old: oldRun.snap.length, new: newRun.snap.length },
          effectControl: control.applicable ? { expectMatters: control.expectMatters, mattered: control.mattered, skippedCheck: !!control.skippedCheck } : 'n/a (no effects/sets toggle on this scenario)',
        };
      });
    }

    const LOW = Array(40).fill(0.02);
    const HIGH = Array(40).fill(0.98);
    const MID = Array(40).fill(0.5);

    checkParity('P1-MISS-01', 'Flat miss from the top (hit chance always clamped <=0.90, forced random 0.98 always fails the connects roll)', {
      seq: HIGH,
    });

    // P1-STUN-01 used to live here, asserting resolveEnemyAttackOnPlayer
    // (direct call) skips a stunned enemy's attack, matching the oracle.
    // Removed, listed change D1 (Tyler, 9 Nov): the stun check moved OUT
    // of this orchestrator entirely, up to resolveEnemyAction (combat.js),
    // so a stunned enemy is stopped before resolveEnemyAttackOnPlayer is
    // ever called in production — this layer now deliberately has NO
    // stun check and can't match the oracle's own (unchanged) one on a
    // stunned-slot scenario, by design. See tools/tests/
    // d1_stun_fix_ledger.js for the new, correctly-layered coverage.

    checkParity('P1-HIT-01', 'A plain connecting physical hit, no gear effects active, full damage-calc path', {
      seq: LOW,
    });

    checkParity('P1-HIT-02', 'A plain connecting physical hit with mid-range random rolls (exercises randInt spread, not just the floor)', {
      seq: MID,
    });

    checkParity('P1-REINFORCED-01', 'Reinforced: attack count incremented unconditionally even on a miss, stacks granted every 3rd attack', {
      effects: ['reinforced'],
      mutate: (s) => { activeEnemySlot(s.combat).reinforcedAttackCount = 2; }, // this attempt is the 3rd
      seq: HIGH, // force a miss, to also prove Reinforced counts misses
    });
    checkParity('P1-REINFORCED-OFF-01', 'Reinforced equipped but this attempt isn’t the 3rd (count 0->1): the counter still ticks, but no stack is granted -- the "equipped, not yet triggered" off-case, distinct from not wearing it at all', {
      effects: ['reinforced'],
      mutate: (s) => { activeEnemySlot(s.combat).reinforcedAttackCount = 0; },
      seq: HIGH,
    });

    checkParity('P1-ACCBONUS-01', 'Marked Target + Duelist’s Measure + Calculated Aim + banked prep + measured aim all stack into one accuracy roll, all consumed on the attempt', {
      effects: ['sang_cu_ie007_duelists_measure', 'sang_iag_ie003_measured_aim'],
      mutate: (s, creature) => {
        s.combat.player.exposedTarget = { by: { name: 'someone else' } };
        creature.duelistMeasurePendingTarget = 'player';
        creature.bankedAttackAccBonusTurnsLeft = 2;
        creature.bankedAttackAccBonus = 5;
        creature.bankedAttackDmgMultBonus = 1.2;
      },
      seq: LOW,
    });

    checkParity('P1-GUARDIANSPIRIT-01', 'Guardian Spirit: first attack guaranteed miss, flag consumed', {
      effects: ['guardian_spirit'],
      seq: LOW,
    });
    checkParity('P1-GUIDEDFOOT-01', 'Guided Footsteps: 75% first-attack miss, forced to trigger', {
      effects: ['guided_footsteps'],
      seq: LOW,
    });
    checkParity('P1-NEVERWHERE-01', 'Never Where Expected: flat 15% miss every attack, forced to trigger', {
      effects: ['never_where_expected'],
      seq: LOW,
    });
    checkParity('P1-BLESSFREE-01', 'Blessing of Freedom (Endless Horizon 2pc): flat 15% evasion, forced to trigger', {
      sets: ['Regalia of the Endless Horizon:2'],
      seq: LOW,
    });
    checkParity('P1-AVATARFREE-01', 'Avatar of Freedom: 50% evasion while its window is open, forced to trigger', {
      mutate: (s) => { s.combat.player.avatarOfFreedomTurns = 3; },
      seq: LOW,
    });
    checkParity('P1-EVACHARGE-01', 'Evasive Release charge: consumed either way, forced to roll success, grants Evasive Guard stack', {
      effects: ['evasive_guard'],
      mutate: (s) => { s.combat.player.evasionCharges = 1; },
      seq: LOW,
    });
    checkParity('P1-EVACHARGE-OFF-01', 'Evasive Release charge present but its OWN 50% roll fails: the charge is still consumed (decremented to 0) and the hit proceeds normally -- the "available but didn’t trigger" off-case, distinct from having no charge at all', {
      // No effects/sets here on purpose: evasionCharges is pure combat
      // state, not gear-gated, and evasive_guard's bonus is never even
      // checked once evasionRolled is false -- there's no gear toggle for
      // the "effect changed something" control to exercise in this one.
      mutate: (s) => { s.combat.player.evasionCharges = 1; },
      seq: [0.0, 0.99], // 0.0 guarantees the accuracy roll hits; 0.99 guarantees the evasion roll fails
    });
    checkParity('P1-EVATURNS-01', 'Evasion window (Windcut/Blink): forced to roll success', {
      mutate: (s) => { s.combat.player.evasionTurns = 2; },
      seq: LOW,
    });

    checkParity('P1-MIRRORSOUL-01', 'Mirror Soul: first hostile spell reflected onto the caster, including its own HP loss and kill check', {
      effects: ['mirror_soul'],
      mutate: (s, creature, slot) => { creature.element = 'water'; creature.magic = 20; slot.hp = 5; slot.maxHp = 100; },
      seq: LOW,
    });
    // P1-MIRRORSOUL-02 used to live here, hitting normally (mirrorSoulUsed
    // already true) for a plain water-elemental hit on the player.
    // Removed, same reason and shape as P1-STUN-01's own removal just
    // above: Bug fix (2 Jan 2027), Bug 60 follow-up (actions.js/
    // pipeline.js) made this exact player-target magic branch resolve
    // its real dType off creature.element instead of always falling
    // through to "blunt" -- this water hit's own resistingDefenseValue/
    // dmgTagMultiplier now correctly weighs the player's Magic stat
    // alongside Defense (T5/T6's own magic-family blend), a real,
    // intended damage shift the frozen pre-Damage-Types-v2 oracle never
    // modeled and can't be re-queried to match (resolveEnemyRetaliation
    // is long deleted). New coverage: mage_warding_ledger.js's
    // BUG-60-FOLLOWUP-ELEMENTAL-WARD-* tests exercise this exact player-
    // target water-hit dType resolution directly.

    checkParity('P1-ELEMENTAL-01', 'Plain elemental hit, no modifiers, full matchup/mitigate/executioner path', {
      mutate: (s, creature) => { creature.element = 'fire'; creature.magic = 18; },
      seq: LOW,
    });
    checkParity('P1-ELEMENTAL-02', 'Elemental hit with Unquenched Focus + Adaptive Ward (second same-element hit halved) + Spell Ward + Storm Barrier + Stonewarden all active', {
      effects: ['dra_e07_unquenched_focus', 'adaptive_ward'],
      sets: ['Stormwatch:6', 'Stonewarden:6'],
      mutate: (s, creature) => {
        creature.element = 'fire'; creature.magic = 18;
        s.combat.player.adaptiveWardElement = 'fire'; // already-established -> halves THIS hit
      },
      seq: LOW,
    });
    checkParity('P1-SPELLWARD-01', 'spellWardMultiplier < 1 (spell_ward + River Warden 4pc -> 0.8x) reduces an elemental hit and River Warden 6pc grants a magic bonus stack', {
      effects: ['spell_ward'],
      sets: ['River Warden:4', 'River Warden:6'],
      mutate: (s, creature) => { creature.element = 'fire'; creature.magic = 18; },
      seq: LOW,
    });
    // P1-COLDPROOF-01 used to live here (Coldproof's +2 effective Defense
    // against a water hit). Removed for the same reason as P1-MIRRORSOUL-02
    // just above (Bug 60 follow-up's own dType fix) -- with a second,
    // compounding effect here: resistingDefenseValue's own magic-family
    // blend for a real "water" dType (2*magic + def)/3 dilutes Defense's
    // weight to a third of what the "blunt" fallback gave it, so the same
    // s.def = 5 tuning that used to make +2 Defense move the rounded
    // result can no longer do so -- not a Coldproof regression, just a
    // stat-tuning assumption this fixture can't refreeze to match either.
    checkParity('P1-ADAPTIVEWARD-ESTABLISH-01', 'Adaptive Ward: the FIRST elemental hit each fight establishes resistance (sets adaptiveWardElement) rather than reducing damage itself -- the distinct sub-branch from P1-ELEMENTAL-02’s already-established case', {
      effects: ['adaptive_ward'],
      mutate: (s, creature) => { creature.element = 'fire'; creature.magic = 18; }, // combat.player.adaptiveWardElement starts unset
      seq: LOW,
    });
    checkParity('P1-MIRRORSOUL-03', 'Mirror Soul when the reflected roll rounds to <=0: the “nothing worth turning aside” line, no HP write, no kill check', {
      effects: ['mirror_soul'],
      mutate: (s, creature) => { creature.element = 'water'; creature.magic = 1; }, // low magic -> randInt(-1,3) with LOW random rounds <=0
      seq: LOW,
    });
    checkParity('P1-TIMELESSGUARD-01', 'Timeless Guard (Chronal Dial): full negation, cooldown set, takes priority over every later evasion check', {
      effects: ['timeless_guard'],
      seq: LOW,
    });
    checkParity('P1-CALCAIM-01', 'Calculated Aim (or Concealed Edge, same code path): +8 accuracy on the wearer’s first damaging attempt, flag consumed', {
      effects: ['sang_mil_ie003_calculated_aim'],
      seq: LOW,
    });
    checkParity('P1-RIVERWARDEN-EVADE-01', 'River Warden 6pc’s magic-bonus-on-evade variant: only reachable when the attacker is elemental AND the player evades -- distinct from P1-EVACHARGE-01’s physical-creature evasion', {
      sets: ['River Warden:6'],
      mutate: (s, creature) => { creature.element = 'fire'; creature.magic = 18; s.combat.player.evasionTurns = 2; },
      seq: LOW,
    });
    checkParity('P1-OPENINGREACH-01', 'Opening Reach: a basic physical attack’s first-ever hit this fight deals 1.15x, flag consumed regardless of the gear check’s own result', {
      effects: ['opening_reach'],
      seq: LOW,
    });
    checkParity('P1-ACCBONUS-FALSE-01', 'Marked Target is NOT granted when exposedTarget was set by this SAME creature (self-check), and Duelist’s Measure’s pending-target reset (not “player”) correctly withholds its bonus -- the meaningful false branches, not just absence', {
      effects: ['sang_cu_ie007_duelists_measure'],
      mutate: (s, creature) => {
        s.combat.player.exposedTarget = { by: creature }; // same creature -> markedTargetBonus stays 0 (not gated on the effect at all)
        creature.duelistMeasurePendingTarget = 'someone_else'; // present but not "player" -> duelistBonus stays 0 regardless of the effect
      },
      seq: LOW,
      expectEffectMatters: false, // both bonuses are blocked by STATE here, not by gear -- equipping/unequipping Duelist's Measure changes nothing in this specific setup
    });
    checkParity('P1-POSTHIT-FALSE-01', 'Serrated Opening’s inflict is skipped (not its once-per-combat flag) when the player is already Bleeding; Marked Target’s grant is withheld when exposedTarget is already set; Duelist’s Measure’s banking is withheld once its twice-per-combat cap is reached', {
      effects: ['sang_cu_ie003_serrated_opening', 'sang_cu_ie002_marked_target', 'sang_cu_ie007_duelists_measure'],
      mutate: (s, creature) => {
        s.combat.player.playerStatuses = { bleed: { name: 'Bleeding', dot: { pctMaxHp: 0.02 }, turnsLeft: 2 } };
        s.combat.player.exposedTarget = { by: { name: 'someone else' } };
        creature.duelistMeasureUsesThisCombat = 2;
      },
      seq: LOW,
    });
    checkParity('P1-INFLICT-CHILLED-01', 'Black-Ice Reserve is granted specifically when an abilityCtx.inflict of status "chilled" actually takes (non-empty inflict lines), not for any other inflicted status', {
      effects: ['dra_e09_black_ice_reserve'],
      args: () => [2, 0, { name: 'Frostbite Brand', dmgMult: 0.8, inflict: { status: 'chilled', chance: 1 } }, null],
      seq: LOW,
    });

    checkParity('P1-PHYSMODS-01', 'Every First Sword’s Regalia physical multiplier stacked: Ice-Forged Edge, Unbroken Grip, Decisive Impact, Executioner’s Seal, Black-Ice Reserve (peek), Tyrant’s Edge, Flowing Discipline, Winter’s Verdict, Stonewarden, Toxic Preparation', {
      effects: ['dra_e01_ice_forged_edge', 'dra_e04_unbroken_grip', 'sang_mil_ie005_decisive_impact', 'dra_e06_executioners_seal', 'dra_e09_black_ice_reserve', 'sang_cu_ie012_tyrants_edge', 'sang_iag_ie008_toxic_preparation'],
      sets: ["First Sword's Regalia:6", "First Sword's Regalia:8", 'Stonewarden:6'],
      mutate: (s, creature) => {
        s.health = Math.round(s.maxHealth * 0.2); // under both the 0.3 and 0.35 HP thresholds
        // Phase 3 3c (11 Dec): both moved off these flat fields onto their
        // own registry holderState -- setting the OLD flat fields here
        // would just plant a stale, never-updated property the live path
        // never reads or clears again (mapMovedFieldsBack's own `!(oldName
        // in x)` guard would then refuse to ever repopulate it from the
        // real, possibly-since-consumed modifierState value), so only the
        // real mechanism is seeded here now.
        creature.modifierState = creature.modifierState || {};
        creature.modifierState['effect:dra_e09_black_ice_reserve'] = { pending: true, ticks: 2, pendingBeforeAttempt: false };
        creature.modifierState["set:First Sword's Regalia:6"] = { pending: true, ticks: 2 };
        s.combat.player.playerStatuses = { chilled: { name: 'Chilled', turnsLeft: 2 }, sang_iag_poison: { name: 'Poisoned', turnsLeft: 2 } };
      },
      seq: LOW,
    });
    checkParity('P1-PHYSMODS-02', 'Ability-cast (abilityCtx) basic-vs-active distinctions: dmgMult-driven damage, no Opening Reach, verb line, inflict + healOnHitPct', {
      mutate: (s, creature, slot) => { slot.hp = 50; slot.maxHp = 100; },
      args: () => [2, 0, { name: 'Shield Bash', dmgMult: 0.8, inflict: { status: 'stagger', chance: 1 }, healOnHitPct: 0.5 }, null],
      seq: LOW,
    });
    checkParity('P1-POSTHIT-01', 'Post-mitigation reactions: Guarded Strike banks def, Serrated Opening inflicts bleed, Marked Target + Duelist’s Measure bank for next attempt', {
      effects: ['guarded_strike', 'sang_cu_ie003_serrated_opening', 'sang_cu_ie002_marked_target', 'sang_cu_ie007_duelists_measure'],
      seq: LOW,
    });
    checkParity('P1-LETHAL-01', 'A lethal hit drives player health to 0 and triggers resolvePlayerDefeatOrDowned from inside applyAndReact', {
      mutate: (s) => { s.health = 1; },
      seq: LOW,
    });
    checkParity('P1-NOATK-01', 'creature.atk === 0 (intentionally harmless, e.g. Vaelorn): basic attack deals 0 regardless of mitigate', {
      mutate: (s, creature) => { creature.atk = 0; },
      seq: LOW,
    });

    return { ledger, frozenOut };
  }, { FREEZE, frozenIn });

  if (FREEZE) {
    fs.mkdirSync(path.dirname(FIXTURE_PATH), { recursive: true });
    fs.writeFileSync(FIXTURE_PATH, JSON.stringify(out.frozenOut, null, 2) + '\n');
    console.log(`Froze ${Object.keys(out.frozenOut).length} scenario(s) to ${FIXTURE_PATH}`);
    await browser.close();
    process.exit(0);
  }

  const ledger = out.ledger;
  console.log(JSON.stringify(ledger, null, 2));
  const fails = ledger.filter((e) => !e.pass);
  console.error(`\n${ledger.length - fails.length}/${ledger.length} passed`);
  if (fails.length) {
    console.error('FAILURES:');
    for (const f of fails) console.error(`  ${f.code}: ${f.description}\n    detail: ${JSON.stringify(f.detail).slice(0, 2000)}`);
  }
  console.log(`RESULT: ${ledger.length - fails.length}/${ledger.length}`);
  await browser.close();
  process.exit(fails.length ? 1 : 0);
})();
