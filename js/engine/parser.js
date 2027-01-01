/*
 * FRAGMENTA — Command Parser
 * A text-adventure verb parser with fuzzy object matching. Anything it
 * doesn't recognize as a known verb gets a fixed "not a command" reply
 * (handleInput's default case) — there is no generative fallback layer.
 */

// Dev/test-only commands ('kabalroute', whose 'confirm' step
// PERMANENTLY locks a save's ending; 'discovertree'/'unlockflag',
// which stand in for a secret tree's discovery event / an advanced
// tree's story flag until Narrative builds the real triggers, Tree
// Rules handoff step 3) only respond with ?dev in the page URL --
// otherwise any player who stumbles on the word can lock/unlock
// things no in-fiction event has actually happened for them.
const DEV_MODE = typeof location !== "undefined" && /[?&]dev\b/.test(location.search || "");

const VERB_SYNONYMS = {
  look: ["look", "l", "observe"],
  go: ["go", "travel", "walk", "head", "move", "enter", "return"],
  map: ["map", "atlas", "locations"],
  places: ["places", "nearby"],
  inventory: ["inventory", "i", "inv", "items"],
  drop: ["drop", "discard"],
  equip: ["equip", "wear", "wield"],
  unequip: ["unequip", "unwear", "unwield", "remove"],
  equipment: ["equipment", "gear", "worn"],
  // Dev/test-only: manually runs the Main Quest Routing Tree's one-time
  // gate (engine/kabalroute.js) — no in-fiction meaning, and no real
  // world-clock "final act begins" trigger exists yet to call this
  // automatically. Not a command a player would ever be told about.
  kabalroute: ["kabalroute"],
  investigate: ["investigate"],
  talk: ["talk", "speak", "ask", "greet"],
  rest: ["rest"],
  sleep: ["sleep", "camp"],
  heal: ["heal"],
  status: ["status", "stats", "health", "hp", "level", "xp"],
  lore: ["lore", "codex", "recall", "remember"],
  fight: ["fight", "attack", "strike", "hit"],
  explore: ["explore", "search", "scout", "continue"],
  delve: ["delve", "descend"],
  flee: ["flee", "run", "escape", "retreat"],
  leave: ["leave", "ignore", "pass"],
  decline: ["decline", "refuse"],
  help: ["help", "commands"],
  save: ["save"],
  quests: ["quest", "quests", "journal"],
  reputation: ["reputation", "rep", "standing", "factions"],
  board: ["board", "jobs", "noticeboard", "postings"],
  contracts: ["contracts", "guildcontracts"],
  accept: ["accept", "claim"],
  sign: ["sign"],
  shift: ["shift"],
  ignite: ["ignite"],
  torrent: ["torrent"],
  stoneskin: ["stoneskin"],
  flurry: ["flurry"],
  corrode: ["corrode"],
  concuss: ["concuss"],
  blink: ["blink"],
  windcut: ["windcut"],
  // Bug fix (31 Dec 2026): Frost's own element ability (ELEMENT_ABILITIES.frost,
  // data/elementabilities.js) was the only one of the 9 elements with no
  // entry here -- the menu offers "rime" (availableActionNames lowercases
  // the ability's real name same as every other element), but with no
  // VERB_SYNONYMS entry the word was never recognized as a verb at all,
  // so it fell straight to handleInput's generic "not a command" default
  // before ever reaching ELEMENT_VERB_TO_KEY's own dispatch below.
  rime: ["rime"],
  skills: ["skills", "tactics"],
  choose: ["choose", "attune", "focus"],
  target: ["target", "switch"],
  use: ["use", "drink", "eat", "consume"],
  party: ["party", "allies", "roster"],
  formation: ["formation", "lineup"],
  stance: ["stance"],
  // Phase 4 4a §1: "The player: a new combat action, `rally <ally>`,
  // uses a rallyFromDowned item from the inventory on a fading ally."
  rally: ["rally"],
  recruit: ["recruit"],
  give: ["give", "hand"],
  dismantle: ["dismantle", "salvage", "scrap"],
  craft: ["craft", "brew", "concoct"],
  learn: ["learn", "study"],
  profession: ["profession", "professions"],
  trees: ["trees"],
  train: ["train"],
  discovertree: ["discovertree"],
  unlockflag: ["unlockflag"],
  respec: ["respec"],
  abilities: ["abilities"],
  next: ["next"],
  gather: ["gather", "forage"],
  hunt: ["hunt", "track"],
  reclaim: ["reclaim", "retrieve"],
  sanctuary: ["sanctuary", "shrine"],
  pray: ["pray", "offer"],
  rite: ["rite"],
  revive: ["revive", "resurrect"],
  send: ["send", "carry"],
  shop: ["shop", "store", "market"],
  buy: ["buy", "purchase"],
  sell: ["sell"],
  arena: ["arena", "ovum"],
};

// Single-letter shorthand ("i", "l", "x") only counts as a command when it's
// the entire input — otherwise "I just want to..." would hijack inventory.
function resolveVerb(word, isOnlyWord) {
  for (const [verb, synonyms] of Object.entries(VERB_SYNONYMS)) {
    for (const syn of synonyms) {
      if (syn.length === 1 && !isOnlyWord) continue;
      if (syn === word) return verb;
    }
  }
  return null;
}

function stripLeadingWords(str, words) {
  let s = str.trim();
  for (const w of words) {
    const re = new RegExp("^" + w + "\\s+", "i");
    s = s.replace(re, "");
  }
  return s;
}

// Bulwark (23 Dec): multi-word exact-phrase matching (two-word ability
// names like "Rousing Tonic"/"Field Triage" can't go through
// resolveVerb's single-word (words[0]) matching the way every other
// verb does -- checked directly against the full lowercased input
// instead) over every class-tree node the PLAYER has actually learned
// (learnedNodes, any class) -- so Scout/Apothecary/Mage/Bruise's own
// future tree actives need no parser change when they land. 24 Dec
// (second Knowledge-gated-legacy removal pass): this used to be two
// separate matchers, this one plus matchApothecaryAbilityVerb (a fixed
// 6-entry table over APOTHECARY_ABILITIES, now deleted along with that
// table) -- Apothecary's own abilities go through this single generic
// matcher now, same as every other class's.
// Remedies (23 Dec): "on <ally>" rest parsing, added for the first
// tree-granted actives that DO target an ally (healFriendly/
// cleanseFriendly) -- exact phrase alone = self-cast, "<name> on
// <ally>" carries the rest through, gated on the node's own declared
// ability shape so every other tree active (no ally target) keeps
// matching exactly as before, rest always "". Returns {nodeId, rest}
// now instead of a bare id; every call site updated to match.
function matchTreeAbilityVerb(lower, state) {
  for (const [nodeId, rank] of Object.entries(state.learnedNodes || {})) {
    if (!(rank > 0)) continue;
    const node = findAnyClassTreeNode(nodeId);
    if (!node || !node.ability) continue;
    const phrase = node.name.toLowerCase();
    // Elementist's Infuse Weapon/Elemental Ward (24 Dec): both are
    // friendly-targeted AND need a player-chosen element in the same
    // command ("infuse weapon on Aria as frost") -- added to this same
    // list so "on <ally>"'s rest tail is carried through for them too
    // (useTreeUtilityAbility's own widened onMatch regex, combat.js,
    // is what actually splits the ally name from the trailing element).
    // Bug fix (2 Jan 2027), Bug 59: Plague Doctor's Bitter Cure
    // (moveStatusToEnemy) and Transfusion (selfHealthCostThenHealFriendly)
    // both resolve a real `ally` target downstream
    // (applyTreeUtilityAbilityEffect, combat.js -- "ally ? ally.statuses
    // ..." / "healTarget = ally || state", both already written for
    // one), but neither field was ever added to this list, so "bitter
    // cure on Kessa"/"transfusion on Kessa" never even matched this
    // function's own takesRestArg gate below -- the "on <ally>" tail
    // was silently dropped before useTreeUtilityAbility's own (separately
    // gated, see that function's own fix) ally resolution ever ran.
    // Bug fix (2 Jan 2027), Bug 87: Riftwalker's Step Between
    // (stepBetween) has the identical gap -- useTreeUtilityAbility's own
    // ally-resolution gate (combat.js) already lists it, but it was
    // never added here, so "step between on <ally>" never matched
    // takesRestArg at all; only the bare phrase did, which always
    // resolves to a null ally and "Step between whom?" with no way to
    // actually answer that question.
    const friendlyTargeted = node.ability.healFriendly || node.ability.cleanseFriendly || node.ability.buffFriendly || node.ability.tempHealthFriendly || node.ability.elementalWardFriendly || node.ability.infuseElementFriendly || node.ability.elementalWardFriendlyChoice || node.ability.moveStatusToEnemy || node.ability.selfHealthCostThenHealFriendly || node.ability.stepBetween;
    // Toxins' Reagent Flask (23 Dec): a roll-based action can ALSO take
    // a rest tail now, for action.elementChoice's own "as <element>"
    // (useTreeAbility, combat.js) -- same two-shape match, widened
    // rather than duplicated. Elemental Communion (24 Dec) is the first
    // UTILITY ability (not friendly-targeted, no action.elementChoice
    // either -- it's party-wide, no ally to resolve) that still needs a
    // rest tail, for its own bare "as <element>" (no "on <ally>" half
    // at all).
    const takesRestArg = friendlyTargeted || (node.ability.action && node.ability.action.elementChoice) || node.ability.infuseElementParty;
    if (lower === phrase) return { nodeId, rest: "" };
    if (takesRestArg && lower.startsWith(phrase + " ")) return { nodeId, rest: lower.slice(phrase.length).trim() };
  }
  return null;
}

async function handleInput(rawInput, state) {
  const input = rawInput.trim();
  if (!input) return [];
  const lower = input.toLowerCase();
  const words = lower.split(/\s+/);
  const verb = resolveVerb(words[0], words.length === 1);
  let arg = stripLeadingWords(lower.slice(words[0].length).trim(), ["to", "at", "the", "with"]);
  const treeAbilityMatch = state.combat ? matchTreeAbilityVerb(lower, state) : null;

  // Combat takes priority for a small set of verbs
  if (state.combat) {
    // Knocked down (state.playerDowned — combat.js's resolvePlayerDefeatOrDowned):
    // no verb below is the player's to use anymore. Any attempted action
    // just advances the round without them (resolveDownedRound) — the
    // same info-only verbs the catch-all further down already exempts
    // (status/look/inventory/...) still work as pure information, since
    // they were never "a turn" to begin with.
    if (
      state.playerDowned &&
      verb !== "status" && verb !== "look" && verb !== "inventory" && verb !== "equipment" && verb !== "skills" && verb !== "choose" && verb !== "party" && verb !== "stance" && verb !== "formation"
    ) {
      return resolveDownedRound(state);
    }
    // Wildcasting's Exhaustion (24 Dec): the SAME "no verb below is the
    // player's to use" shape as playerDowned just above, for a single
    // CONSUMED effect instead of an ongoing state -- cleared only AFTER
    // resolveSkippedPlayerAction returns, not before calling it. Tier 2
    // item 6's own header flagged this as a future shared primitive
    // ("the lose-next-action effect built for the Juggernaut's Bull
    // Rush"); Juggernaut hasn't been built yet, so this is
    // mustSkipNextAction's first real setter.
    //
    // Bug fix (2 Jan 2027), Bug 84: clearing it BEFORE the call (as
    // this used to) flipped Hard Lessons' own mustSkipNextAction gate
    // (abilitytrees.js) off before resolveSkippedPlayerAction's own
    // beginTurn/retaliation resolved the enemy's attack for THIS round
    // -- the one round the player is actually unable to act and Hard
    // Lessons' mitigation is supposed to matter. That left the flag
    // live only for the round the exhausting cast itself happened in
    // (the round BEFORE the skip, when the player wasn't vulnerable at
    // all yet). Clearing here, after the call, still prevents a LATER
    // separate action from being skipped twice -- resolveSkippedPlayerAction
    // never re-enters this dispatch itself, so there's no risk of the
    // same skip firing again before the clear below runs.
    if (
      state.combat.player.mustSkipNextAction &&
      verb !== "status" && verb !== "look" && verb !== "inventory" && verb !== "equipment" && verb !== "skills" && verb !== "choose" && verb !== "party" && verb !== "stance" && verb !== "formation"
    ) {
      const out = resolveSkippedPlayerAction(state, `You're Exhausted — your body won't answer this round.`);
      if (state.combat) state.combat.player.mustSkipNextAction = false;
      return out;
    }
    // Berserker's Frenzy (24 Dec): "no items, no abilities from other
    // trees" (an absolute lock) and "each turn a 30% chance you attack
    // a random enemy instead of your chosen action" (probabilistic,
    // applies even to a legal Berserker action) -- a new early-
    // intercept block, shaped differently from mustSkipNextAction's
    // own check just above: that one replaces EVERY verb
    // unconditionally; this one only touches "use" (items) and
    // treeAbilityMatch (any tree ability) plus "fight", letting every
    // info verb and element-ability verb through untouched -- elements
    // are a separate subsystem from ability trees, so the doc's own
    // "other trees" wording doesn't reach them (and a Warrior has none
    // to begin with, so this never matters in practice; flagged as a
    // judgment call, not a silent guess). findTreeIdForNode
    // (abilitytrees.js) resolves which tree a matched node actually
    // belongs to.
    if (state.combat.player.frenzyTurnsLeft > 0) {
      if (verb === "use") {
        return ["Frenzy leaves no room for anything but fury -- no items, not while it holds you."];
      }
      if (treeAbilityMatch && findTreeIdForNode(treeAbilityMatch.nodeId) !== "berserker") {
        return ["Frenzy leaves no room for anything but Berserker's own fury -- no other tree's abilities, not while it holds you."];
      }
      if (verb === "fight" || treeAbilityMatch) {
        const redirect = maybeFrenzyRedirect(state);
        if (redirect.redirected) return redirect.lines;
      }
    }
    if (treeAbilityMatch) return useTreeAbility(state, treeAbilityMatch.nodeId, treeAbilityMatch.rest);
    if (verb === "fight") return playerAttack(state);
    if (verb === "flee") return attemptFlee(state);
    // Slipstream's Gone in the Mist (24 Dec): a free, cooldown-free row
    // change, standalone from Slip's own node -- see useShift's own
    // header (combat.js) for why this couldn't just be Slip with a
    // free-action bypass.
    if (verb === "shift") return useShift(state);
    if (ELEMENT_VERB_TO_KEY[verb]) return useElementAbility(state, ELEMENT_VERB_TO_KEY[verb]);
    if (verb === "target") return useTarget(state, arg);
    if (verb === "use") return useItem(state, arg);
    if (verb === "rally") return rallyAlly(state, arg);
    if (verb === "leave" && getCombatCreature(state).friendly) {
      const name = state.combat.name;
      // Summons and traps spec v0.2 (22 Dec), §1.6: "the fight ends --
      // all summons removed."
      clearAllSummons(state);
      state.combat = null;
      return [`You leave ${withThe(name, false)} in peace.`];
    }
    if (verb === "talk" && getCombatCreature(state).friendly) {
      clearAllSummons(state);
      state.combat = null;
      const { healed } = applyHeal(state, flatStat(6)); // v0.11 PLAYER_STAT_SCALE
      return [
        "It tilts its great bark-covered head toward you. No words — just a sound like creaking wood, structured, patient.",
        `Warmth spreads through a wound you didn't realize still ached. You heal ${healed} health.`,
        ...advanceTime(state, 5, "talk"),
      ];
    }
    if (verb !== "status" && verb !== "look" && verb !== "inventory" && verb !== "equipment" && verb !== "skills" && verb !== "choose" && verb !== "party" && verb !== "stance" && verb !== "formation") {
      const friendly = getCombatCreature(state).friendly;
      const usable = friendly ? [] : availableActionNames(state);
      const options = ["fight", "flee", ...usable, ...(!friendly && aliveEnemies(state).length > 1 ? ["target"] : []), ...(hasUsableConsumable(state) ? ["use"] : []), ...(friendly ? ["talk", "leave"] : [])];
      return [`You're in the middle of an encounter. (${options.join(" / ")})`];
    }
  }

  switch (verb) {
    case "look":
      return cmdLook(state);
    case "go":
      return cmdGo(arg, state);
    case "map":
      return cmdMap(state);
    case "places":
      return cmdPlaces(state);
    case "inventory":
      return cmdInventory(state);
    case "drop":
      return cmdDrop(arg, state);
    case "equip":
      return cmdEquip(arg, state);
    case "unequip":
      return cmdUnequip(arg, state);
    case "equipment":
      return cmdEquipment(state);
    case "talk":
      return cmdTalk(arg, state);
    case "rest": {
      // Dungeon Delve's own 3-tier rest (quick/medium/full — engine/
      // dungeon.js's cmdDungeonRest) only kicks in mid-run with a
      // recognized tier word; bare 'rest', or 'rest' anywhere outside an
      // active dungeon, is the ordinary city rest unchanged.
      const tier = arg.trim().toLowerCase();
      if (state.activeDungeon && ["quick", "medium", "full"].includes(tier)) return cmdDungeonRest(state, tier);
      return cmdRest(state);
    }
    case "sleep":
      return cmdSleep(state);
    case "heal":
      return cmdHeal(state, arg);
    case "status":
      return cmdStatus(state);
    case "lore":
      return cmdLore(arg, state);
    case "delve":
      return enterDungeon(state, state.location);
    case "kabalroute":
      if (!DEV_MODE) return ["That's not a command this world responds to. Everything here is menu- or button-driven — check what's available to you."];
      return cmdKabalRoute(arg, state);
    case "investigate":
      return cmdInvestigate(state);
    case "explore":
      // Dungeon Delve reuses 'explore'/'search'/'continue' for room
      // resolution while a run is active — same word, same "press
      // forward into whatever's next" idea, dispatched by context rather
      // than adding a competing verb.
      if (state.activeDungeon) return cmdDungeonSearch(state);
      return cmdExplore(state);
    case "fight":
      // "fight" with no argument means nothing outside combat (the
      // repeat-last-attack verb only applies mid-fight, handled above);
      // "fight duel"/"fight team"/etc. is always an arena request, so it's
      // routed there regardless of location — cmdArena's own messaging
      // covers "not signed on" and "wrong location" cases.
      if (arg) return cmdArena(arg, state);
      return ["There's nothing here to fight. Try 'explore' if you're looking for trouble."];
    case "arena":
      return cmdArena(arg, state);
    case "flee":
      // Dungeon Delve reuses 'flee'/'retreat'/'run'/'escape' for leaving
      // a run outside combat (combat's own flee is handled entirely in
      // the state.combat branch above and never reaches here) — same
      // word, same "get out of danger" idea, dispatched by context.
      if (state.activeDungeon) return cmdDungeonRetreat(state);
      return ["There's nothing to flee from right now."];
    case "quests":
      return cmdQuests(state);
    case "reputation":
      return cmdReputation(state);
    case "board":
      return cmdBoard(state);
    case "contracts":
      return cmdContracts(state);
    case "accept":
      return cmdAccept(arg, state);
    case "sign":
      return cmdSign(arg, state);
    case "shop":
      return cmdShop(state);
    case "buy":
      return cmdBuy(arg, state);
    case "sell":
      return cmdSell(arg, state);
    case "skills":
      return cmdSkills(state);
    case "choose":
      return cmdChoose(arg, state);
    case "use":
      return useItem(state, arg);
    case "party":
      return cmdParty(state);
    case "formation":
      return cmdFormation(arg, state);
    case "stance":
      return cmdStance(arg, state);
    case "recruit":
      return cmdRecruit(arg, state);
    case "give":
      return cmdGive(arg, state);
    case "dismantle":
      return cmdDismantle(arg, state);
    case "craft":
      return cmdCraft(arg, state);
    case "learn":
      return cmdLearn(arg, state);
    case "profession":
      return cmdProfession(arg, state);
    case "trees":
      return cmdTrees(arg, state);
    case "train":
      return cmdTrain(arg, state);
    case "discovertree":
      if (!DEV_MODE) return ["That's not a command this world responds to. Everything here is menu- or button-driven — check what's available to you."];
      return cmdDiscoverTree(arg, state);
    case "unlockflag":
      if (!DEV_MODE) return ["That's not a command this world responds to. Everything here is menu- or button-driven — check what's available to you."];
      return cmdUnlockAdvancedFlag(arg, state);
    case "respec":
      return cmdRespec(state);
    case "abilities":
      return cmdAbilities(state);
    case "next":
      return cmdNextAbilityPage(state);
    case "gather":
      return cmdGather(state);
    case "hunt":
      return cmdHunt(arg, state);
    case "reclaim":
      return cmdReclaim(arg, state);
    case "sanctuary":
      return cmdSanctuary(state);
    case "pray":
      return cmdPray(arg, state);
    case "rite":
      return cmdAttemptRite(state);
    case "revive":
      return cmdRevive(arg, state);
    case "send":
      return cmdSendAllyHome(arg, state);
    case "leave": {
      const hadrianDecline = declineHadrianOffer(state);
      if (hadrianDecline) return hadrianDecline;
      const fallen = findDeadAllyPendingChoice(state, arg);
      if (fallen) return cmdLeaveAllyBody(fallen, state);
      return ["There's nothing here to leave."];
    }
    case "decline": {
      const hadrianDecline = declineHadrianOffer(state);
      if (hadrianDecline) return hadrianDecline;
      return ["Decline what, exactly?"];
    }
    case "ignite":
    case "torrent":
    case "stoneskin":
    case "flurry":
    case "corrode":
    case "concuss":
    case "blink":
    case "windcut":
      return [`Nothing to ${verb} outside a fight. Try 'explore' if you're looking for one.`];
    case "help":
      return cmdHelp();
    case "save":
      return [state.save() ? "Game saved." : "The game could not be saved — your browser refused to store it. Your previous save is untouched."];
    default:
      return ["That's not a command this world responds to. Everything here is menu- or button-driven — check what's available to you."];
  }
}

