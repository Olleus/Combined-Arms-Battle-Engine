"use strict";
/*
 * Battlefield: canvas drawing and unit tooltips.
 * Needs army.js to be loaded first. Draws the playback state (frame, previous, elapsed,
 * finalText) held in ui.js.
 */


/* ---------- Settings ---------- */

const LABELS = new Map(UNIT_TYPES.map((t) => [t.factory.name, t.label]));

const ARMY_COLORS = ["#1d4fb8", "#b3261e"];  // canvas text and arrows
const BOX_COLORS = ["#74aaf7", "#f58b82"];   // unit box interiors
const ROUND_MS = 5000;
const DEPLOYMENT_MS = ROUND_MS / 2;   // deployment plays twice as fast as a round
const SLIDE_MS = 1000;


/* ---------- Page elements ---------- */

const canvas = byId("field");
const ctx = canvas.getContext("2d");
const fieldWrap = byId("fieldWrap");
const tooltip = byId("tooltip");

let boxes = [];         // box rectangles from the latest draw, for tooltips
let pointer = null;     // last pointer position over the canvas


/* ---------- Drawing ---------- */

const HEIGHT = 560;
const BACKGROUND = "#d5edc4";
const BOX_ASPECT = 1.5;             // box width / height
const BOX_MAX_WIDTH = 48;
const BORDER = 3;                   // morale border thickness
const SLOT_MIN = 32;                // boxes are at least 30 x 20, leaving fill visible around labels
const BACK_EDGE = 40;               // distance of a fully-back box from the top or bottom
const BACK_EDGE_STACKED = 54;       // leaves room for a second summary line
const FRONT_EDGE = 226;             // distance of a fully-forward box edge; leaves an empty middle band
let width = 320;

const lerp = (a, b, t) => a + (b - a) * t;

