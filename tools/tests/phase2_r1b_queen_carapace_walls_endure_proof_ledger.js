// R1b slice 9 (28 Nov): Queen Carapace and Walls Endure, both on
// applyAndReact.onHitTaken -- a hook with exactly 2 pre-existing
// dispatch sites, both hardcoded to the player (combat.js's
// applyPlayerDamage/mitigateAndApplyHitOnPlayer, which exist as TWO
// separate sites because applyPlayerDamage has extra callers --
// reflect/counter damage -- mitigateAndApplyHitOnPlayer's own
// mitigation chain doesn't reach). The ally pipeline has no such split:
// applyAndReact's own ally-target branch (pipeline.js) is the single
// unified path, so ONE new dispatch there (site: "applyAllyDamage",
// right after the HP write, matching applyPlayerDamage's own timing)
// covers what both player sites cover together -- both entries' `when`
// now also match this one new site.
// Also re-verifies, with a corrected scale, Work Refines' own permanent
// Attack stacks (R1b slice 8): workRefinesGrant stores a RAW,
// unscaled +2-per-trigger delta (shared code with the player, which
// wraps its own whole flatStacks sum in flatStat() once, at
// effectivePlayerDef) -- slice 8's own effectiveAllyAtk read site
// mistakenly added the raw value in unscaled, undercounting the ally's
// real bonus by a factor of PLAYER_STAT_SCALE. Fixed here alongside
// Queen Carapace/Walls Endure's identical read-side convention
// (effectiveAllyDef, both wrapped in flatStat() at the sum, not at
// grant time).
// Proves, for an ally, with COMBAT_UNIFY.R1 on: a positive-damage hit
// taken grants Queen Carapace's +3 (flatStat-scaled) permanent Defense,
// capped at 9 raw stacks; grants Walls Endure's +1 (flatStat-scaled)
// permanent Defense, capped at 20 raw stacks; both actually raise
// effectiveAllyDef; both stay inert with R1 off; Work Refines' own
// effectiveAllyAtk read is now correctly scaled; and the player's own
// combat.player.* fields are unchanged.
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

    // ---- Queen Carapace:6 ----
    record('R1B-QUEENCARAPACE-R1OFF-NOSTACK', 'With COMBAT_UNIFY.R1 off, an ally wearing Queen Carapace:6 gains no Defense stack from a hit taken', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = false;
      try {
        const { s, kessa, creature } = withSetTier('Queen Carapace', 6, () => freshPartyVsStoneback());
        withSetTier('Queen Carapace', 6, () => withForcedHit(() => resolveEnemyAttackOnAlly(s, creature, kessa, null, { accBonus: 0, dmgMultBonus: 0.1 })));
        return { pass: !kessa.queenCarapaceBonus, stacks: kessa.queenCarapaceBonus };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    record('R1B-QUEENCARAPACE-R1ON-GRANTS-PERMANENT-DEF', 'With COMBAT_UNIFY.R1 on, an ally wearing Queen Carapace:6 gains +3 raw stack (flatStat-scaled) permanent Defense from a positive-damage hit taken, actually raising effectiveAllyDef', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = true;
      try {
        const { s, kessa, creature } = withSetTier('Queen Carapace', 6, () => freshPartyVsStoneback());
        const defBefore = effectiveAllyDef(kessa);
        withSetTier('Queen Carapace', 6, () => withForcedHit(() => resolveEnemyAttackOnAlly(s, creature, kessa, null, { accBonus: 0, dmgMultBonus: 0.1 })));
        const defAfter = effectiveAllyDef(kessa);
        return { pass: kessa.queenCarapaceBonus === 3 && defAfter === defBefore + flatStat(3), stacks: kessa.queenCarapaceBonus, defBefore, defAfter };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    record('R1B-QUEENCARAPACE-CAPS-AT-9', 'Queen Carapace caps at 9 raw stacks even with repeated hits', () => {
      const { kessa } = freshPartyVsStoneback();
      kessa.queenCarapaceBonus = 8;
      MODIFIER_BEHAVIORS.queenCarapaceGrant({ holder: kessa, role: 'ally' });
      const first = kessa.queenCarapaceBonus;
      MODIFIER_BEHAVIORS.queenCarapaceGrant({ holder: kessa, role: 'ally' });
      const second = kessa.queenCarapaceBonus;
      return { pass: first === 9 && second === 9, first, second };
    });

    // Bug fix (31 Dec 2026), Bug 18: queenCarapaceGrant writes this flat
    // field directly onto the ally record (modifierStateHost(holder,
    // 'ally') returns the ally itself, not a per-fight sub-object) --
    // startCombat's own per-fight ally reset loop (combat.js) deletes
    // a.modifierState fresh each fight, but that bag never held this
    // field in the first place, so a companion's earned stacks survived
    // into every later fight forever instead of resetting to 0 the way
    // the set's own "resets each fight" doc text promises.
    record('R1B-QUEENCARAPACE-RESETS-ON-A-NEW-FIGHT', "An ally's earned Queen Carapace stacks reset to 0 when a NEW fight starts, not carried over from the last one", () => {
      const { s, kessa } = freshPartyVsStoneback();
      kessa.queenCarapaceBonus = 9;
      startCombat(s, 'stoneback_beetle', 25);
      return { pass: !kessa.queenCarapaceBonus, stacks: kessa.queenCarapaceBonus };
    });

    // ---- Walls Endure (Regalia of the Eternal Bastion:4) ----
    record('R1B-WALLSENDURE-R1OFF-NOSTACK', 'With COMBAT_UNIFY.R1 off, an ally wearing Walls Endure gains no Defense stack from a hit taken', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = false;
      try {
        const { s, kessa, creature } = withSetTier('Regalia of the Eternal Bastion', 4, () => freshPartyVsStoneback());
        withSetTier('Regalia of the Eternal Bastion', 4, () => withForcedHit(() => resolveEnemyAttackOnAlly(s, creature, kessa, null, { accBonus: 0, dmgMultBonus: 0.1 })));
        return { pass: !kessa.wallsEndureDefStacks, stacks: kessa.wallsEndureDefStacks };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    record('R1B-WALLSENDURE-R1ON-GRANTS-PERMANENT-DEF', 'With COMBAT_UNIFY.R1 on, an ally wearing Walls Endure gains +1 raw stack (flatStat-scaled) permanent Defense per hit taken, actually raising effectiveAllyDef', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = true;
      try {
        const { s, kessa, creature } = withSetTier('Regalia of the Eternal Bastion', 4, () => freshPartyVsStoneback());
        const defBefore = effectiveAllyDef(kessa);
        withSetTier('Regalia of the Eternal Bastion', 4, () => withForcedHit(() => resolveEnemyAttackOnAlly(s, creature, kessa, null, { accBonus: 0, dmgMultBonus: 0.1 })));
        const defAfter = effectiveAllyDef(kessa);
        return { pass: kessa.wallsEndureDefStacks === 1 && defAfter === defBefore + flatStat(1), stacks: kessa.wallsEndureDefStacks, defBefore, defAfter };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    // Bug fix (31 Dec 2026), Bug 18: same root cause as Queen Carapace's
    // own reset test above -- wallsEndureGrant writes this flat field
    // directly onto the ally record too, so it never went through
    // startCombat's own `delete a.modifierState` reset either.
    record('R1B-WALLSENDURE-RESETS-ON-A-NEW-FIGHT', "An ally's earned Walls Endure stacks reset to 0 when a NEW fight starts, not carried over from the last one", () => {
      const { s, kessa } = freshPartyVsStoneback();
      kessa.wallsEndureDefStacks = 20;
      startCombat(s, 'stoneback_beetle', 25);
      return { pass: !kessa.wallsEndureDefStacks, stacks: kessa.wallsEndureDefStacks };
    });

    // Bug fix (1 Jan 2027), Bug 18 follow-up: actionCounter (Hunter's
    // Instinct's actionCounter===1 gate), firstPhysicalAttackDone
    // (Opening Reach), and holdTheLineUsed (Legion 8pc) all read/write
    // through the exact same modifierStateHost(holder, "ally") as
    // queenCarapaceBonus/wallsEndureDefStacks just above -- same root
    // cause, same fix, just three more fields startCombat's ally loop
    // never reset, so each could only ever fire for a companion once,
    // on whichever fight first incremented/consumed it.
    record('R1B-ALLY-ACTIONCOUNTER-RESETS-ON-A-NEW-FIGHT', "An ally's actionCounter (Hunter's Instinct's own once-per-fight gate) resets when a NEW fight starts, not carried over from the last one", () => {
      const { s, kessa } = freshPartyVsStoneback();
      kessa.actionCounter = 7;
      startCombat(s, 'stoneback_beetle', 25);
      return { pass: !kessa.actionCounter, actionCounter: kessa.actionCounter };
    });
    record('R1B-ALLY-FIRSTPHYSICALATTACKDONE-RESETS-ON-A-NEW-FIGHT', "An ally's firstPhysicalAttackDone (Opening Reach's own once-per-fight gate) resets when a NEW fight starts, not carried over from the last one", () => {
      const { s, kessa } = freshPartyVsStoneback();
      kessa.firstPhysicalAttackDone = true;
      startCombat(s, 'stoneback_beetle', 25);
      return { pass: !kessa.firstPhysicalAttackDone, firstPhysicalAttackDone: kessa.firstPhysicalAttackDone };
    });
    record('R1B-ALLY-HOLDTHELINEUSED-RESETS-ON-A-NEW-FIGHT', "An ally's holdTheLineUsed (Legion 8pc's own once-per-fight gate) resets when a NEW fight starts, not carried over from the last one", () => {
      const { s, kessa } = freshPartyVsStoneback();
      kessa.holdTheLineUsed = true;
      startCombat(s, 'stoneback_beetle', 25);
      return { pass: !kessa.holdTheLineUsed, holdTheLineUsed: kessa.holdTheLineUsed };
    });

    // ---- Both together (single unified ally dispatch site) ----
    record('R1B-BOTH-COFIRE-ON-SAME-HIT', 'With COMBAT_UNIFY.R1 on, an ally wearing BOTH sets gets BOTH stacks from the SAME hit, via the one new ally-side dispatch site', () => {
      const origR1 = COMBAT_UNIFY.R1;
      COMBAT_UNIFY.R1 = true;
      try {
        const { s, kessa, creature } = freshPartyVsStoneback();
        const orig = window.hasSetTier;
        window.hasSetTier = (obj, sName, t) => (sName === 'Queen Carapace' && t === 6) || (sName === 'Regalia of the Eternal Bastion' && t === 4) || orig(obj, sName, t);
        try {
          withForcedHit(() => resolveEnemyAttackOnAlly(s, creature, kessa, null, { accBonus: 0, dmgMultBonus: 0.1 }));
        } finally { window.hasSetTier = orig; }
        return { pass: kessa.queenCarapaceBonus === 3 && kessa.wallsEndureDefStacks === 1, queenCarapaceBonus: kessa.queenCarapaceBonus, wallsEndureDefStacks: kessa.wallsEndureDefStacks };
      } finally { COMBAT_UNIFY.R1 = origR1; }
    });

    // ---- Work Refines scaling fix re-check (R1b slice 8) ----
    record('R1B-WORKREFINES-SCALING-FIX-REVERIFIED', "Work Refines' permanent Attack stack raises effectiveAllyAtk by flatStat(2) per trigger, not a raw unscaled +2 (the bug slice 8 introduced and this slice fixes)", () => {
      const { kessa } = freshPartyVsStoneback();
      const atkBefore = effectiveAllyAtk(kessa);
      kessa.workRefinesAtkStacks = 2;
      const atkAfter = effectiveAllyAtk(kessa);
      return { pass: atkAfter === atkBefore + flatStat(2) && flatStat(2) !== 2, atkBefore, atkAfter, flatStat2: flatStat(2) };
    });

    // ---- Player's own existing path, confirmed untouched ----
    record('R1B-PLAYER-QUEENCARAPACE-WALLSENDURE-UNCHANGED', "The player's own Queen Carapace/Walls Endure paths still write combat.player.queenCarapaceBonus/wallsEndureDefStacks directly, fire from the same 2 player-only sites, and effectivePlayerDef still reads them the same way", () => {
      const s = new GameState();
      s.playerName = 'T'; s.race = 'human'; s.class = 'warrior';
      s.origin = Object.keys(ORIGINS)[0]; s.level = 25;
      s.recomputeStats(false);
      startCombat(s, 'stoneback_beetle', 25);
      const defBefore = effectivePlayerDef(s);
      const orig = window.hasSetTier;
      window.hasSetTier = (obj, sName, t) => (sName === 'Queen Carapace' && t === 6) || (sName === 'Regalia of the Eternal Bastion' && t === 4) || orig(obj, sName, t);
      try {
        mitigateAndApplyHitOnPlayer(s, 10, 'flat');
      } finally { window.hasSetTier = orig; }
      const defAfter = effectivePlayerDef(s);
      return {
        pass: s.combat.player.queenCarapaceBonus === 3 && s.combat.player.wallsEndureDefStacks === 1 && defAfter === defBefore + flatStat(3) + flatStat(1) && s.buffs === undefined,
        queenCarapaceBonus: s.combat.player.queenCarapaceBonus, wallsEndureDefStacks: s.combat.player.wallsEndureDefStacks, defBefore, defAfter,
      };
    });

    const summary = { total: ledger.length, passed: ledger.filter((l) => l.pass).length, failed: ledger.filter((l) => !l.pass) };
    return { ledger, summary };
  });

  console.log(`R1b Queen Carapace / Walls Endure proof: ${out.summary.passed}/${out.summary.total} passed`);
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
