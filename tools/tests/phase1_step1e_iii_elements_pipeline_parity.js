// Layer 1 (forced-roll unit parity), Combat Rebuild Phase 1 step 1e-iii:
// element abilities, moved onto the five-step pipeline. Stoneskin
// (earth) is NOT migrated -- a pure self-buff with no target roll, same
// shape as Feint (step 1e-ii) -- but IS re-verified here for regression
// safety, comparing the full orchestrators directly like every other
// scenario in this file. useElementAbilityLegacy (combat.js, byte-
// identical) is the kept oracle for useElementAbility (pipeline.js).
//
// Step 1h-ii has now deleted useElementAbilityLegacy (and the other 14
// doomed functions elsewhere) -- this file no longer calls it. Every
// scenario's oldRun comes from the frozen fixture at
// tools/tests/fixtures/phase1_step1e_iii_elements_pipeline_parity.json,
// captured in step 1h-i (freeze_legacy_oracles.js) while the oracle
// still existed.
//
// 25 Dec exception (same one phase1_step1e_i_player_attack_pipeline_
// parity.js's own header now notes): every code in this file is an
// element cast, i.e. the spell branch -- so ALL 14 codes that genuinely
// exercise a cast (everything except the ones gated on effects/sets
// that never reach the spell math at all) were regenerated against the
// post-fb2f3e7 spell-power-multiplier formula rather than left frozen
// against a formula Tyler has since replaced. freeze_legacy_oracles.js's
// own "the fixtures it already wrote are the permanent record from this
// point on -- do not re-run it" is a general-purpose convention; Tyler's
// own instruction for this specific task ("re-saved fixtures are
// expected here, but list each one and why it moved") is the authority
// that overrides it here.
const { chromium } = require('playwright');
const { seedPageRandom } = require('./seed_rng');
const fs = require('fs');
const path = require('path');
const FIXTURE_PATH = path.join(__dirname, 'fixtures', 'phase1_step1e_iii_elements_pipeline_parity.json');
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

    // A second enemy so a kill on enemies[0] doesn't end the fight and
    // null out state.combat before a snapshot can inspect it -- a
    // single-enemy fight masked exactly this step's own
    // hitsTakenFromPlayer regression (see P1E-III-LIGHTNING-KILL-01's
    // own comment).
    function addSecondEnemy(s) {
      const template = BESTIARY['stoneback_beetle'];
      const creature2 = buildFightCreature(template, 25, template.dangerClass, 'stoneback_beetle');
      const record2 = buildSummonedEnemyRecord('stoneback_beetle', creature2, 'test', false, null, true);
      s.combat.enemies.push(record2);
      return record2;
    }
    function makeMage(primaryElement, secondaryElement) {
      const s = new GameState();
      s.playerName = 'T'; s.race = 'human'; s.class = 'warrior';
      s.origin = Object.keys(ORIGINS)[0]; s.level = 25;
      s.recomputeStats(false);
      s.flags.isMage = true;
      s.primaryElement = primaryElement;
      if (secondaryElement) s.secondaryElement = secondaryElement;
      s.knowledge = 30;
      setForcedAmbushState('none'); // Formation/Ambush spec v0.2 step 6 -- this fixture is about the attack-resolution pipeline, not ambush; a LOW-forced seq (0.02) would otherwise satisfy the 5% enemy-ambush roll and run an extra, unintended surprise round
      startCombat(s, 'stoneback_beetle', 25);
      addSecondEnemy(s);
      return s;
    }

    const LOW = Array(40).fill(0.02);
    const HIGH = Array(40).fill(0.98);
    const MID = Array(40).fill(0.5);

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
    // Bug fix (31 Dec 2026), Bug 12: same actionIdInFlight omission as
    // phase1_step1e_i's own identical fix -- useElementAbility
    // (pipeline.js) now also stamps combat.player.actionIdInFlight with
    // its own identity, same reasoning (a stale id from an earlier tree
    // action could otherwise leak into a later element cast's own
    // gated checks). The frozen oracle predates this fix.
    const PHASE2_AMENDMENT1_OMIT_KEYS = ['chill', 'modifierState', 'burn', 'bleed', 'enemyStunCharges', 'disarmed', 'corroded', 'hamstringApplied', 'enemyAtkPenalty', 'enemyDefPenalty', 'activeElement', 'lastElementSwitchRound', 'concealed', 'tauntTurnsLeft', 'pendingPartingShotCritPct', 'unboundStepPendingExtraAction', 'rendTheVeilTurns', 'pendingPurgeBonusPct', 'pendingUtilityElementChoice', 'singleTauntCreature', 'singleTauntTurnsLeft', 'punishingBlockStacks', 'interposeUsedThisRound', 'lastWallUsesThisCombat', 'pressingAdvanceStacks', 'unendingOnslaughtTurnsLeft', 'pendingNextAttackBuff', 'nextAttackBonus', 'karMhalChosenTurnsLeft', 'oathOfConvictionSworn', 'bloodiedResolveUsedThisRound', 'tookDamageThisRound', 'patientDrawStacks', 'weakPointCritPreroll', 'pendingCritChanceMultiplier', 'countercutUsedThisRound', 'firstEnemyAttackResolved', 'untouchableTurnsLeft', 'deepfireVolatilityStacks', 'packedPowderFraction', 'pendingGethakUnboundBonusPct', 'wildcastingStrain', 'wildcastingStrainLastRound', 'mustSkipNextAction', 'unboundTurnsLeft', 'pendingOverflowMagicPctBonus', 'pendingSlipAccDebuffPts', 'goneInTheMistTurnsLeft', 'rage', 'frenzyTurnsLeft', 'frenzyAutoAttackInFlight', 'pendingBerserkerRageBonusPct', 'pendingBerserkerGambleHits', 'perHitCritChanceBonusInFlight', 'bracedForImpactTurns', 'ironMountainUsedThisFight', 'ironMountainTurns', 'titansStrideTurns', 'titansStrideHealthBonusApplied', 'openingActUsedThisFight', 'pendingOpeningActBonusPct', 'pendingTwiceTheKnifeFollowup', 'masterOfShadowsTurnsLeft', 'wasConcealedThisAttack', 'huntersMarkTargetIndex', 'pendingCoordinatedStrikeBonusDmg', 'packInstinctBonusPct', 'apexPredatorUsedThisFight', 'runThemDownTurns', 'counterspellArmed', 'alliesHitCountThisRound', 'patientAimPrimed', 'feintingEdgeUsed', 'perfectMemoryMagicBonus', 'perfectMemoryKnowledgeBonus', 'actionIdInFlight'];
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
      const out = {};
      for (const k of Object.keys(x)) {
        if (PHASE2_AMENDMENT1_OMIT_KEYS.includes(k)) continue; // omitted, not nulled -- same treatment chill always got: a key only one side of the frozen-fixture comparison can ever have
        out[k] = k === 'playerLastHitType' ? null : stripCreatureObj(x[k]);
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
      return sortedStringify({ combat: combat, health: s.health, party: party });
    }

    // scenario: { element, secondaryElement, effects, sets, mutate(s, creature), seq, expectEffectMatters }
    function runOne(fn, scenario) {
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
      try {
        const s = makeMage(scenario.element, scenario.secondaryElement);
        const creature = s.combat.enemies[0].creatureObj;
        if (scenario.mutate) scenario.mutate(s, creature);
        const result = fn(s, scenario.element);
        return { result, snap: snapshot(s), s };
      } finally {
        Math.random = origRandom;
        setForcedAmbushState(null);
        window.hasEffect = origHasEffect;
        window.hasSetTier = origHasSetTier;
      }
    }

    function effectControlCheck(fn, scenario) {
      const hasToggle = (scenario.effects && scenario.effects.length) || (scenario.sets && scenario.sets.length);
      if (!hasToggle) return { applicable: false, mattered: null };
      if (scenario.expectEffectMatters === false) return { applicable: true, expectMatters: false, mattered: null, skippedCheck: true };
      const bare = Object.assign({}, scenario, { effects: [], sets: [] });
      const withoutEffect = runOne(fn, bare);
      const withEffect = runOne(fn, scenario);
      const mattered = JSON.stringify(withEffect.result) !== JSON.stringify(withoutEffect.result) || withEffect.snap !== withoutEffect.snap;
      return { applicable: true, expectMatters: true, mattered };
    }

    function checkParity(code, description, newFn, scenario) {
      record(code, description, () => {
        const oldRun = frozenIn[code];
        const newRun = runOne(newFn, scenario);
        // Enemy status system spec v0.2 step 3 (LIVE, Tyler 22 Dec):
        // Disarm/Corrode/Hamstring's shared flavor-line suffix changed
        // from "for the rest of this fight" to "for a while" now that
        // none of the three is permanent -- a deliberate wording change,
        // not a bug, so the frozen OLD side is normalized to match before
        // comparing (same "known, approved difference" treatment
        // normalizeSnap already gives PHASE2_AMENDMENT1_OMIT_KEYS).
        const normalizeResultText = (x) => JSON.stringify(x).replace(/for the rest of this fight/g, 'for a while');
        const resultMatch = normalizeResultText(oldRun.result) === normalizeResultText(newRun.result);
        const snapMatch = normalizeSnap(oldRun.snap) === normalizeSnap(newRun.snap);
        const control = effectControlCheck(newFn, scenario);
        const controlOk = !control.applicable || control.skippedCheck || control.mattered === control.expectMatters;
        return {
          pass: resultMatch && snapMatch && controlOk,
          resultMatch, snapMatch, controlOk,
          oldResult: oldRun.result, newResult: newRun.result,
          effectControl: control.applicable ? { expectMatters: control.expectMatters, mattered: control.mattered, skippedCheck: !!control.skippedCheck } : 'n/a',
        };
      });
    }

    const useElementAbilityWrap = (s, el) => useElementAbility(s, el);

    // ============ One hit scenario per element ============
    checkParity('P1E-III-FIRE-01', 'Fire (Ignite): a hit sets the burn DoT', useElementAbilityWrap, { element: 'fire', seq: LOW });
    checkParity('P1E-III-FIRE-MISS-01', 'Fire: a miss', useElementAbilityWrap, { element: 'fire', seq: HIGH });
    checkParity('P1E-III-WATER-01', 'Water (Torrent): a hit heals the player', useElementAbilityWrap, { element: 'water', seq: LOW });
    checkParity('P1E-III-WATER-SOVEREIGNTY-01', "Water: First Sword's Regalia 10pc refreshes sovereigntyTurnsLeft", useElementAbilityWrap, {
      element: 'water', seq: LOW, sets: ["First Sword's Regalia:10"],
    });
    checkParity('P1E-III-EARTH-01', 'Earth (Stoneskin): a pure self-buff, no target roll at all (not migrated, re-verified)', useElementAbilityWrap, { element: 'earth', seq: MID });
    checkParity('P1E-III-EARTH-FOCUS-01', 'Earth: Elemental Focus raises the Defense buff', useElementAbilityWrap, {
      element: 'earth', seq: MID, effects: ['elemental_focus'],
    });
    checkParity('P1E-III-LIGHTNING-01', 'Lightning (Flurry): a hit on a tough target applies the "shocked" enemy status (one combined line, not a double hit -- Mage Ability Trees doc)', useElementAbilityWrap, {
      element: 'lightning', seq: LOW, mutate: (s, creature) => { s.combat.enemies[0].hp = 100000; s.combat.enemies[0].maxHp = 100000; },
    });
    checkParity('P1E-III-LIGHTNING-KILL-01', "Lightning: a kill still reports the shocked-status flavor line on the killing hit", useElementAbilityWrap, {
      element: 'lightning', seq: LOW, mutate: (s, creature) => { s.combat.enemies[0].hp = 1; s.combat.enemies[0].maxHp = 1; },
    });
    checkParity('P1E-III-LIGHTNING-MISS-01', 'Lightning: a miss skips both hits entirely', useElementAbilityWrap, { element: 'lightning', seq: HIGH });
    // Enemy status system spec v0.2 step 3 (LIVE, Tyler 22 Dec): Corrode
    // moved off the permanent corroded/enemyDefPenalty pair into the
    // "corrosion" status (3 turns, reapplicable once it expires) -- same
    // reasoning as d1_stun_fix_ledger.js's own header comment: this can't
    // be a frozen-oracle parity check anymore, since the old behavior
    // (permanent, one-shot) is exactly what changed on purpose. These two
    // assert the new behavior directly instead of diffing against the
    // pre-step-3 fixture.
    record('P1E-III-ACID-01', 'Acid (Corrode): a hit applies the "corrosion" status (3 turns, -8 Defense)', () => {
      const run = runOne(useElementAbilityWrap, { element: 'acid', seq: LOW });
      const slot = run.s.combat.enemies[0];
      const entry = slot.statuses.corrosion;
      return {
        pass: !!entry && entry.turnsLeft === 3 && entry.appliedBy === 'player' && effectiveEnemyDefense(run.s, slot.creatureObj) === (slot.creatureObj.def || 0) - 8,
        entry, result: run.result,
      };
    });
    // Bug fix (1 Jan 2027), Bug 28 follow-up: this used to assert Corrode
    // was BLOCKED while corrosion was already active -- that was the old
    // "once per target, per fight" behavior Bug 28's own description fix
    // (a84265d) explicitly replaced with "reapplying refreshes the
    // duration." The block itself (elementAbilityAvailable/
    // useElementAbility's matching gates, combat.js/pipeline.js) was
    // left in place by mistake when the description changed -- removed
    // now, so this asserts the description's real promise instead: a
    // reapply while corrosion is already active actually lands and
    // refreshes turnsLeft, rather than being refused.
    record('P1E-III-ACID-ALREADYCORRODED-01', 'Acid: reapplying while corrosion is already active (1 turn left) refreshes it back to 3, rather than being refused', () => {
      const active = runOne(useElementAbilityWrap, { element: 'acid', seq: LOW, mutate: (s) => { activeEnemySlot(s.combat).statuses.corrosion = { turnsLeft: 1, stacks: 1, appliedBy: 'player' }; } });
      const entry = active.s.combat.enemies[0].statuses.corrosion;
      const expired = runOne(useElementAbilityWrap, { element: 'acid', seq: LOW });
      return {
        pass: !/already lost whatever defenses/.test(active.result[0]) && !!entry && entry.turnsLeft === 3 && !!expired.s.combat.enemies[0].statuses.corrosion,
        activeResult: active.result, refreshedEntry: entry, expiredEntry: expired.s.combat.enemies[0].statuses.corrosion,
      };
    });
    checkParity('P1E-III-FORCE-01', 'Force (Concuss): a hit applies the "stagger" status (-8 Defense/-15 Speed, 2 turns) instead of the old action-loss stun -- Mage Ability Trees doc', useElementAbilityWrap, { element: 'force', seq: LOW });
    checkParity('P1E-III-TRANSPORT-01', 'Transportation (Blink): a hit applies its own 1.3x multiplier', useElementAbilityWrap, { element: 'transportation', seq: LOW });
    checkParity('P1E-III-AIR-01', 'Air (Windcut): a hit grants a flat +10 Agility buff for 1 round instead of the old 2-turn evasion window -- Mage Ability Trees doc', useElementAbilityWrap, { element: 'air', seq: LOW });

    // ============ Shared purity fixes (checked once, via fire) ============
    checkParity('P1E-III-BANKEDDEF-01', "Fire: the enemy's banked Brace/Guarded Strike Defense is peeked and consumed exactly once", useElementAbilityWrap, {
      element: 'fire', seq: LOW, mutate: (s, creature) => { creature.braceBonusDef = 3; creature.guardedStrikeBonusDef = 2; },
    });
    checkParity('P1E-III-SIEGECORPS-01', "Fire: Siege Corps' charge purity fix produces the identical roll (an element cast is always the spell branch, so this never actually fires -- but must still produce identical output either way)", useElementAbilityWrap, {
      element: 'fire', seq: LOW, mutate: (s) => { modifierStateFor(s, 'player', 'set:Siege Corps:6', MODIFIERS['set:Siege Corps:6']).charge = 2; },
    });

    // ============ Cross-cutting (synergy / Spell Echo / kill-after-synergy ordering) ============
    checkParity('P1E-III-SYNERGY-01', 'Fire cast right after Water triggers a synergy bonus', useElementAbilityWrap, {
      element: 'fire', secondaryElement: 'water', seq: LOW, mutate: (s) => { s.combat.player.lastElementUsed = 'water'; },
    });
    checkParity('P1E-III-SPELLECHO-01', 'Spell Echo repeats the cast at half power after a non-kill hit', useElementAbilityWrap, {
      element: 'fire', seq: LOW, effects: ['spell_echo'],
      mutate: (s, creature) => { s.combat.enemies[0].hp = 100000; s.combat.enemies[0].maxHp = 100000; },
    });
    checkParity('P1E-III-SPELLECHO-KILL-01', "Spell Echo never fires once the primary hit already killed (activeEnemySlot(state.combat).hp > 0 gate) -- with or without the effect, the outcome is identical", useElementAbilityWrap, {
      element: 'fire', seq: LOW, effects: ['spell_echo'], expectEffectMatters: false,
      mutate: (s, creature) => { s.combat.enemies[0].hp = 1; s.combat.enemies[0].maxHp = 1; },
    });

    // Step 1f-iii §4 (found while scoping audit rule P1): Spell Echo's
    // own direct `state.combat.hp -= echoDmg` write was moved onto the
    // pipeline (resolveSpellEchoOnEnemy, action.deferKillCheck), since
    // nothing in 1f-iii's own reaction work had touched it. The riskiest
    // part of that move is useElementAbilityLegacy's own unconditional
    // "if (state.combat.hp <= 0) resolveKill" check running exactly
    // ONCE no matter which hit (primary or echo) is the actual kill --
    // this scenario is the ECHO-kills case (the primary hit survives on
    // its own; P1E-III-SPELLECHO-KILL-01 above is the other case, the
    // PRIMARY hit killing and gating the echo off entirely). If
    // resolveSpellEchoOnEnemy's deferKillCheck didn't work and resolveKill
    // fired a second time, oldRun/newRun's lines (loot, flavor text) would
    // diverge and this comparison would catch it.
    (function () {
      const origRandom = Math.random;
      Math.random = () => 0.02;
      let primaryDmg;
      try {
        const probe = makeMage('fire');
        const e = probe.combat.enemies[0];
        e.hp = 100000; e.maxHp = 100000;
        const hpBefore = e.hp;
        useElementAbility(probe, 'fire'); // spell_echo not equipped on this probe -- isolates the primary hit's own damage
        primaryDmg = hpBefore - e.hp;
      } finally {
        Math.random = origRandom;
        setForcedAmbushState(null);
      }
      checkParity('P1E-III-SPELLECHO-ECHOKILL-01', "Spell Echo itself is the killing blow -- the primary hit alone survives (hp = primaryDmg + 1), the echo (0.5x) finishes it, and resolveKill still fires exactly once", useElementAbilityWrap, {
        element: 'fire', seq: LOW, effects: ['spell_echo'],
        mutate: (s, creature) => { s.combat.enemies[0].hp = primaryDmg + 1; s.combat.enemies[0].maxHp = primaryDmg + 1; },
      });
    })();

    const summary = { total: ledger.length, passed: ledger.filter((l) => l.pass).length, failed: ledger.filter((l) => !l.pass) };
    return { ledger, summary };
  }, frozenIn);

  console.log(`Step 1e-iii element ability parity: ${out.summary.passed}/${out.summary.total} passed`);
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
