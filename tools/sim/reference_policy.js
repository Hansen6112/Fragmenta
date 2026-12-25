/*
 * FRAGMENTA -- reference_policy.js (Phase 4: "work while the ability
 * trees are pending", 17 Dec handoff, item 2).
 *
 * The P4-9 "sensible reference player"'s per-class action choice, as
 * DATA: an ordered priority list per class. The first row whose
 * ability is known (referenceKnows, sim_common.js -- today still
 * Knowledge >= knowledgeReq, the real engine's own gate; a one-line
 * change there once Player Abilities lands), off cooldown, and whose
 * own condition holds gets used. Adding an ability later is one row
 * here (plus the registry entry the real game needs) -- no sim code
 * change.
 *
 * Every row below ports today's sensibleClassAction EXACTLY (see
 * tools/tests/phase4_reference_policy_ledger.js's own parity proof
 * against a captured sweep) -- this is a refactor into data, not a
 * behavior change.
 *
 * ability: a real class-tree node id, ELEMENT_ABILITIES id, or the
 * placeholder "$primaryElement" (mage/bruise only -- resolved to
 * s.primaryElement at evaluation time, since which element ability a
 * character has depends on the character, not the class).
 *
 * requiresHostileEnemy: true for every row that must short-circuit
 * the WHOLE class (not just this one row) when the active enemy is
 * friendly -- matches the original function's own early "if
 * (creature.friendly) return null" for warrior/scout and mage/bruise.
 * Apothecary never checked this (Rousing Tonic is self/ally-targeted).
 *
 * condition.type, the per-row extra check beyond "known" + "off
 * cooldown" (both always checked, never a named condition):
 *   - "always": no further condition.
 *   - "firstTurn": !s.combat.turnTaken (ambush's own original check).
 *   - "noPendingBuff": !s.combat.player[condition.field] -- Feint's
 *     own "don't re-feint over an unused bonus" check. Not in the
 *     handoff's own illustrative condition list, added for exact
 *     parity (a self-buff-flag check, the same shape as the others:
 *     a named, reusable, data-driven primitive, not a hardcoded case).
 *   - "enemyNotDebuffed": !enemyHasStatus(activeEnemySlot(s.combat),
 *     condition.tag) -- Disarm's own check (tag "disarmed"; step 3 (LIVE,
 *     22 Dec) moved this off the old permanent slot field onto the
 *     status bag, "currently active" rather than "ever applied").
 *   - "selfHpBelow": (s.health / s.maxHealth) < condition.pct.
 *   - "allyHpBelow": some living party member's own HP fraction is
 *     below condition.pct.
 *   - "allyFading": some living party member is fading.
 * selfHpBelow/allyHpBelow/allyFading aren't used by any of today's
 * real rows (none of the four classes' abilities need them yet) --
 * listed per the handoff's own condition vocabulary and exercised by
 * phase4_reference_policy_ledger.js's own dummy-row test, so the
 * mechanism is proven generic, not just sufficient for today's four.
 */