// Picks a random reputation-flavor line for the current location's nation,
// or null if reputation there is neutral (the common case — most
// Origins only have opinions about a couple of nations).
function reputationFlavorLine(state, nationId) {
  const rep = reputationFor(state, nationId);
  if (rep === "neutral" || !REPUTATION_FLAVOR[rep]) return null;
  const lines = REPUTATION_FLAVOR[rep];
  return lines[Math.floor(Math.random() * lines.length)];
}

function cmdLook(state) {
  const loc = state.currentLocation();
  state.visit(state.location);
  const place = state.currentSublocation();
  const active = place || loc; // whichever place you're actually standing in, for the services/commands hints below
  const lines = place ? [`== ${place.name} ==`, place.description] : [`== ${loc.name} ==`, loc.description];
  if (place) {
    // Scoped to the current place's own district once a city has enough
    // places that "everywhere in the city" stops being a readable list —
    // no district on the current place (rare) falls back to everywhere.
    const siblings = place.district
      ? Object.values(loc.sublocations).filter((s) => s !== place && s.district === place.district)
      : Object.values(loc.sublocations).filter((s) => s !== place);
    lines.push(`Other places in ${place.district || loc.name}: ${siblings.map((s) => s.name).join(", ")}.`);
    lines.push("(go back to return to the square, or 'places' for the full directory)");
  } else {
    const exits = loc.connections.map((c) => LOCATIONS[c.to].name).join(", ");
    lines.push(`Paths from here: ${exits}.`);
    if (loc.sublocations) {
      lines.push("Around the city:");
      groupPlacesByDistrict(Object.values(loc.sublocations)).forEach((g) => lines.push(`  ${g}.`));
    }
  }
  const services = effectiveServices(active);
  if (services.length) {
    lines.push(`Services available: ${services.join(", ")}.`);
  }
  const commands = effectiveCommands(active);
  if (commands.length) {
    lines.push(`Things to do here: ${commands.join(", ")}.`);
  }
  if (state.flags.isBruise && loc.nation === "kabal") {
    lines.push("You are standing in the one place in the world you have the most reason to fear. Every minute here is borrowed.");
  } else {
    const repLine = reputationFlavorLine(state, loc.nation);
    if (repLine) lines.push(repLine);
  }
  if (state.location === KESSA_LOCATION && !state.flags.kessaRecruited) {
    lines.push("A lone mercenary leans against the tavern wall, watching the room like she's pricing everyone in it.");
  }
  return lines;
}

function cmdGo(arg, state) {
  if (!arg) return ["Go where?"];
  const loc = state.currentLocation();

  // Moving between named places within the current city, if it has any
  // (see world.js's sublocations) — a short walk, not a real journey.
  if (loc.sublocations) {
    const subId = findSublocationByName(loc, arg);
    if (subId) {
      if (subId === state.subLocation) return [`You're already at ${loc.sublocations[subId].name}.`];
      state.subLocation = subId;
      return [...cmdLook(state), ...advanceTime(state, 10, "walk")];
    }
    if (state.subLocation && isReturnToSquareQuery(loc, arg)) {
      state.subLocation = null;
      return [...cmdLook(state), ...advanceTime(state, 10, "walk")];
    }
  }

  const direct = connectionMatchingName(state.location, arg);
  if (direct) {
    return executeTravel(state, [state.location, direct.to], direct.days);
  }
  const targetId = findLocationByName(arg);
  if (!targetId) return [`You don't know of anywhere called "${arg}".`];
  const result = findPath(state.location, targetId);
  if (!result) return [`There's no known route from here to ${LOCATIONS[targetId].name}.`];
  return executeTravel(state, result.path, result.days);
}

// Structured {label, command} pairs (plus {heading} divider entries) for
// the base location menu — same shape as combat.js's buildCombatMenu:
// command is the exact string handleInput() already accepts, so nothing
// about cmdGo/cmdExplore/cmdTalk changes, only how the choice reaches
// them. Unlike combat/shop's own modal takeover, this is ADDITIVE — the
// typed input stays available underneath, since plenty of systems
// (equip, quests, sanctuary, tactics, give/reclaim, ...) don't have a
// menu equivalent yet and would otherwise become unreachable.
function buildLocationMenu(state) {
  if (state.combat) return [];
  const loc = state.currentLocation();
  const place = state.currentSublocation();
  const options = [];

  options.push({ label: "Look", command: "look" });

  if (place) {
    options.push({ label: `Go: Back to ${loc.name}`, command: "go back" });
    const others = Object.values(loc.sublocations).filter((s) => s !== place);
    if (others.length) {
      options.push({ heading: "Other Places", id: "other-places" });
      others.forEach((s) => options.push({ label: `Go: ${s.name}`, command: `go ${s.name}` }));
    }
  } else {
    if (loc.connections.length) {
      options.push({ heading: "Travel", id: "travel" });
      loc.connections.forEach((c) => {
        const dest = LOCATIONS[c.to];
        options.push({ label: `Go: ${dest.name} (${c.days} day${c.days === 1 ? "" : "s"})`, command: `go ${dest.name}` });
      });
    }
    if (loc.sublocations) {
      // Grouped by district, same as cmdLook's own "Around the city:"
      // breakdown — a heading divider per district rather than one flat
      // wall of buttons (Zuevaron alone has dozens of sublocations).
      // Each district defaults collapsed (main.js's renderLocationMenu) —
      // unlike Travel/Actions/Reference, there can be a dozen of these
      // at once, each with 5-9 buttons of its own.
      const byDistrict = new Map();
      for (const s of Object.values(loc.sublocations)) {
        const key = s.district || "Around Town";
        if (!byDistrict.has(key)) byDistrict.set(key, []);
        byDistrict.get(key).push(s);
      }
      for (const [district, spots] of byDistrict) {
        options.push({ heading: district, id: `district:${district}`, defaultCollapsed: true });
        spots.forEach((s) => options.push({ label: `Go: ${s.name}`, command: `go ${s.name}` }));
      }
    }
  }

  options.push({ heading: "Actions", id: "actions" });
  options.push({ label: "Explore", command: "explore" });
  options.push({ label: "Talk", command: "talk" });
  // Investigate mini-game (engine/investigations.js) — the one place this
  // button conditionally appears at all; the typed 'investigate' command
  // itself already checks eligibility on its own and works with or
  // without this button, same relationship every other shortcut here has
  // to its underlying command.
  if (findInvestigationTarget(state)) options.push({ label: "Investigate", command: "investigate" });

  const active = place || loc;
  const services = effectiveServices(active);
  if (services.includes("rest")) {
    options.push({ label: "Rest", command: "rest" });
    options.push({ label: "Sleep", command: "sleep" });
  }
  if (services.includes("healer")) options.push({ label: "Heal", command: "heal" });
  if (services.includes("shop")) options.push({ label: "Shop", command: "shop" });
  // Job board/guild contracts are a whole-city thing (cmdBoard checks
  // loc.isCity directly, not the current sublocation), so this doesn't
  // gate on `active`/`services` like Rest/Heal/Shop just above — only on
  // whether the city itself has a board and/or a guild here at all.
  const guildHere = GUILD_HQ[state.location] && hasService(state, "guild");
  if (loc.isCity || guildHere) options.push({ label: "Jobs", command: "board" });

  // The Grand Ovum's own fight-type picker (arena.js's buildArenaMenu) —
  // only ever non-null standing there as a signed-on participant.
  const arenaOptions = buildArenaMenu(state);
  if (arenaOptions) options.push(...arenaOptions);

  // Pure reference commands — none location-gated, none needing a
  // follow-up choice, so a plain button that just runs them is enough;
  // no dedicated modal like combat/shop/jobs needed for any of these.
  options.push({ heading: "Reference", id: "reference" });
  options.push({ label: "Status", command: "status" });
  options.push({ label: "Quests", command: "quests" });
  options.push({ label: "Reputation", command: "reputation" });
  options.push({ label: "Skills", command: "skills" });
  options.push({ label: "Map", command: "map" });
  options.push({ label: "Save", command: "save" });
  options.push({ label: "Help", command: "help" });
  // Lore/Codex moved to its own top-level tab (main.js's renderLore) —
  // browsing by category (Locations/Factions/World & History/Enemies)
  // reads better as a tab than as a location-menu button, same as
  // Inventory/Equipment/Party get no Reference-section button either.

  return options;
}

// The Bruise-hunted mechanic: the Kabal's reach is strongest at its own
// territory, in Sanguivorum (its closest ally), and anywhere with an
// institutional ("guild") presence. Only ever fires for state.flags.wanted.
function checkKabalHunt(state, locId) {
  if (!state.flags.wanted || state.combat) return null;
  const loc = LOCATIONS[locId];
  let chance = 0.05;
  if (loc.nation === "kabal") chance = 0.35;
  else if (loc.nation === "sanguivorum") chance = 0.18;
  if (loc.services && loc.services.includes("guild")) chance += 0.07;

  if (Math.random() < chance) {
    const line = KABAL_HUNT_LINES[Math.floor(Math.random() * KABAL_HUNT_LINES.length)];
    return [line, ...startCombat(state, "kabal_enforcer")];
  }
  return null;
}

function executeTravel(state, path, totalDays) {
  const lines = [];
  const destId = path[path.length - 1];
  const dest = LOCATIONS[destId];
  lines.push(`You set out for ${dest.name} — roughly ${totalDays} day${totalDays === 1 ? "" : "s"} of travel.`);

  // Hadrian's alternate recruitment path (engine/arena.js's
  // checkHadrianAmbush): a genuinely "guaranteed ambush encounter" on
  // first reaching Thalvora, per the source record — so it preempts the
  // ordinary per-leg random-encounter roll below entirely, rather than
  // competing with it for the same arrival. Mirrors checkHadrianAmbush's
  // own gate exactly (not hadrianFullyResolved, which also counts an
  // Ovum decline — that decline explicitly sends him toward Sahrimor, so
  // it must NOT block this path).
  const thalvoraAmbushGuaranteed =
    destId === "thalvora" &&
    !state.visited.has("thalvora") &&
    !state.party.some((p) => p.defId === "hadrian") &&
    !state.flags.hadrianDeadInAmbush &&
    !state.flags.hadrianThalvoraDeclined;
  if (thalvoraAmbushGuaranteed) {
    lines.push(...advanceTime(state, totalDays * 1440, "travel"));
    state.location = destId;
    state.subLocation = null;
    lines.push(`You arrive at ${dest.name}.`);
    lines.push(...checkHadrianAmbush(state, destId));
    state.visit(destId);
    return lines;
  }

  // Hadrian's Personal Quest finale (engine/hadrianquest.js): once the
  // quest is unlocked (relationship 50) and not yet completed, EVERY
  // arrival at the Black Sands is a guaranteed confrontation — not
  // gated to a first visit like the Thalvora ambush, since the player
  // may need to travel there more than once before actually going.
  const blackSandsConfrontationGuaranteed =
    destId === "black_sands" &&
    state.flags.hadrianQuestUnlocked &&
    !state.flags.hadrianQuestCompleted &&
    state.party.some((p) => p.defId === "hadrian" && p.alive);
  if (blackSandsConfrontationGuaranteed) {
    lines.push(...advanceTime(state, totalDays * 1440, "travel"));
    state.location = destId;
    state.subLocation = null;
    state.visit(destId);
    lines.push(...checkBlackSandsConfrontation(state, destId));
    return lines;
  }

  // roll encounters per leg
  for (let i = 1; i < path.length; i++) {
    const legLoc = LOCATIONS[path[i]];
    const legDanger = legLoc.danger || 1;
    const repMod = reputationFor(state, legLoc.nation) === "hostile" ? 0.05 : 0;
    let chance = Math.max(0, Math.min(0.5, legDanger * 0.07 + repMod - (state.stealthMod || 0) * 0.3));
    // data/sets.js's own trailwiseMultiplier, not a re-derived inline
    // version — that inline copy only ever checked trailwise+Sahrimor 4pc
    // and silently missed Sandstrider 4pc's base grant and Scout Corps/
    // Courier 4pc/6pc's deeper discounts, all of which the shared helper
    // already accounts for.
    chance *= trailwiseMultiplier(state);
    if (Math.random() < chance) {
      let combatant = null;
      let combatantLevel = null;
      if (Math.random() < ENEMY_MAGE_CHANCE) {
        combatant = generateEnemyMage(legLoc.nation, legDanger, state.level);
      } else {
        const tags = TERRAIN_TAGS[legLoc.terrain] || ["continental"];
        const isHostileHere = state.flags.wanted || reputationFor(state, legLoc.nation) === "hostile";
        const pool = creaturesForTags(tags, legLoc.nation)
          .filter((id) => BESTIARY[id].spawnRarity !== "unique" || !state.flags["defeated_" + id])
          .filter((id) => !BESTIARY[id].requiresHostility || isHostileHere);
        if (pool.length) {
          combatantLevel = rollEncounterLevel(state.level);
          const eligiblePool = creaturesEligibleAtLevel(pool, combatantLevel);
          combatant = weightedPickCreatureId(eligiblePool);
        }
      }
      if (combatant) {
        lines.push(...advanceTime(state, totalDays * 1440, "travel"));
        state.location = path[i];
        state.subLocation = null; // arriving anywhere always lands at that place's main square/gate
        state.visit(path[i]);
        lines.push(`Along the way, near ${legLoc.name}:`);
        lines.push(...startCombat(state, combatant, combatantLevel));
        return lines;
      }
    }
  }

  lines.push(...advanceTime(state, totalDays * 1440, "travel"));
  state.location = destId;
  state.subLocation = null; // arriving anywhere always lands at that place's main square/gate
  state.visit(destId);

  const jobLines = checkJobProgressOnArrive(state, destId);

  const hunt = checkKabalHunt(state, destId);
  if (hunt) {
    lines.push(`You arrive at ${dest.name}.`);
    lines.push(...jobLines);
    lines.push(...hunt);
    return lines;
  }

  lines.push(...cmdLook(state));
  lines.push(...jobLines);
  return lines;
}

