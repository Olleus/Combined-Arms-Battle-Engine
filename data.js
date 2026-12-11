"use strict";
// Needs battle.js: the browser loads it first with a script tag, Node.js loads it here
if (typeof require !== "undefined") Object.assign(globalThis, require("./battle.js"));

// Design note from data.py: each tech jump leads to an army that can beat one from the previous era with roughly twice as many units.
// HA = Heavy Artillery, LA = Light Artillery
// RC = Ranged Cav, LC = Light Cav, HC = Heavy Cavalry
// RI = Ranged Inf, HI = Pike Inf, SI = Shock Infantry

const UNIT_TYPES = [
  // Ancient
  { era: "Ancient", label: "LI", factory: new UnitFactory("Velites",          45, new PhaseArray(0,  30,  20,  20,  30)),
    descript: ""},
  { era: "Ancient", label: "RI", factory: new UnitFactory("Archer",           35, new PhaseArray(0,  35,   5,  10,  30)),
    descript: ""},
  { era: "Ancient", label: "RC", factory: new UnitFactory("Parthian",         55, new PhaseArray(0,  25,  30,  10,  50)),
    descript: ""},
  { era: "Ancient", label: "LC", factory: new UnitFactory("Tarrentine",       62, new PhaseArray(0,  18,  48,  20,  80)),
    descript: ""},
  { era: "Ancient", label: "HC", factory: new UnitFactory("Cataphract",       70, new PhaseArray(0,  10,  62,  25,  60)),
    descript: ""},
  { era: "Ancient", label: "HI", factory: new UnitFactory("Hoplite",          80, new PhaseArray(0,   0,  50,  50,  30)),
    descript: ""},
  { era: "Ancient", label: "HDI", factory: new UnitFactory("Sarissaphoroi",   82, new PhaseArray(0,   0,  55,  40,  20)),
    descript: ""},
  { era: "Ancient", label: "SI", factory: new UnitFactory("Legionary",        75, new PhaseArray(0,   6,  50,  60,  40)),
    descript: ""},
  { era: "Ancient", label: "LSI", factory: new UnitFactory("Gaesatae",        55, new PhaseArray(0,  10,  55,  55,  50)),
    descript: ""},

  // Medieval
  // { era: "Medieval", label: "BO", factory: new UnitFactory("Bombard",           55, new PhaseArray( 10,   2,   0,   0,   0)) },
  { era: "Medieval", label: "RI", factory: new UnitFactory("Crossbowman",     75, new PhaseArray(  0,  62,   5,  15,  40)),
    descript: "Ranged infantry highly specialised for skirmishing"},
  { era: "Medieval", label: "RC", factory: new UnitFactory("Horse Archer",    85, new PhaseArray(  0,  54,  35,  10,  70)),
    descript: "Well rounded ranged cavalry most suited to skirmishing"},
  { era: "Medieval", label: "LC", factory: new UnitFactory("Stratiot",        95, new PhaseArray(  0,  45,  70,  30, 110)),
    descript: "All-round light cavalry that excels in pursuit"},
  { era: "Medieval", label: "HC", factory: new UnitFactory("Knight",         105, new PhaseArray(  0,  25,  95,  50,  90)),
    descript: "Heavy melee cavalry with a devastating charge"},
  { era: "Medieval", label: "HI", factory: new UnitFactory("Pikeman",        120, new PhaseArray(  0,   0,  80,  65,  30)),
    descript: "Melee infantry with the highest defense"},
  { era: "Medieval", label: "SI", factory: new UnitFactory("Halberdier",     115, new PhaseArray(  0,   0,  55,  95,  40)),
    descript: "Melee infantry specialised for the press"},

  // Pike & Shot
  { era: "Pike & Shot", label: "HA", factory: new UnitFactory("Culverin",      65, new PhaseArray( 48,  25,   0,   0,   0)),
    descript: "Heavy artillery best at long range bombardment"},
  { era: "Pike & Shot", label: "LA", factory: new UnitFactory("Falconet",      70, new PhaseArray( 40,  40,   0,   0,   0)),
    descript: "Light artillery balanced for both ranged phases"},
  { era: "Pike & Shot", label: "RI", factory: new UnitFactory("Musketman",     85, new PhaseArray(  0, 100,  25,  40,  60)),
    descript: "Ranged infantry highly specialised for skirmishing"},
  { era: "Pike & Shot", label: "RC", factory: new UnitFactory("Pistoleer",    110, new PhaseArray(  0,  85,  70,  60, 110)),
    descript: "Well rounded ranged cavalry most suited to skirmishing"},
  { era: "Pike & Shot", label: "HC", factory: new UnitFactory("Hussar",       130, new PhaseArray(  0,  50, 135,  90, 130)),
    descript: "Heavy melee cavalry with a devastating charge"},
  { era: "Pike & Shot", label: "HI", factory: new UnitFactory("Pike Square",  160, new PhaseArray(  0,   0, 105, 130,  50)),
    descript: "Melee infantry with the highest defense"},
  { era: "Pike & Shot", label: "SI", factory: new UnitFactory("Landsknecht",  155, new PhaseArray(  0,   0,  80, 160,  70)),
    descript: "Melee infantry specialised for the press"},

  // Napoleonic
  // Here "Contact" is short musket range (~50m), rather than the charge itself, and all melee combat is "Press"
  { era: "Napoleonic", label: "HA", factory: new UnitFactory("12 Pounder",     85, new PhaseArray( 75,  35,   0,   0,   0)),
    descript: "Heavy artillery best at long range bombardment"},
  { era: "Napoleonic", label: "LA", factory: new UnitFactory("6 Pounder",      90, new PhaseArray( 60,  60,   0,   0,   0)),
    descript: "Light artillery balanced for both ranged phases"},
  { era: "Napoleonic", label: "RI", factory: new UnitFactory("Rifleman",      160, new PhaseArray(  0, 140,  70,  50,  90)),
    descript: "Ranged line infantry highly specialised for skirmishing"},
  { era: "Napoleonic", label: "LC", factory: new UnitFactory("Spahi",         170, new PhaseArray(  0, 120,  90, 100, 200)),
    descript: "All-round light cavalry that excels in pursuit"},
  { era: "Napoleonic", label: "HI", factory: new UnitFactory("Fusilier",      200, new PhaseArray(  0, 110, 130,  90,  95)),
    descript: "General line infantry without major weaknesses"},
  { era: "Napoleonic", label: "SI", factory: new UnitFactory("Grenadier",     210, new PhaseArray(  0,  50, 135, 145, 100)),
    descript: "Line infantry specialised in defense and melee combat"},
  { era: "Napoleonic", label: "HC", factory: new UnitFactory("Cuirassier",    205, new PhaseArray(  0,   0, 120, 180, 180)),
    descript: "Heavy cavalry highly specialised for hand-to-hand combat"}
];

