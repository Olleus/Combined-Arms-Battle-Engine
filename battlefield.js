"use strict";
/*
 * Battlefield: canvas drawing and unit tooltips.
 * Needs army.js to be loaded first (it also holds iconFile). Draws the playback state (frame, previous,
 * elapsed, finalText) held in ui.js.
 */


/* ---------- Settings ---------- */

const LABELS = new Map(UNIT_TYPES.map((t) => [t.factory.name, t.label]));

const ARMY_COLORS = ["#1d4fb8", "#b3261e"];  // canvas text and arrows
const BOX_COLORS = ["#8fbaf9", "#f7a29b"];   // unit box interiors (light, so the icons stand out)
const ICON_COLORS = ["#0442c9", "#c7170e"];  // the icons' black becomes this, per army (dark)
const ROUND_MS = 3000;       // includes the slide
const DEPLOYMENT_MS = 1000;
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
const BACKGROUND = "#d5edc4";       // used if a terrain has no background of its own

/** The battlefield colour for a terrain, found from its name in TERRAINS (see index.html) */
const TERRAIN_BACKGROUNDS = new Map(Object.values(TERRAINS).map(({ terrain, background }) => [terrain.name, background]));
const backgroundFor = (terrainName) => TERRAIN_BACKGROUNDS.get(terrainName) ?? BACKGROUND;
const BOX_ASPECT = 1.5;             // box width / height
const BOX_MAX_WIDTH = 48;
const BORDER = 2;                   // morale border thickness
const SLOT_MIN = 32;                // boxes are at least 30 x 20
const BACK_EDGE = 40;               // distance of a fully-back box from the top or bottom
const BACK_EDGE_STACKED = 54;       // leaves room for a second summary line
const FRONT_EDGE = 226;             // distance of a fully-forward box edge; leaves an empty middle band
const INACTIVE_POSITION = -0.2;     // routed or destroyed units; 0 is no engagement, 1 is full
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


/* ---------- Unit icons ---------- */

/*
 * Each unit shows its role icon (a black PNG with a transparent background, 48 x 32) on its light box
 * fill. The black is replaced by the army's ICON_COLORS entry (keeping every pixel's transparency), once
 * per army and icon, the first time it is needed; the recoloured picture is then reused for every frame.
 * At the largest box size the icon is drawn at its own size; in smaller boxes it shrinks with the box.
 * If an icon has not loaded (or is missing), the unit's two-letter label is shown instead.
 * The picture files are loaded from the icons folder. To export a GIF the page should be served over
 * http(s): some browsers refuse to read canvas pixels once pictures from local files have been drawn on it.
 */

const iconImages = new Map();    // label -> loaded picture
const tintedIcons = new Map();   // "army:label" -> recoloured canvas

new Set(LABELS.values()).forEach((label) => {
  const image = new Image();
  image.onload = () => {
    iconImages.set(label, image);
    draw();   // a battle may already be on screen
  };
  image.src = iconFile(label);
});

/** The icon in an army's colour, or null if it has not loaded. Made on first use, then kept. */
function tintedIcon(armyIndex, label) {
  const key = `${armyIndex}:${label}`;
  if (tintedIcons.has(key)) return tintedIcons.get(key);
  const image = iconImages.get(label);
  if (!image) return null;   // not stored, so a later call can still succeed

  const icon = document.createElement("canvas");
  icon.width = image.naturalWidth;
  icon.height = image.naturalHeight;
  const iconCtx = icon.getContext("2d");
  iconCtx.drawImage(image, 0, 0);
  iconCtx.globalCompositeOperation = "source-in";   // paint only where the icon is, keeping its transparency
  iconCtx.fillStyle = ICON_COLORS[armyIndex];
  iconCtx.fillRect(0, 0, icon.width, icon.height);
  tintedIcons.set(key, icon);
  return icon;
}

/** Centres a unit's icon in its box. Never scaled up; scaled down when the box is smaller than the icon. */
function drawIcon(image, x, y, boxWidth, boxHeight) {   // image: an image or a canvas
  const { ctx } = view;
  const scale = Math.min(1, boxWidth / (image.naturalWidth ?? image.width), boxHeight / (image.naturalHeight ?? image.height));
  const w = (image.naturalWidth ?? image.width) * scale;
  const h = (image.naturalHeight ?? image.height) * scale;
  ctx.drawImage(image, Math.round(x + (boxWidth - w) / 2), Math.round(y + (boxHeight - h) / 2), w, h);
}

/** Only used when an icon is not available */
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

