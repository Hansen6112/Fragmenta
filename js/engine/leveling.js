/*
 * FRAGMENTA — Leveling & XP
 * Levels 1-25. XP required per level increases linearly (100 * level to
 * go from that level to the next), so the climb gets meaningfully longer
 * as you go. Stat growth itself lives on GameState (recomputeStats,
 * gainXp in engine/state.js) — this file is just the formulas: how much
 * XP a level costs, and how much a kill or a job/contract is worth.
 */

const LEVEL_CAP = 25;

function xpToNextLevel(level) {
  return level * 100;
}

// Knowledge removal item 6b, Category A: the total skill points a
// character has earned by `level` (Tyler, 18 Dec) -- 1 at creation,
// 1 at every odd level from 3 to 25, plus one extra each at 10 and 12.
// 15 total by the level cap, matching 3 professions x
// PROFESSION_MAX_RANK (5) x 1 point/rank exactly (data/professions.js).
// Used by GameState.gainXp's own incremental awards (cross-checked
// against this by test, never computed FROM it there) and by
// GameState.fromJSON to grant a pre-existing save's own earned total.
function skillPointsEarnedAtLevel(level) {
  let n = 1;
  for (let lv = 3; lv <= Math.min(level, 25); lv += 2) n += 1;
  if (level >= 10) n += 1;
  if (level >= 12) n += 1;
  return n;
}

// Ability Tree Framework (Tree Rules handoff, 23 Dec): the total
// ability points a character has earned by `level` -- 0 at creation,
// 1 at every level from 2 to 25 (24 total). Used by GameState.gainXp's
// own incremental awards (cross-checked against this by test, never
// computed FROM it there) and by GameState.fromJSON to grant a
// pre-existing save's own earned total, same discipline as
// skillPointsEarnedAtLevel above.
function abilityPointsEarnedAtLevel(level) {
  return Math.max(0, Math.min(level, 25) - 1);
}

// Scales off the creature's own encounter level (falling back to the
// player's level for the handful of quest/job-tied creatures that skip
// the level roll entirely — see engine/combat.js startCombat) and its
// Danger Class multiplier, replacing the old flat tier-based formula.
function xpFromKill(state, creature) {
  const level = creature.level || state.level;
  // rewardMult: a solitary normal enemy made stronger to fill a fight pays
  // for it in XP and gold (combat.js buildFightCreature).
  return Math.round(level * 3 * dangerClassMultiplier(creature.dangerClass) * (creature.rewardMult || 1));
}

// Guild contracts (kind: "guild") pay out more XP than an equivalent-
// difficulty city board job, matching their bigger gold/rep rewards.
function xpFromJob(job) {
  const guildBonus = job.kind === "guild" ? 1.5 : 1;
  return Math.round(job.difficulty * 20 * guildBonus);
}