function cmdMap(state) {
  const loc = state.currentLocation();
  const lines = [`You are at ${loc.name}, ${getNation(loc.nation).name}.`];
  lines.push("Known connections from here:");
  for (const c of loc.connections) {
    const t = LOCATIONS[c.to];
    lines.push(`  -> ${t.name} (${getNation(t.nation).name}) — ~${c.days} day(s) by ${c.mode}${c.desc ? ", " + c.desc : ""}`);
  }
  lines.push(`Visited so far: ${state.visited.size} location(s).`);
  return lines;
}

// A slimmer version of cmdLook's "other places nearby" line, with none of
// the full description — just what's reachable from right here, whether
// that's a city's own sublocations or another city entirely.
// Unlike cmdLook's brief, district-scoped "other places nearby" line,
// 'places' is always the full directory of the current city — grouped by
// district so a city with dozens of sublocations still reads cleanly —
// regardless of which specific spot you're standing in.
function cmdPlaces(state) {
  const loc = state.currentLocation();
  const place = state.currentSublocation();
  const lines = [];
  if (loc.sublocations) {
    lines.push(`Around ${loc.name}:`);
    groupPlacesByDistrict(Object.values(loc.sublocations)).forEach((g) => lines.push(`  ${g}.`));
  }
  const exits = loc.connections.map((c) => LOCATIONS[c.to].name).join(", ");
  lines.push(`Farther afield: ${exits}.`);
  if (place) {
    lines.push("(go back to return to the square)");
  }
  return lines;
}

// Groups a city's sublocations by their `district` tag for readable
// listings at scale — a flat "places: A, B, C, ... (70 names)" line stops
// being readable once a city has more than a handful of places. Entries
// with no district (a quarter's own hub can share its children's district
// string; a rare standalone landmark might have none at all) land in an
// "Other" bucket rather than being silently dropped.
function groupPlacesByDistrict(places) {
  const groups = new Map();
  for (const p of places) {
    const key = p.district || "Other";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p.name);
  }
  return Array.from(groups.entries()).map(([district, names]) => `${district}: ${names.join(", ")}`);
}

function cmdInventory(state) {
  if (state.inventory.length === 0) return ["You're carrying nothing.", `Gold: ${state.gold}`];
  return ["You are carrying:", ...state.inventory.map((i) => `  - ${i}`), `Gold: ${state.gold}`];
}

// Final — nothing puts a dropped item anywhere it could ever be picked
// back up (there's no "take" any more; see below for why). Matches the
// Inventory tab's own Drop confirmation, which already warns exactly
// that.
function cmdDrop(arg, state) {
  if (!arg) return ["Drop what?"];
  const idx = state.inventory.findIndex((i) => i.toLowerCase().includes(arg));
  if (idx < 0) return [`You aren't carrying "${arg}".`];
  const item = state.inventory.splice(idx, 1)[0];
  return [`You drop ${item}. It's gone for good.`];
}

function cmdEquipment(state) {
  const lines = ["You have equipped:"];
  for (const slot of EQUIP_SLOTS) {
    const label = EQUIP_SLOT_LABELS[slot];
    if (slot === "trinkets") {
      const items = state.equipment.trinkets;
      lines.push(`  ${label}: ${items.length ? items.map(formatItemLine).join("; ") : "(empty)"}`);
    } else {
      const item = state.equipment[slot];
      lines.push(`  ${label}: ${item ? formatItemLine(item) : "(empty)"}`);
    }
  }
  const setLines = describeSetProgress(state);
  if (setLines.length) {
    lines.push("Set bonuses:");
    for (const l of setLines) lines.push(`  ${l}`);
  }
  return lines;
}

// Dev/test-only: prints the Main Quest Routing Tree's current flags, the
// live Majoris count, and (if the one-time gate were evaluated right now)
// which terminal it would reach — without actually locking that terminal
// in unless the player asks it to (see the confirm step below). No real
// world-clock trigger exists yet to call evaluateMainQuestGate on its
// own; this is the only way to exercise it before that's built.
function cmdKabalRoute(arg, state) {
  const r = state.kabalRoute;
  const lines = ["== Main Quest Routing (dev) =="];
  if (r.terminalReached) {
    lines.push(`Terminal already locked in: ${r.terminalReached}`);
    lines.push(KABAL_ROUTE_TERMINAL_INFO[r.terminalReached]);
    return lines;
  }
  const confirming = (arg || "").trim().toLowerCase() === "confirm";
  if (!confirming) {
    lines.push(`engagementCount: ${r.engagementCount} (needs ${KABAL_STORY_QUEST_THRESHOLD} to count as engaged)`);
    lines.push(
      `supportedKabal=${r.supportedKabal} attemptedConspirator=${r.attemptedConspirator} isMageOrBruise=${!!(state.flags.isMage || state.flags.isBruise)}`
    );
    lines.push(`turnedCabalAgainstPrimus=${r.turnedCabalAgainstPrimus} killedPrimusInAmbush=${r.killedPrimusInAmbush} civilWarWon=${r.civilWarWon}`);
    lines.push(`rallyShardsCollected=${r.rallyShardsCollected} rallyShardsTurnedIn=${r.rallyShardsTurnedIn}`);
    lines.push(`activelyOpposedCabal=${r.activelyOpposedCabal} huntedCabalMembers=${r.huntedCabalMembers}`);
    lines.push(`collectedAnyShards=${r.collectedAnyShards} shardsHandedOver=${r.shardsHandedOver} foughtBack=${r.foughtBack}`);
  }
  lines.push(`majorisEquippedCount: ${majorisEquippedCount(state)} (6 triggers the Global Override at any time)`);
  const preview = evaluateMainQuestGate(state);
  // evaluateMainQuestGate locks in a real terminal as a side effect (this
  // IS the one-time gate) — undo that unless the player actually asked to
  // confirm, or the result was GAUNTLET_PENDING, which is never persisted.
  if (!confirming && r.terminalReached) r.terminalReached = null;
  lines.push(confirming ? `Locked in: ${preview}` : `If evaluated right now, this reaches: ${preview}`);
  lines.push(KABAL_ROUTE_TERMINAL_INFO[preview]);
  if (!confirming) lines.push(`('kabalroute confirm' to actually lock this in.)`);
  return lines;
}

// Which slot an item goes in comes from data/items.js's registry when the
// item is a known piece of gear, falling back to data/equipment.js's
// keyword-based inferEquipSlot for anything unlisted (loot the registry
// hasn't caught up with yet) — items are plain strings with no explicit
// type field of their own. Equipping into an already-occupied single-item
// slot auto-unequips the old item back to inventory first; Trinkets (the
// only 2-item slot) is instead a hard block when full, since which of the
// two to bump would be ambiguous. recomputeStats() is called after any
// change since gear bonuses are folded into it directly.
function cmdEquip(arg, state) {
  if (!arg) return ["Equip what?"];
  // Twin Fury (24 Dec): "a one-handed main-hand weapon can go in the
  // offhand" -- before this, no syntax existed to even ASK for that
  // (inferEquipSlot's own mainhand keywords -- sword/blade/axe/... --
  // always resolve a weapon to "mainhand", never "offhand"; a shield's
  // own keywords are the only thing that has ever resolved to
  // "offhand"). A new trailing " offhand" tail, stripped here before
  // the inventory lookup so it never breaks item-name matching.
  const wantsOffhand = / offhand$/.test(arg);
  if (wantsOffhand) arg = arg.replace(/ offhand$/, "").trim();
  const idx = state.inventory.findIndex((i) => i.toLowerCase().includes(arg));
  if (idx < 0) return [`You aren't carrying "${arg}".`];
  const item = state.inventory[idx];
  const itemDef = getItemDef(item);
  let slot = itemDef ? itemDef.slot : inferEquipSlot(item);
  // Twin Fury's own passive half, gated on the learned node. Only a
  // weapon that would NORMALLY resolve to "mainhand" is eligible (a
  // shield/quiver/buckler already goes in the offhand on its own, and
  // a two-handed weapon is refused below exactly as it always was).
  // What this does NOT yet model (flagged, not guessed): "the offhand
  // weapon contributes its stats and damage type" and "never counts
  // twice toward a set" -- both depend on weaponCategory/damage-type-
  // by-slot data the Codex hasn't loaded onto any item yet (the same
  // gap isTwoHandedWeapon's own header below already calls dormant),
  // so there's nothing live to read either from today.
  if (wantsOffhand && slot === "mainhand" && (state.learnedNodes.twin_fury || 0) >= 1 && !isTwoHandedWeapon(itemDef)) {
    slot = "offhand";
  }
  if (!slot) return [`${item} isn't something you can equip.`];
  if (slot === "consumable") return [`${item} isn't gear — try 'use ${item}' instead.`];
  if (!EQUIP_SLOTS.includes(slot)) return [`${item} isn't gear — it's not something you wear or wield.`];

  if (slot === "trinkets") {
    // Dual Focus (Artifact): raises the trinket cap from 2 to 3. Checked
    // against the item ALREADY being equipped (any currently-worn Dual
    // Focus trinket counts toward its own cap increase), not the one about
    // to be equipped.
    const trinketCap = hasEffect(state, "dual_focus") ? EQUIP_SLOT_CAPACITY.trinkets + 1 : EQUIP_SLOT_CAPACITY.trinkets;
    if (state.equipment.trinkets.length >= trinketCap) {
      return [trinketCap > EQUIP_SLOT_CAPACITY.trinkets ? "All three trinket slots are already full. Unequip one first." : "Both trinket slots are already full. Unequip one first."];
    }
    const wasPending = state.flags.pendingConduitAscendantChoice;
    state.inventory.splice(idx, 1);
    state.equipment.trinkets.push(item);
    state.recomputeStats(true);
    const lines = [`You equip ${formatItemLine(item)}. (${EQUIP_SLOT_LABELS.trinkets})`];
    if (!wasPending && state.flags.pendingConduitAscendantChoice) lines.push(...conduitAscendantOfferLines(state));
    lines.push(...checkMajorisOverride(state));
    return lines;
  }

  // Phase 4 spec v0.4 §5 (Player Abilities, 15 Dec): a two-handed-
  // category weapon (two_handed/polearm/bow/crossbow) in the mainhand
  // blocks the offhand slot outright -- refused here, before anything
  // is touched, same shape every other early-return guard in this
  // function already uses. Checked against whatever is ALREADY in the
  // mainhand, which doesn't change just because this equip is about the
  // offhand. A no-op today: isTwoHandedWeapon is false for every item
  // until the Codex's reviewed weaponCategory data is actually loaded.
  if (slot === "offhand" && isTwoHandedWeapon(getItemDef(state.equipment.mainhand))) {
    return [`You can't equip ${item} one-handed — both hands are full with ${state.equipment.mainhand}.`];
  }

  const lines = [];
  const current = state.equipment[slot];
  if (current) {
    state.equipment[slot] = null;
    state.inventory.push(current);
    lines.push(`You unequip ${current} to make room.`);
  }
  // The other direction: equipping a two-handed-category weapon into
  // the mainhand clears whatever's in the offhand, back to inventory,
  // with its own line -- same "returned to inventory, told about it"
  // shape as the ordinary same-slot swap just above.
  if (slot === "mainhand" && isTwoHandedWeapon(itemDef) && state.equipment.offhand) {
    const freedOffhand = state.equipment.offhand;
    state.equipment.offhand = null;
    state.inventory.push(freedOffhand);
    lines.push(`${item} needs both hands — you stow ${freedOffhand}.`);
  }
  const wasPending = state.flags.pendingConduitAscendantChoice;
  state.inventory.splice(idx, 1);
  state.equipment[slot] = item;
  state.recomputeStats(true);
  lines.push(`You equip ${formatItemLine(item)}. (${EQUIP_SLOT_LABELS[slot]})`);
  if (!wasPending && state.flags.pendingConduitAscendantChoice) lines.push(...conduitAscendantOfferLines(state));
  lines.push(...checkMajorisOverride(state));
  return lines;
}

// Conduit Ascendant (Artifact): the announcement shown the instant the
// effect first becomes usable (recomputeStats sets the pending flag),
// mirroring the level-15 second-element announcement in state.js.
function conduitAscendantOfferLines(state) {
  return [
    `Conduit Ascendant stirs — you may reach beyond ${elementDisplayName(state.primaryElement)} and ${ELEMENTS[state.secondaryElement].name} to a third discipline ` +
      `(type 'choose <element>': ${elementList().join(", ")}).`,
  ];
}

function cmdUnequip(arg, state) {
  if (!arg) return ["Unequip what?"];
  for (const slot of EQUIP_SLOTS) {
    if (slot === "trinkets") {
      const idx = state.equipment.trinkets.findIndex((i) => i.toLowerCase().includes(arg));
      if (idx >= 0) {
        const item = state.equipment.trinkets.splice(idx, 1)[0];
        state.inventory.push(item);
        state.recomputeStats(true);
        return [`You unequip ${item}.`, ...checkMajorisOverride(state)];
      }
      continue;
    }
    const current = state.equipment[slot];
    if (current && current.toLowerCase().includes(arg)) {
      state.equipment[slot] = null;
      state.inventory.push(current);
      state.recomputeStats(true);
      return [`You unequip ${current}.`, ...checkMajorisOverride(state)];
    }
  }
  return [`You don't have "${arg}" equipped.`];
}

const ALLY_STANCES = ["aggressive", "defensive", "support"];

function findAlly(state, needle) {
  const n = (needle || "").toLowerCase().trim();
  if (!n) return null;
  return state.party.find((a) => a.alive && a.name.toLowerCase().includes(n)) || null;
}

function cmdParty(state) {
  if (!state.party.length) {
    return ["You travel alone for now. (Allies are earned through reputation, quests, and rare finds — none have joined you yet.)"];
  }
  const lines = ["== Party =="];
  for (const ally of state.party) {
    // Phase 4 4a §1/§4: Fading takes priority over "down" in the status
    // word (a fading ally is neither standing nor dead), and injuries are
    // shown the same way state.js's own cmdStatus shows the player's.
    const status = ally.fading ? `fading (Resolve ${ally.resolve})` : ally.alive ? `${ally.health}/${ally.maxHealth} HP` : "down";
    lines.push(`${ally.name} — Level ${ally.level} — ${status} — Stance: ${ally.stance}`);
    lines.push(`  Attack: ${ally.atk}   Defense: ${ally.def}   Accuracy: ${ally.accuracy}   Agility: ${ally.agility}   Speed: ${ally.speed}`);
    const gearBits = EQUIP_SLOTS.filter((s) => (s === "trinkets" ? ally.equipment.trinkets.length : ally.equipment[s])).map((s) =>
      s === "trinkets" ? ally.equipment.trinkets.map(formatItemLine).join(", ") : formatItemLine(ally.equipment[s])
    );
    lines.push(`  Gear: ${gearBits.length ? gearBits.join("; ") : "(none)"}`);
    if (ally.injuries && ally.injuries.length) {
      lines.push(`  Injuries: ${ally.injuries.map((inj) => `${injurySlotName(inj.id)}${inj.severity === "severe" ? " [severe]" : " [minor]"}`).join(", ")}`);
    }
  }
  lines.push(`(stance <name> ${ALLY_STANCES.join("|")} — give <item> to <name> — reclaim <item> from <name> — formation to set the lineup)`);
  return lines;
}

// Formation spec v0.1 step 1 (engine/formation.js): "formation" alone
// shows the current lineup (the live in-combat grid for both sides
// once a fight is on, otherwise the out-of-combat preview of where the
// next fight would place everyone); "formation <name> <position>" sets
// a persisted preference ("f1".."b3"); "formation auto" clears it back
// to fully automatic. Setting only works outside combat — the spec's
// own "the player sets a formation outside combat, and it persists."
function cmdFormation(arg, state) {
  if (state.combat) {
    if (arg) return ["Formation can only be changed outside combat — try again once this fight is over."];
    return combatFormationLines(state);
  }
  if (!arg) {
    const positions = defaultPlayerSideFormation(state);
    const nameByKey = { player: "You" };
    (state.party || []).filter((a) => a.alive).forEach((a) => { nameByKey[a.defId] = a.name; });
    const labelByPosition = {};
    Object.entries(positions).forEach(([key, pos]) => { labelByPosition[pos] = nameByKey[key] || key; });
    return [
      "== Formation ==",
      ...formationGridLines(labelByPosition),
      `(formation <name> ${FORMATION_POSITIONS.join("|").toLowerCase()} to set — formation auto to clear)`,
    ];
  }
  const words = arg.trim().split(/\s+/);
  if (words.length === 1 && ["auto", "reset", "clear", "default"].includes(words[0].toLowerCase())) {
    state.formation = {};
    return ["Formation reset to automatic placement."];
  }
  if (words.length < 2) return [`Set whose position to what? (try: formation <name> ${FORMATION_POSITIONS.join("|").toLowerCase()})`];
  const posWord = words[words.length - 1].toUpperCase();
  if (!FORMATION_POSITIONS.includes(posWord)) {
    return [`"${words[words.length - 1]}" isn't a position. Choose one of: ${FORMATION_POSITIONS.join(", ").toLowerCase()}.`];
  }
  const nameNeedle = words.slice(0, -1).join(" ").trim();
  let key, label;
  if (["player", "me", "you", "myself"].includes(nameNeedle.toLowerCase())) {
    key = "player";
    label = "You";
  } else {
    const ally = findAlly(state, nameNeedle);
    if (!ally) return [`No one in your party matches "${nameNeedle}", and that's not you either.`];
    key = ally.defId;
    label = ally.name;
  }
  state.formation[key] = posWord;
  return [`${label} takes position ${posWord}, starting next fight.`];
}