// /** X for a destroyed unit, leaving the middle clear so the label stays readable */
// function drawCross(x, y, boxWidth, boxHeight) {
//   const { ctx } = view;
//   ctx.save();
//   ctx.beginPath();
//   ctx.rect(x, y, boxWidth, boxHeight);
//   ctx.rect(x + boxWidth / 2 - 9, y + boxHeight / 2 - 6, 18, 12);
//   ctx.clip("evenodd");
//   ctx.strokeStyle = "#000";
//   ctx.lineWidth = 1.5;
//   ctx.beginPath();
//   ctx.moveTo(x, y);
//   ctx.lineTo(x + boxWidth, y + boxHeight);
//   ctx.moveTo(x + boxWidth, y);
//   ctx.lineTo(x, y + boxHeight);
//   ctx.stroke();
//   ctx.restore();
// }

const SUMMARY_SIZE = 18;
const WITHDRAW_LABEL = "Can Freely Withdraw";
const SEPARATOR = "  |  ";   // between the summary and a label on the same line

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
  const needed = textWidth(summaryText(1, 1), SUMMARY_SIZE) + 2 * textWidth(SEPARATOR + WITHDRAW_LABEL, SUMMARY_SIZE);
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
    text(WITHDRAW_LABEL, view.centre, y + 21, SUMMARY_SIZE, color);
  } else {
    const rightEdge = view.centre + textWidth(summary, SUMMARY_SIZE) / 2;
    text(SEPARATOR + WITHDRAW_LABEL, rightEdge, y, SUMMARY_SIZE, color, "left");
  }
}

/**
 * How far forward a unit stands in a frame. Units with 0 morale or HP when the round began
 * are placed furthest back. Others follow their engagement in the round's phase.
 * Deployment has no phase, so every unit is at 0.
 */
function unitPosition(unit, phase) {
  if (unit.inactiveAtStart) return INACTIVE_POSITION;
  return phase ? unit.engagement.get(phase) : 0;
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
  // Maps positions from INACTIVE_POSITION (back edge) to 1 (front edge)
  const positionY = (position) => lerp(backY, frontY, (position - INACTIVE_POSITION) / (1 - INACTIVE_POSITION));
  const left = (width - slot * units.length) / 2;
  // Boxes (position and HP shading) move during the slide
  const slide = Math.min(1, elapsed / SLIDE_MS);
  const ease = slide * slide * (3 - 2 * slide);
  // Morale borders wait for the slide to end, then change steadily until the round ends
  const drain = Math.max(0, (elapsed - SLIDE_MS) / (ROUND_MS - SLIDE_MS));

  // With no previous frame (deployment), there is nothing to move from
  const before = previous ?? frame;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  units.forEach((unit, i) => {
    const from = before.armies[armyIndex][i];
    const position = lerp(unitPosition(from, before.phase), unitPosition(unit, frame.phase), ease);
    const morale = lerp(from.morale, unit.morale, drain);
    const hp = lerp(from.hp, unit.hp, ease);
    const x = left + i * slot + 1;
    const y = positionY(position);

    const label = LABELS.get(unit.name);
    const icon = tintedIcon(armyIndex, label);

    // The whole interior (fill and icon, or fill and label) fades together with HP
    ctx.globalAlpha = opacity(hp);
    ctx.fillStyle = BOX_COLORS[armyIndex];
    // The fill stays inside the border area, so it is the same size at every morale level
    ctx.fillRect(x + BORDER, y + BORDER, boxWidth - 2 * BORDER, boxHeight - 2 * BORDER);
    if (icon) drawIcon(icon, x, y, boxWidth, boxHeight);
    else boxLabel(label, x + boxWidth / 2, y + boxHeight / 2);
    ctx.globalAlpha = 1; // the morale border does not fade

    drawMoraleBorder(x, y, boxWidth, boxHeight, morale);

    // if (unit.hp === 0) drawCross(x, y, boxWidth, boxHeight);

    boxes.push({ x, y, width: boxWidth, height: boxHeight, armyIndex, unit });
  });
}

const TERRAIN_SIZE = 16;
const TERRAIN_MARGIN = 10;    // from the left edge
const TERRAIN_Y = 20;
const TERRAIN_Y_LOWER = 44;   // used on narrow screens, below the summary line
const TITLE_SIZE = 20;
const ARROW_HALF_WIDTH = 16;  // half the arrow head at full momentum
const ARROW_LABEL_GAP = 22;   // from the middle of the arrow to its label
const TEXT_ARROW_GAP = 12;    // smallest space between the result and the widest arrow

/**
 * Where the middle text and arrow go, and the result's text size. They move apart only if the
 * result needs the room. The result shrinks only if the screen is still too narrow for one line.
 */
