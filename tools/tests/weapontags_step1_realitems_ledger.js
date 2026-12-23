// Ability Trees Engine Build List, Tier 1 item 3 ("Weapon, armor and
// shield tags," 23 Dec): loads the reviewed weapon-category-candidates/
// weapons.csv (generated 14 Dec, never loaded until now) onto every
// real mainhand/offhand ITEM_DEFS entry via tools/load_weapon_categories.js.
// phase4_weapon_category_two_handed_ledger.js already covers the equip
// RULE itself (isTwoHandedWeapon/cmdEquip/cmdGive) against synthetic
// items; this ledger covers the real DATA -- that every item actually
// got tagged, with the right value, and that the dormant equip rule is
// now live end-to-end against a real two-handed weapon and a real bow.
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
    function freshPlayer() {
      const s = new GameState();
      s.playerName = 'T'; s.race = 'human'; s.class = 'warrior';
      s.origin = Object.keys(ORIGINS)[0]; s.level = 10;
      s.recomputeStats(false);
      return s;
    }

    // ---- every mainhand/offhand item is tagged ----
    record('WT1-EVERY-MAINHAND-HAS-WEAPONCATEGORY-01', 'Every mainhand ITEM_DEFS entry has a valid weaponCategory', () => {
      const bad = Object.entries(ITEM_DEFS).filter(([, d]) => d.slot === 'mainhand' && !WEAPON_CATEGORIES.includes(d.weaponCategory));
      return { pass: bad.length === 0, bad: bad.map(([n]) => n) };
    });
    record('WT1-EVERY-NON-AMMO-OFFHAND-HAS-WEAPONCATEGORY-01', 'Every non-ammo offhand ITEM_DEFS entry has a valid weaponCategory', () => {
      const bad = Object.entries(ITEM_DEFS).filter(([n, d]) => d.slot === 'offhand' && d.weaponCategory === undefined && !/quiver|bundle of roughly fletched hunting arrows/i.test(n));
      return { pass: bad.length === 0, bad: bad.map(([n]) => n) };
    });
    record('WT1-QUIVERS-HAVE-NO-WEAPONCATEGORY-01', 'Ammo (quiver) offhand items carry no weaponCategory field at all', () => {
      const quivers = Object.entries(ITEM_DEFS).filter(([n, d]) => d.slot === 'offhand' && /quiver/i.test(n));
      return { pass: quivers.length > 0 && quivers.every(([, d]) => d.weaponCategory === undefined), count: quivers.length };
    });
    record('WT1-SPOTCHECK-CATEGORIES-01', 'Spot-check real items land in the expected category', () => {
      const checks = {
        'a short sword': 'one_handed',
        'a well-oiled dagger': 'dagger',
        'a hunting bow': 'bow',
        'a lizardfolk bone-spear': 'polearm',
        'a river warden staff': 'staff',
        'an eightfold wand': 'wand_focus',
        'a legion-issue shield': 'shield',
        Ashquench: 'two_handed',
      };
      const bad = Object.entries(checks).filter(([n, cat]) => ITEM_DEFS[n].weaponCategory !== cat);
      return { pass: bad.length === 0, bad };
    });
    record('WT1-NO-MAINHAND-IS-CATEGORY-SHIELD-01', 'No mainhand item is ever categorized as "shield" (offhand-only)', () => {
      const bad = Object.entries(ITEM_DEFS).filter(([, d]) => d.slot === 'mainhand' && d.weaponCategory === 'shield');
      return { pass: bad.length === 0, bad: bad.map(([n]) => n) };
    });

    // ---- the dormant equip rule is now live against real items ----
    record('WT1-REAL-TWOHANDED-BLOCKS-REAL-OFFHAND-01', 'Equipping a real two_handed weapon (a drakebone greatsword) clears a real shield already in the offhand', () => {
      const s = freshPlayer();
      s.inventory.push('a legion-issue shield', 'a drakebone greatsword');
      cmdEquip('a legion-issue shield', s);
      const lines = cmdEquip('a drakebone greatsword', s);
      return {
        pass: s.equipment.offhand === null && s.equipment.mainhand === 'a drakebone greatsword' && s.inventory.includes('a legion-issue shield') && lines.some((l) => /both hands/.test(l)),
        offhand: s.equipment.offhand, mainhand: s.equipment.mainhand, lines,
      };
    });
    record('WT1-REAL-BOW-REFUSES-REAL-OFFHAND-01', 'With a real bow (a hunting bow) already equipped, equipping a real shield into the offhand is refused', () => {
      const s = freshPlayer();
      s.inventory.push('a hunting bow', 'a legion-issue shield');
      cmdEquip('a hunting bow', s);
      const lines = cmdEquip('a legion-issue shield', s);
      return {
        pass: s.equipment.offhand === null && s.inventory.includes('a legion-issue shield') && lines.some((l) => /both hands/.test(l)),
        offhand: s.equipment.offhand, lines,
      };
    });
    record('WT1-REAL-ONEHANDED-ALLOWS-REAL-OFFHAND-01', 'A real one_handed weapon (a short sword) does not block a real shield in the offhand', () => {
      const s = freshPlayer();
      s.inventory.push('a short sword', 'a legion-issue shield');
      cmdEquip('a short sword', s);
      cmdEquip('a legion-issue shield', s);
      return { pass: s.equipment.mainhand === 'a short sword' && s.equipment.offhand === 'a legion-issue shield' };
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
