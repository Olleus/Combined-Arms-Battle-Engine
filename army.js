"use strict";
/*
 * Army setup: the unit tables and tabs, reading and checking unit counts, and creating the armies.
 * Needs battle.js, and UNIT_TYPES, UNIT_BONUSES and TERRAINS as defined in index.html, to be loaded first.
 */


/* ---------- Settings ---------- */

const ARMY_NAMES = ["Blue Army", "Red Army"];
const MAX_UNITS = 60;
const ICON_DIR = "icons/";   // folder next to index.html with one PNG per label (HA.png, LC.png, ...)
const iconFile = (label) => `${ICON_DIR}${label}.png`;
const ICON_HEIGHT = 24;      // icons are 48x32, shown smaller in the table rows


/* ---------- Page elements ---------- */

const byId = (id) => document.getElementById(id);
const form = byId("form");
const warning = byId("warning");

function addCell(row, content, tag = "td") {
  const cell = document.createElement(tag);
  cell.append(content);
  row.append(cell);
  return cell;
}

/** The unit's icon, found from its label. If the image is missing, the browser shows the label as text instead. */
function addIconCell(row, label) {
  const image = document.createElement("img");
  Object.assign(image, { src: iconFile(label), alt: label, height: ICON_HEIGHT });
  Object.assign(image.style, { display: "block", margin: "0 auto" });
  return addCell(row, image);
}

const phaseTitle = (phase) => phase.name[0] + phase.name.slice(1).toLowerCase();
let phaseTooltip = new Map();
phaseTooltip.set(Phases.BOMBARDMENT, "Long range dueling between artillery");
phaseTooltip.set(Phases.SKIRMISH, "Ranged and loose fighting in front of rigid formations");
phaseTooltip.set(Phases.CONTACT, "Hard clash as the main battle lines collide");
phaseTooltip.set(Phases.PRESS, "Hand-to-hand fighting once armies are locked together");
phaseTooltip.set(Phases.PURSUIT, "Chasing down of routing units");

/* ---------- Army tables, one per tab ---------- */

const ERAS = [...new Set(UNIT_TYPES.map((type) => type.era))];
// One tab for each era, then one with every unit
const TABS = [...ERAS.map((era) => ({ title: era, eras: [era] })), { title: "All", eras: ERAS }];
// Attack columns left out of a tab's table (the units still use these values in battle)
const HIDDEN_PHASES = { Medieval: [Phases.BOMBARDMENT] };

let activeTab = 0;

/** Each tab has its own unit counts */
const countId = (tab, army, type) => `count-${tab}-${army}-${type}`;
const countInput = (tab, army, type) => byId(countId(tab, army, type));

/**
 * Two check boxes per unit type and army. Ticking one gives that unit type the matching UNIT_BONUSES entry,
 * ticking both gives UNIT_BONUSES.bonus15. The headings assume bonus5 is +5% and bonus10 is +10%.
 */
const BOOSTS = [
  { heading: "+5%", bonus: "bonus5" },
  { heading: "+10%", bonus: "bonus10" },
];
const boostId = (tab, army, type, level) => `boost-${tab}-${army}-${type}-${level}`;
const boostInput = (tab, army, type, level) => byId(boostId(tab, army, type, level));

/** A heading written sideways, reading from the bottom up, for the narrow boost columns */
function sidewaysHeading(row, content, className) {
  const label = document.createElement("span");
  label.textContent = content;
  Object.assign(label.style, { display: "inline-block", transform: "rotate(180deg)" });
  const cell = headingCell(row, label, { rows: 2, className });
  Object.assign(cell.style, { writingMode: "vertical-rl", padding: "5px 6px" });
  return cell;
}

/** Cells that sit side by side with no vertical line between them */
function joinCells(left, right) {
  left.style.borderRightStyle = "none";
  right.style.borderLeftStyle = "none";
}