// Aggressive focuses attack, defensive weakens the enemy, support mends
// whoever's hurting most (see combat.js's resolveOneAllyAction) — set per
// ally, not party-wide, since a mixed party is the whole point.
function cmdStance(arg, state) {
  if (!state.party.length) return ["You have no allies to command."];
  if (!arg) return [`Set whose stance to what? (${ALLY_STANCES.join("/")}) — try: stance <ally name> <stance>`];
  const words = arg.split(/\s+/);
  const stance = words[words.length - 1];
  if (!ALLY_STANCES.includes(stance)) return [`"${stance}" isn't a stance. Choose one of: ${ALLY_STANCES.join(", ")}.`];
  const nameNeedle = words.slice(0, -1).join(" ").trim();
  const ally = nameNeedle ? findAlly(state, nameNeedle) : state.party.length === 1 ? state.party[0] : null;
  if (!ally) return [nameNeedle ? `No one in your party matches "${nameNeedle}".` : "Whose stance? Name one of your allies."];
  ally.stance = stance;
  return [`${ally.name} shifts to a ${stance} stance.`];
}

// Not the real recruitment path — allies aren't a menu you pick from.
// Each has their own threshold to earn (reputation, a quest, an item —
// see maybeTalkToKessa below for the first one), discovered by playing,
// not by typing this command.
function cmdRecruit(arg, state) {
  const hadrianLines = acceptHadrianOffer(state);
  if (hadrianLines) return hadrianLines;
  return ["You can't just decide to recruit someone. Word gets around about people worth traveling with — you'll have to find them, and give them a reason to trust you."];
}

// Shared-inventory equip flow for allies — same slot inference/auto-swap
// rules as cmdEquip, just moving the item from state.inventory into the
// named ally's own equipment instead of the player's.
function cmdGive(arg, state) {
  if (!arg) return ["Give what to whom? (try: give <item> to <ally name>)"];
  if (!state.party.length) return ["You have no allies to give anything to."];
  const parts = arg.split(/\s+to\s+/);
  if (parts.length < 2) return ["Give what to whom? (try: give <item> to <ally name>)"];
  const itemNeedle = parts[0].trim();
  const allyNeedle = parts.slice(1).join(" to ").trim();
  const ally = findAlly(state, allyNeedle);
  if (!ally) return [`No one in your party matches "${allyNeedle}".`];
  const idx = state.inventory.findIndex((i) => i.toLowerCase().includes(itemNeedle));
  if (idx < 0) return [`You aren't carrying "${itemNeedle}".`];
  const item = state.inventory[idx];
  const itemDef = getItemDef(item);
  const slot = itemDef ? itemDef.slot : inferEquipSlot(item);
  if (!slot) return [`${item} isn't something ${ally.name} can use.`];
  if (slot === "consumable") return [`${item} isn't gear — it stays in the shared pack for anyone to 'use'.`];
  if (!EQUIP_SLOTS.includes(slot)) return [`${item} isn't gear — it's not something ${ally.name} can wear or wield.`];

  // Phase 4 spec v0.4 §5: same two-handed rule as cmdEquip, for an
  // ally's own equipment instead of the player's -- "it works the same
  // for allies."
  if (slot === "offhand" && isTwoHandedWeapon(getItemDef(ally.equipment.mainhand))) {
    return [`${ally.name} can't wield ${item} one-handed — both hands are full with ${ally.equipment.mainhand}.`];
  }

  const lines = [];
  if (slot === "trinkets") {
    if (ally.equipment.trinkets.length >= EQUIP_SLOT_CAPACITY.trinkets) {
      return [`${ally.name}'s trinket slots are both full. Reclaim one first.`];
    }
    state.inventory.splice(idx, 1);
    ally.equipment.trinkets.push(item);
    lines.push(`You hand ${formatItemLine(item)} to ${ally.name}. (${EQUIP_SLOT_LABELS.trinkets})`);
  } else {
    const current = ally.equipment[slot];
    if (current) {
      ally.equipment[slot] = null;
      state.inventory.push(current);
      lines.push(`${ally.name} hands back ${current} to make room.`);
    }
    if (slot === "mainhand" && isTwoHandedWeapon(itemDef) && ally.equipment.offhand) {
      const freedOffhand = ally.equipment.offhand;
      ally.equipment.offhand = null;
      state.inventory.push(freedOffhand);
      lines.push(`${item} needs both hands — ${ally.name} stows ${freedOffhand}.`);
    }
    state.inventory.splice(idx, 1);
    ally.equipment[slot] = item;
    lines.push(`You hand ${formatItemLine(item)} to ${ally.name}. (${EQUIP_SLOT_LABELS[slot]})`);
  }
  recomputeAllyStats(ally, ally.level);
  return lines;
}

// Breaks one unit of a piece of gear down into its components (data/
// items.js's dismantleComponents — a per-item list the item registry will
// eventually carry, falling back to a generic placeholder for anything
// that doesn't have one yet). Irreversible, same as Drop, and restricted
// to the same equipable-gear slots Equip/Give already require.
function cmdDismantle(arg, state) {
  if (!arg) return ["Dismantle what?"];
  const idx = state.inventory.findIndex((i) => i.toLowerCase().includes(arg));
  if (idx < 0) return [`You aren't carrying "${arg}".`];
  const item = state.inventory[idx];
  const itemDef = getItemDef(item);
  const slot = itemDef ? itemDef.slot : inferEquipSlot(item);
  if (!slot) return [`${item} isn't something you can dismantle.`];
  if (slot === "consumable") return [`${item} isn't gear — there's nothing to salvage from it.`];
  if (!EQUIP_SLOTS.includes(slot)) return [`${item} isn't gear — it's not something you can take apart.`];

  const components = dismantleComponents(item);
  state.inventory.splice(idx, 1);
  components.forEach((c) => state.inventory.push(c));
  return [`You dismantle ${formatItemLine(item)}, salvaging: ${components.join(", ")}.`];
}

// Recipes (Apothecary-only, data/recipes.js) checked first, then
// Schematics (any Class, data/schematics.js) — findRecipe/findSchematic
// (engine/crafting.js) only return an entry whose unlock condition is
// already met, so a match here always means "craftable right now,"
// modulo materials and (for recipes) Class.
function cmdCraft(arg, state) {
  if (!arg) return ["Craft what?"];

  const recipe = findRecipe(arg, state);
  if (recipe) {
    if (state.class !== "apothecary") return ["Only an Apothecary knows how to brew something like this."];
    return craftFromEntry(state, recipe, "brew");
  }

  const schematic = findSchematic(arg, state);
  if (schematic) return craftFromEntry(state, schematic, "craft");

  return [`You don't know how to craft "${arg}".`];
}

// Consumes a carried recipe/schematic document, adding the key it teaches
// (ITEM_DEFS' teachesRecipe/teachesSchematic — see data/items.js) to
// state.knownRecipes/knownSchematics. Anyone can learn a schematic
// (SCHEMATICS has no Class gate); a recipe document works the same way
// regardless of Class too — the Apothecary restriction only gates
// actually brewing it (cmdCraft above), same asymmetry the spec draws
// between craft's own two branches.
function cmdLearn(arg, state) {
  if (!arg) return ["Learn what?"];
  const found = findLearnableDocument(arg, state.inventory);
  if (!found) return [`You aren't carrying anything you could learn from called "${arg}".`];
  const { index, item, def } = found;
  state.inventory.splice(index, 1);
  if (def.teachesRecipe) {
    state.knownRecipes.add(def.teachesRecipe);
    return [`You study ${item} closely. New recipe learned.`];
  }
  state.knownSchematics.add(def.teachesSchematic);
  return [`You study ${item} closely. New schematic learned.`];
}

// Knowledge removal item 6b, Category A: spends a skill point to raise
// one profession's rank by 1. "No level minimums" -- the only gate is
// having a point to spend, same as any other rank, EXCEPT the final
// rank (PROFESSION_MAX_RANK), which also needs its own quest done
// (professionRank5Quests) -- no such quest exists yet, so every
// profession's rank 5 is unreachable today; that's the system waiting
// on content, not a bug. "profession" alone shows the current points
// and every profession's rank.
function cmdProfession(arg, state) {
  const ids = Object.keys(PROFESSIONS);
  if (!arg) {
    const lines = ["== Professions ==", `Skill points: ${state.skillPoints}`];
    ids.forEach((id) => {
      const p = PROFESSIONS[id];
      lines.push(`${p.name} (${p.sklId}): rank ${state.professionRanks[id] || 0}/${PROFESSION_MAX_RANK}`);
    });
    lines.push("(profession <name> to spend a point raising its rank)");
    return lines;
  }
  const needle = arg.trim().toLowerCase();
  const id = ids.find((n) => n.toLowerCase() === needle || PROFESSIONS[n].name.toLowerCase().includes(needle));
  if (!id) return [`No profession matches "${arg}". Choose one of: ${ids.map((n) => PROFESSIONS[n].name).join(", ")}.`];
  const rank = state.professionRanks[id] || 0;
  const p = PROFESSIONS[id];
  if (rank >= PROFESSION_MAX_RANK) return [`${p.name} is already at its maximum rank.`];
  if (rank === PROFESSION_MAX_RANK - 1 && !state.professionRank5Quests[id]) {
    return [`${p.name}'s final rank isn't available yet — it opens through a quest no one's found.`];
  }
  if (state.skillPoints < 1) return ["You don't have a skill point to spend."];
  state.skillPoints -= 1;
  state.professionRanks[id] = rank + 1;
  return [`${p.name} advances to rank ${rank + 1}. (Skill points remaining: ${state.skillPoints})`];
}

// Ability Tree Framework (Tree Rules handoff, 23 Dec), steps 2-3.
// `trees` lists every tree available to the player's class: a visible
// tree always; a discovered secret tree with its real data; an
// undiscovered secret tree as a nameless "???" row (the empty slot in
// the class's own tree ring -- no placeholder name or marker); an
// advanced tree only once unlocked (nothing shown before that -- see
// visibleTreeRows, engine/abilitytrees.js). `train <ability>` spends
// an ability point raising that node's rank (learnNode). Named
// `train`, not the handoff's own literal `learn` -- "learn" already
// means studying a carried recipe/schematic document (cmdLearn
// above), a different system entirely.
function cmdTrees(arg, state) {
  const rows = visibleTreeRows(state, state.class);
  const lines = ["== Ability Trees ==", `Ability points: ${state.abilityPoints}`];
  if (!rows.length) {
    lines.push("No ability trees are available for your class yet.");
    return lines;
  }
  for (const row of rows) {
    if (row.hidden) { lines.push("??? (an undiscovered tree)"); continue; }
    const tree = row.tree;
    const spent = pointsSpentInTree(state, state.class, tree.id);
    const tiersOpen = treeTiersOpen(state, state.class, tree.id);
    lines.push(`${tree.name}: ${spent} point(s) spent -- tiers open: ${tiersOpen.join(", ")}`);
  }
  lines.push("(train <ability> to spend a point)");
  return lines;
}

function cmdTrain(arg, state) {
  if (!arg) return ["Train what?"];
  const needle = arg.trim().toLowerCase();
  const rows = visibleTreeRows(state, state.class).filter((r) => !r.hidden);
  for (const row of rows) {
    const tree = row.tree;
    const node = tree.nodes.find((n) => n.id.toLowerCase() === needle || n.name.toLowerCase() === needle || n.name.toLowerCase().includes(needle));
    if (!node) continue;
    const result = learnNode(state, state.class, tree.id, node.id);
    if (!result.ok) return [result.reason];
    // Bug fix (2 Jan 2027), Bug 75: learnNode never called recomputeStats
    // itself, so a flatStatBonusByRank node's bonus (Kabal Training's
    // own Magic bonus, state.js's treeFlatStatBonus) only showed up
    // whenever something UNRELATED happened to trigger the next
    // recompute (a kill, a level-up, a gear change) -- same gap on the
    // respec side below, where the stale (too-high) value then lingered
    // post-respec until one of those same unrelated triggers fired.
    state.recomputeStats(true);
    const lines = [`${node.name} advances to rank ${result.rank}/${node.maxRank}. (Ability points remaining: ${state.abilityPoints})`];
    // Twin Attunement (23 Dec): learnNode just set the flag -- surface
    // the one-time choice prompt right here, the same way cmdTrain is
    // the single real call site for learnNode.
    if (state.flags.pendingTwinAttunementChoice) {
      lines.push(`Twin Attunement opens a second discipline -- choose one (type 'choose <element>'), beyond your ${elementDisplayName(state.primaryElement)}: ${elementList().join(", ")}.`);
    }
    return lines;
  }
  return [`No ability matches "${arg}".`];
}

// Dev/test-only (DEV_MODE-gated, same as kabalroute above) -- stands
// in for content's own real discovery events/story-flag triggers
// until Narrative builds those. discoverTree/setAdvancedStoryFlag
// (engine/abilitytrees.js) do the actual, permanent state write.
function cmdDiscoverTree(arg, state) {
  if (!arg) return ["(dev) Discover which tree id?"];
  const id = arg.trim();
  discoverTree(state, id);
  return [`(dev) discoveredTrees["${id}"] = true.`];
}
function cmdUnlockAdvancedFlag(arg, state) {
  if (!arg) return ["(dev) Unlock which story flag?"];
  const id = arg.trim();
  setAdvancedStoryFlag(state, id);
  return [`(dev) unlockedAdvanced["${id}"] = true.`];
}

// Ability Tree Framework (Tree Rules handoff, 23 Dec), step 4: respec.
// Costs "a respec token" (a placeholder item -- source "placeholder",
// data/items.js -- until the Items chat names the real item/price)
// plus 100 x level gold, refused in combat. respecAbilityTrees
// (engine/abilitytrees.js) does the actual full reset once payment is
// taken; discoveries are never touched here.
function cmdRespec(state) {
  if (state.combat) return ["You can't respec your ability trees in combat."];
  if (Object.keys(state.learnedNodes).length === 0) return ["You haven't spent any ability points yet."];
  const idx = state.inventory.indexOf("a respec token");
  if (idx < 0) return ["You need a respec token to do this."];
  const cost = 100 * state.level;
  if (state.gold < cost) return [`Respeccing also costs ${cost} gold (you have ${state.gold}).`];
  state.inventory.splice(idx, 1);
  state.gold -= cost;
  const refund = respecAbilityTrees(state);
  // Bug fix (2 Jan 2027), Bug 75: same missing recompute as cmdTrain
  // above -- without it, a flatStatBonusByRank bonus (Kabal Training's
  // own Magic bonus) that was active before this respec lingers at its
  // stale, too-high value until some unrelated kill/level/gear-change
  // happens to trigger the next recomputeStats.
  state.recomputeStats(true);
  return [`You respec your ability trees. ${refund} point(s) refunded (${state.abilityPoints} ability points available). Your discoveries remain.`];
}

// Ability Tree Framework step 5: the combat ability menu. "Combat
// menu: 4 abilities per page, with Next; cooldowns shown" -- only
// meaningful mid-fight (no real class tree exists yet to need this
// outside one), so both commands refuse outside combat rather than
// silently showing an empty page.
function renderAbilityMenuPage(state, page) {
  const { entries, page: shown, pageCount, total } = abilityMenuPage(state, state.class, page);
  state.combat.abilityMenuPage = shown;
  if (total === 0) return ["You have no combat-usable abilities learned yet."];
  const lines = [`== Abilities == (page ${shown + 1}/${pageCount})`];
  for (const node of entries) {
    const turnsLeft = state.combat.cooldowns[node.id] || 0;
    lines.push(`- ${node.name} (${turnsLeft > 0 ? `recovering -- ${turnsLeft} more turn(s)` : "ready"})`);
  }
  if (pageCount > 1) lines.push("(next for more)");
  return lines;
}
function cmdAbilities(state) {
  if (!state.combat) return ["Check your abilities during a fight -- try `trees` outside combat."];
  return renderAbilityMenuPage(state, 0);
}
function cmdNextAbilityPage(state) {
  if (!state.combat) return ["That's for paging through abilities mid-fight."];
  return renderAbilityMenuPage(state, state.combat.abilityMenuPage + 1);
}

// Terrain-keyed raw materials (data/gathering.js's GATHERABLE_BY_TERRAIN),
// keyed off the CURRENT LOCATION's own terrain regardless of sublocation —
// gathering swamp nightroot happens in the swamp around a place, not
// inside whichever building the player's standing in, same reasoning
// cmdExplore's own encounter-tag lookup uses loc.terrain as its base case.
// A terrain absent from the table (or present with an empty list) just
// means nothing to find here yet — real terrain coverage is a separate,
// parallel authoring pass, same as recipes/schematics.
function cmdGather(state) {
  const loc = state.currentLocation();
  const options = GATHERABLE_BY_TERRAIN[loc.terrain];
  if (!options || !options.length) return [`There's nothing worth gathering around ${loc.name}.`];
  const material = options[Math.floor(Math.random() * options.length)];
  state.inventory.push(material);
  return [`You search the ${loc.terrain} nearby and come back with ${material}.`, ...advanceTime(state, 30, "gather")];
}