function middleLayout() {
  const { frame, finalText, centre: cx, visibleWidth } = view;
  const narrow = isNarrow();
  const resultWidth = finalText ? textWidth(finalText, TITLE_SIZE) : 0;
  const leftEdge = cx - visibleWidth / 2 + 4;
  const rightEdge = cx + visibleWidth / 2 - 4;

  if (frame.momentum === 0) { // no arrow, so the text is centred
    const scale = Math.min(1, (rightEdge - leftEdge) / resultWidth);
    return { titleX: cx, arrowX: cx, resultSize: TITLE_SIZE * scale };
  }

  const arrowX = cx + (narrow ? 14 : 28);
  const titleX = cx - (narrow ? 72 : 122);
  if (!finalText) return { titleX, arrowX, resultSize: TITLE_SIZE };

  const clearance = ARROW_HALF_WIDTH + TEXT_ARROW_GAP;
  const labelWidth = textWidth(narrow ? "Momentum" : "Momentum 100%", 18);
  // Move the arrow right if needed, but keep its label on screen
  const furthestArrowX = rightEdge - ARROW_LABEL_GAP - labelWidth;
  const movedArrowX = Math.max(arrowX, Math.min(furthestArrowX, leftEdge + resultWidth + clearance));
  const textRight = movedArrowX - clearance;
  const scale = Math.min(1, (textRight - leftEdge) / resultWidth);
  const halfWidth = (resultWidth * scale) / 2;
  return {
    titleX: Math.max(leftEdge + halfWidth, Math.min(titleX, textRight - halfWidth)),
    arrowX: movedArrowX,
    resultSize: TITLE_SIZE * scale,
  };
}

function drawArrow(x) {
  const { ctx, frame } = view;
  if (frame.momentum === 0) return; // no momentum: no arrow and no text

  // From -1 to 1: positive runs from Blue (army A) to Red (army B), negative the other way
  const winner = frame.momentum > 0 ? 0 : 1;
  const momentum = Math.abs(frame.momentum);
  const length = 24 + 56 * momentum;
  const shaft = 4 + 10 * momentum;
  const head = shaft * 2 + 4;
  const headLength = 10 + 12 * momentum;
  const direction = winner === 0 ? 1 : -1; // Blue points down, Red points up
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
  textBlock(label, x + ARROW_LABEL_GAP, middle, 18, ARMY_COLORS[winner], "left");
}

/** Draws one moment of the battle onto the view's canvas */
function renderScene(nextView) {
  view = nextView;
  const { ctx, width, frame, finalText, centre: cx, visibleWidth } = view;
  // During a battle the terrain being fought on; before one, the terrain picked in the drop down
  ctx.fillStyle = backgroundFor(frame ? frame.terrain : selectedTerrain().name);
  ctx.fillRect(0, 0, width, HEIGHT);

  const narrow = isNarrow();

  if (frame) {
    frame.summaries.forEach((summary, armyIndex) => drawSummary(armyIndex, summary));
    drawUnits(0);
    drawUnits(1);
    const { titleX, arrowX, resultSize } = middleLayout();
    // On narrow screens, "Contact: Round 2" is split after the colon
    const titleLines = narrow ? frame.title.split(/(?<=:) /) : [frame.title];
    // The title and the one-line result, such as "Partial Victory for Blue Army!", are centred together
    const lineHeight = TITLE_SIZE + 3;
    const titleY = HEIGHT / 2 - (finalText ? lineHeight / 2 : 0);
    textBlock(titleLines, titleX, titleY, TITLE_SIZE);
    if (finalText) text(finalText, titleX, HEIGHT / 2 + (titleLines.length * lineHeight) / 2, resultSize);
    drawArrow(arrowX);
    // Top left corner of the visible part of the canvas; one line lower when the centred summary would touch it
    const left = Math.max(0, cx - visibleWidth / 2) + TERRAIN_MARGIN;
    const summaryHalf = Math.min(textWidth(summaryText(1, 1), SUMMARY_SIZE), visibleWidth - 8) / 2;
    const crowded = left - TERRAIN_MARGIN + TERRAIN_MARGIN * 2 + textWidth(frame.terrain, TERRAIN_SIZE) > cx - summaryHalf;
    text(frame.terrain, left, crowded ? TERRAIN_Y_LOWER : TERRAIN_Y, TERRAIN_SIZE, "#1f2d1f", "left");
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
  // The unit's own defense and offense per phase, not scaled by its current morale or HP
  const stat = (value) => String(Math.round(value * 10) / 10);
  const offense = Object.values(Phases).map((phase) => stat(unit.offense.get(phase))).join(" → ");
  tooltip.textContent = `${unit.name} (${ARMY_NAMES[armyIndex]})\n` +
    `Defense: ${stat(unit.defense)}\nOffense: ${offense}\n` +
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
terrainSelect.addEventListener("change", () => { if (!frame) draw(); });   // the empty field shows the chosen terrain
