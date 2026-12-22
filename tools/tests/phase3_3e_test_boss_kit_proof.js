// Combat Rebuild Phase 3, Step 3e: the proof that resolveBossTurn (the
// generic boss engine built in 3b/extended in 3c, with Dregnar's own
// bespoke resolver deleted in 3d) really is generic -- a SECOND boss
// kit, written only as data (js/data/bosskits.js's own
// BOSS_KITS.test_enrage_boss, plus js/data/enemyabilities.js/
// js/data/modifiers.js entries), with zero js/engine/ edits. This file
// is the only place that kit is ever attached to a creature: a runtime
// CLONE of the ordinary stoneback_beetle (startCombat accepts a
// literal creature object, not just a BESTIARY id -- same technique
// dregnar_stage_b_ledger.js's own freshBareDregnar already uses), with
// `.bossKit`/`.passives` set on the clone only. The real
// BESTIARY.stoneback_beetle entry is never touched.
//
// Required proof shapes (handoff): two states each with their own
// priority list, a bonus action in the second; a transition on
// hpBelowPct firing exactly once, announced next turn; a wind-up a
// stun cancels; one built-in passive as a registry entry reading boss
// state; and that removing the kit leaves the creature exactly as
// before (purely additive data).
const { chromium } = require('playwright');
const { seedPageRandom } = require('./seed_rng');