// Fuzzy-matches a Hunt/Track-eligible active bounty (targetCreature set —
// board-generated ones; hand-authored guild-contract bounties have none
// yet and aren't huntable) against its own title, same substring-match
// convention as findRecipe/findSchematic. Bounty titles now name the
// actual target ("Bounty: a Plainswolf near Zuevaron"), so this is
// unambiguous in practice even with more than one active bounty from the
// same board.
function findActiveHuntableBounty(state, needle) {
  const n = needle.toLowerCase();
  return state.activeJobs.find((j) => j.type === "bounty" && j.targetCreature && j.title.toLowerCase().includes(n)) || null;
}

// Starts (or resumes) a Hunt/Track sequence — the only way a Hunt/Track
// bounty can complete (see engine/jobs.js's checkJobProgressOnKill).
// Requires being at the exact spot the job rolled (targetLocation, and
// targetSubLocation if the city had a danger-flagged sub-location to
// pick — see data/jobs.js's pickHuntSite); state.subLocation is null at
// a city's own main square, matching a null targetSubLocation exactly.
function cmdHunt(arg, state) {
  if (!arg) return ["Hunt what? (try: hunt <bounty name>)"];
  const job = findActiveHuntableBounty(state, arg);
  if (!job) return ["You don't have an active bounty matching that."];
  if (job.attemptsUsed >= job.maxAttempts) return ["You've exhausted your leads on this one."];
  if (state.location !== job.targetLocation || state.subLocation !== job.targetSubLocation) {
    const place = job.targetSubLocation ? LOCATIONS[job.targetLocation].sublocations[job.targetSubLocation] : null;
    return [`You need to be at ${place ? place.name : LOCATIONS[job.targetLocation].name} to pick up this trail.`];
  }
  state.activeTrack = { jobId: job.id, stepIndex: 0 };
  return [job.trackSequence[0].prompt];
}

function cmdReclaim(arg, state) {
  if (!arg) return ["Reclaim what, and from whom? (try: reclaim <item> from <ally name>)"];
  if (!state.party.length) return ["You have no allies to reclaim gear from."];
  const parts = arg.split(/\s+from\s+/);
  const itemNeedle = parts[0].trim();
  const allyNeedle = (parts[1] || "").trim();
  const candidates = allyNeedle ? [findAlly(state, allyNeedle)].filter(Boolean) : state.party.filter((a) => a.alive);
  if (allyNeedle && !candidates.length) return [`No one in your party matches "${allyNeedle}".`];
  for (const ally of candidates) {
    for (const slot of EQUIP_SLOTS) {
      if (slot === "trinkets") {
        const idx = ally.equipment.trinkets.findIndex((i) => i.toLowerCase().includes(itemNeedle));
        if (idx >= 0) {
          const item = ally.equipment.trinkets.splice(idx, 1)[0];
          state.inventory.push(item);
          recomputeAllyStats(ally, ally.level);
          return [`You reclaim ${item} from ${ally.name}.`];
        }
        continue;
      }
      const current = ally.equipment[slot];
      if (current && current.toLowerCase().includes(itemNeedle)) {
        ally.equipment[slot] = null;
        state.inventory.push(current);
        recomputeAllyStats(ally, ally.level);
        return [`You reclaim ${current} from ${ally.name}.`];
      }
    }
  }
  return [`No one in your party has "${itemNeedle}" equipped.`];
}

// ---- Death, the Sanctuary, and revival ----
// An ally who falls in combat (combat.js's killAlly) leaves state.party
// with alive:false and pendingBodyChoice:true — a decision the player
// must resolve before that slot is truly closed. 'send <name> home'
// preserves them at the Sanctuary (state.fallenAllies) for an eventual —
// deliberately not easy — revival; 'leave <name>' lets them go for good.

function findDeadAllyPendingChoice(state, needle) {
  const n = (needle || "").toLowerCase().trim();
  return state.party.find((a) => !a.alive && a.pendingBodyChoice && (!n || a.name.toLowerCase().includes(n))) || null;
}

function cmdSendAllyHome(arg, state) {
  const words = (arg || "").split(/\s+/).filter(Boolean);
  if (words.length && words[words.length - 1] === "home") words.pop();
  const ally = findDeadAllyPendingChoice(state, words.join(" ").trim());
  if (!ally) return ["No one needs sending home right now."];
  ally.pendingBodyChoice = false;
  state.fallenAllies.push({ defId: ally.defId, name: ally.name, level: ally.level, diedDay: state.day, relationship: ally.relationship || 0 });
  resolveAllyDeath(state, ally.defId, "sanctuary");
  state.party = state.party.filter((a) => a !== ally);
  return [
    `You carry ${ally.name}'s body to the Sanctuary and lay them to rest among the others waiting for a second chance.`,
    `(Check on them anytime with 'sanctuary'. Revival needs the Rite of Second Breath, a shard of returning breath, or enough of the god of Death and Renewal's favor.)`,
  ];
}

function cmdLeaveAllyBody(ally, state) {
  ally.pendingBodyChoice = false;
  resolveAllyDeath(state, ally.defId, "left");
  state.party = state.party.filter((a) => a !== ally);
  return [`You leave ${ally.name} where they fell. Whatever comes next for them, it won't be your doing.`];
}

const DIVINE_FAVOR_REVIVAL_THRESHOLD = 100;
const RITE_OF_SECOND_BREATH_LEVEL_REQ = 12;

function cmdSanctuary(state) {
  const lines = [
    "== The Sanctuary ==",
    "Not a place on any map — wherever the Pantheon's god of Death and Renewal still has any attention left to spare.",
    "",
  ];
  if (!state.fallenAllies.length) {
    lines.push("No one waits here. (Not yet, and hopefully not soon.)");
  } else {
    lines.push("Waiting for a second chance:");
    for (const f of state.fallenAllies) lines.push(`  ${f.name} — fell on day ${f.diedDay}`);
  }
  lines.push("");
  lines.push(`Favor of the god of Death and Renewal: ${state.divineFavor}/${DIVINE_FAVOR_REVIVAL_THRESHOLD} (raise it with 'pray')`);
  lines.push(
    state.flags.riteOfSecondBreathComplete
      ? "The Rite of Second Breath: sworn. Always available."
      : `The Rite of Second Breath: not yet sworn (try 'rite' at level ${RITE_OF_SECOND_BREATH_LEVEL_REQ}+, and something of real worth to surrender).`
  );
  lines.push("A shard of returning breath, if you're carrying one, works here on its own.");
  if (state.fallenAllies.length) lines.push("('revive <name>' when you're ready)");
  return lines;
}

// A place tagged with `gods` (see world.js's Sacred Precinct) redirects
// prayer to the small, repeatable Pantheon-reputation trickle instead of
// the Sanctuary's divineFavor below — completely separate currencies, even
// where the god is the same one (Mortasha). Anywhere without a `gods` tag
// falls straight through to the original, location-agnostic prayer, so
// existing ally-revival play is untouched either way.
function cmdPray(arg, state) {
  const place = state.currentPlace();
  const gods = place && place.gods;
  if (gods && gods.length) {
    let god;
    if (arg) {
      const requested = findGodByName(arg);
      if (!requested) return [`No god by that name. Try: ${gods.join(", ")}.`];
      if (!gods.includes(requested)) return [`This place doesn't honor ${requested}. Try: ${gods.join(", ")}.`];
      god = requested;
    } else if (gods.length === 1) {
      god = gods[0];
    } else {
      return [`Pray to whom? Try: ${gods.join(", ")}.`];
    }
    const factionId = godFactionId(god);
    adjustReputation(state, factionId, 1, "prayer");
    return [`You offer a small prayer to ${god}. (+1 standing)`, ...advanceTime(state, 10, "pray")];
  }

  // Raising favor costs more each time — a slow, ordinary devotion, not a
  // grind you can brute-force your way through in an afternoon.
  const cost = 10 + state.divineFavor;
  if (state.gold < cost) {
    return [`You have nothing left to offer that the god of Death and Renewal would notice. (Praying costs gold — you have ${state.gold}, need ${cost}.)`];
  }
  state.gold -= cost;
  const gain = Math.max(1, Math.round(8 - state.divineFavor / 15));
  state.divineFavor += gain;
  const lines = [`You give what you can and speak the old, unanswerable prayer. Something, somewhere, notices. (+${gain} favor, -${cost} gold)`];
  if (state.divineFavor >= DIVINE_FAVOR_REVIVAL_THRESHOLD && !state.flags.favorThresholdAnnounced) {
    state.flags.favorThresholdAnnounced = true;
    lines.push("For the first time, the prayer actually feels like it reached somewhere. (Your favor alone may now be enough to call someone back — see 'sanctuary'.)");
  }
  return lines;
}

// A one-time, deliberately costly ritual — not a repeatable grind like
// prayer, and not guaranteed by anything you're carrying. Once sworn, it
// stays available for every future revival, no further cost.
function cmdAttemptRite(state) {
  if (state.flags.riteOfSecondBreathComplete) {
    return ["You've already walked the Rite of Second Breath. Its arrangement holds — you may call on it whenever you need to."];
  }
  if (state.level < RITE_OF_SECOND_BREATH_LEVEL_REQ) {
    return [`The Rite of Second Breath isn't something you're ready to survive yet. (needs level ${RITE_OF_SECOND_BREATH_LEVEL_REQ}+; you are ${state.level})`];
  }
  const idx = state.inventory.findIndex((i) => {
    const def = getItemDef(i);
    return def && def.tier >= 3;
  });
  if (idx < 0) return ["The Rite demands something of real worth to surrender — a relic, not a trinket. (needs a tier 3+ item)"];
  const sacrificed = state.inventory.splice(idx, 1)[0];
  state.flags.riteOfSecondBreathComplete = true;
  return [
    `You surrender ${sacrificed} into the dark and speak words that were never meant to be spoken by the living.`,
    "Something answers. Not kindly, not gently, but it answers. The Rite of Second Breath is yours now, for as long as you need it.",
  ];
}

function cmdRevive(arg, state) {
  if (!state.fallenAllies.length) return ["No one is waiting at the Sanctuary."];
  const needle = (arg || "").toLowerCase().trim();
  const idx = needle ? state.fallenAllies.findIndex((a) => a.name.toLowerCase().includes(needle)) : state.fallenAllies.length === 1 ? 0 : -1;
  if (idx < 0) return [needle ? `No one at the Sanctuary matches "${needle}".` : "Revive whom? Name one of the fallen."];
  const fallen = state.fallenAllies[idx];

  let method = null;
  const ritualIdx = state.inventory.findIndex((i) => {
    const def = getItemDef(i);
    return def && def.revives;
  });
  if (state.flags.riteOfSecondBreathComplete) method = "rite";
  else if (ritualIdx >= 0) method = "item";
  else if (state.divineFavor >= DIVINE_FAVOR_REVIVAL_THRESHOLD) method = "favor";

  if (!method) {
    return [
      `${fallen.name} isn't coming back yet. Revival needs one of: the Rite of Second Breath ('rite'), a shard of returning breath, ` +
        `or ${DIVINE_FAVOR_REVIVAL_THRESHOLD} favor with the god of Death and Renewal (currently ${state.divineFavor}, raised with 'pray').`,
    ];
  }
  // Verify the revival can actually succeed BEFORE spending anything —
  // previously the shard/favor and the Sanctuary entry were consumed first,
  // so a failed recruitAlly (renamed ALLY_DEFS key, ally somehow already in
  // the party) destroyed both and left nothing to retry with.
  if (!ALLY_DEFS[fallen.defId] || state.party.some((a) => a.defId === fallen.defId)) {
    return [`Something went wrong bringing ${fallen.name} back. Nothing was spent.`];
  }
  // Party Cap request: checked here too, same "verify before spending"
  // reasoning as the pre-check right above — recruitAlly's own null
  // return happens AFTER this function would already have spent the
  // item/favor below, so this has to pre-empt it the same way.
  // Summons and traps spec v0.2 (22 Dec), §1.1: summons don't count
  // toward the party cap -- excluded here same as state.js's own check.
  if (state.party.filter((a) => a.alive && !a.summon).length >= MAX_PARTY_ALLIES) {
    return [`Your party is already full. Nothing was spent.`];
  }
  const ally = state.recruitAlly(fallen.defId, { revived: true, relationship: fallen.relationship });
  if (method === "item") state.inventory.splice(ritualIdx, 1);
  else if (method === "favor") state.divineFavor -= DIVINE_FAVOR_REVIVAL_THRESHOLD;
  state.fallenAllies.splice(idx, 1);
  resolveAllyDeath(state, fallen.defId, "revived");

  const lines = [`${fallen.name} draws breath again. It is not a gentle thing to watch.`];
  if (method === "rite") lines.push("The Rite of Second Breath holds true.");
  else if (method === "item") lines.push("The shard of returning breath crumbles to ash, spent.");
  else lines.push(`The god of Death and Renewal's favor is spent. (-${DIVINE_FAVOR_REVIVAL_THRESHOLD} favor)`);
  return ally ? lines : [`Something went wrong bringing ${fallen.name} back.`];
}

// Structured data for the Party tab's Sanctuary section (main.js) —
// mirrors cmdSanctuary/cmdAttemptRite/cmdRevive's own availability
// checks exactly, so a disabled button here means the underlying
// command would have refused too, never a UI-only guess.
function buildSanctuaryInfo(state) {
  const canAttemptRite =
    !state.flags.riteOfSecondBreathComplete &&
    state.level >= RITE_OF_SECOND_BREATH_LEVEL_REQ &&
    state.inventory.some((i) => {
      const def = getItemDef(i);
      return def && def.tier >= 3;
    });
  const hasRevivalMethod =
    state.flags.riteOfSecondBreathComplete ||
    state.inventory.some((i) => {
      const def = getItemDef(i);
      return def && def.revives;
    }) ||
    state.divineFavor >= DIVINE_FAVOR_REVIVAL_THRESHOLD;
  return {
    divineFavor: state.divineFavor,
    favorThreshold: DIVINE_FAVOR_REVIVAL_THRESHOLD,
    riteComplete: state.flags.riteOfSecondBreathComplete,
    riteLevelReq: RITE_OF_SECOND_BREATH_LEVEL_REQ,
    canAttemptRite,
    hasRevivalMethod,
    fallenAllies: state.fallenAllies.map((f) => ({ name: f.name, diedDay: f.diedDay })),
  };
}

// Kessa's recruitment gate: a quest, not a stat check — found at a
// specific location (Arethon, a hub city on the war front, fitting for a
// mercenary passing through), talked to by name, and earned by proving
// yourself in a fight rather than a reputation/item threshold. Meant as
// the first ally and a light, tutorial-weight introduction to the whole
// party mechanic — other allies (Phase 3+) can use reputation or item
// gates instead, per the original design. Returns null (falls through to
// the generic cmdTalk below) unless arg actually references her by name.
const KESSA_LOCATION = "arethon";
// Bare "talk" (no name given) still resolves to Kessa specifically once
// she's the reason to be at Arethon at all — same reasoning as
// maybeTalkToGameMaster's own bare-arg fallback (engine/arena.js): a
// single "Talk" button has no way to type a name, so the one NPC actually
// worth talking to here has to be reachable without one.
function maybeTalkToKessa(arg, state) {
  const a = (arg || "").toLowerCase();
  if (!a) {
    // Bare "talk" (a single "Talk" button has no way to type a name)
    // only resolves to Kessa while actually at Arethon — everywhere else
    // it should fall through to the generic handler exactly as if her
    // name was never mentioned at all.
    if (state.location !== KESSA_LOCATION) return null;
  } else if (!a.includes("kessa")) {
    return null;
  }
  if (state.party.some((p) => p.defId === "kessa" && p.alive)) {
    return ["Kessa's already at your side. No need to introduce yourselves twice."];
  }
  if (state.location !== KESSA_LOCATION) {
    return ["No one by that name here. (Maybe somewhere with more mercenary traffic passing through.)"];
  }
  if (!state.flags.kessaQuestOffered) {
    state.flags.kessaQuestOffered = true;
    return [
      `A mercenary leans off the tavern wall, watching the room like she's pricing everyone in it. "You've got the look of someone about to get themselves killed for free," she says. "Kessa. I don't work for free, but I'll work for cheap, if you're worth the trouble."`,
      `"Prove it. Clear a real fight without running, and come find me again. Then we'll talk terms."`,
    ];
  }
  if (!state.flags.kessaQuestReady) {
    return [`"Go on, then," Kessa says, unmoved. "I'm not signing on with someone who talks a bigger fight than they can finish."`];
  }
  const ally = state.recruitAlly("kessa");
  // Party Cap request: recruitAlly returns null when the party's already
  // full. state.flags.kessaQuestReady stays true either way (not
  // cleared here), so talking to her again later — once a slot opens up
  // — re-enters this same branch and retries; nothing about this offer
  // is a one-time opportunity the way Hadrian's two pending-offer flags
  // are (see arena.js's acceptHadrianOffer).
  if (!ally) {
    return ["Your party is already full."];
  }
  state.flags.kessaRecruited = true;
  return [
    `"Fine," Kessa says, pushing off the wall. "You'll do." She falls in step beside you like she's done it a hundred times before.`,
    `${ally.name} joins your party. Set a stance with 'stance kessa aggressive|defensive|support', and gear her up with 'give <item> to kessa'.`,
  ];
}