function headingCell(row, content, { rows = 1, columns = 1, className = "" } = {}) {
  return Object.assign(addCell(row, content, "th"), { rowSpan: rows, colSpan: columns, className });
}

/**
 * Columns: Unit (a name column and an icon column under one heading), Blue +5%, Blue +10%, Blue Army,
 * Red Army, Red +5%, Red +10%, Defense, then attack in each phase shown.
 * The boost columns hold check boxes for the UNIT_BONUSES entries (see BOOSTS).
 */
function buildTable({ title, eras }, tabIndex) {
  const phases = Object.values(Phases).filter((phase) => !HIDDEN_PHASES[title]?.includes(phase));
  const table = document.createElement("table");

  const head = table.createTHead();
  const top = head.insertRow();
  headingCell(top, "Unit", { rows: 2, columns: 2 });   // covers the name and icon columns
  const blueBoosts = BOOSTS.map(({ heading }) => sidewaysHeading(top, heading, "blue"));
  joinCells(...blueBoosts);
  ARMY_NAMES.forEach((name, i) => headingCell(top, name, { rows: 2, className: i ? "red" : "blue" }));
  const redBoosts = BOOSTS.map(({ heading }) => sidewaysHeading(top, heading, "red"));
  joinCells(...redBoosts);
  headingCell(top, "Defense", { rows: 2 });
  headingCell(top, "Offense", { columns: phases.length });

  blueBoosts.forEach((cell, i) => { cell.title = `${BOOSTS[i].heading} Offense and Defense to this unit type for Blue`; });
  redBoosts.forEach((cell, i) => { cell.title = `${BOOSTS[i].heading} Offense and Defense to this unit type for Red`; });
  top.cells[3].title = "# of units for Blue";
  top.cells[4].title = "# of units for Red";
  top.cells[7].title = "Ability to resist damage";
  top.cells[8].title = "Ability to inflict damage";

  const second = head.insertRow();
  phases.forEach((phase) =>
    headingCell(second, phaseTitle(phase)).title = phaseTooltip.get(phase)
  );

  const body = table.createTBody();
  let lastEra = null;
  UNIT_TYPES.forEach(({ era, label, factory, descript }, typeIndex) => {
    if (!eras.includes(era)) return;
    // Era rows are only needed where a table has more than one era
    if (eras.length > 1 && era !== lastEra) {
      headingCell(body.insertRow(), era, { columns: 9 + phases.length, className: "era" });
    }
    lastEra = era;

    const row = body.insertRow();
    // The name sits against the icon, with no line between them
    const nameCell = addCell(row, factory.name);
    nameCell.title = descript;
    Object.assign(nameCell.style, { textAlign: "right", borderRightStyle: "none" });
    addIconCell(row, label).style.borderLeftStyle = "none";

    // Two check boxes side by side with no line between them
    const addBoosts = (armyIndex) => {
      const cells = BOOSTS.map(({ heading }, level) => {
        const box = document.createElement("input");
        Object.assign(box, { type: "checkbox", id: boostId(tabIndex, armyIndex, typeIndex, level) });
        box.setAttribute("aria-label", `${ARMY_NAMES[armyIndex]}: ${heading} for ${factory.name} (${title} tab)`);
        const cell = addCell(row, box);
        Object.assign(cell, { className: "boost" });
        cell.style.padding = "5px 6px";
        return cell;
      });
      joinCells(...cells);
    };
    const addCount = (armyIndex) => {
      const input = document.createElement("input");
      Object.assign(input, { type: "number", min: "0", step: "1", inputMode: "numeric" });
      input.id = countId(tabIndex, armyIndex, typeIndex);
      input.setAttribute("aria-label", `${ARMY_NAMES[armyIndex]}: number of ${factory.name} (${title} tab)`);
      addCell(row, input);
    };
    addBoosts(0);
    addCount(0);
    addCount(1);
    addBoosts(1);

    [factory.defense, ...phases.map((phase) => factory.offense.get(phase))]
      .forEach((value) => addCell(row, String(value)));
  });

  const foot = table.createTFoot().insertRow();
  headingCell(foot, `Total (1 to ${MAX_UNITS})`, { columns: 2 });
  headingCell(foot, "", { columns: BOOSTS.length }); // under the first boost columns
  ARMY_NAMES.forEach((_, armyIndex) => {
    headingCell(foot, "0").id = `total-${tabIndex}-${armyIndex}`;
  });
  headingCell(foot, "", { columns: BOOSTS.length }); // under the second boost columns
  headingCell(foot, "~30 Units per Army Recommended", { columns: 1 + phases.length });
  return table;
}

