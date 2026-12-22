// Combat Rebuild Phase 3, Step 3b/3d: side-by-side parity between
// Dregnar's old, bespoke state machine and resolveBossTurn (the new,
// generic, BOSS_KITS-data-driven engine that resolveEnemyAction
// actually dispatches to in the live game). Each scenario runs the
// SAME seed and loadout through both, on two completely separate
// GameState sandboxes, and compares every turn: the lines array, the
// damage, HP on both sides, cooldowns, stun charges, the state
// machine's own position (translated between the two field shapes --
// draState/draStateTurns/draJudgmentPending on the old side,
// e.bossState.{state,turnsInState,pendingWindup} on the new one -- see
// forceBossState/readBossState below), and the P01/P02/P03 fields.
//
// Step 3d: resolveDregnarAction/resolveDregnarAttempt/
// dregnarResolveDamagingAttempt/dregnarAbilityEligible/DRA_*_PRIORITY
// are DELETED from js/engine/combat.js -- this file no longer calls any
// of them in normal (non-FREEZE) runs. FREEZE_LEGACY_ORACLES=1 was run
// ONCE, before the deletion, to capture every runParity scenario's own
// per-turn old-side output ({lines, damage, snap}) into
// tools/tests/fixtures/dregnar_golden_turns.json (same idiom
// phase1_step1b_pipeline_parity.js already established for its own
// resolveEnemyRetaliation). Normal runs now compare resolveBossTurn
// against those stored frames instead of a live call -- the "old"
// GameState sandbox (oldS/oldE/oldC) still gets built and still
// receives every setup()/forceBossState() write, just never resolves
// an action through it, so this file's own per-scenario setup
// vocabulary didn't need to change.
//
// Covers everything dregnar_stage_a_ledger.js/dregnar_stage_b_ledger.js/
// phase1_step1g_i_dregnar_targeting_parity.js cover (state cadence,
// Judgment wind-up/resolve/extension/force-cancel, priority order, the
// 5 actives, P01/P02/P03, ordinary-creature non-interference, ally
// targeting), plus the 5 cases the handoff calls out by name: a wind-up
// still pending at turn 2 (extended to 3), a stun on the normal slot
// during a pending wind-up (cancellation), a stun on the bonus slot,
// P03 triggering mid-fight, and a downed player during the bonus action.
const { chromium } = require('playwright');
const { seedPageRandom } = require('./seed_rng');
const fs = require('fs');
const path = require('path');
const FREEZE = process.env.FREEZE_LEGACY_ORACLES === '1';
const FIXTURE_PATH = path.join(__dirname, 'fixtures', 'dregnar_golden_turns.json');
const frozenIn = FREEZE ? {} : JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8'));

