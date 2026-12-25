// Live change (25 Dec, Tyler's own ruling): the spell-power multiplier
// moved from `1 + magic / 60` (where `magic` was already scaled by the
// ability's own magicPct, so a non-100% ability's own percentage
// compounded into the multiplier too) to `1 + effectiveMagic(state) /
// SPELL_POWER_DIVISOR` (js/engine/combat.js, SPELL_POWER_DIVISOR = 150),
// reading the caster's raw, UNSCALED Magic stat so the multiplier no
// longer depends on which ability is casting. This ledger proves that
// property directly: before mitigation (defense forced to 0, where
// mitigate() -- power*power/(power+d) -- is the identity function) and
// ignoring the +/-2 variance roll (Math.random forced to 0.5, the exact
// midpoint of randInt(magic-2, magic+2)), a 300% spell must deal exactly
// 3x the damage of an otherwise-identical 100% spell.
//
// rawMagic is forced to 30 (s.magic = 30, no other Magic-granting buff
// active on a fresh makeMage()) specifically because it makes every
// intermediate value in the chain a clean integer with no rounding
// ambiguity: multiplier = 1 + 30/150 = 1.2; spellPower@100% = 30*1.2 = 36;
// spellPower@300% = 90*1.2 = 108 = 3*36 exactly. A less carefully chosen
// rawMagic would still show the two results converge on a 3x ratio, but
// Math.round's own non-linearity (round(3x) isn't always 3*round(x)) could
// make that approximate rather than exact -- this ledger's whole point is
// an exact assertion, so the input is chosen to make it one.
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
      let detail;
      let pass = false;
      try {
        detail = fn();
        pass = !!(detail && detail.pass);
      } catch (e) {
        detail = { error: String((e && e.stack) || e) };
      }
      ledger.push({ code, description, pass, detail });
    }

    function makeMage() {
      const s = new GameState();
      s.playerName = 'T'; s.race = 'human'; s.class = 'warrior';
      s.origin = Object.keys(ORIGINS)[0]; s.level = 25;
      s.recomputeStats(false);
      s.flags.isMage = true;
      s.primaryElement = 'fire';
      s.magic = 30; // forced AFTER recomputeStats so it isn't overwritten
      setForcedAmbushState('none');
      startCombat(s, 'stoneback_beetle', 25);
      s.combat.enemies[0].creatureObj.def = 0; // effectiveEnemyDefense reads creature.def; mitigate(power, 0) is the identity function
      return s;
    }

    function castOnce() {
      const s = makeMage();
      const origRandom = Math.random;
      Math.random = () => 0.5; // randInt(magic-2, magic+2) midpoint == magic exactly
      try {
        const out = playerAttack(s);
        return { out, effectiveMagicSeen: effectiveMagic(s) };
      } finally {
        Math.random = origRandom;
        setForcedAmbushState(null);
      }
    }

    function extractDamage(lines) {
      const line = lines.find((l) => /for \d+ damage/.test(l));
      const m = line && line.match(/for (\d+) damage/);
      return m ? Number(m[1]) : null;
    }

    record('SPELL-POWER-DIVISOR-01', 'SPELL_POWER_DIVISOR is 150 (Tyler\'s own replacement value)', () => {
      return { pass: typeof SPELL_POWER_DIVISOR === 'number' && SPELL_POWER_DIVISOR === 150, SPELL_POWER_DIVISOR };
    });

    record('SPELL-POWER-LINEARITY-01', 'A 300% spell deals exactly 3x a 100% spell\'s damage, before mitigation and ignoring the +/-2 roll', () => {
      const run100 = castOnce();
      if (run100.effectiveMagicSeen !== 30) {
        return { pass: false, reason: `effectiveMagic was ${run100.effectiveMagicSeen}, expected 30 -- setup assumption broke`, run100 };
      }
      const dmg100 = extractDamage(run100.out);

      const origField = Object.prototype.hasOwnProperty.call(PLAYER_ACTION_DEFS.basic_attack, 'magicPctByRank')
        ? PLAYER_ACTION_DEFS.basic_attack.magicPctByRank : undefined;
      PLAYER_ACTION_DEFS.basic_attack.magicPctByRank = [3];
      let run300;
      try {
        run300 = castOnce();
      } finally {
        if (origField === undefined) delete PLAYER_ACTION_DEFS.basic_attack.magicPctByRank;
        else PLAYER_ACTION_DEFS.basic_attack.magicPctByRank = origField;
      }
      const dmg300 = extractDamage(run300.out);

      return {
        pass: dmg100 != null && dmg300 != null && dmg300 === 3 * dmg100,
        dmg100, dmg300, expectedDmg300: dmg100 != null ? 3 * dmg100 : null,
      };
    });

    const summary = { total: ledger.length, passed: ledger.filter((l) => l.pass).length, failed: ledger.filter((l) => !l.pass) };
    return { ledger, summary };
  });

  console.log(`Spell power divisor linearity: ${out.summary.passed}/${out.summary.total} passed`);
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
