// Ability Tree Framework (Tree Rules handoff, 23 Dec), step 5: the
// combat ability menu. Covers learnedActiveAbilities/abilityMenuPage
// (js/engine/abilitytrees.js) and the real `abilities`/`next` parser
// commands against the stub tree's 5 ability-bearing nodes (step 5
// also marked stub_root/stub_pair_a/stub_pair_b/stub_modifier_node/
// stub_capstone with an `ability` field -- stub_rank_node stays
// ability-less on purpose).
const { buildSandbox } = require("../sim/sim_common.js");

const ledger = [];
function record(code, description, fn) {
  let passed = false, errors = 0, detail = null;
  try {
    const ok = fn();
    passed = ok && typeof ok === "object" && "pass" in ok ? !!ok.pass : !!ok;
    detail = ok;
  } catch (e) {
    errors++;
    detail = { error: e.message, stack: (e.stack || "").split("\n").slice(0, 5).join(" / ") };
  }
  ledger.push({ code, description, pass: passed && errors === 0, errors, detail });
}

function freshStubState(sb, abilityPoints) {
  const s = sb.G("new GameState()");
  s.class = "stub_class";
  s.abilityPoints = abilityPoints;
  return s;
}

// Climbs stub_tree start-to-capstone through the real learnNode gates,
// the exact proven order step 2's own climb-order test uses (root 1x,
// rank_node 5x, pair_a 2x, modifier_node 6x, capstone 1x = 15 points).
// stub_pair_a/stub_pair_b are mutually exclusive, so a LEGITIMATE
// climb only ever learns 4 of the 5 ability-bearing nodes at once --
// exactly ABILITY_MENU_PAGE_SIZE, which can't exercise pagination by
// itself. learnAllStubActivesForPagination below adds stub_pair_b
// directly (bypassing canLearnNode's own exclusivity check on
// purpose -- learnedActiveAbilities/abilityMenuPage are pure readers
// of learnedNodes, not re-checkers of game legality, so this is a
// fair way to get a 5th active for the pagination tests specifically).
function learnAllStubActives(sb, s) {
  const order = ["stub_root", "stub_rank_node", "stub_rank_node", "stub_rank_node", "stub_rank_node", "stub_rank_node", "stub_pair_a", "stub_pair_a", "stub_modifier_node", "stub_modifier_node", "stub_modifier_node", "stub_modifier_node", "stub_modifier_node", "stub_modifier_node", "stub_capstone"];
  for (const nodeId of order) sb.G("learnNode")(s, "stub_class", "stub_tree", nodeId);
}
function learnAllStubActivesForPagination(sb, s) {
  learnAllStubActives(sb, s);
  s.learnedNodes.stub_pair_b = 1;
}

record("ATF5-LEARNEDACTIVEABILITIES-ONLY-INCLUDES-ABILITY-BEARING-LEARNED-NODES-01", "learnedActiveAbilities includes only learned nodes whose own def carries `ability` -- stub_rank_node (learned, no ability) is excluded; stub_root (learned, has ability) is included", () => {
  const sb = buildSandbox(true);
  const s = freshStubState(sb, 0);
  s.learnedNodes = { stub_root: 1, stub_rank_node: 1 };
  const actives = sb.G("learnedActiveAbilities")(s, "stub_class");
  return { pass: actives.length === 1 && actives[0].id === "stub_root", actives: actives.map((n) => n.id) };
});

record("ATF5-LEARNEDACTIVEABILITIES-EXCLUDES-AN-UNLEARNED-ABILITY-BEARING-NODE-01", "a node with an `ability` but rank 0 (never learned) doesn't show up", () => {
  const sb = buildSandbox(true);
  const s = freshStubState(sb, 0);
  s.learnedNodes = {};
  const actives = sb.G("learnedActiveAbilities")(s, "stub_class");
  return { pass: actives.length === 0 };
});

record("ATF5-ABILITYMENUPAGE-SPLITS-5-ACTIVES-INTO-4-PLUS-1-01", "abilityMenuPage returns 4 entries on page 0 and 1 entry on page 1, with pageCount 2, once all 5 stub actives are learned", () => {
  const sb = buildSandbox(true);
  const s = freshStubState(sb, 20);
  learnAllStubActivesForPagination(sb, s);
  const page0 = sb.G("abilityMenuPage")(s, "stub_class", 0);
  const page1 = sb.G("abilityMenuPage")(s, "stub_class", 1);
  return {
    pass: page0.entries.length === 4 && page0.pageCount === 2 && page0.total === 5 && page1.entries.length === 1 && page1.page === 1,
    page0: page0.entries.map((n) => n.id), page1: page1.entries.map((n) => n.id),
  };
});

record("ATF5-ABILITYMENUPAGE-WRAPS-PAST-THE-LAST-PAGE-01", "abilityMenuPage wraps page 2 (one past the last real page) back around to page 0, rather than returning an empty page", () => {
  const sb = buildSandbox(true);
  const s = freshStubState(sb, 20);
  learnAllStubActivesForPagination(sb, s);
  const wrapped = sb.G("abilityMenuPage")(s, "stub_class", 2);
  return { pass: wrapped.page === 0 && wrapped.entries.length === 4 };
});

record("ATF5-ABILITYMENUPAGE-WRAPS-A-NEGATIVE-PAGE-TOO-01", "abilityMenuPage(-1) wraps to the LAST page, not a crash or a negative-index slice", () => {
  const sb = buildSandbox(true);
  const s = freshStubState(sb, 20);
  learnAllStubActivesForPagination(sb, s);
  const wrapped = sb.G("abilityMenuPage")(s, "stub_class", -1);
  return { pass: wrapped.page === 1 && wrapped.entries.length === 1 };
});

