// R1b slice 7 (28 Nov): five small, independently-scoped widenings that
// each turned out to need only a surgical fix once the real dispatch
// plumbing was read:
// - Bonecaller:6 (Bleed Exploitation): the ally outgoing call site
//   (actions.js allyPlain) was simply missing `state` in its ctx --
//   bleedExploitationMultiplier reads the shared activeEnemySlot(state.
//   combat).bleed, a status the TARGET carries regardless of who
//   inflicted it, so an ally benefits from the player's own Deep Cut.
// - Faithful Heart / Heartward Bond (applyAndReact.onStatusApplied):
//   the dispatch (threadStatusAppliedDuration) was ALREADY generic --
//   every Avatar-of-X trigger already calls it with (holder, holderRole)
//   -- only these two entries' own holders/when and heartwardBondGrant's
//   hardcoded combat.player writes needed fixing (now via
//   grantTemporaryStatBuff).
// - Endless Current (heal.applied): same shape -- heal.applied already
//   dispatches generically (healFighter); only endlessCurrentOnHeal's
//   hardcoded combat.player writes needed fixing (modifierStateHost +
//   grantTemporaryStatBuff).
// - Timeless Guard (rollToHit.defender): cooldownGatedBlock was already
//   fully holder-generic, and the ally-"miss"-phase dispatch already
//   existed (pipeline.js's allyMissChain) -- only a new ally-side
//   tickModifierCooldown call (beginTurn) was missing.
// - Overflowing Life (heal.overflow): same shape as Endless Current --
//   heal.overflow already dispatches generically; only the behavior's
//   own `!ctx.holder.combat` guard (which would have blocked an ally
//   dispatch outright) needed narrowing to player-only.
// Proves, for an ally, with COMBAT_UNIFY.R1 on: each of the five
// actually produces its real effect, stays silent/unaffected with R1
// off, and the player's own path is unchanged.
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

    // ---- Bonecaller:6 (Bleed Exploitation) ----
    record('R1B-BONECALLER-R1OFF-NOBONUS', 'With COMBAT_UNIFY.R1 off, an ally wearing Bonecaller:6 gets no outgoing bonus against a bleeding target', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = false;
      try {
        const { s, kessa, creature } = freshPartyVsStoneback();
        s.combat.enemies[0].statuses.bleed = { turnsLeft: 3, stacks: 1, dotPerTurn: 1, appliedBy: 'player' };
        const outgoing = withSetTier('Bonecaller', 6, () => calculateOutgoingMultiplier(kessa, 'ally', { holder: kessa, role: 'ally', state: s, creature, defenderHp: creature.hp, defenderMaxHp: creature.maxHp, isSpell: false }));
        return { pass: Math.abs(outgoing.total - 1) < 1e-9, outgoingTotal: outgoing.total };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    record('R1B-BONECALLER-R1ON-GRANTS-BONUS-VS-BLEEDING-TARGET', 'With COMBAT_UNIFY.R1 on, an ally wearing Bonecaller:6 gets +20% outgoing damage against a bleeding target (the bleed can be the player\'s own Deep Cut -- a shared target status)', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = true;
      try {
        const { s, kessa, creature } = freshPartyVsStoneback();
        s.combat.enemies[0].statuses.bleed = { turnsLeft: 3, stacks: 1, dotPerTurn: 1, appliedBy: 'player' };
        const outgoing = withSetTier('Bonecaller', 6, () => calculateOutgoingMultiplier(kessa, 'ally', { holder: kessa, role: 'ally', state: s, creature, defenderHp: creature.hp, defenderMaxHp: creature.maxHp, isSpell: false }));
        return { pass: Math.abs(outgoing.total - 1.2) < 1e-9, outgoingTotal: outgoing.total };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    record('R1B-BONECALLER-R1ON-NO-BONUS-WITHOUT-BLEED', 'With COMBAT_UNIFY.R1 on but the target NOT bleeding, Bonecaller:6 grants no bonus', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = true;
      try {
        const { s, kessa, creature } = freshPartyVsStoneback();
        const outgoing = withSetTier('Bonecaller', 6, () => calculateOutgoingMultiplier(kessa, 'ally', { holder: kessa, role: 'ally', state: s, creature, defenderHp: creature.hp, defenderMaxHp: creature.maxHp, isSpell: false }));
        return { pass: Math.abs(outgoing.total - 1) < 1e-9, outgoingTotal: outgoing.total };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    // Bug fix (1 Jan 2027), Bug 38: bleedExploitationMultiplier used to
    // check activeEnemySlot(state.combat) unconditionally -- "whoever is
    // currently faced" -- instead of the actual creature this specific
    // hit is against (ctx.creature, already available on this exact
    // hook -- see Dragonslayer's own sibling entry just above, which
    // reads it correctly). A splash/multi-target hit (Cleave, Storm of
    // Steel, a Hadrian packSplash active) can land on some OTHER enemy
    // while activeIndex stays pointed at the one being faced, so this
    // proves the bonus now tracks the REAL target -- bleeding, even
    // though the one being faced (enemies[0]) is not -- rather than the
    // one merely being faced.
    record('R1B-BONECALLER-R1ON-CHECKS-THE-REAL-TARGET-NOT-WHOEVER-IS-BEING-FACED', "With COMBAT_UNIFY.R1 on, Bonecaller:6 grants its +20% against a SPLASH target that's bleeding, even though the enemy being faced (not bleeding) is a different creature entirely", () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = true;
      try {
        const { s, kessa } = freshPartyVsStoneback();
        const template = BESTIARY.stoneback_beetle;
        const splashCreature = buildFightCreature(template, 25, template.dangerClass, 'stoneback_beetle');
        const splashRecord = buildSummonedEnemyRecord('stoneback_beetle', splashCreature, 'test', false, null, true);
        s.combat.enemies.push(splashRecord);
        splashRecord.statuses.bleed = { turnsLeft: 3, stacks: 1, dotPerTurn: 1, appliedBy: 'player' };
        // enemies[0] (the one being faced, activeIndex === 0) is deliberately left NOT bleeding.
        const outgoing = withSetTier('Bonecaller', 6, () => calculateOutgoingMultiplier(kessa, 'ally', { holder: kessa, role: 'ally', state: s, creature: splashCreature, defenderHp: splashRecord.hp, defenderMaxHp: splashRecord.maxHp, isSpell: false }));
        return { pass: Math.abs(outgoing.total - 1.2) < 1e-9, outgoingTotal: outgoing.total, activeIndex: s.combat.activeIndex, activeBleeding: !!s.combat.enemies[0].statuses.bleed };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    // ---- Faithful Heart / Heartward Bond (applyAndReact.onStatusApplied) ----
    record('R1B-HEARTWARDBOND-R1OFF-INERT', 'With COMBAT_UNIFY.R1 off, an ally wearing Heartward Bond (Eternal Heart:4) gets no Attack/Defense buff when a beneficial effect is self-granted', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = false;
      try {
        const { kessa } = freshPartyVsStoneback();
        withSetTier('Regalia of the Eternal Heart', 4, () => applyBeneficialEffectBonuses(kessa, 'ally', 3));
        return { pass: !(kessa.buffs && kessa.buffs.atk), buffs: kessa.buffs };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    record('R1B-HEARTWARDBOND-R1ON-GRANTS-ATK-DEF-BUFF', 'With COMBAT_UNIFY.R1 on, an ally wearing Heartward Bond gets +2 Attack/Defense/Magic for the granted duration when a beneficial effect is self-granted (via the already-generic threadStatusAppliedDuration dispatch)', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = true;
      try {
        const { kessa } = freshPartyVsStoneback();
        const dur = withSetTier('Regalia of the Eternal Heart', 4, () => applyBeneficialEffectBonuses(kessa, 'ally', 3));
        return {
          pass: dur === 3 && kessa.buffs.atk.turns === 3 && kessa.buffs.atk.amount === flatStat(2) && kessa.buffs.def.turns === 3 && kessa.buffs.def.amount === flatStat(2) && kessa.buffs.magic.turns === 3 && kessa.buffs.magic.amount === flatStat(2),
          dur, buffs: kessa.buffs,
        };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    record('R1B-FAITHFULHEART-R1ON-EXTENDS-DURATION-FOR-ALLY', "With COMBAT_UNIFY.R1 on, an ally wearing BOTH Faithful Heart and Heartward Bond gets the +2 buffs for duration+1 (Faithful Heart's own extension, holder-agnostic)", () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = true;
      try {
        const { kessa } = freshPartyVsStoneback();
        const orig = window.hasEffect;
        window.hasEffect = (obj, id) => id === 'faithful_heart' || orig(obj, id);
        let dur;
        try {
          dur = withSetTier('Regalia of the Eternal Heart', 4, () => applyBeneficialEffectBonuses(kessa, 'ally', 3));
        } finally { window.hasEffect = orig; }
        return { pass: dur === 4 && kessa.buffs.atk.turns === 4, dur, buffs: kessa.buffs };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    // ---- Endless Current (heal.applied) ----
    record('R1B-ENDLESSCURRENT-R1OFF-INERT', 'With COMBAT_UNIFY.R1 off, an ally wearing Endless Current (Endless Tide:4) gets no buff from a self-heal', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = false;
      try {
        const { s, kessa } = freshPartyVsStoneback();
        kessa.health = Math.max(1, kessa.health - 10);
        withSetTier('Regalia of the Endless Tide', 4, () => healFighter(kessa, 'ally', 5, 'test', { state: s, holder: kessa, role: 'ally' }));
        return { pass: !(kessa.buffs && kessa.buffs.atk) && !kessa.endlessCurrentStacks, buffs: kessa.buffs, stacks: kessa.endlessCurrentStacks };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    record('R1B-ENDLESSCURRENT-R1ON-STACKS-AND-GRANTS-BUFFS', 'With COMBAT_UNIFY.R1 on, an ally wearing Endless Current gains a stack and +4 Attack/Defense/Magic (2 per stack) for 3 rounds on a self-heal', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = true;
      try {
        const { s, kessa } = freshPartyVsStoneback();
        kessa.health = Math.max(1, kessa.health - 10);
        withSetTier('Regalia of the Endless Tide', 4, () => healFighter(kessa, 'ally', 5, 'test', { state: s, holder: kessa, role: 'ally' }));
        return {
          pass: kessa.endlessCurrentStacks === 1 && kessa.buffs.atk.turns === 3 && kessa.buffs.atk.amount === flatStat(2) && kessa.buffs.def.amount === flatStat(2) && kessa.buffs.magic.amount === flatStat(2),
          stacks: kessa.endlessCurrentStacks, buffs: kessa.buffs,
        };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    // ---- Timeless Guard (rollToHit.defender) ----
    record('R1B-TIMELESSGUARD-R1OFF-NOBLOCK', 'With COMBAT_UNIFY.R1 off, an ally wearing Timeless Guard never blocks an attack outright', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = false;
      try {
        const { s, kessa, creature } = freshPartyVsStoneback();
        const result = withSetTier('Regalia of the Eternal Hour', 6, () => withForcedHit(() => resolveEnemyAttackOnAlly(s, creature, kessa, null, { accBonus: 0, dmgMultBonus: 0.1 })));
        const blocked = result.lines.some((l) => l.includes('Timeless Guard'));
        return { pass: !blocked, blocked, lines: result.lines };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    record('R1B-TIMELESSGUARD-R1ON-BLOCKS-THEN-COOLS-DOWN', "With COMBAT_UNIFY.R1 on, an ally wearing Timeless Guard (effect presence) blocks an incoming attack outright via the already-generic cooldownGatedBlock behavior, then can't again until its cooldown (ticked by the new ally-side beginTurn call) reaches 0", () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = true;
      const orig = window.hasEffect;
      window.hasEffect = (obj, id) => id === 'timeless_guard' || orig(obj, id);
      try {
        const { s, kessa, creature } = freshPartyVsStoneback();
        const first = withForcedHit(() => resolveEnemyAttackOnAlly(s, creature, kessa, null, { accBonus: 0, dmgMultBonus: 0.1 }));
        const firstBlocked = first.lines.some((l) => l.includes('Timeless Guard'));
        const healthAfterFirst = kessa.health;
        const second = withForcedHit(() => resolveEnemyAttackOnAlly(s, creature, kessa, null, { accBonus: 0, dmgMultBonus: 0.1 }));
        const secondBlocked = second.lines.some((l) => l.includes('Timeless Guard'));
        for (let i = 0; i < 3; i++) beginTurn(s);
        const third = withForcedHit(() => resolveEnemyAttackOnAlly(s, creature, kessa, null, { accBonus: 0, dmgMultBonus: 0.1 }));
        const thirdBlocked = third.lines.some((l) => l.includes('Timeless Guard'));
        return { pass: firstBlocked && !secondBlocked && thirdBlocked, firstBlocked, secondBlocked, thirdBlocked, healthAfterFirst };
      } finally { window.hasEffect = orig; COMBAT_UNIFY.R1 = origR1; }
    });

    // ---- Overflowing Life (heal.overflow) ----
    record('R1B-OVERFLOWINGLIFE-R1OFF-INERT', 'With COMBAT_UNIFY.R1 off, an ally wearing Overflowing Life (First Bloom:4) gets no Temporary Health from overhealing', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = false;
      try {
        const { s, kessa } = freshPartyVsStoneback();
        kessa.health = kessa.maxHealth - 1;
        withSetTier('Regalia of the First Bloom', 4, () => healFighter(kessa, 'ally', 50, 'test', { state: s, holder: kessa, role: 'ally' }));
        return { pass: !kessa.tempHealth, tempHealth: kessa.tempHealth };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    record('R1B-OVERFLOWINGLIFE-R1ON-CONVERTS-OVERFLOW', 'With COMBAT_UNIFY.R1 on, an ally wearing Overflowing Life converts unhealed overflow into Temporary Health, capped at 30% max Health', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = true;
      try {
        const { s, kessa } = freshPartyVsStoneback();
        kessa.health = kessa.maxHealth - 1;
        const result = withSetTier('Regalia of the First Bloom', 4, () => healFighter(kessa, 'ally', 50, 'test', { state: s, holder: kessa, role: 'ally' }));
        const expectedOverflow = Math.min(Math.round(kessa.maxHealth * 0.3), 49);
        return { pass: kessa.tempHealth === expectedOverflow, tempHealth: kessa.tempHealth, expectedOverflow, lines: result.lines };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    // ---- Player's own existing paths, confirmed untouched ----
    record('R1B-PLAYER-ALL-FIVE-UNCHANGED', "The player's own Bonecaller/Heartward Bond/Endless Current/Timeless Guard/Overflowing Life paths still write combat.player.* fields directly, not a bare .buffs/.tempHealth object", () => {
      const s = new GameState();
      s.playerName = 'T'; s.race = 'human'; s.class = 'warrior';
      s.origin = Object.keys(ORIGINS)[0]; s.level = 25;
      s.recomputeStats(false);
      startCombat(s, 'stoneback_beetle', 25);
      const creature = s.combat.enemies[0].creatureObj;

      s.combat.enemies[0].statuses.bleed = { turnsLeft: 3, stacks: 1, dotPerTurn: 1, appliedBy: 'player' };
      const bonecallerOutgoing = withSetTier('Bonecaller', 6, () => calculateOutgoingMultiplier(s, 'player', { state: s, holder: s, role: 'player', creature, defenderHp: creature.hp, defenderMaxHp: creature.maxHp, isSpell: false }));

      const hwbDur = withSetTier('Regalia of the Eternal Heart', 4, () => applyBeneficialEffectBonuses(s, 'player', 3));

      s.health = Math.max(1, s.health - 10);
      withSetTier('Regalia of the Endless Tide', 4, () => healFighter(s, 'player', 5, 'test', { state: s, holder: s, role: 'player' }));

      s.health = s.maxHealth - 1;
      withSetTier('Regalia of the First Bloom', 4, () => healFighter(s, 'player', 50, 'test', { state: s, holder: s, role: 'player' }));

      return {
        pass: Math.abs(bonecallerOutgoing.total - 1.2) < 1e-9
          && hwbDur === 3 && s.combat.player.atkBuffAmount === flatStat(2) && s.combat.player.defBuffAmount === flatStat(2) && s.combat.player.magicBuffAmount === flatStat(2)
          && s.combat.player.endlessCurrentStacks === 1
          && s.combat.player.tempHealth === Math.min(Math.round(s.maxHealth * 0.3), 49)
          && s.buffs === undefined,
        bonecallerOutgoing: bonecallerOutgoing.total, hwbDur,
        combatPlayer: { atkBuffAmount: s.combat.player.atkBuffAmount, defBuffAmount: s.combat.player.defBuffAmount, magicBuffAmount: s.combat.player.magicBuffAmount, endlessCurrentStacks: s.combat.player.endlessCurrentStacks, tempHealth: s.combat.player.tempHealth },
      };
    });

    const summary = { total: ledger.length, passed: ledger.filter((l) => l.pass).length, failed: ledger.filter((l) => !l.pass) };
    return { ledger, summary };
  });

  console.log(`R1b Bonecaller/Heartward Bond/Endless Current/Timeless Guard/Overflowing Life proof: ${out.summary.passed}/${out.summary.total} passed`);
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
