#!/usr/bin/env node
/*
 * FRAGMENTA — regression suite runner
 *
 *   node tools/tests/run_all.js
 *
 * Starts a local static server over the repo, runs every ledger in this
 * directory against it (each is a standalone Playwright script driving
 * the real engine, same convention the whole Combat Rebuild engagement
 * has used), and prints one aggregate "suite: X/X" line. Every ledger
 * ends with exactly one `RESULT: <passed>/<total>` line on stdout (added
 * when these were committed here) — that's the only thing this runner
 * depends on each file to print; everything else in a ledger's own
 * output is free-form and just passed through for a human to read on
 * failure.
 *
 * Requires `playwright` resolvable from this directory and a Chromium
 * binary at /opt/pw-browsers/chromium (this engagement's sandboxed dev
 * environment provides both; there's no package.json in this repo, so
 * an ordinary checkout needs its own Playwright install + that path, or
 * PLAYWRIGHT_CHROMIUM_PATH-style adjustment to each ledger's launch call).
 *
 * This does NOT include tools/audit.js or tools/combatsim.js — neither
 * is a pass/fail ledger (audit reports a warning/error count against no
 * fixed expectation; combatsim is an informational balance report with
 * no asserted "correct" values) — but audit.js is cheap and genuinely a
 * regression signal (0 errors expected), so it's run as a clearly
 * separate, second line, not folded into the suite count. Run
 * combatsim.js by hand when a change could plausibly shift balance.
 */
const { spawnSync, spawn } = require("child_process");
const path = require("path");
const http = require("http");

const ROOT = path.join(__dirname, "..", "..");
const PORT = 8949;