function selectTab(index) {
  activeTab = index;
  TABS.forEach((_, i) => {
    const selected = i === index;
    byId(`tab-${i}`).setAttribute("aria-selected", String(selected));
    byId(`tab-${i}`).tabIndex = selected ? 0 : -1;
    byId(`panel-${i}`).hidden = !selected;
  });
  warning.hidden = true;
}

TABS.forEach((tab, tabIndex) => {
  const button = document.createElement("button");
  Object.assign(button, { type: "button", id: `tab-${tabIndex}`, textContent: tab.title });
  button.setAttribute("role", "tab");
  button.setAttribute("aria-controls", `panel-${tabIndex}`);
  button.addEventListener("click", () => selectTab(tabIndex));
  byId("tabList").append(button);

  const panel = document.createElement("div");
  Object.assign(panel, { id: `panel-${tabIndex}`, className: "scroll" });
  panel.setAttribute("role", "tabpanel");
  panel.setAttribute("aria-labelledby", `tab-${tabIndex}`);
  byId("tabPanels").append(panel);
  panel.append(buildTable(tab, tabIndex));
});

// Left and right arrow keys move between tabs
byId("tabList").addEventListener("keydown", (event) => {
  const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
  if (!step) return;
  event.preventDefault();
  selectTab((activeTab + step + TABS.length) % TABS.length);
  byId(`tab-${activeTab}`).focus();
});

selectTab(0);

/** Reads one army's counts from one tab. Blank means 0, as do units that tab does not list. */
function readCounts(armyIndex, tab = activeTab) {
  let valid = true;
  const counts = UNIT_TYPES.map((_, typeIndex) => {
    const input = countInput(tab, armyIndex, typeIndex);
    if (!input) return 0;
    const value = Number(input.value);
    const ok = !input.validity.badInput && Number.isInteger(value) && value >= 0;
    input.setAttribute("aria-invalid", String(!ok));
    if (!ok) valid = false;
    return ok ? value : 0;
  });
  return { counts, valid, total: counts.reduce((a, b) => a + b, 0) };
}

/**
 * The bonus for each unit type of one army on one tab: the UNIT_BONUSES entry for one ticked box,
 * UNIT_BONUSES.bonus15 for both, or null for none
 */
function readBoosts(armyIndex, tab = activeTab) {
  return UNIT_TYPES.map((_, typeIndex) => {
    const ticked = BOOSTS.map((_, level) => Boolean(boostInput(tab, armyIndex, typeIndex, level)?.checked));
    if (ticked.every(Boolean)) return UNIT_BONUSES.bonus15;
    const level = ticked.indexOf(true);
    return level < 0 ? null : UNIT_BONUSES[BOOSTS[level].bonus];
  });
}

function updateTotals() {
  TABS.forEach((_, tab) => {
    ARMY_NAMES.forEach((_, armyIndex) => {
      const { valid, total } = readCounts(armyIndex, tab);
      byId(`total-${tab}-${armyIndex}`).textContent = valid ? total : "?";
    });
  });
}


/* ---------- Creating the armies ---------- */

