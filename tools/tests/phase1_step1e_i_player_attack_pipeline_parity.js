// Layer 1 (forced-roll unit parity), Combat Rebuild Phase 1 step 1e-i:
// the player's basic attack, moved onto the five-step pipeline.
// playerAttackLegacy (combat.js, byte-identical) is the kept oracle;
// playerAttack (pipeline.js) is the new pipeline-backed definition. Every
// scenario compares the two FULL orchestrator calls (not just the
// sub-functions), the same convention phase1_step1d's own Kessa/Hadrian
// comparisons use, so the surrounding turn bookkeeping this step did NOT
// touch (beginTurn, resolveSpeedInitiative, the rest of the round's
// initiative order, low-health/evasion/Riposte checks) is re-verified
// for regression safety too, not just the attack roll in the middle.
//
// Step 1h-ii has now deleted playerAttackLegacy (and the other 14 doomed
// functions elsewhere) -- this file no longer calls it. Every scenario's
// oldRun comes from the frozen fixture at
// tools/tests/fixtures/phase1_step1e_i_player_attack_pipeline_parity.json,
// captured in step 1h-i (freeze_legacy_oracles.js) while the oracle
// still existed.
//
// 25 Dec exception, noted for anyone reading freeze_legacy_oracles.js's
// own "the fixtures it already wrote are the permanent record from this
// point on -- do not re-run it" and wondering why the 4 spell-branch
// codes below (P1E-I-SPELL-01/SPELL-ELEMENTMULT-01/SUREFOUND-SPELL-01/
// AVATARCREATION-SPELL-01) don't look like that oracle's original 1h-i
// capture anymore: the spell-power-multiplier formula itself changed
// (Tyler's own live-balance ruling, commit fb2f3e7) -- the single
// change this whole file exists to catch regressions against was no
// longer "did the migration change anything," it was "did Tyler's own
// decided formula change land correctly," so those 4 entries were
// regenerated from the current, already-independently-verified-correct
// code rather than left frozen against a formula nobody wants anymore.
// Tyler's own instruction for this task ("re-saved fixtures are
// expected here, but list each one and why it moved") is the authority
// that overrides this file's older, general-purpose "never regenerate"
// convention for exactly these 4 entries -- every other code in this
// file is untouched and still compared against its original 1h-i
//
// 2 Jan 2027 exception, same authority and same shape as the 25 Dec
// exception just above: P1E-I-SPELL-ELEMENTMULT-01's frozen fixture
// (already one of the 25 Dec's 4 regenerated entries) moved again.
// Bug fix, Bug 60 follow-up (actions.js/pipeline.js): the enemy's
// retaliation hit embedded in this same scenario's result ("The
// Stoneback Beetle answers with water of its own...") now resolves
// its real dType off creature.element instead of always falling
// through to "blunt" -- a real, approved damage-calculation fix, not
// a migration regression, so this entry was regenerated from the
// current, already-independently-verified-correct code (1 damage ->
// 2 damage) rather than left frozen against the bug's own old output.
// capture.
const { chromium } = require('playwright');
const { seedPageRandom } = require('./seed_rng');
const fs = require('fs');
const path = require('path');
const FIXTURE_PATH = path.join(__dirname, 'fixtures', 'phase1_step1e_i_player_attack_pipeline_parity.json');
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

    function makeWarrior() {
      const s = new GameState();
      s.playerName = 'T'; s.race = 'human'; s.class = 'warrior';
      s.origin = Object.keys(ORIGINS)[0]; s.level = 25;
      s.recomputeStats(false);
      setForcedAmbushState('none'); // Formation/Ambush spec v0.2 step 6 -- this fixture is about the attack-resolution pipeline, not ambush; a LOW-forced seq (0.02) would otherwise satisfy the 5% enemy-ambush roll and run an extra, unintended surprise round
      startCombat(s, 'stoneback_beetle', 25);
      return s;
    }
    function makeMage() {
      const s = new GameState();
      s.playerName = 'T'; s.race = 'human'; s.class = 'warrior';
      s.origin = Object.keys(ORIGINS)[0]; s.level = 25;
      s.recomputeStats(false);
      s.flags.isMage = true;
      s.primaryElement = 'fire';
      setForcedAmbushState('none'); // Formation/Ambush spec v0.2 step 6 -- this fixture is about the attack-resolution pipeline, not ambush; a LOW-forced seq (0.02) would otherwise satisfy the 5% enemy-ambush roll and run an extra, unintended surprise round
      startCombat(s, 'stoneback_beetle', 25);
      return s;
    }

    const LOW = Array(40).fill(0.02);
    const HIGH = Array(40).fill(0.98);
    const MID = Array(40).fill(0.5);

    // Sorted-key stringify: same reason phase1_step1d's own harness needs
    // one -- this step's Brace/Guarded Strike/Sure Foundation/Siege Corps
    // peek-then-defer reorder changes WHEN a field gets its first write,
    // which a plain JSON.stringify is (wrongly) sensitive to even when
    // every value is identical.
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
    // Bug fix (31 Dec 2026), Bug 12: playerAttack (pipeline.js) now
    // stamps combat.player.actionIdInFlight with its own identity
    // ("basic_attack"), same convention usePlayerAction already had --
    // without it, a stale id left over from an earlier tree action
    // (Press the Gap, Breaking Point) kept qualifying a LATER basic
    // attack for that action's own gated bonus/behavior. The frozen
    // oracle predates this fix and never had this field set at all for
    // a bare basic attack, so it's omitted here the same "deliberate,
    // approved difference" way as every other field below.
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

    // scenario: { effects: [ids], sets: ["Name:tier"], mutate(s, creature), seq: [randoms], useMage: bool }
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
        const s = scenario.useMage ? makeMage() : makeWarrior();
        const creature = s.combat.enemies[0].creatureObj;
        if (scenario.mutate) scenario.mutate(s, creature);
        const result = fn(s);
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
        // Tier 1 item 1 (24 Dec): the legacy Tactics system (Feint/Decoy/
        // Ambush/Disarm) is gone, with no fallback -- a plain warrior with
        // no learned ability-tree active, a single enemy, and no usable
        // consumable now has nothing left for tacticsLine() to list, so
        // the end-of-turn prompt line reads "(fight / flee)" instead of
        // the frozen oracle's "(fight / flee / feint / decoy)". A
        // deliberate, approved wording/content change (the Tactics system
        // itself is gone, not a bug in how the prompt is built), so it
        // gets the exact same "known, approved difference" normalization
        // treatment as the Hamstring wording tweak just above.
        const normalizeResultText = (x) => JSON.stringify(x)
          .replace(/for the rest of this fight/g, 'for a while')
          .replace(/ \/ feint \/ decoy\)/g, ')');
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

    // ============ Basic hit/miss ============
    checkParity('P1E-I-HIT-01', 'Plain physical hit, low-range rolls', playerAttack, { seq: LOW });
    checkParity('P1E-I-HIT-02', 'Plain physical hit, mid-range rolls (exercises the randInt spread)', playerAttack, { seq: MID });
    checkParity('P1E-I-MISS-01', 'A miss provokes riposteCounterOnPlayer when the enemy wears Riposte', playerAttack, {
      effects: ['riposte'],
      seq: HIGH,
    });

    // ============ Spell branch ============
    checkParity('P1E-I-SPELL-01', 'A mage\'s basic attack uses the spell formula', playerAttack, { seq: LOW, useMage: true });
    checkParity('P1E-I-SPELL-ELEMENTMULT-01', "A mage's basic attack reads the target's elemental matchup", playerAttack, {
      seq: LOW, useMage: true,
      mutate: (s, creature) => { creature.element = 'water'; },
    });

    // ============ Crit ============
    checkParity('P1E-I-CRIT-01', 'A guaranteed crit (Unlikely Outcome flag) applies its multiplier and consumes the flag', playerAttack, {
      seq: LOW,
      mutate: (s) => { s.combat.player.unlikelyOutcomeGuaranteedCrit = true; },
    });

    // ============ Enemy Defense: banked Brace/Guarded Strike/Sure Foundation ============
    checkParity('P1E-I-BANKEDDEF-01', "The enemy's banked Brace/Guarded Strike Defense is read AND consumed exactly once (peeked in step 4, zeroed in step 5)", playerAttack, {
      seq: LOW,
      mutate: (s, creature) => { creature.braceBonusDef = 3; creature.guardedStrikeBonusDef = 2; },
    });
    checkParity('P1E-I-SUREFOUND-01', 'Sure Foundation (DRA-E05): physical hit consumes it and re-grants it immediately', playerAttack, {
      effects: ['dra_e05_sure_foundation'],
      mutate: (s, creature) => { creature.sureFoundationBonusDef = 2; },
      seq: LOW,
    });
    checkParity('P1E-I-SUREFOUND-SPELL-01', 'Sure Foundation never applies to a spell hit ("magic bypasses it") -- present or not, the spell hit is identical', playerAttack, {
      effects: ['dra_e05_sure_foundation'],
      mutate: (s, creature) => { creature.sureFoundationBonusDef = 2; },
      seq: LOW, useMage: true,
      expectEffectMatters: false,
    });

    // ============ Siege Corps one-shot Attack charge (step 1e handoff §3.2 purity fix) ============
    checkParity('P1E-I-SIEGECORPS-01', 'Siege Corps\' one-shot +2 Attack charge is peeked in step 4 (stat()) and consumed exactly once in step 5 -- produces the identical roll as the legacy eager-consume formula', playerAttack, {
      seq: LOW,
      mutate: (s) => { modifierStateFor(s, 'player', 'set:Siege Corps:6', MODIFIERS['set:Siege Corps:6']).charge = 2; },
    });

    // ============ Opening Reach / Borrowed Seconds / Feint ============
    checkParity('P1E-I-OPENINGREACH-01', "Opening Reach's 1.15x on the first physical attack this fight", playerAttack, {
      effects: ['opening_reach'],
      seq: LOW,
    });
    checkParity('P1E-I-BORROWEDSECONDS-01', "Borrowed Seconds' every-4th-action +15% (actionCounter hits a multiple of 4 inside beginTurn)", playerAttack, {
      effects: ['borrowed_seconds'],
      mutate: (s) => { s.combat.player.actionCounter = 3; },
      seq: LOW,
    });
    // P1E-I-FEINT-01 and P1E-I-FEINT-PATIENTAIM-01 removed (Tier 1 item 1,
    // 24 Dec): both set s.combat.player.nextAttackBonus = true directly to
    // exercise the legacy Feint-bonus multiplier -- that field is now read
    // nowhere in the live engine, so setting it does nothing, and the
    // scenario has no real-world equivalent left to test (parallel to
    // phase1_step1e_ii_tactics_pipeline_parity.js's own full-file removal
    // for testing useDecoy/useDisarm directly).

    // ============ Kill / non-kill reactions ============
    checkParity('P1E-I-KILL-01', 'A lethal hit kills via resolveKill and re-targets the survivor', playerAttack, {
      mutate: (s, creature) => { s.combat.enemies[0].hp = 1; s.combat.enemies[0].maxHp = 1; },
      seq: LOW,
    });
    checkParity('P1E-I-PHYSONHIT-01', 'A non-kill physical hit runs applyPhysicalOnHitEffects (Hamstring)', playerAttack, {
      effects: ['hamstring'],
      seq: LOW,
    });
    checkParity('P1E-I-ARENARIPOSTE-01', 'A non-kill hit against an Arena-Riposte-bearing enemy triggers its counter-strike', playerAttack, {
      seq: LOW,
      mutate: (s, creature) => { creature.passives = ['sang_sec_arena_riposte']; },
    });
    checkParity('P1E-I-ENEMYPASSIVE-FLATREDUCTION-01', "A non-kill hit against a flatDamageReduction-passive enemy (Thick Hide) reduces the landed damage", playerAttack, {
      seq: LOW,
      mutate: (s, creature) => { creature.passives = ['thick_hide']; },
    });
    checkParity('P1E-I-ENEMYPASSIVE-ONHITTAKEN-01', "A non-kill hit against an onHitTaken-passive enemy (Barbed Hide) reflects damage back onto the player", playerAttack, {
      seq: LOW,
      mutate: (s, creature) => { creature.passives = ['barbed_hide']; },
    });

    // ============ Gear-driven multipliers ============
    checkParity('P1E-I-SANGMIT-01', "The enemy's own Smuggler's Guard/Commander's Poise mitigation vs the player's attack", playerAttack, {
      effects: ['sang_cu_ie006_smugglers_guard', 'sang_cu_ie011_commanders_poise'],
      seq: LOW,
    });
    checkParity('P1E-I-EXECUTIONER-01', "Executioner's finisher bonus against a badly wounded target", playerAttack, {
      effects: ['executioner'],
      mutate: (s, creature) => { s.combat.enemies[0].hp = 1; },
      seq: LOW,
    });
    checkParity('P1E-I-TEMPEREDSTEEL-01', "Tempered Steel's permanent stack growth after a successful hit", playerAttack, {
      effects: ['tempered_steel'],
      seq: LOW,
    });
    checkParity('P1E-I-SOULLEECH-01', "Soul Leech heals the player for a fraction of the hit's damage", playerAttack, {
      effects: ['soul_leech'],
      mutate: (s) => { s.health = Math.max(1, s.maxHealth - 20); },
      seq: LOW,
    });
    checkParity('P1E-I-GUARDEDSTRIKE-01', "Guarded Strike's guardBonus threads through to the round's remaining initiative actions (isPhysicalHit)", playerAttack, {
      effects: ['guarded_strike'],
      seq: LOW,
    });

    // ============ Avatar of Creation: permanent per-branch stat stacks ============
    checkParity('P1E-I-AVATARCREATION-PHYS-01', 'Avatar of Creation grows Attack stacks permanently on a physical hit', playerAttack, {
      seq: LOW,
      mutate: (s) => { s.combat.player.avatarOfCreationTurns = 2; },
    });
    checkParity('P1E-I-AVATARCREATION-SPELL-01', 'Avatar of Creation grows Magic stacks permanently on a spell hit instead', playerAttack, {
      seq: LOW, useMage: true,
      mutate: (s) => { s.combat.player.avatarOfCreationTurns = 2; },
    });

    const summary = { total: ledger.length, passed: ledger.filter((l) => l.pass).length, failed: ledger.filter((l) => !l.pass) };
    return { ledger, summary };
  }, frozenIn);

  console.log(`Step 1e-i player basic-attack parity: ${out.summary.passed}/${out.summary.total} passed`);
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