const LEDGERS = [
  "injury_ledger.js",
  "downed_ledger.js",
  "ally_protection_ledger.js",
  "dregnar_stage_a_ledger.js",
  "dregnar_stage_b_ledger.js",
  "party_cap_ledger.js",
  "consumable_noop_ledger.js",
  "injury_items_ledger.js",
  "phase1_step1a_combatant_ledger.js",
  "phase1_step1b_pipeline_parity.js",
  "phase1_step1c_ally_pipeline_parity.js",
  "d1_stun_fix_ledger.js",
  "combat_unify_switches_ledger.js",
  "phase1_step1d_ally_attack_pipeline_parity.js",
  "phase1_step1e_i_player_attack_pipeline_parity.js",
  "phase1_step1e_iii_elements_pipeline_parity.js",
  "phase1_step1f_iv_ticks_pipeline_parity.js",
  "phase1_step1f_iii_player_riposte_pipeline_parity.js",
  "test_strike_proof_ledger.js",
  "test_ally_proof_ledger.js",
  "test_reaction_proof_ledger.js",
  "phase1_step1g_i_dregnar_targeting_parity.js",
  "phase1_step1g_ii_healing_parity.js",
  "phase1_step1g_iii_field_move_batch1_ledger.js",
  "phase1_step1g_iv_field_move_batch2_ledger.js",
  "phase1_step1g_v_field_move_batch3_ledger.js",
  "phase1_step1g_vi_field_move_batch4_ledger.js",
  "phase1_step1g_vii_field_move_batch5_ledger.js",
  "phase2_amendment1_test_strike_proof_ledger.js",
  "appendix_a_groundbreaker_accuracy_ledger.js",
  "test_enemy_strike_proof_ledger.js",
  "damage_types_a1_injury_v2_ledger.js",
  "damage_types_a5_variant_weighting_ledger.js",
  "damage_types_content_load_ledger.js",
  "damage_types_step4_parta_ledger.js",
  "damage_types_step4_followup_ledger.js",
  "fragmenta_6pc_tag_override_ledger.js",
  "phase2_step2d_outgoing_ledger.js",
  "phase2_step2d_defenseignore_ledger.js",
  "phase2_step2d_amendment1_gap_close_ledger.js",
  "phase2_step2d_incoming_ledger.js",
  "phase2_r3_incoming_bucket_ratio_bug_ledger.js",
  "phase2_step2d_sanguivorum_ledger.js",
  "phase2_step2d_ability_incoming_ledger.js",
  "phase2_step2d_ashward_ledger.js",
  "phase2_step2e1_heal_ally_proof_ledger.js",
  "phase2_step2e2_blessing_of_freedom_evade_ledger.js",
  "phase2_2g_test_strike_proof_ledger.js",
  "phase2_r1b_lowhealth_ally_proof_ledger.js",
  "phase2_r1b_avatar_cluster_slice1_proof_ledger.js",
  "phase2_r1b_avatar_freedom_proof_ledger.js",
  "phase2_r1b_shared_buff_slice_proof_ledger.js",
  "phase2_r1b_avatar_war_creation_proof_ledger.js",
  "phase2_r1b_avatar_passing_fate_knowledge_time_proof_ledger.js",
  "phase2_r1b_bonecaller_heartwardbond_endlesscurrent_timelessguard_overflow_proof_ledger.js",
  "phase2_r1b_action_counter_family_proof_ledger.js",
  "phase2_r1b_queen_carapace_walls_endure_proof_ledger.js",
  "phase2_r1b_threads_of_consequence_every_choice_matters_proof_ledger.js",
  "phase2_r1b_heartwood_vitality_spell_ward_upgrade_proof_ledger.js",
  "phase2_r1_vanguard_momentum_fightscope_fix_proof_ledger.js",
  "phase3_boss_kit_parity.js",
  "phase3_3e_test_boss_kit_proof.js",
  "phase4_4a_fading_ledger.js",
  "phase4_4b0_rarity_level_range_ledger.js",
  "phase4_4b_sensible_player_ledger.js",
  "phase4_4c_solver_power_scale_ledger.js",
  "phase4_4d_threat_budget_ledger.js",
  "phase4_weapon_category_two_handed_ledger.js",
  "phase4_solver_writeup_ledger.js",
  "phase4_reference_policy_ledger.js",
  "phase4_build_c_ledger.js",
  "phase4_status_attribution_ledger.js",
  "phase4_level_range_loader_ledger.js",
  "phase4_step3_solver_ledger.js",
  "phase4_ally_debuff_effective_stats_ledger.js",
  "treerules_item1_lethal_hit_order_ledger.js",
  "treerules_item2_summons_dont_fade_ledger.js",
  "treerules_item3_dodge_chance_ledger.js",
  "treerules_item4_crit_cap_ledger.js",
  "treerules_item5_boss_control_resist_ledger.js",
  "knowledge_6b_skillpoints_ledger.js",
  "knowledge_6b_category_d_ledger.js",
  "formation_item2_delivery_ledger.js",
  "formation_item3_cover_targeting_ledger.js",
  "formation_item4_target_shapes_ledger.js",
  "formation_item5_reposition_ledger.js",
  "formation_item6_ambush_ledger.js",
  "formation_hadrian_kit_mitigation_ledger.js",
  "balance_gate_narrow_filter_ledger.js",
  "summons_item1_model_ledger.js",
  "summons_item2_targeting_attribution_ledger.js",
  "summons_item3_corpses_ledger.js",
  "summons_item4_traps_ledger.js",
  "summons_item5_sim_support_ledger.js",
  "enemystatus_item1_bag_ledger.js",
  "enemystatus_item5_sim_support_ledger.js",
  "playerabilities_item4_element_riders_ledger.js",
  "playerabilities_item5_temp_health_buffers_ledger.js",
  "tier2_item1_status_enemystate_ledger.js",
  "tier2_item2_concealed_state_ledger.js",
  "tier2_item3_reaction_hook_ledger.js",
  "tier2_item4_player_taunts_ledger.js",
  "tier2_item5_survive_floor_ledger.js",
  "tier2_item6_per_fight_counters_ledger.js",
  "tier2_item7_free_actions_ledger.js",
  "tier2_item8_on_kill_hooks_ledger.js",
  "tier2_item10_damage_reflection_ledger.js",
  "tier2_item12_exclusive_ability_pair_ledger.js",
  "tier2_item13_execute_and_caps_ledger.js",
  "treerules_review_taunt_ends_concealment_ledger.js",
  "atframework_step1_schema_and_loader_ledger.js",
  "atframework_step2_points_and_spending_ledger.js",
  "atframework_step3_secret_and_advanced_unlocks_ledger.js",
  "atframework_step4_respec_ledger.js",
  "atframework_step5_combat_ability_menu_ledger.js",
  "atframework_step6_sim_reference_builds_ledger.js",
  "weapontags_step1_realitems_ledger.js",
  "warrior_bulwark_ledger.js",
  "warrior_breaker_ledger.js",
  "warrior_onslaught_ledger.js",
  "warrior_karmhals_rite_ledger.js",
  "scout_marksman_ledger.js",
  "scout_skirmisher_ledger.js",
  "scout_lancer_ledger.js",
  "scout_predators_way_ledger.js",
  "apothecary_remedies_ledger.js",
  "apothecary_tonics_ledger.js",
  "apothecary_toxins_ledger.js",
  "apothecary_deepfire_alchemy_ledger.js",
  "mage_evocation_ledger.js",
  "mage_warding_ledger.js",
  "mage_kabal_discipline_ledger.js",
  "mage_offerendi_ledger.js",
  "bruise_wildcasting_ledger.js",
  "bruise_slipstream_ledger.js",
  "bruise_hedgecraft_ledger.js",
  "bruise_necromancer_ledger.js",
  "warrior_berserker_ledger.js",
  "warrior_juggernaut_ledger.js",
  "scout_nightblade_ledger.js",
  "scout_hunt_master_ledger.js",
  "bruise_old_magic_ledger.js",
  "bruise_riftwalker_ledger.js",
  "apothecary_plague_doctor_ledger.js",
  "apothecary_elementist_ledger.js",
  "mage_summoner_ledger.js",
  "mage_kabal_inquisitor_ledger.js",
  "mage_spellblade_ledger.js",
  "items_gearfix_dead_effects_ledger.js",
  "reference_policy_no_refusal_ledger.js",
  "spell_power_divisor_linearity_ledger.js",
  "combat_calc_ledger.js",
  "enemy_passives_ledger.js",
  "downed_heal_sources_ledger.js",
  "norrvael_six_piece_obtainable_ledger.js",
  "kabal_six_piece_obtainable_ledger.js",
];