function cmdTalk(arg, state) {
  const kessaLines = maybeTalkToKessa(arg, state);
  if (kessaLines) return [...kessaLines, ...advanceTime(state, 5, "talk")];
  const gameMasterLines = maybeTalkToGameMaster(arg, state);
  if (gameMasterLines) return [...gameMasterLines, ...advanceTime(state, 5, "talk")];
  const loc = state.currentLocation();
  const lang = NATION_LANGUAGE[loc.nation] || "vauret";
  const name = generateNameForNation(loc.nation);
  const phraseSet = lang === "vauret" ? DRUID_PHRASES : KETHRAKAR_PHRASES;
  const [phrase, gloss] = phraseSet[Math.floor(Math.random() * phraseSet.length)];
  const lines = [
    `You strike up conversation with a local${arg ? ` about ${arg}` : ""}. They give their name as ${name}.`,
  ];

  if (loc.nation === "kabal" && state.flags.isNovitiate) {
    lines.push(`They clock the registration token before they clock your face. "Novitiate," they say, half a question, half a greeting.`);
  } else if (state.flags.isBruise && (loc.nation === "kabal" || loc.nation === "sanguivorum")) {
    lines.push("Their eyes linger on you a moment too long before the conversation moves on. You keep your conduit out of sight.");
  } else {
    const rep = reputationFor(state, loc.nation);
    if (rep === "friendly") lines.push(`They talk to you like one of their own — because, as far as they're concerned, you are.`);
    else if (rep === "hostile") lines.push(`They answer in clipped, minimal sentences. This conversation is a formality, not a welcome.`);
  }

  if (loc.nation === "vaeloris" || loc.nation === "sanguivorum") {
    lines.push(`They mutter something in the old tongue: "${phrase}" — ${gloss}`);
  } else {
    lines.push(`They mutter something carved-sounding: "${phrase}" — ${gloss}`);
  }
  lines.push(`Then, more practically: "${randomRumor(state)}"`);
  lines.push(...advanceTime(state, 5, "talk"));
  return lines;
}

function randomRumor(state) {
  const rumors = [
    "Careful past the walls after dark. Things that shouldn't still be moving, still move.",
    "Heard tell someone found a piece of something out past the border. A Fragmenta shard, they're calling it. Don't go looking for it, if you've got any sense.",
    "The Kabal's been quiet lately. That's never a good sign.",
    "There's coin to be made hunting for the guilds, if you don't mind the risk.",
    "The old lizardfolk don't let anyone near the deep swamp without an escort. For good reason, they say.",
    "You didn't hear it from me, but the Fingers don't all agree on much these days.",
  ];
  return rumors[Math.floor(Math.random() * rumors.length)];
}

// True if the player's current physical spot offers `service` — the
// specific sublocation if the city has been broken up into named places
// (see world.js), or the whole city otherwise (every city that hasn't
// been broken up yet keeps working exactly as before).
function hasService(state, service) {
  return effectiveServices(state.currentPlace()).includes(service);
}

// Shared by cmdRest (a quick, 1-hour breather) and cmdSleep (a full
// 8-hour night's rest) — same mechanics, different time cost and heal
// amount. `verb` is just for the opening line's phrasing.
function performRest(state, loc, healAmount, minutes, verb) {
  const { healed } = applyHeal(state, healAmount);
  const lines = [`You ${verb} at ${loc.name}. Recovered ${healed} health.`, ...advanceTime(state, minutes, "rest")];
  lines.push(`Day ${state.day}, ${formatTime(state)} (${getDaypart(state.hour)}).`);

  // Vanguard Momentum (Contract Hunter 6pc): R1b (28 Nov, Tyler's own
  // correction) made this fight-scoped instead -- it never persists
  // past the fight that grants it any more, so there's nothing left
  // for a rest to decay.
  // Passing Whisper (Divine Regalia) decays on rest the same way.
  if (state.flags.passingWhisperStacks) {
    state.flags.passingWhisperStacks = 0;
    state.recomputeStats(true);
  }
  // Victor's Momentum (Divine Regalia) decays on rest the same way.
  if (state.flags.victorsMomentumStacks) {
    state.flags.victorsMomentumStacks = 0;
    state.recomputeStats(true);
  }

  const hunt = checkKabalHunt(state, state.location);
  if (hunt) {
    lines.push("Rest doesn't mean safety, not for you.");
    lines.push(...hunt);
  }
  return lines;
}

// The quick option: an hour off your feet, a partial heal, cheap in
// time. 'sleep' (below) is the full 8-hour version.
function cmdRest(state) {
  const loc = state.currentPlace();
  if (!effectiveServices(loc).includes("rest")) {
    return ["There's nowhere safe to rest here. Better to keep moving."];
  }
  return performRest(state, loc, Math.ceil(state.maxHealth * 0.12), 60, "rest a while");
}

// The full option: 8 hours, a full heal — passing maxHealth itself
// (rather than computing the exact deficit) works the same way applyHeal
// already clamps any other heal to maxHealth, and keeps this a genuine
// full heal regardless of whatever healing-boost effects might otherwise
// scale a smaller number past where it should stop.
function cmdSleep(state) {
  const loc = state.currentPlace();
  if (!effectiveServices(loc).includes("rest")) {
    return ["There's nowhere safe to sleep here. Better to keep moving."];
  }
  const wasFatigued = !!fatigueTier(state);
  const lines = performRest(state, loc, state.maxHealth, 480, "sleep through the night");
  state.lastSleptDay = state.day; // the day you WAKE on, after performRest's own advanceTime call
  if (wasFatigued) {
    state.recomputeStats(true);
    lines.push("The exhaustion lifts. You feel like yourself again.");
  }
  return lines;
}

// The healer's paid, quick option: gold instead of time, a full heal in
// minutes rather than an hour of rest or a night's sleep. Doesn't touch
// fatigue (only a real sleep clears that — paying someone to patch you up
// isn't the same as actually resting) and doesn't decay the momentum-style
// combat buffs performRest does, for the same reason.
// Pre-injury-system behavior, unchanged byte-for-byte — factored out so
// cmdHeal can still reach it directly when there's nothing to offer but a
// plain heal, and so the post-injury-choice "just heal HP" option (see
// buildChoiceMenu/cmdChoose's pendingHealChoice branches below) reuses
// the exact same cost/flavor rather than a parallel copy.
function doPlainHeal(state, loc) {
  const missing = state.maxHealth - state.health;
  if (missing <= 0) {
    return ["You're already at full health. The healer has nothing to do."];
  }
  const cost = Math.max(5, Math.ceil(missing * 1.5));
  if (state.gold < cost) {
    return [`The healer names a price of ${cost} gold to see you right. You have ${state.gold}.`];
  }
  state.gold -= cost;
  const { healed } = applyHeal(state, missing);
  return [`You pay ${cost} gold. ${loc.name}'s healer sets to work — ${healed} health restored, quick and clean.`, ...advanceTime(state, 15, "heal")];
}

// The healer's paid, quick option: gold instead of time, a full heal in
// minutes rather than an hour of rest or a night's sleep. Doesn't touch
// fatigue (only a real sleep clears that — paying someone to patch you up
// isn't the same as actually resting) and doesn't decay the momentum-style
// combat buffs performRest does, for the same reason.
// Injury System v0.2 §7: a healer is also the only full cure (town
// healer, paid) for an injury — if the player is carrying any, this
// opens a buildChoiceMenu/cmdChoose decision (cure one, cure all, or
// just the plain HP heal above) instead of healing on the spot; with no
// injuries at all, this is exactly the old behavior.
// Phase 4 4a §4: "healed the same way as player: healer, or Apothecary
// field treatment" -- 'heal <ally>' is the healer half of that, deliberately
// simplified relative to the player's own pendingHealChoice menu (no
// per-injury choice, no plain-HP-only option): a healer cures every injury
// an ally is carrying in one visit, same cureall cost/time math as the
// player's own cureall option (buildChoiceMenu/cmdChoose below).
function cmdHealAlly(state, loc, ally) {
  if (!ally.injuries || !ally.injuries.length) {
    return [`${ally.name} has nothing a healer here needs to tend to.`];
  }
  const total = ally.injuries.reduce((sum, inj) => sum + injuryCureCost(state, inj.severity), 0);
  if (state.gold < total) {
    return [`${loc.name}'s healer names a price of ${total} gold to tend to ${ally.name}. You have ${state.gold}.`];
  }
  const anySevere = ally.injuries.some((inj) => inj.severity === "severe");
  const names = ally.injuries.map((inj) => injurySlotName(inj.id));
  state.gold -= total;
  ally.injuries = [];
  recomputeAllyStats(ally, ally.level);
  const lines = [`You pay ${total} gold. ${loc.name}'s healer tends to ${ally.name} — cured: ${names.join(", ")}.`];
  lines.push(...advanceTime(state, anySevere ? injuryCureMinutes("severe") : injuryCureMinutes("minor"), "heal"));
  return lines;
}

function cmdHeal(state, arg) {
  const loc = state.currentPlace();
  if (!effectiveServices(loc).includes("healer")) {
    return ["There's no healer here."];
  }
  if (arg) {
    const ally = findAlly(state, arg);
    if (!ally) return [`No one in your party matches "${arg}".`];
    return cmdHealAlly(state, loc, ally);
  }
  if (state.injuries && state.injuries.length) {
    state.flags.pendingHealChoice = true;
    return [`${loc.name}'s healer looks you over — there's old damage here beyond a simple patch-up. What would you like tended to?`];
  }
  return doPlainHeal(state, loc);
}

function cmdStatus(state) {
  const loc = state.currentLocation();
  const race = RACES[state.race];
  const origin = ORIGINS[state.origin];
  const cls = CLASSES[state.class];
  const identity = [race && race.name, origin && origin.name, cls && cls.name].filter(Boolean).join(" ");
  const xpLine =
    state.level >= LEVEL_CAP
      ? "XP: max level reached"
      : `XP: ${state.xp}/${xpToNextLevel(state.level)} to next level`;
  const elementLine =
    state.flags.isMage && state.primaryElement
      ? `Element: ${elementDisplayName(state.primaryElement)}${state.secondaryElement ? ` / ${ELEMENTS[state.secondaryElement].name}` : ""}${state.tertiaryElement ? ` / ${ELEMENTS[state.tertiaryElement].name}` : ""}`
      : null;
  const fatigue = fatigueTier(state);
  // Injury System v0.2 §4: "Injuries: X/6" always shown (even at 0/6),
  // and mid-fight X reads injuryLoad + pendingDowns (state.combat.downs,
  // not yet turned into real injuries) so the danger is visible as it
  // builds, exactly as the spec asks — not just the persisted injuryLoad
  // alone. The 5/6 warning line is the spec's own wording, verbatim.
  const pendingDowns = state.combat && state.combat.downs ? state.combat.downs.length : 0;
  const displayedInjuryLoad = injuryLoad(state) + pendingDowns;
  const injuryDetail = state.injuries.length
    ? ` (${state.injuries.map((inj) => `${injurySlotName(inj.id)}${inj.severity === "severe" ? " [severe]" : " [minor]"}`).join(", ")})`
    : "";
  return [
    `${state.playerName} — ${identity || "Wanderer"} — Level ${state.level} — day ${state.day}, ${formatTime(state)} (${getDaypart(state.hour)})`,
    ...(fatigue ? [`Fatigue: ${fatigue.label} (${Math.round((1 - fatigue.mult) * 100)}% stat penalty) — sleep it off.`] : []),
    `Injuries: ${displayedInjuryLoad}/${INJURY_MAX_LOAD}${injuryDetail}`,
    ...(displayedInjuryLoad >= 5 ? ["Another fall will be your last."] : []),
    `Location: ${loc.name}, ${getNation(loc.nation).name}`,
    `Health: ${state.health}/${state.maxHealth}   Attack: ${state.atk}   Defense: ${state.def}`,
    `Magic: ${state.magic}   Knowledge: ${state.knowledge}   Speed: ${state.speed}`,
    `Accuracy: ${state.accuracy}   Agility: ${state.agility}`,
    ...(elementLine ? [elementLine] : []),
    xpLine,
    `Gold: ${state.gold}`,
    `Fragmenta shards found: ${state.knownFragments}`,
    ...(state.party.length ? [`Party: ${state.party.map((a) => a.name).join(", ")}`] : []),
    ...(state.fallenAllies.length ? [`Awaiting revival at the Sanctuary: ${state.fallenAllies.map((a) => a.name).join(", ")}`] : []),
  ];
}

function cmdReputation(state) {
  const lines = ["== Standing ==", "How officials and locals of each power are likely to treat you.", ""];
  const nations = Object.entries(FACTIONS).filter(([, f]) => f.kind === "nation");
  const guilds = Object.entries(FACTIONS).filter(([, f]) => f.kind === "guild");
  const gods = Object.entries(FACTIONS).filter(([, f]) => f.kind === "god");

  const fmt = (id, f) => {
    const value = state.reputation[id] || 0;
    const sign = value > 0 ? "+" : "";
    return `  ${f.name}: ${sign}${value} (${reputationTier(value)})`;
  };

  lines.push("Nations:");
  nations.forEach(([id, f]) => lines.push(fmt(id, f)));
  lines.push("");
  lines.push("Guilds:");
  guilds.forEach(([id, f]) => lines.push(fmt(id, f)));
  lines.push("");
  lines.push("Gods:");
  gods.forEach(([id, f]) => lines.push(fmt(id, f)));
  return lines;
}

function cmdSkills(state) {
  if (state.flags.isMage && state.primaryElement) {
    const lines = [
      `== Elemental Abilities == (Knowledge: ${state.knowledge})`,
      `Primary: ${elementDisplayName(state.primaryElement)}${state.secondaryElement ? `   Secondary: ${ELEMENTS[state.secondaryElement].name}` : ""}${state.tertiaryElement ? `   Tertiary: ${ELEMENTS[state.tertiaryElement].name}` : ""}`,
      "",
    ];
    // Necromancer/Offerendi's attunement-only primaryElement values
    // (24 Dec) have no ELEMENT_ABILITIES entry -- they aren't a real
    // castable element, just a resist/weak pair override (elements.js's
    // own ATTUNEMENT_ONLY_ELEMENTS). Skip them here instead of crashing
    // on `a.knowledgeReq`; secondaryElement/tertiaryElement never take
    // an attunement-only value, so this only ever filters primaryElement.
    const elementKeys = [state.primaryElement, state.secondaryElement, state.tertiaryElement].filter((k) => k && ELEMENT_ABILITIES[k]);
    for (const key of elementKeys) {
      const a = ELEMENT_ABILITIES[key];
      const unlocked = state.knowledge >= a.knowledgeReq;
      const status = unlocked ? "unlocked" : `locked — needs Knowledge ${a.knowledgeReq}`;
      lines.push(`- ${a.name} [${ELEMENTS[key].name}] (${status}): ${a.description}`);
    }
    if (!state.secondaryElement) {
      lines.push("");
      lines.push("A second element opens at level 15, alongside its own ability.");
    } else {
      lines.push("");
      const combo = SYNERGY_COMBOS[pairKey(state.primaryElement, state.secondaryElement)];
      if (combo) {
        lines.push(`Synergy: casting either element right after the other triggers "${combo.name}" — ${combo.message("your target")}`);
      } else {
        lines.push(`Synergy: casting either element right after the other resonates for a +${Math.round((GENERIC_SYNERGY_MULTIPLIER - 1) * 100)}% bonus (no named combo discovered for this pairing yet).`);
      }
    }
    return lines;
  }

  // Tier 1 item 1 (24 Dec) removed Warrior/Scout's own Knowledge-gated
  // Tactics list this branch used to show; this second pass (24 Dec,
  // same ruling restated: "all Knowledge gated skills from the legacy
  // need to be removed in their entirety") removes Apothecary's own
  // separate Knowledge-gated kit the same way -- every non-mage class's
  // actives now come from its own ability trees, so this just lists
  // what's been learned so far (same source as the in-combat
  // `abilities` menu). Cooldowns only exist mid-fight, so they aren't
  // shown here.
  const learned = learnedActiveAbilities(state, state.class);
  // 25 Dec: the old "a permanent choice... opens at level 15" notice
  // (and the pendingApothecaryLevel15Choice prompt it referred to) is
  // gone -- it offered a flag-based +20% potency pick that did nothing
  // once useApothecaryAbility was removed; Attendant's Instinct/
  // Self-Reliant are real Remedies tree nodes now, learned with
  // ability points like any other, no separate prompt needed.
  return learned.length === 0
    ? ["You have no combat-usable abilities learned yet. Spend ability points with `trees` to learn some."]
    : ["== Learned Abilities ==", ...learned.map((node) => `- ${node.name} (rank ${state.learnedNodes[node.id]}/${node.maxRank})`), "", "See `trees` for the full tree layout, or `abilities` mid-fight for cooldowns."];
}

