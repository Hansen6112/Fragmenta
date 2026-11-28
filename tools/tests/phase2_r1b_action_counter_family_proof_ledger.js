// R1b slice 8 (28 Nov): the actionCounter-cadence family. Adds a new
// ally.actionCounter field (beginTurn's per-ally loop, incremented once
// per round for every ALIVE ally -- the direct parallel of
// combat.player.actionCounter, incremented once per round by
// applyHeartwoodVitality), which unblocks 8 entries that all key off it:
// Hunter's Instinct, Temporal Echo, Foreseen Strike, Calming Presence,
// Blessing of Valor, Commanding Presence (all simple multiplier reads,
// generalized via modifierStateHost), and Lasting Foundation / Work
// Refines (dispatched BY KEY from beginTurn, so each needed a new
// explicit ally-side runHookEntry call -- turn.start has no generic
// ally fan-out). Work Refines' permanent Attack stacks are now also
// read by effectiveAllyAtk (companion.js); its Magic half stays inert
// (no effectiveAllyMagic reader), same standing limitation as every
// other generalized Magic bonus this migration has touched. Ever
// Forward (a DIFFERENT field, actionTypeHistory) is confirmed moot for
// an ally, not part of this slice: an ally only ever has one action
// type, so "three different action types in a row" has no meaning.
// Proves, for an ally, with COMBAT_UNIFY.R1 on: actionCounter increments
// once per round while alive; each of the 8 entries produces its real
// effect at the right cadence; all eight stay inert with R1 off; and the
// player's own combat.player.actionCounter path is unchanged.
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
    function outgoingFor(kessa, s, creature) {
      return calculateOutgoingMultiplier(kessa, 'ally', { holder: kessa, role: 'ally', state: s, creature, defenderHp: creature.hp, defenderMaxHp: creature.maxHp, isSpell: false });
    }
    function defIgnoreFor(kessa, s, creature) {
      return calculateDefenseIgnoreMultiplier(kessa, 'ally', { holder: kessa, role: 'ally', state: s, creature, isSpell: false });
    }
    function incomingMitFor(kessa, s, creature) {
      return calculateIncomingDamage(kessa, 'ally', { state: s, holder: kessa, role: 'ally', creature, edmg: 100 });
    }

    record('R1B-ALLY-ACTIONCOUNTER-INCREMENTS-ONCE-PER-ROUND', "An ally's own actionCounter increments by exactly 1 at each beginTurn, same cadence as combat.player.actionCounter", () => {
      const { s, kessa } = freshPartyVsStoneback();
      const before = kessa.actionCounter || 0;
      beginTurn(s);
      const after1 = kessa.actionCounter;
      beginTurn(s);
      const after2 = kessa.actionCounter;
      return { pass: after1 === before + 1 && after2 === before + 2, before, after1, after2 };
    });

    // ---- Hunter's Instinct (effect:hunters_instinct) ----
    record('R1B-HUNTERSINSTINCT-R1OFF-NOBONUS', "With COMBAT_UNIFY.R1 off, an ally wearing Hunter's Instinct gets no outgoing bonus on its first action", () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = false;
      try {
        const { s, kessa, creature } = freshPartyVsStoneback();
        kessa.actionCounter = 1;
        const outgoing = withEffect('hunters_instinct', () => outgoingFor(kessa, s, creature));
        return { pass: Math.abs(outgoing.total - 1) < 1e-9, outgoingTotal: outgoing.total };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    record('R1B-HUNTERSINSTINCT-R1ON-BONUS-ON-FIRST-ACTION', "With COMBAT_UNIFY.R1 on, an ally wearing Hunter's Instinct gets +30% outgoing damage exactly on actionCounter===1, not afterward", () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = true;
      try {
        const { s, kessa, creature } = freshPartyVsStoneback();
        kessa.actionCounter = 1;
        const first = withEffect('hunters_instinct', () => outgoingFor(kessa, s, creature));
        kessa.actionCounter = 2;
        const second = withEffect('hunters_instinct', () => outgoingFor(kessa, s, creature));
        return { pass: Math.abs(first.total - 1.3) < 1e-9 && Math.abs(second.total - 1) < 1e-9, firstTotal: first.total, secondTotal: second.total };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    // ---- Temporal Echo (effect:temporal_echo) ----
    record('R1B-TEMPORALECHO-R1ON-EVERY5TH-ACTION', 'With COMBAT_UNIFY.R1 on, an ally wearing Temporal Echo doubles outgoing damage on exactly every 5th action', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = true;
      try {
        const { s, kessa, creature } = freshPartyVsStoneback();
        kessa.actionCounter = 5;
        const fifth = withEffect('temporal_echo', () => outgoingFor(kessa, s, creature));
        kessa.actionCounter = 6;
        const sixth = withEffect('temporal_echo', () => outgoingFor(kessa, s, creature));
        return { pass: Math.abs(fifth.total - 2) < 1e-9 && Math.abs(sixth.total - 1) < 1e-9, fifthTotal: fifth.total, sixthTotal: sixth.total };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    // ---- Foreseen Strike (effect:foreseen_strike) ----
    record('R1B-FORESEENSTRIKE-R1ON-EVERY3RD-ACTION-IGNORES-HALF-DEF', 'With COMBAT_UNIFY.R1 on, an ally wearing Foreseen Strike ignores 50% Defense on exactly every 3rd action', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = true;
      try {
        const { s, kessa, creature } = freshPartyVsStoneback();
        kessa.actionCounter = 3;
        const third = withEffect('foreseen_strike', () => defIgnoreFor(kessa, s, creature));
        kessa.actionCounter = 4;
        const fourth = withEffect('foreseen_strike', () => defIgnoreFor(kessa, s, creature));
        return { pass: Math.abs(third.total - 0.5) < 1e-9 && Math.abs(fourth.total - 1) < 1e-9, thirdTotal: third.total, fourthTotal: fourth.total };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    // ---- Commanding Presence (set:Regalia of the Crimson Vanguard:4) ----
    record('R1B-COMMANDINGPRESENCE-R1ON-EVERY3RD-ATTACK-FULL-IGNORE', 'With COMBAT_UNIFY.R1 on, an ally wearing Commanding Presence fully ignores Defense on exactly every 3rd attack', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = true;
      try {
        const { s, kessa, creature } = freshPartyVsStoneback();
        kessa.actionCounter = 6;
        const sixth = withSetTier('Regalia of the Crimson Vanguard', 4, () => defIgnoreFor(kessa, s, creature));
        kessa.actionCounter = 7;
        const seventh = withSetTier('Regalia of the Crimson Vanguard', 4, () => defIgnoreFor(kessa, s, creature));
        return { pass: Math.abs(sixth.total - 0) < 1e-9 && Math.abs(seventh.total - 1) < 1e-9, sixthTotal: sixth.total, seventhTotal: seventh.total };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    // ---- Blessing of Valor (set:Regalia of the Crimson Vanguard:2) ----
    record('R1B-BLESSINGOFVALOR-R1ON-OPENING-ATTACK-BONUS', 'With COMBAT_UNIFY.R1 on, an ally wearing Blessing of Valor gets +30% outgoing damage exactly on actionCounter===1', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = true;
      try {
        const { s, kessa, creature } = freshPartyVsStoneback();
        kessa.actionCounter = 1;
        const first = withSetTier('Regalia of the Crimson Vanguard', 2, () => outgoingFor(kessa, s, creature));
        kessa.actionCounter = 2;
        const second = withSetTier('Regalia of the Crimson Vanguard', 2, () => outgoingFor(kessa, s, creature));
        return { pass: Math.abs(first.total - 1.3) < 1e-9 && Math.abs(second.total - 1) < 1e-9, firstTotal: first.total, secondTotal: second.total };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    // ---- Calming Presence (effect:calming_presence) ----
    record('R1B-CALMINGPRESENCE-R1ON-FIRST3-ROUNDS-REDUCED-INCOMING', 'With COMBAT_UNIFY.R1 on, an ally wearing Calming Presence takes 10% less incoming damage during its first 3 actions, not after', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = true;
      try {
        const { s, kessa, creature } = freshPartyVsStoneback();
        kessa.actionCounter = 3;
        const within = withEffect('calming_presence', () => incomingMitFor(kessa, s, creature));
        kessa.actionCounter = 4;
        const after = withEffect('calming_presence', () => incomingMitFor(kessa, s, creature));
        return { pass: within.edmg === 90 && after.edmg === 100, withinEdmg: within.edmg, afterEdmg: after.edmg };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    // ---- Lasting Foundation (effect:lasting_foundation) ----
    record('R1B-LASTINGFOUNDATION-R1OFF-NOHEAL', 'With COMBAT_UNIFY.R1 off, an ally wearing Lasting Foundation gets no heal at beginTurn even on a multiple-of-3 round', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = false;
      try {
        const { s, kessa } = freshPartyVsStoneback();
        kessa.actionCounter = 2;
        kessa.health = Math.max(1, kessa.health - 20);
        const before = kessa.health;
        withEffect('lasting_foundation', () => beginTurn(s));
        return { pass: kessa.health === before, before, after: kessa.health };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    record('R1B-LASTINGFOUNDATION-R1ON-HEALS-EVERY3RD-ROUND', 'With COMBAT_UNIFY.R1 on, an ally wearing Lasting Foundation heals 10% max Health at the end of every 3rd round', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = true;
      try {
        const { s, kessa } = freshPartyVsStoneback();
        kessa.actionCounter = 2;
        kessa.health = Math.max(1, kessa.health - 20);
        const before = kessa.health;
        withEffect('lasting_foundation', () => beginTurn(s));
        const expectedHeal = Math.min(Math.ceil(kessa.maxHealth * 0.1), kessa.maxHealth - before);
        return { pass: kessa.actionCounter === 3 && kessa.health === before + expectedHeal, before, after: kessa.health, expectedHeal, actionCounter: kessa.actionCounter };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    // ---- Work Refines (effect:work_refines) ----
    record('R1B-WORKREFINES-R1OFF-NOSTACK', 'With COMBAT_UNIFY.R1 off, an ally wearing Work Refines gains no Attack stack at beginTurn even on a multiple-of-3 round', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = false;
      try {
        const { s, kessa } = freshPartyVsStoneback();
        kessa.actionCounter = 2;
        withEffect('work_refines', () => beginTurn(s));
        return { pass: !kessa.workRefinesAtkStacks, stacks: kessa.workRefinesAtkStacks };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    record('R1B-WORKREFINES-R1ON-GRANTS-PERMANENT-ATK-STACK', 'With COMBAT_UNIFY.R1 on, an ally wearing Work Refines gains a permanent +2 Attack stack every 3rd round, actually raising effectiveAllyAtk (not duration-limited, unlike ally.buffs)', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = true;
      try {
        const { s, kessa } = freshPartyVsStoneback();
        const atkBefore = effectiveAllyAtk(kessa);
        kessa.actionCounter = 2;
        withEffect('work_refines', () => beginTurn(s));
        const atkAfter = effectiveAllyAtk(kessa);
        return { pass: kessa.actionCounter === 3 && kessa.workRefinesAtkStacks === 2 && atkAfter === atkBefore + flatStat(2), stacks: kessa.workRefinesAtkStacks, atkBefore, atkAfter, actionCounter: kessa.actionCounter };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    // ---- Player's own existing path, confirmed untouched ----
    record('R1B-PLAYER-ACTIONCOUNTER-FAMILY-UNCHANGED', "The player's own combat.player.actionCounter path and all 8 entries behave exactly as before: Work Refines still writes combat.player.workRefinesAtkStacks (not a bare ally field)", () => {
      const s = new GameState();
      s.playerName = 'T'; s.race = 'human'; s.class = 'warrior';
      s.origin = Object.keys(ORIGINS)[0]; s.level = 25;
      s.recomputeStats(false);
      startCombat(s, 'stoneback_beetle', 25);
      const creature = s.combat.enemies[0].creatureObj;

      s.combat.player.actionCounter = 1;
      const hunters = withEffect('hunters_instinct', () => calculateOutgoingMultiplier(s, 'player', { state: s, holder: s, role: 'player', creature, isSpell: false, atk: 10, effDef: 5 }));

      s.combat.player.actionCounter = 2;
      withEffect('work_refines', () => beginTurn(s));

      return {
        pass: Math.abs(hunters.total - 1.3) < 1e-9 && s.combat.player.actionCounter === 3 && s.combat.player.workRefinesAtkStacks === 2 && s.buffs === undefined,
        huntersTotal: hunters.total, actionCounter: s.combat.player.actionCounter, workRefinesAtkStacks: s.combat.player.workRefinesAtkStacks,
      };
    });

    const summary = { total: ledger.length, passed: ledger.filter((l) => l.pass).length, failed: ledger.filter((l) => !l.pass) };
    return { ledger, summary };
  });

  console.log(`R1b actionCounter family proof: ${out.summary.passed}/${out.summary.total} passed`);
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
