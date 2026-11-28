// R1 close-out (28 Nov, Tyler's own correction): Vanguard Momentum
// (Contract Hunter 6pc) was wrongly described/implemented as
// persisting ACROSS FIGHTS (state.flags.vanguardMomentumStacks,
// decaying only on a `rest` command) -- every other per-fight stack
// effect in this engine (Work Refines, Every Choice Matters, Queen
// Carapace, ...) is fight-scoped, and Tyler's own ruling is that this
// one should be too. Moved onto the same in-combat
// modifierStateHost(holder, role).vanguardMomentumStacks storage every
// other permanent-per-fight stack uses, read by computeEffectivePlayerAtk
// (combat.js) instead of recomputeStats's own state.atk formula
// (state.js) -- the flags field and its recomputeStats(true) calls are
// gone entirely, along with the now-dead decay-on-rest block
// (parser.js's performRest).
// NOT generalized to ally this slice: resolveKill (combat.js)
// dispatches onKill/onKillLate with role:'player' HARDCODED regardless
// of who actually landed the blow (an ally's own kill still routes
// through the same call, pipeline.js:988) -- widening holders here
// would be structurally inert without first threading the real
// killer's identity through resolveKill's own 11 call sites, out of
// scope for this fix. holders stays ['player'] only, deliberately.
// Proves: the stack still grants +1 Attack per kill up to +5
// (unchanged cap/magnitude), actually raises computeEffectivePlayerAtk;
// state.flags.vanguardMomentumStacks is never touched any more; a
// fresh fight (combat.player rebuilt from scratch) starts the stack
// back at 0 even with stacks from a PRIOR fight, proving it no longer
// survives between fights; and resting no longer needs to do anything
// for it.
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
    const ledger = [];
    function record(code, description, fn) {
      let passed = false, errors = 0, detail = null;
      try {
        const ok = fn();
        passed = ok && typeof ok === 'object' && 'pass' in ok ? !!ok.pass : !!ok;
        detail = ok;
      } catch (e) {
        errors++;
        detail = { error: e.message, stack: (e.stack || '').split('\n').slice(0, 4).join(' / ') };
      }
      ledger.push({ code, description, pass: passed && errors === 0, errors, detail });
    }
    function withSetTier(setName, tier, fn) {
      const orig = window.hasSetTier;
      window.hasSetTier = (obj, sName, t) => (sName === setName && t === tier) || orig(obj, sName, t);
      try { return fn(); } finally { window.hasSetTier = orig; }
    }
    function freshPlayer() {
      const s = new GameState();
      s.playerName = 'T'; s.race = 'human'; s.class = 'warrior';
      s.origin = Object.keys(ORIGINS)[0]; s.level = 25;
      s.recomputeStats(false);
      startCombat(s, 'stoneback_beetle', 25);
      return s;
    }

    record('R1-VANGUARDMOMENTUM-STACKS-AND-CAPS-WITHIN-ONE-FIGHT', 'Within one fight, 6 kills grant +1 Attack each up to the 5-stack cap (+5 total), raising computeEffectivePlayerAtk', () => {
      const s = withSetTier('Contract Hunter', 6, () => freshPlayer());
      const atkBefore = computeEffectivePlayerAtk(s, 0);
      for (let i = 0; i < 6; i++) {
        withSetTier('Contract Hunter', 6, () => runReactionHook('applyAndReact.onKillLate', s, 'player', { state: s, holder: s, role: 'player' }));
      }
      const atkAfter = computeEffectivePlayerAtk(s, 0);
      return { pass: s.combat.player.vanguardMomentumStacks === 5 && atkAfter === atkBefore + flatStat(5), stacks: s.combat.player.vanguardMomentumStacks, atkBefore, atkAfter };
    });

    record('R1-VANGUARDMOMENTUM-NEVER-TOUCHES-FLAGS', 'Vanguard Momentum never writes state.flags.vanguardMomentumStacks any more -- it lives entirely on combat.player', () => {
      const s = withSetTier('Contract Hunter', 6, () => freshPlayer());
      withSetTier('Contract Hunter', 6, () => runReactionHook('applyAndReact.onKillLate', s, 'player', { state: s, holder: s, role: 'player' }));
      return { pass: s.flags.vanguardMomentumStacks === undefined && s.combat.player.vanguardMomentumStacks === 1, flagsValue: s.flags.vanguardMomentumStacks, combatValue: s.combat.player.vanguardMomentumStacks };
    });

    record('R1-VANGUARDMOMENTUM-DOES-NOT-SURVIVE-A-NEW-FIGHT', 'Stacks earned in one fight do NOT carry into the next -- a fresh startCombat resets combat.player from scratch, with no rest in between', () => {
      const s = withSetTier('Contract Hunter', 6, () => freshPlayer());
      withSetTier('Contract Hunter', 6, () => {
        for (let i = 0; i < 3; i++) runReactionHook('applyAndReact.onKillLate', s, 'player', { state: s, holder: s, role: 'player' });
      });
      const stacksBeforeNewFight = s.combat.player.vanguardMomentumStacks;
      startCombat(s, 'stoneback_beetle', 25); // a brand-new fight, no rest() called in between
      return { pass: stacksBeforeNewFight === 3 && !s.combat.player.vanguardMomentumStacks, stacksBeforeNewFight, stacksAfterNewFight: s.combat.player.vanguardMomentumStacks };
    });

    record('R1-VANGUARDMOMENTUM-R1-UNRELATED-NO-R1-GATE', 'Vanguard Momentum has no COMBAT_UNIFY.R1 gate at all -- this is a bug fix to existing player-only behavior, not a new R1 widening, so it fires identically whether R1 is on or off', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = false;
      try {
        const s = withSetTier('Contract Hunter', 6, () => freshPlayer());
        withSetTier('Contract Hunter', 6, () => runReactionHook('applyAndReact.onKillLate', s, 'player', { state: s, holder: s, role: 'player' }));
        return { pass: s.combat.player.vanguardMomentumStacks === 1, stacks: s.combat.player.vanguardMomentumStacks };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    const summary = { total: ledger.length, passed: ledger.filter((l) => l.pass).length, failed: ledger.filter((l) => !l.pass) };
    return { ledger, summary };
  });

  console.log(`R1 Vanguard Momentum fight-scoping fix proof: ${out.summary.passed}/${out.summary.total} passed`);
  if (out.summary.failed.length) {
    console.log('FAILURES:');
    for (const f of out.summary.failed) {
      console.log(`  ${f.code}: ${f.description}`);
      console.log(`    detail: ${JSON.stringify(f.detail)}`);
    }
  }
  await browser.close();
  console.log(`RESULT: ${out.summary.passed}/${out.summary.total}`);
  process.exit(out.summary.passed === out.summary.total ? 0 : 1);
})();