function cmdChoose(arg, state) {
  const trackArg = (arg || "").toLowerCase().trim();
  if (trackArg.startsWith("inv")) {
    const optionIndex = parseInt(trackArg.replace("inv", ""), 10);
    return chooseInvestigationOption(state, optionIndex);
  }
  if (trackArg.startsWith("track")) {
    if (!state.activeTrack) return ["There's nothing to choose right now."];
    const job = state.activeJobs.find((j) => j.id === state.activeTrack.jobId);
    if (!job) {
      state.activeTrack = null;
      return ["That trail's gone cold — the job it led to isn't active anymore."];
    }
    const step = job.trackSequence[state.activeTrack.stepIndex];
    const optionIndex = parseInt(trackArg.replace("track", ""), 10);
    const option = step.options[optionIndex];
    if (!option) return ["Choose one of the listed options."];
    const chance = trackSuccessChance(option, state, job);
    const success = Math.random() < chance;
    if (success) {
      state.activeTrack.stepIndex++;
      if (state.activeTrack.stepIndex >= job.trackSequence.length) {
        const lines = startCombat(state, job.targetCreature, null);
        // Tags this specific fight as the tracked encounter — combat.js's
        // resolveKill/checkJobProgressOnKill only complete the bounty for
        // a kill inside a combat carrying this exact tag.
        if (state.combat) state.combat.huntJobId = job.id;
        state.activeTrack = null;
        return lines;
      }
      const nextStep = job.trackSequence[state.activeTrack.stepIndex];
      return [nextStep.prompt];
    }
    job.attemptsUsed++;
    state.activeTrack = null;
    if (job.attemptsUsed >= job.maxAttempts) return failJob(state, job);
    return ["The trail goes cold — you'll need to pick it up again another time."];
  }
  if (state.flags.pendingSoulLedgerChoice) {
    const a = (arg || "").toLowerCase().trim();
    // v0.11 PLAYER_STAT_SCALE: each soulLedger*Bonus is a raw stat-point
    // grant, folded into recomputeStats' own scaledStat()'d maxHealth/
    // magic/def totals — the real gift is PLAYER_STAT_SCALE x the raw +1.
    if (a === "health" || a === "hp") {
      state.soulLedgerHealthBonus += 1;
      state.flags.pendingSoulLedgerChoice = false;
      state.recomputeStats(true);
      return [`Soul Ledger — a permanent gift. +${flatStat(1)} max Health.`];
    }
    if (a === "magic") {
      state.soulLedgerMagicBonus += 1;
      state.flags.pendingSoulLedgerChoice = false;
      state.recomputeStats(true);
      return [`Soul Ledger — a permanent gift. +${flatStat(1)} Magic.`];
    }
    if (a === "defense" || a === "def") {
      state.soulLedgerDefBonus += 1;
      state.flags.pendingSoulLedgerChoice = false;
      state.recomputeStats(true);
      return [`Soul Ledger — a permanent gift. +${flatStat(1)} Defense.`];
    }
    return ["Choose 'health', 'magic', or 'defense' for the Soul Ledger's permanent gift."];
  }
  if (state.flags.pendingConduitAscendantChoice) {
    const key = findElement((arg || "").toLowerCase().trim());
    if (!key) return [`Choose a third element to open, beyond ${elementDisplayName(state.primaryElement)} and ${ELEMENTS[state.secondaryElement].name}: ${elementList().join(", ")}.`];
    if (key === state.primaryElement || key === state.secondaryElement) {
      return ["You've already opened yourself to that element. Choose a different one."];
    }
    state.tertiaryElement = key;
    state.flags.pendingConduitAscendantChoice = false;
    return [`Conduit Ascendant lets you reach further still — you've opened yourself to a third discipline: ${ELEMENTS[key].name}.`];
  }
  if (state.flags.pendingScoutLevel15Choice) {
    const a = (arg || "").toLowerCase().trim();
    if (a === "deepen" || a === "boost") {
      state.scoutDeepenBonus = (state.scoutDeepenBonus || 0) + 2;
      state.recomputeStats(true);
      state.flags.pendingScoutLevel15Choice = false;
      state.flags.scoutLevel15ChoiceMade = true;
      return [`You turn years of instinct inward — your Speed, Accuracy, and Agility all sharpen at once, permanently. (+2 Speed, +2 Accuracy, +2 Agility)`];
    }
    if (a === "branch" || a === "vanish") {
      state.flags.scoutStealthBranchUnlocked = true;
      state.flags.pendingScoutLevel15Choice = false;
      state.flags.scoutLevel15ChoiceMade = true;
      return [`You learn to vanish at the first sign of a fight — the first enemy attack against you, every fight from now on, will have a much harder time finding you.`];
    }
    return ["Choose 'deepen' to sharpen your own instincts permanently, or 'branch' to learn to vanish at the first sign of a fight."];
  }
  if (state.flags.pendingDungeonRetreat) {
    const a = (arg || "").toLowerCase().trim();
    if (a === "retreat" || a === "confirm" || a === "yes") {
      state.flags.pendingDungeonRetreat = false;
      return executeDungeonRetreat(state);
    }
    state.flags.pendingDungeonRetreat = false;
    return ["You press on instead."];
  }
  // Injury System v0.2 §7 — resolving buildChoiceMenu's own
  // pendingHealChoice options above. "Cure all" judgment call: one gold
  // cost (the sum of each injury's own cure cost) but a single visit's
  // time cost rather than summing every injury's own time too — overnight
  // if any severe injury is in the batch (D13: counts as a full sleep),
  // else the flat 1-hour minor visit, since realistically the healer
  // treats everything in one sitting rather than one separate visit per
  // injury.
  if (state.flags.pendingHealChoice) {
    const a = (arg || "").toLowerCase().trim();
    const loc = state.currentPlace();
    if (a === "healhp") {
      state.flags.pendingHealChoice = false;
      return doPlainHeal(state, loc);
    }
    if (a === "healnevermind" || a === "nevermind" || a === "none") {
      state.flags.pendingHealChoice = false;
      return ["You decide against it, for now."];
    }
    if (a === "cureall") {
      if (!state.injuries.length) {
        state.flags.pendingHealChoice = false;
        return ["There's nothing left to cure."];
      }
      const total = state.injuries.reduce((sum, inj) => sum + injuryCureCost(state, inj.severity), 0);
      if (state.gold < total) {
        return [`That's ${total} gold for everything — you have ${state.gold}.`];
      }
      const anySevere = state.injuries.some((inj) => inj.severity === "severe");
      const names = state.injuries.map((inj) => injurySlotName(inj.id));
      state.gold -= total;
      state.injuries = [];
      state.flags.pendingHealChoice = false;
      const lines = [`You pay ${total} gold. ${loc.name}'s healer works through every injury in turn — cured: ${names.join(", ")}.`];
      lines.push(...advanceTime(state, anySevere ? injuryCureMinutes("severe") : injuryCureMinutes("minor"), "heal"));
      if (anySevere) state.lastSleptDay = state.day; // D13: an overnight severe cure counts as a full sleep
      state.recomputeStats(true);
      return lines;
    }
    const cureMatch = a.match(/^cure(\d+)$/);
    if (cureMatch) {
      const idx = parseInt(cureMatch[1], 10);
      const inj = state.injuries[idx];
      if (!inj) return ["Choose one of the listed injuries."];
      const cost = injuryCureCost(state, inj.severity);
      if (state.gold < cost) return [`That's ${cost} gold — you have ${state.gold}.`];
      const wasSevere = inj.severity === "severe";
      const name = injurySlotName(inj.id);
      state.gold -= cost;
      state.injuries.splice(idx, 1);
      state.flags.pendingHealChoice = false;
      const lines = [`You pay ${cost} gold. ${loc.name}'s healer cures your ${name.toLowerCase()}.`];
      lines.push(...advanceTime(state, injuryCureMinutes(wasSevere ? "severe" : "minor"), "heal"));
      if (wasSevere) state.lastSleptDay = state.day; // D13
      state.recomputeStats(true);
      return lines;
    }
    return ["Choose one of the listed options."];
  }
  // Kabal Discipline (23 Dec): replaces the old pendingLevel15Choice
  // block here -- Twin Attunement's own tree-granted second-element
  // pick, not a level-up choice. "Boost" is gone entirely (Kabal
  // Training's own +Magic ranks replace it).
  if (!state.flags.pendingTwinAttunementChoice) {
    // Bug fix (2 Jan 2027), Bug 67: switchActiveElement (combat.js) was a
    // complete, working function with no call site anywhere in the game
    // -- "choose <element>" only ever handled the ONE-TIME Twin
    // Attunement pick below, and returned this same "nothing to choose"
    // message forever after, even though the help text's own line right
    // after describing that one-time pick promises "switching your
    // active element between them is always a free action" through this
    // SAME verb ("attune"/"focus" are its aliases, parser.js's own VERBS
    // table). Falls through to a real switch once the one-time choice is
    // already made; anything that isn't a known element name keeps the
    // original message, so this stays a no-op for every other "choose"
    // typo or unrelated argument.
    const switchKey = findElement((arg || "").toLowerCase().trim());
    if (switchKey) return switchActiveElement(state, switchKey).lines;
    return ["There's nothing to choose right now."];
  }
  const key = findElement((arg || "").toLowerCase().trim());
  if (!key) {
    return [`Choose a second element, beyond ${elementDisplayName(state.primaryElement)}: ${elementList().join(", ")}.`];
  }
  if (key === state.primaryElement) {
    return ["That's already your primary element. Choose a different one."];
  }
  state.secondaryElement = key;
  state.flags.pendingTwinAttunementChoice = false;
  return [`Twin Attunement opens a second discipline: ${ELEMENTS[key].name}. Your spells can now draw from either, each carrying its own rider.`];
}

// Structured {label, command} pairs (plus {heading} dividers) for every
// kind of pending one-time decision the game can put in front of the
// player — Soul Ledger/Conduit Ascendant/Level 15's own three cmdChoose
// branches, plus Hadrian's recruit/decline offer (a different command
// entirely, but the same "here's a decision, pick one" shape). Checked
// in the same priority cmdChoose itself would resolve them in; null
// means nothing's currently pending. Used both by main.js's own
// stand-alone choice modal (outside combat) and prepended into
// buildCombatMenu (combat.js) so a choice arising mid-fight — e.g.
// leveling to 15 off a kill — is never stranded behind a hidden input.
function buildChoiceMenu(state) {
  // Investigate mini-game (state.activeInvestigation — engine/
  // investigations.js). Checked before Hunt/Track below since the two
  // never overlap in practice (investigating happens before a hunt
  // starts), but structurally the same "own top-level field" shape.
  if (state.activeInvestigation) {
    const node = currentInvestigationNode(state);
    if (!node) {
      state.activeInvestigation = null;
      return null;
    }
    return [
      { heading: node.prompt },
      ...node.options.map((opt, i) => ({ label: opt.label, command: `choose inv${i}` })),
    ];
  }
  // Hunt/Track (state.activeTrack, not under state.flags since it carries
  // structured data — same reasoning as state.arena/state.party — set by
  // cmdHunt, resolved by cmdChoose's "trackN" branch below).
  if (state.activeTrack) {
    const job = state.activeJobs.find((j) => j.id === state.activeTrack.jobId);
    if (!job) {
      // Defensive: the job vanished out from under an active track
      // somehow (shouldn't happen — nothing else can touch activeJobs
      // while inputBlocked() is holding free typed input for this).
      state.activeTrack = null;
      return null;
    }
    const step = job.trackSequence[state.activeTrack.stepIndex];
    return [
      { heading: step.prompt },
      ...step.options.map((opt, i) => ({ label: opt.label, command: `choose track${i}` })),
    ];
  }
  if (state.flags.pendingSoulLedgerChoice) {
    return [
      { heading: "Soul Ledger — choose a permanent gift" },
      { label: "+1 Max Health", command: "choose health" },
      { label: "+1 Magic", command: "choose magic" },
      { label: "+1 Defense", command: "choose defense" },
    ];
  }
  if (state.flags.pendingConduitAscendantChoice) {
    const options = [{ heading: "Conduit Ascendant — open a third discipline" }];
    Object.keys(ELEMENTS).forEach((key) => {
      if (key !== state.primaryElement && key !== state.secondaryElement) {
        options.push({ label: ELEMENTS[key].name, command: `choose ${key}` });
      }
    });
    return options;
  }
  if (state.flags.pendingTwinAttunementChoice) {
    const options = [{ heading: "Twin Attunement — open a second discipline" }];
    Object.keys(ELEMENTS).forEach((key) => {
      if (key !== state.primaryElement) {
        options.push({ label: `Open ${ELEMENTS[key].name}`, command: `choose ${key}` });
      }
    });
    return options;
  }
  if (state.flags.pendingScoutLevel15Choice) {
    return [
      { heading: "A turning point — choose your path" },
      { label: "Deepen your instincts (+2 Speed, +2 Accuracy, +2 Agility, permanently)", command: "choose deepen" },
      { label: "Learn to vanish at the first sign of a fight", command: "choose branch" },
    ];
  }
  if (state.flags.pendingDungeonRetreat) {
    const report = dungeonRetreatReport(state);
    return [
      { heading: `Retreat through ${report.roomsBack} room(s) — ${report.minutes} min, ${report.torchesNeeded} torch-hour(s)${report.willRepopulate ? " (torches out — cleared rooms will repopulate)" : ""}` },
      { label: "Confirm retreat", command: "choose retreat" },
      { label: "Keep exploring", command: "choose stay" },
    ];
  }
  if (state.flags.hadrianOfferPending || state.flags.hadrianThalvoraOfferPending) {
    return [
      { heading: "Hadrian offers to join you" },
      { label: "Recruit Hadrian", command: "recruit hadrian" },
      { label: "Decline", command: "decline hadrian" },
    ];
  }
  // Injury System v0.2 §7 — town healer cure menu (set by cmdHeal once it
  // sees state.injuries.length). One option per currently-held injury
  // (indices into state.injuries, stable for the life of this one menu —
  // nothing mutates that array while the choice is pending), plus "cure
  // all" with 2+ held, plus the plain HP heal as its own option.
  if (state.flags.pendingHealChoice) {
    const loc = state.currentPlace();
    const options = [{ heading: `${loc.name}'s healer — what needs tending?` }];
    state.injuries.forEach((inj, i) => {
      const cost = injuryCureCost(state, inj.severity);
      const time = inj.severity === "severe" ? "overnight" : "1 hour";
      options.push({ label: `Cure ${injurySlotName(inj.id)} (${inj.severity}) — ${cost} gold, ${time}`, command: `choose cure${i}` });
    });
    if (state.injuries.length > 1) {
      const total = state.injuries.reduce((sum, inj) => sum + injuryCureCost(state, inj.severity), 0);
      options.push({ label: `Cure every injury at once — ${total} gold`, command: "choose cureall" });
    }
    const missing = state.maxHealth - state.health;
    options.push({ label: missing > 0 ? "Just heal HP (leave the injuries)" : "Nothing else, just the injuries", command: "choose healhp" });
    options.push({ label: "Never mind", command: "choose healnevermind" });
    return options;
  }
  return null;
}

function codexUnlocked(entry, state) {
  return !entry.requires || !!state.flags[entry.requires];
}

function cmdLore(arg, state) {
  const topics = Object.entries(CODEX)
    .filter(([, entry]) => codexUnlocked(entry, state))
    .map(([key]) => key);

  if (!arg) {
    return ["Codex topics: " + topics.join(", "), "Try: lore <topic>"];
  }
  const key = topics.find((k) => k.includes(arg) || arg.includes(k));
  if (!key) return [`Nothing in the codex about "${arg}" yet. Topics: ${topics.join(", ")}`];
  const entry = CODEX[key];
  return [`== ${entry.title} ==`, entry.text];
}

// Which CODEX keys belong in the Lore tab's "Factions" category (nations,
// the Kabal, and the two guilds — every political/institutional entity
// with its own writeup) versus "World & History" (everything more
// abstract: cosmology, magic itself, languages, rumor). Both categories'
// entries are always available (none currently carry a `requires` beyond
// inner_kabal's own isMage gate) — unlike Locations/Enemies below, this
// is worldbuilding a player can reasonably already know rather than
// something tied to having been somewhere or fought something.
const LORE_FACTION_TOPIC_KEYS = ["kabal", "sanguivorum", "vaeloris", "sahrimor", "thraekor", "norrvael", "mugamiir_safor", "magma_hearth"];
const LORE_WORLD_TOPIC_KEYS = ["cosmology", "magic", "languages", "inner_kabal"];

function codexTopicsFor(keys, state) {
  return keys
    .filter((key) => CODEX[key] && codexUnlocked(CODEX[key], state))
    .map((key) => ({ key, title: CODEX[key].title, text: CODEX[key].text }));
}

// The Lore tab's four categories (main.js's renderLore) — Locations and
// Enemies are built fresh from state each time rather than living in
// CODEX at all, since "which ones" is exactly state.visited/
// encounteredCreatures, not a fixed list with its own requires gate.
function loreCategories(state) {
  const locationTopics = Array.from(state.visited)
    .map((id) => ({ id, loc: LOCATIONS[id] }))
    .filter(({ loc }) => loc)
    .sort((a, b) => a.loc.name.localeCompare(b.loc.name))
    .map(({ id, loc }) => ({ key: id, title: loc.name, text: loc.description }));

  const enemyTopics = Array.from(state.encounteredCreatures)
    .map((id) => ({ id, creature: BESTIARY[id] }))
    .filter(({ creature }) => creature)
    .sort((a, b) => a.creature.name.localeCompare(b.creature.name))
    .map(({ id, creature }) => ({ key: id, title: creature.name, text: creature.description }));

  return [
    { id: "locations", label: "Locations", topics: locationTopics },
    { id: "factions", label: "Factions", topics: codexTopicsFor(LORE_FACTION_TOPIC_KEYS, state) },
    { id: "world", label: "World & History", topics: codexTopicsFor(LORE_WORLD_TOPIC_KEYS, state) },
    { id: "enemies", label: "Enemies", topics: enemyTopics },
  ];
}