record("ATF5-ABILITYMENUPAGE-WITH-NOTHING-LEARNED-RETURNS-ONE-EMPTY-PAGE-01", "with no actives learned, abilityMenuPage still returns a well-formed empty page (pageCount 1, 0 entries) instead of dividing by zero", () => {
  const sb = buildSandbox(true);
  const s = freshStubState(sb, 0);
  const page = sb.G("abilityMenuPage")(s, "stub_class", 0);
  return { pass: page.pageCount === 1 && page.entries.length === 0 && page.total === 0 };
});

function stubFightingPlayer(sb) {
  const s = sb.makePlayer("warrior", 10);
  s.class = "stub_class";
  s.abilityPoints = 20;
  learnAllStubActivesForPagination(sb, s);
  sb.G("startCombat")(s, "stoneback_beetle", s.level);
  return s;
}

record("ATF5-CMDABILITIES-REFUSES-OUTSIDE-COMBAT-01", "cmdAbilities refuses when state.combat isn't set", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 10);
  const cmdAbilities = sb.G("cmdAbilities");
  const lines = cmdAbilities(s);
  return { pass: /during a fight/i.test(lines.join(" ")) };
});

record("ATF5-CMDNEXTABILITYPAGE-REFUSES-OUTSIDE-COMBAT-01", "cmdNextAbilityPage refuses when state.combat isn't set", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 10);
  const cmdNextAbilityPage = sb.G("cmdNextAbilityPage");
  const lines = cmdNextAbilityPage(s);
  return { pass: /mid-fight/i.test(lines.join(" ")) };
});

record("ATF5-CMDABILITIES-SHOWS-PAGE-1-OF-2-WITH-4-ENTRIES-01", "cmdAbilities, mid-combat, shows page 1/2 with 4 ability lines and a hint there's a next page", () => {
  const sb = buildSandbox(true);
  const s = stubFightingPlayer(sb);
  const cmdAbilities = sb.G("cmdAbilities");
  const lines = cmdAbilities(s);
  const abilityLines = lines.filter((l) => l.startsWith("- "));
  return { pass: /page 1\/2/.test(lines[0]) && abilityLines.length === 4 && lines.some((l) => /next for more/i.test(l)), lines };
});

record("ATF5-CMDABILITIES-SHOWS-COOLDOWN-STATUS-PER-ABILITY-01", "cmdAbilities reports a ready ability as \"ready\" and one with a cooldown set in state.combat.cooldowns as \"recovering -- N more turn(s)\"", () => {
  const sb = buildSandbox(true);
  const s = stubFightingPlayer(sb);
  s.combat.cooldowns.stub_root = 2;
  const cmdAbilities = sb.G("cmdAbilities");
  const lines = cmdAbilities(s);
  const rootLine = lines.find((l) => l.includes("Stub Root Node"));
  const readyLine = lines.find((l) => l.includes("Stub Pair Node A"));
  return { pass: /recovering -- 2 more turn/i.test(rootLine) && /ready/i.test(readyLine), rootLine, readyLine };
});

record("ATF5-CMDNEXTABILITYPAGE-ADVANCES-TO-PAGE-2-OF-2-WITH-1-ENTRY-01", "cmdNextAbilityPage, right after cmdAbilities, shows page 2/2 with exactly the 5th ability -- the \"next for more\" hint still shows since the menu is cyclic (next from the last page wraps back to page 1, which is still a legitimate reason to offer it)", () => {
  const sb = buildSandbox(true);
  const s = stubFightingPlayer(sb);
  const cmdAbilities = sb.G("cmdAbilities");
  const cmdNextAbilityPage = sb.G("cmdNextAbilityPage");
  cmdAbilities(s);
  const lines = cmdNextAbilityPage(s);
  const abilityLines = lines.filter((l) => l.startsWith("- "));
  return { pass: /page 2\/2/.test(lines[0]) && abilityLines.length === 1, lines };
});

record("ATF5-CMDNEXTABILITYPAGE-WRAPS-BACK-TO-PAGE-1-01", "calling next twice in a row (from page 1) wraps back around to page 1/2", () => {
  const sb = buildSandbox(true);
  const s = stubFightingPlayer(sb);
  const cmdAbilities = sb.G("cmdAbilities");
  const cmdNextAbilityPage = sb.G("cmdNextAbilityPage");
  cmdAbilities(s);
  cmdNextAbilityPage(s);
  const lines = cmdNextAbilityPage(s);
  return { pass: /page 1\/2/.test(lines[0]), lines };
});

record("ATF5-CMDABILITIES-WITH-NOTHING-LEARNED-SAYS-SO-01", "cmdAbilities mid-combat with no actives learned says so, rather than showing an empty page header", () => {
  const sb = buildSandbox(true);
  const s = sb.makePlayer("warrior", 10);
  s.class = "stub_class";
  sb.G("startCombat")(s, "stoneback_beetle", s.level);
  const cmdAbilities = sb.G("cmdAbilities");
  const lines = cmdAbilities(s);
  return { pass: /no combat-usable abilities/i.test(lines.join(" ")) };
});

const passed = ledger.filter((l) => l.pass).length;
console.log(ledger.map((l) => `${l.pass ? "PASS" : "FAIL"} ${l.code}: ${l.description}${l.pass ? "" : ` -- ${JSON.stringify(l.detail)}`}`).join("\n"));
console.log(`RESULT: ${passed}/${ledger.length}`);
if (passed !== ledger.length) process.exitCode = 1;
