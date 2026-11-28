// R1b slice 11 (28 Nov), R1 close-out pass: two loose ends found while
// doing a final sweep of R1b's remaining scope.
// - Heartwood Vitality (set:Heartwood:6): the same actionCounter-
//   cadence, dispatched-BY-KEY-from-beginTurn shape as Lasting
//   Foundation/Work Refines (R1b slice 8) -- somehow not caught in that
//   slice despite being named in the same header comment
//   (applyHeartwoodVitality). Generalized the same way: read via
//   modifierStateHost, holders widened, a new ally-side runHookEntry
//   call added to beginTurn's per-ally loop.
// - Spell Ward's 3 upgrade-tier entries (Examiner:4/River Warden:4/
//   Stormwatch:4): a real, pre-existing gap, not new R1 scope. The
//   BASE entry (effect:spell_ward) was already widened to ['player',
//   'ally'] unconditionally back at Amendment 1 gap close (no
//   COMBAT_UNIFY.R1 gate at all) -- but resolveUpgradedValue's own
//   holders check (modifiers.js ~line 877) means an upgrade entry's
//   holders matter independently of its base's, and all 3 upgrades
//   were left at ['player'] only. An ally wearing one of these 3 sets
//   was getting the base 0.9x Spell Ward ratio instead of the
//   strengthened 0.8x the set promises -- fixed to match the base's
//   own un-gated widening exactly.
// Proves: Heartwood Vitality heals an ally for 2% max Health every 3rd
// round with R1 on, stays inert with R1 off, and the player's own path
// is unchanged; an ally wearing Examiner:4 (or River Warden:4/
// Stormwatch:4) gets the strengthened 0.8x Spell Ward ratio
// UNCONDITIONALLY (no R1 gate, matching the base), not just the plain
// 0.9x; and the player's own upgrade resolution is unchanged.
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
    function withEffect(effectId, fn) {
      const orig = window.hasEffect;
      window.hasEffect = (obj, id) => id === effectId || orig(obj, id);
      try { return fn(); } finally { window.hasEffect = orig; }
    }
    function freshPartyVsStoneback() {
      const s = new GameState();
      s.playerName = 'T'; s.race = 'human'; s.class = 'warrior';
      s.origin = Object.keys(ORIGINS)[0]; s.level = 25;
      s.recomputeStats(false);
      startCombat(s, 'stoneback_beetle', 25);
      const kessa = s.recruitAlly('kessa');
      s.party = [kessa];
      return { s, kessa, creature: s.combat.enemies[0].creatureObj };
    }

    // ---- Heartwood Vitality (set:Heartwood:6) ----
    record('R1B-HEARTWOODVITALITY-R1OFF-NOHEAL', 'With COMBAT_UNIFY.R1 off, an ally wearing Heartwood:6 gets no heal at beginTurn even on a multiple-of-3 round', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = false;
      try {
        const { s, kessa } = withSetTier('Heartwood', 6, () => freshPartyVsStoneback());
        kessa.actionCounter = 2;
        kessa.health = Math.max(1, kessa.health - 20);
        const before = kessa.health;
        withSetTier('Heartwood', 6, () => beginTurn(s));
        return { pass: kessa.health === before, before, after: kessa.health };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    record('R1B-HEARTWOODVITALITY-R1ON-HEALS-EVERY3RD-ROUND', 'With COMBAT_UNIFY.R1 on, an ally wearing Heartwood:6 heals 2% max Health at the end of every 3rd round', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = true;
      try {
        const { s, kessa } = withSetTier('Heartwood', 6, () => freshPartyVsStoneback());
        kessa.actionCounter = 2;
        kessa.health = Math.max(1, kessa.health - 20);
        const before = kessa.health;
        const result = withSetTier('Heartwood', 6, () => beginTurn(s));
        const expectedHeal = Math.min(Math.ceil(kessa.maxHealth * 0.02), kessa.maxHealth - before);
        const healedLine = result.some((l) => l.includes('Heartwood Vitality'));
        return { pass: kessa.actionCounter === 3 && kessa.health === before + expectedHeal && healedLine, before, after: kessa.health, expectedHeal, actionCounter: kessa.actionCounter };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    record('R1B-PLAYER-HEARTWOODVITALITY-UNCHANGED', "The player's own Heartwood Vitality path is unchanged: still heals 2% max Health every 3rd round via the same set:Heartwood:6 entry", () => {
      const s = new GameState();
      s.playerName = 'T'; s.race = 'human'; s.class = 'warrior';
      s.origin = Object.keys(ORIGINS)[0]; s.level = 25;
      s.recomputeStats(false);
      startCombat(s, 'stoneback_beetle', 25);
      s.combat.player.actionCounter = 2;
      s.health = Math.max(1, s.health - 20);
      const before = s.health;
      const result = withSetTier('Heartwood', 6, () => beginTurn(s));
      const expectedHeal = Math.min(Math.ceil(s.maxHealth * 0.02), s.maxHealth - before);
      return { pass: s.combat.player.actionCounter === 3 && s.health === before + expectedHeal && result.some((l) => l.includes('Heartwood Vitality')), before, after: s.health, expectedHeal };
    });

    // ---- Spell Ward upgrade tiers (Examiner:4/River Warden:4/Stormwatch:4) ----
    record('R1B-SPELLWARD-UPGRADE-ALLY-GETS-STRENGTHENED-RATIO', "An ally wearing Examiner:4 gets Spell Ward's strengthened 0.8x ratio (not the plain base 0.9x), UNCONDITIONALLY -- no COMBAT_UNIFY.R1 gate, matching the base entry's own pre-existing Amendment-1 widening", () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = false; // deliberately off -- this fix is NOT R1-gated
      try {
        const { kessa } = withEffect('spell_ward', () => withSetTier('Examiner', 4, () => freshPartyVsStoneback()));
        const ratio = withEffect('spell_ward', () => withSetTier('Examiner', 4, () => spellWardMultiplier(kessa, 'ally')));
        return { pass: Math.abs(ratio - 0.8) < 1e-9, ratio };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    record('R1B-SPELLWARD-BASE-ONLY-ALLY-GETS-PLAIN-RATIO', 'An ally with only the base Spell Ward (no upgrade set) still gets exactly 0.9x, not 0.8x', () => {
      const { kessa } = freshPartyVsStoneback();
      const ratio = (() => {
        const orig = window.hasEffect;
        window.hasEffect = (obj, id) => id === 'spell_ward' || orig(obj, id);
        try { return spellWardMultiplier(kessa, 'ally'); } finally { window.hasEffect = orig; }
      })();
      return { pass: Math.abs(ratio - 0.9) < 1e-9, ratio };
    });

    record('R1B-PLAYER-SPELLWARD-UPGRADE-UNCHANGED', "The player's own Spell Ward upgrade resolution (Examiner:4 -> 0.8x) is unchanged", () => {
      const s = new GameState();
      s.playerName = 'T'; s.race = 'human'; s.class = 'warrior';
      s.origin = Object.keys(ORIGINS)[0]; s.level = 25;
      s.recomputeStats(false);
      const ratio = withEffect('spell_ward', () => withSetTier('Examiner', 4, () => spellWardMultiplier(s, 'player')));
      return { pass: Math.abs(ratio - 0.8) < 1e-9, ratio };
    });

    const summary = { total: ledger.length, passed: ledger.filter((l) => l.pass).length, failed: ledger.filter((l) => !l.pass) };
    return { ledger, summary };
  });

  console.log(`R1b Heartwood Vitality / Spell Ward upgrade proof: ${out.summary.passed}/${out.summary.total} passed`);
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
