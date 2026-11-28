// R1b slice 10 (28 Nov): Threads of Consequence and Every Choice
// Matters, both on applyAndReact.onZeroDamage -- a hook with NO
// ally-side dispatch at all before this slice (its only call site,
// applyDodgeBlockNegateBonuses, fires at the same 5 "enemy's
// retaliation on the PLAYER dealt 0 damage" locations maybeRiposte
// uses). The ally pipeline has its own single chokepoint
// (resolveEnemyAttackOnAlly, pipeline.js) already proven in R1b slice 1
// for applyAndReact.onLowHealth -- this slice adds the SAME signal for
// "dealt 0 damage" at its two possible exits: a miss (the function's
// own `!hitInfo.hit` early return) and a landed-but-fully-mitigated hit
// (applyAndReact's own ally-target branch, right alongside slice 9's
// onHitTaken dispatch). Threads of Consequence's own GRANT side moved
// off its former inline if-block (applyDodgeBlockNegateBonuses,
// combat.js) onto this hook as a real registry entry for the first
// time, matching Every Choice Matters' own shape exactly.
// Proves, for an ally, with COMBAT_UNIFY.R1 on: a miss grants both
// effects; a landed-but-zeroed hit ALSO grants both; both stay inert
// with R1 off; Every Choice Matters' permanent Attack stack actually
// raises effectiveAllyAtk; Threads of Consequence's pending flag
// actually raises the ally's own outgoing damage, then resets on the
// ally's own very next attack (mirroring rollPlayerDamage's own
// unconditional reset); and the player's own paths are unchanged.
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
    function withForcedMiss(fn) {
      const oc = window.attackConnects;
      window.attackConnects = () => false;
      try { return fn(); } finally { window.attackConnects = oc; }
    }
    function withForcedHit(fn) {
      const oc = window.attackConnects;
      window.attackConnects = () => true;
      try { return fn(); } finally { window.attackConnects = oc; }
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

    // ---- Miss path (resolveEnemyAttackOnAlly's own early return) ----
    record('R1B-ZERODAMAGE-MISS-R1OFF-NOBONUS', 'With COMBAT_UNIFY.R1 off, an enemy missing an ally wearing both sets grants neither Every Choice Matters nor Threads of Consequence', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = false;
      try {
        const { s, kessa, creature } = withEffect('every_choice_matters', () => withSetTier('Regalia of the Woven Thread', 4, () => freshPartyVsStoneback()));
        withSetTier('Regalia of the Woven Thread', 4, () => withEffect('every_choice_matters', () => withForcedMiss(() => resolveEnemyAttackOnAlly(s, creature, kessa, null, { accBonus: 0, dmgMultBonus: 0.1 }))));
        return { pass: !kessa.everyChoiceAtkStacks && !kessa.threadsOfConsequencePending, atkStacks: kessa.everyChoiceAtkStacks, pending: kessa.threadsOfConsequencePending };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    record('R1B-ZERODAMAGE-MISS-R1ON-GRANTS-BOTH', 'With COMBAT_UNIFY.R1 on, an enemy missing an ally wearing both sets grants Every Choice Matters (+1 stack, raising effectiveAllyAtk) AND sets Threads of Consequence pending', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = true;
      try {
        const { s, kessa, creature } = withEffect('every_choice_matters', () => withSetTier('Regalia of the Woven Thread', 4, () => freshPartyVsStoneback()));
        const atkBefore = effectiveAllyAtk(kessa);
        const result = withSetTier('Regalia of the Woven Thread', 4, () => withEffect('every_choice_matters', () => withForcedMiss(() => resolveEnemyAttackOnAlly(s, creature, kessa, null, { accBonus: 0, dmgMultBonus: 0.1 }))));
        const atkAfter = effectiveAllyAtk(kessa);
        const everyChoiceLine = result.lines.some((l) => l.includes('Every Choice Matters'));
        const threadsLine = result.lines.some((l) => l.includes('Threads of Consequence'));
        return {
          pass: kessa.everyChoiceAtkStacks === 1 && atkAfter === atkBefore + flatStat(2) && kessa.threadsOfConsequencePending === true && everyChoiceLine && threadsLine,
          atkStacks: kessa.everyChoiceAtkStacks, atkBefore, atkAfter, pending: kessa.threadsOfConsequencePending, lines: result.lines,
        };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    // ---- Landed-but-zeroed path (applyAndReact's own ally-target branch) ----
    record('R1B-ZERODAMAGE-LANDEDZERO-R1ON-GRANTS-BOTH', 'With COMBAT_UNIFY.R1 on, an enemy attack that LANDS but deals exactly 0 damage (creature.atk forced to 0) ALSO grants both -- not just a miss', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = true;
      try {
        const { s, kessa, creature } = withEffect('every_choice_matters', () => withSetTier('Regalia of the Woven Thread', 4, () => freshPartyVsStoneback()));
        creature.atk = 0;
        const result = withSetTier('Regalia of the Woven Thread', 4, () => withEffect('every_choice_matters', () => withForcedHit(() => resolveEnemyAttackOnAlly(s, creature, kessa, null, { accBonus: 0, dmgMultBonus: 0 }))));
        return { pass: kessa.everyChoiceAtkStacks === 1 && kessa.threadsOfConsequencePending === true, atkStacks: kessa.everyChoiceAtkStacks, pending: kessa.threadsOfConsequencePending, lines: result.lines };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    record('R1B-ZERODAMAGE-REALHIT-R1ON-GRANTS-NEITHER', 'With COMBAT_UNIFY.R1 on, a REAL (nonzero-damage) landed hit grants neither -- the signal is specifically "dealt 0 damage", not "was hit at all"', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = true;
      try {
        const { s, kessa, creature } = withEffect('every_choice_matters', () => withSetTier('Regalia of the Woven Thread', 4, () => freshPartyVsStoneback()));
        withSetTier('Regalia of the Woven Thread', 4, () => withEffect('every_choice_matters', () => withForcedHit(() => resolveEnemyAttackOnAlly(s, creature, kessa, null, { accBonus: 0, dmgMultBonus: 0.1 }))));
        return { pass: !kessa.everyChoiceAtkStacks && !kessa.threadsOfConsequencePending, atkStacks: kessa.everyChoiceAtkStacks, pending: kessa.threadsOfConsequencePending };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    // ---- Threads of Consequence's own consumption + reset ----
    record('R1B-THREADSOFCONSEQUENCE-R1ON-BOOSTS-NEXT-ALLY-ATTACK-THEN-RESETS', "With COMBAT_UNIFY.R1 on, an ally's pending Threads of Consequence raises its NEXT attack's outgoing damage by 40%, then resets to false regardless (mirroring rollPlayerDamage's own unconditional reset)", () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = true;
      try {
        const { s, kessa, creature } = withSetTier('Regalia of the Woven Thread', 4, () => freshPartyVsStoneback());
        kessa.threadsOfConsequencePending = true;
        const pending = withSetTier('Regalia of the Woven Thread', 4, () => calculateOutgoingMultiplier(kessa, 'ally', { holder: kessa, role: 'ally', state: s, creature, defenderHp: creature.hp, defenderMaxHp: creature.maxHp, isSpell: false }));
        const action = { kit: null, ability: null, formula: 'allyPlain' };
        PIPELINE_FORMULAS.allyPlain(makeAllyCombatant(kessa), makeEnemyCombatant(s, s.combat.enemies[0], s.combat.activeIndex), action, { state: s }, {});
        return { pass: Math.abs(pending.total - 1.4) < 1e-9 && kessa.threadsOfConsequencePending === false, pendingTotal: pending.total, pendingAfterAttack: kessa.threadsOfConsequencePending };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    record('R1B-THREADSOFCONSEQUENCE-R1OFF-INERT', 'With COMBAT_UNIFY.R1 off, an ally with pending Threads of Consequence (forced directly) gets no outgoing bonus', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = false;
      try {
        const { s, kessa, creature } = withSetTier('Regalia of the Woven Thread', 4, () => freshPartyVsStoneback());
        kessa.threadsOfConsequencePending = true;
        const outgoing = withSetTier('Regalia of the Woven Thread', 4, () => calculateOutgoingMultiplier(kessa, 'ally', { holder: kessa, role: 'ally', state: s, creature, defenderHp: creature.hp, defenderMaxHp: creature.maxHp, isSpell: false }));
        return { pass: Math.abs(outgoing.total - 1) < 1e-9, outgoingTotal: outgoing.total };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    // ---- Player's own existing path, confirmed untouched ----
    record('R1B-PLAYER-THREADSOFCONSEQUENCE-EVERYCHOICE-UNCHANGED', "The player's own Every Choice Matters/Threads of Consequence paths still write combat.player.* fields directly, fire from the same applyDodgeBlockNegateBonuses call sites (now via the registry's own fan-out instead of an inline if-block for Threads of Consequence), and still reset on the player's own next rollPlayerDamage call", () => {
      const s = new GameState();
      s.playerName = 'T'; s.race = 'human'; s.class = 'warrior';
      s.origin = Object.keys(ORIGINS)[0]; s.level = 25;
      s.recomputeStats(false);
      startCombat(s, 'stoneback_beetle', 25);
      const creature = s.combat.enemies[0].creatureObj;
      const atkBefore = computeEffectivePlayerAtk(s, 0);

      const lines = withSetTier('Regalia of the Woven Thread', 4, () => withEffect('every_choice_matters', () => applyDodgeBlockNegateBonuses(s)));
      const atkAfter = computeEffectivePlayerAtk(s, 0);
      const pendingBeforeRoll = s.combat.player.threadsOfConsequencePending;

      const outgoingBefore = withSetTier('Regalia of the Woven Thread', 4, () => calculateOutgoingMultiplier(s, 'player', { state: s, holder: s, role: 'player', creature, isSpell: false, atk: 10, effDef: 5, defenderHp: creature.hp, defenderMaxHp: creature.maxHp }));
      rollPlayerDamage(s, creature, null);
      const pendingAfterRoll = s.combat.player.threadsOfConsequencePending;

      return {
        pass: s.combat.player.everyChoiceAtkStacks === 1 && atkAfter === atkBefore + flatStat(2) && pendingBeforeRoll === true
          && Math.abs(outgoingBefore.total - 1.4) < 1e-9 && pendingAfterRoll === false
          && lines.some((l) => l.includes('Every Choice Matters')) && lines.some((l) => l.includes('Threads of Consequence'))
          && s.buffs === undefined,
        everyChoiceAtkStacks: s.combat.player.everyChoiceAtkStacks, atkBefore, atkAfter, pendingBeforeRoll, outgoingBefore: outgoingBefore.total, pendingAfterRoll, lines,
      };
    });

    const summary = { total: ledger.length, passed: ledger.filter((l) => l.pass).length, failed: ledger.filter((l) => !l.pass) };
    return { ledger, summary };
  });

  console.log(`R1b Threads of Consequence / Every Choice Matters proof: ${out.summary.passed}/${out.summary.total} passed`);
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
