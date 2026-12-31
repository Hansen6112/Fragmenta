// Phase 4 Step 4a (Fading and ally injuries) acceptance ledger — the §6
// "done when" list from the 4a handoff, run against the real engine via
// localhost:8949, same pattern as every other verification script this
// engagement has used (see injury_ledger.js).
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
    function withForcedHit(fn) {
      const oc = window.attackConnects;
      window.attackConnects = () => true;
      try { return fn(); } finally { window.attackConnects = oc; }
    }

    function makeWarrior() {
      const s = new GameState();
      s.playerName = 'T'; s.race = 'human'; s.class = 'warrior';
      s.origin = Object.keys(ORIGINS)[0]; s.level = 25;
      s.recomputeStats(false);
      return s;
    }
    // defId 'kessa' is a real companion (ALLY_DEFS.kessa.allyType ===
    // 'companion'); allyType is overridden afterward where a scenario
    // needs a mercenary instead -- there's no real mercenary ALLY_DEFS
    // entry yet (the roster is future content, per the Phase 4 spec's
    // own parked-work table), same stand-in tools/sim/sim_common.js's
    // own __sim_merc_fill uses.
    function freshFightWithAlly(allyType) {
      const s = makeWarrior();
      startCombat(s, 'stoneback_beetle', 25);
      const creature = s.combat.enemies[0].creatureObj;
      creature.atk = 0; // harmless to the player -- isolates the ally-side mechanic under test
      const ally = s.recruitAlly('kessa');
      ally.allyType = allyType;
      ally.resolve = fadingResolveFor(allyType);
      return { s, creature, ally };
    }

    // ---- §6: Companion survives 3 hits while fading, dies on the 4th ----
    record('P4A-FADE-COMPANION-RESOLVE3-01', 'A Companion (Resolve 3) survives 3 hits while fading and dies on the 4th', () => {
      const { s, creature, ally } = freshFightWithAlly('companion');
      ally.health = 0;
      const startLines = withForcedHit(() => resolveEnemyAttackOnAlly(s, creature, ally, null, null).lines);
      const startedFading = ally.fading === true && ally.alive === true && ally.resolve === 3 && /falls and begins to fade \(Resolve 3\)\.$/.test(startLines[startLines.length - 1]);
      const survived = [];
      for (let i = 0; i < 3; i++) {
        withForcedHit(() => resolveEnemyAttackOnAlly(s, creature, ally, null, null));
        survived.push({ alive: ally.alive, fading: ally.fading, resolve: ally.resolve });
      }
      const resolvedDown = survived.every((snap, i) => snap.alive && snap.fading && snap.resolve === 2 - i);
      withForcedHit(() => resolveEnemyAttackOnAlly(s, creature, ally, null, null));
      const diedOn4th = ally.alive === false && ally.fading === false;
      return { pass: startedFading && resolvedDown && diedOn4th, startedFading, survived, diedOn4th };
    });

    // ---- Mercenary (no Resolve, Tyler 28 Dec 2026) dies on the next hit ----
    record('P4A-FADE-MERCENARY-NO-RESOLVE-01', 'A Mercenary falls and fades, then dies on the very next hit', () => {
      const { s, creature, ally } = freshFightWithAlly('mercenary');
      ally.health = 0;
      withForcedHit(() => resolveEnemyAttackOnAlly(s, creature, ally, null, null));
      const startedFading = ally.fading === true && ally.alive === true && ally.resolve === 0;
      withForcedHit(() => resolveEnemyAttackOnAlly(s, creature, ally, null, null));
      const died = ally.alive === false && ally.fading === false;
      return { pass: startedFading && died, startedFading, died };
    });

    // ---- §6: a rallied ally keeps its reduced Resolve ----
    record('P4A-RALLY-KEEPS-RESOLVE-01', 'Rallying a fading ally restores Health and clears Fading but leaves Resolve exactly where it was', () => {
      const { s, ally } = freshFightWithAlly('companion');
      ally.fading = true;
      ally.health = 0;
      ally.resolve = 1; // already spent 2 of 3 Resolve from earlier hits this fight
      s.inventory.push('smelling salts');
      const lines = applyRallyItemOnAlly(s, 'Hadrian Voric', ally, 'smelling salts');
      const expectedHealth = Math.ceil(ally.maxHealth * 0.25);
      return {
        pass: ally.fading === false && ally.health === expectedHealth && ally.resolve === 1 && !s.inventory.includes('smelling salts'),
        fading: ally.fading, health: ally.health, expectedHealth, resolve: ally.resolve, lines,
      };
    });

    // ---- §6: the wired player 'rally <ally>' command reaches rallyAlly without throwing ----
    record('P4A-RALLY-PLAYER-COMMAND-01', 'The player rally command (parser.js -> combat.js rallyAlly) rallies a fading ally and does not throw', () => {
      const { s, ally } = freshFightWithAlly('companion');
      ally.fading = true;
      ally.health = 0;
      ally.resolve = 2;
      s.inventory.push('smelling salts');
      const lines = rallyAlly(s, 'kessa');
      return { pass: ally.fading === false && ally.health > 0 && ally.resolve === 2, fading: ally.fading, health: ally.health, resolve: ally.resolve, lines };
    });

    // ---- §6: a fight ending while fading leaves the ally alive and injured ----
    record('P4A-FIGHTEND-SURVIVES-INJURED-01', 'resolveFadingAlliesAtFightEnd leaves a fading ally alive at 1 HP, no longer fading, with a new injury', () => {
      const { s, ally } = freshFightWithAlly('companion');
      ally.fading = true;
      ally.health = 0;
      ally.resolve = 1;
      ally.fadeDamageType = 'fire';
      ally.injuries = [];
      const lines = resolveFadingAlliesAtFightEnd(s);
      return {
        pass: ally.alive === true && ally.fading === false && ally.health === 1 && ally.injuries.length === 1,
        alive: ally.alive, fading: ally.fading, health: ally.health, injuries: ally.injuries, lines,
      };
    });

    // ---- §6: a wipe happens only when no ally is standing ----
    record('P4A-WIPE-ONLY-NO-STANDING-01', 'Player downed with a fading (not standing) ally and no one else wipes the party, not the "ally carries the fight" branch', () => {
      const s = makeWarrior();
      s.health = 0;
      s.activeDungeon = null;
      s.combat = { downs: [], player: { playerLastHitType: 'physical' } };
      const ally = s.recruitAlly('kessa');
      ally.allyType = 'companion';
      ally.fading = true;
      ally.health = 0;
      const msg = resolvePlayerDefeatOrDowned(s);
      return { pass: !s.playerDowned && /goes dark/.test(msg), playerDowned: s.playerDowned, msg };
    });
    record('P4A-NOWIPE-STANDING-ALLY-01', 'Player downed with one STANDING (non-fading) ally does not wipe -- the ally carries the fight instead', () => {
      const s = makeWarrior();
      s.health = 0;
      s.activeDungeon = null;
      s.combat = { downs: [], player: { playerLastHitType: 'physical' } };
      const ally = s.recruitAlly('kessa');
      ally.allyType = 'companion';
      const msg = resolvePlayerDefeatOrDowned(s);
      return { pass: s.playerDowned === true && /close ranks/.test(msg), playerDowned: s.playerDowned, msg };
    });

    // ---- §6: area attacks hit fading allies ----
    record('P4A-AOE-HITS-FADING-01', 'A fading ally is still in aliveAllies (the AoE loop\'s own target pool) and a landed hit on one still spends Resolve', () => {
      const { s, creature, ally } = freshFightWithAlly('companion');
      ally.fading = true;
      ally.health = 0;
      ally.resolve = 3;
      const poolIncludesFading = aliveAllies(s).includes(ally);
      const notInStandingPool = !standingAllies(s).includes(ally);
      withForcedHit(() => resolveEnemyAttackOnAlly(s, creature, ally, null, null));
      return {
        pass: poolIncludesFading && notInStandingPool && ally.resolve === 2 && ally.alive === true,
        poolIncludesFading, notInStandingPool, resolveAfter: ally.resolve,
      };
    });

    // ---- Bugfix (12 Dec, Tyler): fadeDamageType records the REAL hit type ----
    record('P4A-FADEDAMAGETYPE-REAL-01', 'fadeDamageType records the real leaf damage type (fire), not the "ally"/"physical" dispatch tag dmgInfo.kind carries', () => {
      const { s, creature, ally } = freshFightWithAlly('companion');
      ally.health = 1;
      withForcedHit(() => resolveEnemyAttackOnAlly(s, creature, ally, { name: 'Firebrand', dmgMult: 50, damageType: 'fire' }, null));
      return { pass: ally.fading === true && ally.fadeDamageType === 'fire', fading: ally.fading, fadeDamageType: ally.fadeDamageType };
    });
    record('P4A-FADEDAMAGETYPE-REAL-RIPOSTE-01', 'A riposte-reaction kill-via-Fading also records a real leaf type, not the hardcoded "physical" dmgInfo.kind riposte formulas return', () => {
      const { s, creature, ally } = freshFightWithAlly('companion');
      ally.health = 1;
      // Calls applyAndReactReactionOnAlly directly (the riposte reaction
      // tail, pipeline.js) -- riposte ELIGIBILITY (hasModifier, the
      // registry) isn't what this test is about; it's whether the tail
      // itself records a real damage type once it runs.
      const actor = findEnemyCombatant(s, creature);
      const target = makeAllyCombatant(ally);
      const result = applyAndReactReactionOnAlly(actor, target, { edmg: 999, kind: 'physical' }, { state: s }, { flavorLine: (c, a, e) => `${c.name} ripostes ${a.name} for ${e}.`, damageType: 'inherit' });
      return {
        pass: ally.fading === true && !!ally.fadeDamageType && ally.fadeDamageType !== 'ally' && ally.fadeDamageType !== 'physical',
        fading: ally.fading, fadeDamageType: ally.fadeDamageType, lines: result.lines,
      };
    });

    // ---- Bugfix (12 Dec, Tyler): the wipe check has to fire the instant
    // the last STANDING ally starts Fading, not only once it actually
    // dies -- same shared helper (checkPartyWipeOnLastAllyDown) as
    // killAlly now uses. ----
    record('P4A-WIPE-ON-FADE-NOT-DEATH-01', 'Player downed, last standing ally dropped to 0 by ONE hit: the fight ends immediately on the Fading transition, not only once that ally later dies for real', () => {
      const { s, creature, ally } = freshFightWithAlly('companion');
      s.playerDowned = true;
      ally.health = 1;
      withForcedHit(() => resolveEnemyAttackOnAlly(s, creature, ally, { name: 'Firebrand', dmgMult: 50 }, null));
      return {
        pass: ally.fading === true && ally.alive === true && !s.combat && !s.playerDowned,
        fading: ally.fading, alive: ally.alive, combatIsNull: !s.combat, playerDowned: s.playerDowned,
      };
    });
    record('P4A-WIPE-ON-FADE-DUNGEON-RESCUE-01', 'Same wipe-on-Fading transition, but inside a dungeon: the Mugamiir rescue fires immediately and carries the newly-fading ally out alive with an injury', () => {
      const { s, creature, ally } = freshFightWithAlly('companion');
      s.playerDowned = true;
      s.activeDungeon = { dungeonId: 'mugamiir_test' };
      s.combat.downs = [];
      ally.health = 1;
      const oldDungeonRescue = dungeonRescue;
      let rescueCalled = false;
      dungeonRescue = function (st) { rescueCalled = true; st.activeDungeon = null; st.combat = null; return 'The Mugamiir Safor pull you from the dark.'; };
      let lines;
      try {
        lines = withForcedHit(() => resolveEnemyAttackOnAlly(s, creature, ally, { name: 'Firebrand', dmgMult: 50 }, null).lines);
      } finally {
        dungeonRescue = oldDungeonRescue;
      }
      return {
        pass: rescueCalled && !s.combat && ally.alive === true && ally.fading === false && ally.health === 1 && ally.injuries.length === 1,
        rescueCalled, combatIsNull: !s.combat, alive: ally.alive, fading: ally.fading, health: ally.health, injuries: ally.injuries, lines,
      };
    });

    // ---- §6: an old save loads ----
    record('P4A-OLDSAVE-LOADS-01', 'A save with no ally.injuries/allyType fields loads safely, deriving allyType from ALLY_DEFS and defaulting injuries to []', () => {
      const s = makeWarrior();
      s.recruitAlly('kessa');
      const json = s.toJSON();
      delete json.party[0].injuries;
      delete json.party[0].allyType;
      const s2 = GameState.fromJSON(JSON.parse(JSON.stringify(json)));
      const a = s2.party[0];
      return {
        pass: Array.isArray(a.injuries) && a.injuries.length === 0 && a.allyType === 'companion',
        injuries: a.injuries, allyType: a.allyType,
      };
    });

    // Bug fix (31 Dec 2026), Bug 20: attemptFlee's own failed-flee ally
    // loop used aliveAllies (alive, fading included) instead of
    // standingAllies (alive AND not fading) -- the exact "doesn't act,
    // skipped in initiative, like a dead ally" rule buildInitiativeOrder's
    // own comment already states and already enforces for the normal
    // round loop. A failed flee was the one path that still handed a
    // fading companion/mercenary a real action.
    record('P4A-FAILED-FLEE-SKIPS-A-FADING-ALLY-01', "A fading ally gets no action on a failed flee attempt -- resolveOneAllyAction is never called for them, same as the normal per-round initiative loop already skips them", () => {
      const { s, ally } = freshFightWithAlly('companion');
      ally.fading = true;
      const calledFor = [];
      const orig = resolveOneAllyAction;
      resolveOneAllyAction = function (state, a) { calledFor.push(a.name); return orig.apply(null, arguments); };
      const origRandom = Math.random;
      Math.random = () => 0.99; // above attemptFlee's own clamp ceiling (0.9) -- the flee roll always fails
      let lines;
      try {
        lines = attemptFlee(s);
      } finally {
        resolveOneAllyAction = orig;
        Math.random = origRandom;
      }
      return { pass: !calledFor.includes(ally.name), calledFor, allyName: ally.name, lines };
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