/** Builds both armies from the active tab. If either is invalid, shows why and returns null. */
function createArmies() {
  const entries = ARMY_NAMES.map((_, i) => readCounts(i));
  const problems = [];
  entries.forEach(({ valid, total }, i) => {
    if (!valid) problems.push(`${ARMY_NAMES[i]}: enter whole numbers of 0 or more.`);
    else if (total === 0) problems.push(`${ARMY_NAMES[i]} is empty. Add at least 1 unit.`);
    else if (total > MAX_UNITS) problems.push(`${ARMY_NAMES[i]} has ${total} units. The limit is ${MAX_UNITS}.`);
  });
  warning.textContent = problems.join(" ");
  warning.hidden = problems.length === 0;
  if (problems.length) return null;

  return entries.map(({ counts }, i) => {
    // Unit types with a ticked box get the matching bonus
    const boosts = readBoosts(i);
    const unitBonuses = new Map(
      UNIT_TYPES.flatMap((type, t) => (boosts[t] ? [[type.factory, boosts[t]]] : [])));
    return new Army(ARMY_NAMES[i], unitBonuses,
      ...UNIT_TYPES.flatMap((type, t) => Array(counts[t]).fill(type.factory)));
  });
}

/* ---------- Terrain choice ---------- */

const terrainSelect = byId("terrain");
Object.entries(TERRAINS).forEach(([key, { terrain, descript }]) =>
  terrainSelect.append(new Option(`${terrain.name}: ${descript}`, key)));

/** The terrain picked in the drop down (the first one, Farmland, to begin with) */
const selectedTerrain = () => TERRAINS[terrainSelect.value].terrain;

/* ---------- Randomness choice ---------- */

// The slider's steps, from the left. value is passed to the battle as its random scale.
const RANDOMNESS = [
  { label: "None", value: 0 },
  { label: "Small", value: 0.05 },
  { label: "Moderate", value: 0.1 },
  { label: "Large", value: 0.2 },
  { label: "Huge", value: 0.3 },
];
const SLIDER_THUMB = 16;     // px; the width the labels assume the slider's thumb has
const LABEL_GAP = 8;         // px; least space between neighbouring labels

const randomnessSlider = byId("randomness");
const randomnessLabels = byId("randomLabels");
Object.assign(randomnessSlider, { min: 0, max: RANDOMNESS.length - 1, step: 1 });

RANDOMNESS.forEach(({ label }, i) => {
  const name = document.createElement("span");
  name.textContent = label;
  // Under the position the thumb takes at this step
  name.style.left = `calc(${SLIDER_THUMB / 2}px + (100% - ${SLIDER_THUMB}px) * ${i / (RANDOMNESS.length - 1)})`;
  randomnessLabels.append(name);
});

/** The middle labels are left out when the slider is too narrow for all of them side by side */
function layoutRandomnessLabels() {
  const names = [...randomnessLabels.children];
  const spacing = (randomnessSlider.clientWidth - SLIDER_THUMB) / (RANDOMNESS.length - 1);
  const crowded = Math.max(...names.map((name) => name.offsetWidth)) + LABEL_GAP > spacing;
  names.forEach((name, i) => { name.style.visibility = crowded && i > 0 && i < names.length - 1 ? "hidden" : ""; });
}

/** The chosen label is also the slider's tooltip and its spoken value, since it may not be displayed */
function showRandomness() {
  const { label } = RANDOMNESS[Number(randomnessSlider.value)];
  randomnessSlider.title = label;
  randomnessSlider.setAttribute("aria-valuetext", label);
}

/** The random scale picked on the slider (0 for none) */
const selectedRandomness = () => RANDOMNESS[Number(randomnessSlider.value)].value;

randomnessSlider.addEventListener("input", showRandomness);
window.addEventListener("resize", layoutRandomnessLabels);
window.addEventListener("load", layoutRandomnessLabels);   // label widths depend on the loaded font
showRandomness();
layoutRandomnessLabels();

form.addEventListener("input", () => { updateTotals(); warning.hidden = true; });

updateTotals();
