"use strict";
/*
 * Army setup: the unit tables and tabs, reading and checking unit counts, and creating the armies.
 * Needs battle.js, and UNIT_TYPES as defined in index.html, to be loaded first.
 */


/* ---------- Settings ---------- */

const ARMY_NAMES = ["Blue Army", "Red Army"];
const MAX_UNITS = 40;


/* ---------- Page elements ---------- */

const byId = (id) => document.getElementById(id);
const form = byId("form");
const warning = byId("warning");

function addCell(row, content, tag = "td") {
  const cell = document.createElement(tag);
  cell.append(content);
  row.append(cell);
}

const phaseTitle = (phase) => phase.name[0] + phase.name.slice(1).toLowerCase();

/* ---------- Army tables, one per tab ---------- */

const ERAS = [...new Set(UNIT_TYPES.map((type) => type.era))];
// One tab for each era, then one with every unit
const TABS = [...ERAS.map((era) => ({ title: era, eras: [era] })), { title: "All", eras: ERAS }];
// Attack columns left out of a tab's table (the units still use these values in battle)
const HIDDEN_PHASES = { Medieval: [Phases.BOMBARDMENT] };

let activeTab = 0;

/** Each tab has its own unit counts */
const countInput = (tab, army, type) => byId(`count-${tab}-${army}-${type}`);

/** A heading row that starts each group of units */
function addEraRow(tableBody, title, columns) {
  const cell = document.createElement("th");
  cell.colSpan = columns;
  cell.className = "era";
  cell.textContent = title;
  tableBody.insertRow().append(cell);
}

function headingCell(row, content, { rows = 1, columns = 1, className = "" } = {}) {
  addCell(row, content, "th");
  Object.assign(row.lastElementChild, { rowSpan: rows, colSpan: columns, className });
}

/** Columns: Unit, Label, Blue Army, Red Army, Defense, then attack in each phase shown */
function buildTable({ title, eras }, tabIndex) {
  const phases = Object.values(Phases).filter((phase) => !HIDDEN_PHASES[title]?.includes(phase));
  const table = document.createElement("table");

  const head = table.createTHead();
  const top = head.insertRow();
  ["Unit", "Label"].forEach((name) => headingCell(top, name, { rows: 2 }));
  ARMY_NAMES.forEach((name, i) => headingCell(top, name, { rows: 2, className: i ? "red" : "blue" }));
  headingCell(top, "Defense", { rows: 2 });
  headingCell(top, "Attack per phase", { columns: phases.length });
  const second = head.insertRow();
  phases.forEach((phase) => headingCell(second, phaseTitle(phase)));

  const body = table.createTBody();
  let lastEra = null;
  UNIT_TYPES.forEach(({ era, label, factory }, typeIndex) => {
    if (!eras.includes(era)) return;
    // Era rows are only needed where a table has more than one era
    if (eras.length > 1 && era !== lastEra) addEraRow(body, era, 5 + phases.length);
    lastEra = era;

    const row = body.insertRow();
    addCell(row, factory.name);
    addCell(row, label);
    ARMY_NAMES.forEach((armyName, armyIndex) => {
      const input = document.createElement("input");
      Object.assign(input, { type: "number", min: "0", step: "1", inputMode: "numeric" });
      input.id = `count-${tabIndex}-${armyIndex}-${typeIndex}`;
      input.setAttribute("aria-label", `${armyName}: number of ${factory.name} (${title} tab)`);
      addCell(row, input);
    });
    [factory.defense, ...phases.map((phase) => factory.offense.get(phase))]
      .forEach((value) => addCell(row, String(value)));
  });

  const foot = table.createTFoot().insertRow();
  headingCell(foot, `Total (1 to ${MAX_UNITS})`, { columns: 2 });
  ARMY_NAMES.forEach((_, armyIndex) => {
    headingCell(foot, "0");
    foot.lastElementChild.id = `total-${tabIndex}-${armyIndex}`;
  });
  headingCell(foot, "", { columns: 1 + phases.length });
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

  return entries.map(({ counts }, i) =>
    new Army(ARMY_NAMES[i], ...UNIT_TYPES.flatMap((type, t) => Array(counts[t]).fill(type.factory))));
}

form.addEventListener("input", () => { updateTotals(); warning.hidden = true; });

updateTotals();