const REFERENCE_POLICY = {
  // Warrior class trees (23 Dec): once a reference ability build (one
  // of the 3 visible trees as primary -- sim_common.js's own
  // buildReferenceAbilityBuild/applyReferenceAbilityBuild, applied via
  // runFightSensible's new opts.abilityBuildPrimaryTree) has learned
  // some of these real node ids, these rows let sensibleClassAction
  // actually pick them -- referenceKnows (sim_common.js) already skips
  // any row whose node wasn't learned by THIS fight's own build, so
  // listing every tree active here is safe regardless of which of the
  // 3 builds (or none) a given fight is running. Ordered by a simple,
  // defensible "sensible player" priority -- not a claim about
  // in-game optimal play, which is Tyler's own call, not this
  // harness's: hard-hitting single-target/AoE actives first (the
  // things a basic-attack loop is missing the most), then the capstone
  // buff (best popped proactively before a string of attacks), then
  // the remaining actives, with the taunt/party-mitigation utility
  // actives last since they're situational and don't deal damage.
  // Tier 1 item 1 (24 Dec): the pre-tree ambush/feint/disarm/decoy rows
  // this comment used to describe here (the legacy, Knowledge-gated
  // TACTICS table) are gone -- Warrior has no tree node reusing any of
  // those ids (Skirmisher's Feint/Decoy and Lancer's Disarm are both
  // Scout-only, below), and Ambush was never replaced by any tree
  // active at all, so none of the four belong in this list anymore.
  warrior: [
    { ability: "breaking_point", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "storm_of_steel", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "cleave", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "twin_strike", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "unending_onslaught", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "heavy_swing", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "sunder_armor", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "press_the_gap", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "shield_slam", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "challenge", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "hold_fast", requiresHostileEnemy: true, condition: { type: "always" } },
  ],
  // Scout class trees (23 Dec): same wiring Warrior's own block above
  // describes -- these rows let a marksman/skirmisher/lancer-primary
  // reference build actually pick its own tree actives once learned,
  // via the same generic findClassTreeNode-first dispatch. Tier 1 item
  // 1 (24 Dec): "feint" and "disarm" used to also exist as the legacy
  // TACTICS fallback below Ambush in this list -- TACTICS is gone with
  // no fallback, and Ambush had no tree replacement at all, so it's
  // been dropped outright; "feint"/"disarm" stay exactly where they
  // were, now reachable ONLY through Skirmisher's tree Feint and
  // Lancer's tree Disarm (their own conditions are already the plural
  // fields/tags form -- see referenceConditionHolds, sim_common.js --
  // since both once had to also recognize the legacy tactic's own
  // pending-buff/debuff field/tag; that second path is now unreachable
  // but harmless to leave, since `fields`/`tags` just checks one more
  // falsy field/tag that will never actually be set). "decoy" needed no
  // such fix (always-true condition, nothing path-specific to check).
  // Ordered per class by the same "hard-hitting single-target/AoE
  // first, then other actives, utility/debuff last" judgment call as
  // Warrior's own list -- a defensible sensible-player order, not a
  // claim of optimal play.
  scout: [
    // The Predator's Way's Rau-Mael: a 6-round-CD capstone finisher,
    // prioritized above every other active -- resolveExecute's own
    // threshold/boss-exemption decision (combat.js) means taking it
    // whenever it's off cooldown is always at least as good as the
    // normal 250% Attack roll it falls back to.
    { ability: "rau_mael", requiresHostileEnemy: true, condition: { type: "always" } },
    // Marksman
    { ability: "deadeye", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "volley", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "aimed_shot", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "pinning_shot", requiresHostileEnemy: true, condition: { type: "enemyNotDebuffed", tags: ["pinned"] } },
    // Skirmisher (feint/decoy below)
    { ability: "untouchable", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "blade_dance", requiresHostileEnemy: true, condition: { type: "always" } },
    // Lancer (disarm below)
    { ability: "impaler", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "sweep", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "lunge", requiresHostileEnemy: true, condition: { type: "always" } },
    // The Predator's Way's Thoren: a 2-round-CD attack with a
    // guaranteed Bleed+Slow -- same priority tier as the other
    // always-available tree actives above.
    { ability: "thoren", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "feint", requiresHostileEnemy: true, condition: { type: "noPendingBuff", fields: ["nextAttackBonus", "pendingNextAttackBuff"] } },
    { ability: "disarm", requiresHostileEnemy: true, condition: { type: "enemyNotDebuffed", tags: ["disarmed", "lancer_disarm_r1", "lancer_disarm_r2"] } },
    { ability: "decoy", requiresHostileEnemy: true, condition: { type: "always" } },
  ],
  // Apothecary class trees (23 Dec): Remedies/Tonics/Toxins are all in,
  // so this checkpoint adds their actives the same way Warrior's and
  // Scout's own checkpoints did. Unlike those two, Apothecary mixes
  // requiresHostileEnemy: false (self/ally heals and buffs) with true
  // (Toxins' attacks) in the SAME list -- sensibleClassAction's own
  // short-circuit ("return null for the whole class" the instant it
  // reaches a requiresHostileEnemy row while the active creature is
  // friendly) fires per-row, in array order, so every false row below
  // is placed ahead of every true row: facing a friendly creature, all
  // the heals/buffs still get their chance before the loop ever
  // reaches a Toxins row and (correctly) bails. No row here needed a
  // new condition type -- selfHpBelow/allyHpBelow (declared, unused,
  // in this file's own header since 22 Dec) are their first real use.
  apothecary: [
    // Remedies: panacea (tier 4, party heal+cleanse) ahead of mending_
    // draught (tier 1, single-target) at a lower threshold -- the
    // bigger cooldown is reserved for when someone's actually in
    // danger, not spent the instant the smaller heal would do.
    { ability: "panacea", requiresHostileEnemy: false, condition: { type: "selfHpBelow", pct: 0.4 } },
    { ability: "panacea", requiresHostileEnemy: false, condition: { type: "allyHpBelow", pct: 0.4 } },
    { ability: "mending_draught", requiresHostileEnemy: false, condition: { type: "selfHpBelow", pct: 0.7 } },
    { ability: "mending_draught", requiresHostileEnemy: false, condition: { type: "allyHpBelow", pct: 0.7 } },
    // Tonics (Tyler, 25 Dec item 3 -- capstones ahead of fillers): no
    // "already buffed" condition type exists, so with every row sharing
    // the same always condition, the ORDER here is the only thing that
    // decides which one fires -- tier-ascending order (the original
    // order, oldest-prereq-first) let the cheap tier-1 rousing_tonic
    // win nearly every round and starved elixir_of_the_unbroken (tier
    // 4) out entirely (0/100 in task #35's own audit). Tier-descending
    // instead: the bigger cooldown gets first refusal each round it's
    // up, and whichever smaller one is actually off cooldown fills the
    // gap in between -- same reasoning Remedies' panacea-before-
    // mending_draught already uses just above, just by tier/cooldown
    // instead of an HP threshold since none of these rows has one.
    { ability: "elixir_of_the_unbroken", requiresHostileEnemy: false, condition: { type: "always" } }, // tier 4
    { ability: "quickening_draught", requiresHostileEnemy: false, condition: { type: "always" } }, // tier 3
    { ability: "fortify", requiresHostileEnemy: false, condition: { type: "always" } }, // tier 2
    { ability: "bracing_salve", requiresHostileEnemy: false, condition: { type: "always" } }, // tier 2
    { ability: "rousing_tonic", requiresHostileEnemy: false, condition: { type: "always" } }, // tier 1
    // Remedies' field_triage: a cleanse (+minor heal at rank 2) with
    // no HP threshold to key off of -- always-available utility, same
    // low-info-condition convention as Scout's own decoy row.
    { ability: "field_triage", requiresHostileEnemy: false, condition: { type: "always" } },
    // Toxins (same capstone-ahead-of-fillers fix): every row here
    // requires a hostile enemy, so they're all last, after every self/
    // ally row above has had its chance -- plague_draught (tier 4) was
    // 0/100 in the same audit, for the same reason elixir_of_the_
    // unbroken was.
    { ability: "plague_draught", requiresHostileEnemy: true, condition: { type: "always" } }, // tier 4
    { ability: "sleeping_draught", requiresHostileEnemy: true, condition: { type: "always" } }, // tier 3
    { ability: "tainted_cloud", requiresHostileEnemy: true, condition: { type: "always" } }, // tier 3
    { ability: "reagent_flask", requiresHostileEnemy: true, condition: { type: "always" } }, // tier 2
    { ability: "binding_resin", requiresHostileEnemy: true, condition: { type: "always" } }, // tier 2
    { ability: "venom_vial", requiresHostileEnemy: true, condition: { type: "always" } }, // tier 1
  ],
  // Mage class trees (24 Dec): Evocation/Warding/Kabal Discipline are
  // all in. Same false-before-true row ordering Apothecary's own
  // checkpoint established (commit 7387564) -- Warding's self/ally
  // barriers and Hand of the Kabal's self-buff window carry no enemy
  // interaction and go first, every attack/utility-on-an-enemy row
  // after. $primaryElement (the pre-tree basic Magic attack fallback)
  // dropped (Tyler, 25 Dec item 3) -- with every tree's own actives
  // covering the role it used to fall back into, sensibleClassAction's
  // own basic-attack fallback (when no row returns a pick at all) is
  // the only "nothing else available" behavior this class needs now.
  mage: [
    { ability: "sanctum", requiresHostileEnemy: false, condition: { type: "always" } },
    { ability: "ward", requiresHostileEnemy: false, condition: { type: "always" } },
    { ability: "elemental_skin", requiresHostileEnemy: false, condition: { type: "always" } },
    { ability: "hand_of_the_kabal", requiresHostileEnemy: false, condition: { type: "always" } },
    { ability: "elemental_apex", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "twinned_cast", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "elemental_barrage", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "elemental_burst", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "evokers_lance", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "binding_glyph", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "dispel", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "counterspell", requiresHostileEnemy: true, condition: { type: "always" } },
  ],
  // Bruise class trees (24 Dec): Wildcasting/Slipstream/Hedgecraft are
  // all in. Same two ordering rules the Apothecary/Mage checkpoints
  // established: every requiresHostileEnemy:false row before every
  // true row, AND within the false group, the one real HP-gated row
  // (hedge_mending) before the "always" rows -- an always row ahead of
  // it would starve it out, the same reasoning panacea/mending_draught
  // sit ahead of Tonics' own always rows above. $primaryElement (the
  // pre-tree basic Magic attack fallback) dropped (Tyler, 25 Dec item
  // 3) -- same reasoning as Mage's own row just above.
  bruise: [
    { ability: "hedge_mending", requiresHostileEnemy: false, condition: { type: "selfHpBelow", pct: 0.7 } },
    { ability: "jury_rigged_ward", requiresHostileEnemy: false, condition: { type: "always" } },
    { ability: "unbound", requiresHostileEnemy: false, condition: { type: "always" } },
    { ability: "gone_in_the_mist", requiresHostileEnemy: false, condition: { type: "always" } },
    { ability: "slip", requiresHostileEnemy: false, condition: { type: "always" } },
    { ability: "turn_the_tables", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "scattershot", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "wild_surge", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "overflow", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "passing_strike", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "raw_bolt", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "purloin", requiresHostileEnemy: true, condition: { type: "always" } },
    { ability: "flash", requiresHostileEnemy: true, condition: { type: "always" } },
  ],
};

module.exports = { REFERENCE_POLICY };