function waitForServer(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    function attempt() {
      http.get(url, (res) => { res.resume(); resolve(); })
        .on("error", () => {
          if (Date.now() > deadline) return reject(new Error(`server never came up at ${url}`));
          setTimeout(attempt, 100);
        });
    }
    attempt();
  });
}

async function main() {
  const server = spawn("python3", ["-m", "http.server", String(PORT), "--directory", ROOT], { stdio: "ignore" });
  let serverExited = false;
  server.on("exit", () => { serverExited = true; });

  try {
    await waitForServer(`http://localhost:${PORT}/index.html`, 10000);
  } catch (e) {
    console.error(`Could not start the local server: ${e.message}`);
    process.exitCode = 1;
    return;
  }

  const rows = [];
  let anyParseFailure = false;
  for (const file of LEDGERS) {
    const filePath = path.join(__dirname, file);
    const t0 = Date.now();
    const result = spawnSync("node", [filePath], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    const elapsed = Date.now() - t0;
    const stdout = result.stdout || "";
    const stderr = result.stderr || "";
    const matches = [...stdout.matchAll(/RESULT:\s*(\d+)\/(\d+)/g)];
    if (!matches.length) {
      anyParseFailure = true;
      rows.push({ file, ok: false, passed: 0, total: 0, note: "no RESULT: line found", elapsed });
      console.error(`\n--- ${file}: FAILED TO PARSE ---`);
      console.error(`exit code: ${result.status}`);
      console.error((stdout + "\n" + stderr).split("\n").slice(-40).join("\n"));
      continue;
    }
    const last = matches[matches.length - 1];
    const passed = Number(last[1]);
    const total = Number(last[2]);
    const exitOk = result.status === 0;
    const ok = passed === total && exitOk;
    rows.push({ file, ok, passed, total, elapsed, exitCode: result.status });
    if (!ok) {
      console.error(`\n--- ${file}: ${passed}/${total} (exit ${result.status}) ---`);
      // Phase 1 close-out handoff §2: print the seed line plus every
      // failing case's own detail, not just lines containing the
      // literal substring "FAIL" -- that filter used to silently drop a
      // failing ledger's own `detail: {...}` lines (anything printed on
      // the line AFTER a "FAILURES:"/case-name header, since only the
      // header itself happened to contain "FAIL"), which is exactly the
      // information needed to diagnose and reproduce an intermittent
      // failure. Each ledger's own seed_rng.js-installed seed is printed
      // unconditionally as "seed: <n>" on every run (not only a failing
      // one), so it's always present here too.
      console.error((stdout + "\n" + stderr).split("\n").filter((l) => /FAIL|seed:|detail:/i.test(l)).join("\n"));
    }
  }

  server.kill();

  console.log("");
  for (const r of rows) {
    const tag = r.ok ? "ok  " : "FAIL";
    console.log(`${tag}  ${r.file.padEnd(36)} ${r.passed}/${r.total}  (${r.elapsed}ms)`);
  }

  const totalPassed = rows.reduce((a, r) => a + r.passed, 0);
  const totalAll = rows.reduce((a, r) => a + r.total, 0);
  console.log(`\nsuite: ${totalPassed}/${totalAll}`);

  const audit = spawnSync("node", [path.join(ROOT, "tools", "audit.js")], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const auditLine = (audit.stdout || "").trim().split("\n").filter((l) => /error\(s\)/.test(l)).pop() || "(audit.js produced no summary line)";
  console.log(`audit: ${auditLine}`);

  const failed = anyParseFailure || totalPassed !== totalAll || !rows.every((r) => r.ok);
  process.exitCode = failed ? 1 : 0;
}

main();
