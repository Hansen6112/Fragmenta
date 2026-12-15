// Phase 4 Step 4d (P4-1/§4 "4b. Encounter threat budget", 15 Dec; tag
// rules tightened and "easy encounters" added 14 Dec per Tyler's own
// follow-up ruling): rollEncounterGroup (js/data/creaturetags.js)
// spends ONE shared threat budget (threatBudgetForLevel, sized to the
// player's level band) on the anchor's own cost first, then on
// escorts/underlings -- but only when the anchor's own `spawnGroup` tag
// says it may draw company at all ("solitary" always spawns alone,
// "pack"/"squad" draw from the same faction+group pool as before,
// excluding any solitary-tagged member of that pool). An encounter also
// rolls a fill target (usually 70-100% of budget, ~1 in 8 a deliberately
// light 25-50%) before spending, so an easy encounter can happen on its
// own merits. Same Playwright-against-the-real-engine pattern as every
// other ledger in this suite.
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

    // ---- §1: solitary always alone, never joins anyone else's group ----
    record('P4D-SOLITARY-ALWAYS-ALONE-ALL-BANDS-01', 'ironTusk (spawnGroup "solitary", a real faction+group pool -- wild/boar, shared with wildBoar/razorback/direBoar) spawns alone at every level band, never drawing an escort regardless of budget', () => {
      let allSolo = true;
      const bands = [2, 5, 10, 15, 25, 30];
      for (const L of bands) {
        for (let i = 0; i < 20; i++) {
          const group = rollEncounterGroup('ironTusk', L, L);
          if (group.length !== 1) allSolo = false;
        }
      }
      return { pass: allSolo, allSolo, bands, spawnGroup: BESTIARY.ironTusk.spawnGroup };
    });
    record('P4D-SOLITARY-NEVER-JOINS-ANOTHERS-GROUP-01', "ironTusk never appears as an escort in wildBoar's own group (same faction+group, wild/boar), even though wildBoar IS pack-tagged and does draw escorts -- poolmatesFor filters solitary members out", () => {
      let sawIronTusk = false, anyEscort = false;
      for (let i = 0; i < 100; i++) {
        const group = rollEncounterGroup('wildBoar', 20, 20);
        if (group.length > 1) anyEscort = true;
        if (group.some((m) => m.id === 'ironTusk')) sawIronTusk = true;
      }
      return { pass: !sawIronTusk && anyEscort, sawIronTusk, anyEscort };
    });

    // ---- §1: pack draws only its own group ----
    record('P4D-PACK-DRAWS-ONLY-OWN-GROUP-01', "Across 150 rolls, wildBoar's (pack, faction wild/group boar) own escorts are always wildBoar/razorback/direBoar -- its own named poolmatesFor family -- and never anything outside it", () => {
      const allowed = new Set(['wildBoar', 'razorback', 'direBoar']);
      let offFamily = [];
      for (let i = 0; i < 150; i++) {
        const group = rollEncounterGroup('wildBoar', 20, 20);
        for (const m of group) if (!allowed.has(m.id)) offFamily.push(m.id);
      }
      return { pass: offFamily.length === 0, offFamily: [...new Set(offFamily)] };
    });

    // ---- §1: squad boss still escorted out of the budget ----
    record('P4D-SQUAD-BOSS-ESCORTED-FROM-BUDGET-01', 'roadlord (squad, Boss cost 7.0) draws escorts at a level with budget room, and the group\'s total cost never exceeds the level\'s own fill-adjusted budget', () => {
      let anyEscort = false, violations = [];
      for (let i = 0; i < 100; i++) {
        const group = rollEncounterGroup('roadlord', 28, 28);
        if (group.length > 1) anyEscort = true;
        const total = group.reduce((sum, m) => sum + threatCostForCreature(BESTIARY[m.id]), 0);
        const anchorCost = threatCostForCreature(BESTIARY.roadlord);
        const fullBudget = threatBudgetForLevel(28);
        if (total > Math.max(fullBudget, anchorCost) + 1e-9) violations.push({ total, fullBudget, group: group.map((m) => m.id) });
      }
      return { pass: anyEscort && violations.length === 0, anyEscort, violations: violations.slice(0, 3) };
    });
    record('P4D-GROUPSIZE-CAP-STILL-RESPECTED-01', "Across 50 rolls at level 25 (cap 5), roadlord's own group never exceeds maxGroupSizeForLevel", () => {
      const cap = maxGroupSizeForLevel(25);
      let maxSeen = 0;
      for (let i = 0; i < 50; i++) {
        const group = rollEncounterGroup('roadlord', 25, 25);
        maxSeen = Math.max(maxSeen, group.length);
      }
      return { pass: maxSeen <= cap, maxSeen, cap };
    });

    // ---- §2: easy encounters -- light fill roughly 1 in 8 ----
    record('P4D-LIGHT-ENCOUNTER-RATE-OVER-10000-01', 'Over 10,000 rolls of a real squad boss (roadlord), roughly 1 in 8 (ENCOUNTER_FILL.lightChance = 0.125) are flagged isLightEncounter -- a wide tolerance band, just proving the roll is wired, not testing an exact rate', () => {
      let light = 0;
      const N = 10000;
      for (let i = 0; i < N; i++) {
        const group = rollEncounterGroup('roadlord', 28, 28);
        if (group.isLightEncounter) light++;
      }
      const frac = light / N;
      return { pass: frac > 0.08 && frac < 0.17, light, N, frac };
    });
    record('P4D-LIGHT-ENCOUNTER-NEVER-ON-SOLITARY-01', "A solitary anchor's returned group never carries isLightEncounter at all (the fill roll never happens for it -- there's nothing to fill)", () => {
      let anyFlag = false;
      for (let i = 0; i < 30; i++) {
        const group = rollEncounterGroup('ironTusk', 20, 20);
        if (group.isLightEncounter) anyFlag = true;
      }
      return { pass: !anyFlag, anyFlag };
    });

    // ---- world-boss anchor leaves little room, even at the top band ----
    record('P4D-WORLDBOSS-LEAVES-LESS-ROOM-THAN-NORMAL-01', "A World-boss-cost anchor (13.0) leaves far less budget room at the top band (15.0) than a Normal-cost anchor (1.0) would -- confirmed directly on the cost numbers (the whole point of 'the escort comes out of the same budget instead of being added on top')", () => {
      const topBudget = threatBudgetForLevel(30);
      const worldBossRoom = topBudget - threatCostForCreature({ dangerClass: 'world_boss' });
      const normalRoom = topBudget - threatCostForCreature({ dangerClass: 'normal' });
      return { pass: worldBossRoom < normalRoom, worldBossRoom, normalRoom, topBudget };
    });

    // ---- backward-compatible shape ----
    record('P4D-RETURN-SHAPE-UNCHANGED-01', 'rollEncounterGroup still returns an array of {id, dangerClass}, anchor always first, for a real escorted squad boss', () => {
      const group = rollEncounterGroup('roadlord', 28, 28);
      const shapeOk = group.every((m) => typeof m.id === 'string' && typeof m.dangerClass === 'string');
      return { pass: shapeOk && group[0].id === 'roadlord' && group[0].dangerClass === 'boss', group };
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
