// Phase 4 spec v0.4 §5 (Player Abilities, 15 Dec): weapon categories --
// the two-handed-blocks-offhand equip rule (cmdEquip/cmdGive,
// js/engine/parser.js; isTwoHandedWeapon, js/data/equipment.js). No
// item in ITEM_DEFS carries a real weaponCategory yet (the Codex's
// reviewed CSV hasn't been loaded -- "nothing is loaded until it's
// reviewed"), so these tests add temporary ITEM_DEFS entries of their
// own, restored afterward, same monkey-patch-and-restore convention
// phase4_4b0_rarity_level_range_ledger.js already uses for its own
// synthetic BESTIARY entries. Same Playwright-against-the-real-engine
// pattern as every other ledger in this suite.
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

    const TEST_ITEMS = {
      '__p4w_test_one_handed_sword': { damageType: 'slashing', slot: 'mainhand', tier: 1, bonuses: { atk: 1 }, weaponCategory: 'one_handed' },
      '__p4w_test_greatsword': { damageType: 'slashing', slot: 'mainhand', tier: 1, bonuses: { atk: 2 }, weaponCategory: 'two_handed' },
      '__p4w_test_longbow': { damageType: 'piercing', slot: 'mainhand', tier: 1, bonuses: { atk: 2 }, weaponCategory: 'bow' },
      '__p4w_test_shield': { slot: 'offhand', tier: 1, bonuses: { def: 1 }, weaponCategory: 'shield' },
      '__p4w_test_offhand_dagger': { damageType: 'piercing', slot: 'offhand', tier: 1, bonuses: { atk: 1 }, weaponCategory: 'dagger' },
    };
    function withTestItems(fn) {
      const saved = {};
      for (const [name, def] of Object.entries(TEST_ITEMS)) {
        saved[name] = ITEM_DEFS[name];
        ITEM_DEFS[name] = def;
      }
      try {
        return fn();
      } finally {
        for (const name of Object.keys(TEST_ITEMS)) {
          if (saved[name] === undefined) delete ITEM_DEFS[name];
          else ITEM_DEFS[name] = saved[name];
        }
      }
    }
    function freshPlayer() {
      const s = new GameState();
      s.playerName = 'T'; s.race = 'human'; s.class = 'warrior';
      s.origin = Object.keys(ORIGINS)[0]; s.level = 10;
      s.recomputeStats(false);
      return s;
    }

    // ---- player side (cmdEquip) ----
    record('P4W-TWOHANDED-CLEARS-EXISTING-OFFHAND-01', 'Equipping a two_handed-category mainhand weapon while a shield is already in the offhand unequips the shield back to inventory, with its own line', () => withTestItems(() => {
      const s = freshPlayer();
      s.inventory.push('__p4w_test_shield', '__p4w_test_greatsword');
      cmdEquip('__p4w_test_shield', s);
      const beforeOffhand = s.equipment.offhand;
      const lines = cmdEquip('__p4w_test_greatsword', s);
      return {
        pass: beforeOffhand === '__p4w_test_shield' && s.equipment.offhand === null && s.equipment.mainhand === '__p4w_test_greatsword' && s.inventory.includes('__p4w_test_shield') && lines.some((l) => /both hands/.test(l)),
        beforeOffhand, offhandAfter: s.equipment.offhand, mainhandAfter: s.equipment.mainhand, lines,
      };
    }));
    record('P4W-TWOHANDED-REFUSES-NEW-OFFHAND-01', "With a two_handed weapon already in the mainhand, equipping a shield into the offhand is refused and nothing changes", () => withTestItems(() => {
      const s = freshPlayer();
      s.inventory.push('__p4w_test_greatsword', '__p4w_test_shield');
      cmdEquip('__p4w_test_greatsword', s);
      const lines = cmdEquip('__p4w_test_shield', s);
      return {
        pass: s.equipment.offhand === null && s.inventory.includes('__p4w_test_shield') && lines.some((l) => /both hands/.test(l)),
        offhand: s.equipment.offhand, stillCarrying: s.inventory.includes('__p4w_test_shield'), lines,
      };
    }));
    record('P4W-TWOHANDED-BOW-ALSO-BLOCKS-01', "bow is also a two-handed category (not just two_handed/polearm/crossbow) -- same refusal", () => withTestItems(() => {
      const s = freshPlayer();
      s.inventory.push('__p4w_test_longbow', '__p4w_test_shield');
      cmdEquip('__p4w_test_longbow', s);
      const lines = cmdEquip('__p4w_test_shield', s);
      return { pass: s.equipment.offhand === null && lines.some((l) => /both hands/.test(l)), offhand: s.equipment.offhand, lines };
    }));
    record('P4W-ONEHANDED-PLUS-SHIELD-BOTH-EQUIP-01', 'A one_handed-category mainhand weapon and a shield can both be equipped together (the rule only fires for the two-handed categories)', () => withTestItems(() => {
      const s = freshPlayer();
      s.inventory.push('__p4w_test_one_handed_sword', '__p4w_test_shield');
      cmdEquip('__p4w_test_one_handed_sword', s);
      cmdEquip('__p4w_test_shield', s);
      return { pass: s.equipment.mainhand === '__p4w_test_one_handed_sword' && s.equipment.offhand === '__p4w_test_shield', mainhand: s.equipment.mainhand, offhand: s.equipment.offhand };
    }));
    record('P4W-OFFHAND-DAGGER-DUALWIELD-WORKS-01', 'An offhand dagger (dual-wield) equips fine alongside a one_handed mainhand weapon -- only the two-handed categories trigger the rule', () => withTestItems(() => {
      const s = freshPlayer();
      s.inventory.push('__p4w_test_one_handed_sword', '__p4w_test_offhand_dagger');
      cmdEquip('__p4w_test_one_handed_sword', s);
      const lines = cmdEquip('__p4w_test_offhand_dagger', s);
      return { pass: s.equipment.offhand === '__p4w_test_offhand_dagger', offhand: s.equipment.offhand, lines };
    }));
    record('P4W-NOOP-TODAY-REAL-ITEMS-01', "A real, currently-shipped mainhand+offhand pair (no weaponCategory field at all yet) is completely unaffected -- the rule is a no-op until the reviewed CSV is loaded", () => {
      const s = freshPlayer();
      s.inventory.push('a short sword', 'a legion-issue shield');
      cmdEquip('short sword', s);
      cmdEquip('legion-issue shield', s);
      return { pass: s.equipment.mainhand === 'a short sword' && s.equipment.offhand === 'a legion-issue shield', mainhand: s.equipment.mainhand, offhand: s.equipment.offhand };
    });

    // ---- ally side (cmdGive) ----
    function freshPlayerWithAlly() {
      const s = freshPlayer();
      s.recruitAlly('kessa');
      return s;
    }
    record('P4W-ALLY-TWOHANDED-CLEARS-EXISTING-OFFHAND-01', "cmdGive enforces the same rule for an ally's own equipment: a two-handed weapon clears the ally's offhand", () => withTestItems(() => {
      const s = freshPlayerWithAlly();
      const ally = s.party[0];
      s.inventory.push('__p4w_test_shield', '__p4w_test_greatsword');
      cmdGive('__p4w_test_shield to kessa', s);
      cmdGive('__p4w_test_greatsword to kessa', s);
      return {
        pass: ally.equipment.mainhand === '__p4w_test_greatsword' && ally.equipment.offhand === null && s.inventory.includes('__p4w_test_shield'),
        mainhand: ally.equipment.mainhand, offhand: ally.equipment.offhand,
      };
    }));
    record('P4W-ALLY-TWOHANDED-REFUSES-NEW-OFFHAND-01', "cmdGive refuses an offhand item for an ally already wielding a two-handed mainhand weapon", () => withTestItems(() => {
      const s = freshPlayerWithAlly();
      const ally = s.party[0];
      s.inventory.push('__p4w_test_greatsword', '__p4w_test_shield');
      cmdGive('__p4w_test_greatsword to kessa', s);
      const lines = cmdGive('__p4w_test_shield to kessa', s);
      return { pass: ally.equipment.offhand === null && s.inventory.includes('__p4w_test_shield') && lines.some((l) => /both hands/.test(l)), offhand: ally.equipment.offhand, lines };
    }));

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