(async () => {
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const seed = await seedPageRandom(page);
  console.log(`seed: ${seed}`);
  await page.goto('http://localhost:8949/index.html');
  await page.waitForSelector('#input');

  const out = await page.evaluate(({ FREEZE, frozenIn }) => {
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
    // Same cycling-fixed-sequence idiom phase1_step1b_pipeline_parity.js
    // already established (its own runOne) -- resets to the sequence's
    // own start for THIS one call, so feeding the identical seq to the
    // old and new call of the same turn guarantees identical draws
    // regardless of how many either side's own code happens to consume.
    function withSeq(seq, fn) {
      const orig = Math.random;
      let i = 0;
      Math.random = () => seq[i++ % seq.length];
      try { return fn(); } finally { Math.random = orig; }
    }
    const DEFAULT_SEQ = [0.12, 0.88, 0.34, 0.66, 0.5, 0.21, 0.79, 0.43, 0.57, 0.08, 0.92];

    function freshPair(level) {
      function build() {
        const s = makeChar(level || 60);
        s.health = s.maxHealth * 1000; s.maxHealth = s.maxHealth * 1000; // effectively unkillable, same convention as the existing Dregnar ledgers
        startCombat(s, 'dregnar_ashvein', 30);
        return s;
      }
      const oldS = build(), newS = build();
      return {
        oldS, newS,
        oldE: oldS.combat.enemies[0], newE: newS.combat.enemies[0],
        oldC: oldS.combat.enemies[0].creatureObj, newC: newS.combat.enemies[0].creatureObj,
      };
    }
    // Translates one logical boss-state position into each side's own
    // field shape -- the ONE place old-vs-new field-name translation
    // lives, so every scenario below reads/writes it in pure, shared
    // vocabulary (state/turnsInState/pendingWindup) regardless of which
    // side it's touching.
    function forceBossState(e, mode, spec) {
      if (mode === 'old') {
        e.draState = spec.state;
        e.draStateTurns = spec.turnsInState;
        e.draJudgmentPending = spec.pendingWindup === 'dra_judgment';
      } else {
        e.bossState = e.bossState || {};
        e.bossState.state = spec.state;
        e.bossState.turnsInState = spec.turnsInState;
        e.bossState.pendingWindup = spec.pendingWindup || null;
      }
    }
    function readBossState(e, mode) {
      return mode === 'old'
        ? { state: e.draState, turnsInState: e.draStateTurns, pendingWindup: e.draJudgmentPending ? 'dra_judgment' : null }
        : { state: e.bossState.state, turnsInState: e.bossState.turnsInState, pendingWindup: e.bossState.pendingWindup || null };
    }
    // Phase 3 3c moved DRA-P03/pending-Accuracy off the enemy slot (e.
    // draP03Used/Charges/TurnsLeft, e.draPendingAcc/draPendingAccTurnsLeft)
    // onto the NEW side's own registry holderState (creatureObj.
    // modifierState["passive:dra_p03_first_swords_resolve" |
    // "dra_pending_accuracy"]) -- the OLD resolver's own fields are
    // untouched (resolveDregnarAction/resolveDregnarAttempt still write
    // them directly), so both forcing and reading need the same kind of
    // per-side translation forceBossState/readBossState already do for
    // the state machine. readState() is the shared "read whichever side
    // actually owns this value" helper; forceP03/forcePendingAccuracy
    // seed each side's own real mechanism from one shared vocabulary.
    function readState(creatureObj, key) {
      return (creatureObj.modifierState && creatureObj.modifierState[key]) || {};
    }
    function forceP03(e, c, mode, spec) {
      if (mode === 'old') {
        e.draP03Used = spec.used; e.draP03Charges = spec.charges; e.draP03TurnsLeft = spec.ticks;
      } else {
        c.modifierState = c.modifierState || {};
        c.modifierState['passive:dra_p03_first_swords_resolve'] = { used: spec.used, charges: spec.charges, ticks: spec.ticks, active: false };
      }
    }
    function readP03(e, c, mode) {
      return mode === 'old'
        ? { used: !!e.draP03Used, charges: e.draP03Charges || 0, ticks: e.draP03TurnsLeft || 0 }
        : (() => { const st = readState(c, 'passive:dra_p03_first_swords_resolve'); return { used: !!st.used, charges: st.charges || 0, ticks: st.ticks || 0 }; })();
    }
    function readPendingAccuracy(e, c, mode) {
      return mode === 'old'
        ? { bonus: e.draPendingAcc || 0, ticks: e.draPendingAccTurnsLeft || 0 }
        : (() => { const st = readState(c, 'dra_pending_accuracy'); return { bonus: st.bonus || 0, ticks: st.ticks || 0 }; })();
    }
    function snapshot(s, e, c, mode) {
      return {
        // Enemy status system spec v0.2 step 2: enemyStunCharges moved
        // into e.statuses.stunned.stacks (same counter, new home) -- read
        // it there so this stays DATA-equivalent to the frozen fixture's
        // own recorded charge counts.
        hp: e.hp, maxHp: e.maxHp, stun: (e.statuses && e.statuses.stunned && e.statuses.stunned.stacks) || 0,
        cooldowns: Object.assign({}, e.abilityCooldowns),
        dmgReduction: c.dmgReduction || 0, atk: c.atk,
        playerHealth: s.health,
        pendingAccuracy: readPendingAccuracy(e, c, mode),
        p03: readP03(e, c, mode),
        boss: readBossState(e, mode),
      };
    }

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

    // Runs `turns.length` turns on a fresh old/new pair, comparing every
    // turn's full result + snapshot. Each turn is { hit: true|false,
    // seq?, setup?(s,e,c,mode) } -- setup (if given) is applied to BOTH
    // sides, in the same mode-aware vocabulary as forceBossState, right
    // before that turn's own action resolves.
    function runParity(code, description, { level, setup, turns }) {
      record(code, description, () => {
        const { oldS, newS, oldE, newE, oldC, newC } = freshPair(level);
        if (setup) { setup(oldS, oldE, oldC, 'old'); setup(newS, newE, newC, 'new'); }
        const diffs = [];
        const frames = FREEZE ? [] : frozenIn[code];
        for (let t = 0; t < turns.length; t++) {
          const spec = turns[t];
          if (spec.setup) { spec.setup(oldS, oldE, oldC, 'old'); spec.setup(newS, newE, newC, 'new'); }
          const seq = spec.seq || DEFAULT_SEQ;
          const withHitMode = spec.hit === false ? withForcedMiss : spec.hit === true ? withForcedHit : (fn) => fn();
          let oldResult, oldSnap;
          if (FREEZE) {
            // resolveDregnarAction only exists while this file still runs
            // in freeze mode, capturing its own output for the fixture --
            // deleted from js/engine/combat.js right after this is run once.
            oldResult = withHitMode(() => withSeq(seq, () => resolveDregnarAction(oldS, oldC, 2, 0)));
            oldSnap = snapshot(oldS, oldE, oldC, 'old');
            frames.push({ lines: oldResult.lines, damage: oldResult.damage, snap: oldSnap });
          } else {
            const frame = frames[t];
            oldResult = { lines: frame.lines, damage: frame.damage };
            oldSnap = frame.snap;
          }
          const newResult = withHitMode(() => withSeq(seq, () => resolveBossTurn(newS, newC, BOSS_KITS.dregnar_ashvein, 2, 0)));
          if (JSON.stringify(oldResult.lines) !== JSON.stringify(newResult.lines)) {
            diffs.push(`turn ${t + 1} lines: OLD=${JSON.stringify(oldResult.lines)} NEW=${JSON.stringify(newResult.lines)}`);
          }
          if (oldResult.damage !== newResult.damage) {
            diffs.push(`turn ${t + 1} damage: OLD=${oldResult.damage} NEW=${newResult.damage}`);
          }
          const newSnap = snapshot(newS, newE, newC, 'new');
          if (JSON.stringify(oldSnap) !== JSON.stringify(newSnap)) {
            diffs.push(`turn ${t + 1} snapshot: OLD=${JSON.stringify(oldSnap)} NEW=${JSON.stringify(newSnap)}`);
          }
        }
        if (FREEZE) frozenOut[code] = frames;
        return { pass: diffs.length === 0, diffs };
      });
    }

    // ============ Baseline: a long unforced-setup run, both hit and miss mixes ============
    runParity('P3-PAR-BASELINE-HIT-01', 'A fresh 10-turn run, every attempt forced to hit: full Water Guard -> Unbound -> Water Guard cadence, Judgment\'s own wind-up/resolve happening naturally off priority, P01/P02 banking, every active cycling through cooldown', {
      turns: Array.from({ length: 10 }, () => ({ hit: true })),
    });
    runParity('P3-PAR-BASELINE-MISS-01', 'The same 10-turn run, every attempt forced to miss instead -- confirms the miss path (no damage, no P02 bank, Barrier/self-buff lines unaffected since Barrier never rolls to hit) is identical too', {
      turns: Array.from({ length: 10 }, () => ({ hit: false })),
    });

    // ============ State cadence / priority (mirrors DRA-STATE-*, DRA-PRIORITY-*) ============
    runParity('P3-PAR-PRIORITY-WATERGUARD-01', 'Water Guard, all 3 actives off cooldown: Barrier picked turn 1, falls to Hammerfall/Frostbite as each goes on cooldown', {
      turns: [{ hit: true }, { hit: true, setup: (s, e) => { e.abilityCooldowns.dra_barrier = 99; } }, { hit: true, setup: (s, e) => { e.abilityCooldowns.dra_hammerfall = 99; } }],
    });
    runParity('P3-PAR-PRIORITY-WATERGUARD-BASIC-01', 'Water Guard, all 3 actives on cooldown: falls through to a plain basic attack', {
      setup: (s, e) => { e.abilityCooldowns = { dra_barrier: 99, dra_hammerfall: 99, dra_frostbite_brand: 99 }; },
      turns: [{ hit: true }],
    });
    runParity('P3-PAR-PRIORITY-UNBOUND-01', 'Unbound, Judgment on cooldown: normal picks Cleave over Hammerfall/Frostbite; bonus picks from its own 3-ability list, never Barrier', {
      setup: (s, e, c, mode) => { forceBossState(e, mode, { state: 'ashquench_unbound', turnsInState: 0, pendingWindup: null }); e.abilityCooldowns = { dra_judgment: 99 }; },
      turns: [{ hit: true }],
    });

    // ============ Judgment wind-up / resolve / extension / force-cancel (DRA-JUDGMENT-*) ============
    runParity('P3-PAR-JUDGMENT-WINDUP-RESOLVE-01', 'Judgment winds up (no damage, telegraph line) on one turn, resolves (damage, "falls" line) on the very next', {
      setup: (s, e, c, mode) => { forceBossState(e, mode, { state: 'ashquench_unbound', turnsInState: 0, pendingWindup: null }); e.abilityCooldowns = { dra_cleave: 99, dra_hammerfall: 99, dra_frostbite_brand: 99 }; },
      turns: [{ hit: false }, { hit: true }],
    });
    runParity('P3-PAR-JUDGMENT-EXTEND-01', 'A wind-up still pending at the normal 2-turn mark extends the state to a 3rd turn instead of transitioning (the handoff\'s own required case)', {
      setup: (s, e, c, mode) => { forceBossState(e, mode, { state: 'ashquench_unbound', turnsInState: 1, pendingWindup: null }); e.abilityCooldowns = { dra_cleave: 99, dra_hammerfall: 99, dra_frostbite_brand: 99 }; },
      turns: [{ hit: false }, { hit: true }, { hit: true }],
    });
    runParity('P3-PAR-JUDGMENT-HARDCAP-01', 'A wind-up still pending at the hard cap (3rd turn) is force-cancelled (cooldown started, state still transitions) rather than extended a 4th time', {
      setup: (s, e, c, mode) => { forceBossState(e, mode, { state: 'ashquench_unbound', turnsInState: 2, pendingWindup: 'dra_judgment' }); e.abilityCooldowns = { dra_cleave: 99, dra_hammerfall: 99, dra_frostbite_brand: 99, dra_judgment: 0 }; },
      turns: [{ hit: true }],
    });

    // ============ Stun interactions (3 of the handoff's own required cases) ============
    runParity('P3-PAR-STUN-NORMAL-01', 'A stun on the normal slot in Unbound skips only that slot -- the bonus slot, same turn, still fires', {
      setup: (s, e, c, mode) => { forceBossState(e, mode, { state: 'ashquench_unbound', turnsInState: 0, pendingWindup: null }); e.statuses.stunned = { turnsLeft: 1, stacks: 1, appliedBy: 'player' }; },
      turns: [{ hit: true }],
    });
    runParity('P3-PAR-STUN-BONUS-01', 'A stun on the bonus slot specifically (normal unaffected, 2 charges so both slots are stunned this turn) -- the handoff\'s own required "stun on the bonus slot" case', {
      setup: (s, e, c, mode) => { forceBossState(e, mode, { state: 'ashquench_unbound', turnsInState: 0, pendingWindup: null }); e.statuses.stunned = { turnsLeft: 1, stacks: 2, appliedBy: 'player' }; },
      turns: [{ hit: true }],
    });
    runParity('P3-PAR-STUN-CANCELS-JUDGMENT-01', 'A stun consuming the normal slot that would have resolved a pending Judgment cancels it outright (cooldown started, not left pending) -- the handoff\'s own required "stun during a pending wind-up" case', {
      setup: (s, e, c, mode) => { forceBossState(e, mode, { state: 'ashquench_unbound', turnsInState: 1, pendingWindup: 'dra_judgment' }); e.abilityCooldowns = {}; e.statuses.stunned = { turnsLeft: 1, stacks: 1, appliedBy: 'player' }; },
      turns: [{ hit: false }],
    });

    // ============ P01/P02/P03 (DRA-P01/P02/P03-*) ============
    runParity('P3-PAR-P01P02-01', 'Guarded Concentration (Barrier cast) banks +5 pending Accuracy; Martial Precision (a landed basic) banks the same slot; neither ever stacks past +5', {
      turns: [{ hit: true }, { hit: true, setup: (s, e) => { e.abilityCooldowns.dra_barrier = 99; e.abilityCooldowns.dra_hammerfall = 99; e.abilityCooldowns.dra_frostbite_brand = 99; } }],
    });
    runParity('P3-PAR-P03-MIDFIGHT-01', 'DRA-P03 First Sword\'s Resolve triggers mid-fight, the first time HP is observed at or below 40% -- the handoff\'s own required "P03 triggering mid-fight" case, reached naturally (HP forced down between two ordinary turns, not pre-seeded)', {
      turns: [
        { hit: true },
        { hit: true, setup: (s, e) => { e.hp = Math.floor(e.maxHp * 0.39); } },
        { hit: true },
      ],
    });
    runParity('P3-PAR-P03-EXPIRY-01', 'Unused P03 charges expire after exactly 3 normal actions', {
      setup: (s, e, c, mode) => { forceBossState(e, mode, { state: 'water_guard', turnsInState: 0, pendingWindup: null }); forceP03(e, c, mode, { used: true, charges: 2, ticks: 3 }); },
      turns: [{ hit: false }, { hit: false }, { hit: false }],
    });

    // ============ Downed player + ally, including during the bonus action ============
    // The handoff's own required "a downed player during the bonus action" case:
    // Unbound (so there IS a bonus action this turn), one alive ally, player
    // downed -- both the normal AND bonus attempt have to land on the ally.
    runParity('P3-PAR-DOWNED-BONUS-01', 'Player downed + one alive ally, in Unbound: both the normal and bonus attempt land on the ally, not the (downed) player', {
      setup: (s, e, c, mode) => {
        forceBossState(e, mode, { state: 'ashquench_unbound', turnsInState: 0, pendingWindup: null });
        s.recruitAlly('kessa');
        s.playerDowned = true;
      },
      turns: [{ hit: true }],
    });
    runParity('P3-PAR-DOWNED-BONUS-P03-01', 'Same downed-player-plus-ally Unbound turn, with a P03 charge already active -- the +3 Attack bracket still applies/un-applies around BOTH the normal and bonus attempt when they land on an ally', {
      setup: (s, e, c, mode) => {
        forceBossState(e, mode, { state: 'ashquench_unbound', turnsInState: 0, pendingWindup: null });
        forceP03(e, c, mode, { used: true, charges: 2, ticks: 3 });
        s.recruitAlly('kessa');
        s.playerDowned = true;
      },
      turns: [{ hit: true }],
    });

    // ============ Ordinary creatures: completely unaffected ============
    record('P3-PAR-ORDINARY-UNAFFECTED-01', 'A non-boss creature with actives still goes through resolveEnemyActiveAbility, never resolveBossTurn -- bossKit is undefined, so the new dispatch check (creatureObj.bossKit && BOSS_KITS[...]) never even looks at it', () => {
      const s = makeChar(21);
      startCombat(s, 'desert_tribal_fighter', 21);
      const c = activeEnemySlot(s.combat).creatureObj;
      c.actives = ['opportunistic_strike']; c.passives = [];
      const ctx = resolveEnemyActiveAbility(s, c);
      return { pass: ctx !== null && ctx.id === 'opportunistic_strike' && c.bossKit === undefined, ctxId: ctx && ctx.id, bossKit: c.bossKit };
    });

    const summary = { total: ledger.length, passed: ledger.filter((l) => l.pass).length, failed: ledger.filter((l) => !l.pass) };
    return { ledger, summary, frozenOut };
  }, { FREEZE, frozenIn });

  if (FREEZE) {
    fs.mkdirSync(path.dirname(FIXTURE_PATH), { recursive: true });
    fs.writeFileSync(FIXTURE_PATH, JSON.stringify(out.frozenOut, null, 2) + '\n');
    console.log(`Froze ${Object.keys(out.frozenOut).length} scenario(s) to ${FIXTURE_PATH}`);
    await browser.close();
    process.exit(0);
  }

  console.log(`Phase 3 Boss Kit Parity: ${out.summary.passed}/${out.summary.total} passed`);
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