// Passed to Army creation, gives extra defense and offense to specified units
const UNIT_BONUSES = {
  offense: new UnitBonus(0, 0.08),
  defense: new UnitBonus(0.08, 0),
  both: new UnitBonus(0.08, 0.08)
};


// Passed to Army creation, gives bonuses to attack in some faces, or defense generally
const ARMY_BONUSES = [
  {name: "None", armyBonus: new ArmyBonus(),
   descript: "No effects"},
  {name: "Bombardier", armyBonus: new ArmyBonus(new PhaseArray(0.10, 0,    0,    0,    0)),
   descript: "+10% Attack during Bombardment"},
  {name: "Skirmisher", armyBonus: new ArmyBonus(new PhaseArray(0,    0.08, 0,    0,    0)),
   descript: "+8% Attack during Skirmish"},
  {name: "Charger", armyBonus: new ArmyBonus(new PhaseArray(   0,    0,    0.16, 0,    0)),
   descript: "+16% Attack during Contact"},
  {name: "Brawler", armyBonus: new ArmyBonus(new PhaseArray(   0,    0,    0,    0.12, 0)),
   descript: "+12% Attack during Press"},
  {name: "Attacker", armyBonus: new ArmyBonus(new PhaseArray(  0.03,   0.03, 0.03, 0.03, 0)),
   descript: "+3% Attack during every phase"},
  {name: "Defender", armyBonus: new ArmyBonus(null, 0.03),
   descript: "+3% Defense"}
];

// Terrains (from data.py), one entry in the "Select Terrain" drop down each, in this order.
// terrain: the rules (options: frontage and damage as fractional changes, momentum added after every round,
// phaseDurations as extra rounds per phase in phase order). descript: text shown after the name in the drop down ("name: descript").
// background: colour of the battlefield for that terrain (found from the terrain's name, so names must be unique).
// The text and unit boxes are drawn on these colours, so darker ones make them harder to read.
const TERRAINS = {
  farmland: { terrain: new Terrain("Farmland"),
               descript: "No effects", background: "#d5edc4" },
  valley:    { terrain: new Terrain("Valley", { frontage: -0.33 }),
               descript: "-33% Frontage", background: "#cacfc6" },
  steppe:    { terrain: new Terrain("Steppe", { frontage: 0.33 }),
               descript: "+33% Frontage", background: "#e7e8b8" },
  hillA:     { terrain: new Terrain("Hill", { momentum: 0.1 }),
               descript: "+10% Momentum to Blue", background: "#fddcc9" },
  hillB:     { terrain: new Terrain("Hill", { momentum: -0.1 }),
               descript: "+10% Momentum to Red", background: "#fddcc9" },
  marsh:     { terrain: new Terrain("Marsh", { phaseDurations: new PhaseArray(0, 1, -1, 0, 0) }),
               descript: "+1 Skirmish, -1 Contact Rounds", background: "#dfe8d2" },
  forest:    { terrain: new Terrain("Forest", { phaseDurations: new PhaseArray(0, -1, -1, 2, 0) }),
               descript: "-1 Skirmish, -1 Contact, +2 Press Rounds", background: "#c1c299" },
  desert:    { terrain: new Terrain("Desert", { damage: 0.2 }),
               descript: "+20% Damage", background: "#ffdfab" },
};


// Lets Node.js load this file with require(); browsers skip this
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    UNIT_TYPES, UNIT_BONUSES, TERRAINS};
}
