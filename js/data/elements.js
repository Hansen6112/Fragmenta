/*
 * FRAGMENTA — Elements
 * Magic in Fragmenta is framed as tied to a mage's imagination more than
 * any fixed spell list — but every mage still has a primary element (and,
 * from level 15, possibly a second) that colors what their magic actually
 * looks like. This is the foundation layer: element choice, and elemental
 * flavor for the magic-driven basic attack (see engine/combat.js
 * rollPlayerDamage/attackFlavorLine). An actual elemental spell-options
 * system (the mage parallel to the Knowledge-gated fighter tactics) is a
 * natural next step once this lands — not built yet.
 */

const ELEMENTS = {
  air: {
    name: "Air",
    description: "Wind, pressure, and breath given violent shape.",
    verb: (target) => `You summon a lashing gust that slams into ${target}`,
  },
  water: {
    name: "Water",
    description: "Flow and pressure — the patient violence of water.",
    verb: (target) => `You crush ${target} beneath a coiling wave`,
  },
  fire: {
    name: "Fire",
    description: "Heat, light, and consumption.",
    verb: (target) => `You engulf ${target} in a lance of white-hot flame`,
  },
  earth: {
    name: "Earth",
    description: "Weight, permanence, the mountain's patience.",
    verb: (target) => `You drive a fist of stone up through the ground into ${target}`,
  },
  lightning: {
    name: "Lightning",
    description: "Speed, shock, the storm's temper.",
    verb: (target) => `You arc a bolt of lightning through ${target}`,
  },
  acid: {
    name: "Acid",
    description: "Dissolution, decay accelerated to violence.",
    verb: (target) => `You splash a corrosive arc of acid across ${target}`,
  },
  transportation: {
    name: "Transportation",
    description: "Distance, displacement, the space between places.",
    verb: (target) => `You wrench the space around ${target} sideways, through air that wasn't there a moment ago`,
  },
  force: {
    name: "Force",
    description: "Raw, conceptless push — the purest expression of a mage's will.",
    verb: (target) => `You drive an unseen wall of pure force into ${target}`,
  },
};

function elementList() {
  return Object.values(ELEMENTS).map((e) => e.name);
}

function findElement(query) {
  const q = (query || "").toLowerCase().trim();
  return Object.keys(ELEMENTS).find((k) => k === q || ELEMENTS[k].name.toLowerCase() === q) || null;
}

// Pre-existing gap, found and fixed here (24 Dec, during Necromancer):
// tree.attunementAtTier (Offerendi, then this tree) swaps
// state.primaryElement to "divine"/"necrotic" (Old Magic's future
// "spirit" too) -- none of which are real castable elements, so they
// were never added to ELEMENTS above. Every ELEMENTS[state.
// primaryElement].name read (parser.js's status/skills display, Twin
// Attunement's own prompts, Twinned Cast's flavor line) crashed the
// instant a character actually reached tier 3 of a tree with this
// field -- not a new bug this tree introduces, just the first time
// anyone actually ran it far enough to hit it. Kept OUT of ELEMENTS
// itself rather than added there, since ELEMENTS feeds elementList()/
// findElement() -- adding them there would let a player "choose"
// Divine/Necrotic as a second casting element, which they explicitly
// aren't (attunement-only, never activeElement).
const ATTUNEMENT_ONLY_ELEMENTS = {
  divine: { name: "Divine" },
  necrotic: { name: "Necrotic" },
  spirit: { name: "Spirit" },
};
function elementDisplayName(key) {
  const def = ELEMENTS[key] || ATTUNEMENT_ONLY_ELEMENTS[key];
  return def ? def.name : key;
}
