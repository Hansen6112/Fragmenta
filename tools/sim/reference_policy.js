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
 * ability: a real TACTICS/APOTHECARY_ABILITIES id, or the placeholder
 * "$primaryElement" (mage/bruise only -- resolved to s.primaryElement
 * at evaluation time, since which element ability a character has
 * depends on the character, not the class).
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
  warrior: [
    { ability: "ambush", requiresHostileEnemy: true, condition: { type: "firstTurn" } },
    { ability: "feint", requiresHostileEnemy: true, condition: { type: "noPendingBuff", field: "nextAttackBonus" } },
    { ability: "disarm", requiresHostileEnemy: true, condition: { type: "enemyNotDebuffed", tag: "disarmed" } },
    { ability: "decoy", requiresHostileEnemy: true, condition: { type: "always" } },
  ],
  scout: [
    { ability: "ambush", requiresHostileEnemy: true, condition: { type: "firstTurn" } },
    { ability: "feint", requiresHostileEnemy: true, condition: { type: "noPendingBuff", field: "nextAttackBonus" } },
    { ability: "disarm", requiresHostileEnemy: true, condition: { type: "enemyNotDebuffed", tag: "disarmed" } },
    { ability: "decoy", requiresHostileEnemy: true, condition: { type: "always" } },
  ],
  apothecary: [
    { ability: "rousing_tonic", requiresHostileEnemy: false, condition: { type: "always" } },
  ],
  mage: [
    { ability: "$primaryElement", requiresHostileEnemy: true, condition: { type: "always" } },
  ],
  bruise: [
    { ability: "$primaryElement", requiresHostileEnemy: true, condition: { type: "always" } },
  ],
};

module.exports = { REFERENCE_POLICY };
