// Phase 4 Step 4d (P4-1/§4 "4b. Encounter threat budget", 15 Dec):
// replaces rollEncounterGroup's old group-size roll (a weighted dice +
// an independent "+2 underlings" for Leaders, neither looking at how
// strong the anchor already was) with one shared threat budget, sized
// to the player's level band, that the anchor's own cost is spent from
// first, with escorts/underlings drawn from the same budget afterward
// -- still capped by the existing maxGroupSizeForLevel body count.
// Same Playwright-against-the-real-engine pattern as every other ledger
// in this suite.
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

    // ---- threatCostForCreature / threatBudgetForLevel ----
    record('P4D-THREATCOST-BY-DANGERCLASS-01', 'threatCostForCreature reuses DANGER_CLASS_STAT_MULTS.health per danger class (normal=1.0, elite=2.9, boss=7.0, world_boss=13.0)', () => {
      const vals = {
        normal: threatCostForCreature({ dangerClass: 'normal' }),
        elite: threatCostForCreature({ dangerClass: 'elite' }),
        boss: threatCostForCreature({ dangerClass: 'boss' }),
        world_boss: threatCostForCreature({ dangerClass: 'world_boss' }),
      };
      return { pass: vals.normal === 1.0 && vals.elite === 2.9 && vals.boss === 7.0 && vals.world_boss === 13.0, vals };
    });
    record('P4D-THREATCOST-DEFAULTS-TO-NORMAL-01', 'A creature with no dangerClass at all costs the same as an explicit Normal', () => {
      return { pass: threatCostForCreature({}) === threatCostForCreature({ dangerClass: 'normal' }) };
    });
    record('P4D-THREATBUDGET-GROWS-WITH-LEVEL-01', 'threatBudgetForLevel is monotonically non-decreasing across the level bands, and smaller at low levels (P4-4)', () => {
      const atLevels = [1, 2, 5, 10, 15, 16, 30].map((L) => threatBudgetForLevel(L));
      let monotonic = true;
      for (let i = 1; i < atLevels.length; i++) if (atLevels[i] < atLevels[i - 1]) monotonic = false;
      return { pass: monotonic && atLevels[0] < atLevels[atLevels.length - 1], atLevels };
    });

    // ---- rollEncounterGroup: budget invariant ----
    record('P4D-BUDGET-NEVER-EXCEEDED-01', "Across 200 rolls at several levels for a real multi-member-pool boss (ironTusk), the total cost never exceeds the level's own budget UNLESS the anchor's own cost alone already does (the anchor always spawns regardless -- only escorts are ever turned away for cost)", () => {
      let violations = [];
      for (const L of [5, 12, 20, 25]) {
        const budget = threatBudgetForLevel(L);
        const anchorCost = threatCostForCreature(BESTIARY.ironTusk);
        const allowance = Math.max(budget, anchorCost);
        for (let i = 0; i < 50; i++) {
          const group = rollEncounterGroup('ironTusk', L, L);
          const total = group.reduce((sum, m) => sum + threatCostForCreature(BESTIARY[m.id]), 0);
          if (total > allowance + 1e-9) violations.push({ L, total, budget, allowance, group: group.map((m) => m.id) });
        }
      }
      return { pass: violations.length === 0, violations: violations.slice(0, 5), violationCount: violations.length };
    });
    record('P4D-GROUPSIZE-CAP-STILL-RESPECTED-01', 'Across 50 rolls at level 25 (cap 5), ironTusk\'s own group never exceeds maxGroupSizeForLevel', () => {
      const cap = maxGroupSizeForLevel(25);
      let maxSeen = 0;
      for (let i = 0; i < 50; i++) {
        const group = rollEncounterGroup('ironTusk', 25, 25);
        maxSeen = Math.max(maxSeen, group.length);
      }
      return { pass: maxSeen <= cap, maxSeen, cap };
    });

    // ---- the fix itself: a previously-solitary-gated boss now draws company ----
    record('P4D-SOLITARY-BOSS-NOW-GETS-ESCORT-01', 'ironTusk (spawnGroup "solitary", a real multi-member pool, no own levelRange) draws at least one escort in the clear majority of rolls at level 20, where the old spawnGroup-only gate would have kept it alone 100% of the time', () => {
      let withEscort = 0;
      const N = 60;
      for (let i = 0; i < N; i++) {
        const group = rollEncounterGroup('ironTusk', 20, 20);
        if (group.length > 1) withEscort++;
      }
      return { pass: withEscort / N > 0.5, withEscort, N, spawnGroup: BESTIARY.ironTusk.spawnGroup };
    });
    record('P4D-SOLITARY-BOSS-STAYS-SOLO-AT-LOW-LEVEL-01', "At level 5 (budget 2.0), ironTusk's own cost (7.0, boss) already exceeds the whole budget -- it stays alone every roll, same as before 4d", () => {
      let allSolo = true;
      for (let i = 0; i < 30; i++) {
        const group = rollEncounterGroup('ironTusk', 5, 5);
        if (group.length !== 1) allSolo = false;
      }
      return { pass: allSolo, allSolo };
    });

    // ---- world-boss anchor leaves little room, even at the top band ----
    record('P4D-WORLDBOSS-LEAVES-LESS-ROOM-THAN-NORMAL-01', "A World-boss-cost anchor (13.0) leaves far less budget room at the top band (15.0) than a Normal-cost anchor (1.0) would -- confirmed directly on the cost numbers (the whole point of 'the escort comes out of the same budget instead of being added on top')", () => {
      const topBudget = threatBudgetForLevel(30);
      const worldBossRoom = topBudget - threatCostForCreature({ dangerClass: 'world_boss' });
      const normalRoom = topBudget - threatCostForCreature({ dangerClass: 'normal' });
      return { pass: worldBossRoom < normalRoom, worldBossRoom, normalRoom, topBudget };
    });

    // ---- backward-compatible shape ----
    record('P4D-RETURN-SHAPE-UNCHANGED-01', 'rollEncounterGroup still returns an array of {id, dangerClass}, anchor always first, for a real escorted boss', () => {
      const group = rollEncounterGroup('ironTusk', 20, 20);
      const shapeOk = group.every((m) => typeof m.id === 'string' && typeof m.dangerClass === 'string');
      return { pass: shapeOk && group[0].id === 'ironTusk' && group[0].dangerClass === 'boss', group };
    });
    record('P4D-NO-POOL-STAYS-SOLO-01', 'An anchor with no faction/group at all (ovum_champion -- a real, pre-existing content gap, not caused by 4d) still returns just itself', () => {
      const group = rollEncounterGroup('ovum_champion', 28, 28);
      return { pass: group.length === 1 && group[0].id === 'ovum_champion', group };
    });
    record('P4D-SCRIPTEDONLY-UNAFFECTED-01', 'A scriptedOnly anchor is still exempt from any escort roll at all', () => {
      const scriptedId = Object.keys(BESTIARY).find((id) => BESTIARY[id].scriptedOnly);
      if (!scriptedId) return { pass: true, skipped: true, reason: 'no scriptedOnly BESTIARY entry found to test against' };
      const group = rollEncounterGroup(scriptedId, 20, 20);
      return { pass: group.length === 1 && group[0].id === scriptedId, group, scriptedId };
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