(async () => {
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const seed = await seedPageRandom(page);
  console.log(`seed: ${seed}`);
  await page.goto('http://localhost:8949/index.html');
  await page.waitForSelector('#input');

  const out = await page.evaluate(() => {
    function makeChar(level) {
      const s = new GameState();
      s.playerName = 'T';
      s.applyCreation('human', 'human_legionary', 'warrior', {});
      if (level) { s.level = level; s.recomputeStats(false); }
      return s;
    }
    function withForcedHit(fn) {
      const oc = window.attackConnects;
      window.attackConnects = () => true;
      try { return fn(); } finally { window.attackConnects = oc; }
    }
    function withForcedMiss(fn) {
      const oc = window.attackConnects;
      window.attackConnects = () => false;
      try { return fn(); } finally { window.attackConnects = oc; }
    }
    // The kitted clone: bossKit/passives set HERE, never on
    // BESTIARY.stoneback_beetle itself.
    function freshTestBoss(level) {
      const s = makeChar(level || 30);
      s.health = s.maxHealth * 1000; s.maxHealth = s.maxHealth * 1000;
      const clone = Object.assign({}, BESTIARY.stoneback_beetle);
      clone.bossKit = 'test_enrage_boss';
      clone.passives = ['test_enrage_atk_bonus'];
      startCombat(s, clone, level || 30);
      return s;
    }
    // The SAME creature, with no kit at all -- stock BESTIARY.stoneback_beetle
    // by id, exactly how any ordinary spawn reaches it.
    function freshOrdinaryBeetle(level) {
      const s = makeChar(level || 30);
      s.health = s.maxHealth * 1000; s.maxHealth = s.maxHealth * 1000;
      startCombat(s, 'stoneback_beetle', level || 30);
      return s;
    }
    // The identical CLONE technique freshTestBoss uses, minus the kit --
    // isolates exactly one variable (bossKit/passives present or not) on
    // an otherwise-identical object. startCombat routes ANY object (not
    // just a BESTIARY id string) through legacyScaledCreature regardless
    // of statsAreFinal, a scaling path stoneback_beetle's own ordinary
    // string-id spawn never takes -- comparing a kitted OBJECT clone
    // against the plain STRING-id spawn would conflate that unrelated
    // difference with the kit's own effect, so the "stats unaffected"
    // proof below compares clone-vs-clone instead.
    function freshUnkittedClone(level) {
      const s = makeChar(level || 30);
      s.health = s.maxHealth * 1000; s.maxHealth = s.maxHealth * 1000;
      const clone = Object.assign({}, BESTIARY.stoneback_beetle);
      startCombat(s, clone, level || 30);
      return s;
    }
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

    // ============ Enrage transition: fires exactly once, announced next turn ============
    record('TEST-ENRAGE-ONCE-01', 'hpBelowPct 50 fires exactly once, the turn it crosses the threshold -- state flips immediately but the enterLine is announced only on the FOLLOWING turn, and never repeats on a later turn still below 50%', () => {
      const s = freshTestBoss();
      const c = activeEnemySlot(s.combat).creatureObj;
      const e = s.combat.enemies[0];
      // Matched against the enterLine's own exact wording, not a bare
      // /enraged/i substring -- the kit's own ABILITY names ("Enraged
      // Slam"/"Enraged Claw") also contain "enraged" and would otherwise
      // collide with this check on a later turn.
      const ENTER_LINE_TEXT = 'shrieks as its wounds flare';
      const r1 = withForcedMiss(() => resolveEnemyAction(s, c, 2, 0)); // full HP, stays calm
      const calmAfterT1 = e.bossState.state === 'calm' && !r1.lines.some((l) => l.includes(ENTER_LINE_TEXT));
      e.hp = Math.floor(e.maxHp * 0.4); // crosses the 50% threshold
      const r2 = withForcedMiss(() => resolveEnemyAction(s, c, 2, 0));
      const flippedImmediately = e.bossState.state === 'enraged';
      const deferredThisTurn = !r2.lines.some((l) => l.includes(ENTER_LINE_TEXT)); // enterLine not pushed yet
      const r3 = withForcedMiss(() => resolveEnemyAction(s, c, 2, 0));
      const announcedNextTurn = r3.lines.some((l) => l.includes(ENTER_LINE_TEXT));
      e.hp = Math.floor(e.maxHp * 0.1); // still below 50% -- must NOT re-fire
      const r4 = withForcedMiss(() => resolveEnemyAction(s, c, 2, 0));
      const neverRepeats = !r4.lines.some((l) => l.includes(ENTER_LINE_TEXT)) && e.bossState.state === 'enraged';
      return {
        pass: calmAfterT1 && flippedImmediately && deferredThisTurn && announcedNextTurn && neverRepeats,
        calmAfterT1, flippedImmediately, deferredThisTurn, announcedNextTurn, neverRepeats,
        r2lines: r2.lines, r3lines: r3.lines, r4lines: r4.lines,
      };
    });

    // ============ Two states, each with their own priority list + a bonus action in the second ============
    record('TEST-BONUS-LIST-01', "the enraged state's own bonus slot picks from its OWN priority list (test_enrage_bonus_strike), never the normal slot's list, and consumes its own cooldown independently", () => {
      const s = freshTestBoss();
      const c = activeEnemySlot(s.combat).creatureObj;
      const e = s.combat.enemies[0];
      e.bossState = { state: 'enraged', turnsInState: 0, announcePending: false, pendingWindup: null, pendingEnterLine: null };
      e.abilityCooldowns = { test_enrage_slam: 99, test_enrage_normal_claw: 99 }; // force the normal slot to a plain basic attack
      const r = withForcedHit(() => resolveEnemyAction(s, c, 2, 0));
      const bonusAnnounced = r.lines.some((l) => l.includes('lashes out again in its fury'));
      const bonusConsumedOwnCooldown = (e.abilityCooldowns.test_enrage_bonus_strike || 0) > 0;
      return { pass: bonusAnnounced && bonusConsumedOwnCooldown, bonusAnnounced, bonusConsumedOwnCooldown, lines: r.lines, cooldowns: e.abilityCooldowns };
    });
    record('TEST-CALM-OWN-LIST-01', "the calm state's own normal slot picks from ITS priority list (test_calm_bite/test_calm_claw), never anything from the enraged state's lists", () => {
      const s = freshTestBoss();
      const c = activeEnemySlot(s.combat).creatureObj;
      const e = s.combat.enemies[0];
      withForcedHit(() => resolveEnemyAction(s, c, 2, 0));
      const usedOnlyCalmAbilities = ('test_calm_bite' in e.abilityCooldowns) || ('test_calm_claw' in e.abilityCooldowns);
      const neverTouchedEnragedAbilities = !('test_enrage_slam' in e.abilityCooldowns) && !('test_enrage_normal_claw' in e.abilityCooldowns) && !('test_enrage_bonus_strike' in e.abilityCooldowns);
      return { pass: usedOnlyCalmAbilities && neverTouchedEnragedAbilities, usedOnlyCalmAbilities, neverTouchedEnragedAbilities, cooldowns: e.abilityCooldowns };
    });

    // ============ Wind-up: resolves on the next main action, or a stun cancels it ============
    record('TEST-WINDUP-RESOLVE-01', 'test_enrage_slam winds up (no damage, telegraph line) on one turn and resolves (damage, "crashes down" line) on the very next main action', () => {
      const s = freshTestBoss();
      const c = activeEnemySlot(s.combat).creatureObj;
      const e = s.combat.enemies[0];
      e.bossState = { state: 'enraged', turnsInState: 0, announcePending: false, pendingWindup: null, pendingEnterLine: null };
      e.abilityCooldowns = {};
      // Not checked here: r1.damage. The SAME turn's own bonus slot
      // (enraged has one, unlike the state Dregnar's own Judgment winds
      // up from) still acts and still deals its own damage, which
      // overwrites the turn's reported `damage` field after the
      // wind-up's own null -- documented, correct resolveBossTurn
      // behavior (the LAST non-null slot's damage wins), not something
      // this test needs to isolate; pendingWindup + the telegraph line
      // are the real proof the wind-up itself dealt no damage.
      const r1 = withForcedMiss(() => resolveEnemyAction(s, c, 2, 0)); // wind-up
      const woundUp = e.bossState.pendingWindup === 'test_enrage_slam' && r1.lines.some((l) => l.includes('Enraged Slam, coming down next'));
      const r2 = withForcedHit(() => resolveEnemyAction(s, c, 2, 0)); // resolution
      const resolved = r2.damage > 0 && e.bossState.pendingWindup == null && r2.lines.some((l) => l.includes('Enraged Slam crashes down'));
      return { pass: woundUp && resolved, woundUp, resolved, r1lines: r1.lines, r2lines: r2.lines, r2damage: r2.damage };
    });
    record('TEST-WINDUP-STUNCANCEL-01', 'a stun consuming the normal slot that would have resolved a pending wind-up cancels it outright -- cooldown started, not left pending', () => {
      const s = freshTestBoss();
      const c = activeEnemySlot(s.combat).creatureObj;
      const e = s.combat.enemies[0];
      e.bossState = { state: 'enraged', turnsInState: 1, announcePending: false, pendingWindup: 'test_enrage_slam', pendingEnterLine: null };
      e.abilityCooldowns = {};
      // Enemy status system spec v0.2 step 2: enemyStunCharges moved into
      // e.statuses.stunned (same shape consumeEnemyStunCharge expects).
      e.statuses.stunned = { turnsLeft: 1, stacks: 1, appliedBy: 'player' };
      const r = withForcedMiss(() => resolveEnemyAction(s, c, 2, 0));
      const cancelled = e.bossState.pendingWindup == null && r.lines.some((l) => l.includes('Enraged Slam never lands'));
      const cooldownStarted = (e.abilityCooldowns.test_enrage_slam || 0) > 0;
      return { pass: cancelled && cooldownStarted, cancelled, cooldownStarted, lines: r.lines, cooldowns: e.abilityCooldowns };
    });

    // ============ Built-in passive as a registry entry, reading boss state ============
    record('TEST-PASSIVE-ENRAGED-ONLY-01', 'Test Enrage Fury (+3 Attack) applies only while the boss state is "enraged" -- not on the transition turn itself (the toggle only refreshes at the START of a turn, before that turn\'s own transition can flip the state), and not at all while calm', () => {
      const s = freshTestBoss();
      const c = activeEnemySlot(s.combat).creatureObj;
      const e = s.combat.enemies[0];
      const baseline = effectiveEnemyAtk(s, c);
      const r1 = withForcedMiss(() => resolveEnemyAction(s, c, 2, 0));
      const stillBaselineWhileCalm = effectiveEnemyAtk(s, c) === baseline;
      e.hp = Math.floor(e.maxHp * 0.4); // crosses the threshold
      const r2 = withForcedMiss(() => resolveEnemyAction(s, c, 2, 0)); // state flips to 'enraged' at the END of this very call
      const notYetOnTransitionTurn = effectiveEnemyAtk(s, c) === baseline;
      const r3 = withForcedMiss(() => resolveEnemyAction(s, c, 2, 0)); // turn.start now sees state === 'enraged' already
      const plusThreeOnceEnraged = effectiveEnemyAtk(s, c) === baseline + 3;
      return {
        pass: stillBaselineWhileCalm && notYetOnTransitionTurn && plusThreeOnceEnraged,
        baseline, stillBaselineWhileCalm, notYetOnTransitionTurn, plusThreeOnceEnraged,
        atkDuringTransitionTurn: effectiveEnemyAtk(s, c),
      };
    });

    // ============ Purely additive: removing the kit changes nothing ============
    record('TEST-KIT-ADDITIVE-01', 'adding bossKit/passives to the clone changes none of its computed combat stats (clone-vs-clone, same object shape, same startCombat path -- isolates the kit itself as the only variable) -- and an ORDINARY stoneback_beetle spawned the REAL way (by id, exactly as any live encounter does) never creates e.bossState and never sees bossKit, dispatching through the same plain-basic-attack path it always has', () => {
      const sUnkitted = freshUnkittedClone();
      const unkittedSlot = activeEnemySlot(sUnkitted.combat);
      const sKitted = freshTestBoss();
      const kittedSlot = activeEnemySlot(sKitted.combat);
      const statsMatch = unkittedSlot.creatureObj.atk === kittedSlot.creatureObj.atk && unkittedSlot.creatureObj.def === kittedSlot.creatureObj.def && unkittedSlot.maxHp === kittedSlot.maxHp;
      const sOrdinary = freshOrdinaryBeetle();
      const cOrdinary = activeEnemySlot(sOrdinary.combat).creatureObj;
      const eOrdinary = sOrdinary.combat.enemies[0];
      const noKit = cOrdinary.bossKit === undefined && !BOSS_KITS[cOrdinary.bossKit];
      const r = withForcedHit(() => resolveEnemyAction(sOrdinary, cOrdinary, 2, 0));
      const neverCreatedBossState = eOrdinary.bossState === undefined;
      const ordinaryBasicAttack = r.damage > 0; // no actives at all on this creature -> falls straight to a basic attack
      return {
        pass: statsMatch && noKit && neverCreatedBossState && ordinaryBasicAttack,
        statsMatch, noKit, neverCreatedBossState, ordinaryBasicAttack, damage: r.damage,
        unkittedAtk: unkittedSlot.creatureObj.atk, kittedAtk: kittedSlot.creatureObj.atk,
      };
    });

    const summary = { total: ledger.length, passed: ledger.filter((l) => l.pass).length, failed: ledger.filter((l) => !l.pass) };
    return { ledger, summary };
  });

  console.log(`Phase 3 3e Test Boss Kit Proof: ${out.summary.passed}/${out.summary.total} passed`);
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
