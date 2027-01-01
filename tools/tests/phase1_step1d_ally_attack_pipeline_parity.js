// Layer 1 (forced-roll unit parity), Combat Rebuild Phase 1 step 1d: the
// ally-attacks-enemy path, moved onto the five-step pipeline. Three
// structurally different shapes, each compared against its own kept,
// unchanged oracle:
//   - allyAggressiveActionLegacy vs allyAggressiveAction (plain ally, no
//     abilityKit -- Kessa today)
//   - basicCompanionAttackLegacy vs basicCompanionAttack (a kit-bearing
//     ally's fallback basic swing -- Hadrian today)
//   - useHadrianActiveLegacy vs useHadrianActive (Hadrian's full kit --
//     taunts/heal/ultimate branches are untouched code either way;
//     Crushing Blow/Groundbreaker's direct-damage tail is the one that
//     actually moved)
//   - maybeCompanionRetaliateLegacy vs maybeCompanionRetaliate (step
//     1f-iii §4: Last Bastion's automatic retaliation, now routed
//     through resolveCompanionRetaliation, pipeline.js)
//
// Step 1h-ii has now deleted all four *Legacy functions above (and the
// other 11 doomed functions elsewhere) -- this file no longer calls any
// of them. Every scenario's oldRun comes from the frozen fixture at
// tools/tests/fixtures/phase1_step1d_ally_attack_pipeline_parity.json,
// captured in step 1h-i (freeze_legacy_oracles.js) while the oracles
// still existed.
const { chromium } = require('playwright');
const { seedPageRandom } = require('./seed_rng');
const fs = require('fs');
const path = require('path');
const FIXTURE_PATH = path.join(__dirname, 'fixtures', 'phase1_step1d_ally_attack_pipeline_parity.json');
const frozenIn = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8'));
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

  const out = await page.evaluate((frozenIn) => {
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

    function addSecondEnemy(s) {
      const template = BESTIARY['stoneback_beetle'];
      const creature2 = buildFightCreature(template, 25, template.dangerClass, 'stoneback_beetle');
      const record2 = buildSummonedEnemyRecord('stoneback_beetle', creature2, 'test', false, null, true);
      s.combat.enemies.push(record2);
      return record2;
    }

    function makeWarriorWithAllies() {
      const s = new GameState();
      s.playerName = 'T'; s.race = 'human'; s.class = 'warrior';
      s.origin = Object.keys(ORIGINS)[0]; s.level = 25;
      s.recomputeStats(false);
      const kessa = s.recruitAlly('kessa');
      const hadrian = s.recruitAlly('hadrian');
      setForcedAmbushState('none'); // Formation/Ambush spec v0.2 step 6 -- this fixture is about the attack-resolution pipeline, not ambush; a LOW-forced seq (0.02) would otherwise satisfy the 5% enemy-ambush roll and run an extra, unintended surprise round
      startCombat(s, 'stoneback_beetle', 25);
      addSecondEnemy(s);
      ensureCompanionFields(hadrian);
      return { s, kessa, hadrian, kit: ALLY_DEFS.hadrian.abilityKit };
    }

    const LOW = Array(40).fill(0.02);
    const HIGH = Array(40).fill(0.98);
    const MID = Array(40).fill(0.5);

    // Sorted-key stringify: step 1d deliberately moves WHEN a couple of
    // enemy fields (Brace/Guarded Strike/Sure Foundation's bank) get
    // their first write from calculateDamage to applyAndReact (step 5,
    // per the stat()-purity rule -- see pipeline.js's own header on this
    // file's ally-actor branches). That changes which property gets
    // inserted into the creature object FIRST, which a plain
    // JSON.stringify would (wrongly) read as a snapshot mismatch even
    // though every value is identical -- sorting keys first makes the
    // comparison insensitive to insertion order, same as any real
    // consumer of this data (nothing reads these objects positionally).
    function sortedStringify(obj) {
      return JSON.stringify(obj, (key, value) => {
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          return Object.keys(value).sort().reduce((acc, k) => { acc[k] = value[k]; return acc; }, {});
        }
        return value;
      });
    }
    // Any object reachable in the snapshot that looks like a creatureObj
    // (bestiaryKey present, the one field every creatureObj and only a
    // creatureObj has) has its purely-static BESTIARY content fields
    // stripped before comparing -- the Damage Types content load's
    // attackType/dmgTags/statusImmune, which this fixture (frozen before
    // that content load existed) can never have picked up on its own
    // subject creature, and which the functions under test only ever
    // read, never mutate, so they carry no signal about pipeline parity.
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
    // Phase 4 4a (11 Dec): same "can't have it, so don't compare it"
    // treatment as CONTENT_ONLY_CREATURE_FIELDS, for the new ally-object
    // fields (state.js's recruitAlly/startCombat) this pre-4a fixture has
    // no way to have produced. defId is the ally-object marker.
    //
    // 'agility'/'knowledge' added (16 Dec, the knowledge-migration
    // patch): Hadrian's own starting gear (Crimson Champion's Sash)
    // moved 1 point from knowledge to agility, which recomputeAllyStats
    // bakes straight into his own ally object -- same "purely-static
    // content field the functions under test only ever read, never
    // mutate" situation CONTENT_ONLY_CREATURE_FIELDS exists for, just
    // discovered on a stat value instead of a new field. Confirmed
    // empirically, not assumed: resultMatch was already true for every
    // one of this file's 36 cases (including Hadrian's own attacks) --
    // nothing either function under test actually computes depends on
    // either stat (combat.js's own header already says Magic/Knowledge
    // are "inert numbers for now" for allies; Agility only feeds
    // effectiveAllyAgility, used when an ENEMY attacks the ally, not
    // when the ally attacks, which is this file's whole subject).
    const CONTENT_ONLY_ALLY_FIELDS = ['fading', 'resolve', 'fadeDamageType', 'allyType', 'injuries', 'agility', 'knowledge'];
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
      if ('defId' in x) {
        const inner = {};
        for (const k of Object.keys(x)) {
          // An ally object goes through PHASE2_AMENDMENT1_OMIT_KEYS too
          // (e.g. opening_reach's modifierState) -- the generic branch
          // below this one already strips those for every OTHER object,
          // but returning early here would otherwise skip that for an
          // ally specifically.
          if (CONTENT_ONLY_ALLY_FIELDS.includes(k) || PHASE2_AMENDMENT1_OMIT_KEYS.includes(k)) continue;
          inner[k] = stripCreatureObj(x[k]);
        }
        return inner;
      }
      const out = {};
      for (const k of Object.keys(x)) {
        if (PHASE2_AMENDMENT1_OMIT_KEYS.includes(k)) continue; // omitted, not nulled -- same treatment chill always got: a key only one side of the frozen-fixture comparison can ever have
        out[k] = stripCreatureObj(x[k]);
      }
      return out;
    }
    function normalizeSnap(snapStr) {
      return sortedStringify(stripCreatureObj(mapMovedFieldsBack(JSON.parse(snapStr))));
    }
    // Step 1h-iii flattened the 130 PLAYER_FIELDS entries out of
    // state.combat's own top level into state.combat.player -- this
    // fixture was frozen in step 1h-i, before that existed, so its own
    // snap strings still have those fields flat. Reconstructing that
    // same flat shape here (merging .player back up, dropping the key)
    // keeps this snapshot DATA-equivalent to the frozen one; sortedStringify
    // already makes key order a non-issue on both sides.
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
        // the player-field merge above, each enemy's own slot, and
        // each ally below) so this snapshot stays DATA-equivalent to
        // the frozen one, same reasoning as the player/enemy-field
        // reconciliation just above.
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
        delete combat.statuses;
        // Ability Tree Framework step 5 (23 Dec): abilityMenuPage is
        // new (engine/combat.js's startCombat), same reasoning as
        // position/corpses/statuses above.
        delete combat.abilityMenuPage;
        if (Array.isArray(combat.enemies)) {
          combat.enemies = combat.enemies.map((e) => { const c = Object.assign({}, e); delete c.position; delete c.statuses; return c; });
        }
      }
      const party = (s.party || []).map((a) => { const c = Object.assign({}, a); delete c.position; return c; });
      return sortedStringify({ combat: combat, party: party });
    }

    // scenario: { effects: [ids], sets: ["Name:tier"], mutate(s, kessa, hadrian, kit, enemies),
    //   seq: [randoms] }
    function runOne(fn, argsFn, scenario) {
      const origRandom = Math.random;
      const origHasEffect = window.hasEffect;
      const origHasSetTier = window.hasSetTier;
      const effects = new Set(scenario.effects || []);
      const sets = new Set(scenario.sets || []);
      window.hasEffect = (obj, id) => effects.has(id);
      window.hasSetTier = (obj, setName, tier) => sets.has(`${setName}:${tier}`);
      let i = 0;
      const seq = scenario.seq && scenario.seq.length ? scenario.seq : [0.5];
      Math.random = () => seq[i++ % seq.length];
      // This fixture was frozen (step 1h-i) against the Legacy functions,
      // which predate every COMBAT_UNIFY switch (handoff §0's U3e/U3f/U3g
      // especially — they only touch this file's own ally-actor paths).
      // The parity claim this file checks ("the pipeline migration didn't
      // change behavior") was only ever true with every switch off; once a
      // switch's own committed DEFAULT flips true (the Phase 1 close-out
      // handoff's whole point), this test would otherwise silently start
      // comparing new, intentionally-changed behavior against the old
      // oracle and fail for the right reason but the wrong test. Pin every
      // switch false here so this file keeps checking the one thing it was
      // built to check.
      const origUnify = Object.assign({}, COMBAT_UNIFY);
      for (const k of Object.keys(COMBAT_UNIFY)) COMBAT_UNIFY[k] = false;
      try {
        const { s, kessa, hadrian, kit } = makeWarriorWithAllies();
        const enemies = s.combat.enemies;
        if (scenario.mutate) scenario.mutate(s, kessa, hadrian, kit, enemies);
        const args = argsFn(s, kessa, hadrian, kit, enemies);
        const result = fn(...args);
        return { result, snap: snapshot(s) };
      } finally {
        Math.random = origRandom;
        setForcedAmbushState(null);
        window.hasEffect = origHasEffect;
        window.hasSetTier = origHasSetTier;
        Object.assign(COMBAT_UNIFY, origUnify);
      }
    }

    function effectControlCheck(fn, argsFn, scenario) {
      const hasToggle = (scenario.effects && scenario.effects.length) || (scenario.sets && scenario.sets.length);
      if (!hasToggle) return { applicable: false, mattered: null };
      if (scenario.expectEffectMatters === false) return { applicable: true, expectMatters: false, mattered: null, skippedCheck: true };
      const bare = Object.assign({}, scenario, { effects: [], sets: [] });
      const withoutEffect = runOne(fn, argsFn, bare);
      const withEffect = runOne(fn, argsFn, scenario);
      const mattered = JSON.stringify(withEffect.result) !== JSON.stringify(withoutEffect.result) || withEffect.snap !== withoutEffect.snap;
      return { applicable: true, expectMatters: true, mattered };
    }

    function checkParity(code, description, newFn, argsFn, scenario) {
      record(code, description, () => {
        const oldRun = frozenIn[code];
        const newRun = runOne(newFn, argsFn, scenario);
        const resultMatch = JSON.stringify(oldRun.result) === JSON.stringify(newRun.result);
        const snapMatch = normalizeSnap(oldRun.snap) === normalizeSnap(newRun.snap);
        const control = effectControlCheck(newFn, argsFn, scenario);
        const controlOk = !control.applicable || control.skippedCheck || control.mattered === control.expectMatters;
        return {
          pass: resultMatch && snapMatch && controlOk,
          resultMatch, snapMatch, controlOk,
          oldResult: oldRun.result, newResult: newRun.result,
          effectControl: control.applicable ? { expectMatters: control.expectMatters, mattered: control.mattered, skippedCheck: !!control.skippedCheck } : 'n/a',
        };
      });
    }

    // ============ Kessa: allyAggressiveActionLegacy vs allyAggressiveAction ============
    const kessaArgs = (s, kessa) => [s, kessa];

    checkParity('P1D-K-HIT-01', 'Kessa: a plain connecting hit, no gear effects', allyAggressiveAction, kessaArgs, { seq: LOW });
    checkParity('P1D-K-HIT-02', 'Kessa: mid-range random rolls (exercises the randInt spread)', allyAggressiveAction, kessaArgs, { seq: MID });
    checkParity('P1D-K-MISS-01', 'Kessa: a miss provokes riposteCounterByEnemyOnAlly when the enemy wears Riposte', allyAggressiveAction, kessaArgs, {
      effects: ['riposte'],
      seq: HIGH,
    });
    // Step 1f-iii §4: P1D-K-MISS-01 above only exercises the non-lethal
    // counter-strike. riposteCounterByEnemyOnAlly now runs through
    // resolveRiposteCounterByEnemyOnAlly (pipeline.js) -- this forces the
    // counter to kill Kessa, exercising the dedicated reaction tail's
    // own killAlly call.
    // Phase 4 4a §1 (11 Dec): a lethal counter-strike on an ally now
    // starts Fading instead of calling killAlly outright -- 4a's
    // intentional divergence (see P1C-LETHAL-01's own note), so this is
    // no longer a parity check against the pre-4a oracle (which really
    // did kill Kessa outright here). Converted to a direct assertion on
    // the new behavior.
    record('P1F3-RIPOSTE-ENEMY-ONALLY-KILL-01', 'Kessa: a miss provokes a counter-strike from a Riposte-wearing enemy that now starts Fading instead of killing her outright (Phase 4a §1)', () => {
      const newRun = runOne(allyAggressiveAction, kessaArgs, {
        effects: ['riposte'],
        mutate: (s, kessa) => { kessa.health = 1; kessa.maxHealth = 1; },
        seq: HIGH,
      });
      const lines = newRun.result;
      return lines.length === 3 && /falls and begins to fade \(Resolve 3\)\.$/.test(lines[2]);
    });
    checkParity('P1D-K-BANKEDDEF-01', "Kessa: the enemy's banked Brace/Guarded Strike Defense is read AND consumed exactly once (peeked in calculateDamage, zeroed in applyAndReact)", allyAggressiveAction, kessaArgs, {
      mutate: (s, kessa, hadrian, kit, enemies) => { enemies[0].creatureObj.braceBonusDef = 3; enemies[0].creatureObj.guardedStrikeBonusDef = 2; },
      seq: LOW,
    });
    checkParity('P1D-K-SUREFOUND-01', "Kessa: Sure Foundation (DRA-E05) re-grants itself +2/2turns immediately after being consumed", allyAggressiveAction, kessaArgs, {
      effects: ['dra_e05_sure_foundation'],
      mutate: (s, kessa, hadrian, kit, enemies) => { enemies[0].creatureObj.sureFoundationBonusDef = 2; },
      seq: LOW,
    });
    checkParity('P1D-K-GUARDEDSTRIKE-01', 'Kessa: landing a hit while wearing Guarded Strike banks +2 Defense for herself', allyAggressiveAction, kessaArgs, {
      effects: ['guarded_strike'],
      seq: LOW,
    });
    checkParity('P1D-K-OPENINGREACH-01', "Kessa: Opening Reach's 1.15x on her first physical attack this fight", allyAggressiveAction, kessaArgs, {
      effects: ['opening_reach'],
      seq: LOW,
    });
    checkParity('P1D-K-DMGREDUCTION-01', 'Kessa: the target enemy\'s own dmgReduction (Guarded Stance et al) reduces her damage', allyAggressiveAction, kessaArgs, {
      mutate: (s, kessa, hadrian, kit, enemies) => { enemies[0].creatureObj.dmgReduction = 0.25; },
      seq: LOW,
    });
    checkParity('P1D-K-SANGMIT-01', "Kessa: the enemy's own Smuggler's Guard/Commander's Poise mitigation vs her attack", allyAggressiveAction, kessaArgs, {
      effects: ['sang_cu_ie006_smugglers_guard', 'sang_cu_ie011_commanders_poise'],
      seq: LOW,
    });
    checkParity('P1D-K-EXECUTIONER-01', "Kessa: executionerMultiplierFor's finisher bonus against a badly wounded target", allyAggressiveAction, kessaArgs, {
      effects: ['executioner'],
      mutate: (s, kessa, hadrian, kit, enemies) => { enemies[0].hp = 1; },
      seq: LOW,
    });
    checkParity('P1D-K-KILL-01', 'Kessa: a lethal hit triggers resolveKill from inside applyAndReact', allyAggressiveAction, kessaArgs, {
      mutate: (s, kessa, hadrian, kit, enemies) => { enemies[0].hp = 1; enemies[0].maxHp = 1; },
      seq: LOW,
    });

    // ============ Hadrian basic fallback: basicCompanionAttackLegacy vs basicCompanionAttack ============
    const hadrianBasicArgs = (s, kessa, hadrian, kit, enemies) => [s, hadrian, enemies];

    checkParity('P1D-HB-HIT-01', 'Hadrian basic: a plain connecting hit', basicCompanionAttack, hadrianBasicArgs, { seq: LOW });
    checkParity('P1D-HB-MISS-01', "Hadrian basic: a miss never provokes the enemy's Riposte (asymmetry preserved vs Kessa's miss)", basicCompanionAttack, hadrianBasicArgs, {
      effects: ['riposte'],
      seq: HIGH,
      expectEffectMatters: false,
    });
    checkParity('P1D-HB-VETERAN-01', 'Hadrian basic: Veteran of a Hundred Battles raises his Accuracy via healthLostPctThisCombat', basicCompanionAttack, hadrianBasicArgs, {
      mutate: (s, kessa, hadrian) => { hadrian.level = 25; hadrian.healthLostPctThisCombat = 0.5; },
      seq: MID,
    });
    checkParity('P1D-HB-WORTHYFOE-01', "Hadrian basic: Astra Sa'Lahru's Broken Crest's tier-based outgoing damage bonus", basicCompanionAttack, hadrianBasicArgs, {
      mutate: (s, kessa, hadrian, kit, enemies) => { hadrian.equipment.trinkets = ["Astra Sa'Lahru's Broken Crest"]; enemies[0].creatureObj.dangerClass = 'boss'; },
      seq: LOW,
    });
    checkParity('P1D-HB-FINALRESPECT-01', 'Hadrian basic: a pending finalRespectPct bonus is applied and consumed', basicCompanionAttack, hadrianBasicArgs, {
      mutate: (s, kessa, hadrian) => { hadrian.finalRespectPct = 0.5; },
      seq: LOW,
    });
    checkParity('P1D-HB-KILL-01', 'Hadrian basic: a lethal hit kills via killEnemyAsAlly and fires onHadrianKill (Paid in Blood if ascended)', basicCompanionAttack, hadrianBasicArgs, {
      mutate: (s, kessa, hadrian, kit, enemies) => { enemies[0].hp = 1; enemies[0].maxHp = 1; },
      seq: LOW,
    });

    // ============ Hadrian's kit: useHadrianActiveLegacy vs useHadrianActive ============
    const cbAbility = (kit) => kit.actives.find((a) => a.id === 'crushing_blow');
    const gbAbility = (kit) => kit.actives.find((a) => a.id === 'groundbreaker');
    const shieldingAbility = (kit) => kit.actives.find((a) => a.id === 'shielding_presence');
    const unyieldingAbility = (kit) => kit.actives.find((a) => a.id === 'unyielding_advance');
    const arenaAbility = (kit) => kit.actives.find((a) => a.id === 'arena_incarnate');

    const cbArgs = (s, kessa, hadrian, kit, enemies) => [s, hadrian, kit, cbAbility(kit), enemies];
    checkParity('P1D-HA-CB-HIT-01', 'Hadrian Crushing Blow: a plain connecting hit', useHadrianActive, cbArgs, { seq: LOW });
    checkParity('P1D-HA-CB-MISS-01', 'Hadrian Crushing Blow: a miss', useHadrianActive, cbArgs, { seq: HIGH });
    checkParity('P1D-HA-CB-EMPOWERED-01', "Hadrian Crushing Blow: consumes a pending Empowered Strike charge", useHadrianActive, cbArgs, {
      mutate: (s, kessa, hadrian) => { hadrian.empoweredStrikePct = 0.3; hadrian.empoweredStrikeTurnsLeft = 2; },
      seq: LOW,
    });
    checkParity('P1D-HA-CB-ASCENDED-01', "Hadrian Crushing Blow: the ascended Legendary Regalia's extra Defense-ignore (Unbroken Momentum)", useHadrianActive, cbArgs, {
      mutate: (s, kessa, hadrian) => {
        for (const [slot, name] of Object.entries(HADRIAN_ASCENSION_MAP)) hadrian.equipment[slot] = name;
      },
      seq: LOW,
    });
    checkParity('P1D-HA-CB-ULTIMATE-01', "Hadrian Crushing Blow: Arena Incarnate's active ultimateAtkPct window", useHadrianActive, cbArgs, {
      mutate: (s, kessa, hadrian) => { hadrian.ultimateTurnsLeft = 2; hadrian.ultimateAtkPct = 0.25; },
      seq: LOW,
    });
    checkParity('P1D-HA-CB-KILL-01', 'Hadrian Crushing Blow: a lethal hit kills via killEnemyAsAlly and fires onHadrianKill', useHadrianActive, cbArgs, {
      mutate: (s, kessa, hadrian, kit, enemies) => { enemies[0].hp = 1; enemies[0].maxHp = 1; },
      seq: LOW,
    });

    const gbArgs = (s, kessa, hadrian, kit, enemies) => [s, hadrian, kit, gbAbility(kit), enemies];
    checkParity('P1D-HA-GB-HIT-01', 'Hadrian Groundbreaker: primary hit + splash onto the second enemy + accuracy debuff on both', useHadrianActive, gbArgs, { seq: LOW });
    checkParity('P1D-HA-GB-MISS-01', 'Hadrian Groundbreaker: a miss on the primary skips splash entirely', useHadrianActive, gbArgs, { seq: HIGH });
    checkParity('P1D-HA-GB-ASCENDED-01', "Hadrian Groundbreaker: the ascended Legendary Regalia's extra splash multiplier", useHadrianActive, gbArgs, {
      mutate: (s, kessa, hadrian) => {
        for (const [slot, name] of Object.entries(HADRIAN_ASCENSION_MAP)) hadrian.equipment[slot] = name;
      },
      seq: LOW,
    });
    checkParity('P1D-HA-GB-SPLASHKILL-01', "Hadrian Groundbreaker: a splash-only kill on the SECOND enemy still sets killedAny and fires onHadrianKill", useHadrianActive, gbArgs, {
      mutate: (s, kessa, hadrian, kit, enemies) => { enemies[1].hp = 1; enemies[1].maxHp = 1; },
      seq: LOW,
    });

    // Non-damage branches: untouched code, but re-verified for regression
    // safety since useHadrianActiveLegacy/useHadrianActive both got a
    // large edit in this same commit.
    const shieldArgs = (s, kessa, hadrian, kit, enemies) => [s, hadrian, kit, shieldingAbility(kit), enemies];
    checkParity('P1D-HA-TAUNT-01', "Hadrian Shielding Presence: a pure self-buff, no damage, no target roll at all", useHadrianActive, shieldArgs, { seq: MID });
    const unyieldingArgs = (s, kessa, hadrian, kit, enemies) => [s, hadrian, kit, unyieldingAbility(kit), enemies];
    checkParity('P1D-HA-HEAL-01', 'Hadrian Unyielding Advance: self-heal + Empowered Strike window, no damage', useHadrianActive, unyieldingArgs, { seq: MID });
    const arenaArgs = (s, kessa, hadrian, kit, enemies) => [s, hadrian, kit, arenaAbility(kit), enemies];
    checkParity('P1D-HA-ULT-01', 'Hadrian Arena Incarnate: self-buff window, no damage', useHadrianActive, arenaArgs, { seq: MID });

    // Step 1e completion handoff (9 Nov 2026 follow-up): useHadrianActive's
    // three `ability.id === "..."` non-damage blocks were replaced with a
    // generic "apply whichever fields this ability's own data declares"
    // dispatch. Shielding Presence/Unyielding Advance/Arena Incarnate
    // above already re-verify that generic dispatch for their own field
    // subsets -- these two add the subsets ONLY Champion's Challenge
    // (bonusDef) and Last Bastion (retaliatePct) exercise within the same
    // tauntTurns-gated branch, previously untested.
    const champsAbility = (kit) => kit.actives.find((a) => a.id === 'champions_challenge');
    const champsArgs = (s, kessa, hadrian, kit, enemies) => [s, hadrian, kit, champsAbility(kit), enemies];
    checkParity('P1D-HA-CHAMPS-01', "Hadrian Champion's Challenge: taunt + bonusDef, no damage", useHadrianActive, champsArgs, { seq: MID });
    const bastionAbility = (kit) => kit.actives.find((a) => a.id === 'last_bastion');
    const bastionArgs = (s, kessa, hadrian, kit, enemies) => [s, hadrian, kit, bastionAbility(kit), enemies];
    checkParity('P1D-HA-BASTION-01', 'Hadrian Last Bastion: taunt + dmgReduction + retaliatePct, no damage', useHadrianActive, bastionArgs, { seq: MID });

    // Step 1f-iii §4: Last Bastion's own automatic retaliation
    // (maybeCompanionRetaliate -> resolveCompanionRetaliation, pipeline.js)
    // against maybeCompanionRetaliateLegacy -- the same forced-roll
    // parity shape as every other moved ally function above, applied to
    // the one function this file hadn't covered yet (it's called from
    // resolveEnemyAttackOnAlly's own tail, not from useHadrianActive).
    const retaliateArgs = (s, kessa, hadrian, kit, enemies) => [s, hadrian, enemies[0].creatureObj];
    checkParity('P1F3-RETALIATE-OFF-01', 'maybeCompanionRetaliate: no-op when retaliateTurnsLeft is 0 (Last Bastion not active)', maybeCompanionRetaliate, retaliateArgs, { seq: MID });
    checkParity('P1F3-RETALIATE-HIT-01', 'maybeCompanionRetaliate: Last Bastion active, a normal (non-lethal) counter-strike against the attacker -- no to-hit roll, always lands', maybeCompanionRetaliate, retaliateArgs, {
      mutate: (s, kessa, hadrian) => { hadrian.retaliateTurnsLeft = 2; hadrian.retaliatePct = 0.5; },
      seq: MID,
    });
    checkParity('P1F3-RETALIATE-KILL-01', 'maybeCompanionRetaliate: a lethal counter-strike kills via killEnemyAsAlly and fires onHadrianKill', maybeCompanionRetaliate, retaliateArgs, {
      mutate: (s, kessa, hadrian, kit, enemies) => { hadrian.retaliateTurnsLeft = 2; hadrian.retaliatePct = 0.5; enemies[0].hp = 1; enemies[0].maxHp = 1; },
      seq: MID,
    });

    const summary = { total: ledger.length, passed: ledger.filter((l) => l.pass).length, failed: ledger.filter((l) => !l.pass) };
    return { ledger, summary };
  }, frozenIn);

  console.log(`Step 1d ally-attack parity: ${out.summary.passed}/${out.summary.total} passed`);
  if (out.summary.failed.length) {
    console.log('FAILURES:');
    for (const f of out.summary.failed) {
      console.log(`  ${f.code}: ${f.description}`);
      console.log(`    detail: ${JSON.stringify(f.detail)}`);
    }
  }
  console.log(`RESULT: ${out.summary.passed}/${out.summary.total}`);

  await browser.close();
  process.exit(out.summary.failed.length ? 1 : 0);
})();
