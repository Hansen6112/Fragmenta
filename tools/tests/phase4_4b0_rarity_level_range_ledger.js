// Phase 4 Step 4b-0 (P4-8, 12 Dec): "rarity unlocks a tier at a level and
// never locks it again" -- replaces clampLevelToRarityBand's old hard
// rarity-band clamp with a per-creature levelRange (where one exists,
// intersected with the rarity's own unlock level), falling back to
// today's flat rarity band for a creature with no levelRange yet. Also
// covers the new spawnFrequency weighting (weightedPickCreatureId) and
// the audit's new level-range validation. Same Playwright-against-the-
// real-engine pattern as every other ledger in this suite.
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
        detail = { error: e.message, stack: (e.stack || '').split('\n').slice(0, 5).join(' / ') };
      }
      ledger.push({ code, description, pass: passed && errors === 0, errors, detail });
    }

    // ---- levelRangeForCreature / isLevelEligibleForCreature ----
    record('P4B0-RANGE-UNLOCK-FLOOR-01', "A common creature's own levelRange starting below level 1 (impossible in practice, but exercises the floor) still floors at the rarity's own unlock level (1 for common -- a no-op here)", () => {
      const [lo, hi] = levelRangeForCreature('common', [1, 25]);
      return { pass: lo === 1 && hi === 25, lo, hi };
    });
    record('P4B0-RANGE-UNLOCK-RAISES-LO-01', "A rare creature's own levelRange starting at 1 (below Rare's own unlock level, 11) has its own lo raised to 11, not left at 1", () => {
      const [lo, hi] = levelRangeForCreature('rare', [1, 20]);
      return { pass: lo === 11 && hi === 20, lo, hi };
    });
    record('P4B0-RANGE-NO-CEILING-01', "A common creature's own levelRange end (25) is NOT capped down to Common's old flat band (5) -- no rarity-driven ceiling at all once a real levelRange exists", () => {
      const [lo, hi] = levelRangeForCreature('common', [1, 25]);
      return { pass: hi === 25, hi };
    });
    record('P4B0-RANGE-FALLBACK-01', "With no levelRange at all, falls back to today's own flat SPAWN_RARITIES band unchanged (common: [1,5])", () => {
      const [lo, hi] = levelRangeForCreature('common', null);
      return { pass: lo === 1 && hi === 5, lo, hi };
    });
    record('P4B0-ELIGIBLE-UNLOCKED-NEVER-RELOCKS-01', 'A Unique creature with levelRange [15, 30] is eligible at level 25 and at level 30, never re-locked by an upper rarity ceiling (Unique has none to begin with)', () => {
      const at25 = isLevelEligibleForCreature(25, 'unique', [15, 30]);
      const at30 = isLevelEligibleForCreature(30, 'unique', [15, 30]);
      const at14 = isLevelEligibleForCreature(14, 'unique', [15, 30]); // below the range's own start
      return { pass: at25 && at30 && !at14, at25, at30, at14 };
    });

    // ---- clampLevelToRarityBand ----
    record('P4B0-CLAMP-USES-OWN-RANGE-01', "clampLevelToRarityBand clamps into a common creature's OWN levelRange [1,25], not the old flat Common band [1,5] -- level 20 stays 20", () => {
      const clamped = clampLevelToRarityBand(20, 'common', false, [1, 25]);
      return { pass: clamped === 20, clamped };
    });
    record('P4B0-CLAMP-FALLBACK-UNCHANGED-01', 'Without a levelRange, clampLevelToRarityBand still clamps into the old flat Common band -- level 20 clamps down to 5, byte-identical to pre-4b0 behavior', () => {
      const clamped = clampLevelToRarityBand(20, 'common', false, null);
      return { pass: clamped === 5, clamped };
    });
    record('P4B0-CLAMP-LEVELBANDEXEMPT-01', 'levelBandExempt still bypasses the clamp entirely, levelRange or not', () => {
      const clamped = clampLevelToRarityBand(99, 'common', true, [1, 5]);
      return { pass: clamped === 99, clamped };
    });
    record('P4B0-CLAMP-RAISES-FLOOR-01', "A rare creature's own levelRange [1,20] still clamps a too-low rolled level (5) up to Rare's own unlock floor (11), not down to its own range start (1)", () => {
      const clamped = clampLevelToRarityBand(5, 'rare', false, [1, 20]);
      return { pass: clamped === 11, clamped };
    });

    // ---- real BESTIARY creature, end to end ----
    record('P4B0-REAL-CREATURE-LEVELRANGE-01', "tribal_initiate (common, levelRange [1,6], levelBandExempt) scales to an explicit high level via startCombat's preRolledLevel, unclamped (levelBandExempt), same as before 4b-0", () => {
      const s = new GameState();
      s.playerName = 'T'; s.race = 'human'; s.class = 'warrior';
      s.origin = Object.keys(ORIGINS)[0]; s.level = 20;
      s.recomputeStats(false);
      startCombat(s, 'tribal_initiate', 20);
      const creature = s.combat.enemies[0].creatureObj;
      return { pass: creature.level === 20, level: creature.level };
    });

    // ---- weightedPickCreatureId: commons picked more often than uniques ----
    record('P4B0-WEIGHTED-PICK-SKEWS-COMMON-01', 'Over 2000 draws from a 1-common/1-unique pool, the common is picked noticeably more often (its spawnFrequency is ~17x the unique\'s) -- not a 50/50 uniform split', () => {
      const origCommon = BESTIARY.__p4b0_test_common;
      const origUnique = BESTIARY.__p4b0_test_unique;
      BESTIARY.__p4b0_test_common = { spawnRarity: 'common' };
      BESTIARY.__p4b0_test_unique = { spawnRarity: 'unique' };
      let commonPicks = 0;
      const N = 2000;
      try {
        for (let i = 0; i < N; i++) {
          const pick = weightedPickCreatureId(['__p4b0_test_common', '__p4b0_test_unique']);
          if (pick === '__p4b0_test_common') commonPicks++;
        }
      } finally {
        if (origCommon === undefined) delete BESTIARY.__p4b0_test_common; else BESTIARY.__p4b0_test_common = origCommon;
        if (origUnique === undefined) delete BESTIARY.__p4b0_test_unique; else BESTIARY.__p4b0_test_unique = origUnique;
      }
      const frac = commonPicks / N;
      // expected ~50/53 = 0.943; a wide tolerance band, just proving it's skewed, not testing an exact ratio
      return { pass: frac > 0.85 && frac < 0.99, commonPicks, N, frac };
    });
    record('P4B0-WEIGHTED-PICK-SINGLE-ELEMENT-01', 'A pool of exactly one eligible creature always returns that one (no off-by-one in the roll loop)', () => {
      const origSolo = BESTIARY.__p4b0_test_solo;
      BESTIARY.__p4b0_test_solo = { spawnRarity: 'epic' };
      let allSame = true;
      try {
        for (let i = 0; i < 50; i++) {
          if (weightedPickCreatureId(['__p4b0_test_solo']) !== '__p4b0_test_solo') allSame = false;
        }
      } finally {
        if (origSolo === undefined) delete BESTIARY.__p4b0_test_solo; else BESTIARY.__p4b0_test_solo = origSolo;
      }
      return { pass: allSame, allSame };
    });

    // ---- creaturesEligibleAtLevel uses the per-creature window ----
    record('P4B0-ELIGIBLE-AT-LEVEL-USES-LEVELRANGE-01', "A common creature with levelRange [1,25] is included in the eligible pool at level 20 (would have been excluded under the old flat Common [1,5] band)", () => {
      const origTest = BESTIARY.__p4b0_test_wide_common;
      BESTIARY.__p4b0_test_wide_common = { spawnRarity: 'common', levelRange: [1, 25] };
      let eligible;
      try {
        eligible = creaturesEligibleAtLevel(['__p4b0_test_wide_common'], 20);
      } finally {
        if (origTest === undefined) delete BESTIARY.__p4b0_test_wide_common; else BESTIARY.__p4b0_test_wide_common = origTest;
      }
      return { pass: eligible.includes('__p4b0_test_wide_common'), eligible };
    });

    return ledger;
  });

  console.log(JSON.stringify(out, null, 2));
  const fails = out.filter((e) => !e.pass);
  console.error(`\n${out.length - fails.length}/${out.length} passed`);
  if (fails.length) {
    console.error('FAILURES:');
    for (const f of fails) console.error(`  ${f.code}: ${f.description}\n    detail: ${JSON.stringify(f.detail).slice(0, 2000)}`);
  }
  console.log(`RESULT: ${out.length - fails.length}/${out.length}`);
  await browser.close();
  process.exit(fails.length ? 1 : 0);
})();