function describeJobObjective(job) {
  // Hunt/Track bounty (targetCreature set — every board-generated bounty
  // now): no longer "anywhere" or automatic — requires 'hunt <name>' at
  // the specific spot the job rolled.
  if (job.type === "bounty" && job.targetCreature) {
    const place = job.targetSubLocation ? LOCATIONS[job.targetLocation].sublocations[job.targetSubLocation].name : LOCATIONS[job.targetLocation].name;
    return `hunt down ${BESTIARY[job.targetCreature].name} near ${place} — 'hunt <name>' once you're there (${job.maxAttempts - job.attemptsUsed}/${job.maxAttempts} attempts left)`;
  }
  // Legacy bounty (no targetCreature — today, only hand-authored guild
  // contracts) — Bounty completion (jobs.js's checkJobProgressOnKill)
  // actually reads job.difficulty via meetsBountyRequirement — this
  // display text referenced a tierThreshold field that no bounty job
  // (board-generated or guild contract) has ever set, printing "tier
  // undefined" here.
  if (job.type === "bounty") return `defeat a sufficiently dangerous creature (tier ${job.difficulty}+) anywhere — resolves automatically`;
  if (job.type === "courier") return `reach ${LOCATIONS[job.targetLocation].name} — resolves automatically on arrival`;
  return "";
}

function formatRepReward(repMap) {
  const parts = Object.entries(repMap || {}).map(([fid, amt]) => `${FACTIONS[fid] ? FACTIONS[fid].name : fid} +${amt}`);
  return parts.length ? ` — ${parts.join(", ")}` : "";
}

// Journal tab data: every quest thread that's currently open and needs
// a next step from the player, grouped by heading. Deliberately excludes
// anything already surfaced as its own blocking choice-menu prompt
// (Soul Ledger/Level 15/Hadrian's recruit-or-decline offers — see
// buildChoiceMenu) since those interrupt play immediately and don't
// need a second listing here, and excludes QUEST_HOOKS (cmdQuests'
// "word on the road") since those are ambient flavor with no
// completion state, not trackable quests.
function journalEntries(state) {
  const entries = [];

  state.activeJobs.forEach((j) => {
    entries.push({ heading: "Active Contracts", title: `${skullString(j.difficulty)} ${j.title}`, detail: describeJobObjective(j) });
  });

  if (!state.flags.kessaRecruited) {
    if (state.flags.kessaQuestReady) {
      entries.push({
        heading: "Companions",
        title: "Kessa",
        detail: `She's ready to sign on — talk to her again at ${LOCATIONS[KESSA_LOCATION].name}.`,
      });
    } else if (state.flags.kessaQuestOffered) {
      entries.push({
        heading: "Companions",
        title: "Kessa",
        detail: `Prove yourself first — win a real fight, then return to ${LOCATIONS[KESSA_LOCATION].name} and talk to her again.`,
      });
    }
  }

  const hadrian = state.party.find((p) => p.defId === "hadrian" && p.alive);
  if (hadrian) {
    if (state.flags.hadrianQuestUnlocked && !state.flags.hadrianQuestCompleted) {
      entries.push({
        heading: "Companions",
        title: "Hadrian — History's Sting",
        detail: "Travel to the Black Sands to confront whatever's hunting his old command.",
      });
    } else if (state.flags.hadrianLetter25Shown && !state.flags.hadrianQuestUnlocked) {
      entries.push({
        heading: "Companions",
        title: "Hadrian",
        detail: "Keep him in your party and grow closer to him — whatever he's not telling you isn't finished with him yet.",
      });
    }
  }

  return entries;
}

function cmdQuests(state) {
  const lines = [];
  if (state.activeJobs.length) {
    lines.push("Active work:");
    state.activeJobs.forEach((j) => {
      lines.push(`- ${skullString(j.difficulty)} ${j.title}: ${describeJobObjective(j)}`);
    });
    lines.push("");
  }
  lines.push("Word on the road:");
  for (const q of QUEST_HOOKS) {
    // "kabal_tower" was never a flag anything sets — it's a location id, so
    // that hook could never appear. Location-id triggers fire on a visit.
    if (q.trigger === "start" || state.flags[q.trigger] || state.visited.has(q.trigger)) lines.push("- " + q.text);
  }
  return lines;
}

function cmdBoard(state) {
  const loc = state.currentLocation();
  if (!loc.isCity) return ["There's no job board here — try a city."];
  const board = getOrRefreshBoard(state, state.location);
  const lines = [`== Job Board: ${loc.name} ==`];
  if (!board.jobs.length) {
    lines.push("Nothing posted right now. Check back in a few days.");
  } else {
    board.jobs.forEach((j, i) => {
      const tag = j.taken ? " [TAKEN]" : "";
      lines.push(`${i + 1}. ${skullString(j.difficulty)} ${j.title}${tag}`);
      if (!j.taken) {
        lines.push(`   ${j.description}`);
        lines.push(`   Reward: ${j.rewardGold} gold${formatRepReward(j.rewardRep)}${j.loot ? " + possible loot" : ""}`);
      }
    });
    lines.push("(accept <number> to take a job)");
  }
  if (GUILD_HQ[state.location]) {
    lines.push(`This city is also home to a guild — try 'contracts'.`);
  }
  return lines;
}

function cmdContracts(state) {
  const guildId = GUILD_HQ[state.location];
  if (!guildId) return ["No guild keeps contracts here. Try Nocthera (Mugamiir Safor) or Vorreth (Magma-Hearth)."];
  if (!hasService(state, "guild")) return ["No guild hall here — you'll need to find the guild's actual seat in this city."];
  const list = GUILD_CONTRACTS[guildId] || [];
  const lines = [`== ${FACTIONS[guildId].name} — Contracts ==`];
  list.forEach((c, i) => {
    const done = state.flags["completed_" + c.id];
    const active = state.activeJobs.some((j) => j.id === c.id);
    const tag = done ? " [COMPLETED]" : active ? " [SIGNED]" : "";
    lines.push(`${i + 1}. ${skullString(c.difficulty)} ${c.title}${tag}`);
    lines.push(`   ${c.description}`);
    if (!done && !active) lines.push(`   Reward: ${c.rewardGold} gold${formatRepReward(c.rewardRep)} + ${c.loot}`);
  });
  lines.push("(sign <number> to take a contract)");
  return lines;
}

function cmdAccept(arg, state) {
  const loc = state.currentLocation();
  if (!loc.isCity) return ["There's no job board here."];
  const num = parseInt((arg.match(/\d+/) || [])[0], 10);
  if (!num) return ["Accept which job? (accept <number>)"];
  const result = acceptBoardJob(state, state.location, num - 1);
  if (!result.ok) return [result.message];
  return [`Job accepted: ${result.job.title}.`, `Objective: ${describeJobObjective(result.job)}.`];
}

function cmdSign(arg, state) {
  const guildId = GUILD_HQ[state.location];
  if (!guildId) return ["No guild contracts to sign here."];
  if (!hasService(state, "guild")) return ["No guild hall here — you'll need to find the guild's actual seat in this city."];
  const num = parseInt((arg.match(/\d+/) || [])[0], 10);
  if (!num) return ["Sign which contract? (sign <number>)"];
  const result = signGuildContract(state, guildId, num - 1);
  if (!result.ok) return [result.message];
  return [`Contract signed: ${result.job.title}.`, `Objective: ${describeJobObjective(result.job)}.`];
}

// Location-gated the same way cmdRest checks loc.services — a shop is
// somewhere you have to actually be, not a menu available from anywhere.
function cmdShop(state) {
  const loc = state.currentPlace();
  if (!effectiveServices(loc).includes("shop")) return ["There's no shop here."];
  if (!isShopOpen(state)) return [`The shop's shuttered for the ${getDaypart(state.hour)}. Try again in the morning.`];
  const shop = getOrRefreshShop(state, state.location);
  const lines = [`== Shop: ${loc.name} ==`];
  if (!shop.stock.length) {
    lines.push("Nothing worth selling here right now. Check back in a few days.");
  } else {
    shop.stock.forEach((item, i) => {
      const remaining = shop.qty[item] || 0;
      lines.push(`${i + 1}. ${formatItemLine(item)} — ${shopBuyPrice(item, state)} gold (${remaining > 0 ? `${remaining} left` : "sold out"})`);
    });
    lines.push("(buy <number> [quantity] to purchase, sell <item> to sell something from your pack)");
  }
  lines.push(`Gold: ${state.gold}`);
  return lines;
}

function cmdBuy(arg, state) {
  const loc = state.currentPlace();
  if (!effectiveServices(loc).includes("shop")) return ["There's no shop here."];
  if (!isShopOpen(state)) return [`The shop's shuttered for the ${getDaypart(state.hour)}. Try again in the morning.`];
  const nums = arg.match(/\d+/g) || [];
  const num = parseInt(nums[0], 10);
  if (!num) return ["Buy which one? (buy <number> [quantity] — see 'shop' for the list)"];
  const qty = nums[1] ? parseInt(nums[1], 10) : 1;
  const result = buyShopItem(state, state.location, num - 1, qty);
  if (!result.ok) return [result.message];
  const label = result.qty > 1 ? `${result.qty}x ${formatItemLine(result.item)}` : formatItemLine(result.item);
  return [`You buy ${label} for ${result.price} gold. (${state.gold} gold left)`, ...advanceTime(state, 10, "shop")];
}

function cmdSell(arg, state) {
  const loc = state.currentPlace();
  if (!effectiveServices(loc).includes("shop")) return ["There's no shop here to sell to."];
  if (!isShopOpen(state)) return [`The shop's shuttered for the ${getDaypart(state.hour)}. Try again in the morning.`];
  if (!arg) return ["Sell what?"];
  const result = sellInventoryItem(state, arg.toLowerCase());
  if (!result.ok) return [result.message];
  return [`You sell ${formatItemLine(result.item)} for ${result.price} gold. (${state.gold} gold total)`, ...advanceTime(state, 10, "shop")];
}

// Searching an area always costs its own 30 minutes, win lose or draw —
// applied via this wrapper rather than at each of the branches' own
// return statements below, so it can't accidentally be missed on a
// future one. If the search turns up a fight, combat's own time cost
// (see resolveKill/attemptFlee) stacks on top once that fight resolves —
// you spent time searching, then however long the fight itself took.
function cmdExplore(state) {
  return [...exploreOutcome(state), ...advanceTime(state, 30, "explore")];
}

// A sublocation flagged `danger: true` (see world.js — currently used by
// in-city spots like sewers/ruins/smuggling routes rather than a whole
// city) swaps the encounter pool from the city's own terrain tags to the
// "urban" habitat tag instead — bandits, hired blades, and (only when
// the player is actually wanted or locally hostile) a city watch patrol,
// rather than whatever wildlife the city's outdoor terrain would imply.
function exploreOutcome(state) {
  const loc = state.currentLocation();
  const place = state.currentSublocation();
  // `dangerTags` lets a specific unsafe sublocation pull from more than
  // just the generic "urban" pool (e.g. a cemetery or forgotten shrine
  // also wants "ruin" for skeleton/zombie/animated armor) — plain
  // `danger: true` with no `dangerTags` still means exactly ["urban"],
  // unchanged from before this existed.
  const dangerTags = place && (place.dangerTags || (place.danger ? ["urban"] : null));
  const urbanDanger = !!dangerTags;
  const tags = urbanDanger ? dangerTags : TERRAIN_TAGS[loc.terrain] || ["continental"];
  const spot = place ? place.name : loc.name;

  const hunt = checkKabalHunt(state, state.location);
  if (hunt) return hunt;

  const encounterChance = Math.max(0.05, (urbanDanger ? 0.4 : 0.35) - (state.stealthMod || 0));
  const roll = Math.random();
  if (roll < encounterChance) {
    if (!urbanDanger && Math.random() < ENEMY_MAGE_CHANCE) {
      return startCombat(state, generateEnemyMage(loc.nation, loc.danger || 1, state.level));
    }
    const isHostileHere = state.flags.wanted || reputationFor(state, loc.nation) === "hostile";
    const pool = creaturesForTags(tags, loc.nation)
      .filter((id) => BESTIARY[id].spawnRarity !== "unique" || !state.flags["defeated_" + id])
      .filter((id) => !BESTIARY[id].requiresHostility || isHostileHere);
    if (pool.length) {
      const level = rollEncounterLevel(state.level);
      const eligiblePool = creaturesEligibleAtLevel(pool, level);
      const creatureId = weightedPickCreatureId(eligiblePool);
      return startCombat(state, creatureId, level);
    }
  }
  if (roll < 0.55) {
    const gold = Math.floor(Math.random() * 8) + 1;
    state.gold += gold;
    const where = urbanDanger ? spot : `the area around ${spot}`;
    return [`You search ${where} and turn up ${gold} gold someone else lost track of.`, ...state.gainXp(5)];
  }
  if (roll < 0.62 && !state.knownFragments && loc.danger >= 3) {
    grantFragmentShard(state, "explore");
    return [
      "Something in the dirt catches the light wrong. You dig it free: a piece of dull, grey stone, warm to the touch though the ground around it is cold.",
      "It doesn't look like much. You suspect that's the point. (a Fragmenta Motus — the smallest tier, the kind even the gods don't notice)",
    ];
  }
  const flavor = urbanDanger
    ? [
        `You linger in ${spot} a while. Whatever usually happens here, it doesn't happen to you today.`,
        `Nothing comes of it this time — but ${spot} isn't the kind of place that stays quiet for long.`,
        "You keep to the shadows and watch. It's not nothing.",
      ]
    : [
        `You look around ${spot} a while. Nothing comes of it, but the ${getNation(loc.nation).name} air is instructive, in its way.`,
        `Nothing here but the ordinary business of ${spot} going on without you.`,
        "You find a good vantage point and just watch for a time. It's not nothing.",
      ];
  return [flavor[Math.floor(Math.random() * flavor.length)]];
}

function cmdHelp() {
  return [
    "Commands: look, go <place>, map, inventory, drop <item>,",
    "equip <item>, unequip <item>, equipment, talk [to whom],",
    "rest, sleep, status (or level), explore,",
    "lore [topic], quests, reputation, fight, flee, save, help.",
    "Time passes as you act (talking, exploring, buying, fighting, ...) —",
    "status shows the day, clock, and time of day. rest is a quick,",
    "cheap partial heal; sleep is a full night's rest and a full heal.",
    "Go too long without sleeping and fatigue sets in — a stat penalty",
    "that grows daily until you sleep it off. Status shows your fatigue.",
    "You gain XP from kills, jobs, and contracts, and level up automatically",
    "(1-25) — each Class grows differently: a Warrior's levels favor",
    "attack/defense/health, a Mage's favor magic and knowledge.",
    "Work: board (city job board), accept <number>, contracts (guild-only,",
    "at Nocthera/Vorreth), sign <number>. A board bounty names a specific",
    "creature and place — 'hunt <name>' (or 'track') once you're there to",
    "start following the trail; a wrong guess costs you a lead, and too",
    "many wrong guesses loses the job. Courier jobs resolve the moment",
    "you arrive.",
    "Shop: shop (view a location's stock, wherever 'services' lists shop),",
    "buy <number>, sell <item>. Stock varies by nation and rotates every",
    "few days, so it's worth checking back. Shops keep morning/afternoon",
    "hours — closed by evening.",
    "Combat kit: skills (list what you've learned). Every class fights",
    "through its own ability trees — spend points with 'trees' outside",
    "combat, then use a learned active alongside fight/flee once you have",
    "it ('abilities' mid-fight to page through them with cooldowns). Mages",
    "also fight through their chosen element — every spell carries that",
    "element's rider. Train Kabal Discipline's Twin Attunement to open a",
    "second element ('choose <element>' once it's learned); switching your",
    "active element between them is always a free action.",
    "Party: party (view allies), stance <name> aggressive|defensive|support,",
    "give <item> to <name>, reclaim <item> from <name>. Allies act",
    "automatically each round of a fight based on their stance, and death",
    "is a real risk for them in every fight, not just the big ones.",
    "Formation: formation (view the lineup), formation <name> f1|f2|f3|b1|b2|b3",
    "to set it, formation auto to go back to automatic placement. Set",
    "outside combat; it persists between fights.",
    "If an ally falls: send <name> home (to the Sanctuary) or leave <name>.",
    "Sanctuary: sanctuary (check on the fallen), pray (raise divine favor),",
    "rite (a one-time, costly path to revival), revive <name>.",
    "Grand Ovum (Zuevaron): talk to the Game Master there to sign on, then",
    "'fight duel/team/beast/deathmatch/tournament' to step into the ring.",
    "Wins raise your standing and move you up through the ranks (Copper",
    "through Crimson); every type but Death Match is non-lethal — a loss",
    "just ends the match, never the game. Reach Crimson and 'fight champion'",
    "unlocks a shot at the Ovum's Champion; beat him and he'll join you.",
    "Crafting: learn <item> to study a carried recipe/schematic document,",
    "craft <name> (or brew/concoct) to make it if you're carrying the",
    "materials. Recipes are Apothecary-only to brew (some unlock straight",
    "from Knowledge, no document needed); schematics are open to anyone",
    "who's learned them. gather (or forage) turns up a raw material suited",
    "to wherever you're currently standing, if the terrain has one.",
    "Professions: profession (view skill points and ranks), profession",
    "<name> to spend a point raising a rank. Points come from leveling,",
    "separate from ability points.",
    "Ability trees: trees (view ability points and every tree available",
    "to your class), train <ability> to spend a point raising a node's",
    "rank. respec fully refunds every point spent (your discoveries",
    "stay), outside combat, for a respec token plus gold. Mid-fight,",
    "abilities lists your learned actives and their cooldowns 4 at a",
    "time; next shows the next page.",
    "Almost everything above also has its own button in the interface —",
    "typing it out by hand is never required except for naming things",
    "and answering the shop's 'how many?' prompt.",
  ];
}