function resizeCanvas() {
  const largest = frame ? Math.max(...frame.armies.map((units) => units.length)) : 0;
  // Fill the available space; scroll sideways if the boxes would get too small
  width = Math.max(320, fieldWrap.clientWidth, largest * SLOT_MIN + 16);
  const ratio = window.devicePixelRatio || 1;
  const pixelWidth = Math.round(width * ratio);
  const pixelHeight = Math.round(HEIGHT * ratio);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${HEIGHT}px`;
  }
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
}

let view = null;        // what is currently being drawn, and onto which canvas

/** Centre of the visible part of the canvas, so middle text stays on screen when scrolled */
function visibleCentre() {
  const visible = fieldWrap.clientWidth || width;
  return Math.min(width, fieldWrap.scrollLeft + visible / 2);
}

function text(value, x, y, size, color = "#1f2d1f", align = "center", maxWidth = undefined) {
  const { ctx } = view;
  ctx.font = `bold ${size}px system-ui, sans-serif`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillText(value, x, y, maxWidth);
}

/** Several lines of text, centred vertically on y */
function textBlock(lines, x, y, size, color, align) {
  const lineHeight = size + 3;
  lines.forEach((line, i) => text(line, x, y + (i - (lines.length - 1) / 2) * lineHeight, size, color, align));
}

const isNarrow = () => view.visibleWidth < 500;

/** 1 is fully opaque; 0 is 90% transparent */
const opacity = (value) => 0.1 + 0.9 * value;

function boxLabel(value, x, y) {
  text(value, x, y, 10, "#000");
}

/**
 * One black dash centred on each side. Each dash spans its whole side at morale 1,
 * shrinks in proportion to morale, and is gone at 0. Gaps show the background.
 */
function drawMoraleBorder(x, y, boxWidth, boxHeight, morale) {
  if (morale <= 0) return;
  const { ctx } = view;
  const across = boxWidth * morale;
  const down = boxHeight * morale;
  const left = x + (boxWidth - across) / 2;
  const top = y + (boxHeight - down) / 2;

  ctx.fillStyle = "#000";
  ctx.fillRect(left, y, across, BORDER);                          // top
  ctx.fillRect(left, y + boxHeight - BORDER, across, BORDER);     // bottom
  ctx.fillRect(x, top, BORDER, down);                             // left
  ctx.fillRect(x + boxWidth - BORDER, top, BORDER, down);         // right
}

/** X for a destroyed unit, leaving the middle clear so the label stays readable */
function drawCross(x, y, boxWidth, boxHeight) {
  const { ctx } = view;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, boxWidth, boxHeight);
  ctx.rect(x + boxWidth / 2 - 9, y + boxHeight / 2 - 6, 18, 12);
  ctx.clip("evenodd");
  ctx.strokeStyle = "#000";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + boxWidth, y + boxHeight);
  ctx.moveTo(x + boxWidth, y);
  ctx.lineTo(x, y + boxHeight);
  ctx.stroke();
  ctx.restore();
}

const SUMMARY_SIZE = 18;
const WITHDRAW_LABEL = "  |  Can Freely Withdraw";

const summaryText = (morale, hp) => `Average Morale ${Math.round(morale * 100)}%  |  HP ${Math.round(hp * 100)}%`;

function textWidth(value, size) {
  view.ctx.font = `bold ${size}px system-ui, sans-serif`;
  return view.ctx.measureText(value).width;
}

/**
 * True when there is no room for the label beside a centred summary.
 * Based on the widest possible summary, so the layout never changes during a battle.
 */
function isStacked() {
  const needed = textWidth(summaryText(1, 1), SUMMARY_SIZE) + 2 * textWidth(WITHDRAW_LABEL, SUMMARY_SIZE);
  return needed + 8 > view.visibleWidth;
}

/**
 * The army's averages (over all its units), always centred. When the army may withdraw, a label
 * is added to the right. Only if the screen is too narrow for that does it go on a second line.
 */
function drawSummary(armyIndex, { morale, hp, canRetreat }) {
  const stacked = isStacked();
  const summary = summaryText(morale, hp);
  const color = ARMY_COLORS[armyIndex];
  // The summary's position depends only on the screen width, never on whether the label is shown
  const y = armyIndex === 0 ? 20 : HEIGHT - (stacked ? 40 : 20);
  text(summary, view.centre, y, SUMMARY_SIZE, color, "center", view.visibleWidth - 8);
  if (!canRetreat) return;
  if (stacked) {
    text(WITHDRAW_LABEL.replace("  |  ", ""), view.centre, y + 21, SUMMARY_SIZE, color);
  } else {
    const rightEdge = view.centre + textWidth(summary, SUMMARY_SIZE) / 2;
    text(WITHDRAW_LABEL, rightEdge, y, SUMMARY_SIZE, color, "left");
  }
}

function drawUnits(armyIndex) {
  const { ctx, width, frame, previous, elapsed, boxes } = view;
  const units = frame.armies[armyIndex];
  const largest = Math.max(...frame.armies.map((list) => list.length));
  const boxWidth = Math.min(BOX_MAX_WIDTH, (width - 16) / largest - 2);
  const boxHeight = boxWidth / BOX_ASPECT;
  const slot = boxWidth + 2;
  const backEdge = isStacked() ? BACK_EDGE_STACKED : BACK_EDGE;
  const backY = armyIndex === 0 ? backEdge : HEIGHT - backEdge - boxHeight;
  const frontY = armyIndex === 0 ? FRONT_EDGE - boxHeight : HEIGHT - FRONT_EDGE;
  const left = (width - slot * units.length) / 2;
  // Boxes (position and HP shading) move during the slide
  const slide = Math.min(1, elapsed / SLIDE_MS);
  const ease = slide * slide * (3 - 2 * slide);
  // Morale borders wait for the slide to end, then change steadily until the round ends
  const drain = Math.max(0, (elapsed - SLIDE_MS) / (ROUND_MS - SLIDE_MS));

  units.forEach((unit, i) => {
    const from = previous ? previous.armies[armyIndex][i] : unit;
    const position = lerp(from.position, unit.position, ease);
    const morale = lerp(from.morale, unit.morale, drain);
    const hp = lerp(from.hp, unit.hp, ease);
    const x = left + i * slot + 1;
    const y = lerp(backY, frontY, position);

    // Background fades with HP
    ctx.globalAlpha = opacity(hp);
    ctx.fillStyle = BOX_COLORS[armyIndex];
    // The fill stays inside the border area, so it is the same size at every morale level
    ctx.fillRect(x + BORDER, y + BORDER, boxWidth - 2 * BORDER, boxHeight - 2 * BORDER);
    ctx.globalAlpha = 1; // only the background fades

    drawMoraleBorder(x, y, boxWidth, boxHeight, morale);

    if (unit.hp === 0) drawCross(x, y, boxWidth, boxHeight);

    boxLabel(LABELS.get(unit.name), x + boxWidth / 2, y + boxHeight / 2);
    boxes.push({ x, y, width: boxWidth, height: boxHeight, armyIndex, unit });
  });
}

function drawArrow(cx) {
  const { ctx, frame } = view;
  const [a, b] = frame.momentum; // each from -1 to 1, and they sum to 0
  if (a === b) return; // equal momentum: no arrow and no text

  const winner = a > b ? 0 : 1;
  const momentum = frame.momentum[winner];
  const strength = Math.min(1, Math.max(0, momentum));
  const length = 24 + 56 * strength;
  const shaft = 4 + 10 * strength;
  const head = shaft * 2 + 4;
  const headLength = 10 + 12 * strength;
  const direction = winner === 0 ? 1 : -1; // Blue points down, Red points up
  const x = cx + (isNarrow() ? 14 : 28);
  const middle = HEIGHT / 2;
  const tail = middle - (direction * length) / 2;
  const tip = middle + (direction * length) / 2;
  const neck = tip - direction * headLength;

  ctx.fillStyle = ARMY_COLORS[winner];
  ctx.beginPath();
  ctx.moveTo(x - shaft / 2, tail);
  ctx.lineTo(x + shaft / 2, tail);
  ctx.lineTo(x + shaft / 2, neck);
  ctx.lineTo(x + head / 2, neck);
  ctx.lineTo(x, tip);
  ctx.lineTo(x - head / 2, neck);
  ctx.lineTo(x - shaft / 2, neck);
  ctx.closePath();
  ctx.fill();
  const value = `${Math.round(momentum * 100)}%`;
  const label = isNarrow() ? ["Momentum", value] : [`Momentum ${value}`];
  textBlock(label, x + 22, middle, 18, ARMY_COLORS[winner], "left");
}

/** Draws one moment of the battle onto the view's canvas */
function renderScene(nextView) {
  view = nextView;
  const { ctx, width, frame, finalText, centre: cx, visibleWidth } = view;
  ctx.fillStyle = BACKGROUND;
  ctx.fillRect(0, 0, width, HEIGHT);

  const narrow = isNarrow();

  if (frame) {
    frame.summaries.forEach((summary, armyIndex) => drawSummary(armyIndex, summary));
    drawUnits(0);
    drawUnits(1);
    // When there is an arrow, shift the round text left to make room for it and its label
    const even = frame.momentum[0] === frame.momentum[1];
    const titleX = even ? cx : cx - (narrow ? 72 : 122);
    let lines = finalText ? [frame.title, finalText] : [frame.title];
    if (narrow) {
      // Break "Contact: Round 2" and "Blue Army Wins" into shorter lines
      lines = lines.flatMap((line) => line.replace(": ", ":\n").replace(" Wins", "\nWins").split("\n"));
    }
    textBlock(lines, titleX, HEIGHT / 2, 20);
    drawArrow(cx);
  } else {
    const message = narrow ? ["Enter your armies,", "then start the battle"] : ["Enter your armies, then start the battle"];
    textBlock(message, cx, HEIGHT / 2, 18);
  }
}

function draw() {
  resizeCanvas();
  boxes = [];
  renderScene({
    ctx, width, frame, previous, elapsed, finalText, boxes,
    centre: visibleCentre(),
    visibleWidth: fieldWrap.clientWidth || width,
  });
  updateTooltip();
}


/* ---------- Tooltips ---------- */

function updateTooltip() {
  let hit = null;
  if (pointer) {
    const rect = canvas.getBoundingClientRect();
    const x = pointer.x - rect.left;
    const y = pointer.y - rect.top;
    hit = boxes.find((b) => x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height);
  }
  tooltip.hidden = !hit;
  if (!hit) return;

  const { unit, armyIndex } = hit;
  tooltip.textContent = `${unit.name} (${ARMY_NAMES[armyIndex]})\n` +
    `Morale: ${Math.round(unit.morale * 100)}%\nHP: ${Math.round(unit.hp * 100)}%`;
  const pageWidth = document.documentElement.clientWidth;
  tooltip.style.left = "0px";
  tooltip.style.top = "0px";
  const size = tooltip.getBoundingClientRect();
  tooltip.style.left = `${Math.max(4, Math.min(pointer.x + 12, pageWidth - size.width - 4))}px`;
  tooltip.style.top = `${pointer.y + 14 + size.height > window.innerHeight ? pointer.y - size.height - 10 : pointer.y + 14}px`;
}

function trackPointer(event) {
  pointer = { x: event.clientX, y: event.clientY };
  updateTooltip();
}

function clearPointer() {
  pointer = null;
  updateTooltip();
}

canvas.addEventListener("pointermove", trackPointer);
canvas.addEventListener("pointerdown", trackPointer);   // tap on touchscreens
canvas.addEventListener("pointerleave", (event) => { if (event.pointerType !== "touch") clearPointer(); });
document.addEventListener("pointerdown", (event) => { if (event.target !== canvas) clearPointer(); });
window.addEventListener("scroll", clearPointer, { passive: true });
fieldWrap.addEventListener("scroll", () => { pointer = null; draw(); }, { passive: true });
window.addEventListener("resize", draw);
